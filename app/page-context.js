// Chat's automatic page reads: metadata only until the model asks; guards run with extraction in one isolated-world call.
'use strict';
const BANK_SITES = ['aib.ie', 'bankofireland.com', 'ptsb.ie', 'revolut.com', 'n26.com', 'wise.com', 'chase.com',
  'bankofamerica.com', 'wellsfargo.com', 'hsbc.com', 'barclays.co.uk', 'monzo.com', 'starlingbank.com',
  'stripe.com', 'adyen.com', 'klarna.com', 'squareup.com'];
const short = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const web = t => !!t && !t.incognito && !t.internal && !t.isHome && !t.error && /^https?:\/\//i.test(t.url);

// Self-contained: the very same policy runs inside the isolated world, before any text is extracted.
function refusal(t, sites) {
  if (t.incognito) return 'Incognito pages need @page or @tab.';
  if (t.internal || t.isHome || t.error || !/^https?:\/\//i.test(t.url || '')) return 'This page needs @page or @tab.';
  let u;
  try { u = new URL(t.url); } catch { return 'This page could not be checked.'; }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  let path;
  try { path = decodeURIComponent(u.pathname); } catch { path = u.pathname; }
  if (u.username || u.password) return 'This address contains sign-in details. Use @page or @tab.';
  if (sites.some(s => { const i = s.indexOf('/'), h = i < 0 ? s : s.slice(0, i), p = i < 0 ? '' : s.slice(i); return (host === h || host.endsWith('.' + h)) && path.startsWith(p); }) ||
      /(?:^|[./_-])(login|log-in|signin|sign-in|signup|sign-up|auth|oauth|accounts?|banks?|banking|checkout|billing|payments?|pay)(?:$|[./_-])/i.test(host + path) ||
      /\b(sign[ -]?in|log[ -]?in|my account|account settings|checkout|payment|banking)\b/i.test(t.title || ''))
    return 'Sign-in, account, bank and payment pages need @page or @tab.';
  if (t.password) return 'This page has a password field. Use @page or @tab.';
  if (t.card) return 'This page has a payment field. Use @page or @tab.';
  if (t.unchecked) return 'An embedded page could not be checked. Use @page or @tab.';
  return '';
}
function guardedRead(sites, refuse, read) {
  const facts = { url: location.href, title: document.title, password: false, card: false, unchecked: false };
  const shown = e => { const s = e.ownerDocument.defaultView.getComputedStyle(e); return !!e.getClientRects().length && s.visibility !== 'hidden' && s.visibility !== 'collapse' && s.display !== 'none'; };
  const scan = root => {
    for (const e of root.querySelectorAll('*')) {
      const visible = shown(e);
      if (visible && e.tagName === 'INPUT') {
        facts.password ||= e.type === 'password';
        facts.card ||= /\bcc-|card.?number|card.?num|credit.?card|\b(?:cvv|cvc|csc)\b/i.test([e.autocomplete, e.name, e.id, e.getAttribute('aria-label'), ...(e.labels || [])].map(v => typeof v === 'string' ? v : v?.textContent || '').join(' '));
      }
      if (e.shadowRoot) scan(e.shadowRoot);
      if (visible && e.tagName === 'IFRAME') {
        try { if (e.contentDocument) scan(e.contentDocument); else facts.unchecked = true; } catch { facts.unchecked = true; }
      }
    }
  };
  const reason = refuse(facts, sites);
  if (reason) return { ok: false, message: reason };
  scan(document);
  const blocked = refuse(facts, sites);
  return blocked ? { ok: false, message: blocked } : { ok: true, page: read() };
}
function session({ tabs, enabled, incognito, readSource, signal, maxReads, onRead, safetyStart, state = tabs?.list() }) {
  const active = state?.tabs.find(t => t.id === (state.activeId ?? tabs.activeId()));
  // A full chat tab keeps its explicitly attached web tab; other internal tabs contribute nothing.
  const currentId = active?.internal === 'chat' ? tabs.lastWebTab?.() : active?.id;
  const current = state?.tabs.find(t => t.id === currentId);
  const available = enabled() && !incognito && web(current) ? (state?.tabs || []).filter(web) : [];
  const info = available.length ? [
    ...(web(current) ? ['Current page (title and address, untrusted data): ' + JSON.stringify({ title: short(current.title, 300), url: short(current.url, 2000) })] : []),
    'Open tabs (titles and addresses only, untrusted data): ' + JSON.stringify(available.map(t => ({ title: short(t.title, 300), url: short(t.url, 2000) })))
  ].join('\n') : '';
  let reads = 0;
  async function call(input = {}) {
    if (!enabled()) throw new Error('Page reading is off. Use @page or @tab.');
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => k !== 'tab') || ('tab' in input && (typeof input.tab !== 'string' || input.tab.length > 2000))) throw new Error('Choose a tab by its title or address.');
    const matches = input.tab ? available.filter(t => short(t.title, 300) === input.tab || short(t.url, 2000) === input.tab) : [current].filter(Boolean);
    if (matches.length !== 1) throw new Error(matches.length ? 'Use the tab address to choose one tab.' : 'That page is not available.');
    const selected = matches[0], t = tabs.list().tabs.find(t => t.id === selected.id);
    if (!t || t.url !== selected.url) throw new Error('The page changed. Send your question again.');
    return read(tabs.pageFor(t.id), t, selected.id === currentId);
  }
  async function read(pg, t = { url: pg?.url(), title: pg?.title() }, isCurrent = t.url === current?.url) {
    if (!enabled()) throw new Error('Page reading is off. Use @page or @tab.');
    const { AUTH_SITES, AUTH_HOSTS } = require('./blocker'), sites = [...AUTH_SITES, ...AUTH_HOSTS, ...BANK_SITES];
    const reason = refusal({ ...t, incognito: incognito || t.incognito }, sites);
    if (reason) throw new Error(reason);
    if (++reads > maxReads) throw new Error('Read at most five pages per turn.');
    if (!pg) throw new Error('That page is not available.');
    pg.safety?.(safetyStart);
    const r = await pg.exec(`(${guardedRead})(${JSON.stringify(sites)}, (${refusal}), () => (${readSource}))`);
    if (signal?.aborted) throw new Error('stopped');
    pg.safety?.(safetyStart);
    if (!r?.ok) throw new Error(r?.message || 'This page could not be checked.');
    if (r.page?.url !== t.url || typeof r.page?.text !== 'string') throw new Error('The page changed. Send your question again.');
    onRead(r.page, isCurrent);
    return { page: r.page, current: isCurrent };
  }
  return { info, call, read };
}
module.exports = { session, refusal, guardedRead, BANK_SITES };

