// Bookmarks: storage, the bookmarks panel/bar, /bookmarks, ⌘D, and omnibox suggestions. Per space. Not secret, so plain
// JSON (store.js). Main process; no Electron at the top level. OWNER: IMPORT builder (pass 4). Contract: ARCHITECTURE.md 16.
// Self-check: node bookmarks.js
'use strict';

const FILE = 'bookmarks.json'; // { v:1, items:[Bookmark] }
const MAX = 10000;
/** @typedef {{ id:string, url:string, title:string, folder:string, space:string, at:number }} Bookmark */

let dir = null;
let items = [];

/** Only http(s), hash stripped, de-duplicated by space+url. Pure. */
function normalize(url) {
  try { const u = new URL(String(url)); if (u.protocol !== 'http:' && u.protocol !== 'https:') return null; u.hash = ''; return u.href; }
  catch { return null; }
}

/** TODO(IMPORT): load <userData>/bookmarks.json (store.readJson), drop malformed items, cap at MAX. */
function init(d) { dir = d; items = []; }
/** Bookmarks for a space (or all). */
function list(space) { return items.filter(b => !space || b.space === space); }
/** TODO(IMPORT): add/toggle/remove, persist (writePrivate), emit 'bookmarks:update'. */
function add(/* { url, title, folder, space } */) {}
function remove(/* idOrUrl, space */) {}

/** Omnibox feed: bookmarks whose url/title contains the text, for the current space. The NAV omnibox folds these in. */
function suggest(text, { space, limit = 3 } = {}) {
  const q = String(text).trim().toLowerCase();
  if (!q) return [];
  return list(space).filter(b => b.url.toLowerCase().includes(q) || b.title.toLowerCase().includes(q))
    .slice(0, limit).map(b => ({ kind: 'bookmark', title: b.title, url: b.url }));
}

/** ⌘D: bookmark (or un-bookmark) the active tab. Main's menu calls this with the active tab id. */
function bookmarkActive(/* tabId */) { return { ok: false, error: 'internal', message: 'bookmarks not built yet' }; }

/**
 * TODO(IMPORT): register (shell) bookmarks:list {}, bookmarks:add {url,title}, bookmarks:remove {id|url},
 *   bookmarks:toggle {} (active tab), bookmarks:bar {} (show/hide the bookmarks bar, a setting). /bookmarks lists them.
 */
function register(ctx) {
  init(ctx.userData);
  ctx.handle('bookmarks:list', () => ({ ok: true, items: list(require('./tabs').currentSpace()) }));
  ctx.handle('bookmarks:add', () => ({ ok: false, error: 'internal', message: 'bookmarks not built yet' }));
  ctx.handle('bookmarks:remove', () => ({ ok: true }));
  ctx.handle('bookmarks:toggle', () => ({ ok: false, error: 'internal', message: 'bookmarks not built yet' }));
}

module.exports = { FILE, MAX, normalize, init, list, add, remove, suggest, bookmarkActive, register };

// node bookmarks.js : the pure url-normaliser and the suggestion filter.
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.equal(normalize('https://a.com/x#frag'), 'https://a.com/x');
  assert.equal(normalize('javascript:alert(1)'), null);
  items = [{ id: '1', url: 'https://news.example.com/', title: 'Example News', folder: '', space: 'home', at: 1 }];
  assert.equal(suggest('exa', { space: 'home' }).length, 1);
  assert.equal(suggest('exa', { space: 'work' }).length, 0);
  assert.equal(suggest('', { space: 'home' }).length, 0);
  items = [];
  console.log('bookmarks stub self-check ok');
}
