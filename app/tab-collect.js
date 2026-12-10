// §201: /collect turns the window's tabs (the space on screen) into one note: a link per page and one line from it (its
// description, else its first paragraph). Sign-in, account and bank pages give their link only. Picked tabs (§190) can
// also go to chat as one comparison table: Compare N tabs, a chat turn with those tabs attached (chat's own consent).
'use strict';
const WORLD = 1028, MAX_TABS = 60;
const { refusal, BANK_SITES } = require('./page-context');
const sites = () => { const { AUTH_SITES, AUTH_HOSTS } = require('./blocker'); return [...AUTH_SITES, ...AUTH_HOSTS]; };
/** Runs in the page's isolated world: one line about the page. */
function lineInPage() {
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  const meta = document.querySelector('meta[name="description"], meta[property="og:description"]')?.content;
  const p = [...document.querySelectorAll('main p, article p, p')].map(x => clean(x.textContent)).find(t => t.length > 40);
  return clean(meta || p || '').slice(0, 200);
}
const md = s => String(s || '').replace(/([\\[\]()*_`#>])/g, '\\$1').replace(/\s+/g, ' ').trim();
/** The note's markdown from rows {title, url, line}. */
function markdown(rows) {
  return rows.map(r => `- [${md(r.title) || md(new URL(r.url).host)}](${r.url.replace(/[()\s]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))})` + (r.line ? '\n  ' + md(r.line) : '')).join('\n');
}
async function collect(W) {
  if (!W?.tabs) return { ok: false, error: 'no-window' };
  const rows = [];
  for (const t of W.tabs.list().tabs.slice(0, MAX_TABS)) {
    if (t.homeItem || t.isHome || t.internal || t.error || !/^https?:\/\//i.test(t.url)) continue;
    let line = '';
    const wc = W.tabs.wcOf(t.id);
    if (wc && !t.sleeping && !t.lazy && !refusal(t, sites(), false, BANK_SITES)) line = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(${lineInPage})()` }]).catch(() => '') || '';
    rows.push({ title: String(t.title || '').slice(0, 200), url: t.url, line: String(line).slice(0, 200) });
  }
  if (!rows.length) return { ok: false, error: 'not-found', message: 'No web pages here to collect' };
  const docs = require('./docs'), when = new Date().toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  let id;
  try { id = docs.of(W.profile).add({ title: 'Tabs · ' + when, markdown: markdown(rows) }).id; } catch (e) { return { ok: false, error: 'bad-input', message: 'Note could not be saved' }; }
  const r = docs.open(W, id);
  return { ok: true, id, count: rows.length, ...(r?.tabId != null ? { tabId: r.tabId } : {}) };
}
const COMPARE = 'Compare these pages in one table: a column for each page, a row for each thing they share (price, size, features, terms and so on). Keep cells short. After the table, one line on how they differ most.';
/** Picked tabs' menu: Compare N tabs (2 to 4, chat's attachment limit). pages: the picked web pages' ids. */
function compareItems(P, m, pages, W) {
  if (pages.length < 2 || pages.length > 4 || P?.incognito || !W || !require('./settings-store').aiOn()) return [];
  return [{ label: `Compare ${pages.length} tabs`, click: () => ctx?.chatWith?.(W, COMPARE, { mentions: pages.filter(id => m.has(id)).map(id => ({ kind: 'tab', id })) }) }];
}
let ctx;
function register(c) {
  ctx = c;
  c.handle('tabs:collect', (_p, { W }) => collect(W), ['shell']);
}
module.exports = { collect, markdown, lineInPage, compareItems, register, COMPARE };

if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.equal(markdown([{ title: 'A [b] *c*', url: 'https://a.test/x (1)', line: 'One line' }, { title: '', url: 'https://b.test/', line: '' }]),
    '- [A \\[b\\] \\*c\\*](https://a.test/x%20%281%29)\n  One line\n- [b.test](https://b.test/)');
  new Function('return ' + lineInPage.toString());
  const settings = require('./settings-store'), was = settings.aiOn();
  try {
    settings.shared.set('aiFeatures', { enabled: false });
    assert.deepEqual(compareItems({ id: 'a' }, { has: () => true }, [1, 2], {}), [], 'AI off hides Compare N tabs');
    settings.shared.set('aiFeatures', { enabled: true });
    assert.equal(compareItems({ id: 'a' }, { has: () => true }, [1, 2], {}).length, 1);
  } finally { settings.shared.set('aiFeatures', { enabled: was }); }
  console.log('tab-collect self-check ok');
}
