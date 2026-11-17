// §199: presentation mode. On while a page in Dot shares the screen (from the screen card's Share until that tab goes to
// another page or closes) or by /present. While on: the other tabs' titles and icons and the bookmarks bar are hidden,
// site and Dot notifications wait, and sensitive pages (sign-in, account and bank pages, or a page with a password field)
// are blurred while they show. A bar strip says "Presenting" with End. Nothing is saved.
'use strict';
const state = new WeakMap(); // W -> { manual, sharing: Set<webContents> }
const blurred = new WeakMap(); // webContents -> inserted CSS key
const BLUR = 'html { filter: blur(22px) !important; }';
let ctx;
const of = W => { let s = state.get(W); if (!s) state.set(W, s = { manual: false, sharing: new Set() }); return s; };
const on = W => { const s = state.get(W); return !!s && (s.manual || s.sharing.size > 0); };
const windows = () => ctx?.windows?.() || [];
/** Any window presenting: Dot's own notifications wait (they are not per window). */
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
  const key = blurred.get(wc);
  if (want && !key) { blurred.set(wc, 'pending'); const k = await wc.insertCSS(BLUR).catch(() => null); if (k && !wc.isDestroyed() && blurred.get(wc) === 'pending') blurred.set(wc, k); else blurred.delete(wc); }
  else if (!want && key) { blurred.delete(wc); if (key !== 'pending') wc.removeInsertedCSS(key).catch(() => {}); }
}
function apply(W) {
  if (!W?.tabs) return;
  for (const t of W.tabs.list().tabs) paint(W, W.tabs.wcOf(t.id));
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
  console.log('presentation self-check ok');
}
