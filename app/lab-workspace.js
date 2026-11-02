'use strict';
const fs = require('node:fs'),
  path = require('node:path');
const { bad } = require('./skill-format');
const LIMITS = Object.freeze({
  file: 2 * 1024 * 1024,
  total: 8 * 1024 * 1024,
  files: 128,
  output: 65536,
  timeout: 30000,
  memory: 384 * 1024 * 1024,
  cpu: 10,
  processes: 32
});
function name(n = 'main') {
  if (typeof n !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/.test(n)) bad('invalid workspace name');
  return n;
}
function relative(n) {
  if (
    typeof n !== 'string' ||
    !n ||
    n.length > 240 ||
    ['.jobs', '.home', '.tmp'].includes(n.split('/')[0]) ||
    n.split('/').some(s => !s || s === '.' || s === '..' || /[\x00-\x1f\\:]/.test(s)) ||
    path.isAbsolute(n)
  )
    bad('invalid workspace path');
  return n;
}
function recover(parent, n) {
  const journal = path.join(parent, '.lab-journal-' + name(n) + '.json');
  if (!fs.existsSync(journal)) return;
  if (fs.lstatSync(journal).isSymbolicLink() || fs.statSync(journal).size > 4096)
    bad('invalid workspace recovery record');
  const row = JSON.parse(fs.readFileSync(journal, 'utf8'));
  if (row.name !== n || !/^[a-f0-9-]{36}$/.test(row.id)) bad('invalid workspace recovery record');
  const root = path.join(parent, n),
    previous = path.join(parent, '.lab-previous-' + row.id),
    pending = path.join(parent, '.lab-pending-' + row.id);
  if (!fs.existsSync(root)) {
    if (!fs.existsSync(previous)) bad('workspace recovery needs its previous folder');
    fs.renameSync(previous, root);
  }
  for (const p of [previous, pending]) fs.rmSync(p, { recursive: true, force: true });
  fs.unlinkSync(journal);
}
function folder(P, n = 'main') {
  if (P?.incognito) bad('workspaces are unavailable in incognito');
  if (!P?.dir || !path.isAbsolute(P.dir)) bad('profile workspace is unavailable');
  const root = fs.realpathSync(P.dir);
  let dir = root;
  for (const part of ['Workspaces', name(n)]) {
    if (part !== 'Workspaces') recover(dir, n);
    dir = path.join(dir, part);
    if (!fs.existsSync(dir)) {
      if (
        part !== 'Workspaces' &&
        fs.readdirSync(path.dirname(dir)).filter(n => !n.startsWith('.')).length >= 32
      )
        bad('at most 32 workspaces');
      fs.mkdirSync(dir, { mode: 0o700 });
    }
    if (fs.lstatSync(dir).isSymbolicLink() || !fs.statSync(dir).isDirectory())
      bad('workspace links are refused');
  }
  return dir;
}
function target(root, n, { parents = false } = {}) {
  relative(n);
  let p = root;
  const parts = n.split('/');
  for (let i = 0; i < parts.length; i++) {
    p = path.join(p, parts[i]);
    if (
      fs.existsSync(p) ||
      (() => {
        try {
          return !!fs.lstatSync(p);
        } catch {
          return false;
        }
      })()
    ) {
      const st = fs.lstatSync(p);
      if (
        st.isSymbolicLink() ||
        (i < parts.length - 1 && !st.isDirectory()) ||
        (i === parts.length - 1 && (!st.isFile() || st.nlink !== 1))
      )
        bad('workspace links and special files are refused');
    } else if (i < parts.length - 1) {
      if (!parents) bad('workspace file not found');
      fs.mkdirSync(p, { mode: 0o700 });
    }
  }
  return p;
}
function read(root, n) {
  const p = target(root, n),
    fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > LIMITS.file) bad('workspace file is too large or linked');
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function write(root, n, bytes) {
  if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(String(bytes));
  if (bytes.length > LIMITS.file) bad('workspace file is too large');
  const current = list(root),
    old = current.find(f => f.path === n);
  if (
    (!old && current.length >= LIMITS.files) ||
    current.reduce((s, f) => s + f.size, 0) - (old?.size || 0) + bytes.length > LIMITS.total
  )
    bad('workspace is full');
  const p = target(root, n, { parents: true }),
    fd = fs.openSync(p, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) bad('workspace links are refused');
    fs.ftruncateSync(fd);
    fs.writeFileSync(fd, bytes);
  } finally {
    fs.closeSync(fd);
  }
  require('./lab-cleanup').wrote(root);
}
function list(root, { strict = false } = {}) {
  const out = [];
  let total = 0;
  function walk(dir, prefix = '') {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!prefix && ['.jobs', '.tmp', '.home'].includes(e.name)) continue;
      const n = prefix + e.name,
        p = path.join(dir, e.name),
        st = fs.lstatSync(p);
      if (st.isSymbolicLink() || (st.nlink > 1 && st.isFile())) {
        if (strict) bad('workspace links are refused');
        continue;
      }
      if (st.isDirectory()) {
        if (n.split('/').length < 8) walk(p, n + '/');
      } else if (st.isFile()) {
        if (out.length >= LIMITS.files || (total += st.size) > LIMITS.total)
          bad('workspace exceeds the file limit');
        out.push({ path: n, size: st.size, at: st.mtimeMs });
      }
    }
  }
  walk(root);
  return out;
}
function snapshot(root) {
  return list(root, { strict: true }).map(x => ({ ...x, bytes: read(root, x.path).toString('base64') }));
}
module.exports = { LIMITS, name, relative, folder, target, read, write, list, snapshot, recover };
