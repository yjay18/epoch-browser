// §205: sources that jump. /ask and Ask about this space tell the model to cite each claim as [n "exact words"]; Epoch keeps
// a quote only when those words are on that page (else the citation stays a plain [n]), and the bar draws each kept one
// as a link: it opens that page's tab and selects the words there, scrolled into view, or opens the page at them.
'use strict';
const RULE = 'Cite each sentence that comes from a page right after it as [n "exact words"]: n is the page number and the quote is 3 to 12 words copied exactly from that page, with no change.';
const CITE = /\[(\d{1,2})(?:\s+["“]([^"”\n]{3,160})["”])?\]/g;
const norm = s => String(s || '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

/** pages: [{n, url, text}] -> the answer with unfound quotes dropped, and {n: url} for the pages it cites. */
function verify(answer, pages) {
  const by = new Map(pages.map(p => [p.n, p])), sources = {};
  const text = String(answer || '').replace(CITE, (all, n, quote) => {
    const p = by.get(Number(n));
    if (!p) return all;
    sources[p.n] = p.url;
    return quote && norm(p.text).includes(norm(quote)) ? `[${p.n} "${quote.replace(/\s+/g, ' ').trim()}"]` : `[${p.n}]`;
  });
  return { answer: text, sources };
}
/** The bar's click: the tab showing url gets shown and finds the words; with none, the page opens at them. */
function jump(W, url, quote) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || url.length > 2048 || typeof quote !== 'string' || quote.length < 3 || quote.length > 160) return { ok: false, error: 'bad-input' };
  const key = u => { try { const x = new URL(u); if (!/^https?:$/.test(x.protocol)) return ''; x.hash = ''; return x.href; } catch { return ''; } };
  const want = key(url);
  if (!want) return { ok: false, error: 'bad-input' };
  const t = W.tabs.list().tabs.find(x => key(x.url) === want);
  if (!t) return { ok: true, id: W.tabs.create({ url: require('./highlights').linkTo(url, quote) }) };
  W.tabs.activate(t.id);
  const wc = W.tabs.wcOf(t.id);
  if (!wc || wc.isDestroyed()) return { ok: false, error: 'no-tab' };
  // the page's own find, in an isolated world: selects the words and scrolls to them (page scripts never see the call)
  const words = JSON.stringify(quote.replace(/\s+/g, ' ').trim());
  wc.executeJavaScriptInIsolatedWorld(1029, [{ code: `(q => { getSelection().removeAllRanges(); const hit = window.find(q, false, false, true, false, false, false); if (hit) getSelection().getRangeAt(0).startContainer.parentElement?.scrollIntoView({ block: 'center' }); return hit; })(${words})` }]).catch(() => false);
  return { ok: true, id: t.id };
}
function register(c) {
  c.handle('sources:jump', ({ url, quote }, { W }) => jump(W, url, quote), ['shell']);
}
module.exports = { RULE, CITE, verify, jump, register };

if (require.main === module) {
  const assert = require('node:assert/strict');
  const pages = [{ n: 1, url: 'https://a.test/x', text: 'The harbour was  quiet at dawn and the boats waited.' }, { n: 2, url: 'https://b.test/', text: 'Prices rose by 4%.' }];
  const r = verify('It was calm [1 "harbour was quiet at dawn"]. Prices rose [2 “prices fell sharply”]. Also [3 "x y z"] and [2].', pages);
  assert.equal(r.answer, 'It was calm [1 "harbour was quiet at dawn"]. Prices rose [2]. Also [3 "x y z"] and [2].', 'a found quote stays, an invented one goes, an unknown page is left alone');
  assert.deepEqual(r.sources, { 1: 'https://a.test/x', 2: 'https://b.test/' });
  let activated = null, created = null;
  const fakeW = { tabs: { list: () => ({ tabs: [{ id: 1, url: '' }] }), activate: id => { activated = id; }, wcOf: () => ({ isDestroyed: () => false, executeJavaScriptInIsolatedWorld: async () => true }), create: o => { created = o.url; return 2; } } };
  assert.deepEqual(jump(fakeW, 'https://bad url', 'harbour was quiet'), { ok: false, error: 'bad-input' });
  assert.equal(activated, null, 'malformed URL never activates a blank tab');
  assert.equal(created, null);
  console.log('source-jump self-check ok');
}
