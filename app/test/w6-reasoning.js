// Synthetic HTTP/encryption and disposable profiles only.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const R = require('../reasoning'), settings = require('../settings-store'), providers = require('../providers'), agent = require('../agent'), chat = require('../chat-store');
async function renderer() {
  const document = { activeElement: null };
  class Node {
    constructor() { this.children = []; this.dataset = {}; this.attributes = {}; }
    setAttribute(k, v) { this.attributes[k] = v; }
    append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
    querySelectorAll() { return this.children.flatMap(n => [n, ...n.querySelectorAll()]).filter(n => n.dataset.reasoning); }
    focus() { document.activeElement = this; }
    remove() { this.parent.children = this.parent.children.filter(n => n !== this); }
  }
  const pane = new Node(); document.createElement = () => new Node();
  document.querySelector = () => pane; document.getElementById = id => pane.children.find(n => n.id === id);
  const window = {}; require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/ai-reasoning.js'), 'utf8'), { document, window });
  const ui = window.EpochReasoning, cat = { reasoning: 'auto', providers: [{ id: 'p', models: [{ id: 'yes', reasoning: true }, { id: 'no', reasoning: false }] }] };
  let selected;
  ui.picker(cat, 'p', 'yes', async level => { selected = level; return { ok: true }; });
  const row = pane.children[0], group = row.children[1], buttons = group.children;
  assert.deepEqual(buttons.map(b => b.textContent), ['Auto', 'Low', 'Medium', 'High']);
  for (const [key, at] of [['ArrowRight', 1], ['End', 3], ['Home', 0], ['ArrowUp', 3]]) {
    group.onkeydown({ key, target: document.activeElement || buttons[0], preventDefault() {}, stopPropagation() {} }); assert.equal(document.activeElement, buttons[at]);
  }
  await buttons[3].onclick(); assert.equal(selected, 'high'); assert.equal(buttons[3].attributes['aria-pressed'], 'true');
  cat.reasoning = 'high'; ui.picker(cat, 'p', 'yes', () => {}); assert.equal(pane.children[0], row, 'updates retain focus and nodes');
  assert.equal(ui.suffix(cat, 'p', 'yes'), ' · High'); cat.reasoning = 'auto'; assert.equal(ui.suffix(cat, 'p', 'yes'), '');
  ui.picker(cat, 'p', 'no', () => {}); assert.equal(pane.children.length, 0, 'unsupported models have no control');
  const failed = ui.control('auto', async () => ({ ok: false })); await failed.children[1].children[3].onclick(); assert.equal(failed.children[1].children[0].attributes['aria-pressed'], 'true');
}
(async () => {
  await renderer();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-reasoning-')), originalFetch = globalThis.fetch;
  const P = { id: 'reasoning', dir: path.join(tmp, 'profile') }, B = { id: 'other', dir: path.join(tmp, 'other') };
  fs.mkdirSync(P.dir); fs.mkdirSync(B.dir);
  let C, reject = false, status = 200, rows = [], requests = [];
  const safe = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async s => Buffer.from(s), decryptStringAsync: async b => ({ result: b.toString() }) };
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(url).hostname, '127.0.0.1', 'no remote calls');
    if (!init?.body) return new Response(JSON.stringify({ data: rows }));
    const raw = init.body, body = JSON.parse(raw); requests.push({ url, raw, body });
    if (status !== 200 || reject && (body.output_config || body.reasoning_effort || body.reasoning)) return new Response('{"error":{"message":"unsupported parameter"}}', { status: status !== 200 ? status : 400 });
    const anth = url.endsWith('/messages');
    if (url.endsWith('/responses')) return body.stream // §434: OpenAI's own endpoint
      ? new Response('data: {"type":"response.output_text.delta","output_index":0,"delta":"Done."}\n\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":1,"output_tokens":1}}}\n\n', { headers: { 'content-type': 'text/event-stream' } })
      : new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done.' }] }], usage: { input_tokens: 1, output_tokens: 1 } }));
    if (!body.stream) return new Response(JSON.stringify(anth ? { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }
      : { choices: [{ message: { content: 'Done.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    return new Response(anth
      ? 'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Done."}}\n\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"input_tokens":1,"output_tokens":1}}\n\ndata: {"type":"message_stop"}\n\n'
      : 'data: {"choices":[{"delta":{"content":"Done."},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1}}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  };
  const register = () => providers.register({ userData: tmp, isTest: true, handle() {}, send() {}, sendTo() {}, notify() {} });
  try {
    settings.init(tmp); require('../usage').init(tmp); agent.setKeySource(() => 'synthetic-reasoning-key'); register();
    const S = settings.of(P);
    assert.deepEqual(S.get('reasoning'), R.DEFAULTS);
    for (const value of [null, [], 'high', { chat: 'High' }, { chat: 1 }, { agent: 'max' }, { dashboard: null }, { other: 'low' }]) assert.equal(S.set('reasoning', value).error, 'bad-input');
    assert.ok(S.set('reasoning', { chat: 'high', agent: 'medium', translation: 'low', dashboard: 'high' }).ok);
    assert.equal(JSON.parse(fs.readFileSync(path.join(P.dir, 'settings.json'))).reasoning.chat, 'high');
    assert.deepEqual(settings.of(B).get('reasoning'), R.DEFAULTS, 'profiles are independent');
    const I = { id: 'private', incognito: true, dir: path.join(require('../paths').EPHEMERAL_ROOT, 'reasoning-test') };
    const privateSettings = settings.create({ profile: I, userData: I.dir });
    assert.ok(privateSettings.set('reasoning', { chat: 'high' }).ok); privateSettings.dispose(); assert.ok(!fs.existsSync(I.dir), 'private settings stay in memory');
    for (const model of ['claude-sonnet-4-5', 'claude-opus-5-5', 'anthropic/claude-haiku-5-5', 'openai/gpt-5-mini', 'gpt-6', 'o3-mini', 'gemini-2.5-pro', 'gemini-3-flash', 'deepseek-reasoner', 'qwen3-32b']) assert.ok(R.supports(model), model);
    for (const model of ['claude-sonnet-4-0', 'gpt-4o', 'gemini-2.0-flash', 'plain-model', 'llama-4', 'not-gpt-5']) assert.ok(!R.supports(model), model);
    assert.deepEqual(R.metadata({ supported_parameters: ['reasoning'] }), { reasoning: true });
    assert.deepEqual(R.metadata({ capabilities: { reasoning: false } }), { reasoning: false });
    assert.deepEqual(R.metadata({ capabilities: { effort: { supported: true } } }), { reasoning: true });
    assert.ok(!R.supports('gpt-5', R.metadata({ supported_parameters: ['temperature'] })), 'metadata wins over family');
    // §445: thinking counts against the cap, so only a thinking model's short cap grows.
    assert.deepEqual([R.room('claude-haiku-5-5', 160), R.room('gpt-4o', 160), R.room('claude-haiku-5-5', 16000), R.room('claude-haiku-5-5')], [4256, 160, 16000, undefined]);
    chat._setDeps({ settings, safe: () => safe, keys: { ready: Promise.resolve(), get: () => 'synthetic-key' }, usage: { capGate: async () => 'ok', record() {} } });
    C = chat.create({ profile: P, userData: P.dir }); await C.ready;
    for (const value of [null, [], {}, { level: 'max' }, { level: 'high', model: 'gpt-5' }, { other: 'high' }]) assert.equal(C.setReasoning(value).error, 'bad-input');
    assert.ok(C.setReasoning({ level: 'high' }).ok); assert.equal(C.catalog().reasoning, 'high');
    const ask = (feature = 'reasoning-test') => agent.oneShot({ system: 's', prompt: 'p', profile: P, current: true, single: true, feature });
    const stream = () => C.requestText({ system: 's', text: 'p', signal: new AbortController().signal });
    const cases = [['anthropic', 'claude-haiku-5-5', 'output_config'], ['commandcode', 'claude-haiku-5-5', 'output_config'],
      ['openai', 'gpt-5-mini', 'reasoning_effort'], ['openrouter', 'openai/gpt-5-mini', 'reasoning'], ['gemini', 'gemini-2.5-flash', 'reasoning_effort'],
      ['deepseek', 'deepseek-reasoner', 'reasoning_effort'], ['custom', 'gpt-5', 'reasoning_effort'], ['custom', 'plain-model', null]];
    for (const [index, [id, model, field]] of cases.entries()) {
      const baseUrl = 'http://127.0.0.1:9/' + index + '/v1', anth = id === 'anthropic' || id === 'commandcode';
      if (id !== 'custom') providers._setBase(id, { baseUrl });
      S.set('ai', { provider: id === 'custom' ? 'openai-compatible' : id, baseUrl, model, mode: 'paid' }); S.set('translation', { model });
      const cap = R.supports(model) ? 8096 : 4000; // §445: room for thinking on top of the one-shot cap
      const legacy = stream => anth ? { model, max_tokens: stream ? 16000 : cap, system: [{ type: 'text', text: 's', cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: 'p' }],
        ...(stream ? { stream: true } : id === 'anthropic' ? { output_config: { effort: 'low' } } : {}), cache_control: { type: 'ephemeral' } }
        : { model, messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'p' }], ...(stream ? { stream: true, stream_options: { include_usage: true } } : { max_completion_tokens: cap }) }; // the one-shot cap is sent (177)
      const wire = id === 'openai' ? require('../openai-responses').request : b => b, sentField = id === 'openai' ? 'reasoning' : field; // §434
      for (const level of R.LEVELS) {
        S.set('reasoning', { chat: level, agent: level, translation: level, dashboard: level });
        const n = requests.length; assert.ok((await ask()).ok); await stream(); assert.equal(requests.length, n + 2);
        for (const [i, req] of requests.slice(n).entries()) {
          const expected = legacy(i === 1);
          if (level === 'auto') assert.equal(req.raw, JSON.stringify(wire(expected)), id + ' Auto keeps legacy bytes');
          else { if (id === 'anthropic' && !i) delete expected.output_config; if (field) expected[field] = field === 'reasoning_effort' ? level : { effort: level }; assert.deepEqual(req.body, wire(expected), id + ' ' + level); }
          for (const forbidden of ['temperature', 'top_p', 'top_k', 'thinking']) assert.ok(!Object.hasOwn(req.body, forbidden), forbidden);
        }
      }
      if (field) {
        S.set('reasoning', { agent: 'high', translation: 'high' }); reject = true;
        const first = index % 2 ? () => ask().then(r => assert.ok(r.ok)) : stream, second = index % 2 ? stream : () => ask().then(r => assert.ok(r.ok));
        const n = requests.length; await first(); assert.equal(requests.length, n + 2, id + ' retries once');
        assert.ok(requests[n].body[sentField] && !requests[n + 1].body[sentField]);
        const m = requests.length; await second(); assert.equal(requests.length, m + 1); assert.ok(!requests.at(-1).body[sentField], id + ' remembers endpoint/model'); reject = false;
      }
    }
    providers._setBase('openrouter', { baseUrl: 'http://127.0.0.1:9/metadata/v1' });
    rows = [{ id: 'explicit-reasoner', supported_parameters: ['reasoning'] }, { id: 'gpt-5-no-effort', supported_parameters: ['tools'] }];
    await providers.refresh('openrouter', { profile: P, lookup: false }); providers.setPrice({ provider: 'openrouter', model: 'explicit-reasoner', inPrice: 1, outPrice: 2 });
    await providers.refresh('openrouter', { profile: P, lookup: false }); register();
    assert.ok(R.capable('openrouter', 'explicit-reasoner')); assert.ok(!R.capable('openrouter', 'gpt-5-no-effort'), 'cache reload retains capabilities');
    S.set('ai', { provider: 'openrouter', model: 'explicit-reasoner', mode: 'paid' }); S.set('translation', { model: 'explicit-reasoner' });
    S.set('reasoning', { chat: 'low', agent: 'medium', translation: 'high', dashboard: 'low' });
    assert.ok((await ask()).ok); assert.equal(requests.at(-1).body.reasoning.effort, 'medium');
    assert.ok((await ask('widget')).ok); assert.equal(requests.at(-1).body.reasoning.effort, 'low');
    assert.ok((await agent.ask({ question: 'Reply with a greeting', profile: P })).ok); assert.equal(requests.at(-1).body.reasoning.effort, 'low');
    await stream(); assert.equal(requests.at(-1).body.reasoning.effort, 'high'); reject = true;
    let n = requests.length; await stream(); assert.equal(requests.length, n + 2); assert.equal(requests[n].body.reasoning.effort, 'high'); assert.ok(!requests[n + 1].body.reasoning);
    n = requests.length; await stream(); assert.equal(requests.length, n + 1);
    reject = false; S.set('ai', { provider: 'openrouter', model: 'gpt-5-no-effort', mode: 'paid' }); S.set('translation', { model: 'gpt-5-no-effort' });
    await stream(); assert.ok(!requests.at(-1).body.reasoning, 'explicit High is omitted when metadata denies capability');
    status = 401; n = requests.length; await assert.rejects(stream()); assert.equal(requests.length, n + 1, 'no parameter retry on auth errors');
    // §293: tools refused with reasoning -> reasoning off and one retry, remembered per endpoint + model; tool-free calls keep their level
    const sent = [], tools = [{ type: 'function', function: { name: 'read_page' } }];
    const refuse = always => async b => { sent.push(b.reasoning_effort); if (b.tools && (always || b.reasoning_effort !== 'none'))
      throw Object.assign(new Error('API error 400'), { status: 400, detail: 'Function tools with reasoning_effort are not supported for gpt-6.2-sol in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to none.' }); return 'ok'; };
    const opts = url => ({ provider: 'openai', url, level: 'high' });
    assert.equal(await R.post({ model: 'gpt-6.2-sol', messages: [], tools }, opts('t1'), refuse()), 'ok'); assert.deepEqual(sent.splice(0), ['high', 'none']);
    assert.equal(await R.post({ model: 'gpt-6.2-sol', messages: [], tools }, opts('t1'), refuse()), 'ok'); assert.deepEqual(sent.splice(0), ['none'], 'remembered');
    assert.equal(await R.post({ model: 'gpt-6.2-sol', messages: [] }, opts('t1'), refuse()), 'ok'); assert.deepEqual(sent.splice(0), ['high'], 'no tools keeps the level');
    await assert.rejects(R.post({ model: 'gpt-6.2-sol', messages: [], tools }, opts('t2'), refuse(true))); assert.deepEqual(sent.splice(0), ['high', 'none'], 'one retry only');
    console.log('W6 reasoning self-check ok · legacy bytes, levels/routes, metadata, retry memory, validation and private storage');
  } finally {
    C?.dispose(); chat._setDeps(null); agent.setKeySource(null); globalThis.fetch = originalFetch;
    for (const id of ['anthropic', 'commandcode', 'openai', 'openrouter', 'gemini', 'deepseek']) providers._setBase(id, null);
    require('../usage').flush(); fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
