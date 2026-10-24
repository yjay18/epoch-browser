// Browsing history (per profile, per space) and omnibox suggestions. No Electron at the top level.
// OWNER: NAV builder; PROFILES-STORES in pass 4.5. Contract: ARCHITECTURE.md 14.3 and 17.9. File: <profile>/history.json.
const path = require('node:path');
const store = require('./store');
const profiles = require('./profiles');

const MAX_ENTRIES = 20000;
const MAX_URL = 2048;
const MAX_TITLE = 300;
const SAVE_DELAY_MS = 2000;

// An API key typed or pasted as text (sk-ant-, sk-proj-, sk-or-v1-, gsk_, xai-, AIza…, pplx-, fw_, hf_). main.js guards
// IPC text with it, and history never keeps a URL that holds one (a key typed into the address bar became a search).
const KEYISH = /\b(?:sk-[A-Za-z0-9_-]{20,}|(?:gsk|fw|hf)_[A-Za-z0-9]{20,}|(?:xai|pplx)-[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,})/;
const keyIn = url => { try { return KEYISH.test(decodeURIComponent(url)); } catch { return KEYISH.test(url); } };
const keyOf = (space, url) => space + '\n' + url;
const parse = s => { try { return new URL(s); } catch { return null; } };
const isSpaceName = s => typeof s === 'string' && s.length > 0 && s.length <= 64;

/** http(s) URL without its #hash, at most MAX_URL chars, else null. */
function clean(url) {
  const u = typeof url === 'string' && url.length <= MAX_URL ? parse(url) : null;
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return null;
  u.hash = '';
  return u.href.length <= MAX_URL ? u.href : null;
}
/** A real page title, or '' when it is missing or just Chromium's fallback (the URL itself). */
function realTitle(title, url) {
  const t = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) : '';
  return t === url || t === url.replace(/^https?:\/\//, '') || t === url.replace(/^https?:\/\//, '').replace(/\/$/, '') ? '' : t;
}
const hostOf = url => parse(url).host;

/**
 * One profile's history (17.2): <c.userData>/history.json, or memory only without a folder.
 * @typedef {{url:string, title:string, last:number, count:number, space:string}} Entry  (space: the space id)
 */
