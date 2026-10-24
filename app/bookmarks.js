// Bookmarks: storage, the bookmarks panel/bar, /bookmarks, ⌘D, and omnibox suggestions. Per space. Not secret, so plain
// JSON (store.js). Main process; no Electron at the top level. OWNER: IMPORT builder (pass 4). Contract: ARCHITECTURE.md 16.
// Self-check: node bookmarks.js
'use strict';

const path = require('node:path');
const { readJson, writePrivate } = require('./store');

const FILE = 'bookmarks.json'; // { v:1, items:[Bookmark] }
const MAX = 10000;
/** @typedef {{ id:number, url:string, title:string, folder:string, space:string, at:number }} Bookmark  (id: positive int, as the preload sends it) */

let file = null;  // null until init with a dir: changes stay in memory (plain-Node tests)
let items = [];
let seq = 0;
let ctxRef = null;

/** Only http(s), hash stripped, de-duplicated by space+url. Pure. */
function normalize(url) {
  try {
    if (String(url).length > 2048) return null;
    const u = new URL(String(url)); if (u.protocol !== 'http:' && u.protocol !== 'https:') return null; u.hash = ''; return u.href;
  } catch { return null; }
}
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const hostOf = u => { try { return new URL(u).host; } catch { return u; } };
const isSpace = s => typeof s === 'string' && s.length > 0 && s.length <= 64;
const find = (url, space) => items.find(b => b.url === url && b.space === space);

/** Load <dir>/bookmarks.json, dropping malformed or duplicate items, at most MAX. */
function init(d) {
  file = d ? path.join(d, FILE) : null; items = []; seq = 0;
  const raw = file ? readJson(file) : undefined;
  const seen = new Set();
  for (const b of raw && Array.isArray(raw.items) ? raw.items : []) {
    if (items.length >= MAX) break;
    const url = b && normalize(b.url);
    if (!url || !Number.isInteger(b.id) || b.id <= 0 || !isSpace(b.space) || seen.has(b.space + ' ' + url)) continue;
    seen.add(b.space + ' ' + url);
    items.push({ id: b.id, url, title: clip(b.title, 300) || hostOf(url), folder: clip(b.folder, 300), space: b.space, at: Number(b.at) || 0 });
    seq = Math.max(seq, b.id);
  }
}
function save() { if (file) writePrivate(file, JSON.stringify({ v: 1, items })); }
/** bookmarks:update {space, count, url?, bookmarked?} to the bar; the bar re-reads bookmarks:list. */
function changed(space, extra = {}) {
  if (ctxRef) ctxRef.send('bookmarks:update', { space, count: list(space).length, ...extra });
}

/** Bookmarks for a space (or all). */
function list(space) { return items.filter(b => !space || b.space === space); }

function put({ url, title, folder, space }) {
  const u = normalize(url);
  if (!u || !isSpace(space)) return { error: 'bad-input', message: 'only http(s) pages can be bookmarked' };
  const have = find(u, space);
  if (have) return { bookmark: have, existed: true };
  if (items.length >= MAX) return { error: 'bad-input', message: `bookmarks are full (${MAX})` };
  const b = { id: ++seq, url: u, title: clip(title, 300) || hostOf(u), folder: clip(folder, 300), space, at: Date.now() };
  items.push(b);
  return { bookmark: b };
}
/** Add one bookmark (an existing space+url is returned as is). */
function add(b = {}) {
  const r = put(b);
  if (r.error) return { ok: false, error: r.error, message: r.message };
  if (!r.existed) { save(); changed(b.space, { url: r.bookmark.url, bookmarked: true }); }
  return { ok: true, bookmark: r.bookmark, ...(r.existed ? { existed: true } : {}) };
}
/** Import: many at once, one write. @returns {{added:number, skipped:number}} */
function addMany(list_, space) {
  let added = 0, skipped = 0;
  for (const b of list_) { const r = put({ ...b, space }); if (r.error || r.existed) skipped++; else added++; }
  if (added) { save(); changed(space); }
  return { added, skipped };
}
/** By numeric id, or by url within a space. @returns {{ok:true, removed:boolean}} */
function remove(idOrUrl, space) {
  const u = typeof idOrUrl === 'string' ? normalize(idOrUrl) : null;
  const i = items.findIndex(b => (typeof idOrUrl === 'number' ? b.id === idOrUrl : b.url === u) && (!space || b.space === space));
  if (i < 0) return { ok: true, removed: false };
  const [b] = items.splice(i, 1);
  save(); changed(b.space, { url: b.url, bookmarked: false });
  return { ok: true, removed: true };
}

