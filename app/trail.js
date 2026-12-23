// §182, §456: the trail map. Per tab and in memory only, the pages a tab went through as a tree: going back and then somewhere
// new starts a branch instead of losing the old way forward. Holding Back shows it; a page on it can be reopened.
'use strict';
const MAX_NODES = 300, MAX_TREES = 500, MAX_COL = 6;
const trees = new Map(); // `${profile id}:${tab id}` -> { nodes: Map, line: node ids Back and Forward reach, index, seq }
const keyOf = (P, tabId) => P?.id + ':' + tabId;
const web = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? { host: u.host, path: (u.pathname + u.search + u.hash).slice(0, 300) } : null; } catch { return null; } };

/**
 * Fold what Back and Forward reach now (tabs.stepsOf: every page of the tab, so also one from the last session) into the
 * tab's tree. Pages history no longer has stay where they were, as ways left. MAX_NODES bounds those: a tab whose own line
 * is longer keeps all of it, since Back reaches it (tabs.js holds at most 20 surfaces each way, Chromium 50 pages in one).
 */
function sync(P, tabId, steps) {
  const { entries, index } = steps || {}, k = keyOf(P, tabId);
  if (!P || !entries?.length || index < 0) return;
  let t = trees.get(k);
  if (!t) {
    if (trees.size >= MAX_TREES) trees.delete(trees.keys().next().value);
    trees.set(k, t = { nodes: new Map(), line: [], index: 0, seq: 0 });
  }
  const node = id => t.nodes.get(id), known = i => node(t.line[i])?.url;
  if (t.index === index && t.line.length === entries.length && entries.every((e, i) => i === index || e.url === known(i))) {
    node(t.line[index]).url = entries[index].url; // the page took another address in place (a redirect, replaceState)
  } else {
    const run = from => { let n = 0; while (n < entries.length && from + n < t.line.length && known(from + n) === entries[n].url) n++; return n; };
    let from = 0;
    if (!run(0)) for (let i = 1; i < t.line.length; i++) if (run(i) > run(from)) from = i; // history drops its oldest pages
    const line = t.line.slice(from, from + run(from));
    let at = node(line.at(-1) ?? t.line[t.index]); // nothing in common: the tab went on from where it was
    for (const { url } of entries.slice(line.length)) {
      let next = at?.children.map(node).findLast(c => c.url === url);
      if (!next) { next = { id: ++t.seq, url, title: '', parent: at?.id ?? null, children: [] }; t.nodes.set(next.id, next); at?.children.push(next.id); }
      line.push(next.id); at = next;
    }
    t.line = line; t.index = index;
  }
  entries.forEach((e, i) => { node(t.line[i]).title = String(e.title || '').slice(0, 200); });
  for (const n of t.nodes.size > MAX_NODES ? [...t.nodes.values()] : []) { // the oldest pages go first; the tab's own line stays
    if (t.nodes.size <= MAX_NODES) break;
    if (t.line.includes(n.id) || n.children.length > (n.parent == null ? 1 : 0)) continue;
    if (n.children.length) node(n.children[0]).parent = null; else { const up = node(n.parent); if (up) up.children.splice(up.children.indexOf(n.id), 1); }
    t.nodes.delete(n.id);
  }
}
/**
 * The tree as rows, oldest first: { id, title, hint, address, col, parent, current, onLine }. The tab's own line keeps the
 * first column; a way left sits one column in, under the page it started from. onLine: the way to the current page.
 * hint: the address, for a page whose title another page has too. One address several times in a row is one row.
 */
