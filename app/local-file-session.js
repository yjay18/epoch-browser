// Each tab's file grants live in its own profile-namespaced, memory-only session.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const realpath = require('node:util').promisify(fs.realpath.native);
const files = require('./local-files');
const sessions = new WeakSet();
const TYPES = {
  html: 'text/html', htm: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json',
  xml: 'application/xml', xhtml: 'application/xhtml+xml', xht: 'application/xhtml+xml', csv: 'text/csv', log: 'text/plain', yml: 'text/plain', yaml: 'text/plain', toml: 'text/plain', ini: 'text/plain', vtt: 'text/vtt', srt: 'text/plain',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  mov: 'video/quicktime', m4v: 'video/mp4', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', opus: 'audio/ogg', oga: 'audio/ogg', ogv: 'video/ogg', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', wasm: 'application/wasm',
  txt: 'text/plain', md: 'text/markdown', pdf: 'application/pdf', glb: 'model/gltf-binary', gltf: 'model/gltf+json', bin: 'application/octet-stream',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf'
};
// Chromium downloads these two by name but shows them under these: it reads a .mov as the MP4 family it belongs to
const SHOWN = { 'text/csv': 'text/plain', 'video/quicktime': 'video/mp4' };
const typeOf = file => { const type = TYPES[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream'; return SHOWN[type] || type; };
const denied = () => new Response(null, { status: 403 });
const inside = (file, root) => { const rel = path.relative(root, file); return rel === '' || rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel); };
// §211: a page opened straight from a broad folder (home, Desktop, Documents, Downloads, a temporary folder) may read only
// itself: an untrusted download must not be able to read its neighbours and send them away. A project folder keeps
// reading its own files (styles, scripts, images beside the page).
// §283: Windows may move Desktop, Documents and Downloads into OneDrive, so Electron's own folder paths count too.
const known = () => { try { const { app } = require('electron'); return ['home', 'desktop', 'documents', 'downloads', 'temp'].map(n => app.getPath(n)); } catch { return []; } };
const BROAD = () => { const home = require('node:os').homedir(); return new Set([home, ...['Desktop', 'Documents', 'Downloads'].map(d => path.join(home, d)), ...known(), '/', '/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp', require('node:os').tmpdir()].flatMap(d => { try { return [d, fs.realpathSync.native(d)]; } catch { return [d]; } })); };
// §283: the pieces of a path below its volume root, and whether a folder IS a volume root (/, C:\, D:\, \\server\share\: broad too)
const below = (abs, p = path) => abs.slice(p.parse(abs).root.length).split(p.sep).filter(Boolean);
const volumeRoot = (dir, p = path) => dir === p.parse(dir).root;
const broad = dir => volumeRoot(dir) || BROAD().has(dir);
function grant(roots, url) {
  try {
    if (!files.fileUrl(url)) return false;
    const file = fs.realpathSync.native(fileURLToPath(url)), root = path.dirname(file);
    if (!fs.statSync(root).isDirectory()) return false;
    roots.add(broad(root) ? file : root); return true; // a file as its own root: inside() allows only itself
  } catch { return false; }
}
async function resolve(roots, url) {
  try {
    if (!files.fileUrl(url)) return null;
    // realpath on BOTH sides preserves APFS's canonical case and resolves all symlinks.
    const file = await realpath(fileURLToPath(url));
    if (![...roots].some(root => inside(file, root))) return null;
    return (await fs.promises.stat(file)).isFile() ? file : null; // directories and special files are refused
  } catch { return null; }
}
// Node has no portable openat/F_GETPATH. Reject symlinks in every component and retain identities across open.
function walk(file) {
  // §283: split only below the root, so a Windows drive (C:\) is not joined onto itself as C:\C:
  const abs = path.resolve(file), parts = below(abs), entries = [];
  let at = path.parse(abs).root;
  for (const part of ['', ...parts]) {
    if (part) at = path.join(at, part);
    const stat = fs.lstatSync(at, { bigint: true });
    if (stat.isSymbolicLink() || (at !== abs ? !stat.isDirectory() : !stat.isFile())) return null;
    entries.push(stat);
  }
  return entries;
}
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;
function handler(roots) {
  return async request => {
    let fd;
    try {
      if (!['GET', 'HEAD'].includes(request.method)) return denied();
      const file = await resolve(roots, request.url);
      if (!file) return denied();
      const before = walk(file); // the real path: a linked folder in the address (~/Dropbox, /tmp) is fine, it was resolved and checked above
      if (!before) return denied();
      // Do not follow a replaced final symlink or block on a replaced FIFO.
      fd = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      const stat = await fd.stat({ bigint: true }), size = Number(stat.size);
      const after = walk(file);
      // shortcut: component walks are not atomic; native anchored openat support is needed to eliminate coordinated rename races.
      if (!stat.isFile() || !Number.isSafeInteger(size) || !after || before.length !== after.length || !before.every((s, i) => sameFile(s, after[i])) ||
          !sameFile(stat, after.at(-1)) || ![...roots].some(root => inside(file, root))) { await fd.close(); fd = null; return denied(); }
      const headers = { 'content-type': typeOf(file),
        'content-length': String(size), 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
      let start = 0, end = size - 1, status = 200;
      const range = request.headers.get('range');
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (m && (m[1] || m[2])) {
          start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
          end = m[1] && m[2] ? Math.min(end, Number(m[2])) : end;
          if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) {
            await fd.close(); fd = null; return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
          }
          status = 206; headers['content-range'] = `bytes ${start}-${end}/${size}`; headers['content-length'] = String(end - start + 1);
        }
      }
      if (request.method === 'HEAD' || size === 0) { await fd.close(); fd = null; return new Response(null, { status, headers }); }
      const stream = fd.createReadStream({ start, end, autoClose: true }); fd = null;
      return new Response(Readable.toWeb(stream), { status, headers });
    } catch { if (fd) await fd.close().catch(() => {}); return denied(); }
  };
}
// A saved URL is never an owner open. Refused/missing targets restore with no grants at all.
function restoreRoots(saved, url) {
  try {
    const roots = new Set(Array.isArray(saved) ? saved : []);
    const file = fs.realpathSync.native(fileURLToPath(url));
    return [...roots].some(root => inside(file, root)) ? roots : new Set();
  } catch { return new Set(); }
}
function create(profile, roots = new Set()) {
  // protocol.handle's Fetch Request has no WebContents id: a shared partition would share grants across tabs/workers.
  const partition = `local-files-${profile?.id || 'default'}-${randomUUID()}`;
  const ses = require('electron').session.fromPartition(partition, { cache: false });
  sessions.add(ses);
  ses.protocol.handle('file', handler(roots));
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'fullscreen'));
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen');
  let wanted = null; // the owner opened it, but it was not there: a reload may
  const local = { session: ses, roots, refused: null, // refused(url): a type no page can show
    grant: url => grant(roots, url) || (wanted = url, false), retry: url => wanted === url && grant(roots, url), close() {
    roots.clear(); // retain the denying handler for requests still in flight
    for (const method of ['clearStorageData', 'clearCache', 'clearAuthCache', 'closeAllConnections']) ses[method]().catch(() => {});
  } };
  ses.on('will-download', (e, item) => { e.preventDefault(); local.refused?.(item?.getURL?.()); });
  return local;
}
module.exports = { create, grant, resolve, handler, restoreRoots, isSession: ses => sessions.has(ses), below, volumeRoot, TYPES };
