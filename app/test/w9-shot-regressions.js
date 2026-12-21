// Real shell/voice/chat renderer code with a small DOM; no Electron or provider calls.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const read = name => fs.readFileSync(require.resolve(name), 'utf8');
function omnibox() {
  const nodes = new Map(), node = () => ({ value: '', classList: { toggle() {} }, setAttribute() {}, append() {}, replaceChildren() {}, querySelector: () => ({ setAttribute() {} }) });
  const $ = id => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  const cmd = node(), document = { activeElement: null };
  const context = vm.createContext({ $, cmd, document, window: {}, URL, isRail: false, floating: () => false, dismissAddress() {}, el: node, term: node(), urlView: node(),
    shortcutText: text => require("../shortcuts").display(text, "darwin"),
    active: () => context.tab, tab: { id: 1, url: 'epoch://chat' }, reloadBtn: node(), bar: node(), spaceBtn: node(), spaceHome: node(),
    blockedBtn: node(), pipBtn: node(), zoomBtn: node(), spaceLabel: 'Home', space: 'home', labelOf: s => s,
    shieldTab: null, shieldMenu: { hidden: true }, closeShield() {}, closeSuggest() { context.suggestionsClosed++; }, closeMenu() {}, suggestionsClosed: 0 });
  const source = read('../shell/shell');
  vm.runInContext(source.slice(source.indexOf('let shown ='), source.indexOf("$('#back').onclick")), context);
  const render = () => vm.runInContext('renderNav()', context);
  render(); assert.equal(cmd.value, 'epoch://chat');
  document.activeElement = cmd;
  cmd.value = 'unfinished edit'; context.tab.loading = true; render();
  assert.equal(cmd.value, 'unfinished edit', 'loading the same tab must not clobber an edit');
  for (const tab of [{ id: 2, url: 'epoch://docs/1234567890abcdef' }, { id: 3, url: 'https://research.test/desk' }, { id: 1, url: 'epoch://chat' }, { id: 4, url: 'epoch://home', isHome: true }]) {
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
  const window = { epochMedia: { capabilities: async () => ({ stt: true, symbols: {} }), stop() {} },
    epochChat: { on: (key, fn) => apiEvents[key] = fn, voiceState: async () => ({ settings: { voiceEngine: 'standard' } }) },
    EpochVoice: { createAudio: () => legacy }, epochPanelPresets: { addMasks() {}, symbol: () => '' }, addEventListener: (key, fn) => winEvents[key] = fn };
  const context = vm.createContext({ window, document, setTimeout, clearTimeout, clearInterval });
  vm.runInContext(read('../pages/chat-voice-host'), context);
  const host = window.EpochVoiceHost.install({ legacy, state() {}, status() {} }); await host.ready;
  const open = () => { $('voiceEngineButton').onclick(); assert.equal($('voiceEngineMenu').hidden, false); };
  const closed = () => { assert.equal($('voiceEngineMenu').hidden, true); assert.equal($('voiceEngineButton').attrs['aria-expanded'], 'false'); };
  open(); host.stop(); closed();
  open(); $('voiceEngineMenu').onkeydown({ key: 'Escape', stopPropagation() {} }); closed();
  open(); document.hidden = true; docEvents.visibilitychange(); closed(); document.hidden = false;
  open(); apiEvents['voice:closed'](); closed();
  open(); winEvents.pagehide(); closed();
  const source = read('../pages/chat');
  let mentionsClosed = 0, historyClosed = 0, attachmentsCancelled = 0;
  Object.assign(context, { $, voice: host, api: { get: async id => ({ ok: true, chat: { id, title: 'Next', messages: [] } }), closeConsent() {} },
    viewer: { bind: async () => true, hasDocs: () => false }, S: { chatId: 'aaaaaaaaaaaaaaaa' }, selection: null,
    mention: { close: () => mentionsClosed++, take: () => [], reset() {} }, chatList: { closeMenu: () => historyClosed++ },
    closeMenu() { $('modelMenu').hidden = true; }, status() {}, call: p => p, renderSelection() {}, dashboardContext() {}, setBg() {}, setBusy() {},
    renderLog() {}, renderList() {}, closeSide() {}, autosize() {}, ctxTimer: null, loadModels() {} });
  vm.runInContext(source.slice(source.indexOf('function closeChatMenus()'), source.indexOf('// Owner-picked content')), context);
  Object.assign(context, { startingChat:null, previewContext() {}, cancelAttachment() { attachmentsCancelled++; } });
  vm.runInContext(source.slice(source.indexOf('const drafts = new Map()'), source.indexOf('// ---------- the model button')), context);
  for (const action of ["openChat('bbbbbbbbbbbbbbbb')", 'newChat()']) {
    open(); $('modelMenu').hidden = $('attachmentMenu').hidden = false;
    await vm.runInContext(action, context); closed();
    assert.equal($('modelMenu').hidden, true); assert.equal($('attachmentMenu').hidden, true);
    assert.equal($('addAttachment').attrs['aria-expanded'], 'false');
  }
  assert.equal(mentionsClosed, 2); assert.equal(historyClosed, 2); assert.equal(attachmentsCancelled, 2);
}
async function homeFixtures() {
  const P = { id: 'shot' }, other = { id: 'other' };
  const states = new Map([[P.id, { theme: 'dotted', pinned: 'kinetic', shuffle: false }], [other.id, { theme: 'dotted' }]]);
  const plugins = { data: { background: 'hk-street' }, configure(patch) { Object.assign(this.data, patch); } };
  const themes = {
    of: p => ({ get state() { return { ...states.get(p.id) }; } }),
    usesHost: p => states.get(p.id).theme === 'dotted',
    backgroundId: p => states.get(p.id).theme === 'city' ? 'road' : null,
    configure(p, patch) { Object.assign(states.get(p.id), patch); }
  };
  const context = { module: { exports: {} }, require: name => name === '../home-themes' ? themes : name === '../plugins' ? { of: () => plugins } : name === '../paths' ? { PAGES_DIR: '/fixture/pages' } : require(name) };
  vm.runInNewContext(read('./home-harness'), context);
  const { homeReady, withCity } = context.module.exports;
  let url = 'about:blank', loading = false, destroyed = false;
  const page = { document: { readyState: 'complete', querySelector: () => null }, window: {} };
  const wc = { getURL: () => url, isLoading: () => loading, isDestroyed: () => destroyed,
    executeJavaScript: code => Promise.resolve(vm.runInNewContext(code, page)) };
  assert.equal(await homeReady(wc, P), false, 'idle about:blank is not Home');
  url = 'dot-plugin://road/__epoch_home__.html?embed=1';
  assert.equal(await homeReady(wc, P), false, 'a stale City renderer is not the selected Dotted Home');
  url = 'file:///fixture/pages/start.html';
  assert.equal(await homeReady(wc, P), false, 'wait for the Dotted host');
  page.window.__frameReady = true;
  assert.equal(await homeReady(wc, P), true, 'Dotted frame readiness');
  page.window.__frameReady = false; page.document.querySelector = selector => selector === '[data-dotted-clock]' ? {} : null;
  assert.equal(await homeReady(wc, P), true, 'Dotted HTML marker also admits hidden Home');
  loading = true; assert.equal(await homeReady(wc, P), false); loading = false;
  destroyed = true; assert.equal(await homeReady(wc, P), false); destroyed = false;
  page.document.readyState = 'loading'; assert.equal(await homeReady(wc, P), false); page.document.readyState = 'complete';
  const original = themes.backgroundId, saved = { ...states.get(P.id) };
  const exercise = async () => {
    assert.equal(states.get(P.id).theme, 'city');
    assert.equal(themes.backgroundId(P), 'road');
    assert.equal(themes.backgroundId(other), null, 'other profiles keep Dotted');
    assert.equal(await homeReady(wc, P), false, 'wait past the old Dotted renderer');
    url = 'dot-plugin://road/__epoch_home__.html?embed=1';
    assert.equal(await homeReady(wc, P), false, 'Road needs its scene bridge');
    page.dotState = page.dotRun = () => {};
    assert.equal(await homeReady(wc, P), true);
    plugins.configure({ background: 'hk-street' });
    assert.equal(await homeReady(wc, P), false, 'wait for the newly selected plugin');
    url = 'dot-plugin://hk-street/__epoch_home__.html?embed=1';
    delete page.dotState; delete page.dotRun;
    page.epochState = page.epochRun = () => {};
    assert.equal(await homeReady(wc, P), true);
    return 7;
  };
  assert.equal(await withCity(P, exercise), 7);
  assert.deepEqual(states.get(P.id), saved); assert.equal(plugins.data.background, 'hk-street'); assert.equal(themes.backgroundId, original);
  await assert.rejects(withCity(P, async () => { plugins.configure({ background: 'fixture-art' }); throw Error('scene failed'); }), /scene failed/);
  assert.deepEqual(states.get(P.id), saved); assert.equal(plugins.data.background, 'hk-street'); assert.equal(themes.backgroundId, original);
}
function inventory() {
  const { checkInventory, DEFAULT_SHOT_CHUNKS, FULL_PASS_SPECS, parseChunk, shotChunks } = require('../shot');
  const files = Array.from({ length: 535 }, (_, i) => (i < 530 ? '1280x800-' : '1440x900-') + i + '.png');
  checkInventory(files);
  assert.throws(() => checkInventory(files.slice(1)), /captured 534/);
  assert.throws(() => checkInventory([...files, '1280x800-extra.png']), /captured 536/);
  assert.throws(() => checkInventory([...files.slice(1), files[1]]), /534 distinct names/);
  assert.throws(() => checkInventory([...files.slice(1), '1440x900-extra.png']), /1280x800, captured 529/);
  assert.equal(parseChunk(''), null);
  assert.deepEqual(parseChunk('1/4'), { index: 0, total: 4 });
  assert.throws(() => parseChunk('0/4'));
  assert.throws(() => parseChunk('5/4'));
  const chunks = shotChunks(DEFAULT_SHOT_CHUNKS);
  assert.equal(chunks.length, DEFAULT_SHOT_CHUNKS);
  assert.ok(chunks.every(c => c.passes.length > 0));
  assert.deepEqual(chunks.flatMap(c => c.passes), FULL_PASS_SPECS.map(x => x[0]));
}
async function chatDraftAndContextRaces() {
  const source = read('../pages/chat');
  const nodes = new Map();
  const node = () => ({ value: '', hidden: true, children: [], replaceChildren(...xs) { this.children = xs; }, append(...xs) { this.children.push(...xs); }, focus() {} });
  const $ = id => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  let activeConsent = null, tokens = [], statuses = [], pendingCtx = [], scheduled = null;
  const context = vm.createContext({
    $,
    setTimeout: fn => { scheduled = fn; return 1; },
    clearTimeout: () => { scheduled = null; },
    S: { chatId: 'chatA', nonce: '', live: null, busy: false, tasks: [{ id: 't1', returnTo: 'chat', review: false }] },
    startingChat: null, selection: null, attachmentJob: null,
    dictationCapture: null, dictationStarting: false, voice: { active: () => false },
    activeReply: () => activeConsent,
    status: msg => statuses.push(msg),
    mention: { take: () => tokens.slice(), reset: next => { tokens = (next || []).slice(); }, payload: () => tokens.slice() },
    cancelAttachment() {}, renderSelection() {}, autosize() {},
    el: (_tag, _cls, text) => ({ text, append() {} }),
    call: p => p,
    api: { context: (text, payload) => new Promise(resolve => pendingCtx.push({ text, payload, resolve })) }
  });
  vm.runInContext(source.slice(source.indexOf('let ctxTimer = 0;'), source.indexOf('// ---------- send / stop ----------')), context);
  vm.runInContext(source.slice(source.indexOf('const drafts = new Map()'), source.indexOf('async function openChat(')), context);

  $('input').value = 'Draft A'; tokens = [{ kind: 'tab', id: 2 }];
  vm.runInContext('switchComposer("chatB")', context);
  assert.equal($('input').value, ''); assert.deepEqual(tokens, []);
  context.S.chatId = 'chatB';
  vm.runInContext('returnText("chatA", "Returned to A")', context);
  assert.equal($('input').value, '', 'returned text for another chat must not enter the active composer');
  vm.runInContext('switchComposer("chatA")', context);
  context.S.chatId = 'chatA';
  assert.equal($('input').value, 'Returned to A\nDraft A');
  assert.deepEqual(tokens, [{ kind: 'tab', id: 2 }]);

  activeConsent = { consentCards: [{ answer: null }] };
  assert.equal(vm.runInContext('canReturnTo({ taskId: "t1" })', context), false, 'unanswered consent blocks switching back');
  activeConsent = null; context.selection = { text: 'crop' };
  assert.equal(vm.runInContext('canReturnTo({ taskId: "t1" })', context), false, 'pending selection blocks switching back');
  context.selection = null;
  assert.equal(vm.runInContext('canReturnTo({ taskId: "t1" })', context), true);

  $('input').value = '@page summarize';
  vm.runInContext('previewContext()', context);
  assert.ok(scheduled, 'context preview schedules a lookup');
  const firstLookup = scheduled();
  assert.equal(pendingCtx.length, 1);
  vm.runInContext('switchComposer("chatB")', context);
  context.S.chatId = 'chatB';
  pendingCtx.shift().resolve({ ok: true, refs: [{ ref: 'page', ok: true, title: 'Stale page', host: 'example.test' }] });
  await firstLookup;
  assert.equal($('attach').hidden, true, 'stale @page context from previous chat never renders');

  $('input').value = '@tab 1 check';
  vm.runInContext('previewContext()', context);
  assert.ok(scheduled, 'context preview schedules a second lookup');
  const secondLookup = scheduled();
  assert.equal(pendingCtx.length, 1);
  $('input').value = 'edited without mention';
  pendingCtx.shift().resolve({ ok: true, refs: [{ ref: 'tab 1', ok: true, title: 'Stale tab' }] });
  await secondLookup;
  assert.equal($('attach').hidden, true, 'stale @tab context after draft edit never renders');
}
(async () => { inventory(); omnibox(); await chatMenus(); await homeFixtures(); await chatDraftAndContextRaces(); console.log('w9 shot regressions ok · inventory, omnibox, Chat menus, drafts and scoped Home fixtures'); })().catch(e => { console.error(e); process.exitCode = 1; });
