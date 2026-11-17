// §189: temporary tabs. Each gets its own in-memory session (cookies, storage, cache), prepared with every hook the
// profile's sessions get (blocker, permissions, downloads, Safe Browsing, headers), shared with the pop-ups it opens,
// and wiped a few seconds after its last page is gone. Temporary tabs are never saved for the next start.
'use strict';
const crypto = require('node:crypto');
const sessions = new Map(); // session -> { P, pages: Set<webContents>, timer }
const WIPE_MS = 3000; // a sleeping tab's page is replaced at once; only a session left without pages this long is wiped

/** A fresh session for one temporary tab of profile P. */
function session(P) {
  const ses = require('electron').session.fromPartition('temp-' + crypto.randomUUID()); // no persist: memory only
  sessions.set(ses, { P, pages: new Set(), timer: null });
  require('./spaces').prepare(ses, 'home', P);
  return ses;
}
const isTemporary = ses => !!ses && sessions.has(ses);
/** app 'web-contents-created': a page in a temporary session keeps it alive until the page is gone. */
function track(wc) {
  const ses = wc.session, s = sessions.get(ses);
  if (!s) return;
  s.pages.add(wc); clearTimeout(s.timer); s.timer = null;
  wc.once('destroyed', () => {
    s.pages.delete(wc);
    if (!s.pages.size) { clearTimeout(s.timer); s.timer = setTimeout(() => wipe(ses), WIPE_MS); s.timer.unref?.(); }
  });
}
function wipe(ses) {
  const s = sessions.get(ses);
  if (!s || s.pages.size) return;
  sessions.delete(ses);
  ses.clearStorageData().catch(() => {}); ses.clearCache().catch(() => {}); ses.clearAuthCache?.().catch?.(() => {});
}
module.exports = { session, isTemporary, track, wipe, _sessions: sessions };

if (require.main === module) {
  const assert = require('node:assert/strict');
  const wiped = [], ses = { clearStorageData: async () => wiped.push('storage'), clearCache: async () => wiped.push('cache') };
  sessions.set(ses, { P: { id: 'p' }, pages: new Set(), timer: null });
  const page = () => { const h = {}; return { session: ses, once: (e, f) => { h[e] = f; }, gone: () => h.destroyed() }; };
  const a = page(), b = page();
  track(a); track(b); a.gone();
  assert.ok(isTemporary(ses) && !sessions.get(ses).timer, 'a pop-up still uses it');
  b.gone(); const c = page(); track(c);
  assert.ok(!sessions.get(ses).timer, 'a sleeping tab\'s new page keeps it');
  c.gone(); wipe(ses); assert.deepEqual(wiped, ['storage', 'cache']); assert.ok(!isTemporary(ses), 'wiped once no page is left');
  track({ session: {}, once: () => assert.fail('not a temporary session') });
  console.log('temp-tabs self-check ok');
}