function create(c = {}) {
  const P = c.profile || null;
  const file = c.userData ? path.join(c.userData, 'history.json') : null;
  /** @type {Map<string, Entry>} space + '\n' + url -> entry; Map order = least recent first */
  const entries = new Map();
  const lastByTab = new Map(); // tabId -> last recorded URL (no hash), for in-page visits
  let timer = null;

  function save(now) {
    if (!file) return;
    clearTimeout(timer);
    timer = null;
    if (!now) { timer = setTimeout(() => save(true), SAVE_DELAY_MS); timer.unref?.(); return; }
    try { store.writePrivate(file, JSON.stringify({ v: 1, entries: [...entries.values()] })); }
    catch (e) { process.stderr.write(`history not saved: ${e.code || 'error'}\n`); }
  }

  /** Load <dir>/history.json (bad entries dropped; an unreadable file is moved aside by store.readJson). */
  function load() {
    entries.clear();
    if (!file) return;
    const data = store.readJson(file);
    const list = data && data.v === 1 && Array.isArray(data.entries) ? data.entries : [];
    const good = [];
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      const url = clean(e.url);
      if (!url || url !== e.url || !isSpaceName(e.space) || typeof e.title !== 'string'
        || !Number.isFinite(e.last) || e.last < 0 || !Number.isInteger(e.count) || e.count < 1) continue;
      good.push({ url, title: e.title.slice(0, MAX_TITLE) || hostOf(url), last: e.last, count: e.count, space: e.space });
    }
    good.sort((a, b) => a.last - b.last);
    for (const e of good.slice(-MAX_ENTRIES)) entries.set(keyOf(e.space, e.url), e);
  }

  /** A main-frame visit (tabs.js onVisit). Only http(s) URLs are kept; an in-page visit counts only when the URL (no hash) changed. */
  function add({ tabId, space, url, title: t, inPage } = {}) {
    const u = clean(url);
    if (!u || !isSpaceName(space) || keyIn(u)) { lastByTab.delete(tabId); return; }
    if (inPage && lastByTab.get(tabId) === u) return;
    lastByTab.set(tabId, u);
    const k = keyOf(space, u), e = entries.get(k) || { url: u, title: '', last: 0, count: 0, space };
    entries.delete(k); // re-insert: the Map stays ordered least recent first
    e.count++;
    e.last = Date.now();
    e.title = realTitle(t, u) || e.title || hostOf(u);
    entries.set(k, e);
    if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
    save(false);
  }

  /**
   * Import visits from another browser: their own last-visit time and count. A page already in Dot's history keeps the
   * larger count and the later time (importing twice changes nothing). @returns {{added:number, merged:number, skipped:number}}
   */
  function importMany(list, space) {
    let added = 0, merged = 0, skipped = 0;
    if (!isSpaceName(space)) return { added, merged, skipped: Array.isArray(list) ? list.length : 0 };
    for (const h of Array.isArray(list) ? list : []) {
      const u = clean(h && h.url);
      if (!u || keyIn(u)) { skipped++; continue; }
      const last = Number.isFinite(h.last) && h.last > 0 ? Math.min(h.last, Date.now()) : Date.now();
      const count = Number.isInteger(h.count) && h.count > 0 ? Math.min(h.count, 1e6) : 1;
      const k = keyOf(space, u), e = entries.get(k);
      if (e) { e.count = Math.max(e.count, count); e.last = Math.max(e.last, last); e.title = e.title || realTitle(h.title, u) || hostOf(u); merged++; }
      else { entries.set(k, { url: u, title: realTitle(h.title, u) || hostOf(u), last, count, space }); added++; }
    }
    // keep the Map least recent first, at most MAX_ENTRIES
    const all = [...entries.values()].sort((a, b) => a.last - b.last).slice(-MAX_ENTRIES);
    entries.clear();
    for (const e of all) entries.set(keyOf(e.space, e.url), e);
    if (added || merged) save(false);
    return { added, merged, skipped };
  }

  /** A title for a visit already recorded (tabs.js onTitle). */
  function title({ space, url, title: t } = {}) {
    const u = clean(url), e = u && entries.get(keyOf(space, u)), real = e && realTitle(t, u);
    if (real && real !== e.title) { e.title = real; save(false); }
  }

  /** @returns {{url:string,title:string,last:number,count:number}[]} */
  function search(text, { space, limit = 50 } = {}) {
    const q = typeof text === 'string' ? text.trim().toLowerCase() : '';
    const n = Math.max(1, Math.min(200, Number.isInteger(limit) ? limit : 50));
    const mine = [...entries.values()].filter(e => space === undefined || e.space === space);
    let hits;
    if (!q) hits = mine.sort((a, b) => b.last - a.last);
    else {
      hits = [];
      for (const e of mine) {
        const url = e.url.toLowerCase(), prefix = url.replace(/^https?:\/\//, '').replace(/^www\./, '').startsWith(q);
        if (prefix || url.includes(q) || e.title.toLowerCase().includes(q)) hits.push({ e, score: (prefix ? 2 : 1) * (1 + Math.log2(e.count)) });
      }
      hits = hits.sort((a, b) => b.score - a.score || b.e.last - a.e.last).map(h => h.e);
    }
    return hits.slice(0, n).map(({ url, title: t, last, count }) => ({ url, title: t, last, count }));
  }

  /** @returns {{kind:'url'|'search'|'tab'|'history', title:string, url:string, tabId?:number}[]} at most 8, no URL twice */
  function suggest(text, { space, tabs: open = [], bookmarks = [] } = {}) {
    const s = typeof text === 'string' ? text.trim() : '';
    if (!s || s.startsWith('/') || s.length > 200) return [];
    const tabs = tabsOf(P) || require('./tabs'), out = [], seen = new Set(); // this profile's search engine
    const push = item => { if (out.length < 8 && !seen.has(item.url)) { seen.add(item.url); out.push(item); } };
    // Inline completion: text that starts a visited host (scheme and www. ignored) comes first, marked `complete`, and the
    // shell highlights it so Enter opens that site: "git" -> github.com, "en.wiki" -> en.wikipedia.org, not a search.
    const bare = s.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
    if (/^[a-z0-9-]+(\.[a-z0-9-]*)*$/.test(bare)) {
      const site = search(bare, { space, limit: 50 }).map(h => parse(h.url)).find(u => u.host.replace(/^www\./, '').startsWith(bare));
      if (site) push({ kind: 'url', title: site.host, url: site.origin + '/', complete: true });
    }
    const n = tabs.normalizeInput(s);
    if (n.ok) {
      // the engine template is private to tabs.js: a search for s is the probe's search URL with s swapped in
      const probe = 'dot search probe', searchUrl = tabs.normalizeInput(probe).url.replace(encodeURIComponent(probe), () => encodeURIComponent(s));
      const { HOME_LABEL, SETTINGS_LABEL } = require('./tabs');
      if (n.home) push({ kind: 'url', title: HOME_LABEL, url: HOME_LABEL });
      else if (n.internal) push({ kind: 'url', title: SETTINGS_LABEL, url: SETTINGS_LABEL });
      else if (n.url === searchUrl) push({ kind: 'search', title: `search “${s}”`, url: n.url });
      else push({ kind: 'url', title: n.url, url: n.url });
    }
    const q = s.toLowerCase();
    open.filter(t => t && (String(t.title).toLowerCase().includes(q) || String(t.url).toLowerCase().includes(q))).slice(0, 3)
      .forEach(t => push({ kind: 'tab', title: String(t.title), url: String(t.url), tabId: t.id }));
    for (const b of bookmarks) push({ kind: 'bookmark', title: String(b.title), url: String(b.url) }); // pass 4: bookmarks.suggest, before history
    for (const h of search(s, { space, limit: 16 })) push({ kind: 'history', title: h.title, url: h.url });
    return out;
  }

  /** Forget one URL (hash ignored) in a space. Written at once. */
  function remove(url, space) {
    const u = clean(url);
    if (u && entries.delete(keyOf(space, u))) save(true);
  }

  /** @param {{spaces?: string[]}} [opts] omit spaces = every space. Written at once. */
  function clear({ spaces } = {}) {
    if (!Array.isArray(spaces)) entries.clear();
    else for (const [k, e] of entries) if (spaces.includes(e.space)) entries.delete(k);
    lastByTab.clear();
    save(true);
  }

  /** Synchronous write of pending changes (main calls it on window close). */
  function flush() { if (timer) save(true); }

  load();
  const inst = { profile: P, add, importMany, title, search, suggest, remove, clear, flush,
    dispose() { flush(); clearTimeout(timer); live.delete(inst); }, _entries: entries };
  live.add(inst);
  return inst;
}

