// §182: the trail map. Per tab and in memory only, the pages a tab went through as a tree: going back and then somewhere
// new starts a branch instead of losing the old way forward. Holding Back shows it; a page on it can be reopened.
'use strict';
const MAX_NODES = 300, MAX_TREES = 500;
const trees = new Map(); // `${profile id}:${tab id}` -> { nodes: Map, root, cursor, idx, len, seq }
const keyOf = (P, tabId) => P?.id + ':' + tabId;
const page = url => { try { const u = new URL(url); u.hash = ''; return u.href; } catch { return url; } };
const host = url => { try { return new URL(url).host; } catch { return ''; } };

/** tabs' visit hook. h: the tab's navigationHistory ({ getActiveIndex(), length() }), read to tell Back and Forward apart. */
function visit(P, v, h) {
  if (!P || !v || !/^https?:\/\//i.test(v.url || '')) return;
  const k = keyOf(P, v.tabId), url = page(v.url);
  let t = trees.get(k);
  const idx = h ? h.getActiveIndex() : -1, len = h ? h.length() : -1;
  if (!t) {
    if (trees.size >= MAX_TREES) trees.delete(trees.keys().next().value);
    t = { nodes: new Map(), root: null, cursor: null, idx, len, seq: 0 }; trees.set(k, t);
  }
  const add = parent => { if (t.nodes.size >= MAX_NODES) return parent; const n = { id: ++t.seq, url, title: String(v.title || '').slice(0, 200), parent: parent?.id ?? null, children: [], at: Date.now() }; t.nodes.set(n.id, n); if (parent) parent.children.push(n.id); else t.root = n.id; return n; };
  const cursor = t.cursor && t.nodes.get(t.cursor);
  let next;
  if (!cursor) next = add(null);
  else if (cursor.url === url) next = cursor; // a reload, or a page that only changed its #fragment
  else if (idx >= 0 && idx < t.idx) { // Back (one or more steps): up the tree to that page
    next = cursor; for (let i = 0; i < t.idx - idx && next.parent != null; i++) next = t.nodes.get(next.parent);
    if (next.url !== url) next = add(cursor); // history and the tree disagree: keep the page, as a new step
  } else if (idx > t.idx && len === t.len) { // Forward: down the latest branch
    next = cursor; for (let i = 0; i < idx - t.idx; i++) { const kid = next.children.map(id => t.nodes.get(id)).filter(Boolean).at(-1); if (!kid) break; next = kid; }
    if (next.url !== url) next = add(cursor);
  } else next = add(cursor);
  t.cursor = next.id; t.idx = idx; t.len = len;
  if (v.title) next.title = String(v.title).slice(0, 200);
}
/** tabs' title hook: the current page's title, once it is known. */
function title(P, v) {
  const t = trees.get(keyOf(P, v?.tabId)), n = t && t.nodes.get(t.cursor);
  if (n && n.url === page(v.url) && v.title) n.title = String(v.title).slice(0, 200);
}
/** The tree as rows, oldest first, depth first: { id, title, host, col, parent, current, onLine }. col: the branch's column. */
function view(P, tabId) {
  const t = trees.get(keyOf(P, tabId));
  if (!t || t.root == null) return { ok: true, rows: [] };
  const line = new Set(); for (let n = t.nodes.get(t.cursor); n; n = n.parent != null ? t.nodes.get(n.parent) : null) line.add(n.id);
  const rows = []; let cols = 0;
  const walk = (id, col) => {
    const n = t.nodes.get(id); if (!n) return;
    rows.push({ id: n.id, title: n.title || host(n.url) || n.url, host: host(n.url), col, parent: n.parent, current: n.id === t.cursor, onLine: line.has(n.id) });
    n.children.forEach((c, i) => walk(c, i === 0 ? col : ++cols)); // the first way on keeps the column; later branches get their own
  };
  walk(t.root, 0);
  return { ok: true, rows };
}
/** Reopen a page of the trail in its tab: by Back or Forward when it is on the tab's history line, otherwise by loading it. */
function go(P, tabId, wc, id) {
  const t = trees.get(keyOf(P, tabId)), n = t && t.nodes.get(id), cursor = t && t.nodes.get(t.cursor);
  if (!n || !cursor || !wc || wc.isDestroyed()) return { ok: false, error: 'not-found' };
  const h = wc.navigationHistory;
  let up = 0; for (let c = cursor; c; c = c.parent != null ? t.nodes.get(c.parent) : null, up++) if (c.id === n.id) { if (up && h.canGoToOffset(-up)) { h.goToOffset(-up); return { ok: true }; } if (!up) return { ok: true }; break; }
  let down = 0; for (let c = cursor; c && down < 50; down++) { if (c.id === n.id && down && h.canGoToOffset(down)) { h.goToOffset(down); return { ok: true }; } c = c.children.map(x => t.nodes.get(x)).filter(Boolean).at(-1); }
  wc.loadURL(n.url).catch(() => {});
  return { ok: true };
}
function forget(P, tabId) { trees.delete(keyOf(P, tabId)); }
function forgetProfile(P) {
  if (!P?.id) return;
  const prefix = P.id + ':';
  for (const k of trees.keys()) if (k.startsWith(prefix)) trees.delete(k);
}
function register(c) {
  c.handle('trail:get', (_p, { profile, W }) => view(profile, W.tabs.activeId()), ['shell']);
  c.handle('trail:go', ({ id }, { profile, W }) => { if (!Number.isSafeInteger(id)) return { ok: false, error: 'bad-input' }; const tab = W.tabs.activeId(); return go(profile, tab, W.tabs.wcOf(tab), id); }, ['shell']);
}
module.exports = { visit, title, view, go, forget, forgetProfile, register, _trees: trees };

if (require.main === module) {
  const assert = require('node:assert/strict'), P = { id: 'p' };
  let idx = -1, len = 0; const h = { getActiveIndex: () => idx, length: () => len };
  const nav = url => { idx++; len = idx + 1; visit(P, { tabId: 1, url }, h); };
  nav('https://t.test/a'); nav('https://t.test/b'); nav('https://t.test/c');
  idx = 1; visit(P, { tabId: 1, url: 'https://t.test/b' }, h); // Back to b
  nav('https://t.test/x'); // a new way from b: a branch, and c is kept
  const r = view(P, 1).rows;
  assert.deepEqual(r.map(x => x.col + ':' + x.current), ['0:false', '0:false', '0:false', '1:true'], 'a, b, c in column 0; x branches into column 1 and is current');
  assert.deepEqual(r.filter(x => x.onLine).length, 3, 'the line to the current page is a, b, x');
  title(P, { tabId: 1, url: 'https://t.test/x#top', title: 'Page X' }); assert.equal(view(P, 1).rows.at(-1).title, 'Page X');
  visit(P, { tabId: 1, url: 'https://t.test/x' }, h); assert.equal(view(P, 1).rows.length, 4, 'a reload adds nothing');
  let went = null; const wc = { isDestroyed: () => false, navigationHistory: { canGoToOffset: () => true, goToOffset: o => { went = o; } }, loadURL: async u => { went = u; } };
  go(P, 1, wc, r[0].id); assert.equal(went, -2, 'a page behind on the line goes Back');
  go(P, 1, wc, r[2].id); assert.equal(went, 'https://t.test/c', 'a page on another branch loads again');
  forget(P, 1); assert.deepEqual(view(P, 1).rows, []);
  visit(P, { tabId: 2, url: 'https://t.test/p' }, h);
  visit({ id: 'q' }, { tabId: 2, url: 'https://t.test/q' }, h);
  forgetProfile(P);
  assert.deepEqual(view(P, 2).rows, []);
  assert.equal(view({ id: 'q' }, 2).rows.length, 1);
  forgetProfile({ id: 'q' });
  console.log('trail self-check ok');
}
