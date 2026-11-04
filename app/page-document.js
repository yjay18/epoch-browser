// Main-frame commits define a document; History API and fragment changes do not.
'use strict';
const documents = new WeakMap(), DOCUMENT = Symbol('document');
const RELOADING = 'The page kept reloading · try again after it settles';
function track(wc) {
  if (!documents.has(wc)) {
    const state = { token: { id: 0 }, at: 0, navigating: false, navigation: 0, ownerMoves: 0, outsideMoves: 0 }; documents.set(wc, state);
    wc.on?.('did-navigate', () => { state.token = { id: state.token.id + 1 }; state.at = Date.now(); state.navigating = false; });
    // A started main-frame load replaces this document unless it stops first (an app link, a download or a 204).
    wc.on?.('did-start-navigation', (e, _url, inPlace, main) => { if ((e?.isMainFrame ?? main) && !(e?.isSameDocument ?? inPlace)) { state.navigating = true; state.navigation++; } });
    // Unlike loadURL, renderer navigations carry their initiating frame; a popup is not this document.
    wc.on?.('will-frame-navigate', e => { if (e.isMainFrame && (!e.initiator || e.initiator !== e.frame)) state.outsideMoves++; });
    wc.on?.('did-stop-loading', () => { state.navigating = false; });
  }
  return documents.get(wc);
}
function origin(url) { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; } }
function snapshot(page) {
  return typeof page.getURL === 'function' ? { document: track(page).token, url: page.getURL() }
    : { document: page.document?.(), url: page.url() };
}
// Send snapshots keep their identity locally, without serializing it to IPC or session files.
function stamp(state, wc) { return Object.defineProperty(state, DOCUMENT, { value: snapshot(wc) }); }
function of(state) { return state?.[DOCUMENT]; }
function same(before, after) {
  if (!before || !after) return false;
  if (!before.document || !after.document) return !before.document && !after.document && before.url === after.url;
  return before.document === after.document && !!origin(before.url) && origin(before.url) === origin(after.url);
}
function current(page, before) { return !!page && !page.isDestroyed?.() && same(before, snapshot(page)); }
function navigating(wc) { return track(wc).navigating; }
async function settle(wc, max = 8000, { signal, valid } = {}) {
  const end = Date.now() + max, state = track(wc);
  // New tabs can still be blank when their task load starts; pin the first web navigation they commit.
  let navigation = origin(wc.getURL()) ? state.navigation : null;
  const live = () => {
    if (signal?.aborted) throw Error('stopped');
    if (valid && !valid()) throw Error(RELOADING);
  };
  const pin = () => { if (navigation === null && origin(wc.getURL())) navigation = state.navigation; };
  wc.on('did-navigate', pin);
  try {
    live();
    // A just-committed page may schedule a redirect after load. Timers also work in hidden windows.
    while (!wc.isDestroyed() && Date.now() < end) {
      live();
      if (!wc.isLoading() && Date.now() - state.at >= 400) return;
      await new Promise(resolve => {
        const done = () => { clearTimeout(timer); wc.removeListener('did-stop-loading', done); signal?.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, Math.min(50, end - Date.now())); wc.once('did-stop-loading', done);
        signal?.addEventListener('abort', done, { once: true });
      });
    }
    // Slow images or frames may keep a committed page loading; only a document still being replaced is unreadable.
    live();
    if (wc.isDestroyed() || state.navigating) throw Error(RELOADING);
    // Electron runs a script only once loading stops, so a page that never stops (a hung image, a stream) would time out
    // every read: stop the rest of its load, as the Stop button does. The committed document stays.
    if (wc.isLoading() && valid) {
      if (navigation === null || state.navigation !== navigation) throw Error(RELOADING);
      wc.stop?.();
    }
  } finally { wc.removeListener('did-navigate', pin); }
}
async function read(page, run, { signal } = {}) {
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw Error('stopped');
    await page.settle?.({ signal });
    const before = snapshot(page);
    try {
      const value = await run(before);
      if (current(page, before) && !page.navigating?.()) return value;
    } catch (e) {
      if (!before.document || current(page, before) && !page.navigating?.() && !/context.*destroyed|frame.*disposed|ERR_ABORTED/i.test(e.message || '')) throw e;
    }
    if (!before.document || attempt >= 2) throw Error(RELOADING);
  }
}
module.exports = { track, origin, snapshot, stamp, of, same, current, settle, read, navigating, RELOADING };
