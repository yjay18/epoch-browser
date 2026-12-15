// §199: presentation mode. On while a page in Epoch shares the screen (from the screen card's Share until that tab goes to
// another page or closes) or by /present. While on: the other tabs' titles and icons and the bookmarks bar are hidden,
// site and Epoch notifications wait, and sensitive pages (sign-in, account and bank pages, or a page with a password field)
// are blurred while they show. A bar strip says "Presenting" with End. Nothing is saved.
'use strict';
const state = new WeakMap(); // W -> { manual, sharing: Set<webContents> }
const blurred = new WeakMap(); // webContents -> inserted CSS key
const BLUR = 'html { filter: blur(22px) !important; }';
let ctx;
const of = W => { let s = state.get(W); if (!s) state.set(W, s = { manual: false, sharing: new Set() }); return s; };
const on = W => { const s = state.get(W); return !!s && (s.manual || s.sharing.size > 0); };
const windows = () => ctx?.windows?.() || [];
/** Any window presenting: Epoch's own notifications wait (they are not per window). */
const anyOn = () => windows().some(on);
/** A window of P presenting: its sites' notifications wait; its bar has no bookmarks row. */
const onFor = P => !!P && windows().some(W => W.profile?.id === P.id && on(W));

function sensitiveUrl(url) {
  if (!/^https?:\/\//i.test(String(url || ''))) return false;
  const { AUTH_SITES, AUTH_HOSTS } = require('./blocker'), pc = require('./page-context');
  return !!pc.refusal({ url }, [...AUTH_SITES, ...AUTH_HOSTS], false, pc.BANK_SITES || []);
}
async function paint(W, wc) {
  if (!wc || wc.isDestroyed()) return;
  let want = false;
  if (on(W)) want = sensitiveUrl(wc.getURL()) || !!await wc.executeJavaScriptInIsolatedWorld(1026, [{ code: "!!document.querySelector('input[type=password]')" }]).catch(() => false);
  if (wc.isDestroyed()) return;
  if (want && !on(W)) want = false;
  const key = blurred.get(wc);
  if (want && !key) {
    blurred.set(wc, 'pending');
    const k = await wc.insertCSS(BLUR).catch(() => null);
    if (k && !wc.isDestroyed() && on(W) && blurred.get(wc) === 'pending') blurred.set(wc, k);
    else { blurred.delete(wc); if (k && !wc.isDestroyed()) wc.removeInsertedCSS(k).catch(() => {}); }
  } else if (!want && key) {
    blurred.delete(wc);
    if (key !== 'pending') wc.removeInsertedCSS(key).catch(() => {});
  }
}
function apply(W) {
  if (!W?.tabs) return;
  const all = W.tabs.listAll ? Object.values(W.tabs.listAll().spaces).flatMap(s => s.tabs) : W.tabs.list().tabs;
  for (const t of all) paint(W, W.tabs.wcOf(t.id));
  ctx?.layout?.(W); // the bookmarks row comes and goes with it
  for (const v of [W.shellView, W.tabRail]) { const wc = v?.webContents; if (wc && !wc.isDestroyed()) wc.send('presentation:update', { on: on(W) }); } // the bar and the tab rail
}
function set(W, manual) { const s = of(W), before = on(W); s.manual = manual; if (on(W) !== before) apply(W); return { ok: true, on: on(W) }; }
/** permissions.js: a page of W's tabs started sharing the screen. It ends when that tab leaves the page or closes. */
function sharing(wc) {
  const W = windows().find(X => X.tabs?.idOf(wc) != null);
  if (!W) return;
  const s = of(W), before = on(W);
  if (s.sharing.has(wc)) return;
  s.sharing.add(wc);
  const stop = () => { s.sharing.delete(wc); if (!wc.isDestroyed()) wc.removeListener('did-start-navigation', nav); if (!on(W)) apply(W); };
  const nav = (e, _u, inPlace, main) => { if ((e?.isMainFrame ?? main) && !(e?.isSameDocument ?? inPlace)) stop(); };
  wc.on('did-start-navigation', nav); wc.once('destroyed', stop);
  if (!before) apply(W);
}
/** main.js onWebContents: every page shown while presenting is checked for blur. -> dispose */
function watch(W, wc) {
  const ready = () => { if (on(W) || blurred.has(wc)) paint(W, wc); };
  wc.on('dom-ready', ready);
  return () => { if (!wc.isDestroyed()) wc.removeListener('dom-ready', ready); };
}
function register(c) {
  ctx = c;
  c.handle('presentation:set', ({ on: value }, { W }) => (typeof value === 'boolean' ? set(W, value) : { ok: false, error: 'bad-input' }), ['shell']);
}
module.exports = { on, onFor, anyOn, set, sharing, watch, register, sensitiveUrl, _state: state };

if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.ok(sensitiveUrl('https://www.chase.com/'), 'a bank');
  assert.ok(sensitiveUrl('https://accounts.google.com/signin'), 'a sign-in page');
  assert.ok(!sensitiveUrl('https://news.example.org/story') && !sensitiveUrl('file:///x'), 'an ordinary page; not a web page');
  (async () => {
    const inserted = [], removed = [];
    let pendingCss = null;
    const makeWc = url => ({
      isDestroyed: () => false, getURL: () => url,
      executeJavaScriptInIsolatedWorld: async () => false,
      insertCSS: () => pendingCss ? new Promise(r => { const cb = pendingCss; pendingCss = null; cb(r); }) : Promise.resolve('k-' + (inserted.push(url))),
      removeInsertedCSS: async k => { removed.push(k); }
    });
    const wcHome = makeWc('https://news.example.org/story'), wcBank = makeWc('https://www.chase.com/');
    const W = { tabs: {
      list: () => ({ tabs: [{ id: 1, url: wcHome.getURL() }] }),
      listAll: () => ({ current: 'home', spaces: { home: { tabs: [{ id: 1 }] }, work: { tabs: [{ id: 2 }] } } }),
      wcOf: id => (id === 1 ? wcHome : wcBank)
    } };
    set(W, true); await new Promise(r => setImmediate(r));
    assert.equal(inserted.length, 1, 'sensitive tab in background space is blurred');
    set(W, false); await new Promise(r => setImmediate(r));
    assert.deepEqual(removed, ['k-1'], 'sensitive tab in background space is unblurred');
    let finishCss; pendingCss = r => { finishCss = r; };
    set(W, true); set(W, false); finishCss('k-race');
    await new Promise(r => setImmediate(r));
    assert.deepEqual(removed, ['k-1', 'k-race'], 'in-flight insertCSS removes its key if presentation ended');
    console.log('presentation self-check ok');
  })().catch(e => { console.error(e); process.exitCode = 1; });
}