function view(P, tabId) {
  const t = trees.get(keyOf(P, tabId)), rows = [], twins = new Map();
  if (!t?.line.length) return { ok: true, rows };
  const node = id => t.nodes.get(id), up = id => { const ids = new Set(); for (let n = node(id); n; n = node(n.parent)) ids.add(n.id); return ids; };
  const here = t.line[t.index], behind = up(here), own = up(t.line.at(-1));
  for (const n of t.nodes.values()) { const w = web(n.url); if (w) { if (!twins.has(n.title)) twins.set(n.title, new Map()); twins.get(n.title).set(n.url, w.host); } }
  const walk = (first, col, parent) => {
    const group = [first], ways = []; // the visits of one address in a row, and where they lead
    for (const n of group) for (const c of n.children.map(node)) (c.url === n.url ? group : ways).push(c);
    const n = group.find(n => n.id === here) || group.findLast(n => own.has(n.id)) || group.at(-1), w = web(n.url), same = twins.get(n.title);
    rows.push({ id: n.id, title: n.title || n.url, hint: w && same.size > 1 ? (new Set(same.values()).size > 1 ? w.host : '') + w.path : '', address: w ? w.host + w.path : '',
      col: Math.min(col, MAX_COL), parent, current: n.id === here, onLine: behind.has(first.id) });
    const on = own.has(first.id) ? ways.find(c => own.has(c.id)) : ways.at(-1);
    for (const c of ways) if (c !== on) walk(c, col + 1, n.id);
    if (on) walk(on, col, n.id);
  };
  walk([...t.nodes.values()].find(n => n.parent == null), 0, null);
  return { ok: true, rows };
}
/** Reopen a page of the trail in its tab: through the tab's history while Back or Forward still reaches it, otherwise as a new visit. */
function go(P, m, tabId, id) {
  const steps = m.stepsOf(tabId);
  sync(P, tabId, steps);
  const t = trees.get(keyOf(P, tabId)), n = steps.entries.length ? t?.nodes.get(id) : null, i = n ? t.line.indexOf(id) : -1;
  if (!n) return { ok: false, error: 'not-found' }; // or the tab has gone
  if (i !== t.index) { if (i < 0) m.navigate(tabId, n.url); else m.goStep(tabId, steps.entries[i]); }
  return { ok: true };
}
function forget(P, tabId) { trees.delete(keyOf(P, tabId)); }
function forgetProfile(P) {
  if (!P?.id) return;
  const prefix = P.id + ':';
  for (const k of trees.keys()) if (k.startsWith(prefix)) trees.delete(k);
}
function register(c) {
  c.handle('trail:get', (_p, { profile, W }) => { const tab = W.tabs.activeId(); sync(profile, tab, W.tabs.stepsOf(tab)); return { ...view(profile, tab), tab }; }, ['shell']);
  c.handle('trail:go', ({ tab, id }, { profile, W }) => (!Number.isSafeInteger(id) ? { ok: false, error: 'bad-input' }
    : tab !== W.tabs.activeId() ? { ok: false, error: 'not-found' } : go(profile, W.tabs, tab, id)), ['shell']); // the map of the tab on screen, no other
}
module.exports = { sync, view, go, forget, forgetProfile, register, _trees: trees };

