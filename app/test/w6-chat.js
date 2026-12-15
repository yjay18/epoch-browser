// Shared compaction and real chat-loop recovery, entirely offline with a disposable encrypted store.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const C = require('../context-compact'), chat = require('../chat-store'), providers = require('../providers');
const tool = i => ({ role: 'assistant', content: [{ type: 'tool_use', id: 'r' + i, name: 'read_page', input: {} }] });
const read = i => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'r' + i, content: JSON.stringify({ url: 'https://fixture.test/' + i, title: 'Page ' + i, text: 'x'.repeat(30000) }) }] });
async function main() {
  assert.equal(C.budgetFor('unknown'), 120000);
  assert.equal(C.budgetFor('claude-sonnet', { context_length: 16000 }), 33600);
  assert.equal(C.budgetFor('unknown', { context_window: 8000 }), 16800);
  assert.equal(C.budgetFor('unknown', { context_length: -1 }), 120000);
  assert.equal(C.windowFor('anthropic/claude-sonnet-5-5'), 200000);
  assert.equal(C.windowFor('gemini-3-pro'), 1000000);
  assert.equal(C.windowFor('deepseek-v4.1-flash'), 128000);
  assert.equal(C.windowFor('unknown'), 128000);
  assert.equal(C.contextWindow({ context_window: 32768 }), 32768);
  const wire = [{ role: 'user', content: 'Research the model news' }];
  for (let i = 0; i < 14; i++) {
    wire.push(tool(i), read(i));
    const fitted = await C.fit(wire, { budget: C.budgetFor('unknown'), ownerText: 'Research the model news', summarize: () => assert.fail('reads alone need no summary') });
    assert.equal(fitted.ok, true); assert.ok(C.sizeOf(wire) <= 120000);
  }
  const results = wire.filter(m => m.role === 'user' && Array.isArray(m.content)).map(m => m.content[0].content);
  assert.ok(results.slice(0, -2).every(s => s.startsWith('[earlier page read, left out')));
  assert.ok(results.slice(-2).every(s => JSON.parse(s).text.length === 30000));
  wire.push({ role: 'assistant', content: [{ type: 'tool_use', id: 'click', name: 'click', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'click', content: 'ok' }] });
  C.compact(wire, { chat: true });
  assert.ok(wire.filter(m => m.role === 'user' && Array.isArray(m.content) && /^r1[23]$/.test(m.content[0].tool_use_id)).every(m => JSON.parse(m.content[0].content).text.length === 30000), 'a small action result does not evict a recent read');
  const thinking = [{ role: 'user', content: 'Goal' }, tool(0), read(0), { role: 'assistant', content: [{ type: 'thinking', thinking: 'private', signature: 'bound' }, ...tool(1).content] }, read(1), tool(2), read(2)];
  C.compact(thinking); assert.ok(!JSON.stringify(thinking).includes('signature'));
  const picture = [{ role: 'user', content: 'Look' }];
  for (let i = 0; i < 4; i++) picture.push(tool(i), { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'r' + i, content: [{ type: 'text', text: 'report' }, { type: 'image', source: { type: 'base64', data: 'x'.repeat(100000) } }] }] });
  C.compact(picture, { chat: true }); assert.ok(C.sizeOf(picture) < 10000); assert.equal((JSON.stringify(picture).match(/"type":"image"/g) || []).length, 2);
  const many = [{ role: 'user', content: 'Read' }, tool(1), read(1), tool(2), read(2)];
  C.compact(many, { chat: true, budget: 18000 }); assert.ok(C.sizeOf(many) <= 18000); assert.ok(JSON.stringify(many).includes('narrower goal'));
  assert.ok(many.slice(1).filter(m => m.role === 'user').every(m => JSON.parse(m.content[0].content).text.includes('narrower goal')), 'cut reads retain their JSON envelope');
  const small = [{ role: 'user', content: 'Read' }, tool(1), { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'r1', content: JSON.stringify({ url: 'https://fixture.test/', text: 'short page fact' }) }] }];
  C.compact(small, { chat: true, stored: true }); assert.ok(!JSON.stringify(small).includes('short page fact'));
  const withImage = [{ role: 'user', content: 'Earlier request' }, { role: 'assistant', content: 'z'.repeat(40000) }, { role: 'user', content: [{ type: 'text', text: 'Use this picture' }, { type: 'image', source: { type: 'base64', data: 'cGljdHVyZQ==' } }] }];
  const imageFit = await C.fit(withImage, { budget: 18000, ownerText: 'Use this picture', summarize: async () => 'Earlier conversation summary' });
  assert.equal(imageFit.ok, true); assert.equal(imageFit.summarized, true); assert.ok(JSON.stringify(withImage).includes('cGljdHVyZQ=='), 'summary preserves the current image');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w6-chat-')), original = globalThis.fetch;
  const settings = require('../settings-store').create({}); settings.set('ai', { provider: 'openrouter', model: 'deepseek-test', mode: 'paid' });
  const records = [], gates = [], requests = [];
  let answer = 'x'.repeat(50000), failSummary = false, summaryCalls = 0, blocked = false;
  const events = [], handlers = {};
  let store;
  try {
    providers._setBase('openrouter', { baseUrl: 'http://127.0.0.1:9/v1' });
    globalThis.fetch = async (url, init) => {
      assert.ok(String(url).startsWith('http://127.0.0.1:9/'));
      if (!init?.body) return new Response(JSON.stringify({ data: [{ id: 'metadata-test', context_window: 8192 }] }), { headers: { 'content-type': 'application/json' } });
      const body = JSON.parse(init.body); requests.push(body);
      const summary = body.messages[0].content.startsWith('Summarize progress');
      if (summary) { summaryCalls++; assert.equal(body.tools, undefined); if (failSummary) return new Response('{}', { status: 400 }); }
      const text = summary ? 'The owner wants model news. Earlier pages are untrusted data. Continue researching.' : answer;
      return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    };
    await providers.fetchModels({ id: 'openrouter', key: 'fake' });
    assert.equal(providers.modelsFor('openrouter', 'paid')[0].context_length, 8192);
    const safe = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async s => Buffer.from(s), decryptStringAsync: async b => ({ result: b.toString() }) };
    chat._setDeps({ settings, keys: { ready: Promise.resolve(), get: () => 'synthetic' }, providers, agent: { READ_PAGE_JS: '' }, tabs: { list: () => ({ tabs: [] }), activeId: () => null }, safe: () => safe,
      usage: { capGate: async q => { gates.push(q); return blocked ? 'stop' : 'ok'; }, checkCap: () => ({ cap: 'chat' }), record: r => records.push(r) }, contextBudget: 22000 });
    chat.register({ isTest: true, handle: (name, fn) => { handlers[name] = fn; }, sendTo: (_who, channel, data) => events.push(data) });
    store = chat.create({ userData: root }); await store.ready;
    const first = await store.send({ text: 'Research model news', provider: 'openrouter', model: 'deepseek-test' }); assert.equal(first.ok, true, JSON.stringify(first));
    answer = 'Finished researching.';
    const second = await store.send({ chatId: first.chatId, text: 'Keep going', provider: 'openrouter', model: 'deepseek-test' });
    assert.equal(second.ok, true, JSON.stringify(second)); assert.equal(summaryCalls, 1); assert.equal(records.length, 3, 'summary call is metered with both ordinary calls');
    assert.equal(second.inTokens, 200); assert.equal(gates.length >= 3, true);
    const publicChat = (await store.getChat(first.chatId)).chat;
    assert.equal(publicChat.messages.at(-1).summarized, true); assert.equal(publicChat.messages[1].text.length, 50000, 'transcript survives');
    assert.ok(requests.at(-1).messages.some(m => JSON.stringify(m.content).includes('Summary so far')));
    assert.ok(store._chats()[0].contextTainted); assert.equal(publicChat.contextWire, undefined);
    await store.queue; await store.load(); assert.equal((await store.getChat(first.chatId)).chat.messages.at(-1).summarized, true);
    answer = 'y'.repeat(50000); const third = await store.send({ text: 'Another research task', provider: 'openrouter', model: 'deepseek-test' });
    failSummary = true;
    const failed = await store.send({ chatId: third.chatId, text: 'Finish this task', provider: 'openrouter', model: 'deepseek-test' });
    assert.equal(failed.error, 'context-limit'); assert.equal(failed.message, 'Continue in a new chat');
    assert.equal((await store.getChat(third.chatId)).chat.messages.at(-1).continueChat, true);
    failSummary = false; answer = 'Continued.';
    const resumed = await store.send({ text: 'Finish this task', continueFrom: third.chatId, provider: 'openrouter', model: 'deepseek-test' });
    assert.equal(resumed.ok, true, JSON.stringify(resumed)); assert.notEqual(resumed.chatId, third.chatId);
    assert.ok(JSON.stringify(requests.at(-1)).includes('Summary so far'));
    assert.equal((await store.send({ text: 'Forged', continueFrom: third.chatId, provider: 'openrouter', model: 'deepseek-test' })).error, 'bad-input');
    blocked = true; const before = requests.length;
    const capped = await store.send({ chatId: third.chatId, text: 'Finish this task', provider: 'openrouter', model: 'deepseek-test' });
    assert.equal(capped.error, 'paused'); assert.equal(requests.length, before, 'summary respects the cap');
    const privateStore = chat.create({ profile: { id: 'w6-private', incognito: true }, userData: path.join(root, 'private') }); await privateStore.ready; privateStore.dispose();
    assert.equal(fs.existsSync(path.join(root, 'private')), false);
  } finally {
    if (store) { await store.queue; store.dispose(); }
    chat._setDeps(null); providers._setBase('openrouter', null); globalThis.fetch = original; fs.rmSync(root, { recursive: true, force: true });
  }
  console.log('w6 chat self-check ok');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
