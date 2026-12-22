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
    blocked = false;
    {
      const takeover = require('../takeover'), replays = require('../replays');
      const taskProfile = { id: 'w6-two-tasks', dir: path.join(root, 'two-tasks') };
      fs.mkdirSync(taskProfile.dir, { recursive: true });
      const taskStore = chat.create({ profile: taskProfile, userData: taskProfile.dir });
      await taskStore.ready;
      const gatesByPrompt = new Map(), heldPrompts = new Set();
      const prevFetch = globalThis.fetch;
      globalThis.fetch = async (url, init) => {
        if (!init?.body) return prevFetch(url, init);
        const body = JSON.parse(init.body);
        const raw = JSON.stringify(body);
        const prompt = raw.includes('First simultaneous') ? 'First simultaneous' : raw.includes('Second simultaneous') ? 'Second simultaneous' : '';
        if (prompt && !heldPrompts.has(prompt)) {
          heldPrompts.add(prompt);
          await new Promise((resolve, reject) => {
            gatesByPrompt.set(prompt, resolve);
            init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
          });
          return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Reply for ' + prompt }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
        }
        if (raw.includes('Keep task 2 focused')) {
          return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Steered reply' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
        }
        return prevFetch(url, init);
      };
      let p1, p2;
      try {
        p1 = taskStore.send({ text: 'First simultaneous', provider: 'openrouter', model: 'deepseek-test' });
        p2 = taskStore.send({ text: 'Second simultaneous', provider: 'openrouter', model: 'deepseek-test' });
        const deadline = Date.now() + 5000;
        while (takeover.list(taskProfile).length < 2 || gatesByPrompt.size < 2) {
          if (Date.now() > deadline) throw new Error('two simultaneous tasks did not become active');
          await new Promise(r => setTimeout(r, 10));
        }
        const running = takeover.list(taskProfile);
        assert.equal(running.length, 2);
        assert.notEqual(running[0].id, running[1].id, 'two simultaneous tasks have distinct task IDs');
        const id1 = taskStore._chats().find(c => c.messages.some(m => m.text === 'First simultaneous')).id;
        const id2 = taskStore._chats().find(c => c.messages.some(m => m.text === 'Second simultaneous')).id;
        assert.notEqual(id1, id2);
        assert.equal(taskStore.steer(id2, 'Keep task 2 focused').ok, true);
        assert.equal(taskStore.stop(id1).stopped, true);
        const r1 = await p1;
        assert.equal(r1.ok, true);
        assert.equal(r1.stopped, true, 'stopping task 1 marks only task 1 stopped');
        assert.equal(takeover.list(taskProfile).length, 1, 'stopping task 1 leaves task 2 running');
        assert.equal(takeover.list(taskProfile)[0].label, 'Second simultaneous');
        gatesByPrompt.get('Second simultaneous')();
        const r2 = await p2;
        assert.equal(r2.ok, true, JSON.stringify(r2));
        assert.equal(r2.stopped, undefined);
        const chat2 = (await taskStore.getChat(id2)).chat;
        assert.equal(chat2.messages.at(-1).steers?.[0]?.text, 'Keep task 2 focused');
        assert.ok(chat2.messages.at(-1).text.includes('Steered reply'));
        assert.equal(takeover.list(taskProfile).length, 0);
      } finally {
        for (const release of gatesByPrompt.values()) release();
        globalThis.fetch = prevFetch;
        await Promise.allSettled([p1, p2]);
        await taskStore.queue; taskStore.dispose();
      }
      {
        // Stop during a tool: every call keeps an answer, so the chat still works afterwards; a chat saved broken is repaired.
        const docsTools = require('../docs-tools'), session = docsTools.session, prevFetch = globalThis.fetch, bodies = [];
        fs.mkdirSync(path.join(root, 'stop')); const stopStore = chat.create({ userData: path.join(root, 'stop') }); await stopStore.ready;
        let began;
        const running = new Promise(r => { began = r; });
        docsTools.session = () => () => { began(); return new Promise(() => {}); };
        const event = delta => 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) + '\n\ndata: [DONE]\n\n';
        globalThis.fetch = async (url, init) => {
          if (!init?.body) return prevFetch(url, init);
          bodies.push(JSON.parse(init.body));
          return new Response(event(bodies.length > 1 ? { content: 'Carried on.' } : { tool_calls: ['no_such_tool', docsTools.TOOLS[0].name, 'no_such_tool'].map((name, index) => ({ index, id: 'call' + index, function: { name, arguments: '{}' } })) }), { headers: { 'content-type': 'text/event-stream' } });
        };
        const paired = body => {
          const asked = body.messages.flatMap(m => (m.tool_calls || []).map(c => c.id)), answered = body.messages.filter(m => m.role === 'tool').map(m => m.tool_call_id);
          assert.deepEqual(asked, ['call0', 'call1', 'call2']); assert.deepEqual([...answered].sort(), asked, 'every call is answered once');
        };
        try {
          const sending = stopStore.send({ text: 'Make a note', provider: 'openrouter', model: 'deepseek-test' });
          await running;
          const { id } = stopStore._chats()[0];
          stopStore.stop(id);
          assert.equal((await sending).stopped, true);
          assert.equal((await stopStore.send({ chatId: id, text: 'Go on', provider: 'openrouter', model: 'deepseek-test' })).ok, true);
          paired(bodies[1]);
          const saved = stopStore._chats()[0];
          saved.contextWire = saved.contextWire.filter(m => !JSON.stringify(m).includes('tool_result'));
          assert.equal((await stopStore.send({ chatId: id, text: 'And again', provider: 'openrouter', model: 'deepseek-test' })).ok, true);
          paired(bodies[2]);
        } finally { docsTools.session = session; globalThis.fetch = prevFetch; await stopStore.queue; stopStore.dispose(); }
      }
      // Replay expiry by age: recorded() stops returning a run past its retention window even before purge().
      let nowMs = 1900000000000;
      const rs = replays.create(taskProfile, { safe: () => safe, now: () => nowMs, prefs: () => ({ replay: '1h' }) });
      const rid = await rs.start('Expiry check');
      assert.ok(await rs.append(rid, 'frame0', 'Step 1'));
      assert.equal(rs.recorded(rid), true);
      nowMs += 3600e3;
      assert.equal(rs.recorded(rid), true, 'exact retention boundary remains valid');
      nowMs += 1;
      assert.equal(rs.recorded(rid), false, 'expired replay is rejected even before purge()');
      await rs.purge();
    }
    const privateStore = chat.create({ profile: { id: 'w6-private', incognito: true }, userData: path.join(root, 'private') }); await privateStore.ready; privateStore.dispose();
    assert.equal(fs.existsSync(path.join(root, 'private')), false);
  } finally {
    if (store) { await store.queue; store.dispose(); }
    chat._setDeps(null); providers._setBase('openrouter', null); globalThis.fetch = original; fs.rmSync(root, { recursive: true, force: true });
  }
  console.log('w6 chat self-check ok');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
