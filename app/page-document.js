// Main-frame commits define a document; History API and fragment changes do not.
'use strict';
const documents = new WeakMap(), DOCUMENT = Symbol('document');
const RELOADING = 'The page kept reloading · try again after it settles';
function track(wc) {
  if (!documents.has(wc)) {
    const state = { token: { id: 0 }, at: 0 }; documents.set(wc, state);
    wc.on?.('did-navigate', () => { state.token = { id: state.token.id + 1 }; state.at = Date.now(); });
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
async function settle(wc, max = 8000) {
  const end = Date.now() + max;
  // A just-committed page may schedule a redirect after load. Timers also work in hidden windows.
  while (!wc.isDestroyed() && Date.now() < end) {
    if (!wc.isLoading() && Date.now() - track(wc).at >= 400) return;
    await new Promise(resolve => {
      const done = () => { clearTimeout(timer); wc.removeListener('did-stop-loading', done); resolve(); };
      const timer = setTimeout(done, 50); wc.once('did-stop-loading', done);
    });
  }
  if (wc.isDestroyed() || wc.isLoading()) throw Error(RELOADING);
}
async function read(page, run) {
  for (let attempt = 0; ; attempt++) {
    await page.settle?.();
    const before = snapshot(page);
    try {
      const value = await run(before);
      if (current(page, before)) return value;
    } catch (e) {
      if (!before.document || current(page, before) && !page.loading?.() && !/context.*destroyed|frame.*disposed|ERR_ABORTED/i.test(e.message || '')) throw e;
    }
    if (!before.document || attempt >= 2) throw Error(RELOADING);
  }
}
module.exports = { track, origin, snapshot, stamp, of, same, current, settle, read, RELOADING };
