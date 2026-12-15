// Site-owned text tracks only. No audio, speech recognition, model call or page bridge.
'use strict';
const WORLD = 1021, available = new WeakMap(), watching = new WeakMap(), suppressed = new WeakMap();
function sitePage(op) {
  const key = '__epochSiteCaptions';
  const tracks = [];
  function scan(doc) {
    for (const el of doc.querySelectorAll('video,audio')) for (const t of el.textTracks || []) if (['captions','subtitles'].includes(t.kind) && t.cues?.length) tracks.push({ el, t });
    for (const frame of doc.querySelectorAll('iframe,frame')) { try { if (frame.contentDocument) scan(frame.contentDocument); } catch {} }
  }
  if (op === 'stop') {
    const s = globalThis[key]; if (s) for (const [t, mode] of s.modes) t.mode = mode;
    delete globalThis[key]; return true;
  }
  scan(document);
  if (op === 'probe') return tracks.length > 0;
  if (op === 'start') {
    if (globalThis[key]) return true;
    const selected = tracks.find(({ t }) => t.mode === 'showing') || tracks[0]; if (!selected) return false;
    const modes = new Map();
    for (const { t } of tracks) { modes.set(t, t.mode); if (t === selected.t || t.mode === 'showing') t.mode = 'hidden'; }
    globalThis[key] = { modes, selected }; return true;
  }
  const s = globalThis[key]; if (!s || !s.selected.el.isConnected || !tracks.some(({ t }) => t === s.selected.t)) return null;
  const showing = tracks.find(({ t }) => t.mode === 'showing');
  if (showing) s.selected = showing;
  for (const { t } of tracks) if (t === s.selected.t || t.mode === 'showing') { if (!s.modes.has(t)) s.modes.set(t, t.mode); t.mode = 'hidden'; }
  // activeCues is maintained in hidden mode by Chromium, including seeks and overlapping cues.
  return [...(s.selected.t.activeCues || [])].map(c => String(c.text || '').replace(/<[^>]*>/g, '')).join('\n').slice(0, 12000);
}
const call = (wc, op) => wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(${sitePage})(${JSON.stringify(op)})` }]);
async function probe(wc) {
  if (!wc || wc.isDestroyed() || !/^https?:/.test(wc.getURL())) return false;
  const url = wc.getURL(); let yes = false;
  try { yes = await call(wc, 'probe') === true; } catch {}
  if (!wc.isDestroyed() && wc.getURL() === url) available.set(wc, { url, yes }); return yes;
}
function has(wc) { return !!wc && !wc.isDestroyed() && available.get(wc)?.url === wc.getURL() && available.get(wc)?.yes; }
async function create(wc, cue, end) {
  if (!await call(wc, 'start')) return null;
  let closed = false, polling = false, last, timer;
  const stop = () => { if (closed) return; closed = true; clearInterval(timer); for (const e of ['did-start-navigation','destroyed','render-process-gone']) wc.removeListener(e, gone); if (!wc.isDestroyed()) call(wc, 'stop').catch(() => {}); };
  const gone = () => { stop(); end(); };
  for (const e of ['did-start-navigation','destroyed','render-process-gone']) wc.on(e, gone);
  timer = setInterval(async () => { if (closed || polling) return; polling = true;
    try { const text = await call(wc, 'poll'); if (closed) return; if (typeof text !== 'string') return gone(); if (text !== last) { last = text; cue(text); } } catch { gone(); } finally { polling = false; }
  }, 100); timer.unref?.();
  return { stop };
}
function suppress(wc) { if (wc && !wc.isDestroyed()) suppressed.set(wc, wc.getURL()); }
function refresh(W, reset = false) {
  if (!W?.tabs || !W.profile || W.win?.isDestroyed()) return;
  const on = require('./settings-store').of(W.profile).get('media').siteCaptions;
  let s = watching.get(W);
  if (!on) { if (s) clearInterval(s.timer); watching.delete(W); require('./captions').cancelAutomaticSite(W); const live = require('./captions').states.get(W); if (reset && live?.site) require('./captions').stop(W); return; }
  if (!s) { s = { busy: false }; watching.set(W, s); s.timer = setInterval(() => refresh(W), 1000); s.timer.unref?.(); W.win.once('closed', () => { clearInterval(s.timer); watching.delete(W); }); }
  if (s.busy) return;
  const wc = W.tabs.wcOf(W.tabs.activeId()); if (reset && wc) suppressed.delete(wc);
  if (!wc || suppressed.get(wc) === wc.getURL() || require('./captions').states.has(W) || !W.win.isVisible() || W.win.isMinimized()) return;
  s.busy = true;
  probe(wc).then(yes => { if (yes && watching.get(W) === s && require('./settings-store').of(W.profile).get('media').siteCaptions && !W.win.isDestroyed() && !require('./captions').states.has(W) && wc === W.tabs.wcOf(W.tabs.activeId())) return require('./captions').beginSite(W, { automatic: true }); }).catch(() => {}).finally(() => { s.busy = false; });
}
module.exports = { sitePage, probe, has, create, refresh, suppress };
