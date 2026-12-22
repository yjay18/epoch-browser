// One row per OS process; view owners and idle lifetimes stay in main.
'use strict';
const DELAYS = { panel: 600000, chat: 600000, home: 60000, dashboard: 300000 };
const GROUPS = ['Tabs', 'Epoch', 'Panels', 'Extensions'];
let ctx, timer, running = false, delays = { ...DELAYS }, testProfile = null, testRelease = false; // test runs release nothing unless a suite opts in with _setDelays
const clocks = new WeakMap(), activity = new WeakMap(), refreshing = new WeakMap(), closing = new WeakSet();
function createClock(now = Date.now) {
  const hidden = new Map();
  return { due(key, visible, delay) { if (visible) { hidden.delete(key); return false; } if (!hidden.has(key)) hidden.set(key, now()); return now() - hidden.get(key) >= delay; },
    forget(key) { hidden.delete(key); }, retain(keys) { for (const key of hidden.keys()) if (!keys.has(key)) hidden.delete(key); } };
}
function safe(t, controlled = new Set()) {
  return !!t && !t.visible && !t.pinned && !t.split && !t.audible && !t.mediaPlaying && !t.video && !t.pip && !t.recording
    && !t.ownerTyping && !t.gated && !t.lazy && !t.sleeping && !t.loading && !controlled.has(t.id);
}
function watch(wc) {
  if (!wc || activity.has(wc)) return;
  const state = { typing: false, downloads: new Set() }; activity.set(wc, state);
  const input = (_e, i) => { if (i.type === 'keyDown' && !i.meta && !i.control && (i.key?.length === 1 || ['Backspace', 'Delete'].includes(i.key))) state.typing = true; };
  const navigation = (_e, _url, inPlace, main) => { if (main !== false && !inPlace) state.typing = false; };
  wc.on('before-input-event', input); wc.on('did-start-navigation', navigation);
  wc.once('destroyed', () => activity.delete(wc));
}
function protectedContents(wc, ignoreTyping = false) {
  const a = activity.get(wc);
  let requestedMedia = false; try { requestedMedia = require('./permissions').usedFor(wc, new URL(wc.getURL()).origin).some(p => ['camera', 'microphone', 'display-capture'].includes(p)); } catch {}
  const recording = ctx?.windows?.().some(W => { const s = require('./captions').states.get(W); return (s?.active || s?.stopping) && W.tabs.wcOf(s.tab.id) === wc; });
  return !wc || wc.isDestroyed() || recording || wc.isCurrentlyAudible?.() || wc.isBeingCaptured?.() || requestedMedia || require('./media-state').current(wc)?.eligible || !ignoreTyping && a?.typing || a?.downloads.size || /^blob:/i.test(wc.getURL?.() || '') || wc.isLoading?.() || wc.isDevToolsOpened?.();
}
function release(W, key) {
  const v = W[key]; if (!v) return false;
  require('./motion').snap(W.win); W[key] = null;
  try { W.win.contentView.removeChildView(v); if (!v.webContents.isDestroyed()) v.webContents.close(); } catch {}
  return true;
}
async function sleepPanel(W, id) {
  const v = W.panels?.get(id);
  const safeNow = () => { const p = require('./settings-store').of(W.profile).get('sidebar').panels.find(p => p.id === id); return !!v && W.panels?.get(id) === v && !(W.panelId === id && W.panelShowing) && p && !p.keepRunning && p.showUnread === false && !protectedContents(v.webContents); };
  if (!safeNow() || closing.has(v.webContents)) return false;
  await require('./media-state').reconcile(v.webContents);
  if (!safeNow() || await require('./space-sleep').unsaved(v.webContents) || !safeNow()) return false;
  const wc = v.webContents, url = wc.getURL();
  return new Promise(resolve => {
    const clean = () => { clearTimeout(timeout); closing.delete(wc); wc.removeListener('destroyed', done); wc.removeListener('will-prevent-unload', veto); };
    const veto = () => { clean(); resolve(false); };
    const done = () => {
      clean();
      if (W.panels?.get(id) === v) {
        W.panelURLs ||= new Map(); if (/^https?:\/\//i.test(url)) W.panelURLs.set(id, url);
        if (!W.win.isDestroyed()) W.win.contentView.removeChildView(v); W.panels.delete(id);
        if (W.panelId === id && W.panelShowing && !W.win.isDestroyed()) { W.panelId = null; require('./sidebar').open(W, id); ctx.layoutWindow(W); }
      }
      resolve(true);
    };
    const timeout = setTimeout(() => resolve(false), 2000); // A hung unload keeps its one cleanup hook until destruction.
    closing.add(wc); wc.once('destroyed', done); wc.once('will-prevent-unload', veto);
    try { if (safeNow()) wc.close({ waitForBeforeUnload: true }); else veto(); } catch { veto(); }
  });
}
function chatBusy(W) {
  return require('./chat-store').of(W.profile).busy() || require('./takeover').list(W.profile).some(t => t.state !== 'ended')
    || W.live?.size || W.prompts?.size || W.voiceHeld || require('./widget-service').active.has(W.profile.id) || require('./voice-realtime').active?.(W.dock?.webContents) || require('./media-ipc').active?.(W.dock?.webContents) || protectedContents(W.dock?.webContents, true);
}
// Internal controls display saved values too. Only drafts/editing/attachments are unsaved work.
function surfaceBusy(kind) {
  if (kind === 'chat') {
    const input = document.getElementById('input'), selection = document.getElementById('selectionChip');
    return !input || !!input.value.trim() || !!selection && !selection.hidden || !!document.querySelector('dialog[open]');
  }
  return document.body.classList.contains('layout-editing') || !!document.querySelector('dialog[open], .widget-note:not([hidden]), .widget-input:not(.widget-add)')
    || [...document.querySelectorAll('.widget-add')].some(e => e.value.trim());
}
async function unsavedSurface(wc, kind) {
  if (kind === 'home') return require('./space-sleep').unsaved(wc);
  let timeout;
  try { return await Promise.race([wc.executeJavaScriptInIsolatedWorld(1041, [{ code: `(${surfaceBusy})(${JSON.stringify(kind)})` }]).then(value => value !== false), new Promise(resolve => { timeout = setTimeout(() => resolve(true), 1000); })]); }
  catch { return true; } finally { clearTimeout(timeout); }
}
async function sleepChat(W) {
  const v = W.dock;
  if (!v || W.dockOpen || chatBusy(W) || await unsavedSurface(v.webContents, 'chat')) return false;
  return W.dock === v && !W.dockOpen && !chatBusy(W) && release(W, 'dock');
}
async function sleepSurface(m, id) {
  const first = m.resourceTabs().find(t => t.id === id);
  const eligible = () => {
    const t = m.resourceTabs().find(t => t.id === id), controlled = new Set(require('./takeover').list(m.profile).flatMap(t => t.tabs || []));
    return !!first && t?.wc === first.wc && (t.isHome || t.internal === 'dashboard') && safe(t, controlled) && !protectedContents(t.wc) && !refreshing.get(m.profile) && !require('./widget-service').active.has(m.profile.id);
  };
  if (!eligible() || await unsavedSurface(first.wc, first.isHome ? 'home' : 'dashboard') || !eligible()) return false;
  return m.discard(id, eligible, { surface: true });
}
function track(W) {
  if (!W.tabs || W.win.isDestroyed()) return;
  if (!clocks.has(W)) clocks.set(W, createClock());
  const clock = clocks.get(W), keys = new Set(), idle = testProfile && testProfile !== W.profile ? DELAYS : delays;
  const due = (key, visible, delay) => { keys.add(key); return clock.due(key, visible, delay); };
  if (W.dock) due('chat', W.dockOpen, idle.chat);
  if (W.ghostView) due('ghosts', W.ghostsOpen, idle.chat);
  for (const [id, v] of W.panels || []) { watch(v.webContents); due('panel:' + id, W.panelId === id && W.panelShowing, idle.panel); }
  for (const t of W.tabs.resourceTabs()) if (t.isHome || t.internal === 'dashboard') due('tab:' + t.id, t.visible, t.isHome ? idle.home : idle.dashboard);
  const bg = require('./dashboards').backgrounds.get(W.profile.id); if (bg) due('background', bg.view.getVisible(), idle.dashboard);
  clock.retain(keys);
}
async function tick() {
  if (!ctx || running || ctx.isTest && !testRelease) return;
  running = true;
  try { for (const W of ctx.windows()) {
    if (testProfile && W.profile !== testProfile) continue; // a suite's opt-in releases only its own profile
    track(W); const clock = clocks.get(W), idle = testProfile && testProfile !== W.profile ? DELAYS : delays; if (!clock || W.win.isDestroyed()) continue;
    for (const [id] of W.panels || []) if (clock.due('panel:' + id, W.panelId === id && W.panelShowing, idle.panel)) await sleepPanel(W, id);
    if (W.dock && clock.due('chat', W.dockOpen, idle.chat)) await sleepChat(W);
    if (W.ghostView && clock.due('ghosts', W.ghostsOpen, idle.chat) && !require('./ghost')._views(W.profile).length) await release(W, 'ghostView'); // like chat: kept for reopening, freed after 10 min hidden with no ghost tabs
    for (const t of W.tabs.resourceTabs()) {
      const kind = t.isHome ? 'home' : t.internal === 'dashboard' ? 'dashboard' : null;
      if (kind && clock.due('tab:' + t.id, t.visible, idle[kind])) await sleepSurface(W.tabs, t.id);
    }
    const bg = require('./dashboards').backgrounds.get(W.profile.id);
    if (bg && !bg.view.getVisible() && clock.due('background', false, idle.dashboard) && !refreshing.get(W.profile) && !protectedContents(bg.view.webContents)) require('./dashboards').closeBackground(W.profile);
    else if (bg?.view.getVisible()) clock.forget('background');
  } } finally { running = false; }
}
function owners(P, windows, managers, contents) {
  const rows = [], seen = new Set();
  const add = (wc, title, group = 'Epoch', action, end, id) => { if (!wc || wc.isDestroyed() || seen.has(wc.id)) return; seen.add(wc.id); rows.push({ wc, id: id || 'contents:' + wc.id, title, group, kind: ({ Tabs: 'Tab', Panels: 'Panel', Extensions: 'Extension' })[group] || 'Epoch', action, end }); };
  for (const W of windows) {
    const mine = W.profile === P;
    for (const [key, name] of Object.entries({ shellView: 'Bar', dock: 'Chat', tabRail: 'Tab rail', ghostView: 'Overlay: Ghosts', sidebarView: 'Overlay: Sidebar', panelBar: 'Overlay: Panel header', panelDivider: 'Overlay: Panel resize', panelFrame: 'Overlay: Panel frame', performanceView: 'Overlay: Performance', notesView: 'Overlay: Notes', navigationView: 'Overlay: Navigation', readAloudView: 'Overlay: Read aloud' })) {
      const sleep = W[key] && key === 'dock' && !W.dockOpen && !chatBusy(W) ? () => sleepChat(W) : key === 'ghostView' && !W.ghostsOpen ? () => release(W, key) : null;
      add(W[key]?.webContents, name, 'Epoch', mine && sleep ? 'Sleep' : null, mine ? sleep : null);
    }
    const panels = require('./settings-store').of(W.profile).get('sidebar').panels;
    for (const [id, v] of W.panels || []) { const p = panels.find(p => p.id === id); add(v.webContents, 'Side panel: ' + (mine ? p?.name || 'Panel' : 'Other profile'), 'Panels', mine && W.panelId !== id && !p?.keepRunning && p?.showUnread === false ? 'Sleep' : null, mine ? () => sleepPanel(W, id) : null, 'panel:' + W.win.id + ':' + id); }
    const listen = require('./captions').states.get(W);
    add(listen?.view?.webContents, 'Overlay: ' + (listen?.mode === 'notes' ? 'Notes' : 'Captions')); add(listen?.menuView?.webContents, 'Overlay: Caption menu');
    add(require('./page-selection').pending.get(W)?.view?.webContents, 'Overlay: Selection');
    add(require('./dashboards').backgrounds.get(W.profile.id)?.view?.webContents, 'Dashboard');
    for (const g of require('./ghost')._views(W.profile)) add(g.view.webContents, 'Overlay: Ghost', 'Epoch', null, null, 'ghost:' + g.id);
    for (const [registry, label] of [[require('./plugin-host').transitions, 'Transition'], [require('./plugin-host').previews, 'Look preview']]) add(registry.get(W.profile.id)?.view?.webContents, 'Overlay: ' + label);
  }
  for (const m of managers) for (const t of m.resourceTabs()) {
    const mine = m.profile === P;
    const sleep = t.internal === 'dashboard' && safe(t) && !protectedContents(t.wc) && !refreshing.get(m.profile) && !require('./widget-service').active.has(m.profile.id);
    const action = !mine || t.homeItem ? null : t.internal === 'dashboard' ? sleep ? 'Sleep' : null : 'Close tab';
    add(t.wc, t.internal === 'dashboard' ? 'Dashboard' : t.internal === 'chat' ? 'Chat' : 'Tab: ' + (mine ? t.title : 'Other profile'), t.internal || t.isHome ? 'Epoch' : 'Tabs', action, action ? () => sleep ? sleepSurface(m, t.id) : m.close(t.id) : null, 'tab:' + t.id);
  }
  const profiles = require('./profiles'), extSessions = require('./extensions')._sessions();
  for (const wc of contents) if (!seen.has(wc.id) && !wc.isDestroyed()) {
    const owner = profiles.ofWebContents(wc), match = /^chrome-extension:\/\/([a-p]{32})\//.exec(wc.getURL());
    if (match) {
      const extOwner = extSessions.get(wc.session)?.P, mine = extOwner ? extOwner === P : !owner || owner === P;
      const ext = mine ? wc.session?.extensions?.getExtension(match[1]) : null;
      add(wc, 'Extension: ' + (mine ? String(ext?.name || 'Background').slice(0, 500) : 'Other profile'), 'Extensions');
    } else {
      let title = 'Overlay: Other', group = 'Epoch';
      try {
        const url = new URL(wc.getURL());
        if (/^https?:$/.test(url.protocol)) { title = 'Tab: ' + (owner === P ? wc.getTitle().slice(0, 500) : 'Other profile'); group = 'Tabs'; }
        else title = 'Overlay: ' + (url.searchParams.get('surface') || require('node:path').basename(url.pathname, '.html') || 'Other');
      } catch {}
      add(wc, title, group);
    }
  }
  return rows;
}
function processes(metrics, rows) {
  const byPid = new Map();
  for (const r of rows) {
    const pid = r.wc && !r.wc.isDestroyed() ? r.wc.getOSProcessId() : r.pid;
    const pids = new Set([pid, ...(r.wc?.mainFrame?.framesInSubtree || []).map(f => { try { return f.osProcessId; } catch { return 0; } })]);
    for (const p of pids) if (p > 0) { if (!byPid.has(p)) byPid.set(p, []); byPid.get(p).push(p === pid ? r : { ...r, title: r.title + ' · frame', action: null, end: null }); }
  }
  return [...new Map(metrics.map(m => [m.pid, m])).values()].map(m => {
    const owners = byPid.get(m.pid) || [], only = owners.length === 1 && m.type === 'Tab' ? owners[0] : null;
    const title = m.type === 'Browser' ? 'Epoch' : m.type === 'GPU' ? 'Graphics' : /network/i.test(m.name || m.serviceName || '') ? 'Network' : owners.length ? owners.map(o => o.title).join(' · ') : m.name || m.serviceName || (m.type === 'Tab' ? 'Renderer' : m.type) || 'Utility';
    return { id: only?.id || 'process:' + m.pid, pid: m.pid, title, kind: owners[0]?.kind || owners[0]?.group || 'Epoch', group: owners.every(o => o.group === owners[0]?.group) ? owners[0]?.group || 'Epoch' : 'Epoch', shared: owners.length > 1,
      memory: (m.memory?.workingSetSize || 0) / 1024, cpu: m.cpu?.percentCPUUsage || 0, canEnd: !!only?.end && !!only.action, canSleep: !!only?.end && only.action === 'Sleep', action: only?.end ? only.action : null };
  });
}
function summarize(items) {
  const breakdown = Object.fromEntries(GROUPS.map(g => [g, 0]));
  for (const r of items) breakdown[r.group || 'Epoch'] += r.memory;
  return { total: items.reduce((n, r) => n + r.memory, 0), breakdown, groups: GROUPS.map(name => ({ name, memory: breakdown[name], items: items.filter(r => r.group === name) })) };
}
function snapshot(P, context = ctx, metrics = context.app.getAppMetrics()) {
  const { webContents } = require('electron'), contents = webContents.getAllWebContents();
  const rows = owners(P, context.windows(), require('./tabs').allManagers(), contents), items = processes(metrics, rows);
  return { rows, items, ...summarize(items) };
}
function backgroundItem(W, p) {
  return { label: 'Keep running in background', type: 'checkbox', checked: !!p.keepRunning, click: item => {
    const store = require('./settings-store').of(W.profile), c = store.get('sidebar');
    if (!W.profile.incognito && c.panels.some(x => x.id === p.id)) store.set('sidebar', { ...c, panels: c.panels.map(x => x.id === p.id ? { ...x, keepRunning: item.checked === true } : x) });
  } };
}
function register(c) {
  ctx = c;
  c.app.on('web-contents-created', (_e, wc) => watch(wc));
  require('./spaces').onSession(ses => ses.on('will-download', (_e, item, wc) => { if (!wc) return; watch(wc); const a = activity.get(wc); a.downloads.add(item); item.once('done', () => a.downloads.delete(item)); }));
  timer = setInterval(() => tick().catch(() => {}), 5000); timer.unref(); c.app.once('will-quit', () => clearInterval(timer));
}
module.exports = { DELAYS, GROUPS, createClock, safe, watch, protectedContents, release, sleepPanel, chatBusy, surfaceBusy, track, tick, owners, processes, summarize, snapshot, register, backgroundItem,
  refresh(P, delta) { refreshing.set(P, Math.max(0, (refreshing.get(P) || 0) + delta)); },
  _setDelays(value, profile = null) { if (!ctx?.isTest) throw Error('test only'); if (value !== null && (!value || typeof value !== 'object' || Object.entries(value).some(([k, v]) => !Object.hasOwn(DELAYS, k) || !Number.isInteger(v) || v < 0 || v > DELAYS[k]))) throw Error('bad delay'); testRelease = value !== null; delays = value === null ? { ...DELAYS } : { ...DELAYS, ...value }; testProfile = value === null ? null : profile; } };
