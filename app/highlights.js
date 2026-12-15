// §179: highlights on web pages. The owner selects text, right-clicks, Highlight; it comes back on later visits. Painted with
// the CSS Custom Highlight API from isolated world 1022, so the page's DOM is never changed and page scripts never see it.
// Per profile: highlights.json (memory only in a private window). Clear history clears them; backups carry them.
'use strict';
const path = require('node:path'), crypto = require('node:crypto'), store = require('./store'), profiles = require('./profiles');
const WORLD = 1022, MAX = 5000, QUOTE = 1000, CONTEXT = 40, NAME = 'epoch-highlight';
const CSS = `::highlight(${NAME}) { background-color: rgba(255, 106, 43, .28); }`;
const web = url => { try { return /^https?:$/.test(new URL(url).protocol); } catch { return false; } };
/** The page a highlight belongs to: its address without the #fragment. */
function key(url) { const u = new URL(url); u.hash = ''; return u.href; }
const text = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

function create(P) {
  const file = !P.incognito && P.dir ? path.join(P.dir, 'highlights.json') : null;
  const raw = file ? store.readJson(file, 8 * 1024 * 1024) : null;
  let items = raw?.v === 1 && Array.isArray(raw.items) ? raw.items.filter(valid).slice(-MAX) : [];
  function commit(next) {
    if (file && store.writePrivate(file, JSON.stringify({ v: 1, items: next })) === false)
      throw Error('Could not save highlights');
    items = next;
  }
  return {
    list: () => items.slice(),
    forUrl: url => { if (!web(url)) return []; const k = key(url); return items.filter(h => h.url === k); },
    add(h) { if (!valid(h)) throw Error('Invalid highlight'); commit([...items.filter(x => x.id !== h.id), h].slice(-MAX)); return h; },
    remove(id) {
      const kept = items.filter(h => h.id !== id);
      if (items.length === kept.length) return false;
      commit(kept); return true;
    },
    removeUrl(url) {
      if (!web(url)) return 0;
      const k = key(url), kept = items.filter(h => h.url !== k), removed = items.length - kept.length;
      if (removed || (file && store.readJson.protected(file))) commit(kept);
      return removed;
    },
    clear: () => commit([]),
    dispose() {}
  };
}
function valid(h) {
  return !!h && /^[a-f0-9]{16}$/.test(h.id) && web(h.url) && h.url === key(h.url) && typeof h.quote === 'string' && h.quote.length > 0 && h.quote.length <= QUOTE &&
    [h.prefix, h.suffix].every(s => typeof s === 'string' && s.length <= CONTEXT) && typeof h.title === 'string' && h.title.length <= 300 && Number.isSafeInteger(h.at);
}
const of = profiles.scoped(create);