if (require.main === module) {
  const assert = require('node:assert/strict'), P = { id: 'p' }, u = p => 'https://t.test/' + p;
  // a tab's history, as Chromium keeps it
  let list = [], idx = -1, cap = 50;
  const steps = () => ({ entries: list.map((p, at) => ({ url: u(p), title: 'Page ' + p, over: 0, at })), index: idx });
  const put = () => sync(P, 1, steps());
  const nav = p => { list = [...list.slice(0, idx + 1), p].slice(-cap); idx = list.length - 1; put(); };
  const back = (n = 1) => { idx -= n; put(); }, swap = p => { list[idx] = p; put(); };
  const map = () => view(P, 1).rows.map(r => '.'.repeat(r.col) + r.title.slice(5) + (r.current ? '*' : r.onLine ? '' : '?')).join(' ');
  const fresh = (...pages) => { forget(P, 1); list = []; idx = -1; for (const p of pages) nav(p); };

  fresh('a', 'b', 'c'); back(); nav('x');
  assert.equal(map(), 'a b .c? x*', 'the way left stays beside the page it started from; the tab keeps the first column');
  back(2); assert.equal(map(), 'a* b? .c? x?', 'pages ahead stay on the line');
  nav('y'); nav('z'); assert.equal(map(), 'a .b? ..c? .x? y z*', 'a way left keeps its own forks');

  fresh('a', 'b', 'c'); back(); nav('c'); assert.equal(map(), 'a b c*', 'the same way again is not a new one');
  back(2); nav('b'); assert.equal(map(), 'a b* .c?', 'what history dropped is a way left, though its page is on the line');
  fresh('a', 'b'); swap('b2'); swap('b3'); assert.equal(map(), 'a b3*', 'an address replaced in place is the same page');
  fresh('a', 'b', 'c'); back(); swap('a'); assert.equal(map(), 'a* c?', 'one replaced by the address before it is that page');
  back(); assert.equal(map(), 'a* c?'); nav('d'); assert.equal(map(), 'a .c? d*', 'and its way on stays');
  fresh('a', 'a', 'b', 'b', 'c'); assert.equal(map(), 'a b c*', 'one address several times in a row is one page');
  back(4); nav('x'); assert.equal(map(), 'a .b? .c? x*'); fresh('a', 'a'); assert.equal(map(), 'a*', 'nothing to choose from');
  fresh('a#', 'a#in', 'a#sent'); assert.equal(map(), 'a# a#in a#sent*', 'an app that only changes its # has its pages');

  list = ['h', 's', 't']; idx = 1; forget(P, 1); put(); assert.equal(map(), 'h s* t?', 'a tab from the last session has its whole list at once');
  list = ['q']; idx = 0; put(); assert.equal(map(), 'h s .t? q*', 'a history that starts over goes on from the page the tab was on');

  cap = 5; fresh('1', '2', '3', '4', '5'); back(); nav('6'); nav('7'); nav('8');
  assert.deepEqual([list.join(), map()], ['3,4,6,7,8', '1 2 3 4 .5? 6 7 8*'], 'pages history dropped stay at the top');
  cap = 50;
  fresh('a', 'b', 'a', 'c'); back(3); nav('c'); assert.equal(map(), 'a .b? .a? .c? c*', 'back at the first of two visits');

  fresh('r'); for (let i = 0; i < 400; i++) { nav('w' + i); back(); }
  assert.ok(view(P, 1).rows.length <= MAX_NODES + 1 && map().startsWith('r* ') && map().includes('w398') && !map().includes('w0?'), 'the oldest ways go first');
  fresh(); for (let i = 0; i < 700; i++) nav('p' + i);
  assert.ok(trees.get('p:1').nodes.size === MAX_NODES && map().endsWith('p699*') && view(P, 1).rows.every(r => r.col === 0), 'a long way loses its start');

  forget(P, 1);
  sync(P, 1, { entries: [{ url: u(''), title: 'Shop' }, { url: u('item?id=1#top'), title: 'Shop' }, { url: 'file:///x/start.html', title: 'Shop' }, { url: 'https://other.test/', title: 'Other' }], index: 3 });
  assert.deepEqual(view(P, 1).rows.map(r => r.hint), ['/', '/item?id=1#top', '', ''], 'pages with one title show their address');
  sync(P, 1, { entries: [{ url: u('in'), title: 'Sign in' }, { url: 'https://other.test/in', title: 'Sign in' }], index: 1 });
  assert.deepEqual(view(P, 1).rows.slice(-2).map(r => r.hint), ['t.test/in', 'other.test/in']);

  fresh('a', 'b', 'c'); back(); nav('x'); const id = p => view(P, 1).rows.find(r => r.title === 'Page ' + p).id, went = [];
  const m = { stepsOf: steps, navigate: (_t, url) => went.push(url), goStep: (_t, s) => went.push(s.at) };
  for (const p of ['a', 'c', 'x']) assert.deepEqual(go(P, m, 1, id(p)), { ok: true });
  assert.deepEqual(went, [0, u('c')], 'history while it reaches the page, else a new visit; nothing for the page it is on');
  assert.equal(go(P, m, 1, 999).ok, false);
  assert.equal(go(P, { ...m, stepsOf: () => ({ entries: [], index: -1 }) }, 1, id('a')).ok, false, 'a tab that has gone');
  fresh('a', 'b', 'b', 'c'); went.length = 0; go(P, m, 1, id('b')); assert.deepEqual(went, [2], 'the last of several visits');
  const calls = {}; register({ handle: (name, fn) => { calls[name] = fn; } }); let tab = 1; const W = { tabs: { ...m, activeId: () => tab } }, shown = calls['trail:get']({}, { profile: P, W });
  assert.equal(shown.tab, 1); tab = 2; went.length = 0;
  assert.equal(calls['trail:go']({ tab: 1, id: shown.rows[0].id }, { profile: P, W }).ok, false, 'a map never moves another tab'); assert.deepEqual(went, []);

  forget(P, 1); assert.deepEqual(view(P, 1).rows, []);
  sync(P, 1, { entries: [], index: -1 }); assert.deepEqual(view(P, 1).rows, []);
  const one = { entries: [{ url: u('p'), title: '' }], index: 0 };
  sync(P, 2, one); sync({ id: 'q' }, 2, one); forgetProfile(P);
  assert.deepEqual([view(P, 2).rows.length, view({ id: 'q' }, 2).rows.length], [0, 1]);
  forgetProfile({ id: 'q' });
  console.log('trail self-check ok');
}
