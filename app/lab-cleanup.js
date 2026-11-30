// Workspace retention is independent of Lab's per-run scratch and process cleanup.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const W = require('./lab-workspace'), { bad, plain } = require('./skill-format');
const DAY = 86400e3, RETENTIONS = Object.freeze({ never: 0, '7d': 7 * DAY, '30d': 30 * DAY, '90d': 90 * DAY });
const INDEX = 'lab-workspace-usage.json';
function json(P, file, limit, fallback) {
  const p = path.join(P.dir, file);
  let fd;
  try {
    fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > limit) bad('invalid workspace store');
    return JSON.parse(fs.readFileSync(fd, 'utf8'));
  } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}
function index(P) {
  const raw = json(P, INDEX, 8192, { v: 1, used: {} });
  if (raw?.v !== 1 || !plain(raw.used) || Object.keys(raw.used).length > 32) bad('invalid workspace usage');
  for (const [n, at] of Object.entries(raw.used)) {
    W.name(n);
    if (!Number.isSafeInteger(at) || at < 0) bad('invalid workspace usage');
  }
  return raw.used;
}
function parent(P) {
  if (P?.incognito || !P?.dir || !path.isAbsolute(P.dir)) bad('workspaces are unavailable');
  const dir = path.join(fs.realpathSync(P.dir), 'Workspaces');
  let st;
  try { st = fs.lstatSync(dir); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  if (st.isSymbolicLink() || !st.isDirectory()) bad('workspace links are refused');
  return dir;
}
function folder(P, n) {
  W.name(n);
  const base = parent(P), dir = base && path.join(base, n);
  if (!dir || path.dirname(dir) !== base) bad('workspace not found');
  const st = fs.lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) bad('workspace links are refused');
  if (fs.existsSync(path.join(base, '.lab-journal-' + n + '.json'))) bad('workspace recovery is pending');
  if (W.folder(P, n) !== dir) bad('invalid workspace path');
  return dir;
}
function inspect(P, n) {
  const root = folder(P, n); W.list(root, { strict: true });
  let entries = 0, size = 0, newest = null;
  // Check hidden scratch and deep folders too: list intentionally omits those from the Files UI.
  function walk(dir, depth) {
    if (depth > 16) bad('workspace tree is too deep');
    for (const name of fs.readdirSync(dir)) {
      if (++entries > 4096) bad('workspace tree is too large');
      const p = path.join(dir, name), st = fs.lstatSync(p);
      if (st.isSymbolicLink() || !st.isDirectory() && (!st.isFile() || st.nlink !== 1)) bad('workspace links and special files are refused');
      if (st.isDirectory()) walk(p, depth + 1);
      else { size += st.size; newest = Math.max(newest ?? 0, st.mtimeMs); }
    }
  }
  walk(root, 0);
  return { name: n, size, lastUsed: newest ?? fs.statSync(root).mtimeMs };
}
function touch(P, n, at = Date.now()) {
  if (P?.incognito) return;
  folder(P, n);
  if (!Number.isSafeInteger(at) || at < 0) bad('invalid workspace usage');
  const used = index(P), base = parent(P);
  for (const key of Object.keys(used)) {
    try { const st = fs.lstatSync(path.join(base, key)); if (!st.isDirectory() || st.isSymbolicLink()) delete used[key]; }
    catch (e) { if (e.code !== 'ENOENT') throw e; delete used[key]; }
  }
  used[n] = at;
  if (Object.keys(used).length > 32) bad('invalid workspace usage');
  require('./store').writePrivate(path.join(P.dir, INDEX), JSON.stringify({ v: 1, used }));
}
function wrote(root) {
  if (path.basename(path.dirname(root)) !== 'Workspaces' || path.basename(root).startsWith('.')) return;
  touch({ dir: path.dirname(path.dirname(root)) }, path.basename(root));
}
const typeWorkspace = id => require('./widget-types').workspace(id);
function routineUses(r, names) {
  const text = JSON.stringify(r);
  return names.filter(n => new RegExp('(^|[^a-z0-9-])' + n + '([^a-z0-9-]|$)').test(text));
}
function routineUsed(P, r, at = Date.now()) {
  if (P.incognito || !P.dir || !fs.existsSync(P.dir)) return;
  const base = parent(P); if (!base) return;
  const names = fs.readdirSync(base).filter(n => /^[a-z][a-z0-9-]{0,47}$/.test(n));
  for (const n of routineUses(r, names)) touch(P, n, at);
}
function references(P, names) {
  const refs = new Map(names.map(n => [n, new Set()]));
  const add = (n, label) => { if (refs.has(n)) refs.get(n).add(String(label || n).slice(0, 160)); };
  function scan(value, label) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.workspace === 'string') add(value.workspace, label);
    for (const v of Object.values(value)) if (v && typeof v === 'object') scan(v, label);
  }
  const dashboards = json(P, 'dashboards.json', 12 * 1024 * 1024, { dashboards: [] });
  if (!Array.isArray(dashboards.dashboards)) bad('invalid dashboard store');
  const D = require('./dashboards');
  const boards = [...dashboards.dashboards, ...(dashboards.versions || []).flatMap(v => v.dashboards || []), ...(D.of.has(P.id) ? D.of(P).state.dashboards : [])];
  for (const d of boards) {
    if (!Array.isArray(d.widgets)) bad('invalid dashboard store');
    for (const w of d.widgets) scan(w, w.title || d.name);
  }
  const types = json(P, 'widget-types.json', 16 * 1024 * 1024, { types: [], approved: {} });
  if (!Array.isArray(types.types) || !plain(types.approved)) bad('invalid widget type store');
  const T = require('./widget-types'), liveTypes = T.of.has(P.id) ? T.of(P).list() : [];
  for (const t of [...types.types, ...liveTypes]) {
    if (!t.native && typeof t.id === 'string') add(typeWorkspace(t.id), t.name);
    scan(t, t.name);
  }
  for (const id of Object.keys(types.approved)) add(typeWorkspace(id), [...types.types, ...liveTypes].find(t => t.id === id)?.name || id);
  const routines = json(P, 'routines.json', 8 * 1024 * 1024, { routines: [] });
  if (!Array.isArray(routines.routines)) bad('invalid routine store');
  const R = require('./routines'), saved = [...routines.routines, ...(R.of.has(P.id) ? R.of(P).state.routines : [])];
  for (const r of saved) {
    scan(r, r.name);
    // Routines currently store plain-language steps, rather than a separate Lab binding.
    for (const n of routineUses(r, names)) add(n, r.name);
  }
  const lab = require('./lab');
  for (const j of lab.jobs.values()) if (j.profile === P.id && ['running', 'paused'].includes(j.status)) add(j.workspace, 'Running job');
  const active = lab.active.get(P.id); if (active) add(active.workspace, 'Running job');
  if (!require('./lab-processes').available()) for (const n of names) add(n, 'Running job');
  return refs;
}
function list(P) {
  if (P.incognito) return [];
  const base = parent(P); if (!base) return [];
  const names = fs.readdirSync(base).filter(n => /^[a-z][a-z0-9-]{0,47}$/.test(n));
  const used = index(P), uses = references(P, names);
  return names.map(n => {
    try { const row = inspect(P, n); return { ...row, lastUsed: used[n] ?? row.lastUsed, uses: [...(uses.get(n) || [])] }; }
    catch { return { name: n, size: null, lastUsed: used[n] ?? null, uses: ['Unavailable'] }; }
  }).sort((a, b) => a.name.localeCompare(b.name));
}
function remove(P, n) {
  if (typeof n !== 'string') bad('invalid workspace name');
  W.name(n);
  const row = list(P).find(r => r.name === n);
  if (!row) bad('workspace not found');
  if (row.uses.length) bad('workspace is in use');
  const root = folder(P, n); inspect(P, n);
  // No awaits between the fresh store/job checks and the direct-child deletion.
  fs.rmSync(root, { recursive: true });
  const used = index(P); delete used[n];
  require('./store').writePrivate(path.join(P.dir, INDEX), JSON.stringify({ v: 1, used }));
  return { ok: true };
}
function sweep(P, at = Date.now()) {
  if (P.incognito || !P.dir) return;
  try {
    const settings = json(P, 'settings.json', 256 * 1024, {}), retention = settings.lab?.retention ?? '30d';
    if (typeof retention !== 'string' || !Object.hasOwn(RETENTIONS, retention) || !RETENTIONS[retention]) return;
    for (const row of list(P)) if (!row.uses.length && at - row.lastUsed > RETENTIONS[retention]) remove(P, row.name);
  } catch {} // An unreadable store or unsafe tree cannot authorize removal.
}
function input(p, keys) {
  if (!plain(p) || Object.keys(p).some(k => !keys.includes(k)) || keys.some(k => !Object.hasOwn(p, k))) bad('invalid workspace input');
}
function register(c) {
  if (process.platform === 'win32') return;
  for (const P of c.profiles.list()) sweep(P);
  const off = require('./settings-store').onAnyChange((P, key) => { if (key === 'lab') sweep(P); });
  c.handle('lab-workspaces:list', (p, { profile: P }) => { input(p, []); return { ok: true, workspaces: list(P) }; }, 'settings');
  c.handle('lab-workspaces:delete', (p, { profile: P }) => { input(p, ['name', 'confirmed']); if (typeof p.name !== 'string') bad('invalid workspace name'); W.name(p.name); if (p.confirmed !== true) bad('Confirm Delete first'); return remove(P, p.name); }, 'settings');
  const timer = setInterval(() => { for (const P of c.profiles.list()) sweep(P); }, DAY); timer.unref();
  c.app?.on('before-quit', () => { clearInterval(timer); off(); });
}
module.exports = { RETENTIONS, INDEX, typeWorkspace, touch, wrote, routineUsed, references, list, remove, sweep, register };