const live = new Set();
const of = profiles.scoped(create);
/** Every profile's pending history to disk (main, on quit). */
function flushAll() { for (const inst of live) { try { inst.flush(); } catch (e) { process.stderr.write(`history not saved: ${e.code || e.message}\n`); } } }
/** The tab manager of P's window (the shim: the module itself); null when P has no window. */
const tabsOf = P => { const t = require('./tabs'); return P && typeof t.of === 'function' ? t.of(P) : t; };

// ---- deprecated (pass 4.5): the fallback profile's history; plain-Node callers without a profile get one loose
// instance (memory only, or the folder init(dir) named). No new call site uses these.
let loose = null;
const legacy = () => { const P = profiles.fallback(); return P ? of(P) : (loose || (loose = create({}))); };
function init(dir) { if (profiles.fallback()) return void legacy(); if (loose) loose.dispose(); loose = create({ userData: dir }); } // deprecated (pass 4.5)
const add = v => legacy().add(v);                    // deprecated (pass 4.5)
const importMany = (l, s) => legacy().importMany(l, s); // deprecated (pass 4.5)
const title = v => legacy().title(v);                // deprecated (pass 4.5)
const search = (t, o) => legacy().search(t, o);      // deprecated (pass 4.5)
const suggest = (t, o) => legacy().suggest(t, o);    // deprecated (pass 4.5)
const remove = (u, s) => legacy().remove(u, s);      // deprecated (pass 4.5)
const clear = o => legacy().clear(o);                // deprecated (pass 4.5)
const flush = () => legacy().flush();                // deprecated (pass 4.5)

const BAD = { ok: false, error: 'bad-input' };
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : null);
const spaceOf = P => { const m = tabsOf(P); return m ? m.currentSpace() : null; };

