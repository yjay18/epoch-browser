// Media controls stay in their owner's WebContents. No page metadata enters agent adapters.
'use strict';
const WORLD = 1014, records = new WeakMap(), waiting = new Map();
let ctx, seq = 0;
/** One Media Session action in the page's top frame through its preload (preload-page.js mediaActions): only the
 * action name goes in and only a boolean comes back, from that frame alone, or false after a second. */
function session(wc, op) {
  return new Promise(resolve => {
    const n = ++seq, timer = setTimeout(() => done(false), 1000);
    const done = ok => { clearTimeout(timer); waiting.delete(n); resolve(ok === true); };
    waiting.set(n, { wc, done });
    try { wc.mainFrame.send('dot:media', n, op); } catch { done(false); }
  });
}
function answered(e, n, ok) { const w = waiting.get(n); if (w && !w.wc.isDestroyed() && e.sender === w.wc && e.senderFrame === w.wc.mainFrame) w.done(ok === true); }
function watch(W, wc, source) {
  if (!records.has(W)) records.set(W, new Map());
  const list = records.get(W), r = { wc, source, playing: 0, audible: false, paused: false, at: 0 };
  list.set(wc.id, r);
  const play = () => { r.playing++; r.paused = false; r.at = Date.now(); refresh(W); };
  const pause = () => { r.playing = Math.max(0, r.playing - 1); r.paused = !r.playing; refresh(W); };
  const audio = e => { r.audible = !!e.audible; if (r.audible) r.at = Date.now(); refresh(W); };
  // a same-document navigation (pushState) keeps the player
  const reset = (_e, _url, inPlace, mainFrame) => { if (mainFrame === false || inPlace) return; r.playing = 0; r.audible = false; r.paused = false; refresh(W); };
  wc.on('media-started-playing', play); wc.on('media-paused', pause); wc.on('audio-state-changed', audio); wc.on('did-start-navigation', reset);
  const change = () => refresh(W); wc.on('page-title-updated', change);
  const dispose = () => { list.delete(wc.id); for (const [event, fn] of [['media-started-playing', play], ['media-paused', pause], ['audio-state-changed', audio], ['did-start-navigation', reset], ['page-title-updated', change]]) wc.removeListener(event, fn); refresh(W); };
  wc.once('destroyed', dispose); return dispose;
}
function candidate(W) {
  return [...records.get(W)?.values() || []].filter(r => !r.wc.isDestroyed() && (r.playing || r.audible || r.paused) &&
    (r.source.tabId ? !W.tabs.resourceTabs().some(t => t.id === r.source.tabId && t.visible) : !(W.panelId === r.source.panelId && W.panelShowing)))
    .sort((a, b) => Number(!!(b.playing || b.audible)) - Number(!!(a.playing || a.audible)) || b.at - a.at)[0];
}
async function state(W) {
  const r = candidate(W); if (!r) return null;
  const info = await r.wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(() => { const media = [...document.querySelectorAll('audio,video')]; const session = navigator.mediaSession; return { paused: media.length ? media.every(m => m.paused) : session?.playbackState === 'paused' }; })()` }]).catch(() => null);
  const [previous, next] = info ? await Promise.all(['previoustrack', 'nexttrack'].map(a => session(r.wc, 'has:' + a))) : [];
  if (candidate(W) !== r || !info) return null;
  const tab = r.source.tabId && W.tabs.resourceTabs().find(t => t.id === r.source.tabId), panel = !tab && require('./sidebar').state(W).panels.find(p => p.id === r.source.panelId);
  return { ...r.source, title: (r.wc.getTitle() || panel?.name || 'Media').slice(0, 200), favicon: tab?.favicon || (panel?.icon?.kind === 'favicon' ? panel.icon.value : ''), paused: !!info.paused, previous, next };
}
async function refresh(W) {
  if (W.mediaDisposed || W.win?.isDestroyed?.()) return;
  const request = W.mediaRequest = (W.mediaRequest || 0) + 1, data = await state(W);
  if (W.mediaDisposed || W.mediaRequest !== request) return;
  for (const v of [W.shellView, W.sidebarView]) if (v && !v.webContents.isDestroyed()) v.webContents.send('media:update', { player: data, sidebar: require('./sidebar').state(W).enabled });
}
async function action(W, p) {
  const r = candidate(W);
  if (!r || p.tabId !== r.source.tabId || p.panelId !== r.source.panelId || !['toggle', 'previous', 'next', 'go'].includes(p.op)) return { ok: false, error: 'bad-input' };
  if (p.op === 'go') {
    if (r.source.tabId) { W.tabs.setSpace(W.tabs.spaceOf(r.source.tabId)); W.tabs.activate(r.source.tabId); }
    else { const store = require('./settings-store').of(W.profile), sidebar = store.get('sidebar'); if (!sidebar.enabled) { const result = store.set('sidebar', { ...sidebar, enabled: true }); if (!result.ok) return result; } if (W.panelId !== r.source.panelId) require('./sidebar').open(W, r.source.panelId); ctx.layoutWindow(W); }
  } else if (p.op === 'toggle') {
    const changed = await r.wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(() => { const media = [...document.querySelectorAll('audio,video')]; if (!media.length) return false; if (media.some(m => !m.paused)) media.forEach(m => m.pause()); else { const m = media.find(m => m.currentSrc || m.srcObject); if (m) m.play().catch(() => {}); } return true; })()` }], true);
    // no media elements (Web Audio players): the page's own play/pause handlers
    if (!changed && !(await session(r.wc, 'run:' + ((await state(W))?.paused ? 'play' : 'pause')))) return { ok: false, error: 'refused', message: 'This page has no media controls' };
  } else if (!(await session(r.wc, 'run:' + (p.op === 'next' ? 'nexttrack' : 'previoustrack')))) return { ok: false, error: 'refused', message: 'This page has no track controls' };
  refresh(W); return { ok: true };
}
function register(c) { ctx = c; require('electron').ipcMain.on('dot:media-done', answered); c.handle('media:state', async (_p, { W }) => ({ ok: true, player: await state(W), sidebar: require('./sidebar').state(W).enabled })); c.handle('media:action', (p, { W }) => action(W, p)); }
module.exports = { dispose: W => { W.mediaDisposed = true; records.delete(W); }, register, watch, state, candidate, refresh, action, WORLD };
