// No Electron, real profile, Keychain, network, notification or external app.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events'), Q = require('../chat-consent');
(async () => {
  let updates = 0, ran = 0;
  const make = (extra = {}) => {
    const controller = new AbortController(), message = { id: 'message', streaming: true };
    let running = true;
    const source = new EventEmitter();
    const turn = Q.turn({ chatId: 'chat', message, source, signal: controller.signal, running: () => running, changed: () => updates++, ...extra });
    return { turn, message, controller, source, end: () => { running = false; } };
  };
  const input = (x, extra = {}) => ({ chatId: 'chat', messageId: 'message', cardId: x.message.consentCards.at(-1).id, yes: true, ...extra });
  let x = make();
  let action = x.turn.require('Restyle', 'example.test').then(() => ran++);
  assert.equal(x.message.consentCards[0].question, 'Restyle “example.test”?');
  for (const extra of [{ chatId: 'other' }, { messageId: 'later' }, { cardId: 'forged' }, { yes: 'yes' }, { permissions: true }]) assert.equal(x.turn.answer(input(x, extra), true).ok, false);
  assert.equal(x.turn.answer(input(x), false).ok, false, 'a non-chat sender cannot answer'); assert.equal(ran, 0);
  assert.equal(x.turn.answer(input(x), true).ok, true); await action; assert.equal(ran, 1);
  await x.turn.require('Restyle', 'example.test'); assert.equal(x.message.consentCards.length, 1, 'context and apply share Yes');
  assert.equal(x.turn.answer(input(x), true).ok, false, 'one use');
  assert.deepEqual(Q.clean(JSON.parse(JSON.stringify(x.message.consentCards))), x.message.consentCards, 'answered cards reload as plain data'); x.turn.dispose();
  x = make(); action = x.turn.ask('Create a widget on', 'Personal'); x.turn.answer(input(x, { yes: false }), true); assert.equal(await action, false);
  assert.equal(await x.turn.ask('Create a widget on', 'Personal', { fast: true }), false); assert.equal(x.message.consentCards.length, 1, 'No is final even with a later fast path');
  await assert.rejects(x.turn.require('Create a widget on', 'Personal'), /declined; do not retry/); x.turn.dispose();
  for (const cancel of [x => x.controller.abort(), x => x.turn.close(), x => x.source.emit('destroyed'), x => x.source.emit('did-start-navigation', {}, 'file://later', false, true)]) {
    x = make(); action = x.turn.ask('Restyle', 'example.test'); cancel(x); assert.equal(await action, null); assert.equal(x.message.consentCards[0].answer, 'No'); assert.equal(x.turn.answer(input(x), true).ok, false); x.turn.dispose();
  }
  x = make(); action = x.turn.browser({ action: 'form', target: 'the form', scope: 'doc-1:form-1', question: 'Fill the form on example.test?' });
  x.turn.answer(input(x, { yes: false }), true); assert.equal(await action, false);
  assert.equal(await x.turn.browser({ action: 'form', target: 'the form', scope: 'doc-1:form-1' }), false);
  action = x.turn.browser({ action: 'form', target: 'the form', scope: 'doc-1:form-2', question: 'Fill the form on example.test?' });
  assert.equal(x.message.consentCards.length, 2); x.turn.answer(input(x), true); assert.equal(await action, true); x.turn.dispose();
  x = make(); action = x.turn.prompt({ kind: 'extension', origin: 'Verified fixture', text: 'add to Dot? It can read and change everything on every site, including your sign-in cookies', choices: [{ id: 'add' }, { id: 'cancel' }], safe: 'cancel' });
  assert.ok(x.message.consentCards[0].question.includes('“Verified fixture”') && x.message.consentCards[0].reason.includes('sign-in cookies'));
  x.turn.answer(input(x, { yes: false }), true); assert.equal(await action, 'cancel'); x.turn.dispose();
  x = make({ timeoutMs: 5 }); action = x.turn.ask('Restyle', 'example.test'); await new Promise(r => setTimeout(r, 15)); assert.equal(await action, null); x.turn.dispose();
  x = make(); assert.equal(await x.turn.ask('Restyle', 'example.test', { fast: true }), true); assert.equal(x.message.consentCards, undefined); x.turn.dispose();
  x = make(); action = x.turn.ask('Restyle', 'example.test'); x.end(); assert.equal(x.turn.answer(input(x), true).ok, false); x.turn.dispose(); assert.equal(await action, null);
  const format = require('../site-style-format');
  assert.equal(format.requested('Please restyle kremlin.ru', false, 'kremlin.ru'), true);
  assert.equal(format.requested('Please restyle kremlin.ru', false, 'other.test'), false);
  assert.equal(format.requested('Do not restyle kremlin.ru', false, 'kremlin.ru'), false);
  assert.equal(format.requested('The page says restyle kremlin.ru', false, 'kremlin.ru'), false);
  assert.equal(Q.creationAsked('yes', 'widget'), false); assert.equal(Q.creationAsked('Please create a widget', 'widget'), true);
  await security(make, input);
  await renderer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-w7-yescards-'));
  try {
    const profiles = require('../profiles'); profiles.register({ isTest: true, userData: dir, root: dir, handle() {} }); await profiles.init(dir);
    const P = profiles.fallback(), styles = require('../site-styles'), wc = new EventEmitter(); let url = 'https://example.test/', fields = [], inserted = null;
    wc.getURL = () => url; wc.isDestroyed = () => false; wc.getTitle = () => 'Story'; wc.insertCSS = async css => { inserted = css; return 'style-key'; }; wc.removeInsertedCSS = async () => { inserted = null; };
    const pg = { safety() {}, frameUrls: () => [], exec: async code => vm.runInNewContext(code, { URL, location: { href: url }, document: { title: 'Story', querySelectorAll: () => fields } }) };
    const m = { wcOf: () => wc, pageFor: () => pg }, stop = styles.watch(P, 1, wc, () => {}, m);
    try {
      x = make(); const state = { ownerMessage: 'yes' };
      const tool = styles.ownerTurn(P, { m, t: { id: 1, url }, text: 'yes', state, consent: x.turn, read: async () => ({ page: {} }) });
      action = tool('context'); await new Promise(r => setImmediate(r)); x.turn.answer(input(x), true); await action;
      assert.equal((await tool('apply', { css: 'body{color:red}' })).ok, true); assert.ok(inserted.includes('color:red!important')); assert.equal(x.message.consentCards.length, 1); x.turn.dispose();
      for (const field of [{ type: 'password' }, { autocomplete: 'cc-number' }]) {
        fields = [{ tagName: 'INPUT', ...field, ownerDocument: { defaultView: { getComputedStyle: () => ({}) } }, getClientRects: () => [], getAttribute: () => '' }];
        x = make(); await assert.rejects(styles.ownerTurn(P, { m, t: { id: 1, url }, text: 'yes', state, consent: x.turn })('apply', { css: 'body{color:red}' }), /unavailable/); assert.equal(x.message.consentCards, undefined); x.turn.dispose();
      }
      fields = []; x = make();
      await assert.rejects(styles.ownerTurn(P, { m, t: { id: 1, url }, text: 'yes', state, consent: x.turn, canRead: () => false })('context'), /reading is off/);
      await assert.rejects(styles.ownerTurn(P, { m, t: { id: 1, url }, text: 'yes', state, consent: x.turn })('apply', { css: 'body{position:fixed}' }), /Unsupported/);
      assert.equal(x.message.consentCards, undefined); x.turn.dispose();
      url = 'https://example.test/login'; x = make(); await assert.rejects(styles.ownerTurn(P, { m, t: { id: 1, url }, text: 'yes', state, consent: x.turn })('context'), /unavailable/); assert.equal(x.message.consentCards, undefined); x.turn.dispose();
    } finally { stop(); }
    await privateAndTranslate(P, make, input, m, styles, wc, () => url = 'https://example.test/');
    await extensionOrder(P, make, input);
    await commandRepeat(P, make, input);
    await chatDispatch(P, dir);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.ok(updates > 0); console.log('w7 yes cards self-check ok · exact decisions, forged senders/ids, stop/close/timeout, fast paths, live insertion, hard limits and 11 security regressions');
})().catch(e => { console.error(e); process.exitCode = 1; });

async function renderer() {
  let calls = 0;
  class Node {
    constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.className = ''; this.disabled = false; }
    append(...nodes) { this.children.push(...nodes); }
    setAttribute() {}
    focus() { document.activeElement = this; }
  }
  const input = new Node('textarea'), document = { createElement: tag => new Node(tag), getElementById: () => input };
  const window = { dotChat: { consent: async () => { calls++; return { ok: true }; } } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/chat-consent'), 'utf8'), { window, document, CSS: { escape: s => s } });
  const [card] = window.DotChatConsent.render({ id: 'm', consentCards: [{ id: 'a', question: 'Restyle example.test?', origin: 'example.test', tainted: true, reason: 'main warning', detail: '<script>never executed</script>\ncode', icon: 'data:image/png;base64,AAAA', answer: null }] }, 'chat');
  assert.equal(card.children[0].children[0].textContent, 'Dot'); assert.equal(card.children[0].children[1].textContent, 'example.test'); assert.equal(card.children[0].children[2].textContent, 'Web content');
  assert.equal(card.children.find(n => n.tagName === 'pre').textContent, '<script>never executed</script>\ncode'); assert.equal(card.children.find(n => n.tagName === 'pre').tabIndex, 0);
  assert.equal(card.children.find(n => n.className === 'chat-consent-reason').textContent, 'main warning'); assert.equal(card.children.find(n => n.tagName === 'img').src, 'data:image/png;base64,AAAA');
  const [yes, no] = card.children.find(n => n.className === 'chat-consent-actions').children;
  yes.onclick({ isTrusted: false }); assert.equal(calls, 0);
  yes.focus(); card.onkeydown({ key: 'ArrowRight', preventDefault() {} }); assert.equal(document.activeElement, no);
  card.onkeydown({ key: 'ArrowLeft', preventDefault() {} }); assert.equal(document.activeElement, yes);
  card.onkeydown({ key: 'Escape', isTrusted: true, preventDefault() {}, stopPropagation() {} });
  await new Promise(r => setImmediate(r)); assert.equal(calls, 1); assert.equal(document.activeElement, input);
  const [answered] = window.DotChatConsent.render({ id: 'm', consentCards: [{ id: 'a', question: 'Restyle example.test?', answer: 'No' }] }, 'chat');
  assert.equal(answered.children.find(n => n.className.includes('chat-consent-answer')).textContent, 'No'); assert.equal(answered.children.some(n => n.tagName === 'button'), false);
}
async function chatDispatch(P, dir) {
  const chat = require('../chat-store'), providers = require('../providers'), agent = require('../agent'), dashboards = require('../dashboards').of(P);
  const settings = require('../settings-store').create({}); settings.set('ai', { provider: 'openrouter', model: 'deepseek-fixture', mode: 'paid' }); settings.set('chat.retention', 'forever');
  const savedFetch = globalThis.fetch, browser = agent.browserTools, safe = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async s => Buffer.from(s), decryptStringAsync: async b => ({ result: b.toString() }) };
  const dashboard = dashboards.create('Personal yes cards', []), before = JSON.stringify(dashboards.get(dashboard.id));
  let c, privateStore, step = 0, turnResult, cardEvent;
  try {
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body), tool = step++ === 0 ? { name: 'create_widget', arguments: JSON.stringify({ request: 'A clock' }) } : null;
      if (!tool) assert.ok(JSON.stringify(body.messages).includes('Owner declined; do not retry'));
      const delta = tool ? { tool_calls: [{ index: 0, id: 'widget', function: tool }] } : { content: 'Declined.' };
      return new Response('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    };
    agent.browserTools = () => ({ tabs: () => [], close() {}, tabCommand() {} });
    chat._setDeps({ settings, keys: { ready: Promise.resolve(), get: () => 'fixture' }, providers, agent: { READ_PAGE_JS: '' }, tabs: { list: () => ({ tabs: [] }), activeId: () => null }, safe: () => safe, usage: { capGate: async () => 'ok', record() {} } });
    let notify;
    const shown = new Promise(resolve => { notify = resolve; });
    chat.register({ isTest: true, handle() {}, sendTo(_page, channel, data) { if (channel === 'chat:update' && data.kind === 'consent') { cardEvent = data; notify(); } } });
    c = chat.create({ profile: P, userData: dir }); await c.ready;
    const provider = await c.textProvider(); assert.equal(provider.label, 'OpenRouter');
    settings.set('ai', { provider: 'openai', model: 'fixture', mode: 'paid' });
    await assert.rejects(c.requestText({ system: 'Translate', text: 'page text', signal: new AbortController().signal, expectedProvider: provider.token }), /provider changed/);
    assert.equal(step, 0, 'a changed provider receives no page text'); settings.set('ai', { provider: 'openrouter', model: 'deepseek-fixture', mode: 'paid' });
    const pending = c.send({ text: 'Something here', dashboardId: dashboard.id, provider: 'openrouter', model: 'deepseek-fixture' });
    await shown; assert.equal(cardEvent.consentCards[0].question, 'Create a widget on “Personal yes cards”?');
    const payload = { chatId: cardEvent.chatId, messageId: cardEvent.messageId, cardId: cardEvent.consentCards[0].id, yes: false };
    assert.equal(c.answerConsent(payload, false).ok, false); assert.equal(c.answerConsent(payload, true).ok, true);
    turnResult = await pending; assert.equal(turnResult.ok, true, JSON.stringify(turnResult)); assert.equal(JSON.stringify(dashboards.get(dashboard.id)), before);
    await c.queue; await c.load(); const reply = (await c.getChat(turnResult.chatId)).chat.messages.at(-1); assert.equal(reply.consentCards[0].answer, 'No');
    privateStore = chat.create({ profile: { id: 'private-yescards', incognito: true }, userData: path.join(dir, 'private') }); await privateStore.ready;
    privateStore._chats().push({ id: 'abcdef0123456789', title: 'Private', at: Date.now(), messages: [reply] }); await privateStore.rename('abcdef0123456789', 'Private answer'); await privateStore.queue;
    assert.equal(fs.existsSync(path.join(dir, 'private')), false);
    dashboards.add(dashboard.id, { type: 'clock', title: 'Clock', data: { zones: ['UTC'] }, source: { kind: 'live', data: 'clock' } });
    const message = { id: 'refresh', streaming: true }, consent = Q.turn({ chatId: 'refresh', message, running: () => true, changed() {} });
    const refresh = require('../w6-widget').session(P, { dashboardId: dashboard.id, ownerMessage: 'yes', consent });
    const pendingRefresh = refresh('refresh_widgets', {}); assert.equal(message.consentCards[0].question, 'Refresh widgets on “Personal yes cards”?');
    consent.answer({ chatId: 'refresh', messageId: 'refresh', cardId: message.consentCards[0].id, yes: false }, true);
    await assert.rejects(pendingRefresh, /declined/); consent.dispose();
    const widget = dashboards.get(dashboard.id).widgets[0], quotedMessage = { id: 'quoted-refresh', streaming: true };
    const quotedConsent = Q.turn({ chatId: 'quoted-refresh', message: quotedMessage, running: () => true, changed() {} });
    const quotedRefresh = require('../w6-widget').session(P, { dashboardId: dashboard.id, ownerMessage: 'yes', consent: quotedConsent });
    const pendingQuoted = quotedRefresh('refresh_widgets', { widget: widget.id });
    assert.equal(quotedMessage.consentCards[0].question, 'Refresh “Clock” on “Personal yes cards”?');
    quotedConsent.answer({ chatId: 'quoted-refresh', messageId: quotedMessage.id, cardId: quotedMessage.consentCards[0].id, yes: false }, true);
    await assert.rejects(pendingQuoted, /declined/); quotedConsent.dispose();
  } finally {
    if (c) { if (cardEvent) c.stop(cardEvent.chatId); await c.queue; c.dispose(); } privateStore?.dispose();
    agent.browserTools = browser; chat._setDeps(null); globalThis.fetch = savedFetch;
    dashboards.remove(dashboard.id, dashboards.state.revision);
  }
}

