// Bookmarks: storage, the bookmarks panel/bar, /bookmarks, ⌘D, and omnibox suggestions. Per profile, per space. Not
// secret, so plain JSON (store.js). Main process; no Electron at the top level. Area: tabs-navigation.
// Contract: ARCHITECTURE.md 16 and 17.9. File: <profile>/bookmarks.json.
// Self-check: node bookmarks.js
'use strict';

const path = require('node:path');
const { savePrivate } = require('./store');
const profiles = require('./profiles');

const FILE = 'bookmarks.json'; // { v:1, items:[Bookmark] }
const MAX = 10000;
/** @typedef {{ id:number, url:string, title:string, folder:string, space:string, at:number }} Bookmark  (id: positive int, as the preload sends it) */

/** Only http(s), hash stripped, de-duplicated by folder+space+url on import. Pure. */
function normalize(url) {
  try {
    const raw = String(url);
    if (raw.length > 9 * 2048) return null;
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    if (u.href.length <= 2048) return raw.length <= 2048 ? u.href : null;
    // UTF-8 percent encoding can expand a short path beyond the bar's length
    // limit. Keep the compact spelling only if it opens the very same address.
    const short = decodeURI(u.href);
    return short.length <= 2048 && new URL(short).href === u.href ? short : null;
  } catch { return null; }
}
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const hostOf = u => { try { return new URL(u).host; } catch { return u; } };
const isSpace = s => typeof s === 'string' && s.length > 0 && s.length <= 64;
/** One profile's bookmarks (17.2): <c.userData>/bookmarks.json, or memory only without a folder. */
function create(c = {}) {
  const P = c.profile || null;
  const file = c.userData ? path.join(c.userData, FILE) : null;
  let items = [];
  let seq = 0;

  const find = (url, space) => items.find(b => b.url === url && b.space === space);

  /** Load <dir>/bookmarks.json, dropping malformed or duplicate items, at most MAX. */
  function load() {
    items = []; seq = 0;
    const raw = require('./data-format').readList(file,'items',MAX,16*1024*1024);
    if (!require('./data-format').readable(file,raw)) return;
    const seen = new Set(), ids = new Set();
    for (const b of raw && Array.isArray(raw.items) ? raw.items : []) {
      if (items.length >= MAX) break;
      const url = b && normalize(b.url);
      if (!url || !Number.isSafeInteger(b.id) || b.id <= 0 || !isSpace(b.space) || seen.has(b.space + ' ' + clip(b.folder, 300) + ' ' + url)) continue;
      seen.add(b.space + ' ' + clip(b.folder, 300) + ' ' + url);
      // Row actions rely on a unique id even in an older, manually repaired store.
      const id = ids.has(b.id) || b.id > Number.MAX_SAFE_INTEGER - MAX * 2 ? 0 : b.id;
      ids.add(id);
      items.push({ id, url, title: clip(b.title, 300) || hostOf(url), folder: clip(b.folder, 300), space: b.space, at: Number(b.at) || 0 });
      seq = Math.max(seq, id);
    }
    for (const b of items) if (!b.id) b.id = ++seq;
  }
  /** Writes the list. A change that does not reach the disk is taken back (§457): nothing is said to be kept that is not. */
  function save(before) {
    try { if (file) savePrivate(file, JSON.stringify({ v: 1, items })); return true; }
    catch { items = before; return false; }
  }
  const copy = () => items.map(b => ({ ...b })), UNSAVED = { ok: false, error: 'write-failed', message: 'Bookmarks could not be saved' };
  /** bookmarks:update {space, count, url?, bookmarked?} to the bar; the bar re-reads bookmarks:list. */
  function changed(space, extra = {}) {
    const data = { space, count: list(space).length, ...extra };
    const notify = profile => ctxRef?.bookmarksChanged ? ctxRef.bookmarksChanged(profile, data) : pctx(profile)?.send('bookmarks:update', data);
    notify(P);
    const Pi = require('./incognito').childOf(P); // pass D1: its incognito window shows the same bookmarks
    if (Pi) notify(Pi);
  }

  /** Bookmarks for a space (or all). */
  function list(space) { return items.filter(b => !space || b.space === space); }

  function put({ url, title, folder, space }, updateFolder = false) {
    const u = normalize(url);
    if (!u || !isSpace(space)) return { error: 'bad-input', message: 'only http(s) pages can be bookmarked' };
    const have = updateFolder ? find(u, space) : items.find(b => b.url === u && b.space === space && b.folder === clip(folder, 300));
    if (have) {
      const updated = updateFolder && typeof folder === 'string' && have.folder !== clip(folder, 300);
      if (updated) have.folder = clip(folder, 300);
      return { bookmark: have, existed: true, updated };
    }
    if (items.length >= MAX) return { error: 'bad-input', message: `bookmarks are full (${MAX})` };
    const b = { id: ++seq, url: u, title: clip(title, 300) || hostOf(u), folder: clip(folder, 300), space, at: Date.now() };
    items.push(b);
    return { bookmark: b };
  }
  /** Add one bookmark (an existing space+url is returned as is). */
  function add(b = {}) {
    const before = copy(), r = put(b, true);
    if (r.error) return { ok: false, error: r.error, message: r.message };
    if (!r.existed || r.updated) { if (!save(before)) return UNSAVED; changed(b.space, { url: r.bookmark.url, bookmarked: true }); }
    return { ok: true, bookmark: r.bookmark, ...(r.existed ? { existed: true } : {}) };
  }
  /** Import: many at once, one write; throws when that fails. @returns {{added:number, skipped:number}} */
  function addMany(list_, space) {
    const before = copy();
    let added = 0, skipped = 0;
    for (const b of list_) { const r = put({ ...b, space }); if (r.error || r.existed) skipped++; else added++; }
    if (added) { if (!save(before)) throw Object.assign(Error(UNSAVED.message), { code: UNSAVED.error }); changed(space); }
    return { added, skipped };
  }
  /** By numeric id, or by url within a space. @returns {{ok:true, removed:boolean}} */
  function remove(idOrUrl, space) {
    const u = typeof idOrUrl === 'string' ? normalize(idOrUrl) : null;
    const i = items.findIndex(b => (typeof idOrUrl === 'number' ? b.id === idOrUrl : b.url === u) && (!space || b.space === space));
    if (i < 0) return { ok: true, removed: false };
    const before = copy(), [b] = items.splice(i, 1);
    if (!save(before)) return UNSAVED;
    changed(b.space, { url: b.url, bookmarked: !!find(b.url, b.space) });
    return { ok: true, removed: true };
  }

  /** Omnibox feed: bookmarks whose url, title or folder contains the text, for the current space. */
  function suggest(text, { space, limit = 3 } = {}) {
    const q = String(text).trim().toLowerCase();
    if (!q || q.startsWith('/') || q.length > 200) return [];
    return list(space).filter(b => b.url.toLowerCase().includes(q) || b.title.toLowerCase().includes(q) || b.folder.toLowerCase().includes(q))
      .slice(0, limit).map(b => ({ kind: 'bookmark', title: b.title, url: b.url }));
  }

  /** ⌘D: bookmark (or un-bookmark) the active tab. Main's menu calls this with the active tab id. */
  function bookmarkActive(tabId) {
    const own = require('./tabs').managerOf?.(tabId), m = own && profiles.base(own.profile) === P ? own : tabsOf(P); // pass D1: an incognito window's tab
    if (own?.profile?.incognito || m?.profile?.incognito) return { ok: false, error: 'incognito' };
    const t = m && m.list().tabs.find(x => x.id === tabId);
    const url = t && !t.isHome && !t.internal && !t.error ? normalize(t.url) : null;
    if (!url) return { ok: false, error: 'bad-input', message: 'only web pages can be bookmarked' };
    const have = find(url, t.space);
    if (have) {
      // A toggle is ambiguous when the owner saved the page in more than one folder.
      if (items.some(b => b !== have && b.url === url && b.space === t.space)) return { ok: true, bookmarked: true, choose: have.id };
      const r = remove(have.id); return r.ok ? { ok: true, bookmarked: false, url } : r;
    }
    const r = add({ url, title: t.title, space: t.space });
    return r.ok ? { ok: true, bookmarked: true, bookmark: r.bookmark } : r;
  }

  load();
  return { profile: P, list, add, addMany, remove, suggest, bookmarkActive, changed, dispose() {} };
}