/** Omnibox feed: bookmarks whose url/title contains the text, for the current space. The NAV omnibox folds these in. */
function suggest(text, { space, limit = 3 } = {}) {
  const q = String(text).trim().toLowerCase();
  if (!q || q.startsWith('/') || q.length > 200) return [];
  return list(space).filter(b => b.url.toLowerCase().includes(q) || b.title.toLowerCase().includes(q))
    .slice(0, limit).map(b => ({ kind: 'bookmark', title: b.title, url: b.url }));
}

/** ⌘D: bookmark (or un-bookmark) the active tab. Main's menu calls this with the active tab id. */
function bookmarkActive(tabId) {
  const t = require('./tabs').list().tabs.find(x => x.id === tabId);
  const url = t && !t.isHome && !t.internal && !t.error ? normalize(t.url) : null;
  if (!url) return { ok: false, error: 'bad-input', message: 'only web pages can be bookmarked' };
  const have = find(url, t.space);
  if (have) { remove(have.id); return { ok: true, bookmarked: false, url }; }
  const r = add({ url, title: t.title, space: t.space });
  return r.ok ? { ok: true, bookmarked: true, bookmark: r.bookmark } : r;
}

/** bookmarks:list {} -> {items, bar}, :add {url,title}, :remove {id}|{url}, :toggle {} (active tab) — the shell, current space. */
function register(ctx) {
  ctxRef = ctx;
  init(ctx.userData);
  const tabs = () => require('./tabs');
  const BAD = { ok: false, error: 'bad-input' };
  const settings = require('./settings-store');
  const bar = () => { try { return !!(settings.get('bookmarks') || {}).bar; } catch { return false; } }; // the optional bar (a setting)
  settings.onChange(key => { if (key === 'bookmarks') changed(tabs().currentSpace()); }); // the bar re-reads bookmarks:list
  ctx.handle('bookmarks:list', () => ({ ok: true, items: list(tabs().currentSpace()), bar: bar() }));
  ctx.handle('bookmarks:add', ({ url, title }) => {
    if (typeof url !== 'string' || (title != null && typeof title !== 'string')) return BAD;
    return add({ url: url.trim(), title, space: tabs().currentSpace() });
  });
  ctx.handle('bookmarks:remove', ({ id, url }) => {
    if (Number.isInteger(id) && id > 0) return remove(id, tabs().currentSpace());
    return typeof url === 'string' && normalize(url.trim()) ? remove(url.trim(), tabs().currentSpace()) : BAD;
  });
  ctx.handle('bookmarks:toggle', () => { const id = tabs().activeId(); return id == null ? { ok: false, error: 'no-tab' } : bookmarkActive(id); });
}

/** pass 4.5 shim (architect, ARCHITECTURE.md 17.2): this store for profile P. One profile today, so the module itself;
 * PROFILES-STORES makes it a per-profile instance (profiles.scoped) with the same method names. */
function of(_P) { return module.exports; }

module.exports = { of, FILE, MAX, normalize, init, list, add, addMany, remove, suggest, bookmarkActive, register };