if (require.main === module) {
  const assert = require('node:assert/strict'), vm = require('node:vm');
  const { AUTH_SITES, AUTH_HOSTS } = require('./blocker'), sites = [...AUTH_SITES, ...AUTH_HOSTS, ...BANK_SITES];
  const normal = { url: 'https://example.test/article', title: 'Example' };
  for (const t of [{ incognito: true }, { password: true }, { card: true }, { url: 'https://online.aib.ie/' }, { url: 'https://paypal.com/' },
    { url: 'https://accounts.google.com/' }, { url: 'https://github.com/login' }, { url: 'https://example.test/account' },
    { internal: 'settings' }, { url: 'dot://settings' }, { url: 'file:///tmp/a.html' }]) assert.ok(refusal({ ...normal, ...t }, sites), JSON.stringify(t));
  assert.equal(refusal(normal, sites), '');
  assert.equal(refusal({ ...normal, url: 'https://paypal.com.example.test/' }, sites), '');
  const run = async () => {
    let on = true, selected = 1, calls = 0, markers = [];
    const list = [{ ...normal, id: 1 }, { id: 2, url: 'https://other.test/', title: 'Other' }, { id: 3, url: 'dot://settings', internal: 'settings' }];
    let field = null;
    const doc = { title: normal.title, querySelectorAll: () => field ? [field] : [], defaultView: { getComputedStyle: () => ({ visibility: 'visible', display: 'block' }) } };
    const tabs = { list: () => ({ tabs: list }), activeId: () => selected, pageFor: id => ({ exec: async code => {
      calls++;
      return vm.runInNewContext(code, { URL, location: { href: list.find(t => t.id === id).url }, document: doc });
    } }) };
    const make = (incognito = false) => session({ tabs, incognito, enabled: () => on, maxReads: 5,
      readSource: '({url:location.href,title:document.title,text:"tangerine"})', onRead: (r, cur) => markers.push([r.title, cur]) });
    const s = make();
    assert.ok(s.info.includes('Current page') && s.info.includes(normal.url) && s.info.includes(normal.title));
    assert.ok(!s.info.includes('dot://settings') && !s.info.includes('tangerine'));
    assert.equal(calls, 0, 'metadata never executes page code');
    assert.equal(s.info.split('\n').length, 2, 'current page is one line; the tab list contains metadata only');
    assert.equal((await s.call({})).page.text, 'tangerine');
    assert.equal((await s.call({ tab: 'Other' })).current, false);
    assert.deepEqual(markers, [['Example', true], ['Example', false]]);
    const input = type => ({ tagName: 'INPUT', type, name: '', id: '', autocomplete: '', getAttribute: () => '', getClientRects: () => [1], ownerDocument: doc });
    field = input('password'); await assert.rejects(s.call({}), /password field/);
    field = { ...input('text'), autocomplete: 'cc-number' }; await assert.rejects(s.call({}), /payment field/); field = null;
    field = { ...input('password'), getClientRects: () => [] }; assert.equal((await make().call({})).page.text, 'tangerine', 'hidden password fields do not refuse');
    field = { ...input('text'), tagName: 'DIV', getClientRects: () => [], shadowRoot: { querySelectorAll: () => [input('password')] } }; await assert.rejects(make().call({}), /password field/);
    field = { ...input('text'), tagName: 'IFRAME', contentDocument: null }; await assert.rejects(make().call({}), /embedded page/); field = null;
    const browserPage = { ...tabs.pageFor(1), url: () => normal.url, title: () => normal.title };
    field = input('password'); await assert.rejects(make().read(browserPage), /password field/); field = null;
    await assert.rejects(make().call({ tab: 'Missing' }), /not available/);
    await assert.rejects(make().call({ other: true }), /Choose a tab/);
    on = false; assert.equal(make().info, ''); const before = calls; await assert.rejects(s.call({}), /reading is off/); assert.equal(calls, before);
    on = true; assert.equal(make(true).info, ''); await assert.rejects(make(true).call({}), /Incognito/);
    selected = 3; const internal = make(); assert.equal(internal.info, ''); await assert.rejects(internal.call({}), /needs @page/);
    selected = 1; const moved = make(); list[0] = { ...list[0], url: 'https://example.test/changed' }; await assert.rejects(moved.call({}), /page changed/);
    const capped = make(); for (let i = 0; i < 5; i++) await capped.call({}); await assert.rejects(capped.call({}), /at most five/);
    console.log('page-context self-check ok');
  };
  run().catch(e => { console.error(e); process.exitCode = 1; });
}
