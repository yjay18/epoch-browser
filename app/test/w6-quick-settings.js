// Production page actions in a small DOM; no browser, profile files or network.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
async function selftest() {
  let document;
  class Node {
    constructor(tag, cls = '', text = '') { this.tagName = tag.toUpperCase(); this.className = cls; this.children = []; this.attrs = {}; this.dataset = {}; this.listeners = {}; this.hidden = false; this.disabled = false; this._text = text; this._value = ''; this.classList = { add: c => { this.className += ' ' + c; } }; }
    get textContent() { return this._text + this.children.map(n => n.textContent).join(''); }
    set textContent(s) { this._text = s; this.children = []; }
    get value() { return this.tagName === 'SELECT' ? this.options.find(o => o.value === this._value)?.value ?? this.options[0]?.value ?? '' : this._value; }
    set value(v) { this._value = v; }
    get options() { return this.children.filter(n => n.tagName === 'OPTION'); }
    get selectedOptions() { return this.options.filter(o => o.value === this.value); }
    get selected() { return this.parent?.value === this.value; }
    get firstChild() { return this.children[0]; }
    get firstElementChild() { return this.children[0]; }
    append(...nodes) { for (const n of nodes) { n.remove(); n.parent = this; this.children.push(n); } }
    prepend(n) { n.remove(); n.parent = this; this.children.unshift(n); }
    remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
    before(n) { n.remove(); n.parent = this.parent; this.parent.children.splice(this.parent.children.indexOf(this), 0, n); }
    after(n) { n.remove(); n.parent = this.parent; this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, n); }
    replaceWith(n) { this.before(n); this.remove(); }
    replaceChildren(...nodes) { for (const n of [...this.children]) n.remove(); this._text = ''; this.append(...nodes); }
    setAttribute(k, v) { this.attrs[k] = v; }
    getAttribute(k) { return this.attrs[k]; }
    addEventListener(k, fn) { this.listeners[k] = fn; }
    dispatchEvent(e) { return this['on' + e.type]?.(e); }
    focus() { document.activeElement = this; }
    contains(n) { return n === this || this.children.some(c => c.contains(n)); }
    matches(s) { return s[0] === '#' ? this.id === s.slice(1) : s[0] === '.' ? this.className.split(' ').includes(s.slice(1)) : s === '[aria-selected=true]' ? this.attrs['aria-selected'] === 'true' : this.tagName === s.toUpperCase(); }
    closest(s) { return this.matches(s) ? this : this.parent?.closest(s); }
    querySelectorAll(s) { return this.children.flatMap(n => [...(n.matches(s) ? [n] : []), ...n.querySelectorAll(s)]); }
    querySelector(s) { return this.querySelectorAll(s)[0]; }
  }
  const el = (tag, cls, text) => new Node(tag, cls, text), body = el('body');
  document = { body, head: el('head'), activeElement: null, addEventListener() {} };
  const $ = s => body.querySelector(s), make = (tag, id, parent = body, text = '') => { const n = el(tag, '', text); n.id = id; parent.append(n); return n; };
  const root = make('section', 'quickSettings'), page = make('fieldset', '', root); make('legend', '', page, 'This page');
  for (const [id, tag] of [['quickBlock', 'input'], ['quickReader', 'input'], ['quickVolume', 'input'], ['quickTranslate', 'input'], ['readingLanguage', 'select'], ['quickBookmark', 'input'], ['bookmarkFolder', 'input']]) { const label = make('label', '', page); make(tag, id, label); }
  make('div', 'readerPreferences', page); make('datalist', 'bookmarkFolders', page);
  for (const id of ['readerSize', 'readerWidth', 'readerBook', 'translationOffer']) make('input', id);
  make('button', 'quickReadAloud', page, 'Read aloud'); make('p', 'quickMessage', root);
  const automation = make('fieldset', '', root), agentLabel = make('label', '', automation); make('span', '', agentLabel, 'Background agent'); make('input', 'quickAgent', agentLabel);
  const browser = make('fieldset', 'quickBrowser', root); make('legend', '', browser, 'Browser');
  for (const [id, text] of [['quickPerformance', 'Performance'], ['quickManage', 'Manage panels'], ['quickReadingSave', 'Save to reading list'], ['', 'Reading list']]) make('button', id, browser, text);
  let tab = { id: 1, url: 'epoch://home', isHome: true }, bookmark = null, translated = false, savedItems = [], adds = [], saves = 0, downloads = 0, pending;
  const events = {}, incog = { on: false }, symbols = require('../pages/panel-presets');
  const epoch = { on: (name, fn) => { (events[name] ||= []).push(fn); }, sidebar: { state: async () => ({ ok: true, quickSymbols: require('../data/quick-settings-symbols.json') }) }, readAloud: { start() {} },
    reading: { state: async () => ({ ok: true, readable: true, translating: translated, preferences: { size: 19, width: 720, language: 'en' } }), translate: async () => { translated = !translated; return { ok: true }; } },
    bookmarks: { list: async () => ({ ok: true, items: [ ...(bookmark ? [bookmark] : []), { folder: 'Reading' }] }), add: async (url, title, folder = '') => { adds.push(folder); bookmark = { id: 1, url, folder }; return { ok: true }; }, remove: async () => { bookmark = null; return { ok: true }; } },
    readingList: { list: () => pending || Promise.resolve({ ok: true, items: savedItems }), save: async () => { saves++; return { ok: true }; } } };
  const window = { epochDownloadsPanel: { show() { downloads++; } }, epochPhaseA: { closeQuick() {} } };
  const ctx = vm.createContext({ window, document, el, $, epoch, surface: null, isRail: false, isSplit: false, active: () => tab, activeId: 1, incog, epochPanelPresets: symbols, URL, Intl, Map, Event: class { constructor(type) { this.type = type; } }, call: async p => p, echo() {}, refusal: () => 'Unavailable' });
  const run = file => vm.runInContext(fs.readFileSync(path.join(__dirname, '../shell', file), 'utf8'), ctx);
  run('reading.js'); run('quick-settings.js');
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  await flush();
  assert.equal($('#quickPage').hidden, true); assert.equal($('#quickPageControls').hidden, true);
  tab = { id: 1, url: 'https://gamespot.com/article', title: 'Article' }; await window.epochReading.refreshQuick();
  assert.equal($('#quickPageLegend').textContent, 'This page · gamespot.com'); assert.equal($('#quickPage').hidden, false);
  assert.equal($('#quickTranslate').tagName, 'BUTTON'); await $('#quickTranslate').onclick(); assert.equal($('#quickTranslate').textContent, 'Show original');
  assert.equal($('#bookmarkFolder').tagName, 'SELECT'); assert.equal($('#bookmarkFolderButton').parent.hidden, true);
  await $('#quickBookmark').onclick(); assert.equal($('#quickBookmark').textContent, 'Bookmarked'); assert.equal($('#quickBookmark').attrs['aria-pressed'], 'true'); assert.equal($('#bookmarkFolderButton').parent.hidden, false);
  assert.equal($('#bookmarkFolder').options.at(-1).textContent, 'New folder…');
  const key = (node, key) => { let stopped = false; node.onkeydown({ key, preventDefault() {}, stopPropagation() { stopped = true; } }); return stopped; };
  $('#bookmarkFolderButton').onclick(); const list = $('#bookmarkFolderOptions'); assert.equal(list.hidden, false);
  key(list.parent, 'End'); assert.equal(document.activeElement, list.children.at(-1));
  key(list.parent, 'Home'); assert.equal(document.activeElement, list.children[0]); assert.ok(key(list.parent, 'Escape')); assert.equal(document.activeElement, $('#bookmarkFolderButton'));
  $('#bookmarkFolder').value = '\u0000new'; await $('#bookmarkFolder').onchange(); assert.equal($('#quickNewFolder').hidden, false); assert.equal($('#bookmarkFolder').value, '');
  $('#quickFolderName').value = 'Design'; await $('#quickNewFolder').onsubmit({ preventDefault() {} }); assert.equal(adds.at(-1), 'Design'); assert.equal(bookmark.folder, 'Design');
  await $('#quickBookmark').onclick(); assert.equal(bookmark, null); assert.equal($('#bookmarkFolderButton').parent.hidden, true);
  let savedResolve; pending = new Promise(r => { savedResolve = r; }); const staleSave = window.epochQuickSettings.refreshSaved();
  await $('#quickReadingSave').onclick(); savedResolve({ ok: true, items: [] }); await staleSave; pending = null; assert.equal(saves, 1); assert.equal($('#quickReadingSave').textContent, 'Saved to reading list');
  const tiles = $('#quickTiles'); assert.equal(tiles.children.length, 4); assert.deepEqual(tiles.children.map(b => b.textContent), ['Performance', 'Manage panels', 'Reading list', 'Downloads']);
  tiles.children[0].focus(); key(tiles, 'ArrowDown'); assert.equal(document.activeElement, tiles.children[2]); $('#quickDownloads').onclick(); assert.equal(downloads, 1);
  incog.on = true; window.epochQuickSettings.paint(); await $('#quickReadingSave').onclick(); await $('#quickBookmark').onclick(); assert.equal(saves, 1); assert.equal(bookmark, null); assert.equal($('#quickReadingSave').hidden, true);
  incog.on = false;
  let resolve; pending = new Promise(r => { resolve = r; }); const late = window.epochQuickSettings.refreshSaved();
  tab = { id: 2, url: 'epoch://settings', internal: 'settings' }; window.epochQuickSettings.paint(); resolve({ ok: true, items: [{ url: 'https://gamespot.com/article' }] }); await late;
  assert.equal($('#quickPageControls').hidden, true); assert.equal($('#quickReadingSave').textContent, 'Save to reading list');
  tab = { id: 3, url: 'https://www.gamespot.com/next' }; ctx.activeId = 3;
  await window.epochReading.refreshQuick();
  assert.equal($('#quickPageLegend').textContent, 'This page · gamespot.com');
  await $('#quickBookmark').onclick(); assert.equal(bookmark.url, tab.url);
  tab = { id: 4, url: 'https://gamespot.com/fresh' }; ctx.activeId = 4;
  await $('#quickBookmark').onclick(); assert.equal(bookmark.url, tab.url, 'an early click refreshes its bookmark target');
  window.epochQuickSettings.newFolder(); $('#quickFolderName').value = 'Stale folder'; const writes = adds.length;
  tab = { id: 5, url: 'epoch://settings', internal: 'settings' }; ctx.activeId = 5;
  await $('#quickNewFolder').onsubmit({ preventDefault() {} }); assert.equal(adds.length, writes, 'a stale folder form cannot write another tab');
  for (const mask of Object.values(require('../data/quick-settings-symbols.json'))) assert.ok(mask.length === 7 && mask.every(row => /^[.#]{7}$/.test(row)));
  const css = fs.readFileSync(path.join(__dirname, '../shell/quick-settings.css'), 'utf8'); assert.match(css, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/); assert.match(css, /prefers-reduced-motion/);
  console.log('w6-quick-settings: all checks passed');
}
selftest().catch(e => { console.error(e); process.exitCode = 1; });