/** Runs in the page's isolated world. op: grab | paint | at | remove. Never edits the DOM. */
function page(op, a, NAME, CONTEXT, QUOTE) {
  const norm = s => String(s || '').replace(/\s+/g, ' ');
  const reg = window.__epochHighlights || (window.__epochHighlights = new Map());
  const show = () => { if (!window.CSS || !CSS.highlights || typeof Highlight !== 'function') return false; if (reg.size) CSS.highlights.set(NAME, new Highlight(...reg.values())); else CSS.highlights.delete(NAME); return true; };
  if (op === 'grab') {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0), host = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement;
    if (!host || host.closest('input,textarea,select,[contenteditable],[contenteditable=""]')) return null;
    const quote = norm(sel.toString()).trim();
    if (!quote || quote.length > QUOTE) return null;
    const around = (start) => { const x = document.createRange(); const root = document.body || document.documentElement; if (start) { x.setStart(root, 0); x.setEnd(r.startContainer, r.startOffset); } else { x.setStart(r.endContainer, r.endOffset); x.setEnd(root, root.childNodes.length); } return norm(x.toString()); };
    const before = around(true), after = around(false);
    return { quote, prefix: before.slice(-CONTEXT).replace(/^\s+/, ''), suffix: after.slice(0, CONTEXT).replace(/\s+$/, ''), title: document.title };
  }
  if (op === 'paint') { // items [{id, quote, prefix, suffix}] -> the ids found on this page
    const root = document.body || document.documentElement, nodes = [], raw = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement && !n.parentElement.closest('script,style,noscript,textarea,select') ? 1 : 3 });
    let length = 0;
    while (walk.nextNode() && length < 2e6) { nodes.push([walk.currentNode, length]); raw.push(walk.currentNode.data); length += walk.currentNode.data.length; }
    const all = raw.join(''), map = [], out = [];
    let flat = '', space = false;
    for (let i = 0; i < all.length; i++) { const c = all[i], ws = /\s/.test(c); if (ws && space) continue; flat += ws ? ' ' : c; map.push(i); space = ws; }
    const spot = pos => { let lo = 0, hi = nodes.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (nodes[m][1] <= pos) lo = m; else hi = m - 1; } const [n, s] = nodes[lo]; return [n, Math.max(0, Math.min(n.data.length, pos - s))]; };
    for (const h of a.items) {
      let best = -1, score = -1;
      for (let i = flat.indexOf(h.quote), n = 0; i >= 0 && n < 50; i = flat.indexOf(h.quote, i + 1), n++) {
        let s = 0; while (s < h.prefix.length && flat[i - 1 - s] === h.prefix[h.prefix.length - 1 - s]) s++;
        let t = 0; while (t < h.suffix.length && flat[i + h.quote.length + t] === h.suffix[t]) t++;
        if (s + t > score) { score = s + t; best = i; }
      }
      if (best < 0) continue;
      const range = document.createRange(), [sn, so] = spot(map[best]), [en, eo] = spot(map[best + h.quote.length - 1] + 1);
      range.setStart(sn, so); range.setEnd(en, eo); reg.set(h.id, range); out.push(h.id);
    }
    return show() ? out : [];
  }
  if (op === 'at') {
    const c = document.caretRangeFromPoint ? document.caretRangeFromPoint(a.x, a.y) : null;
    if (!c) return null;
    for (const [id, r] of reg) if (r.isPointInRange(c.startContainer, c.startOffset)) return id;
    return null;
  }
  if (op === 'remove') { reg.delete(a.id); show(); return true; }
  return null;
}
const exec = (wc, op, a = {}) => wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(${page})(${JSON.stringify(op)},${JSON.stringify(a)},${JSON.stringify(NAME)},${CONTEXT},${QUOTE})` }], true);
const styled = new WeakMap(); // webContents -> the URL its highlight colour was added for
async function paint(wc, items) {
  if (!items.length || wc.isDestroyed()) return [];
  if (styled.get(wc) !== wc.getURL()) { styled.set(wc, wc.getURL()); await wc.insertCSS(CSS).catch(() => {}); }
  return exec(wc, 'paint', { items: items.map(({ id, quote, prefix, suffix }) => ({ id, quote, prefix, suffix })) }).catch(() => []);
}
/** The owner's Highlight on the current selection. -> the stored highlight, or null when nothing usable is selected. */
async function highlight(P, wc) {
  const url = wc.getURL();
  if (!web(url)) return null;
  const g = await exec(wc, 'grab').catch(() => null);
  if (!g || wc.getURL() !== url) return null;
  const h = { id: crypto.randomBytes(8).toString('hex'), url: key(url), title: text(g.title, 300), quote: text(g.quote, QUOTE), prefix: String(g.prefix).slice(-CONTEXT), suffix: String(g.suffix).slice(0, CONTEXT), at: Date.now() };
  of(P).add(h);
  await paint(wc, [h]);
  return h;
}
/** The highlight under a point of the page, or null (a slow page counts as none). */
async function at(wc, x, y) {
  let timer;
  return Promise.race([exec(wc, 'at', { x, y }).catch(() => null), new Promise(r => { timer = setTimeout(r, 300, null); })]).finally(() => clearTimeout(timer));
}
async function remove(P, wc, id) { of(P).remove(id); await exec(wc, 'remove', { id }).catch(() => {}); }
/** A link that opens the page scrolled to this text (a text fragment, which Chromium follows). */
function linkTo(url, quote) {
  const enc = s => encodeURIComponent(s).replace(/-/g, '%2D').replace(/,/g, '%2C');
  const q = text(quote, QUOTE), words = q.split(' ');
  const fragment = q.length <= 80 || words.length < 12 ? enc(q) : enc(words.slice(0, 5).join(' ')) + ',' + enc(words.slice(-5).join(' '));
  return key(url) + '#:~:text=' + fragment;
}
/** tabs' navigated hook: a page with highlights gets them back once it has loaded (and once more for late content). */
function onNavigated(id, url, P, m) {
  if (!web(url) || !of(P).forUrl(url).length) return;
  const wc = m?.wcOf(id); if (!wc) return;
  const again = () => { if (!wc.isDestroyed() && wc.getURL() === url) paint(wc, of(P).forUrl(url)); };
  wc.once('did-finish-load', () => { again(); setTimeout(again, 1500).unref?.(); });
}
/** Right-click items for the page menu. hit: the highlight under the pointer, if any. */
function menuItems(tabId, p, P, m, hit) {
  const wc = m?.wcOf(tabId), url = wc?.getURL();
  if (!wc || !web(url)) return [];
  const items = [];
  if (hit) items.push({ label: 'Remove highlight', click: () => { if (!wc.isDestroyed()) remove(P, wc, hit).catch(() => {}); } });
  else if (p.selectionText?.trim() && !p.isEditable) items.push({ label: 'Highlight', click: () => { if (!wc.isDestroyed()) highlight(P, wc).catch(() => {}); } });
  if (p.selectionText?.trim() && !p.isEditable) items.push({ label: 'Copy link to highlight', click: () => { try { require('electron').clipboard.writeText(linkTo(url, p.selectionText)); } catch {} } });
  return items;
}
module.exports = { of, key, valid, page, paint, highlight, at, remove, linkTo, onNavigated, menuItems, WORLD, NAME };

if (require.main === module) {
  const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-highlights-'));
  try {
    const s = create({ id: 'p', dir }), h = { id: 'a'.repeat(16), url: 'https://news.test/story', title: 'Story', quote: 'the tide came in', prefix: 'and then ', suffix: ' slowly', at: 1 };
    s.add(h); assert.deepEqual(create({ id: 'p', dir }).forUrl('https://news.test/story#part-2').map(x => x.id), [h.id], 'kept on disk; a #fragment is the same page');
    assert.throws(() => s.add({ ...h, url: 'file:///etc/passwd' })); assert.throws(() => s.add({ ...h, quote: 'x'.repeat(QUOTE + 1) }));
    const savedFile = path.join(dir,'highlights.json');
    store.leaveAlone(savedFile);
    assert.throws(() => s.removeUrl(h.url)); assert.throws(() => s.clear()); assert.deepEqual(s.list(),[h]);
    store.readJson(savedFile);
    assert.equal(s.removeUrl('https://news.test/story'), 1); assert.equal(create({ id: 'p', dir }).list().length, 0, 'deleting the page removes them');
    s.add(h); s.clear(); assert.equal(create({ id: 'p', dir }).list().length, 0, 'clear history clears them');
    const priv = create({ id: 'q', incognito: true, dir }); priv.add(h); assert.equal(priv.list().length, 1); assert.ok(!fs.existsSync(path.join(dir, 'x', 'highlights.json')), 'private: memory only');
    assert.equal(linkTo('https://a.test/p?q=1#old', 'Hello, big-world'), 'https://a.test/p?q=1#:~:text=Hello%2C%20big%2Dworld');
    assert.equal(linkTo('https://a.test/p', 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'), 'https://a.test/p#:~:text=one%20two%20three%20four%20five,sixteen%20seventeen%20eighteen%20nineteen%20twenty');
    new Function('return ' + page.toString());
    console.log('highlights self-check ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