// node bookmarks.js : storage round-trip in a temp dir, de-dup, removal, the suggestion filter.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const fs = require('node:fs'), os = require('node:os');
  assert.equal(normalize('https://a.com/x#frag'), 'https://a.com/x');
  assert.equal(normalize('javascript:alert(1)'), null);
  assert.equal(normalize('https://a.com/' + 'x'.repeat(2048)), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-bm-'));
  try {
    init(dir);
    const sent = []; ctxRef = { send: (ch, d) => sent.push([ch, d]) };
    const a = add({ url: 'https://news.example.com/#top', title: '  Example   News ', space: 'home' });
    assert.ok(a.ok && a.bookmark.id === 1 && a.bookmark.title === 'Example News' && a.bookmark.url === 'https://news.example.com/');
    assert.equal(add({ url: 'https://news.example.com/', space: 'home' }).existed, true);
    assert.equal(add({ url: 'https://news.example.com/', space: 'work' }).bookmark.id, 2); // per space
    assert.equal(add({ url: 'file:///etc/passwd', space: 'home' }).error, 'bad-input');
    assert.deepEqual(sent[0], ['bookmarks:update', { space: 'home', count: 1, url: 'https://news.example.com/', bookmarked: true }]);
    assert.deepEqual(addMany([{ url: 'https://a.test/', title: 'A', folder: 'Bar' }, { url: 'ftp://x' }, { url: 'https://news.example.com/' }], 'home'), { added: 1, skipped: 2 });
    assert.equal(suggest('exa', { space: 'home' }).length, 1);
    assert.equal(suggest('exa', { space: 'studio' }).length, 0);
    assert.equal(suggest('', { space: 'home' }).length, 0);
    assert.equal(suggest('/bookmarks', { space: 'home' }).length, 0);
    assert.deepEqual(suggest('news', { space: 'home' })[0], { kind: 'bookmark', title: 'Example News', url: 'https://news.example.com/' });
    assert.equal((fs.statSync(path.join(dir, FILE)).mode & 0o777), 0o600);
    init(dir); // reload from disk
    assert.equal(list().length, 3); assert.equal(list('home').length, 2);
    assert.equal(add({ url: 'https://b.test/', space: 'home' }).bookmark.id, 4); // ids continue after a reload
    assert.deepEqual(remove('https://news.example.com/', 'home'), { ok: true, removed: true });
    assert.equal(list('work').length, 1); // the work copy stays
    assert.deepEqual(remove(2), { ok: true, removed: true });
    assert.deepEqual(remove(99), { ok: true, removed: false });
    // ⌘D toggles the active web tab; home/internal/error pages are refused
    require('./tabs').list = () => ({ tabs: [{ id: 5, url: 'https://cmd-d.test/a#x', title: 'Cmd D', space: 'work' },
      { id: 6, url: 'dot://settings', title: 'settings', space: 'work', internal: 'settings' }, { id: 7, url: 'dot://home', isHome: true, space: 'work' }] });
    assert.equal(bookmarkActive(5).bookmarked, true);
    assert.equal(list('work').some(b => b.url === 'https://cmd-d.test/a' && b.title === 'Cmd D'), true);
    assert.deepEqual(bookmarkActive(5), { ok: true, bookmarked: false, url: 'https://cmd-d.test/a' });
    assert.equal(bookmarkActive(6).error, 'bad-input'); assert.equal(bookmarkActive(7).error, 'bad-input'); assert.equal(bookmarkActive(99).error, 'bad-input');
    fs.writeFileSync(path.join(dir, FILE), JSON.stringify({ v: 1, items: [{ id: 1, url: 'javascript:x', space: 'home' }, { id: 'x', url: 'https://a.test/', space: 'home' }, { id: 3, url: 'https://ok.test/', space: 'home', title: '' }] }));
    init(dir);
    assert.deepEqual(list().map(b => [b.id, b.title]), [[3, 'ok.test']]); // malformed dropped, empty title -> host
  } finally { fs.rmSync(dir, { recursive: true, force: true }); ctxRef = null; init(null); }
  console.log('bookmarks self-check ok');
}
