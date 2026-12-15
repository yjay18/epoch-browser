// Production viewer/editor and tab manager; teardown deliberately emits no beforeunload.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), { EventEmitter } = require('node:events');
class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.value = ''; this.dataset = {}; this.style = { setProperty() {} }; this.classList = { add() {}, remove() {}, contains() { return false; }, toggle() {} }; }
  append(...kids) { this.children.push(...kids); } before() {} replaceChildren(...kids) { this.children = kids; }
  querySelector() { return null; }
  setAttribute() {} addEventListener() {} focus() {} remove() { this.removed = true; } contains() { return false; }
}
module.exports = async () => {
  const docs = require('../docs'), store = docs.create({ incognito: true }), d = store.add({ title: 'Pane', markdown: 'Before' });
  const elements = { app: new Node('main'), newTop: new Node('button') }, events = {}, timers = new Map();
  const document = { body: new Node('body'), createElement: tag => new Node(tag), getElementById: id => elements[id] };
  const window = { EpochChatMarkdown: { render: textContent => ({ textContent }) }, addEventListener() {} };
  const context = vm.createContext({ window, document, URL, Event: class {}, dispatchEvent() {}, addEventListener() {}, ResizeObserver: class { observe() {} },
    setTimeout: fn => { const id = {}; timers.set(id, fn); return id; }, clearTimeout: id => timers.delete(id) });
  const run = file => vm.runInContext(fs.readFileSync(require.resolve(file), 'utf8'), context);
  const api = {
    list: async () => ({ ok: true, docs: store.list() }), get: async id => ({ ok: true, doc: store.get(id) }), onChange: () => () => {},
    lock: async (id, dirty) => { store.lock(id, window, dirty); return { ok: true }; },
    update: async p => { try { return { ok: true, doc: store.update(p.id, { title: p.title, markdown: p.markdown }, 'owner', p.expected) }; } catch (e) { return { ok: false, message: e.message }; } }
  };
  require('./docs-editor-fixture')(window); window.epochDocs = api; run('../pages/docs'); run('../pages/chat-viewer');
  let bound = null, release, delay, rejectBind = false;
  const chatId = 'aaaaaaaaaaaaaaaa', pages = [{ id: -1, docId: d.id, title: d.title }];
  let hostRoot; const mount = window.EpochDocs.mount;
  window.EpochDocs.mount = (...args) => { hostRoot = args[0]; return mount(...args); };
  const viewer = window.EpochChatViewer.install({ api: { on: (key, fn) => events[key] = fn, viewer: async p => {
    if (p.action !== 'bind') return { ok: true };
    if (rejectBind) return { ok: false, message: 'Bind failed' };
    bound = p.chatId; return { ok: true, chatId: bound, pages: bound ? pages : [], active: -1, open: !!bound, ratio: .5 };
  } }, status() {} });
  await viewer.bind(chatId); await Promise.resolve();
  let editor = hostRoot.children[2];
  const type = (text, name = 'Pane') => { const [, title, editor] = hostRoot.children; title.value = name; title.oninput(); editor.textContent = text; editor.oninput(); };
  const update = api.update;
  api.update = async p => { if (delay) await delay; return update(p); };
  // 156: an empty title saves as Untitled instead of failing every save
  type('Titled by default', ''); await hostRoot.children[1].onblur();
  a.equal(store.get(d.id).title, 'Untitled'); a.equal(store.get(d.id).markdown, 'Titled by default');
  type('Recoverable buffer', 'x'.repeat(201));
  // Exercise the actual New chat/openChat callers as well as viewer.bind.
  const source = fs.readFileSync(require.resolve('../pages/chat'), 'utf8');
  const S = { chatId, messages: [] }, fields = new Map();
  Object.assign(context, { viewer, S, api: { get: async id => ({ ok: true, chat: { id, messages: [], title: 'Other' } }), closeConsent() {} },
    $: id => { if (!fields.has(id)) fields.set(id, new Node('div')); return fields.get(id); },
    call: x => x, voice: { stop() {} }, selection: null, renderSelection() {}, dashboardContext() {}, setBg() {}, setBusy() {},
    renderLog() {}, renderList() {}, closeSide() {}, closeChatMenus() {}, status() {}, autosize() {}, ctxTimer: null, loadModels() {}, mention: null });
  let cancelledAttachments=0;
  Object.assign(context, { startingChat:null, attachmentJob:null, previewContext() {},
    cancelAttachment() { context.attachmentJob = null; cancelledAttachments++; } });
  vm.runInContext(source.slice(source.indexOf('const drafts = new Map()'), source.indexOf('// ----------', source.indexOf('function newChat('))), context);
  await vm.runInContext('newChat()', context);
  a.equal(S.chatId, chatId, 'failed New chat keeps the conversation'); a.equal(bound, chatId); a.equal(hostRoot.hidden, false, 'failed switch keeps recovery controls visible'); a.equal((editor.contentEditable === 'false'), false);
  await vm.runInContext("openChat('bbbbbbbbbbbbbbbb')", context);
  a.equal(S.chatId, chatId, 'failed conversation selection keeps the conversation'); a.equal(hostRoot.hidden, false);
  // Expand must hear the actual renderer reject B before moving its research out of the strip.
  const main = fs.readFileSync(require.resolve('../chat-store'), 'utf8');
  const expandSource = main.slice(main.indexOf('  const moveArgs ='), main.indexOf('  /** The full chat tab\'s way back:'));
  const showSource = source.slice(source.indexOf("    if (d.kind === 'show'"), source.indexOf("    if (d.kind === 'mode'"));
  let moved = 0, showPending;
  const wc = Object.assign(new EventEmitter(), { isDestroyed: () => false, isLoading: () => false, getURL: () => 'epoch://chat',
    send: (_channel, d) => { context.d = d; showPending = vm.runInContext('(async () => {' + showSource + '})()', context); },
    executeJavaScript: code => Promise.resolve(vm.runInContext(code, context)) });
  const W = { tabs: { openChat: () => 10, wcOf: () => wc } };
  const expand = vm.runInNewContext('(function(){' + expandSource + '; return expand; })()', {
    AbortController, MAX_TEXT: 16000, idArg: v => v, find: () => true, bad: message => ({ ok: false, message }), prof: {},
    require: name => name === './contents-wait' ? require('../contents-wait') : ({ shownIn: () => null, expand: async () => { moved++; return 1; } })
  });
  const blocked = await expand({ chatId: 'bbbbbbbbbbbbbbbb', draft: 'B draft' }, W);
  await showPending;
  a.equal(blocked.ok, false, 'Expand reports a rejected Docs save'); a.equal(moved, 0, 'B research stays in the strip');
  a.equal(S.chatId, chatId); a.equal(bound, chatId); a.equal(hostRoot.hidden, false); a.equal((editor.contentEditable === 'false'), false);
  type('Saved for Expand'); delay = new Promise(r => release = r);
  const expanding = expand({ chatId: 'bbbbbbbbbbbbbbbb', draft: 'B draft' }, W);
  await new Promise(resolve => setImmediate(resolve));
  a.equal(cancelledAttachments,0,'a rejected or pending Docs save keeps the attachment');
  a.equal(moved, 0, 'research stays in the strip while the Docs save is pending'); a.equal(S.chatId, chatId); a.equal((editor.contentEditable === 'false'), true);
  release(); delay = null;
  const expanded = await expanding; await showPending;
  a.equal(cancelledAttachments,1,'only a completed switch can retire the previous attachment');
  a.equal(expanded.ok, true); a.equal(moved, 1); a.equal(S.chatId, 'bbbbbbbbbbbbbbbb'); a.equal(fields.get('input').value, 'B draft');
  await vm.runInContext('openChat("' + chatId + '")', context); await Promise.resolve(); editor = hostRoot.children[2];
  type('Saved on switch'); delay = new Promise(r => release = r);
  const switching = vm.runInContext('newChat()', context);
  a.equal((editor.contentEditable === 'false'), true, 'switch freezes outgoing input before awaiting IPC'); a.equal(S.chatId, chatId); a.equal(bound, chatId);
  release(); delay = null; await switching;
  a.equal(S.chatId, null); a.equal(bound, null); a.equal(hostRoot.removed, true); a.equal(store.get(d.id).markdown, 'Saved on switch'); a.equal(store.editing(d.id), false);
  await viewer.bind(chatId); await Promise.resolve(); type('Bind retry'); rejectBind = true;
  a.equal(await viewer.bind(null), false); a.equal(hostRoot.hidden, false); a.equal((hostRoot.children[2].contentEditable === 'false'), false);
  rejectBind = false; await viewer.bind(null);
  // viewer2's show-new event waits for the Docs save before inserting the dock's draft.
  const showNew = source.slice(source.indexOf("    if (d.kind === 'show-new')"), source.indexOf("    if (d.kind === 'mode'"));
  context.d = { kind: 'show-new', draft: 'Carried draft' };
  await viewer.bind(chatId); S.chatId = chatId; fields.get('input').value = '';
  await Promise.resolve(); type('Unsaved', 'x'.repeat(201));
  await vm.runInContext('(async () => {' + showNew + '})()', context);
  a.equal(S.chatId, chatId); a.equal(fields.get('input').value, '', 'failed switch does not insert a foreign draft');
  type('Saved with draft'); delay = new Promise(r => release = r);
  const showing = vm.runInContext('(async () => {' + showNew + '})()', context);
  a.equal(fields.get('input').value, ''); release(); delay = null; await showing;
  a.equal(S.chatId, null); a.equal(fields.get('input').value, 'Carried draft');
  context.viewer = window.EpochChatViewer.install({ api: {}, dock: true });
  S.chatId = chatId; fields.get('input').value = 'Dock draft';
  a.equal(await vm.runInContext('newChat()', context), true); a.equal(S.chatId, null); a.equal(fields.get('input').value, '');

  // New chat followed immediately by draft/send is also used by the command and screenshot flows.
  const sendSource = source.slice(source.indexOf('async function send()'), source.indexOf('async function stop()'));
  const sent = [];
  Object.assign(context, { currentModel: () => S.model, status() {}, loadList() {},
    api: { closeConsent() {}, send: (text, options) => { sent.push({ text, options }); return new Promise(() => {}); } },
    setBusy: on => { S.busy = on; context.$('stop').hidden = !on; },
    dashboardContext: id => { S.dashboardId = id; }, setBg: on => { context.$('bg').checked = on; } });
  elements.lab = context.$('lab');
  vm.runInContext(sendSource, context);
  for (const dock of [true, false]) {
    let finishBind;
    context.viewer = dock ? window.EpochChatViewer.install({ api: {}, dock: true }) : {
      hasDocs: () => false, bind: () => new Promise(resolve => { finishBind = resolve; })
    };
    S.chatId = chatId; S.messages = [{ role: 'assistant', text: 'Previous answer' }];
    S.live = { chatId, messageId: 'old-reply' }; S.busy = true; S.continueFrom = chatId; S.dashboardId = 'previous-dashboard';
    context.selection = { id: 'old-image' };
    context.attachmentJob = { kind:'file', request:1 };
    let attached = true;
    context.mention = { take: () => attached ? ['old-doc'] : [], reset: () => { attached = false; }, payload: () => attached ? { docs: ['old-doc'] } : {} };
    context.$('bg').checked = true;
    fields.get('input').value = 'Old draft';
    const fresh = vm.runInContext('newChat()', context);
    a.equal(context.attachmentJob, null, 'the previous file cannot hold up an immediate send in the new chat');
    a.equal(S.chatId, null, 'New chat clears the previous wire synchronously, even while the viewer bind is pending');
    a.equal(S.messages.length, 0); a.equal(S.live, null); a.equal(S.busy, false); a.equal(S.continueFrom, undefined);
    a.equal(fields.get('bg').checked, false);
    const beforeSend = sent.length;
    vm.runInContext("S.provider='custom';S.model='fixture';$('bg').checked=true;$('lab').checked=true;$('input').value='Fresh request';send();true", context);
    a.equal(sent.length, beforeSend + 1);
    a.equal(sent.at(-1).text, 'Fresh request');
    a.equal(sent.at(-1).options.chatId, undefined); a.equal(sent.at(-1).options.continueFrom, undefined);
    a.equal(sent.at(-1).options.dashboardId, undefined); a.equal(sent.at(-1).options.selectionId, undefined); a.equal(sent.at(-1).options.docs, undefined);
    a.equal(sent.at(-1).options.background, true); a.equal(sent.at(-1).options.lab, true);
    a.equal(S.busy, true); a.equal(fields.get('stop').hidden, false, 'the new send keeps Stop available');
    a.equal(fields.get('input').value, '', 'the field is ready for steering during the send');
    a.equal(context.startingChat.text, 'Fresh request');
    fields.get('input').value = 'New steer draft';
    finishBind?.(true); a.equal(await fresh, true);
    a.equal(fields.get('input').value, 'New steer draft', 'a late bind cannot erase a newer draft'); a.equal(S.busy, true);
    a.equal(fields.get('bg').checked, true); a.equal(fields.get('lab').checked, true);
  }
  // Expand still waits for a real bind acknowledgement even when no Docs need saving.
  let finishBind;
  context.viewer = { hasDocs: () => false, bind: () => new Promise(resolve => { finishBind = resolve; }) };
  S.chatId = chatId;
  let showResult;
  const show = vm.runInContext("window.epochShowChat({chatId:null,draft:'Expanded draft'})", context).then(ok => { showResult = ok; });
  await Promise.resolve(); a.equal(showResult, undefined); a.equal(fields.get('input').value, '');
  finishBind(false); await show;
  a.equal(showResult, false, 'a rejected viewer bind is not reported as a successful Expand');
  a.equal(fields.get('input').value, '', 'a rejected Expand does not insert its draft');
  context.viewer = window.EpochChatViewer.install({ api: {}, dock: true });

  let seq = 0;
  class Contents extends EventEmitter {
    constructor() { super(); this.id = ++seq; this.url = ''; this.mainFrame = {}; this.navigationHistory = { canGoBack: () => false, canGoForward: () => false }; }
    isDestroyed() { return !!this.destroyed; } getURL() { return this.url; } getTitle() { return ''; } isLoading() { return !!this.loading; }
    isAudioMuted() { return false; } getZoomFactor() { return 1; } setWindowOpenHandler() {} focus() {} send() {}
    loadURL(url) { this.url = url; return Promise.resolve(); } loadFile(file) { return this.loadURL(require('node:url').pathToFileURL(file).href); }
    reload() { this.reloads = (this.reloads || 0) + 1; }
    close() { this.destroyed = true; this.emit('destroyed'); }
    executeJavaScript(code) { return Promise.resolve(vm.runInContext(code, context)); }
  }
  class View {
    constructor() { this.webContents = new Contents(); }
    setVisible() {} setBounds(b) { this.bounds = b; } getBounds() { return this.bounds; } setBackgroundColor() {}
  }
  const electron = require.resolve('electron'), previous = require.cache[electron];
  require.cache[electron] = { exports: { WebContentsView: View } };
  const tabs = require('../tabs'), m = tabs.createManager({
    win: { getContentSize: () => [1000, 800], contentView: { addChildView() {}, removeChildView() {} } },
    spaces: { ids: () => ['home'], list: () => [{ id: 'home', name: 'Home' }], has: id => id === 'home', defaultId: () => 'home', sessionFor: () => ({}) },
    barHeight: 81, raiseShell() {}, onActive() {}, onSlash() {}, onChange() {}
  });
  try {
    const web = m.create({ url: 'https://example.test/' }), url = tabs.normalizeInput(docs.link(d.id)).url;
    const other = store.add({ title: 'Other', markdown: '' }), otherTab = m.create({ url: tabs.normalizeInput(docs.link(other.id)).url });
    a.equal(m.navigate(web, url), true); const docTab = m.activeId();
    a.notEqual(docTab, otherTab, 'address navigation must not focus an unrelated doc'); a.equal(m.wcOf(docTab).getURL(), url);
    m.navigate(web, url); a.equal(m.activeId(), docTab, 'same doc focuses its existing tab');
    m.navigate(docTab, tabs.normalizeInput('epoch://docs').url); a.notEqual(m.activeId(), docTab, 'Docs list has its own tab');
    a.equal(m.wcOf(m.activeId()).getURL(), tabs.normalizeInput('epoch://docs').url);
    const chatTab = m.create({ url: tabs.CHAT_URL }); await viewer.bind(chatId); await Promise.resolve();
    const paneEditor = hostRoot.children[2], paneTitle = hostRoot.children[1];
    type('Saved with draft'); delay = new Promise(r => release = r);
    m.close(chatTab);
    a.equal((paneEditor.contentEditable === 'false'), true, 'close freezes Docs while saving');
    a.equal(m.openChat(), chatTab, 'reopen cancels the pending Chat close');
    release(); delay = null; await new Promise(r => setImmediate(r));
    a.equal(m.has(chatTab), true, 'reopened Chat survives the completed save');
    a.equal((paneEditor.contentEditable === 'false'), false, 'cancelled close resumes the real Docs editor');
    a.equal(store.get(d.id).markdown, 'Saved with draft', 'cancelling close still finishes the save');
    paneTitle.value = 'x'.repeat(201); paneTitle.oninput(); paneEditor.textContent = 'Pending close'; paneEditor.oninput();
    m.close(chatTab); await new Promise(r => setImmediate(r));
    a.equal(m.has(chatTab), true, 'the real chat tab close path retains a failed pane save'); a.equal((paneEditor.contentEditable === 'false'), false);
    paneTitle.value = 'Pane'; paneTitle.oninput(); m.close(chatTab); await new Promise(r => setImmediate(r));
    a.equal(m.has(chatTab), false, 'chat closes without depending on beforeunload'); a.equal(store.get(d.id).markdown, 'Pending close'); a.equal(store.get(d.id).revisions.at(-1).markdown, 'Saved with draft');

    // A silent save never closes/reloads the real editor, and subsequent requests can retry.
    const { mock } = require('node:test'), tick = () => new Promise(r => setImmediate(r));
    const reclosed = m.openChat();
    type('Saved after reclose'); delay = new Promise(r => release = r);
    m.close(reclosed); m.openChat(); m.close(reclosed); await tick();
    a.equal((hostRoot.children[2].contentEditable === 'false'), true, '2: cancelled old leaves cannot unfreeze a newer save');
    release(); delay = null; await tick();
    a.equal(m.has(reclosed), false, '2: reopening and reclosing uses a fresh operation');
    for (const failure of ['timeout', 'reload', 'crash']) {
      const id = m.openChat(), wc = m.wcOf(id), before = store.get(d.id).markdown;
      type('Kept after ' + failure); delay = new Promise(r => release = r);
      mock.timers.enable({ apis: ['setTimeout'] });
      try {
        m.close(id); m.reload(id); // Reload must not bypass a pending save either.
        if (failure === 'timeout') mock.timers.tick(15001);
        else wc.emit(failure === 'reload' ? 'did-start-loading' : 'render-process-gone', {}, { reason: 'crashed' });
        await tick();
        a.equal(m.has(id), true, '2: ' + failure + ' retains the Chat and its unsaved Docs');
        a.equal(store.get(d.id).markdown, before, '2: failure never counts as save success');
        a.equal(hostRoot.children[2].textContent, 'Kept after ' + failure);
        a.equal((hostRoot.children[2].contentEditable === 'false'), false, '2: a failed leave resumes editing');
        a.equal(wc.reloads || 0, 0, '2: failed save never runs the queued Reload');
        release(); delay = null; await tick();
        a.equal(m.has(id), true, '2: late save completion cannot revive a timed-out close');
        m.reload(id); await tick(); a.equal(wc.reloads, 1, '2: failed pending state is cleared so Reload can retry');
        m.close(id); await tick(); a.equal(m.has(id), false, '2: a later close can retry');
      } finally { mock.timers.reset(); }
    }
    // Run the Docs suite's actual setup after Chatview requests an asynchronous Chat close.
    const retiring = m.create({ url: tabs.CHAT_URL }), oldWC = m.wcOf(retiring);
    let releaseClose;
    oldWC.executeJavaScript = code => code.includes('resume') ? Promise.resolve(true) : new Promise(resolve => { releaseClose = () => resolve(true); });
    m.close(retiring, { quiet: true });
    a.equal(m.create({ url: tabs.CHAT_URL }), retiring, 'reopening the singleton cancels its pending close');
    const e2e = fs.readFileSync(require.resolve('./e2eW9Docs'), 'utf8');
    const setup = e2e.slice(e2e.indexOf('    // Chat is a singleton'), e2e.indexOf('    script ='));
    a.ok(setup.length > 100);
    const loadURL = Contents.prototype.loadURL;
    let fresh, probes = 0, settled = false;
    Contents.prototype.loadURL = function(url) {
      if (url !== tabs.CHAT_URL) return loadURL.call(this, url);
      fresh = this; this.url = 'about:blank'; this.loading = true;
      this.executeJavaScript = async () => { probes++; a.equal(this.url, tabs.CHAT_URL); a.equal(this.loading, false); return true; };
      return Promise.resolve();
    };
    try {
      const starting = vm.runInNewContext('(async () => { let tab, wc; ' + setup + '; return { tab, wc }; })()', {
        tabs: m, require: name => { a.equal(name, '../tabs'); return tabs; },
        until: async fn => { for (let i = 0; i < 100; i++) { const result = await fn(); if (result) return result; await tick(); } return null; }
      }).then(result => { settled = true; return result; });
      await tick(); a.equal(fresh, undefined, 'Docs waits for the retiring singleton to leave the model');
      releaseClose(); await tick(); await tick();
      a.ok(fresh); a.equal(oldWC.isDestroyed(), true); a.equal(settled, false); a.equal(probes, 0, 'no script runs in the initial about:blank frame');
      fresh.url = tabs.CHAT_URL; await tick(); a.equal(probes, 0, 'a committed but loading Chat is not ready');
      fresh.loading = false;
      const result = await starting;
      a.notEqual(result.tab, retiring); a.equal(result.wc, fresh); a.equal(m.activeId(), result.tab);
    } finally { Contents.prototype.loadURL = loadURL; }
  } finally { m.dispose(); if (previous) require.cache[electron] = previous; else delete require.cache[electron]; }
};
