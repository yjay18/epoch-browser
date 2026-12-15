// Run the production shell controller with a tiny DOM and an explicit clock.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
module.exports = async () => {
  let document;
  class Node {
    constructor(tag, cls = '', text = '') { this.tagName = tag.toUpperCase(); this.className = cls; this.textContent = text; this.children = []; this.dataset = {}; this.attrs = {}; this.listeners = {}; this.hidden = false; this.scrollTop = 0; this.value = ''; }
    append(...nodes) { this.children.push(...nodes); for (const n of nodes) n.parent = this; }
    before(n) { this.parent.children.splice(this.parent.children.indexOf(this),0,n); n.parent=this.parent; }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener(k, fn) { this.listeners[k] = fn; }
    focus() { document.activeElement = this; }
    querySelectorAll(selector) {
      const all = [], walk = n => { for (const c of n.children) { all.push(c); walk(c); } }; walk(this);
      return all.filter(n => selector === 'button,input' ? ['BUTTON', 'INPUT'].includes(n.tagName) : selector === 'button[data-task]' ? !!n.dataset.task : selector === 'button:focus' ? n === document.activeElement : false);
    }
    querySelector(s) { return this.querySelectorAll(s)[0] || null; }
  }
  const body = new Node('body'), head = new Node('head'); document = { body, head, activeElement: null };
  const el = (tag, cls, text) => new Node(tag, cls, text), ids = new Map();
  for (const id of ['quickSettings', 'shieldMenu']) { const n = el('div'); n.id = id; ids.set(id, n); body.append(n); }
  for (const [id,parent] of [['quickBrowser','quickSettings'],['siteSafe','shieldMenu'],['sitePage','shieldMenu'],['siteTools','sitePage']]) { const n=el('div');n.id=id;ids.set(id,n);ids.get(parent).append(n); }
  for (const id of ['siteInstallApp','siteSendPhone','siteAddPanel']) {
    const n=el('button'); n.id=id; ids.set(id,n); ids.get('siteTools').append(n);
  }
  const $ = s => ids.get(s.slice(1)) || [...body.children].find(n => n.id === s.slice(1));
  let current = { id: 1, url: 'https://fixture.test/article', title: 'Live' }, pending, polls = 0, overlayCalls = 0;
  const events = {}, listeners = {}, intervals = new Map(), timeouts = new Map(), updates = [], runs = [];
  let seq = 0;
  const epoch = { platform: 'darwin', on: (event, fn) => { events[event] = fn; }, shortcuts: { get: async () => ({ ok: true, value: {}, siteKeywords: require('../site-keywords').BUILTINS }), run: async id => { runs.push(id); return { ok: true }; } },
    taskManager: { list: () => { polls++; return new Promise(resolve => { pending = resolve; }); }, end: async () => ({ ok: true }) },
    readingList: { list: async () => ({ ok: true, items: [{ id: 3, title: '<img onerror=bad>', url: 'https://fixture.test/article', read: false, excerpt: 'Saved' }] }), get: async () => ({ ok: true, item: { id: 3, title: '<script>Saved</script>', url: 'https://fixture.test/article', text: 'Saved text\n\nParagraph two', scroll: 300 } }), update: async (id, patch) => { updates.push({ id, patch }); return { ok: true }; } } };
  const window = { EpochShortcuts: require('../shortcuts'), EpochKeywords: require('../site-keywords'), epochPhaseA: { closeQuick() {} } };
  const context = vm.createContext({ window, location: { search: '' }, URLSearchParams, URL, document, el, $, epoch, surface: null, isRail: false, isSplit: false, incog: { on: false }, tabs: [current], active: () => current,
    call: async p => p, echo() {}, closeMenu() {}, closeSuggest() {}, syncOverlay: () => { overlayCalls++; },
    addEventListener: (event, fn) => { listeners[event] = fn; },
    setInterval: (fn, ms) => { assert.equal(ms, 2000); const id = ++seq; intervals.set(id, fn); return id; }, clearInterval: id => intervals.delete(id),
    setTimeout: fn => { const id = ++seq; timeouts.set(id, fn); return id; }, clearTimeout: id => timeouts.delete(id) });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../shell/wave2.js'), 'utf8'), context);
  const flush = () => new Promise(setImmediate);
  await flush();
  assert.equal(ids.get('quickBrowser').children[0].id,'quickReadingSave','reading actions stay inside the Browser group');
  assert.deepEqual(ids.get('siteTools').children.map(n=>n.id),['siteInstallApp','siteSendPhone','siteAddPanel','shieldReadingSave'],
    'the Page tab keeps the existing site actions alongside Save to reading list');
  assert.equal(ids.get('siteSafe').children.length,0,'the safety status stays separate from reading actions');
  const sync = (tab, all = [tab]) => { current = tab; context.tabs = all; events['tabs:update'](); };
  const page = $('#wave2Page'); assert.equal(page.hidden, true); assert.equal(intervals.size, 0);
  const task = { id: 2, internal: 'tasks' };
  sync(task); assert.equal(polls, 1); assert.equal(intervals.size, 1);
  events['tabs:update'](); assert.equal(polls, 1); assert.equal(intervals.size, 1);
  pending({ ok: true, items: [{ id: 'tab:1', title: 'First', kind: 'Tab', memory: 100, cpu: 2, canEnd: true }] }); await flush();
  assert.equal(page.children.at(-1).tagName, 'TABLE');
  [...intervals.values()][0](); assert.equal(polls, 2);
  sync({ id: 1, url: 'https://fixture.test/article' }); assert.equal(intervals.size, 0);
  pending({ ok: true, items: [] }); await flush(); assert.equal(page.hidden, true, 'a late task sample cannot reopen the page');
  sync(task); assert.equal(polls, 3); assert.equal(intervals.size, 1);
  sync({ id: 4, internal: 'reading-list' }); await flush(); assert.equal(intervals.size, 0); assert.equal(page.hidden, false);
  await window.epochWave2.openItem(3); assert.equal(page.scrollTop, 300);
  assert.equal(page.children[1].children[0].textContent, '<script>Saved</script>', 'saved text stays text');
  page.scrollTop = 420; page.listeners.scroll();
  sync({ id: 1, url: 'https://fixture.test/article' }); await flush();
  assert.ok(updates.some(x => x.patch.scroll === 420), 'leaving saves the current article scroll');
  window.epochWave2.cheat(); assert.equal($('#shortcutSheet').hidden, false); assert.ok(window.epochWave2.overlay());
  const search = $('#shortcutSheet').children[1]; search.value = 'does-not-exist'; search.oninput();
  assert.equal($('#shortcutSheet').children[2].children[0].textContent, 'No matching shortcuts');
  assert.equal(window.epochWave2.closeCheat(), true); assert.equal(window.epochWave2.closeCheat(), false);
  listeners.keydown({ key: '/', code: 'Slash', metaKey: true, preventDefault() {}, stopImmediatePropagation() {} }); await flush(); assert.deepEqual(runs, ['/shortcuts']);
  assert.ok(overlayCalls > 0); listeners.pagehide(); assert.equal(intervals.size, 0);
};
