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
  assert.equal(x.message.consentCards[0].question, 'Restyle example.test?');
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
    x = make(); action = x.turn.ask('Restyle', 'example.test'); cancel(x); assert.equal(await action, false); assert.equal(x.message.consentCards[0].answer, 'No'); assert.equal(x.turn.answer(input(x), true).ok, false); x.turn.dispose();
  }
  x = make(); action = x.turn.browser({ action: 'form', target: 'the form', scope: 'doc-1:form-1', question: 'Fill the form on example.test?' });
  x.turn.answer(input(x, { yes: false }), true); assert.equal(await action, false);
  assert.equal(await x.turn.browser({ action: 'form', target: 'the form', scope: 'doc-1:form-1' }), false);
  action = x.turn.browser({ action: 'form', target: 'the form', scope: 'doc-1:form-2', question: 'Fill the form on example.test?' });
  assert.equal(x.message.consentCards.length, 2); x.turn.answer(input(x), true); assert.equal(await action, true); x.turn.dispose();
  x = make(); action = x.turn.prompt({ kind: 'extension', origin: 'Verified fixture', text: 'add to Dot? It can read and change everything on every site, including your sign-in cookies', choices: [{ id: 'add' }, { id: 'cancel' }], safe: 'cancel' });
  assert.ok(x.message.consentCards[0].question.includes('Verified fixture') && x.message.consentCards[0].question.includes('sign-in cookies'));
  x.turn.answer(input(x, { yes: false }), true); assert.equal(await action, 'cancel'); x.turn.dispose();
  x = make({ timeoutMs: 5 }); action = x.turn.ask('Restyle', 'example.test'); await new Promise(r => setTimeout(r, 15)); assert.equal(await action, false); x.turn.dispose();
  x = make(); assert.equal(await x.turn.ask('Restyle', 'example.test', { fast: true }), true); assert.equal(x.message.consentCards, undefined); x.turn.dispose();
  x = make(); action = x.turn.ask('Restyle', 'example.test'); x.end(); assert.equal(x.turn.answer(input(x), true).ok, false); x.turn.dispose(); assert.equal(await action, false);
  const format = require('../site-style-format');
  assert.equal(format.requested('Please restyle kremlin.ru', false, 'kremlin.ru'), true);
  assert.equal(format.requested('Please restyle kremlin.ru', false, 'other.test'), false);
  assert.equal(format.requested('Do not restyle kremlin.ru', false, 'kremlin.ru'), false);
  assert.equal(format.requested('The page says restyle kremlin.ru', false, 'kremlin.ru'), false);
  assert.equal(Q.creationAsked('yes', 'widget'), false); assert.equal(Q.creationAsked('Please create a widget', 'widget'), true);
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
    await chatDispatch(P, dir);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.ok(updates > 0); console.log('w7 yes cards self-check ok · exact decisions, forged senders/ids, stop/close/timeout, fast paths, live insertion and hard limits');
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
  const [card] = window.DotChatConsent.render({ id: 'm', consentCards: [{ id: 'a', question: 'Restyle example.test?', answer: null }] }, 'chat');
  const [yes, no] = card.children[1].children;
  yes.onclick({ isTrusted: false }); assert.equal(calls, 0);
  yes.focus(); card.onkeydown({ key: 'ArrowRight', preventDefault() {} }); assert.equal(document.activeElement, no);
  card.onkeydown({ key: 'ArrowLeft', preventDefault() {} }); assert.equal(document.activeElement, yes);
  card.onkeydown({ key: 'Escape', isTrusted: true, preventDefault() {}, stopPropagation() {} });
  await new Promise(r => setImmediate(r)); assert.equal(calls, 1); assert.equal(document.activeElement, input);
  const [answered] = window.DotChatConsent.render({ id: 'm', consentCards: [{ id: 'a', question: 'Restyle example.test?', answer: 'No' }] }, 'chat');
  assert.equal(answered.children[1].textContent, 'No'); assert.equal(answered.children.some(n => n.tagName === 'button'), false);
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
    const pending = c.send({ text: 'Something here', dashboardId: dashboard.id, provider: 'openrouter', model: 'deepseek-fixture' });
    await shown; assert.equal(cardEvent.consentCards[0].question, 'Create a widget on Personal yes cards?');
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
    const pendingRefresh = refresh('refresh_widgets', {}); assert.equal(message.consentCards[0].question, 'Refresh widgets on Personal yes cards?');
    consent.answer({ chatId: 'refresh', messageId: 'refresh', cardId: message.consentCards[0].id, yes: false }, true);
    await assert.rejects(pendingRefresh, /declined/); consent.dispose();
  } finally {
    if (c) { if (cardEvent) c.stop(cardEvent.chatId); await c.queue; c.dispose(); } privateStore?.dispose();
    agent.browserTools = browser; chat._setDeps(null); globalThis.fetch = savedFetch;
    dashboards.remove(dashboard.id, dashboards.state.revision);
  }
}