const of = profiles.scoped(create, { incognito: 'base' }); // incognito: the parent's bookmarks (as Chrome)
let ctxRef = null;
const pctx = P => (ctxRef && P && typeof ctxRef.forProfile === 'function' ? ctxRef.forProfile(P) : ctxRef);
/** The tab manager of P's window (the shim: the module itself); null when P has no window. */
const tabsOf = P => { const t = require('./tabs'); return P && typeof t.of === 'function' ? t.of(P) : t; };

// ---- deprecated (pass 4.5): the fallback profile's bookmarks; plain-Node callers without a profile get one loose
// instance (memory only, or the folder init(dir) named). No new call site uses these.
let loose = null;
const legacy = () => { const P = profiles.fallback(); return P ? of(P) : (loose || (loose = create({}))); };
function init(d) { if (profiles.fallback()) return void legacy(); loose = create({ userData: d || null }); } // deprecated (pass 4.5)
const list = s => legacy().list(s);                // deprecated (pass 4.5)
const add = b => legacy().add(b);                  // deprecated (pass 4.5)
const addMany = (l, s) => legacy().addMany(l, s);  // deprecated (pass 4.5)
const remove = (x, s) => legacy().remove(x, s);    // deprecated (pass 4.5)
const suggest = (t, o) => legacy().suggest(t, o);  // deprecated (pass 4.5)
const bookmarkActive = id => legacy().bookmarkActive(id); // deprecated (pass 4.5); main: of(P).bookmarkActive on the focused window

