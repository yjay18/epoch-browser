// Reconciled, transient media state shared by the player and tab sleeping.
'use strict';
const WORLD = 1014, PAUSED_MS = 10 * 60 * 1000, AUDIBLE_MS = 3000, POLL_MS = 2000;
const records = new WeakMap();
let nextEpoch = 0;
function probe(sessionMetadata = false, previouslyPlayed = false, epoch) {
  let playing = false, paused = false;
  const saved = globalThis.__epochPlayer;
  const previous = saved?.epoch === epoch ? saved?.ref?.deref() : null;
  let primary, recent;
  const metadata = sessionMetadata || !!navigator.mediaSession?.metadata, media = document.querySelectorAll('audio,video');
  for (const m of media) {
    if (m.ended || m.readyState < 1 || (!m.currentSrc && !m.srcObject)) continue;
    const r = m.getBoundingClientRect(), s = getComputedStyle(m);
    const video = m.tagName === 'VIDEO' && r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
    if (!(m.duration >= 15 || m.duration === Infinity || m.srcObject || metadata || video)) continue;
    if (!m.paused) {
      playing = true;
      if (!primary || ((primary.muted || !primary.volume) && !m.muted && m.volume > 0)) primary = m;
    } else if (m.currentTime > 0 || (previouslyPlayed && m === previous && saved.url === m.currentSrc)) {
      paused = true;
      if (!recent || m === previous) recent = m;
    }
  }
  // Keep the element and its address inside this isolated world. A queued
  // action can run after navigation, so only this document may accept its epoch.
  const player = primary || recent;
  globalThis.__epochPlayer = { epoch, ref:player && new WeakRef(player), url:player?.currentSrc };
  return { playing, paused, elements: media.length > 0 };
}
function decide(previous, page, audible, audibleAt, now, wasPlaying = false) {
  const playing = page.playing === true || (!page.elements && audible && (wasPlaying || now - audibleAt >= AUDIBLE_MS));
  const lastPlay = playing || (page.paused === true && previous.lastPlay == null) ? now : previous.lastPlay;
  const paused = !playing && page.paused === true && lastPlay != null && now - lastPlay < PAUSED_MS;
  return { playing, paused, eligible: playing || paused, lastPlay };
}
function observe(wc, changed) {
  let r = records.get(wc);
  if (!r) {
    r = { state: { playing: false, paused: false, eligible: false, lastPlay: null }, listeners: new Set(), audible: !!wc.isCurrentlyAudible?.(), audibleAt: Date.now(), epoch: ++nextEpoch };
    records.set(wc, r);
    const publish = state => { const old = r.state; r.state = state; if (old.playing !== state.playing || old.paused !== state.paused || old.eligible !== state.eligible) for (const cb of r.listeners) cb(state); };
    r.read = async (restore) => {
      if (r.pending) return r.pending;
      if (records.get(wc) !== r || wc.isDestroyed()) return r.state;
      const epoch = r.epoch;
      r.pending = (async () => {
        let page = { playing: false, paused: false };
        try {
          const session = await require('./media-player').session(wc, 'state');
          if (epoch !== r.epoch || records.get(wc) !== r) return r.state;
          const dom = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: '(' + probe + ')(' + (session?.metadata === true) + ', ' + (r.state.lastPlay != null) + ', ' + epoch + ')' }]);
          if (dom && typeof dom.playing === 'boolean' && typeof dom.paused === 'boolean') page = dom;
          if (session?.metadata && !page.elements) page = { ...page, playing: page.playing || session.playing, paused: page.paused || session.paused };
        } catch {}
        if (records.get(wc) !== r || wc.isDestroyed() || epoch !== r.epoch) return r.state;
        if (restore && !restore.current()) return;
        if (restore) r.audible = !!wc.isCurrentlyAudible();
        if (restore?.wasPlaying && r.audible && !page.elements) r.audibleAt = Date.now() - AUDIBLE_MS;
        publish(decide(r.state, page, r.audible, r.audibleAt, Date.now(), restore?.wasPlaying));
        clearTimeout(r.poll);
        if (r.state.eligible || r.audible) r.poll = setTimeout(r.read, POLL_MS);
        r.poll?.unref?.();
        return r.state;
      })().finally(() => {
        r.pending = null;
        if ((epoch !== r.epoch || r.dirty) && records.get(wc) === r) {
          r.dirty = false;
          clearTimeout(r.poll);
          r.poll = setTimeout(r.read, 0);
          r.poll.unref?.();
        }
      });
      return r.pending;
    };
    const schedule = () => {
      clearTimeout(r.debounce);
      r.debounce = setTimeout(() => request(wc), 120);
      r.debounce.unref?.();
    };
    const audio = e => { const audible = !!e?.audible; if (audible && !r.audible) r.audibleAt = Date.now(); r.audible = audible; schedule(); };
    const reset = (e, _url, inPlace, mainFrame) => { if ((e?.isMainFrame ?? mainFrame) === false || (e?.isSameDocument ?? inPlace)) return; r.epoch = ++nextEpoch; r.audible = false; clearTimeout(r.poll); publish({ playing: false, paused: false, eligible: false, lastPlay: null }); schedule(); };
    r.events = [['media-started-playing', schedule], ['media-paused', schedule], ['audio-state-changed', audio], ['did-start-navigation', reset], ['did-finish-load', schedule]];
    for (const [event, fn] of r.events) wc.on(event, fn);
    r.stop = () => { records.delete(wc); r.epoch++; clearTimeout(r.debounce); clearTimeout(r.poll); for (const [event, fn] of r.events) wc.removeListener(event, fn); wc.removeListener('destroyed', r.stop); r.listeners.clear(); };
    wc.once('destroyed', r.stop); schedule();
  }
  r.listeners.add(changed); changed(r.state);
  return () => { r.listeners.delete(changed); if (!r.listeners.size) r.stop(); };
}
// A quiet stream can produce a single event or none at all. A pin or a new
// event must get a sample taken after it, even if a stale read is in flight.
function request(wc) {
  const r = records.get(wc);
  if (!r) return;
  if (r.pending) r.dirty = true;
  else void r.read();
}
async function reconcile(wc, restore) {
  const r = records.get(wc);
  if (!r || !restore) return r?.read();
  let timer, expired = false;
  const epoch = r.epoch;
  const current = () => !expired && records.get(wc) === r && r.epoch === epoch && !wc.isDestroyed() && restore.current();
  try {
    return await Promise.race([
      new Promise(resolve => { timer = setTimeout(() => {
        const valid = current();
        expired = true;
        if (!valid) return resolve();
        // A slow frame must not keep an inactive source in Follow forever.
        // Use the last observed player or native audio for this reservation
        // only. Do not publish a guessed DOM player or accept a late result.
        const audible = restore.wasPlaying && !!wc.isCurrentlyAudible?.();
        request(wc);
        resolve(audible && !r.state.playing ? decide(r.state, {}, true, 0, Date.now(), true) : r.state);
      }, 1000); }),
      (async () => {
        if (r.pending) await r.pending;
        if (current()) return r.read({ ...restore, current });
      })()
    ]);
  } finally { clearTimeout(timer); }
}
module.exports = { WORLD, PAUSED_MS, AUDIBLE_MS, probe, decide, observe, request, reconcile, current: wc => records.get(wc)?.state, epoch: wc => records.get(wc)?.epoch };
