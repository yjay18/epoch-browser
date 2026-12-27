// Portable local archives. Only Epoch-owned stores enter; browser partitions, credentials and symlinks never do.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { promisify } = require('node:util');
const { writePrivate, readJson, readSealed } = require('./store');
const MAX = 192 * 1024 * 1024, WEEK = 7 * 86400000;
const FILES = new Set(['snoozed.json', 'profile.json', 'settings.json', 'spaces.json', 'session.json', 'resume.json', 'bookmarks.json', 'history.json', 'dashboards.json', 'routines.json', 'memories.bin', 'sidebar.json', 'sidebar-panels.json', 'plugins.json', 'looks.json', 'start-page.json', 'sources.json', 'skill-approvals.json', 'permissions.json', 'zoom.json', 'commands.json', 'panels.json', 'chats.bin', 'vault.bin', 'autofill.bin',
  'reading-list.json', 'archived-tabs.json', 'site-styles.json', 'extensions.json', 'home-theme.json', // the last five: 155
  // §175: stores that had been left out (account metadata only: tokens stay in the Keychain; agent tokens are stored as hashes)
  'accounts.json', 'dashboard-defaults.json', 'widget-types.json', 'focus.json', 'site-time.json', 'password-health.json', 'captures.json',
  'meeting-notes.json', 'captions.json', 'downloads.json', 'bar-mode.json', 'external-apps.json', 'mcp-agents.json', 'recommended-models.json', 'highlights.json']);