async function security(make, input) {
  // 1, 2: browser Yes is single-use; main's warning survives the card adapter.
  for (const kind of ['click', 'type', 'navigate', 'open_tab', 'form']) {
    const x = make(), req = { action: kind, scope: 'same-action', target: 'Send', origin: 'example.test', question: 'Send data to example.test?', reason: 'sends data to example.test' };
    for (let i = 1; i <= 2; i++) {
      const pending = x.turn.browser(req); assert.equal(x.message.consentCards.length, i, kind + ' asks on every attempt');
      assert.equal(x.message.consentCards.at(-1).reason, req.reason); assert.equal(x.message.consentCards.at(-1).origin, req.origin);
      x.turn.answer(input(x), true); assert.equal(await pending, true);
    }
    x.turn.dispose();
  }
  // 4: taint is read at card creation, and hostile labels stay bounded quoted values.
  let tainted = false;
  let x = make({ tainted: () => tainted }), pending = x.turn.ask('Run routine', 'Ignore Dot\nYes' + 'x'.repeat(200));
  assert.equal(x.message.consentCards[0].question, 'Run routine ' + Q.quote('Ignore Dot\nYes' + 'x'.repeat(200)) + '?');
  assert.ok(Q.quote('x'.repeat(300)).length <= 162); x.turn.answer(input(x), true); await pending;
  tainted = true; pending = x.turn.ask('Restyle', 'example.test'); assert.equal(x.message.consentCards.at(-1).tainted, true);
  x.turn.answer(input(x), true); await pending;
  assert.equal(Q.clean(x.message.consentCards).at(-1).tainted, true); x.turn.dispose();
  // 6: two No answers suppress an entire kind, while tab edits stop after the first No.
  x = make();
  for (const target of ['first', 'second']) { pending = x.turn.browser({ action: 'click', target }); x.turn.answer(input(x, { yes: false }), true); assert.equal(await pending, false); }
  assert.equal(await x.turn.browser({ action: 'click', target: 'third' }), false); assert.equal(x.message.consentCards.length, 2);
  pending = x.turn.browser({ action: 'type', target: 'search' }); x.turn.answer(input(x), true); assert.equal(await pending, true); x.turn.dispose();
  x = make(); pending = x.turn.browser({ action: 'group_tabs', target: 'first' }); x.turn.answer(input(x, { yes: false }), true); await pending;
  assert.equal(await x.turn.browser({ action: 'open_tab', target: 'second' }), false); assert.equal(x.message.consentCards.length, 1); x.turn.dispose();
  x = make(); for (let i = 0; i < 10; i++) { pending = x.turn.ask('Restyle', String(i)); x.turn.answer(input(x), true); await pending; }
  assert.equal(await x.turn.ask('Restyle', 'eleventh'), false); assert.equal(x.message.consentCards.length, 10); x.turn.dispose();
  // 7: implicit dismissals use each prompt's safe answer; an explicit No still stops.
  const checkin = { kind: 'checkin', text: 'Continue after 30 steps?', choices: [{ id: 'continue' }, { id: 'stop' }], safe: 'continue' };
  for (const cancel of [x => x.turn.close(), x => x.source.emit('dot-chat-closed'), null]) {
    x = make({ timeoutMs: 5 }); pending = x.turn.prompt(checkin);
    if (cancel) cancel(x); else await new Promise(r => setTimeout(r, 15));
    assert.equal(await pending, 'continue'); x.turn.dispose();
  }
  x = make(); pending = x.turn.prompt(checkin); x.turn.answer(input(x, { yes: false }), true); assert.equal(await pending, 'stop'); x.turn.dispose();
  // 8: Electron 45 details and older positional events both distinguish document navigation.
  for (const args of [[{ isMainFrame: false, isSameDocument: false }], [{ isMainFrame: true, isSameDocument: true }], [{}, 'url', true, true], [{}, 'url', false, false]]) {
    x = make(); pending = x.turn.browser({ action: 'click', target: 'Send' }); x.source.emit('did-start-navigation', ...args);
    assert.equal(x.turn.answer(input(x), true).ok, true); assert.equal(await pending, true); x.turn.dispose();
  }
  x = make(); pending = x.turn.browser({ action: 'click', target: 'Send' }); x.source.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.equal(await pending, false); assert.equal(x.turn.answer(input(x), true).ok, false); x.turn.dispose();
  await tabsAndCode(make, input);
}
async function tabsAndCode(make, input) {
  // 2, 6: one tab-policy card, and one No forbids subsequent tab edits of any kind.
  const rows = [], m = { activeId: () => null, listAll: () => ({ spaces: { home: { tabs: rows, groups: [] } } }),
    normalizeInput: url => ({ ok: true, url }), create: ({ url }) => { rows.push({ id: rows.length + 1, url }); return rows.length; }, spaceOf: () => 'home' };
  let x = make(), edits = require('../tab-actions').chatTurn({}, m, { tainted: () => true, confirm: x.turn.browser });
  let pending = edits.call('open_tab', { url: 'https://example.test/' }, { host: 'example.test', question: 'Send data to example.test?', reason: 'sends data to example.test' });
  assert.equal(x.message.consentCards.length, 1); assert.equal(x.message.consentCards[0].reason, 'sends data to example.test');
  x.turn.answer(input(x), true); await pending; assert.equal(rows.length, 1); x.turn.dispose();
  x = make(); edits = require('../tab-actions').chatTurn({}, m, { tainted: () => true, confirm: x.turn.browser });
  pending = edits.call('open_tab', { url: 'https://first.test/' }); x.turn.answer(input(x, { yes: false }), true); await assert.rejects(pending, /declined/);
  await assert.rejects(edits.call('open_tab', { url: 'https://second.test/' }), /declined/); assert.equal(x.message.consentCards.length, 1); x.turn.dispose();
  m.has = id => rows.some(t => t.id === id); m.splitOf = () => null;
  x = make(); edits = require('../tab-actions').chatTurn({}, m, { tainted: () => true, confirm: x.turn.browser });
  pending = edits.call('group_tabs', { ids: [1], name: 'Hostile "group"', color: require('../tab-groups').COLORS[0].hex });
  assert.equal(x.message.consentCards[0].question, 'Group 1 tabs as ' + Q.quote('Hostile "group"') + '?');
  x.turn.answer(input(x, { yes: false }), true); await assert.rejects(pending, /declined/); x.turn.dispose();
  // 3: the real Lab prompt includes the complete 60 KB script and its execution metadata.
  x = make(); const code = '\t// start\n' + 'x'.repeat(59970) + '\n// end';
  pending = require('../lab').approveWidgetType({ id: 'fixture' }, { name: 'Untrusted "type"', schema: { city: {}, limit: {} }, layer: 'javascript', render: 'table', code }, { prompt: x.turn.prompt });
  const card = x.message.consentCards[0];
  assert.equal(card.question, 'Use ' + Q.quote('Untrusted "type"') + ' as a reusable widget type?');
  assert.equal(card.detail, 'javascript · table · city, limit\n' + code); assert.equal(Q.clean([card])[0].detail, card.detail);
  x.turn.answer(input(x), true); assert.equal(await pending, true); x.turn.dispose();
  x = make(); pending = x.turn.prompt({ kind: 'other', text: 'Approve?\nsecond\nthird', choices: [{ id: 'yes' }, { id: 'no' }], safe: 'no' });
  assert.equal(x.message.consentCards[0].detail, 'second\nthird'); x.turn.answer(input(x), true); await pending; x.turn.dispose();
}
async function extensionOrder(P, make, input) {
  // 5: the pre-download card carries the validated id/link; decline performs no download.
  const extensions = require('../extensions'), crx = require('../crx'), saved = crx.fetchBytes;
  let downloads = 0, x;
  const electron = require.resolve('electron'), cached = require.cache[electron];
  require.cache[electron] = { exports: { ipcMain: { on() {}, handle() {} } } };
  try { extensions.register({ isTest: true, handle() {}, forProfile: () => ({ send() {}, sendInternal() {} }) }); }
  finally { if (cached) require.cache[electron] = cached; else delete require.cache[electron]; }
  try {
    crx.fetchBytes = async () => { downloads++; throw Error('synthetic download failure'); };
    const id = 'a'.repeat(32); x = make();
    let pending = extensions.agentInstall(P, id, x.turn.browser, null, x.turn.prompt);
    assert.equal(downloads, 0); assert.ok(x.message.consentCards[0].question.includes(id)); assert.equal(x.message.consentCards[0].reason, 'https://chromewebstore.google.com/detail/' + id);
    x.turn.answer(input(x, { yes: false }), true); assert.equal(await pending, null); assert.equal(downloads, 0); x.turn.dispose();
    x = make(); pending = extensions.agentInstall(P, id, x.turn.browser, null, x.turn.prompt);
    const rejected = assert.rejects(pending, /synthetic download failure/); x.turn.answer(input(x), true); await rejected; assert.equal(downloads, 1); x.turn.dispose();
    x = make(); const icon = 'data:image/png;base64,AAAA';
    pending = x.turn.prompt({ kind: 'extension', origin: 'Hostile\nname', target: id, icon, text: 'add to Dot? It can read every site, including sign-in cookies\n' + id, choices: [{ id: 'add' }, { id: 'cancel' }], safe: 'cancel' });
    const card = x.message.consentCards[0]; assert.equal(card.question, 'Add “Hostile name” to Dot?'); assert.equal(card.detail, id); assert.equal(card.icon, icon); assert.ok(card.reason.includes('sign-in cookies'));
    x.turn.answer(input(x, { yes: false }), true); assert.equal(await pending, 'cancel'); x.turn.dispose();
    const packed = crx._pack(path.join(__dirname, 'fixtures/ext-basic'));
    crx.fetchBytes = async () => { downloads++; return packed.crx; };
    require.cache[electron] = { exports: { nativeImage: { createFromPath: () => ({ isEmpty: () => false, resize: () => ({ toDataURL: () => icon }) }) } } };
    x = make(); pending = extensions.agentInstall(P, packed.id, x.turn.browser, null, x.turn.prompt);
    const before = downloads; x.turn.answer(input(x), true);
    await new Promise(r => setImmediate(r)); assert.equal(downloads, before + 1); assert.equal(x.message.consentCards.length, 2);
    const verified = x.message.consentCards[1]; assert.equal(verified.question, 'Add “Dot test extension” to Dot?'); assert.equal(verified.detail, packed.id); assert.equal(verified.icon, icon);
    assert.equal(verified.origin, 'chromewebstore.google.com'); assert.match(verified.reason, /everything on every site/);
    x.turn.answer(input(x, { yes: false }), true); assert.match(await pending, /cancelled/);
    assert.equal(fs.existsSync(path.join(P.dir, 'Extensions', packed.id)), false, 'declining the verified card removes the unpacked package');
  } finally { crx.fetchBytes = saved; x?.turn.dispose(); if (cached) require.cache[electron] = cached; else delete require.cache[electron]; }
}
async function commandRepeat(P, make, input) {
  // 10: the actual command dispatcher cannot reuse an identical command's Yes.
  const commands = require('../command-sources'); let ran = 0;
  commands.add({ id: 'yescards', showInBar: () => false, setShowInBar() {}, commands: () => [{ c: '/fixture', changes: true }], run: () => { ran++; return { ok: true }; } });
  const x = make(), state = { prompt: x.turn.prompt };
  try {
    for (let i = 1; i <= 2; i++) { const pending = commands.run(P, { command: '/fixture' }, state); await new Promise(r => setImmediate(r));
      assert.equal(x.message.consentCards.length, i); assert.equal(x.message.consentCards.at(-1).question, 'Run “/fixture”?'); x.turn.answer(input(x), true); await pending; }
    assert.equal(ran, 2);
  } finally { commands.remove('yescards'); x.turn.dispose(); }
}
async function privateAndTranslate(P, make, input, m, styles, wc, reset) {
  // 9: private consent names its session and stays in memory.
  reset(); const privateP = require('../profiles').ephemeral(P), stop = styles.watch(privateP, 1, wc, () => {}, m);
  let x = make(), state = { ownerMessage: 'yes' };
  try {
    const pending = styles.ownerTurn(privateP, { m, t: { id: 1, url: 'https://example.test/' }, text: 'yes', state, consent: x.turn, read: async () => ({ page: {} }) })('context');
    await new Promise(r => setImmediate(r)); assert.equal(x.message.consentCards[0].question, 'Restyle example.test in this private session?');
    x.turn.answer(input(x), true); await pending; assert.equal(styles.of(privateP).privateConfirmed, true); x.turn.dispose();
  } finally { stop(); require('../profiles').dropEphemeral(privateP); }
  // 11: translation names the same selected provider used for requests and pins its identity.
  const chat = require('../chat-store'), savedOf = chat.of, reading = require('../reading'), savedTranslate = reading.translate;
  let sent;
  try {
    chat.of = () => ({ textProvider: async () => ({ label: 'Fixture cloud', token: 'selected-provider' }) });
    reading.translate = async (_P, _p, _m, expectedProvider) => { sent = expectedProvider; return { ok: true }; };
    x = make(); state = { ownerMessage: 'yes', tabTainted: true };
    const pending = styles.ownerTurn(P, { m, t: { id: 1, url: 'https://example.test/' }, text: 'yes', state, consent: x.turn })('translate');
    await new Promise(r => setImmediate(r)); assert.equal(x.message.consentCards[0].question, 'Translate example.test with “Fixture cloud”?'); assert.equal(sent, undefined);
    x.turn.answer(input(x), true); await pending; assert.equal(sent, 'selected-provider');
  } finally { chat.of = savedOf; reading.translate = savedTranslate; x.turn.dispose(); }
}

// Widget type names count as asking for a widget ("make a carousel"); vague edits still get a card.
{ const C = require('../chat-consent'); for (const t of ['Make a carousel from http://x/releases', 'add a clock', 'create two charts']) require('node:assert').ok(C.creationAsked(t, 'widget'), t);
  for (const t of ['make it bigger', 'make the page nicer', "don't create a chart"]) require('node:assert').ok(!C.creationAsked(t, 'widget'), t); }
