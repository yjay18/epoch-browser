// Offline list interactions and profile persistence, with disposable folders and a small DOM.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const layout = require('../chat-layout'), settings = require('../settings-store'), profiles = require('../profiles'), symbols = require('../pages/panel-presets');
async function renderer() {
  class Node {
    constructor() { this.children = []; this.dataset = {}; this.attrs = {}; this.events = {}; this.style = { setProperty(k, v) { this[k] = v; } }; this.hidden = false; this.isConnected = true; this.offsetWidth = 132; this.offsetHeight = 72; const set = new Set(); this.classList = { contains: k => set.has(k), add: k => set.add(k), remove: k => set.delete(k), toggle: (k, on) => { on ??= !set.has(k); on ? set.add(k) : set.delete(k); return on; } }; }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener(k, fn) { (this.events[k] ||= []).push(fn); }
    fire(k, props = {}) { const e = { target: this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...props }; for (const fn of this.events[k] || []) fn(e); }
    append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
    querySelectorAll() { return []; }
    contains(n) { return n === this || this.children.some(c => c.contains(n)); }
    focus() { document.activeElement = this; }
    click() { this.onclick?.({ stopPropagation() {} }); this.fire('click'); }
    setPointerCapture(id) { this.capture = id; }
    hasPointerCapture(id) { return this.capture === id; }
    releasePointerCapture() { this.capture = null; }
    getBoundingClientRect() { return { right: 240, top: 80, bottom: 108 }; }
    remove() { this.parent.children = this.parent.children.filter(n => n !== this); }
  }
  const ids = Object.fromEntries(['side', 'sideBtn', 'new', 'chatListResize', 'chats'].map(k => [k, new Node()]));
  const document = new Node(); document.body = new Node(); document.documentElement = new Node(); document.getElementById = id => ids[id]; document.createElement = () => new Node();
  const window = new Node(); window.epochPanelPresets = symbols;
  let saved = [], renamed, removed = 0;
  const api = { layout: async value => { if (value) saved.push(value); return { ok: true, value: { width: 252, open: true }, shortcut: true, symbols: require('../data/chat-ui-symbols.json') }; } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/chat-list.js'), 'utf8'), { window, document, innerWidth: 1100, innerHeight: 800, setTimeout: () => 1, clearTimeout() {} });
  const ui = window.EpochChatList.install({ api, dock: false, rename: (_li, c) => { renamed = c.title; }, remove: async () => { removed++; return true; }, status: text => { throw Error(text); } });
  await ui.ready;
  assert.equal(ids.sideBtn.attrs['aria-expanded'], 'true');
  ids.sideBtn.click(); assert.equal(ui.isOpen(), false); assert.equal(ids.side.inert, true); assert.equal(saved.at(-1).open, false);
  document.fire('keydown', { key: 's', code: 'KeyS', metaKey: true, altKey: true }); assert.equal(ui.isOpen(), true);
  const handle = ids.chatListResize;
  handle.fire('pointerdown', { button: 0, pointerId: 7, clientX: 252 });
  handle.fire('pointermove', { pointerId: 8, clientX: 999 }); assert.equal(handle.attrs['aria-valuenow'], '252', 'foreign pointer is ignored');
  handle.fire('pointermove', { pointerId: 7, clientX: 999 }); assert.equal(handle.attrs['aria-valuenow'], '420');
  handle.fire('pointerup', { pointerId: 7 }); assert.equal(saved.at(-1).width, 420); assert.equal(handle.capture, null);
  handle.fire('pointerdown', { button: 0, pointerId: 9, clientX: 420 }); handle.fire('pointermove', { pointerId: 9, clientX: -99 });
  handle.fire('pointercancel', { pointerId: 9 }); assert.equal(saved.at(-1).width, 200);
  handle.fire('dblclick'); assert.equal(saved.at(-1).width, 252);
  handle.fire('keydown', { key: 'ArrowRight' }); assert.equal(saved.at(-1).width, 272);
  handle.fire('keydown', { key: 'Home' }); assert.equal(saved.at(-1).width, 252);
  const li = new Node(); ui.rowMenu(li, { id: 'fixture', title: 'Owner title' });
  const button = li.children[0], menu = document.body.children.at(-1), [ren, del] = menu.children;
  assert.match(button.innerHTML, /<circle/); assert.equal(button.attrs['aria-label'], 'More for Owner title');
  button.click(); assert.equal(menu.hidden, false); assert.equal(document.activeElement, ren);
  menu.fire('keydown', { key: 'ArrowDown' }); assert.equal(document.activeElement, del);
  document.fire('keydown', { key: 'Escape' }); assert.equal(menu.hidden, true); assert.equal(document.activeElement, button);
  button.click(); ren.click(); assert.equal(renamed, 'Owner title'); assert.equal(menu.hidden, true);
  button.click(); await del.onclick(); assert.equal(removed, 0); assert.equal(del.textContent, 'Delete?');
  await del.onclick(); assert.equal(removed, 1); assert.equal(menu.hidden, true);
  const before = saved.length, dock = window.EpochChatList.install({ api, dock: true, rename() {}, remove() {}, status() {} });
  await dock.ready; dock.setOpen(true); dock.width(300, true); dock.closeDrawer(); assert.equal(saved.length, before, 'docked drawer never saves full-tab visibility');
}
// Text typed before its chat exists waits for the next New chat instead of vanishing when another chat opens.
function newDraft() {
  const source = fs.readFileSync(path.join(__dirname, '../pages/chat.js'), 'utf8'), from = source.indexOf('const drafts = new Map();');
  const input = { value: '' }, attach = { replaceChildren() {} }, x = vm.createContext({ S: { chatId: null }, startingChat: null, selection: null, mention: null, ctxTimer: 0,
    $: id => (id === 'input' ? input : attach), cancelAttachment() {}, renderSelection() {}, clearTimeout() {}, autosize() {}, previewContext() {} });
  vm.runInContext(source.slice(from, source.indexOf('let opening = 0;', from)) + source.match(/function draftIn\(text\) \{[\s\S]*?\n\}/)[0], x);
  const to = id => { vm.runInContext('switchComposer(' + JSON.stringify(id) + ')', x); x.S.chatId = id; };
  input.value = 'half a question'; to('a'); assert.equal(input.value, ''); input.value = 'for a'; to(null); assert.equal(input.value, 'half a question');
  vm.runInContext('draftIn("From the dock")', x); assert.equal(input.value, 'From the dock\nhalf a question');
  to('a'); assert.equal(input.value, 'for a'); vm.runInContext('draftIn("From the dock")', x); assert.equal(input.value, 'for a');
  to(null); assert.equal(input.value, 'From the dock\nhalf a question'); to(null); assert.equal(input.value, '', 'New chat on a new chat starts empty');
  x.startingChat = { notes: ['a correction'] }; to(null); assert.equal(input.value, 'a correction', 'a note typed while its chat was starting is not lost');
}
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-chatui-'));
  try {
    profiles.register({ userData: tmp, isTest: true, handle() {}, notify() {} }); await profiles.init(tmp); settings.init(tmp);
    const P = profiles.fallback(), handlers = {};
    layout.register({ handle: (name, fn, from) => { assert.equal(from, 'chat'); handlers[name] = fn; } });
    const call = (payload, profile = P) => handlers['chat:layout'](payload, { profile });
    assert.deepEqual(call({}).value, layout.DEFAULTS);
    for (const value of [null, [], {}, { width: '252', open: true }, { width: 199, open: true }, { width: 421, open: true }, { width: 252.5, open: true }, { width: NaN, open: true }, { width: 252, open: 1 }, { width: 252, open: true, profile: 'other' }]) {
      assert.equal(call({ value }).error, 'bad-input'); assert.equal(settings.of(P).set('chatLayout', value).error, 'bad-input');
    }
    assert.equal(call({ other: 1 }).error, 'bad-input');
    assert.equal(call({ value: { width: 420, open: false } }).ok, true);
    assert.deepEqual(settings.create({ profile: P, userData: P.dir }).get('chatLayout'), { width: 420, open: false }, 'disk reload retains state');
    const made = await profiles.create({ name: 'Other' }), B = profiles.get(made.id);
    assert.deepEqual(call({}, B).value, layout.DEFAULTS, 'profiles do not share layout');
    const file = path.join(P.dir, 'settings.json'), before = fs.readFileSync(file, 'utf8'), Pi = profiles.ephemeral(P);
    assert.equal(call({ value: { width: 200, open: true } }, Pi).ok, true);
    assert.equal(fs.readFileSync(file, 'utf8'), before); assert.equal(fs.existsSync(Pi.dir), false); profiles.dropEphemeral(Pi);
    const row = require('../shortcuts').rows[0]; settings.of(P).set('shortcuts', { [row.id]: 'CmdOrCtrl+Alt+S' }); assert.equal(call({}).shortcut, false);
    symbols.addMasks(require('../data/voice-symbols.json'));
    const markup = symbols.symbol('voice-wave', 'currentColor'), dots = symbols.dots('voice-wave');
    assert.equal(new Set(dots.map(d => d[0])).size, 5); assert.ok(new Set([...new Set(dots.map(d => d[0]))].map(x => dots.filter(d => d[0] === x).length)).size >= 3);
    assert.match(markup, /fill="currentColor"/); assert.ok(!/<path|<use/.test(markup));
    await renderer(); newDraft();
    console.log('w6 chatui self-check ok · menus, focus, drag/cancel/reset, shortcuts, profile/private persistence and waveform');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
