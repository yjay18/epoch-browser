// Owner-only web panels, outside the tab/agent registry. Each panel keeps its own profile-bound session.
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const settings = require('./settings-store');
const profiles = require('./profiles');
const STRIP = 40, HEADER = 34;
const sessions = new Map();
let ctx;
const partition = (P, id) => `persist:panel-${P.id}-${id}`;
function sessionFor(P, id) {
  if (P.incognito) throw new Error('Panels are unavailable in incognito');
  const key = partition(P, id);
  if (!sessions.has(key)) {
    const ses = require('electron').session.fromPartition(key);
    require('./spaces').prepare(ses, 'panel-' + id, P);
    sessions.set(key, { ses, P });
  }
  return sessions.get(key).ses;
}
function config(P) { return settings.of(P).get('sidebar'); }
function state(W) { const c = config(W.profile); return { ...c, enabled: !W.profile.incognito && c.enabled, active: W.panelId || null }; }
function chrome(W, surface) {
  const view = new (require('electron').WebContentsView)({ webPreferences: { ...W.phasePrefs, preload: path.join(__dirname, 'preload-shell.js'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const wc = view.webContents;
  profiles.tag(wc, W.profile); require('./looks').attach(wc, W.profile, 'shell');
  wc.on('will-navigate', e => e.preventDefault()); wc.on('will-redirect', e => e.preventDefault()); wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('did-finish-load', () => wc.send('sidebar:update', state(W)));
  W.win.contentView.addChildView(view);
  wc.loadFile(path.join(__dirname, 'shell', 'index.html'), { query: { surface } }).catch(() => {});
  return view;
}
function sync(W) {
  const s = state(W);
  for (const [id, view] of W.panels || []) if (!s.panels.some(p => p.id === id)) { W.win.contentView.removeChildView(view); if (!view.webContents.isDestroyed()) view.webContents.close(); W.panels.delete(id); }
  if (!s.enabled || (W.panelId && !s.panels.some(p => p.id === W.panelId))) W.panelId = null;
  if (s.enabled && !W.sidebarView) W.sidebarView = chrome(W, 'sidebar');
  for (const v of [W.shellView, W.tabRail, W.sidebarView, W.panelBar]) if (v && !v.webContents.isDestroyed()) v.webContents.send('sidebar:update', state(W));
}
function open(W, id) {
  if (W.profile.incognito || !config(W.profile).enabled) return false;
  W.panels ||= new Map();
  const p = config(W.profile).panels.find(p => p.id === id);
  if (!p) return false;
  if (W.panelId === id) { W.panelId = null; sync(W); return true; }
  if (!W.panels.has(id)) {
    const view = new (require('electron').WebContentsView)({ webPreferences: { ...W.phasePrefs, ...require('./tabs').tabPrefs(), session: sessionFor(W.profile, id), sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const wc = view.webContents;
    profiles.tag(wc, W.profile);
    require('./safe-browsing').watch(W.profile, wc);
    const off = require('./blocker').watch(W.profile, null, wc);
    wc.once('destroyed', () => { if (typeof off === 'function') off(); });
    const guard = (e, url) => { if (!/^https?:\/\//i.test(e.url || url || '')) e.preventDefault(); };
    wc.on('will-navigate', guard); wc.on('will-redirect', guard);
    // Popups cannot create tabs, bypass the panel's session or enroll a panel in an agent task.
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-attach-webview', e => e.preventDefault());
    view.setVisible(false); W.win.contentView.addChildView(view); W.panels.set(id, view);
    wc.loadURL(p.url).catch(() => {});
  }
  W.panelId = id;
  if (!W.panelBar) W.panelBar = chrome(W, 'panelbar');
  sync(W);
  return true;
}
function layout(W, { width, height, top, bottom, page, rail, right }) {
  sync(W);
  const on = state(W).enabled && !page, strip = on ? STRIP : 0;
  const panel = on && W.panelId ? Math.min(config(W.profile).width, Math.max(0, width - strip - rail - right - 240)) : 0;
  const y = bottom ? 0 : top, h = Math.max(0, height - top);
  if (W.sidebarView) { W.sidebarView.setVisible(on); W.sidebarView.setBounds({ x: 0, y, width: STRIP, height: h }); }
  if (W.panelBar) { W.panelBar.setVisible(panel > 0); W.panelBar.setBounds({ x: strip + rail, y, width: panel, height: HEADER }); }
  for (const [id, view] of W.panels || []) {
    view.setVisible(panel > 0 && id === W.panelId);
    view.setBounds({ x: strip + rail, y: y + HEADER, width: panel, height: Math.max(0, h - HEADER) });
  }
  return { strip, panel: panel ? panel + 1 : 0 }; // a 1 px window-colour gutter keeps a white panel apart from a white page
}
function dispose(W) {
  for (const v of [W.sidebarView, W.panelBar, ...W.panels?.values() || []]) if (v && !v.webContents.isDestroyed()) v.webContents.close();
  W.panels?.clear();
}
function forget(P) {
  const partitions = config(P).panels.map(p => 'Partitions/' + partition(P, p.id).slice(8)), found = [];
  for (const [key, s] of sessions) if (s.P.id === P.id) { found.push(s.ses); sessions.delete(key); if (!partitions.includes('Partitions/' + key.slice(8))) partitions.push('Partitions/' + key.slice(8)); }
  // Removed pins from earlier runs still belong to this profile's deletion boundary.
  if (ctx?.root) {
    const prefix = `panel-${P.id}-`;
    let entries = []; try { entries = fs.readdirSync(path.join(ctx.root, 'Partitions'), { withFileTypes: true }); } catch {}
    for (const e of entries) if (e.isDirectory() && e.name.startsWith(prefix) && /^[a-z0-9]{1,32}$/.test(e.name.slice(prefix.length)) && !partitions.includes('Partitions/' + e.name)) partitions.push('Partitions/' + e.name);
  }
  return { partitions, sessions: found };
}
function register(c) {
  ctx = c;
  c.handle('sidebar:state', (_p, { W }) => ({ ok: true, ...state(W) }));
  c.handle('sidebar:toggle', (_p, { profile: P }) => P.incognito ? { ok: false, error: 'incognito' } : settings.of(P).set('sidebar', { ...config(P), enabled: !config(P).enabled }));
  c.handle('sidebar:open', ({ id }, { W }) => { const ok = open(W, id); if (ok) ctx.layoutWindow(W); return { ok }; });
  c.handle('sidebar:close', (_p, { W }) => { W.panelId = null; ctx.layoutWindow(W); return { ok: true }; });
  c.handle('sidebar:quick', (_p, { W }) => { W.shellView.webContents.send('sidebar:quick', {}); return { ok: true }; });
  c.handle('sidebar:configure', ({ key, value }, { profile: P }) => {
    if (P.incognito || !['sidebar', 'limiter', 'teaching', 'backgroundAgent', 'schedules'].includes(key)) return { ok: false, error: 'bad-input' };
    return settings.of(P).set(key, value);
  }, ['shell', 'settings']);
  c.handle('sidebar:menu', ({ id }, { W, profile: P }) => {
    if (P.incognito || !config(P).panels.some(p => p.id === id)) return { ok: false, error: 'bad-input' };
    require('electron').Menu.buildFromTemplate([{ label: 'Remove panel', click: () => settings.of(P).set('sidebar', { ...config(P), panels: config(P).panels.filter(p => p.id !== id) }) }]).popup({ window: W.win });
    return { ok: true };
  });
}
module.exports = { register, state, sync, open, layout, dispose, forget, partition, sessionFor, STRIP };