/** bookmarks:list {} -> {items, bar}, :add {url,title}, :remove {id}|{url}, :toggle {} (active tab): the shell, its profile's current space. */
function register(ctx) {
  ctxRef = ctx;
  const BAD = { ok: false, error: 'bad-input' };
  const space = P => { const m = tabsOf(P); return m ? m.currentSpace() : null; };
  const settings = require('./settings-store');
  const bar = P => { try { return !!(settings.of(P).get('bookmarks') || {}).bar; } catch { return false; } }; // the optional bar (a setting)
  settings.onAnyChange((P, key) => { if (key === 'bookmarks' && space(P) != null) of(P).changed(space(P)); }); // the bar re-reads bookmarks:list
  ctx.handle('bookmarks:list', (_p, { profile, W } = {}) => {
    const at = W ? W.tabs.currentSpace() : space(profile);
    return { ok: true, items: at == null ? [] : of(profile).list(at), bar: bar(profile) };
  });
  ctx.handle('bookmarks:add', ({ url, title, folder }, { profile } = {}) => {
    if (profile?.incognito) return { ok: false, error: 'incognito' };
    if (typeof url !== 'string' || (title != null && typeof title !== 'string') || (folder != null && typeof folder !== 'string')) return BAD;
    return space(profile) == null ? { ok: false, error: 'no-window' } : of(profile).add({ url: url.trim(), title, folder, space: space(profile) });
  });
  ctx.handle('bookmarks:remove', ({ id, url }, { profile } = {}) => {
    if (profile?.incognito) return { ok: false, error: 'incognito' };
    const s = space(profile);
    if (s == null) return { ok: false, error: 'no-window' };
    if (Number.isInteger(id) && id > 0) return of(profile).remove(id, s);
    return typeof url === 'string' && normalize(url.trim()) ? of(profile).remove(url.trim(), s) : BAD;
  });
  ctx.handle('bookmarks:toggle', (_p, { profile } = {}) => {
    if (profile?.incognito) return { ok: false, error: 'incognito' };
    const m = tabsOf(profile), id = m && m.activeId();
    return id == null ? { ok: false, error: 'no-tab' } : of(profile).bookmarkActive(id);
  });
}

module.exports = { of, create, FILE, MAX, normalize, register,
  init, list, add, addMany, remove, suggest, bookmarkActive }; // the last seven: deprecated (pass 4.5)

