// Owner-only web panels, outside the tab/agent registry. Panels share the profile session.
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const settings = require('./settings-store');
const profiles = require('./profiles');
const motion = require('./motion');
const STRIP = 52, HEADER = 34, HANDLE = 6, DEFAULT_WIDTH = 760, PERFORMANCE = '$performance', SCHEDULES = '$schedules', NOTES = '$notes';
const clampWidth = (value, width, room = width) => Math.round(Math.max(0, Math.min(Math.max(360, value), Math.floor(width * .85), room)));
let ctx;
const partition = (P, id) => `persist:panel-${P.id}-${id}`; // legacy folders: migration and profile deletion only
function sessionFor(P, id) {
  if (P.incognito) throw new Error('Panels are unavailable in incognito');
  return require('./spaces').of(P).sessionFor(require('./spaces').of(P).defaultId());
}
function config(P) { return settings.of(P).get('sidebar'); }
const unreadCount = title => { const match = /^\s*\(([1-9][0-9]{0,5})\)\s*\S/.exec(typeof title === 'string' ? title.slice(0, 500) : ''); return match ? Math.min(999, Number(match[1])) : 0; };
function state(W) { const c = config(W.profile); return { ...c, private: !!W.profile.incognito, panels: (W.profile.incognito ? [] : c.panels).map(p => ({ ...p, unread: p.showUnread === false ? 0 : W.panelUnread?.get(p.id) || 0 })), enabled: W.profile.incognito ? !!c.notes : c.enabled, active: W.panelId || null, pinned: !!W.panelPinned, showing: !!W.panelShowing, scheduleSymbols: require('./data/schedules-symbols.json'), notesSymbols: require('./data/notes-symbols.json') }; }
function chrome(W, surface, bounds) {
  const view = new (require('electron').WebContentsView)({ webPreferences: { ...W.phasePrefs, ...(surface === 'notes' && W.profile.incognito ? { session: require('./incognito').uiSession(W.profile) } : {}), preload: surface === 'notes' ? path.join(__dirname, 'pages', 'preload-docs.js') : path.join(__dirname, 'preload-shell.js'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  view.setBackgroundColor(motion.color(W.profile));
  const wc = view.webContents;
  profiles.tag(wc, W.profile); require('./looks').attach(wc, W.profile, surface === 'notes' ? 'docs' : 'shell');
  wc.on('will-navigate', e => e.preventDefault()); wc.on('will-redirect', e => e.preventDefault()); wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('did-finish-load', () => { wc.send('sidebar:update', state(W)); if (surface === 'panelresize') ctx.layoutWindow(W); });
  if (['panelresize', 'panelframe'].includes(surface)) {
    view.setBackgroundColor('#00000000');
    wc.on('render-process-gone', () => { W.panelDragging = false; ctx.layoutWindow(W); if (!wc.isDestroyed()) wc.reload(); });
    wc.on('destroyed', () => { W.panelDragging = false; });
  }
  if (surface === 'notes') wc.on('render-process-gone', () => { if (!wc.isDestroyed()) wc.reload(); }); // a crashed panel comes back, and never blocks closing
  if (bounds) view.setBounds(bounds);
  W.win.contentView.addChildView(view);
  wc.loadFile(surface === 'notes' ? path.join(__dirname, 'pages', 'notes-panel.html') : surface === 'schedules' ? path.join(__dirname, 'pages', 'schedules-panel.html') : path.join(__dirname, 'shell', 'index.html'), { query: { surface } }).catch(() => {});
  return view;
}
function sync(W) {
  const s = state(W);
  for (const id of W.panelUnread?.keys() || []) if (!s.panels.some(p => p.id === id)) W.panelUnread.delete(id);
  for (const id of W.panelURLs?.keys() || []) if (!s.panels.some(p => p.id === id)) W.panelURLs.delete(id);
  for (const [id, view] of W.panels || []) if (!s.panels.some(p => p.id === id)) { W.win.contentView.removeChildView(view); if (!view.webContents.isDestroyed()) view.webContents.close(); W.panels.delete(id); }
  if (!s.enabled || (W.panelId === NOTES && !s.notes) || (W.panelId && W.panelId !== PERFORMANCE && W.panelId !== SCHEDULES && W.panelId !== NOTES && !s.panels.some(p => p.id === W.panelId))) W.panelId = null;
  if (!W.panelId) { W.panelDragging = false; delete W.panelWidth; }
  if (s.enabled && !W.sidebarView) W.sidebarView = chrome(W, 'sidebar');
  for (const v of [W.shellView, W.tabRail, W.sidebarView, W.panelBar, W.panelDivider, W.panelFrame, W.performanceView, W.schedulesView, W.notesView]) if (v && !v.webContents.isDestroyed()) v.webContents.send('sidebar:update', state(W));
}
function panelURL(W, p) {
  const wc = W.panels?.get(p.id)?.webContents;
  return wc && !wc.isDestroyed() ? wc.getURL() || p.url : W.panelURLs?.get(p.id) || p.url;
}
function open(W, id) {
  if (id === SCHEDULES && !require('./settings-store').aiOn()) return false;
  if (!state(W).enabled || W.profile.incognito && id !== NOTES) return false;
  W.panels ||= new Map();
  const p = config(W.profile).panels.find(p => p.id === id);
  if (!p && id !== PERFORMANCE && id !== SCHEDULES && id !== NOTES || id === NOTES && !config(W.profile).notes) return false;
  const focus=require('./focus').of(W.profile);if(focus.session?.hidePanels||p&&focus.blocks(panelURL(W,p)))return false;
  if (W.panelId === id) { close(W); return true; }
  W.panelDragging = false; delete W.panelWidth; W.panelPinned = false;
  if (id === NOTES) {
    if (!W.notesView) W.notesView = chrome(W, 'notes');
  } else if (id === SCHEDULES) {
    if (!W.schedulesView) W.schedulesView = chrome(W, 'schedules');
  } else if (id === PERFORMANCE) {
    if (!W.performanceView) W.performanceView = chrome(W, 'performance');
  } else if (!W.panels.has(id)) {
    const view = new (require('electron').WebContentsView)({ webPreferences: { ...W.phasePrefs, ...require('./tabs').tabPrefs(), session: sessionFor(W.profile, id), sandbox: true, contextIsolation: true, nodeIntegration: false } });
    view.setBackgroundColor('#ffffff');
    const wc = view.webContents;
    wc.setZoomMode('isolated'); // panels share the profile session (§85); Chromium zoom is per host there, so keep the panel's own
    profiles.tag(wc, W.profile);
    require('./safe-browsing').watch(W.profile, wc);
    const off = require('./blocker').watch(W.profile, null, wc);
    wc.once('destroyed', () => { if (typeof off === 'function') off(); });
    const guard = (e, url) => { if(require('./focus').blocks(W.profile,e.url||url)){e.preventDefault();W.focusPanel||={id:W.panelId,pinned:W.panelPinned};close(W);ctx.layoutWindow(W);return;}if (!/^https?:\/\//i.test(e.url || url || '')) e.preventDefault(); };
    wc.on('will-navigate', guard); wc.on('will-redirect', guard);
    // Popups cannot create tabs, bypass the panel's session or enroll a panel in an agent task.
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-attach-webview', e => e.preventDefault());
    require('./media-player').watch(W, wc, { panelId: id });
    const unread = (_event, title) => { W.panelUnread ||= new Map(); W.panelUnread.set(id, unreadCount(typeof title === 'string' ? title : wc.getTitle())); sync(W); };
    wc.on('page-title-updated', unread); wc.on('page-favicon-updated', () => unread());
    wc.on('did-finish-load', () => wc.setZoomFactor(config(W.profile).panels.find(p => p.id === id)?.zoom || 1));
    view.setVisible(false); W.win.contentView.addChildView(view); W.panels.set(id, view);
    require('./w6-memory').watch(wc);
    wc.loadURL(W.panelURLs?.get(id) || p.url).catch(() => {});
  }
  W.panelId = id;
  if (p) W.panels.get(id).webContents.setZoomFactor(p.zoom);
  if (!W.panelBar) W.panelBar = chrome(W, 'panelbar');
  sync(W);
  return true;
}
// Only trusted chat IPC calls this path; panels never enter tabs.pageFor or the agent registry.
function ownerPanel(W) {
  if (!W || W.profile.incognito || !state(W).enabled) return null;
  const p = config(W.profile).panels.find(p => p.id === W.panelId), view = W.panels?.get(W.panelId);
  if (!p || !view?.getVisible() || view.webContents.isDestroyed()) return null;
  return { panelId: p.id, title: p.name, url: view.webContents.getURL() };
}
async function readOwnerPanel(W, expected, { signal, safetyStart, readSource }) {
  const current = ownerPanel(W);
  if (!current || current.panelId !== expected.panelId || current.url !== expected.url) throw new Error('The side panel changed. Attach it again.');
  const wc = W.panels.get(current.panelId).webContents;
  const safety = require('./safe-browsing');
  const pg = {
    url: () => wc.isDestroyed() ? '' : wc.getURL(),
    safety: since => safety.assertPage(wc, since),
    frameUrls: () => wc.mainFrame.framesInSubtree.map(f => f.url),
    async exec(code) {
      safety.assertPage(wc);
      await safety.agentCheck(wc.getURL(), W.profile, wc);
      let timer;
      try { return await Promise.race([wc.executeJavaScriptInIsolatedWorld(1001, [{ code }], true), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The side panel did not respond.')), 15000); })]); }
      finally { clearTimeout(timer); }
    }
  };
  const item = { id: 1, title: wc.getTitle(), url: current.url }, list = () => ({ activeId: 1, tabs: [item] });
  const reader = require('./page-context').session({ tabs: { list, pageFor: () => pg }, enabled: () => true, incognito: false, readSource, signal, maxReads: 1, safetyStart, onRead() {} });
  const result = await reader.call();
  const after = ownerPanel(W);
  if (!after || after.panelId !== expected.panelId || after.url !== expected.url) throw new Error('The side panel changed. Attach it again.');
  return result.page;
}
// at: where the strip starts. 0, or right of the tab rail when that has the window's left edge (§451). The strip then has the
// whole height too, and barTop is the bar's row a panel stays clear of.
function layout(W, { width, height, top, barTop = top, bottom, page, at = 0, bg = motion.color(W.profile) }) {
  sync(W);
  const on = state(W).enabled && !page, strip = on ? STRIP : 0, x = at + strip;
  const saved = config(W.profile).panels.find(p => p.id === W.panelId);
  const panel = on && W.panelId ? clampWidth(W.panelWidth ?? saved?.width ?? (W.panelId === PERFORMANCE ? W.performanceWidth : W.panelId === SCHEDULES ? W.schedulesWidth : W.panelId === NOTES ? W.notesWidth ?? 480 : null) ?? DEFAULT_WIDTH, width, width - x - HANDLE - 18) : 0;
  W.panelShowing = panel > 0;
  if (!panel) { W.panelDragging = false; delete W.panelWidth; }
  const y = bottom ? 0 : barTop, h = Math.max(0, height - barTop);
  for (const v of [W.sidebarView, W.panelBar, W.performanceView, W.schedulesView, W.notesView]) if (v) v.setBackgroundColor(bg);
  for (const v of W.panels?.values() || []) v.setBackgroundColor('#ffffff');
  if (panel && !W.panelFrame) W.panelFrame = chrome(W, 'panelframe');
  const offset = { x: -Math.max(panel, W.panelBar ? motion.target(W.panelBar).width : DEFAULT_WIDTH) - x - 18 };
  const place = (v, b, visible) => { if (v) motion.place(W.win, v, b, visible, offset); };
  place(W.panelFrame, { x, y, width: panel + 18, height: h }, panel > 0);
  place(W.performanceView, { x, y: y + HEADER, width: panel, height: Math.max(0, h - HEADER) }, panel > 0 && W.panelId === PERFORMANCE);
  place(W.notesView, { x, y: y + HEADER, width: panel, height: Math.max(0, h - HEADER) }, panel > 0 && W.panelId === NOTES);
  place(W.schedulesView, { x, y: y + HEADER, width: panel, height: Math.max(0, h - HEADER) }, panel > 0 && W.panelId === SCHEDULES);
  if (panel && !W.panelDivider) W.panelDivider = chrome(W, 'panelresize', { x: x + panel, y, width: HANDLE, height: h });
  if (W.sidebarView) motion.place(W.win, W.sidebarView, { x: at, y: bottom ? 0 : top, width: STRIP, height: Math.max(0, height - top) }, on, { x: -STRIP });
  place(W.panelBar, { x, y, width: panel, height: HEADER }, panel > 0);
  for (const [id, view] of W.panels || []) place(view, { x, y: y + HEADER, width: panel, height: Math.max(0, h - HEADER) }, panel > 0 && id === W.panelId);
  if (W.panelDivider) {
    const v = W.panelDivider, origin = x;
    place(v, W.panelDragging ? { x: origin, y, width: Math.max(0, width - origin), height: h } : { x: origin + panel, y, width: HANDLE, height: h }, panel > 0);
    if (panel) {
      W.win.contentView.addChildView(v);
      v.webContents.send('sidebar:resize', { width: panel, max: clampWidth(width, width, width - origin - HANDLE - 18), dragging: !!W.panelDragging });
    }
  }
  if (W.performanceView) W.performanceView.webContents.send('sidebar:update', state(W));
  if (W.performanceView && W.panelId !== PERFORMANCE) motion.settled().then(() => { if (W.panelId !== PERFORMANCE) require('./w6-memory').release(W, 'performanceView'); });
  if (!state(W).enabled && W.sidebarView) motion.settled().then(() => { if (!state(W).enabled) require('./w6-memory').release(W, 'sidebarView'); });
  require('./media-player').refresh(W);
  return { strip, panel: panel ? panel + HANDLE : 0 };
}
function raise(W) {
  for (const v of [W.panelFrame, W.panels?.get(W.panelId), W.performanceView, W.schedulesView, W.notesView, W.panelBar, W.panelDivider, W.sidebarView]) if (v?.getVisible()) W.win.contentView.addChildView(v);
}
function close(W, outside = false) {
  if (!W.panelId || (outside && W.panelPinned)) return false;
  const wc = require('electron').webContents.getFocusedWebContents?.();
  const restore = [W.panels?.get(W.panelId), W.panelBar, W.performanceView, W.schedulesView, W.notesView, W.panelDivider, W.panelFrame].some(v => v && v.webContents === wc);
  W.panelId = null; W.panelDragging = false; delete W.panelWidth;
  ctx.layoutWindow(W);
  if (restore && !outside) W.tabs.wcOf(W.tabs.activeId())?.focus();
  motion.settled().then(() => { if (!W.panelId) for (const key of ['panelBar', 'panelDivider', 'panelFrame', 'performanceView']) require('./w6-memory').release(W, key); });
  return true;
}
function focused(W) {
  const wc = require('electron').webContents.getFocusedWebContents();
  return !!W.panelId && [W.panels?.get(W.panelId), W.panelBar, W.notesView].some(v => v?.getVisible() && v.webContents === wc);
}
function action(W, op) {
  if (W.profile.incognito && W.panelId !== NOTES || !state(W).enabled || !W.panelId) return false;
  const p = config(W.profile).panels.find(p => p.id === W.panelId), wc = W.panels?.get(W.panelId)?.webContents;
  if (op === 'pin') { W.panelPinned = !W.panelPinned; sync(W); return true; }
  if (!p || !wc || wc.isDestroyed()) return false;
  if (op === 'menu') {
    const run = op => () => { if (W.panelId === p.id) action(W, op); };
    require('electron').Menu.buildFromTemplate([
      { label: 'Zoom out', click: run('out') },
      { label: Math.round(p.zoom * 100) + '% · Reset zoom', click: run('reset') },
      { label: 'Zoom in', click: run('in') }, { type: 'separator' },
      { label: 'Reload panel', click: run('reload') },
      require('./w6-memory').backgroundItem(W, p)
    ]).popup({ window: W.win }); return true;
  }
  if (op === 'reload') { wc.reload(); return true; }
  if (!['in', 'out', 'reset'].includes(op)) return false;
  const zoom = require('./nav-extras').step(p.zoom, op);
  settings.of(W.profile).set('sidebar', { ...config(W.profile), panels: config(W.profile).panels.map(x => x.id === p.id ? { ...x, zoom } : x) });
  wc.setZoomFactor(zoom); sync(W); return true;
}
function input(W, wc, event, key) {
  if (!W.panelId || !W.panelShowing || key.type !== 'keyDown') return;
  if (wc === W.schedulesView?.webContents || wc === W.notesView?.webContents) return;
  if (key.key === 'Escape') { event.preventDefault(); close(W); return; }
  if (![W.panelBar, W.panels?.get(W.panelId)].some(v => v?.getVisible() && v.webContents === wc)) return;
  const command = require('./shortcuts').match({ key: key.key, code: key.code, metaKey: key.meta, ctrlKey: key.control, altKey: key.alt, shiftKey: key.shift }, settings.of(W.profile).get('shortcuts'), process.platform);
  const op = { '/zoom in': 'in', '/zoom out': 'out', '/zoom reset': 'reset', '/reload': 'reload' }[command];
  if (op && action(W, op)) event.preventDefault();
}
function dispose(W) {
  for (const v of [W.sidebarView, W.panelBar, W.panelDivider, W.panelFrame, W.performanceView, W.schedulesView, W.notesView, ...W.panels?.values() || []]) if (v && !v.webContents.isDestroyed()) v.webContents.close();
  W.panels?.clear(); W.panelURLs?.clear(); delete W.panelEdit;
}
function forget(P) {
  const partitions = config(P).panels.map(p => 'Partitions/' + partition(P, p.id).slice(8)), found = [];
  // Removed pins from earlier runs still belong to this profile's deletion boundary.
  if (ctx?.root) {
    const prefix = `panel-${P.id}-`;
    let entries = []; try { entries = fs.readdirSync(path.join(ctx.root, 'Partitions'), { withFileTypes: true }); } catch {}
    for (const e of entries) if (e.isDirectory() && e.name.startsWith(prefix) && /^[a-z0-9]{1,32}$/.test(e.name.slice(prefix.length)) && !partitions.includes('Partitions/' + e.name)) partitions.push('Partitions/' + e.name);
  }
  return { partitions, sessions: found };
}
// Drafts are window-owned; a web page cannot choose a panel URL or captured favicon.
function edit(W, { tabId, url, id } = {}) {
  if (!W || W.profile.incognito) return { ok: false, error: 'incognito' };
  let panel, source;
  if (id) panel = config(W.profile).panels.find(p => p.id === id);
  else {
    const t = Object.values(W.tabs.listAll().spaces).flatMap(s => s.tabs).find(t => t.id === tabId);
    if (!t || t.url !== url || t.internal || t.isHome || !/^https?:\/\//i.test(t.url)) return { ok: false, error: 'bad-input' };
    try { const u = new URL(t.url); if (u.username || u.password) return { ok: false, error: 'bad-input' }; } catch { return { ok: false, error: 'bad-input' }; }
    panel = { id: require('node:crypto').randomUUID().replaceAll('-', ''), name: (t.title || new URL(t.url).hostname).slice(0, 40), url: t.url };
    const icon = { kind: 'favicon', value: t.favicon };
    if (require('./pages/panel-presets').validIcon(icon)) panel.icon = icon, panel.favicon = icon.value;
    source = { tabId, url };
  }
  if (!panel) return { ok: false, error: 'bad-input' };
  W.panelEdit = { panel, source };
  W.shellView.webContents.send('sidebar:edit', { panel, favicon: panel.favicon || (panel.icon?.kind === 'favicon' ? panel.icon.value : ''), editing: !!id });
  return { ok: true };
}
function saveEdit(W, { name, icon, color } = {}) {
  const draft = W.panelEdit;
  if (W.profile.incognito || !draft) return { ok: false, error: 'bad-input' };
  const old = config(W.profile), exists = old.panels.some(p => p.id === draft.panel.id);
  if (draft.source) {
    const t = Object.values(W.tabs.listAll().spaces).flatMap(s => s.tabs).find(t => t.id === draft.source.tabId);
    if (!t || t.url !== draft.source.url) return { ok: false, error: 'bad-input', message: 'The tab changed. Add it again from its menu.' };
    if (require('./takeover').list(W.profile).some(t => (t.tabs || []).includes(draft.source.tabId))) return { ok: false, error: 'busy', message: 'End the task using this tab first.' };
  } else if (!exists) return { ok: false, error: 'bad-input' };
  const panel = { ...draft.panel, name, icon, color };
  // Omitting a colour restores the original glyph/favicon/emoji colours.
  if (color === undefined) delete panel.color;
  const result = settings.of(W.profile).set('sidebar', { ...old, enabled: true, panels: exists ? old.panels.map(p => p.id === panel.id ? { ...p, name, icon, ...(color ? { color } : { color: undefined }) } : p) : [...old.panels, panel] });
  if (!result.ok) return result;
  delete W.panelEdit;
  if (draft.source) W.tabs.close(draft.source.tabId);
  if (W.panelId === panel.id) close(W);
  open(W, panel.id); ctx.layoutWindow(W);
  return { ok: true };
}
function isNotesSender(W, e) { return e.sender === W.notesView?.webContents && require('./internal-pages').senderPage(e) === 'pages/notes-panel.html'; }
// Private windows expose only Notes; site panels and persisted configuration remain refused.
function privateAllowed(W, channel) { return W?.panelId === NOTES && ['sidebar:resize', 'sidebar:action'].includes(channel); }
function register(c) {
  ctx = c;
  c.handle('sidebar:notes', async (p, { W, profile: P }) => {
    if (!p || Object.keys(p).some(k => k !== 'enabled') || typeof p.enabled !== 'boolean') return { ok: false, error: 'bad-input' };
    const views = (ctx.windows ? ctx.windows() : [W]).filter(w => w.profile === P && w.notesView && !w.notesView.webContents.isDestroyed()).map(w => w.notesView.webContents);
    if (!p.enabled && !await require('./docs').beforeLeave(views)) return { ok: false, error: 'busy', message: 'Save your Notes edits first' };
    try {
      const result = settings.of(P).set('sidebar', { ...config(P), notes: p.enabled, ...(p.enabled ? { enabled: true } : {}) });
      sync(W); ctx.layoutWindow(W); return result;
    } finally {
      for (const wc of views) if (!wc.isDestroyed()) wc.executeJavaScript('window.EpochDocs?.resume(); true').catch(() => {});
    }
  });
  c.handle('sidebar:notes-open', (p, { W }) => {
    if (Object.keys(p).length) return { ok: false, error: 'bad-input' };
    const ok = open(W, NOTES); if (ok) ctx.layoutWindow(W); return { ok };
  });
  c.handle('sidebar:edit', (payload, { W }) => edit(W, payload));
  c.handle('sidebar:save', (payload, { W }) => saveEdit(W, payload));
  c.handle('sidebar:cancel-edit', (_p, { W }) => { delete W.panelEdit; return { ok: true }; });
  c.handle('sidebar:resize', ({ width, active }, { W, profile: P }) => {
    if (P.incognito && W.panelId !== NOTES || !state(W).enabled || !W.panelId || (active !== undefined && typeof active !== 'boolean') || (width !== undefined && (!Number.isFinite(width) || width < 0))) return { ok: false, error: 'bad-input' };
    if (active !== undefined) W.panelDragging = active;
    if (width !== undefined) W.panelWidth = clampWidth(width || DEFAULT_WIDTH, W.win.getContentSize()[0]);
    if (!W.panelDragging && W.panelWidth !== undefined) {
      const c = config(P);
      if (W.panelId === PERFORMANCE) W.performanceWidth = W.panelWidth;
      else if (W.panelId === SCHEDULES) W.schedulesWidth = W.panelWidth;
      else if (W.panelId === NOTES) W.notesWidth = W.panelWidth;
      else settings.of(P).set('sidebar', { ...c, panels: c.panels.map(p => p.id === W.panelId ? { ...p, width: Math.max(360, W.panelWidth) } : p) });
      delete W.panelWidth;
    }
    ctx.layoutWindow(W); return { ok: true };
  });
  c.handle('sidebar:action', ({ op }, { W }) => ({ ok: action(W, op) }));
  c.handle('sidebar:state', (_p, { W }) => ({ ok: true, ...state(W), quickSymbols: require('./data/quick-settings-symbols.json'), performanceSymbols: require('./data/performance-symbols.json') }));
  c.handle('sidebar:toggle', (_p, { profile: P }) => P.incognito ? { ok: false, error: 'incognito' } : settings.of(P).set('sidebar', { ...config(P), enabled: !config(P).enabled }));
  c.handle('sidebar:open', ({ id }, { W }) => { const ok = open(W, id); if (ok) ctx.layoutWindow(W); return { ok }; });
  c.handle('sidebar:close', (_p, { W }) => { close(W); return { ok: true }; }, ['shell', 'schedules']);
  c.handle('sidebar:quick', (_p, { W }) => { W.shellView.webContents.send('sidebar:quick', {}); return { ok: true }; });
  c.handle('sidebar:configure', ({ key, value }, { profile: P }) => {
    if (P.incognito || !['sidebar', 'limiter', 'teaching', 'backgroundAgent', 'schedules'].includes(key)) return { ok: false, error: 'bad-input' };
    return settings.of(P).set(key, value);
  }, ['shell', 'settings']);
  c.handle('sidebar:menu', ({ id }, { W, profile: P }) => {
    if (P.incognito || !config(P).panels.some(p => p.id === id)) return { ok: false, error: 'bad-input' };
    require('electron').Menu.buildFromTemplate([{ label: 'Edit panel…', click: () => edit(W, { id }) }, { label: 'Remove panel', click: () => settings.of(P).set('sidebar', { ...config(P), panels: config(P).panels.filter(p => p.id !== id) }) }, require('./w6-memory').backgroundItem(W, config(P).panels.find(p => p.id === id))]).popup({ window: W.win });
    return { ok: true };
  });
}
module.exports = { panelURL, unreadCount, edit, saveEdit, register, state, sync, open, layout, dispose, forget, partition, sessionFor, STRIP, HANDLE, clampWidth, raise, close, focused, action, input, PERFORMANCE, NOTES, isNotesSender, privateAllowed, ownerPanel, readOwnerPanel };