/** IPC (shell): history:search, history:delete, omni:suggest. All for the sender's profile and its current space. */
function register(ctx) {
  ctx.handle('history:search', ({ text: t = '', limit }, { profile } = {}) => {
    const q = text(t, MAX_URL);
    if (q == null || (limit !== undefined && !(Number.isInteger(limit) && limit > 0))) return BAD;
    const space = spaceOf(profile);
    return { ok: true, items: space == null ? [] : of(profile).search(q, { space, limit: Math.min(limit || 50, 200) }) };
  });
  ctx.handle('history:delete', ({ url }, { profile } = {}) => {
    const u = text(url, MAX_URL);
    if (!u) return BAD;
    const space = spaceOf(profile);
    if (space != null) of(profile).remove(u, space);
    return { ok: true };
  });
  ctx.handle('omni:suggest', ({ text: t }, { profile } = {}) => {
    const q = text(t, MAX_URL);
    if (q == null) return BAD;
    const m = tabsOf(profile);
    if (!m) return { ok: true, items: [] };
    const l = m.list();
    return { ok: true, items: of(profile).suggest(q, { space: l.space, tabs: l.tabs, bookmarks: require('./bookmarks').of(profile).suggest(q, { space: l.space, limit: 3 }) }) };
  });
}

module.exports = { of, create, flushAll, KEYISH, register,
  init, add, importMany, title, search, suggest, remove, clear, flush }; // the last nine: deprecated (pass 4.5)

