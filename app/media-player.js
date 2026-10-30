// Media controls stay in their owner's WebContents. No page metadata enters agent adapters.
'use strict';
const WORLD = 1014, records = new WeakMap();
let ctx;
function watch(W, wc, source) {
  if (!records.has(W)) records.set(W, new Map());
  const list = records.get(W), r = { wc, source, playing: 0, audible: false, paused: false, at: 0 };
  list.set(wc.id, r);
  const play = () => { r.playing++; r.paused = false; r.at = Date.now(); refresh(W); };
  const pause = () => { r.playing = Math.max(0, r.playing - 1); r.paused = !r.playing; refresh(W); };
  const audio = e => { r.audible = !!e.audible; if (r.audible) r.at = Date.now(); refresh(W); };
  const reset = (_e, _url, _inPlace, mainFrame) => { if (mainFrame === false) return; r.playing = 0; r.audible = false; r.paused = false; refresh(W); };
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
  if (candidate(W) !== r || !info) return null;
  const tab = r.source.tabId && W.tabs.resourceTabs().find(t => t.id === r.source.tabId), panel = !tab && require('./sidebar').state(W).panels.find(p => p.id === r.source.panelId);
  return { ...r.source, title: (r.wc.getTitle() || panel?.name || 'Media').slice(0, 200), favicon: tab?.favicon || (panel?.icon?.kind === 'favicon' ? panel.icon.value : ''), paused: !!info.paused, previous: false, next: false };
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
    if (!changed) return { ok: false, error: 'refused', message: 'This page needs a Media Session bridge.' };
  } else {
    // shortcut: isolated worlds cannot inspect/invoke Media Session handlers; enable track actions after the owner approves a narrow hook.
    return { ok: false, error: 'refused', message: 'Track controls need a Media Session bridge.' };
  }
  refresh(W); return { ok: true };
}
function register(c) { ctx = c; c.handle('media:state', async (_p, { W }) => ({ ok: true, player: await state(W), sidebar: require('./sidebar').state(W).enabled })); c.handle('media:action', (p, { W }) => action(W, p)); }
module.exports = { dispose: W => { W.mediaDisposed = true; records.delete(W); }, register, watch, state, candidate, refresh, action, WORLD };
