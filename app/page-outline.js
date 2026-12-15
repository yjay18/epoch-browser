// §194: the page outline. /outline shows the page's headings as a native menu under the bar; a pick scrolls there. Where
// the owner left a long page last time (its scroll position when it was hidden or left, sent by the page preload) is marked
// "you stopped here", with "Where you stopped" first. Positions live in memory only, per profile, never in a private window.
'use strict';
const WORLD = 1024, MAX_PAGES = 1000, MAX_HEADS = 60;
const stops = new Map(); // profile id -> Map(page address without #fragment -> fraction 0..1)
const pageKey = url => { try { const u = new URL(url); u.hash = ''; return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } };

/** The page preload's mark as it hides or leaves a long page: main keys it by the tab's own address. */
function mark(P, url, at) {
  const k = pageKey(url);
  if (!P || P.incognito || !k || typeof at !== 'number' || !(at >= 0 && at <= 1)) return false;
  let m = stops.get(P.id);
  if (!m) stops.set(P.id, m = new Map());
  m.delete(k); m.set(k, at);
  if (m.size > MAX_PAGES) m.delete(m.keys().next().value);
  return true;
}
const stoppedAt = (P, url) => stops.get(P?.id)?.get(pageKey(url)) ?? null;

/** Runs in the page's isolated world: op 'read' -> headings and position; op 'go' -> scroll to heading i (or a fraction). */
function inPage(op, a, MAX) {
  const heads = [...document.querySelectorAll('h1,h2,h3')].filter(h => h.getClientRects().length && h.textContent.trim()).slice(0, MAX);
  const total = Math.max(1, document.documentElement.scrollHeight);
  if (op === 'go') {
    if (typeof a.at === 'number') { scrollTo({ top: a.at * total, behavior: 'smooth' }); return true; }
    const h = heads[a.i]; if (!h || h.textContent.replace(/\s+/g, ' ').trim().slice(0, 80) !== a.text) return false;
    h.scrollIntoView({ block: 'start', behavior: 'smooth' }); return true;
  }
  return { at: scrollY / total, heads: heads.map((h, i) => ({ i, level: +h.tagName[1], text: h.textContent.replace(/\s+/g, ' ').trim().slice(0, 80), top: (h.getBoundingClientRect().top + scrollY) / total })) };
}
const exec = (wc, op, a = {}) => wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(${inPage})(${JSON.stringify(op)},${JSON.stringify(a)},${MAX_HEADS})` }]);

/** The menu's items: Where you stopped (when it is not where the page is now), then the headings, indented by level. */
function items(r, stop, go) {
  const heads = r.heads.filter(h => h.text);
  const here = stop == null ? -1 : heads.reduce((best, h, n) => (h.top <= stop + 0.01 ? n : best), -1);
  return [
    ...(stop != null && Math.abs(stop - r.at) > 0.05 ? [{ label: 'Where you stopped', click: () => go({ at: stop }) }, { type: 'separator' }] : []),
    ...heads.map((h, n) => ({ label: '    '.repeat(Math.max(0, h.level - 1)) + h.text + (n === here ? ' · you stopped here' : ''), click: () => go({ i: h.i, text: h.text }) }))
  ];
}
async function outline(W) {
  const id = W.tabs.activeId(), wc = W.tabs.wcOf(id), url = wc?.getURL();
  if (!wc || !pageKey(url)) return { ok: false, error: 'bad-input', message: 'Open a web page first' };
  const r = await exec(wc, 'read').catch(() => null);
  if (!r || wc.isDestroyed() || wc.getURL() !== url) return { ok: false, error: 'bad-input', message: 'Page changed · try again' };
  if (r.heads.length < 2) return { ok: false, error: 'not-found', message: 'This page has no outline' };
  const go = a => { if (!wc.isDestroyed() && wc.getURL() === url) exec(wc, 'go', a).catch(() => {}); };
  const template = items(r, stoppedAt(W.profile, url), go), win = W.win;
  if (popup) popup(template); else require('electron').Menu.buildFromTemplate(template).popup({ window: win, x: 72, y: W.barH || 80 });
  return { ok: true };
}
let popup = null; // tests record the menu instead of showing it
function register(ctx) {
  if (ctx.isTest) popup = t => { lastMenu = t; };
  ctx.handle('page:outline', (_p, { W }) => outline(W), ['shell']);
  require('electron').ipcMain.on('epoch:read-mark', (e, at) => { // the page preload, top frame of a tab only
    try {
      if (e.senderFrame !== e.sender.mainFrame || require('./tabs').idOf(e.sender) == null) return;
      mark(require('./profiles').ofWebContents(e.sender), e.sender.getURL(), at);
    } catch {}
  });
}
let lastMenu = null;
module.exports = { mark, stoppedAt, items, inPage, outline, register, _lastMenu: () => lastMenu, WORLD };

if (require.main === module) {
  const assert = require('node:assert/strict'), P = { id: 'p' };
  assert.ok(mark(P, 'https://a.test/story#part', 0.6) && stoppedAt(P, 'https://a.test/story') === 0.6, 'a #fragment is the same page');
  assert.ok(!mark({ id: 'q', incognito: true }, 'https://a.test/', 0.5) && !mark(P, 'file:///x', 0.5) && !mark(P, 'https://a.test/', 2));
  const r = { at: 0, heads: [{ i: 0, level: 1, text: 'Intro', top: 0 }, { i: 1, level: 2, text: 'Middle', top: 0.5 }, { i: 2, level: 2, text: 'End', top: 0.9 }] };
  const went = [], t = items(r, 0.6, a => went.push(a));
  assert.deepEqual(t.map(x => x.label || '-'), ['Where you stopped', '-', 'Intro', '    Middle · you stopped here', '    End']);
  t[0].click(); t[4].click(); assert.deepEqual(went, [{ at: 0.6 }, { i: 2, text: 'End' }]);
  assert.deepEqual(items({ ...r, at: 0.58 }, 0.6, () => {}).map(x => x.label)[0], 'Intro', 'already there: no Where you stopped');
  new Function('return ' + inPage.toString());
  console.log('page-outline self-check ok');
}