const MEDIA = /^(?:art\/(?:index\.json|[a-f0-9]{32}\.png)|captures\/[a-f0-9-]{36}\.(?:png|jpeg|webp))$/; // §175: generated art and widget captures
const SEALED = new Set(['memories.bin', 'chats.bin', 'vault.bin', 'autofill.bin']);
function allowed(name) {
  if (/^Shared\/plugins\/\.starters-v[1-4]$/.test(name)) return true;
  if (name === 'profiles.json' || name === 'Shared/settings.json' || name === 'usage.json' || name === 'usage-caps.json') return true; // usage: §175
  if (/^Shared\/plugins\/[a-z0-9][a-z0-9._/-]*$/i.test(name) && !name.split('/').some(s => s === '..' || s === '.' || s.toLowerCase() === '.unpacked.json')) return true; // lower-cased: APFS would map .UNPACKED.json onto the loader link
  const m = /^Profiles\/(default|[a-z0-9]{8})\/(.+)$/.exec(name);
  return !!m && (FILES.has(m[2]) || /^plugin-versions\/[a-z0-9-]+\.json$/.test(m[2]) || NOTES.test(m[2]) || MEDIA.test(m[2]));
}
// 155: Notes are one file per note, their folders and templates, and pasted images (docs.js, docs-assets.js name them)
const NOTES = /^docs\/(?:[a-f0-9]{16}\.json|folders\.json|templates\.json|drawings\/(?:[a-f0-9]{16}|library)\.json|board-drafts\/[a-f0-9]{16}\.json|assets\/[a-f0-9]{32}\.(?:png|jpg|gif|webp))$/; // drawings: 159
const DRAFT = /^Profiles\/(?:default|[a-z0-9]{8})\/docs\/board-drafts\/[a-f0-9]{16}\.json$/;
const DRAWING = /^Profiles\/(?:default|[a-z0-9]{8})\/docs\/drawings\/[a-f0-9]{16}\.json$/;
function safePath(root, name) {
  if (!allowed(name) || path.isAbsolute(name) || name.includes('\\') || name.split('/').some(s => !s || s === '..' || s === '.')) throw new Error('Invalid archive path');
  let at = root;
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Linked backup root');
  for (const part of name.split('/')) { at = path.join(at, part); try { if (fs.lstatSync(at).isSymbolicLink()) throw new Error('Linked archive path'); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  return at;
}
async function key(password, salt) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 1024) throw new Error('Use a password of 10–1024 characters');
  return promisify(crypto.scrypt)(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }); // OWASP minimum for an offline-attackable file
}
async function encrypt(data, password) {
  validate(data);
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), k = await key(password, salt);
  try { const cipher = crypto.createCipheriv('aes-256-gcm', k, iv); cipher.setAAD(Buffer.from('Epoch backup v1'));
    const body = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
    return JSON.stringify({ v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), body: body.toString('base64') });
  } finally { k.fill(0); }
}
async function decrypt(raw, password) {
  if (Buffer.byteLength(raw) > MAX * 2) throw new Error('Archive is too large');
  const a = JSON.parse(raw);
  if (a.v !== 1 || ['salt', 'iv', 'tag', 'body'].some(k => typeof a[k] !== 'string') || Buffer.from(a.salt, 'base64').length !== 16 || Buffer.from(a.iv, 'base64').length !== 12 || Buffer.from(a.tag, 'base64').length !== 16) throw new Error('Invalid archive');
  const k = await key(password, Buffer.from(a.salt, 'base64'));
  const open = aad => {
    const cipher = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(a.iv, 'base64'));
    cipher.setAAD(Buffer.from(aad)); cipher.setAuthTag(Buffer.from(a.tag, 'base64'));
    return JSON.parse(Buffer.concat([cipher.update(Buffer.from(a.body, 'base64')), cipher.final()]).toString());
  };
  let parsed;
  try {
    try { parsed = open('Epoch backup v1'); }
    catch { parsed = open('Dot backup v1'); }
  } finally { k.fill(0); }
  return validate(parsed);
}
function validate(data) {
  if (data?.v !== 1 || !Array.isArray(data.files) || data.files.length > 20000) throw new Error('Invalid archive');
  const seen = new Map(); let size = 0;
  for (const f of data.files) {
    if (typeof f?.name !== 'string' || !allowed(f.name) || seen.has(f.name) || typeof f.data !== 'string' || f.sealed !== SEALED.has(path.basename(f.name))) throw new Error('Invalid archive entry');
    seen.set(f.name,f); size += Buffer.byteLength(f.data, 'base64'); if (size > MAX) throw new Error('Archive is too large');
  }
  for (const f of data.files) if (DRAFT.test(f.name)) {
    const core=require('./pages/draw-core'), board=seen.get(f.name.replace('/board-drafts/','/drawings/'));
    if (!board || Buffer.byteLength(f.data,'base64') > core.LIMITS.bytes*2+4096 ||
        Buffer.byteLength(board.data,'base64') > core.LIMITS.bytes+65536) throw new Error('Invalid board draft');
    try {
      const current=require('./drawings').validate(JSON.parse(Buffer.from(board.data,'base64')));
      if (current.id !== path.basename(f.name,'.json')) throw new Error('Wrong board');
      const d=JSON.parse(Buffer.from(f.data,'base64'));
      core.scene(d.before); core.scene(d.after);
    } catch { throw new Error('Invalid board draft'); }
  }
  return data;
}
// Restoring a settled drawing over a pending proposal would attach the local
// Undo record to an unrelated version. Never clear an unmatched local file.
function checkDrawingReviews(root,data) {
  const names=new Set(data.files.map(f=>f.name));
  for (const name of names) if (DRAWING.test(name)) {
    const draft=name.replace('/drawings/','/board-drafts/');
    if (!names.has(draft) && stat(safePath(root,draft))) throw new Error('Keep or undo pending drawing changes before restoring');
  }
}
async function collect(root, safe, secrets = false) {
  const files = []; let size = 0;
  async function walk(dir, prefix = '') {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = prefix + d.name;
      if (d.isSymbolicLink()) { if (allowed(name)) throw new Error('Linked store cannot be backed up'); continue; }
      if (d.isDirectory()) {
        const link = /^Shared\/plugins\/[a-z0-9-]+$/.test(name) && readJson(path.join(dir, d.name, '.unpacked.json'), 8192);
        if (link?.path) {
          const snapshot = require('./plugin-format').snapshot(link.path);
          for (const [entry, data] of Object.entries({ 'epoch-plugin.json': Buffer.from(JSON.stringify(snapshot.manifest)).toString('base64'), ...snapshot.files })) { const fileName = name + '/' + entry; if (!allowed(fileName)) throw new Error('Unsupported plugin path'); size += Buffer.byteLength(data, 'base64'); if (size > MAX) throw new Error('Backup exceeds 192 MB'); files.push({ name: fileName, data, sealed: false }); }
          continue;
        }
        if (['Profiles', 'Shared', 'Shared/plugins'].includes(name) || /^Profiles\/(default|[a-z0-9]{8})(\/plugin-versions|\/docs|\/docs\/assets|\/docs\/drawings|\/docs\/board-drafts|\/art|\/captures)?$/.test(name) || name.startsWith('Shared/plugins/')) await walk(path.join(dir, d.name), name + '/'); continue; }
      if (!allowed(name) || (!secrets && ['vault.bin', 'autofill.bin'].includes(d.name))) continue;
      const file = safePath(root, name); if (fs.statSync(file).size > MAX - size) throw new Error('Backup exceeds 192 MB');
      let buf = fs.readFileSync(file), sealed = SEALED.has(d.name);
      if (sealed) buf = Buffer.from((await safe.decryptStringAsync(buf)).result);
      size += buf.length; if (size > MAX) throw new Error('Backup exceeds 192 MB');
      files.push({ name, data: buf.toString('base64'), sealed });
    }
  }
  await walk(root); return { v: 1, at: Date.now(), files };
}
async function writeArchive(root, folder, password, safe, secrets, prefix = 'Epoch-backup-') {
  if (!folder || !fs.statSync(folder,{throwIfNoEntry:false})?.isDirectory()) throw Object.assign(new Error('Choose an available backup folder'), { code:'ENOENT' });
  const archive = await encrypt(await collect(root, safe, secrets), password);
  const file = path.join(folder, prefix + Date.now() + '-' + crypto.randomBytes(3).toString('hex') + '.epochbackup');
  if (writePrivate(file, archive) === false) throw new Error('Could not write the backup');
  return file;
}
// Restoration runs before migration or any profile opens. The archive is
// authenticated on import. These digests check the actual staged bytes (after
// local re-encryption) and distinguish an addition from an untouched original.
const restoreFailure = () => Object.assign(new Error('Could not verify the restore transaction'), {code:'RESTORE_BLOCKED'});
const stat = file => fs.lstatSync(file, {throwIfNoEntry:false});
function digest(file) {
  const info = stat(file);
  if (!info) return null;
  if (!info.isFile()) throw restoreFailure();
  const fd = fs.openSync(file, 'r'), hash = crypto.createHash('sha256');
  try {
    const buffer = Buffer.allocUnsafe(Math.min(128 * 1024, info.size || 1));
    let n;
    while ((n = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0,n));
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}
function retire(dir) {
  // A crash during recursive deletion must never leave a live rollback entry.
  fs.renameSync(dir, dir + '.done');
  try { fs.rmSync(dir + '.done', {recursive:true}); } catch {}
}
function applyPending(root) {
  const dir = path.join(root,'.restore'), manifest = path.join(dir,'manifest.json');
  const originals = path.join(dir,'old'), staged = path.join(dir,'new');
  try { fs.rmSync(dir + '.done', {recursive:true,force:true}); } catch {}
  const pending = stat(dir);
  if (!pending) return;
  if (!pending.isDirectory() || stat(dir + '.done')) throw restoreFailure();
  const record = stat(manifest);
  if (!record) {
    if (stat(originals)) throw restoreFailure();
    retire(dir); // interrupted staging, before any file could have moved
    return {rolledBack:true};
  }
  if (!record.isFile() || record.size > 32*1024*1024) throw restoreFailure();
  const tx = JSON.parse(fs.readFileSync(manifest,'utf8'));
  const names = tx?.names, hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  const legacy = tx?.v === undefined;
  if ((!legacy && tx.v!==1) || !Array.isArray(names) || names.length > 20000 ||
      names.some(n => typeof n!=='string' || !allowed(n)) || new Set(names).size!==names.length ||
      (tx.applying !== undefined && typeof tx.applying!=='boolean') ||
      (!legacy && (!Array.isArray(tx.incoming) || tx.incoming.length!==names.length || !tx.incoming.every(hash))) ||
      (!legacy && tx.applying && (!Array.isArray(tx.previous) || tx.previous.length!==names.length || !tx.previous.every(v=>v===null || hash(v))))) throw restoreFailure();
  const part = (base,name) => stat(base) ? safePath(base,name) : path.join(base,name);
  const rows = names.map(name => ({dest:safePath(root,name), old:part(originals,name), next:part(staged,name)}));

  function rollback() {
    for (let i=rows.length-1;i>=0;i--) {
      const {old,dest,next} = rows[i], saved = digest(old), live = digest(dest);
      if (saved!==null) {
        if (tx.previous && (saved!==tx.previous[i] || (live!==null && live!==saved && live!==tx.incoming[i]))) throw restoreFailure();
        if (live!==saved) writePrivate(dest,fs.readFileSync(old));
        if (digest(dest)!==saved) throw restoreFailure();
      } else if (tx.previous && live===tx.previous[i]) {
        continue; // never visited, or already put back on an earlier retry
      } else if (tx.previous?.[i]===null && live===tx.incoming[i] && !stat(next)) {
        // Only undo a proven addition. Missing staging alone is never permission
        // to delete an existing file. Keep the bytes until rollback is complete.
        fs.renameSync(dest,next);
      } else if (tx.previous || (!stat(next) && live!==null)) {
        throw restoreFailure(); // ambiguous legacy state or missing recovery copy
      }
    }
    retire(dir);
    return {rolledBack:true};
  }
  if (tx.applying) return rollback();
  if (stat(originals)) throw restoreFailure();
  // Never apply an older backup over a newer profile, or import a format
  // that this reader cannot open. Already started rollback always runs first.
  const formats = require('./data-format');
  formats.checkTree(root);
  formats.checkTree(staged);
  const incoming = rows.map(r => digest(r.next));
  if (incoming.some((v,i)=>!v || (!legacy && v!==tx.incoming[i]))) {
    retire(dir); // the staged backup is incomplete, no live file was touched
    return {rolledBack:true};
  }
  const previous = rows.map(r => digest(r.dest));
  Object.assign(tx,{v:1,applying:true,incoming,previous});
  const journal = JSON.stringify(tx);
  if (Buffer.byteLength(journal) > 32*1024*1024) throw restoreFailure();
  writePrivate(manifest,journal);
  if (fs.readFileSync(manifest,'utf8')!==journal) throw restoreFailure();
  try {
    for (const {dest,old,next} of rows) {
      fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
      if (stat(dest)) { fs.mkdirSync(path.dirname(old),{recursive:true,mode:0o700}); fs.renameSync(dest,old); }
      fs.renameSync(next,dest);
    }
    retire(dir);
    return {restored:true};
  } catch { return rollback(); }
}
async function stage(root, data, safe) {
  validate(data); checkDrawingReviews(root,data);
  const dir = path.join(root, '.restore');
  if (fs.existsSync(dir)) throw new Error('A restore is already waiting');
  fs.mkdirSync(dir, { mode: 0o700 });
  const incoming = [];
  try {
    for (const f of data.files) {
      const current = safePath(root, f.name); if (fs.existsSync(current) && !fs.lstatSync(current).isFile()) throw new Error('Archive destination is not a file');
      const dest = path.join(dir, 'new', f.name); fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
      const bytes = Buffer.from(f.data, 'base64'), local = f.sealed ? await safe.encryptStringAsync(bytes.toString()) : bytes;
      writePrivate(dest,local);
      incoming.push(crypto.createHash('sha256').update(local).digest('hex'));
    }
    require('./data-format').checkTree(path.join(dir,'new'));
    writePrivate(path.join(dir, 'manifest.json'), JSON.stringify({ v:1, names:data.files.map(f => f.name), incoming }));
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
}
const html = items => '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<DL><p>\n' + items.map(b => `<DT><A HREF="${esc(b.url)}">${esc(b.title || b.url)}</A>`).join('\n') + '\n</DL><p>\n';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const csv = items => 'URL,Title,Space,Last visit,Visits\r\n' + items.map(b => [b.url, b.title, b.space, b.last, b.count].map(v => '"' + String(v ?? '').replace(/^[\s\x00-\x1f]*[=+@-]/, "'$&").replace(/"/g, '""') + '"').join(',')).join('\r\n');
// Only these fixed reasons can leave main. Never include a path, archive content
// or an error from a store or encryption provider in a scheduled notification.
const PROBLEMS = {
  profiles:'Unlock all profiles to back up',
  tasks:'Waiting for agent tasks to finish',
  editors:'Finish editing or save changes in Notes and drawings',
  stores:'History or chats could not be saved, so nothing was backed up',
  folder:'Check the backup folder and its permissions',
  space:'Free up space in the backup folder',
  size:'Backup exceeds 192 MB',
  password:'Choose a password to restart weekly backups',
  config:'Backup settings could not be saved',
  save:'Could not save the backup'
};
function problemOf(e) {
  if (e?.message === 'Unlock all profiles first') return 'profiles';
  if (e?.message === 'Finish agent work first') return 'tasks';
  if (e?.message === PROBLEMS.editors) return 'editors';
  if (e?.message === PROBLEMS.stores) return 'stores';
  if (e?.message === 'Backup exceeds 192 MB' || e?.message === 'Archive is too large') return 'size';
  if (['EACCES','EPERM','ENOENT','ENOTDIR','EROFS'].includes(e?.code)) return 'folder';
  if (e?.code === 'ENOSPC' || e?.code === 'EDQUOT') return 'space';
  return 'save';
}
function publicStatus(c) {
  const last = Number.isSafeInteger(c.last) && c.last > 0 ? c.last : null;
  const problem = c.weekly && Object.hasOwn(PROBLEMS, c.problem) ? c.problem : null;
  return { ok:true, folder:c.folder || '', weekly:!!c.weekly, secrets:c.secrets === true, last,
    next:c.weekly && last ? last + WEEK : null, problem, detail:problem ? PROBLEMS[problem] : '' };
}
const ownArchives = c => Array.isArray(c.recent) ? c.recent.filter(n => typeof n === 'string' && /^Epoch-weekly-\d+-[a-f0-9]{6}\.epochbackup$/.test(n)).slice(0,4) : [];
function register(ctx, { safeStorage } = {}) {
  const profiles = ctx.profiles || require('./profiles');
  for (const P of profiles.list()) if (P.dir && !P.incognito) try { pruneImports(P.dir); } catch {}
  const root = ctx.root, safe = () => safeStorage || require('electron').safeStorage, pending = new Map(); let busy = false;
  const configFile = P => path.join(P.dir, 'backup.bin');
  async function config(P) {
    const r = await readSealed(configFile(P), safe(), 16384);
    if (r.state === 'locked') throw new Error('Backup password is locked');
    const data = r.state === 'ok' && r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {};
    // The folder is sealed. Resolve a ported path on read without opening or re-encrypting any secrets at startup.
    if (data.folder && readJson(path.join(root, '.ported-from-dot'), 256)?.count > 0) {
      data.folder = require('./port-dot').moved(data.folder, path.join(path.dirname(root), 'Dot'), root);
    }
    return data;
  }
  const issues = new Map();
  function changed(P) { ctx.forProfile?.(P)?.sendToAll?.('settings', 'backup:changed', {}); }
  async function save(P,c) {
    const bytes = await safe().encryptStringAsync(JSON.stringify(c));
    if (bytes.length > 16384 || writePrivate(configFile(P), bytes) === false) throw new Error(PROBLEMS.config);
    issues.delete(P.id);
    changed(P);
  }
  async function exclusive(fn) { if (busy) throw new Error('Backup is busy'); busy = true; try { return await fn(); } finally { busy = false; } }
  function checkReady() {
    if (profiles.list().some(P => !profiles.isUnlocked(P))) throw new Error('Unlock all profiles first');
    if (profiles.list().some(P => require('./takeover').list(P).length)) throw new Error('Finish agent work first');
  }
  async function flush({ editors = true } = {}) {
    checkReady();
    if (editors && ctx.windows && !await require('./docs').flushForBackup(ctx.windows())) throw new Error(PROBLEMS.editors);
    checkReady();
    ctx.saveSessions?.();
    for (const P of profiles.list()) for (const name of ['history', 'bookmarks', 'chat-store', 'memories']) {
      const mod = require('./' + name);
      if (mod.of.has(P.id) && await mod.of(P).flush?.() === false) throw new Error(PROBLEMS.stores); // §457: an archive of the older file would pass for a new backup
    }
  }
  const pick = async (pc, opts) => { const { dialog } = require('electron'); return pc.win() ? dialog.showOpenDialog(pc.win(), opts) : dialog.showOpenDialog(opts); };
  ctx.handle('backup:status', async (_, { profile }) => {
    const c = await config(profile);
    return publicStatus({ ...c, problem:issues.get(profile.id) || c.problem });
  }, 'settings');
  ctx.handle('backup:folder', async (_, { profile, ctx: pc }) => {
    const r = await pick(pc, { properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return { ok: false, error: 'cancelled' };
    return exclusive(async () => {
      const c = await config(profile);
      if (c.folder !== r.filePaths[0]) {
        c.folder = r.filePaths[0];
        delete c.last; delete c.recent; delete c.problem;
        try { await save(profile, c); } catch { throw new Error(PROBLEMS.config); }
      }
      return { ok:true, folder:c.folder };
    });
  }, 'settings');
  ctx.handle('backup:weekly', ({ enabled }, { profile }) => exclusive(async () => {
    const c = await config(profile);
    if (typeof enabled !== 'boolean' || enabled && !c.password) throw new Error('Save a backup password first');
    c.weekly = enabled;
    if (!enabled) { delete c.password; delete c.problem; }
    try { await save(profile,c); } catch { throw new Error(PROBLEMS.config); }
    return { ok:true };
  }), 'settings');
  ctx.handle('backup:now', ({ password, secrets, weekly, folder }, { profile }) => exclusive(async () => {
    const c = await config(profile);
    if (!c.folder) throw new Error('Choose a backup folder');
    if (folder !== undefined && folder !== c.folder) throw new Error('The backup folder changed. Check it and try again.');
    if (typeof password !== 'string' || password.length < 10 || password.length > 1024) throw new Error('Use a password of 10–1024 characters');
    let file;
    try { await flush(); file = await writeArchive(root, c.folder, password, safe(), secrets === true); }
    catch (e) { throw new Error(PROBLEMS[problemOf(e)]); }
    try {
      await save(profile, { folder:c.folder, ...(weekly === true ? { password } : {}), secrets:secrets === true, weekly:weekly === true,
        recent:ownArchives(c), last:Date.now() });
    } catch { throw new Error('Archive saved, but backup settings were not updated'); }
    return { ok: true, file };
  }), 'settings');
  ctx.handle('backup:preview', ({ password }, { profile, ctx: pc }) => exclusive(async () => {
    pending.delete(profile.id);
    const r = await pick(pc, { properties: ['openFile'], filters: [{ name: 'Epoch backup', extensions: ['epochbackup', 'dotbackup'] }] }); if (r.canceled) return { ok: false, error: 'cancelled' };
    if (fs.statSync(r.filePaths[0]).size > MAX * 2) throw new Error('Archive is too large');
    const data = await decrypt(fs.readFileSync(r.filePaths[0], 'utf8'), password), id = crypto.randomBytes(16).toString('hex');
    checkDrawingReviews(root,data);
    pending.set(profile.id, { id, data, password, at: Date.now() });
    setTimeout(() => { if (pending.get(profile.id)?.id === id) pending.delete(profile.id); }, 10 * 60000).unref();
    return { ok: true, id, files: data.files.map(f => ({ name: f.name, action: fs.existsSync(safePath(root, f.name)) ? 'Replace' : 'Add' })) };
  }), 'settings');
  ctx.handle('backup:restore', ({ id }, { profile }) => exclusive(async () => {
    const p = pending.get(profile.id); if (!p || p.id !== id || Date.now() - p.at > 10 * 60000) throw new Error('Preview the archive again');
    await flush(); const c = await config(profile); if (!c.folder) throw new Error('Choose a safety backup folder first');
    const safety = await writeArchive(root, c.folder, p.password, safe(), true, 'Epoch-safety-');
    await stage(root, p.data, safe()); pending.delete(profile.id);
    if (!ctx.isTest) {
      // §211: the owner may stay (an unsaved page said no). Unstage the restore then, so it never lands days later over
      // newer data; the owner restores again when ready.
      require('./launch-guard').onQuit(ctx.app, () => ctx.app.relaunch(), () => { try { fs.rmSync(path.join(root, '.restore'), { recursive: true, force: true }); process.stderr.write('restore cancelled: Epoch did not quit\n'); } catch {} });
      ctx.app.quit();
    }
    return { ok: true, safety };
  }), 'settings');
  ctx.handle('backup:export', async ({ kind }, { profile, ctx: pc }) => {
    if (!['bookmarks', 'history'].includes(kind)) throw new Error('Choose bookmarks or history');
    await flush({editors:false}); const r = await require('electron').dialog.showSaveDialog(pc.win(), { defaultPath: kind + (kind === 'bookmarks' ? '.html' : '.csv') }); if (r.canceled) return { ok: false, error: 'cancelled' };
    const data = readJson(path.join(profile.dir, kind + '.json'), MAX), items = data?.items || data?.entries || [];
    writePrivate(r.filePath, kind === 'bookmarks' ? html(items) : csv(items)); return { ok: true };
  }, 'settings');
  async function scheduled(P) {
    const c = await config(P);
    if (!c.weekly || Date.now() - (c.last || 0) < WEEK) return;
    let problem, file;
    if (!c.password || !c.folder) problem = c.folder ? 'password' : 'folder';
    else try {
      await flush();
      file = await writeArchive(root, c.folder, c.password, safe(), c.secrets, 'Epoch-weekly-');
    } catch (e) { problem = problemOf(e); }
    if (problem) {
      if (c.problem !== problem) {
        await save(P,{...c,problem});
        if (!['tasks','profiles','editors'].includes(problem)) ctx.notify?.({ title:'Epoch · weekly backup', body:PROBLEMS[problem] });
      }
      return;
    }
    const recent = [path.basename(file),...ownArchives(c)];
    delete c.problem;
    await save(P,{...c,last:Date.now(),recent:recent.slice(0,4)});
    // Other profiles and devices may use this folder too. Only retire names
    // this very schedule recorded, after the new archive and config are safe.
    for (const name of recent.slice(4)) {
      const old = path.join(c.folder,name);
      try { if (stat(old)?.isFile()) fs.unlinkSync(old); } catch { /* leave the older copy */ }
    }
  }
  const weekly = async () => {
    if (busy) return; // a manual operation owns the archive, retry on the next tick
    await exclusive(async () => {
      for (const P of profiles.list()) {
        if (P.incognito || !profiles.isUnlocked(P)) continue;
        try { await scheduled(P); }
        catch {
          if (issues.has(P.id)) continue;
          issues.set(P.id,'config');
          changed(P);
          ctx.notify?.({title:'Epoch · weekly backup', body:'Check backup settings in Epoch'});
        }
      }
    });
  };
  if (!ctx.isTest) {
    const timer = setInterval(weekly, 3600000); timer.unref(); setTimeout(weekly, 20000).unref();
  }
  return { weekly };
}
// Local pre-import rollback snapshot: ciphertext is copied as-is, never decrypted into an archive.
async function beforeImport(P, session) {
  if (!P?.dir || P.incognito) throw new Error('A local target profile is required');
  return require('./store-transaction').run(P.dir, async () => {
    await Promise.all([require('./vault').of(P).ready, require('./wallet').of(P).ready]);
    return snapshotImport(P, session);
  });
}
async function snapshotImport(P, session) {
  if (!P?.dir || P.incognito) throw new Error('A local target profile is required');
  const history = require('./history');
  if (history.of.has(P.id)) await history.of(P).flush?.();
  await session?.cookies?.flushStore?.();
  const folder = path.join(P.dir, 'import-backups', Date.now() + '-' + crypto.randomBytes(3).toString('hex'));
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  try {
    for (const name of FILES) {
      const from = path.join(P.dir, name); if (!fs.existsSync(from)) continue;
      if (!fs.lstatSync(from).isFile()) throw new Error('Linked or invalid profile store');
      const dest = path.join(folder, name); await fs.promises.copyFile(from, dest); fs.chmodSync(dest, 0o600);
    }
    const storage = session?.getStoragePath?.();
    if (storage) for (const name of ['Cookies', 'Network/Cookies']) for (const suffix of ['', '-wal', '-journal']) {
      const from = path.join(storage, name + suffix); if (!fs.existsSync(from)) continue;
      const dest = path.join(folder, 'session', name + suffix); fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
      await fs.promises.copyFile(from, dest); fs.chmodSync(dest, 0o600);
    }
    pruneImports(P.dir); // 155: only this newest snapshot stays; older ones held cookies and history that were since cleared
    return folder;
  } catch (e) { fs.rmSync(folder, { recursive: true, force: true }); throw e; }
}
const IMPORT_DIR = /^(\d{13})-[a-f0-9]{6}$/;
/** 155: keep the newest pre-import snapshot of a profile, and not even that one past a week. */
function pruneImports(dir, now = Date.now()) {
  const root = path.join(dir, 'import-backups'); let names = [];
  try { if (!fs.lstatSync(root).isSymbolicLink()) names = fs.readdirSync(root).filter(n => IMPORT_DIR.test(n)).sort().reverse(); } catch {}
  for (const [i, n] of names.entries()) if (i > 0 || now - Number(IMPORT_DIR.exec(n)[1]) > WEEK) fs.rmSync(path.join(root, n), { recursive: true, force: true });
}
/** 155: clearing history or cookies also removes the copies of them an import kept. */
function clearImports(P) { if (P?.dir && !P.incognito) fs.rmSync(path.join(P.dir, 'import-backups'), { recursive: true, force: true }); }
module.exports = { beforeImport, pruneImports, clearImports, encrypt, decrypt, collect, stage, applyPending, validate, allowed, safePath, html, csv, register, MAX };
if (require.main === module) require('./test/phase-f').backup().catch(e => { console.error(e); process.exitCode = 1; });
