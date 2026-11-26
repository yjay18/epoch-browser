// Media controls stay in their owner's WebContents. No page metadata enters agent adapters.
'use strict';
const mediaState = require('./media-state');
const WORLD = mediaState.WORLD, records = new WeakMap(), waiting = new Map();
let ctx, seq = 0;
/** One Media Session action in the page's top frame through its preload (preload-page.js mediaActions): only the
 * action name or state request goes in; bounded booleans come back from that frame alone, within a second. */
function session(wc, op) {
  return new Promise(resolve => {
    const n = ++seq, timer = setTimeout(() => done(false), 1000);
    const done = ok => { clearTimeout(timer); waiting.delete(n); resolve(op === 'state' ? cleanState(ok) : ok === true); };
    waiting.set(n, { wc, done });
    try { wc.mainFrame.send('dot:media', n, op); } catch { done(false); }
  });
}
function cleanState(v) { return v && typeof v === 'object' && ['metadata', 'playing', 'paused'].every(k => typeof v[k] === 'boolean') ? { metadata: v.metadata, playing: v.playing, paused: v.paused } : null; }
function answered(e, n, ok) { const w = waiting.get(n); if (w && !w.wc.isDestroyed() && e.sender === w.wc && e.senderFrame === w.wc.mainFrame) w.done(ok); }
function watch(W, wc, source) {
  if (!records.has(W)) records.set(W, new Map());
  const list = records.get(W), r = { wc, source, playing: false, paused: false, at: 0 };
  list.get(wc.id)?.dispose(); list.set(wc.id, r);
  const stop = mediaState.observe(wc, state => { r.playing = state.playing; r.paused = state.paused; r.at = state.lastPlay || 0; refresh(W); });
  const change = () => refresh(W); wc.on('page-title-updated', change);
  const dispose = r.dispose = () => { if (list.get(wc.id) !== r) return; list.delete(wc.id); stop(); wc.removeListener('page-title-updated', change); wc.removeListener('destroyed', dispose); refresh(W); };
  wc.once('destroyed', dispose); return dispose;
}
function candidate(W) {
  return [...records.get(W)?.values() || []].filter(r => !r.wc.isDestroyed() && (r.playing || r.paused) &&
    (r.source.tabId ? !W.tabs.resourceTabs().some(t => t.id === r.source.tabId && t.visible) : !(W.panelId === r.source.panelId && W.panelShowing)))
    .sort((a, b) => Number(!!b.playing) - Number(!!a.playing) || b.at - a.at)[0];
}
function canVisualize(W, { wc, source }) {
  return W.tabs.wcOf(source.tabId) === wc && /^https?:/.test(wc.getURL());
}
async function state(W) {
  let r = candidate(W); if (!r) return null;
  await mediaState.reconcile(r.wc); r = candidate(W); if (!r) return null;
  const [previous, next] = await Promise.all(['previoustrack', 'nexttrack'].map(a => session(r.wc, 'has:' + a)));
  if (candidate(W) !== r) return null;
  const tab = r.source.tabId && W.tabs.resourceTabs().find(t => t.id === r.source.tabId), panel = !tab && require('./sidebar').state(W).panels.find(p => p.id === r.source.panelId);
  return { ...r.source, title: (r.wc.getTitle() || panel?.name || 'Media').slice(0, 200), favicon: tab?.favicon || (panel?.icon?.kind === 'favicon' ? panel.icon.value : ''), paused: r.paused, previous, next, visualize: canVisualize(W, r) };
}
async function refresh(W) {
  if (W.mediaDisposed || W.win?.isDestroyed?.()) return;
  const request = W.mediaRequest = (W.mediaRequest || 0) + 1, data = await state(W);
  if (W.mediaDisposed || W.mediaRequest !== request) return;
  const v = W.sidebarView;
  if (v && !v.webContents.isDestroyed()) v.webContents.send('media:update', { player: data, sidebar: require('./sidebar').state(W).enabled });
}
async function action(W, p) {
  const r = candidate(W);
  if (!r || p.tabId !== r.source.tabId || p.panelId !== r.source.panelId || !['toggle', 'previous', 'next', 'go', 'visualize'].includes(p.op)) return { ok: false, error: 'bad-input' };
  if (p.op === 'visualize') {
    if (!canVisualize(W, r)) return { ok: false, error: 'bad-input' };
    await require('./visualizer').open(W, { tabId: r.source.tabId });
    return { ok: true };
  }
  if (p.op === 'go') {
    if (r.source.tabId) { W.tabs.setSpace(W.tabs.spaceOf(r.source.tabId)); W.tabs.activate(r.source.tabId); }
    else { const store = require('./settings-store').of(W.profile), sidebar = store.get('sidebar'); if (!sidebar.enabled) { const result = store.set('sidebar', { ...sidebar, enabled: true }); if (!result.ok) return result; } if (W.panelId !== r.source.panelId) require('./sidebar').open(W, r.source.panelId); ctx.layoutWindow(W); }
  } else if (p.op === 'toggle') {
    const changed = await r.wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(() => { const media = [...document.querySelectorAll('audio,video')]; if (!media.length) return false; if (media.some(m => !m.paused)) media.forEach(m => m.pause()); else { const m = media.find(m => m.currentSrc || m.srcObject); if (m) m.play().catch(() => {}); } return true; })()` }], true);
    // no media elements (Web Audio players): the page's own play/pause handlers
    if (!changed && !(await session(r.wc, 'run:' + ((await state(W))?.paused ? 'play' : 'pause')))) return { ok: false, error: 'refused', message: 'This page has no media controls' };
  } else if (!(await session(r.wc, 'run:' + (p.op === 'next' ? 'nexttrack' : 'previoustrack')))) return { ok: false, error: 'refused', message: 'This page has no track controls' };
  await mediaState.reconcile(r.wc); refresh(W); return { ok: true };
}
function register(c) { ctx = c; require('electron').ipcMain.on('dot:media-done', answered); c.handle('media:state', async (_p, { W }) => ({ ok: true, player: await state(W), sidebar: require('./sidebar').state(W).enabled })); c.handle('media:action', (p, { W }) => action(W, p)); }
module.exports = { dispose: W => { W.mediaDisposed = true; for (const r of records.get(W)?.values() || []) r.dispose(); records.delete(W); }, register, watch, state, candidate, refresh, action, session, WORLD };