// `node history.js`: assert-based self-check in a temp dir (no Electron).
if (require.main === module) {
  const assert = require('node:assert');
  const fs = require('node:fs'), os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-history-'));
  const PA = { id: 'a', dir }, PB = { id: 'b', dir: path.join(dir, 'B') };
  fs.mkdirSync(PB.dir);
  let H = null; // profile A's instance; init re-reads its file
  const init = d => { if (H) H.dispose(); H = create({ profile: PA, userData: d }); };
  const add = v => H.add(v), title = v => H.title(v), search = (t, o) => H.search(t, o), suggest = (t, o) => H.suggest(t, o),
    remove = (u, s) => H.remove(u, s), clear = o => H.clear(o), flush = () => H.flush(), importMany = (l, s) => H.importMany(l, s);
  try {
    const f = path.join(dir, 'history.json');
    init(dir);
    // only http(s), hash stripped, counted per space + URL
    add({ tabId: 1, space: 'home', url: 'https://www.example.com/a#x', title: '  Example \n  A ', inPage: false });
    add({ tabId: 1, space: 'home', url: 'https://www.example.com/a#y', title: 'Example A', inPage: true }); // same URL: no count
    add({ tabId: 1, space: 'home', url: 'file:///etc/passwd', title: 'x' });
    add({ tabId: 2, space: 'home', url: 'javascript:alert(1)' });
    for (const k of ['gsk_' + 'a'.repeat(24), 'xai-' + 'b'.repeat(24), 'AIza' + 'c'.repeat(35), 'pplx-' + 'd'.repeat(24), 'hf_' + 'e'.repeat(24), 'sk-ant-' + 'f'.repeat(24)]) {
      assert.ok(KEYISH.test(k), k);
      add({ tabId: 2, space: 'home', url: 'https://duckduckgo.com/?q=' + encodeURIComponent(k) }); // a key typed as a search is never kept
    }
    assert.ok(!KEYISH.test('me@example.com') && !KEYISH.test('sk-short') && !KEYISH.test('the hf_ prefix'));
    add({ tabId: 2, space: 'home', url: 'https://x.com/' + 'a'.repeat(MAX_URL) });
    add({ tabId: 1, space: 'home', url: 'https://www.example.com/a', title: 'https://www.example.com/a' }); // fallback title: keeps the real one
    assert.deepStrictEqual(search('', { space: 'home' }).map(e => [e.url, e.title, e.count]), [['https://www.example.com/a', 'Example A', 2]]);
    add({ tabId: 3, space: 'home', url: 'https://docs.example.org/guide', title: '' }); // empty title -> host
    assert.strictEqual(search('docs', { space: 'home' })[0].title, 'docs.example.org');
    title({ tabId: 3, space: 'home', url: 'https://docs.example.org/guide#top', title: 'The Guide' });
    assert.strictEqual(search('docs', { space: 'home' })[0].title, 'The Guide');
    add({ tabId: 4, space: 'work', url: 'https://example.com/work', title: 'Work page' });
    // prefix (scheme and www. ignored) ranks above substring; spaces are separate
    for (let i = 0; i < 3; i++) add({ tabId: 5, space: 'home', url: 'https://news.site/example', title: 'news' });
    assert.deepStrictEqual(search('exa', { space: 'home' }).map(e => e.url), ['https://www.example.com/a', 'https://news.site/example', 'https://docs.example.org/guide']);
    assert.deepStrictEqual(search('GUIDE', { space: 'home' }).map(e => e.url), ['https://docs.example.org/guide']);
    assert.deepStrictEqual(search('work', { space: 'home' }), []);
    assert.strictEqual(search('', { space: 'home', limit: 1 }).length, 1);
    assert.strictEqual(search('').length, 4); // no space = every space
    // suggest: url or search first, then open tabs, then history; '/' and long text -> []
    const tabsMod = require('./tabs');
    const sg = suggest('exa', { space: 'home', tabs: [{ id: 9, title: 'Exam notes', url: 'https://notes.app/1' }] });
    assert.deepStrictEqual(sg.map(x => x.kind), ['url', 'search', 'tab', 'history', 'history', 'history']);
    assert.deepStrictEqual(sg[0], { kind: 'url', title: 'www.example.com', url: 'https://www.example.com/', complete: true }); // a visited host completes
    assert.strictEqual(sg[1].url, tabsMod.SEARCH_URL + 'exa'); assert.strictEqual(sg[1].title, 'search “exa”'); assert.strictEqual(sg[2].tabId, 9);
    assert.strictEqual(suggest('docs.exa', { space: 'home' })[0].url, 'https://docs.example.org/');
    assert.strictEqual(suggest('wor', { space: 'home' })[0].kind, 'search', 'another space\'s history never completes');
    assert.strictEqual(suggest('kumquat', { space: 'home' })[0].kind, 'search');
    assert.deepStrictEqual(suggest('example.com/work', { space: 'home' })[0], { kind: 'url', title: 'https://example.com/work', url: 'https://example.com/work' });
    assert.strictEqual(suggest('www.example.com/a', { space: 'home' }).length, 1); // the url item and the history entry are the same URL
    assert.strictEqual(suggest('dot://home', {})[0].url, 'dot://home');
    assert.strictEqual(suggest('dot://settings', {})[0].url, 'dot://settings');
    assert.ok(tabsMod.setSearchTemplate('https://kagi.com/search?q=%s'));
    assert.strictEqual(suggest('$& x', {})[0].url, 'https://kagi.com/search?q=' + encodeURIComponent('$& x'));
    assert.ok(tabsMod.setSearchTemplate(tabsMod.SEARCH_URL + '%s'));
    assert.deepStrictEqual(suggest('javascript:alert(1)', {}), []);
    for (const t of ['/time dusk', 'x'.repeat(201), '', '   ']) assert.deepStrictEqual(suggest(t, { space: 'home' }), [], t);
    assert.ok(suggest('e', { space: 'home', tabs: Array.from({ length: 9 }, (_, i) => ({ id: i + 1, title: 'e' + i, url: 'https://e.com/' + i })) }).length <= 8);
    // persistence: debounced write, flush writes now, mode 0600, bad entries dropped on load
    flush();
    assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
    const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
    raw.entries.push({ url: 'javascript:x', title: '', last: 1, count: 1, space: 'home' }, { url: 'https://ok.com/', title: 3, last: 1, count: 1, space: 'home' }, null);
    fs.writeFileSync(f, JSON.stringify(raw));
    init(dir);
    assert.strictEqual(search('').length, 4);
    // remove and clear write at once
    remove('https://docs.example.org/guide#anything', 'home');
    assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).entries.length, 3);
    clear({ spaces: ['work'] });
    assert.deepStrictEqual(search('', { space: 'work' }), []);
    assert.strictEqual(search('', { space: 'home' }).length, 2);
    clear();
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { v: 1, entries: [] });
    // the cap drops the least recent
    for (let i = 0; i < MAX_ENTRIES + 5; i++) add({ tabId: 1, space: 'home', url: 'https://cap.test/' + i });
    assert.strictEqual(search('', { limit: 200 }).length, 200);
    assert.strictEqual(H._entries.size, MAX_ENTRIES); assert.ok(!H._entries.has(keyOf('home', 'https://cap.test/4')) && H._entries.has(keyOf('home', 'https://cap.test/5')));
    clear();
    // import: the other browser's own times and counts; a second import of the same pages changes nothing
    add({ tabId: 1, space: 'home', url: 'https://known.test/' });
    const old = Date.now() - 30 * 86400000;
    const imp = [{ url: 'https://imported.test/a', title: 'A', last: old, count: 7 }, { url: 'https://known.test/', title: 'K', last: old, count: 3 }, { url: 'ftp://x' }];
    assert.deepStrictEqual(importMany(imp, 'home'), { added: 1, merged: 1, skipped: 1 });
    let got = Object.fromEntries(search('', { space: 'home' }).map(e => [e.url, e]));
    assert.deepStrictEqual([got['https://imported.test/a'].last, got['https://imported.test/a'].count], [old, 7], 'not today, not 1');
    assert.ok(got['https://known.test/'].last > old && got['https://known.test/'].count === 3, 'the larger count and the later time');
    assert.deepStrictEqual(importMany(imp, 'home'), { added: 0, merged: 2, skipped: 1 });
    got = Object.fromEntries(search('', { space: 'home' }).map(e => [e.url, e]));
    assert.deepStrictEqual([got['https://imported.test/a'].count, got['https://known.test/'].count], [7, 3], 'importing twice doubles nothing');
    clear();
    // a corrupt file is moved aside and history starts empty
    fs.writeFileSync(f, '{nope');
    init(dir);
    assert.ok(fs.existsSync(f + '.bad')); assert.deepStrictEqual(search(''), []);
    // IPC payload rules (fake ctx): each handler reads the sender's profile only
    const h = {};
    Object.assign(tabsMod, { of: () => tabsMod, currentSpace: () => 'home', list: () => ({ space: 'home', tabs: [] }) });
    require('./bookmarks').of = () => ({ suggest: () => [] });
    register({ userData: dir, handle: (ch, fn) => { h[ch] = fn; } });
    H.dispose(); H = of(PA);
    const A = { profile: PA }, B = { profile: PB };
    add({ tabId: 1, space: 'home', url: 'https://ipc.test/', title: 'IPC' });
    assert.deepStrictEqual(h['history:search']({ text: 'ipc' }, A).items.map(i => i.url), ['https://ipc.test/']);
    for (const p of [{ text: 3 }, { limit: 0 }, { limit: 1.5 }, { limit: '5' }]) assert.deepStrictEqual(h['history:search'](p, A), BAD, JSON.stringify(p));
    assert.deepStrictEqual(h['omni:suggest']({ text: 'ipc' }, A).items.map(i => i.kind), ['url', 'search']); // the completion is that history row
    assert.deepStrictEqual(h['omni:suggest']({}, A), BAD);
    // two profiles: B has its own file; A's visits never show in B, B's delete never touches A
    assert.deepStrictEqual(h['history:search']({ text: 'ipc' }, B).items, []);
    assert.deepStrictEqual(h['omni:suggest']({ text: 'ipc' }, B).items.map(i => i.kind), ['search'], 'no completion from A\'s history');
    of(PB).add({ tabId: 9, space: 'home', url: 'https://only-b.test/', title: 'B' });
    of(PB).flush();
    H.flush();
    assert.ok(fs.existsSync(path.join(PB.dir, 'history.json')) && !(fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('only-b')), 'B writes its own folder');
    assert.deepStrictEqual(search('only-b'), []);
    assert.deepStrictEqual(h['history:delete']({ url: 'https://ipc.test/' }, B), { ok: true });
    assert.strictEqual(search('ipc').length, 1, 'B cannot delete A\'s history');
    of.drop(PB.id); // dropped: written, then a fresh read
    assert.strictEqual(of(PB).search('only-b').length, 1);
    assert.deepStrictEqual(h['history:delete']({ url: '' }, A), BAD);
    assert.deepStrictEqual(h['history:delete']({ url: 'https://ipc.test/' }, A), { ok: true });
    assert.deepStrictEqual(search(''), []);
    flushAll();
    console.log('history self-check ok');
  } finally { if (H) H.dispose(); of.drop(PB.id); fs.rmSync(dir, { recursive: true, force: true }); }
}