// node bookmarks.js : storage round-trip in a temp dir, de-dup, removal, the suggestion filter.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const fs = require('node:fs'), os = require('node:os');
  assert.equal(normalize('https://a.com/x#frag'), 'https://a.com/x');
  assert.equal(normalize('javascript:alert(1)'), null);
  assert.equal(normalize('https://a.com/' + 'x'.repeat(2048)), null);
  const unicode = 'https://a.com/' + '秋'.repeat(240) + '?q=%2F',
    encoded = new URL(unicode).href;
  assert.ok(encoded.length > 2048 && normalize(unicode)===unicode && normalize(encoded)===unicode);
  assert.equal(new URL(normalize(encoded)).href,encoded,'a previously saved long escape sequence opens the original URL');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-bm-'));
  const PA = { id: 'a', dir }, PB = { id: 'b', dir: path.join(dir, 'B') };
  fs.mkdirSync(PB.dir);
  let M = null; // profile A's instance; init re-reads its file
  const init = () => { M = create({ profile: PA, userData: dir }); };
  const add = b => M.add(b), addMany = (l, s) => M.addMany(l, s), list = s => M.list(s), remove = (x, s) => M.remove(x, s),
    suggest = (t, o) => M.suggest(t, o), bookmarkActive = id => M.bookmarkActive(id);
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
    const tabsMod = require('./tabs');
    tabsMod.of = () => tabsMod;
    tabsMod.list = () => ({ tabs: [{ id: 5, url: 'https://cmd-d.test/a#x', title: 'Cmd D', space: 'work' },
      { id: 6, url: 'epoch://settings', title: 'settings', space: 'work', internal: 'settings' }, { id: 7, url: 'epoch://home', isHome: true, space: 'work' }] });
    assert.equal(bookmarkActive(5).bookmarked, true);
    assert.equal(list('work').some(b => b.url === 'https://cmd-d.test/a' && b.title === 'Cmd D'), true);
    assert.deepEqual(bookmarkActive(5), { ok: true, bookmarked: false, url: 'https://cmd-d.test/a' });
    const copyUrl = 'https://cmd-d.test/a';
    const copies = ['Red', 'Seaview'].map(folder => ({ url: copyUrl, title: 'Home', folder }));
    assert.equal(addMany(copies, 'work').added, 2);
    const [first, second] = list('work').filter(b => b.url === copyUrl);
    assert.deepEqual(bookmarkActive(5), { ok: true, bookmarked: true, choose: first.id });
    assert.equal(suggest('seaVIEW', { space: 'work' })[0].url, copyUrl);
    assert.equal(remove(second.id, 'home').removed, false);
    assert.equal(remove(second.id, 'work').removed, true);
    assert.equal(sent.at(-1)[1].bookmarked, true);
    init(dir);
    assert.deepEqual(list('work').filter(b => b.url === copyUrl), [first]);
    assert.equal(bookmarkActive(5).bookmarked, false);
    assert.equal(bookmarkActive(6).error, 'bad-input'); assert.equal(bookmarkActive(7).error, 'bad-input'); assert.equal(bookmarkActive(99).error, 'bad-input');
    fs.writeFileSync(path.join(dir, FILE), JSON.stringify({ v: 1, items: copies.map(b => ({ ...b, space: 'home', id: 7 })) }));
    init(dir);
    assert.deepEqual(list('home').map(b => b.id), [7, 8]);
    fs.writeFileSync(path.join(dir, FILE), JSON.stringify({ v: 1, items: [{ id: 1, url: 'javascript:x', space: 'home' }, { id: 'x', url: 'https://a.test/', space: 'home' }, { id: 3, url: 'https://ok.test/', space: 'home', title: '' }] }));
    init(dir);
    assert.deepEqual(list().map(b => [b.id, b.title]), [[3, 'ok.test']]); // malformed dropped, empty title -> host
    // §457: a change that does not reach the disk is told and taken back, whatever it was
    const heard = sent.length, was = JSON.stringify(list());
    fs.mkdirSync(path.join(dir, FILE + '.tmp', 'x'), { recursive: true });
    assert.deepEqual([add({ url: 'https://new.test/', space: 'home' }).error, add({ url: 'https://ok.test/', folder: 'Moved', space: 'home' }).error, remove(3).error, bookmarkActive(5).error], Array(4).fill('write-failed'));
    assert.throws(() => addMany([{ url: 'https://many.test/' }], 'home'), /could not be saved/);
    assert.deepEqual([JSON.stringify(list()), sent.length], [was, heard]);
    fs.rmSync(path.join(dir, FILE + '.tmp'), { recursive: true }); assert.equal(add({ url: 'https://new.test/', space: 'home' }).ok, true);

    // two profiles: B's bookmarks live in B's folder; A's never show in B (list, suggest, ⌘D, IPC), and back
    const h = {};
    sent.length = 0;
    register({ handle: (ch, fn) => { h[ch] = fn; }, forProfile: P => ({ send: (ch, d) => sent.push([P.id, ch, d]) }) });
    tabsMod.currentSpace = () => 'home'; tabsMod.activeId = () => 5;
    assert.ok(of(PA).add({ url: 'https://a-only.test/', space: 'home' }).ok);
    assert.equal(h['bookmarks:list']({}, { profile: PB }).items.length, 0);
    assert.equal(of(PB).suggest('a-only', { space: 'home' }).length, 0);
    const bb = h['bookmarks:add']({ url: 'https://b-only.test/', title: 'B' }, { profile: PB });
    assert.ok(bb.ok && bb.bookmark.id === 1, 'ids are per profile');
    assert.deepEqual(sent.at(-1).slice(0, 2), ['b', 'bookmarks:update'], 'B\'s bar hears it, not A\'s');
    assert.ok(!of(PA).list().some(b => b.url === 'https://b-only.test/'));
    assert.ok(fs.readFileSync(path.join(PB.dir, FILE), 'utf8').includes('b-only') && !fs.readFileSync(path.join(dir, FILE), 'utf8').includes('b-only'));
    assert.deepEqual(h['bookmarks:remove']({ url: 'https://a-only.test/' }, { profile: PB }), { ok: true, removed: false }, 'B cannot remove A\'s');
    assert.equal(h['bookmarks:toggle']({}, { profile: PB }).bookmarked, true); // tab 5 into B only
    assert.ok(of(PB).list('work').some(b => b.url === 'https://cmd-d.test/a') && !of(PA).list('work').some(b => b.url === 'https://cmd-d.test/a'));
    of.drop(PB.id);
    assert.equal(of(PB).list().length, 2, 'B reloads from its own file');
    assert.deepEqual(h['bookmarks:remove']({ url: 'ftp://x' }, { profile: PB }), { ok: false, error: 'bad-input' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); ctxRef = null; of.drop(PA.id); of.drop(PB.id); }
  console.log('bookmarks self-check ok');
}
