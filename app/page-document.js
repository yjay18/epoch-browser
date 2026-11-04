// Main-frame commits define a document; History API and fragment changes do not.
'use strict';
const documents = new WeakMap(), DOCUMENT = Symbol('document');
const RELOADING = 'The page kept reloading · try again after it settles';
function track(wc) {
  if (!documents.has(wc)) {
    const state = { token: { id: 0 }, at: 0, navigating: false }; documents.set(wc, state);
    wc.on?.('did-navigate', () => { state.token = { id: state.token.id + 1 }; state.at = Date.now(); state.navigating = false; });
    // A started main-frame load replaces this document unless it stops first (an app link, a download or a 204).
    wc.on?.('did-start-navigation', (e, _url, inPlace, main) => { if ((e?.isMainFrame ?? main) && !(e?.isSameDocument ?? inPlace)) state.navigating = true; });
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
async function settle(wc, max = 8000) {
  const end = Date.now() + max, state = track(wc);
  // A just-committed page may schedule a redirect after load. Timers also work in hidden windows.
  while (!wc.isDestroyed() && Date.now() < end) {
    if (!wc.isLoading() && Date.now() - state.at >= 400) return;
    await new Promise(resolve => {
      const done = () => { clearTimeout(timer); wc.removeListener('did-stop-loading', done); resolve(); };
      const timer = setTimeout(done, 50); wc.once('did-stop-loading', done);
    });
  }
  // Slow images or frames may keep a committed page loading; only a document still being replaced is unreadable.
  if (wc.isDestroyed() || state.navigating) throw Error(RELOADING);
  // Electron runs a script only once loading stops, so a page that never stops (a hung image, a stream) would time out
  // every read: stop the rest of its load, as the Stop button does. The committed document stays.
  if (wc.isLoading()) wc.stop?.();
}
async function read(page, run) {
  for (let attempt = 0; ; attempt++) {
    await page.settle?.();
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
