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
  const parts = typeof n === 'string' ? n.split('/') : [];
  if (
    typeof n !== 'string' ||
    !n ||
    n.length > 240 ||
    parts.length > 8 ||
    ['.jobs', '.home', '.tmp'].includes(parts[0].toLowerCase()) || // §457: '.Jobs' is the same folder on a Mac
    parts.some(s => !s || s === '.' || s === '..' || /[\x00-\x1f\\:]/.test(s)) ||
    path.isAbsolute(n)
  )
    bad('invalid workspace path');
  return n;
}
function recover(parent, n) {
  const journal = path.join(parent, '.lab-journal-' + name(n) + '.json');
  if (fs.existsSync(path.join(parent, n))) settle(path.join(parent, n));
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
    next = path.join(path.dirname(root), '.lab-saving-' + path.basename(root)); // §457: beside the workspace, then in its place, so a full disk leaves the old file whole
  if (!old && fs.existsSync(p)) bad(CASE);
  try {
    fs.rmSync(next, { force: true });
    fs.writeFileSync(next, bytes, { flag: 'wx', mode: 0o600 });
    fs.renameSync(next, p);
  } catch (e) {
    fs.rmSync(next, { force: true });
    throw e;
  }
  require('./lab-cleanup').wrote(root);
}
function list(root, { strict = false, whole = false } = {}) {
  const out = [];
  let total = 0;
  function walk(dir, prefix = '') {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!prefix && ['.jobs', '.tmp', '.home'].includes(e.name.toLowerCase())) continue;
      const n = prefix + e.name,
        p = path.join(dir, e.name),
        st = fs.lstatSync(p);
      if (st.isSymbolicLink() || (st.nlink > 1 && st.isFile())) {
        if (strict) bad('workspace links are refused');
        continue;
      }
      if (st.isDirectory()) {
        if (n.split('/').length < 8) walk(p, n + '/');
        else if (whole && fs.readdirSync(p).length) bad('workspace folders are nested too deep'); // §457: a command puts its copy in this folder's place and would drop what is in there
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
function snapshot(root, { whole = false } = {}) {
  return list(root, { strict: true, whole }).map(x => ({ ...x, bytes: read(root, x.path).toString('base64') }));
}
const CASE = 'Workspace files cannot differ only in upper and lower case. Owner files retained.'; // one file on this disk
// §175: one job's files, all or nothing. Paths, kinds and limits are checked first. §457: then every new file is written
// beside the workspace, so a full disk changes nothing. With the plan saved, the job is only ever finished, never undone.
const holding = root => path.join(path.dirname(root), '.lab-commit-' + path.basename(root));
/** Finishes a job whose plan is saved: what it deletes goes, then its files take their places. After a crash or a step that failed, the next use of the workspace goes on from there; one without a plan changed nothing yet. */
function settle(root) {
  const hold = holding(root), fresh = path.join(hold, 'new'), plan = path.join(hold, 'plan.json'), placing = path.join(hold, 'placing.json');
  const step = fn => { try { fn(); } catch (e) { if (e.syscall) throw e; } }; // a path refused only now has a folder or link of the owner's
  try {
    if (fs.existsSync(plan)) {
      for (const n of JSON.parse(fs.readFileSync(plan, 'utf8'))) step(() => fs.rmSync(target(root, n), { force: true }));
      fs.renameSync(plan, placing); // from here on nothing is deleted, so a second try never takes a new file away
    }
    if (fs.existsSync(placing)) {
      for (const f of list(fresh)) step(() => fs.renameSync(path.join(fresh, f.path), target(root, f.path, { parents: true })));
      fs.rmSync(placing);
    }
  } catch { bad('The files of a job are not in place yet. Check free space and folder access.'); }
  try { fs.rmSync(hold, { recursive: true, force: true }); } catch {} // all in place: what is left is swept next time
}
function fits(root, n, deleting) { // the path can be changed: not locked, no link, no file where a folder must be, no folder at the end
  let p = root;
  const parts = relative(n).split('/');
  for (let i = 0; i < parts.length; i++) {
    p = path.join(p, parts[i]);
    let st; try { st = fs.lstatSync(p); } catch { return; }
    const prefix = parts.slice(0, i + 1).join('/');
    if (st.isSymbolicLink() || (i < parts.length - 1 ? !st.isDirectory() && !deleting.has(prefix) : !st.isFile() || st.nlink !== 1)) bad('workspace links and special files are refused');
    fs.accessSync(p, fs.constants.W_OK);
  }
}
// §457: `before` is the snapshot the job started from; a file saved elsewhere since then is not overwritten.
function commit(root, files, deleted = [], before = null) {
  settle(root);
  if (before) {
    const was = new Map(before.map(f => [f.path, f.bytes])), now = new Map(snapshot(root).map(f => [f.path, f.bytes])), next = new Map(files.map(f => [f.path, f.bytes.toString('base64')]));
    if ([...next.keys(), ...deleted].some(n => now.get(n) !== was.get(n) && now.get(n) !== next.get(n))) bad('Workspace changed while the code ran. Owner files retained.');
  }
  const current = new Map(list(root, { strict: true }).map(f => [f.path, f.size])), gone = new Set(deleted.filter(n => current.has(relative(n))));
  const sizes = new Map([...current].filter(([n]) => !gone.has(n)));
  for (const f of files) { relative(f.path); if (f.bytes.length > LIMITS.file) bad('workspace file is too large'); sizes.set(f.path, f.bytes.length); }
  if (sizes.size > LIMITS.files || [...sizes.values()].reduce((a, b) => a + b, 0) > LIMITS.total) bad('workspace is full');
  for (const n of [...gone, ...files.map(f => f.path)]) fits(root, n, gone);
  const id = n => fs.lstatSync(path.join(root, n)).ino, leaving = new Set([...gone].map(id));
  if (files.some(f => !current.has(f.path) && fs.existsSync(path.join(root, f.path)) && !leaving.has(id(f.path)))) bad(CASE);
  require('./lab-cleanup').wrote(root);
  const hold = holding(root), fresh = path.join(hold, 'new');
  fs.mkdirSync(hold, { mode: 0o700 });
  try {
    fs.mkdirSync(fresh, { mode: 0o700 });
    for (const f of files) {
      const to = path.join(fresh, f.path);
      fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
      try { fs.writeFileSync(to, f.bytes, { flag: 'wx', mode: 0o600 }); } catch (e) { if (e.code === 'EEXIST') bad(CASE); throw e; }
    }
    require('./store').writePrivate(path.join(hold, 'plan.json'), JSON.stringify([...gone]));
  } catch (e) {
    fs.rmSync(hold, { recursive: true, force: true });
    throw e;
  }
  settle(root);
}
module.exports = { LIMITS, name, relative, folder, target, read, write, list, snapshot, recover, commit };
