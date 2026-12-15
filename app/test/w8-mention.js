// In-memory window inventories, tokens and renderer events; no Electron, profiles or network.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const picker = require('../pages/chat-mention'), main = require('../chat-mention'), sidebar = require('../sidebar');
const ownPanel = sidebar.ownerPanel;
const tab = (id, title, group) => ({ id, title, url: 'https://fixture.test/' + id, group });
const home = [tab(1, 'News'), tab(2, 'Claude Platform', 7), tab(3, 'Models', 7), { id: 9, title: 'Settings', internal: 'settings' }];
const work = Array.from({ length: 8 }, (_, i) => tab(10 + i, 'Work ' + i, 8));
const inventory = { home: { tabs: home, groups: [{ id: 7, name: 'AI', color: '#ff6a2b' }] }, work: { tabs: work, groups: [{ id: 8, name: 'Research', color: '#5aa9e6' }] } };
const tabs = { list: () => ({ ...inventory.home, space: 'home', activeId: 1, spaces: [{ name: 'home', label: 'Home' }, { name: 'work', label: 'Work' }] }), listAll: () => ({ spaces: inventory }), lastWebTab: () => 1, resolveRef: ref => /^\d+$/.test(ref) ? home[Number(ref) - 1]?.id : home.find(t => t.title.toLowerCase().includes(ref))?.id };
const W = { tabs, profile: { incognito: false } };
sidebar.ownerPanel = w => w.profile.incognito ? null : { panelId: 'owner-panel', title: 'Messages', url: 'https://messages.test/' };
function resolve(mentions, max = 5, window = W) { return main.resolve('Compare', mentions, undefined, window, window.tabs, max).refs; }
async function renderer(rows) {
  class Node {
    constructor(tag) { this.tagName = tag; this.children = []; this.style = {}; this.attributes = {}; this.dataset = {}; this.events = {}; this.value = ''; this.scrollTop = this.scrollLeft = 0; this.offsetWidth = 390; this.offsetHeight = 360; this.scrollHeight = 600; this.classList = { add() {} }; }
    setAttribute(k, v) { this.attributes[k] = v; }
    removeAttribute(k) { delete this.attributes[k]; }
    addEventListener(k, fn) { (this.events[k] ||= []).push(fn); }
    append(...nodes) { for (const n of nodes) { n.parent = this; n.offsetTop = this.children.length * 40; this.children.push(n); } }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    querySelectorAll() { return this.children.filter(n => n.attributes.role === 'option'); }
    contains(node) { return this === node || this.children.some(n => n.contains(node)); }
    getBoundingClientRect() { return { left: 300, top: 620, bottom: 644, width: 450 }; }
    remove() { this.parent.children = this.parent.children.filter(n => n !== this); }
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
    scrollIntoView() {}
    focus() {}
    async fire(type, event = {}) { for (const fn of this.events[type] || []) await fn(event); }
  }
  const document = new Node(), input = new Node('textarea'); document.body = new Node(); document.createElement = tag => new Node(tag);
  const window = new Node(); let changes = 0, fetches = 0, stagger = 0;
  window.EpochPageMotion = { rows: () => stagger++ };
  const context = { window, document, innerWidth: 900, innerHeight: 800, getComputedStyle: () => ({}) };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/chat-mention.js'), 'utf8'), context);
  const ui = window.EpochChatMention.mount({ input, api: { mentions: async () => { fetches++; return { ok: true, rows }; } }, changed: () => changes++ });
  const type = async value => { input.value = value; input.setSelectionRange(value.length, value.length); await input.fire('input'); };
  const key = async key => { const e = { key, prevented: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} }; await input.fire('keydown', e); return e; };
  const menu = document.body.children[0];
  await type('email@cl'); assert.equal(menu.hidden, true);
  await type('@cl'); assert.equal(menu.hidden, false); assert.equal(menu.querySelectorAll()[0].children[1].textContent, 'Claude Platform');
  assert.equal(stagger, 1); await type('@cla'); assert.equal(stagger, 1, 'filtering does not replay row motion'); assert.equal(fetches, 1);
  assert.equal((await key('Enter')).prevented, true); assert.equal(input.value, '@Claude Platform '); assert.equal(changes, 1); assert.equal(menu.hidden, true);
  assert.equal(ui.payload().mentions[0].id, 2);
  await type('@Claude Platform compare'); assert.equal(menu.hidden, true, 'typing after a pick does not reopen its token');
  assert.equal(ui.payload().mentions[0].id, 2);
  await type('@Claude Platformx '); assert.equal(ui.payload().mentions.length, 0);
  await type('@'); assert.equal(menu.hidden, false); await key('ArrowDown'); assert.equal(input.attributes['aria-activedescendant'], 'mention-option-1');
  await key('Tab'); assert.equal(menu.hidden, true); assert.equal(changes, 2);
  await type('@cl'); await key('Escape'); assert.equal(menu.hidden, true); assert.equal(input.value, '@cl');
  await type(' @cl'); await menu.querySelectorAll()[0].fire('click'); assert.equal(input.value, ' @Claude Platform ');
  ui.reset(); assert.equal(ui.payload().mentions.length, 0); assert.equal(menu.hidden, true);
}
(async () => {
  try {
    home.push({...tab(55,'Built in example',7),tour:true});
    assert(!main.snapshot(W).some(r=>r.id===55 || r.members?.some(t=>t.id===55)),'mentions exclude example tabs and group members');
    assert.throws(()=>resolve([{kind:'tab',id:55}]),/not available/,'a guessed example id cannot be attached');
    home.pop();
    const rows = main.snapshot(W);
    assert.deepEqual([...new Set(rows.map(r => r.section))], ['This page', 'Tabs', 'Groups', 'Spaces', 'Side panels']);
    assert.deepEqual(rows.filter(r => r.kind === 'tab').map(r => r.id), [1, 2, 3, ...work.map(t => t.id)]);
    assert.equal(rows.find(r => r.kind === 'space' && r.id === 'home').count, 4, 'space counts agree with the tab model, including internal tabs');
    const internal = { ...tabs, list: () => ({ ...tabs.list(), activeId: 9 }) };
    assert.ok(!main.snapshot({ ...W, tabs: internal }).some(r => r.kind === 'page'), 'no web page beside chat means no This page row');
    const fullChat = { ...tabs, list: () => ({ ...tabs.list(), activeId: 99, tabs: [...home, { id: 99, internal: 'chat' }] }) };
    assert.equal(main.snapshot({ ...W, tabs: fullChat }).find(r => r.kind === 'page').id, 1, 'a full chat tab uses its last web page');
    assert.equal(picker.filter(rows, 'cl')[0].title, 'Claude Platform');
    assert.ok(picker.filter(rows, 'cld plt').some(r => r.id === 2));
    assert.ok(picker.filter(rows, 'AI').some(r => r.kind === 'tab' && r.id === 3));
    assert.ok(picker.filter(rows, 'Work').some(r => r.kind === 'tab' && r.id === 17));
    assert.equal(picker.filter(rows, 'missing').length, 0);
    const map = picker.tokens(), row = rows.find(r => r.kind === 'tab' && r.id === 2);
    let inserted = map.insert('Ask @cl', 4, 7, row);
    assert.equal(inserted.text, 'Ask @Claude Platform ');
    let payload = map.payload(inserted.text);
    assert.deepEqual(payload.mentions, [{ kind: 'tab', id: 2 }]);
    home[1].title = 'Renamed';
    assert.equal(main.resolve(inserted.text, payload.mentions, payload.mentionSpans, W, tabs, 5).refs[0].tabId, 2);
    assert.ok(!main.resolve(inserted.text, payload.mentions, payload.mentionSpans, W, tabs, 5).text.includes('@'));
    inserted.text = 'Now ' + inserted.text; assert.equal(map.payload(inserted.text).mentionSpans[0].start, 8);
    assert.equal(map.payload(inserted.text.replace('Platform', 'Platforms')).mentions.length, 0);
    const multi = picker.tokens(); let a = multi.insert('@cl', 0, 3, row); a = multi.insert(a.text + '@cl', a.text.length, a.text.length + 3, { ...row, id: 3 });
    assert.deepEqual(multi.payload(a.text).mentions.map(m => m.id), [2, 3], 'identical names keep separate identities');
    assert.equal(multi.payload(a.text.replace(/^@Claude Platform /, '')).mentions.length, 1);
    home[1].title = 'Claude Platform';
    assert.deepEqual(resolve([{ kind: 'group', id: 7 }]).map(r => r.tabId), [2, 3]);
    assert.deepEqual(resolve([{ kind: 'space', id: 'work' }], 3).map(r => r.tabId), [10, 11, 12]);
    assert.deepEqual(resolve([{ kind: 'tab', id: 2 }, { kind: 'group', id: 7 }]).map(r => r.tabId), [2, 3]);
    assert.deepEqual(resolve([{ kind: 'panel', id: 'owner-panel' }]).map(r => r.panelId), ['owner-panel']);
    for (const mentions of [[{ kind: 'tab', id: 999 }], [{ kind: 'group', id: 999 }], [{ kind: 'space', id: 'foreign' }], [{ kind: 'panel', id: 'foreign' }], [{ kind: 'tab', id: '2' }], [{ kind: 'tab', id: 2, url: 'https://foreign.test' }], Array(6).fill({ kind: 'tab', id: 2 }), null]) assert.throws(() => resolve(mentions));
    assert.throws(() => main.resolve('@cl', [{ kind: 'tab', id: 2 }], [{ start: 0, end: 50 }], W, tabs, 5));
    const privateTabs = { list: () => ({ tabs: [tab(88, 'Private')], space: 'private', activeId: 88 }), listAll: () => ({ spaces: { private: { tabs: [tab(88, 'Private')], groups: [] } } }) };
    const privateWindow = { profile: { incognito: true }, tabs: privateTabs };
    assert.deepEqual(main.snapshot(privateWindow).filter(r => r.kind === 'tab').map(r => r.id), [88]);
    assert.ok(!main.snapshot(privateWindow).some(r => r.kind === 'panel'));
    assert.throws(() => resolve([{ kind: 'tab', id: 2 }], 5, privateWindow));
    assert.equal(resolve([{ kind: 'tab', id: 88 }], 5, privateWindow)[0].tabId, 88);
    const channels = {}; main.register({ handle: (name, fn, from) => { channels[name] = fn; assert.equal(from, 'chat'); } });
    assert.equal(channels['chat:mentions']({ surprise: true }, { W }).ok, false);
    const metadata = channels['chat:mentions']({}, { W }); assert.equal(metadata.ok, true); assert.ok(metadata.rows.every(r => !r.members && !r.url));
    await renderer(rows);
    const store = require('../chat-store'); assert.deepEqual(store.parseRefs('@page @tab 2 @fixture @panel'), ['page', '2', 'fixture', 'panel']);
    const C = store.create(); await C.ready;
    try {
      assert.equal(C.context('@Claude Platform ', W, [{ kind: 'tab', id: 3 }], [{ start: 0, end: 16 }]).refs[0].title, 'Models');
      assert.equal(C.context('@tab 2', W).refs[0].ok, true);
      assert.equal(C.context('@tab 2 @page', W, [{ kind: 'space', id: 'work' }]).refs.length, 5, 'typed and picked refs share one budget');
    } finally { C.dispose(); }
    const state = { activeId: 1, tabs: home.slice(0, 3) }, pages = { list: () => state, pageFor: id => {
      const t = state.tabs.find(t => t.id === id);
      return { url: () => t.url, title: () => t.title, exec: async () => ({ ok: true, page: { title: t.title, url: t.url, text: 'Evidence' } }) };
    } };
    const session = options => require('../page-context').session({ tabs: pages, state, enabled: () => true, readSource: '({})', maxReads: 5, onRead() {}, ...options });
    await assert.rejects(session({ ownerText: 'Compare' }).call({ tab: 3 }), /needs approval/);
    assert.equal((await session({ ownerText: 'Compare', ownerIds: [3] }).call({ tab: 3 })).page.text, 'Evidence', 'a picked group member is owner-named');
    console.log('w8-mention: filtering, token lifecycle, renderer keys, window validation and private scope passed');
  } finally { sidebar.ownerPanel = ownPanel; }
})().catch(e => { console.error(e); process.exitCode = 1; });
