// Real shell/voice/chat renderer code with a small DOM; no Electron or provider calls.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const read = name => fs.readFileSync(require.resolve(name), 'utf8');
function omnibox() {
  const nodes = new Map(), node = () => ({ value: '', classList: { toggle() {} }, setAttribute() {}, append() {}, replaceChildren() {}, querySelector: () => ({ setAttribute() {} }) });
  const $ = id => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  const cmd = node(), document = { activeElement: null };
  const context = vm.createContext({ $, cmd, document, window: {}, URL, el: node, term: node(), urlView: node(),
    active: () => context.tab, tab: { id: 1, url: 'dot://chat' }, reloadBtn: node(), bar: node(), spaceBtn: node(),
    blockedBtn: node(), pipBtn: node(), zoomBtn: node(), spaceLabel: 'Home', space: 'home', labelOf: s => s,
    shieldTab: null, shieldMenu: { hidden: true }, closeShield() {}, closeSuggest() { context.suggestionsClosed++; }, closeMenu() {}, suggestionsClosed: 0 });
  const source = read('../shell/shell');
  vm.runInContext(source.slice(source.indexOf('let shown ='), source.indexOf("$('#back').onclick")), context);
  const render = () => vm.runInContext('renderNav()', context);
  render(); assert.equal(cmd.value, 'dot://chat');
  document.activeElement = cmd;
  cmd.value = 'unfinished edit'; context.tab.loading = true; render();
  assert.equal(cmd.value, 'unfinished edit', 'loading the same tab must not clobber an edit');
  for (const tab of [{ id: 2, url: 'dot://docs/1234567890abcdef' }, { id: 3, url: 'https://research.test/desk' }, { id: 1, url: 'dot://chat' }, { id: 4, url: 'dot://home', isHome: true }]) {
    cmd.value = 'another tab’s address'; context.tab = tab; render();
    assert.equal(cmd.value, tab.isHome ? '' : tab.url, 'switching tabs updates the bar even while it retains focus');
  }
  context.tab = { id: 5, url: 'https://a.test/' }; render();
  cmd.value = 'draft'; context.tab.url = 'https://b.test/'; render();
  assert.equal(cmd.value, 'draft', 'same-tab navigation protects an in-progress edit');
  document.activeElement = null; render(); assert.equal(cmd.value, 'https://b.test/');
  assert.ok(context.suggestionsClosed >= 6, 'suggestions belonging to the previous tab close');
}
async function chatMenus() {
  const ids = new Map(), docEvents = {}, winEvents = {}, apiEvents = {};
  class Node {
    constructor() { this.children = []; this.attrs = {}; this.dataset = {}; this.hidden = false; this.value = ''; this.classList = { toggle() {}, remove() {} }; }
    set id(id) { ids.set(id, this); } setAttribute(k, v) { this.attrs[k] = v; }
    before() {} after() {} append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    focus() { document.activeElement = this; } contains(n) { return n === this || this.children.some(c => c.contains(n)); }
    querySelectorAll() { return this.children.filter(c => c.dataset.engine); }
    querySelector() { return this.querySelectorAll().find(c => c.attrs['aria-checked'] === 'true'); }
  }
  const $ = id => { if (!ids.has(id)) ids.set(id, new Node()); return ids.get(id); };
  const document = { hidden: false, body: new Node(), getElementById: $, createElement: () => new Node(), addEventListener: (key, fn) => docEvents[key] = fn };
  const legacy = { active: () => false, stop() {} };
  const window = { dotMedia: { capabilities: async () => ({ stt: true, symbols: {} }), stop() {} },
    dotChat: { on: (key, fn) => apiEvents[key] = fn, voiceState: async () => ({ settings: { voiceEngine: 'standard' } }) },
    DotVoice: { createAudio: () => legacy }, dotPanelPresets: { addMasks() {}, symbol: () => '' }, addEventListener: (key, fn) => winEvents[key] = fn };
  const context = vm.createContext({ window, document, setTimeout, clearTimeout, clearInterval });
  vm.runInContext(read('../pages/chat-voice-host'), context);
  const host = window.DotVoiceHost.install({ legacy, state() {}, status() {} }); await host.ready;
  const open = () => { $('voiceEngineButton').onclick(); assert.equal($('voiceEngineMenu').hidden, false); };
  const closed = () => { assert.equal($('voiceEngineMenu').hidden, true); assert.equal($('voiceEngineButton').attrs['aria-expanded'], 'false'); };
  open(); host.stop(); closed();
  open(); $('voiceEngineMenu').onkeydown({ key: 'Escape', stopPropagation() {} }); closed();
  open(); document.hidden = true; docEvents.visibilitychange(); closed(); document.hidden = false;
  open(); apiEvents['voice:closed'](); closed();
  open(); winEvents.pagehide(); closed();
  const source = read('../pages/chat');
  let mentionsClosed = 0, historyClosed = 0;
  Object.assign(context, { $, voice: host, api: { get: async id => ({ ok: true, chat: { id, title: 'Next', messages: [] } }), closeConsent() {} },
    viewer: { bind: async () => true, hasDocs: () => false }, S: { chatId: 'aaaaaaaaaaaaaaaa' }, selection: null,
    mention: { close: () => mentionsClosed++, reset() {} }, chatList: { closeMenu: () => historyClosed++ },
    closeMenu() { $('modelMenu').hidden = true; }, status() {}, call: p => p, renderSelection() {}, dashboardContext() {}, setBg() {}, setBusy() {},
    renderLog() {}, renderList() {}, closeSide() {}, autosize() {}, ctxTimer: null, loadModels() {} });
  vm.runInContext(source.slice(source.indexOf('function closeChatMenus()'), source.indexOf('// Owner-picked content')), context);
  vm.runInContext(source.slice(source.indexOf('async function openChat('), source.indexOf('// ---------- the model button')), context);
  for (const action of ["openChat('bbbbbbbbbbbbbbbb')", 'newChat()']) {
    open(); $('modelMenu').hidden = $('attachmentMenu').hidden = false;
    await vm.runInContext(action, context); closed();
    assert.equal($('modelMenu').hidden, true); assert.equal($('attachmentMenu').hidden, true);
    assert.equal($('addAttachment').attrs['aria-expanded'], 'false');
  }
  assert.equal(mentionsClosed, 2); assert.equal(historyClosed, 2);
}
(async () => { omnibox(); await chatMenus(); console.log('w9 shot regressions ok · focused omnibox switches and reused Chat menus'); })().catch(e => { console.error(e); process.exitCode = 1; });
