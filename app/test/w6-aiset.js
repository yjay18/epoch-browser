// Temp profiles and fake HTTP only. No Electron, owner files or credentials.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const ai = require('../ai-settings'), providers = require('../providers'), settings = require('../settings-store'), agent = require('../agent');
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-aiset-')), realFetch = globalThis.fetch;
  const A = { id: 'aiset-a', dir: path.join(tmp, 'A') }, B = { id: 'aiset-b', dir: path.join(tmp, 'B') };
  fs.mkdirSync(A.dir); fs.mkdirSync(B.dir);
  const handlers = {}, events = [], secret = 'sk-test-aiset-' + 'k'.repeat(30);
  try {
    settings.init(tmp); settings.of(A).set('ai', { provider: 'anthropic', model: 'claude-sonnet-5-5', mode: 'paid' });
    providers.register({ userData: tmp, isTest: true, handle: (ch, fn, from) => { handlers[ch] = { fn, from }; }, send() {}, sendTo() {}, notify() {} });
    providers._setBase('anthropic', { baseUrl: 'http://127.0.0.1:9/v1' }); agent.setKeySource(() => secret);
    const rows = [{ id: 'claude-haiku-5-5', pricing: { prompt: '0.00000025', completion: '0.000002' } }, { id: 'claude-sonnet-5-5' }, { id: 'z-owner-model' }, { id: 'beam-free' }];
    let requests = 0;
    globalThis.fetch = async url => { assert.equal(new URL(url).hostname, '127.0.0.1'); requests++; return new Response(JSON.stringify({ data: rows }), { status: 200 }); };
    assert.equal(requests, 0, 'no network on read');
    const refresh = await providers.refresh('anthropic', { profile: A, lookup: false });
    assert.equal(refresh.summary, '4 models · 1 free'); assert.equal(refresh.models.find(m => m.id === 'claude-haiku-5-5').inPrice, 0.25);
    assert.equal(ai.summary([]), '0 models · 0 free'); assert.equal(ai.summary([{ free: true }]), '1 model · 1 free');
    assert.deepEqual(ai.recommended('anthropic', A), providers.RECOMMENDED.anthropic);
    assert.ok(ai.update(A, { provider: 'anthropic', model: 'z-owner-model', starred: true }).ok);
    for (const model of providers.RECOMMENDED.anthropic) assert.ok(ai.update(A, { provider: 'anthropic', model, starred: false }).ok);
    assert.deepEqual(ai.recommended('anthropic', A), ['z-owner-model']);
    assert.deepEqual(ai.recommended('anthropic', B), providers.RECOMMENDED.anthropic, 'profile isolation');
    assert.equal(providers.modelsFor('anthropic', 'paid', A)[0].id, 'z-owner-model');
    // Exercise the actual chat catalog, not a second copy of the ordering algorithm.
    const chat = require('../chat-store');
    chat._setDeps({ keys: { ready: Promise.resolve(), readyFor: async () => {}, get: () => secret, keyFor: () => secret } });
    const C = chat.create({ profile: A, userData: A.dir }, () => ({ isAsyncEncryptionAvailable: async () => true })); await C.ready;
    assert.equal(C.catalog().providers.find(p => p.id === 'anthropic').models[0].id, 'z-owner-model');
    assert.equal(C.catalog().providers.find(p => p.id === 'anthropic').models[0].recommended, true);
    const file = path.join(A.dir, ai.FILE); assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)).providers.anthropic, ['z-owner-model']);
    for (const input of [null, [], { provider: 'unknown', reset: true }, { provider: {}, reset: true }, { provider: 'anthropic', reset: false },
      { provider: 'anthropic', reset: true, model: 'x' }, { provider: 'anthropic', model: 'missing', starred: true },
      { provider: 'anthropic', model: 'x\n', starred: true }, { provider: 'anthropic', model: 'z-owner-model', starred: 1 },
      { provider: 'anthropic', model: 'z-owner-model', starred: true, key: secret }]) assert.equal(ai.update(A, input).error, 'bad-input');
    const Pi = { ...A, id: 'private', incognito: true }; const before = fs.readFileSync(file, 'utf8');
    assert.equal(ai.update(Pi, { provider: 'anthropic', reset: true }).error, 'forbidden'); assert.equal(fs.readFileSync(file, 'utf8'), before);
    assert.deepEqual(ai.recommended('anthropic', Pi), providers.RECOMMENDED.anthropic);
    assert.ok(ai.update(A, { provider: 'anthropic', reset: true }).ok); assert.equal(providers.modelsFor('anthropic', 'paid', A)[0].id, 'claude-haiku-5-5');
    const meta = { profile: A, ctx: { sendTo: (...args) => events.push(args) } };
    assert.deepEqual(handlers['ai:recommended'].from, ['settings']);
    const mutation = handlers['ai:recommended'].fn({ provider: 'anthropic', model: 'z-owner-model', starred: true }, meta);
    const payload = handlers['ai:providers'].fn({}, meta);
    assert.ok(payload.presets.find(p => p.id === 'anthropic').keySet);
    assert.ok(!JSON.stringify([payload, refresh, mutation, C.catalog(), events]).includes(secret), 'no key in renderer payloads');
    assert.equal(settings.of(A).get('ai').model, 'claude-sonnet-5-5', 'refresh and stars never rewrite a sticky owner default');
    assert.equal(settings.of(A).get('translation').model, 'claude-haiku-5-5');
    assert.equal(requests, 1, 'stars and catalog reads never fetch');
    assert.equal((await providers.refresh('anthropic', { profile: Pi, lookup: true })).error, 'forbidden');
    assert.equal(requests, 1, 'private refresh does not fetch');
    assert.equal(handlers['ai:providers'].fn({ all: true }, { profile: A, from: 'shell' }).error, 'bad-input');
    settings.of(A).set('ai.mode', 'free');
    assert.equal(handlers['ai:providers'].fn({}, { profile: A }).presets.find(p => p.id === 'anthropic').models.length, 1);
    assert.equal(handlers['ai:providers'].fn({ all: true }, { profile: A, from: 'settings' }).presets.find(p => p.id === 'anthropic').models.length, 4);
    for (const mask of Object.values(require('../data/ai-settings-symbols.json'))) assert.ok(mask.length === 7 && mask.every(row => /^[.#]{7}$/.test(row)));
    settings.of(A).set('ai.mode', 'paid');
    chat._setDeps({ usage: { capGate: async () => 'ok', record() {} } });
    let usedModel;
    globalThis.fetch = async (url, options) => {
      assert.equal(new URL(url).hostname, '127.0.0.1'); usedModel = JSON.parse(options.body).model;
      const event = (type, data) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n';
      return new Response(event('message_start', { message: { usage: { input_tokens: 10 } } })
        + event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'A clear sentence.' } })
        + event('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }) + event('message_stop', {}), { headers: { 'content-type': 'text/event-stream' } });
    };
    await C.requestText({ system: 'Rewrite', text: 'A sentence', signal: new AbortController().signal, feature: 'rewrite' });
    assert.equal(usedModel, 'claude-haiku-5-5', 'writing help shares the translation default');
    settings.of(A).set('translation', { model: 'claude-sonnet-5-5' });
    await C.requestText({ system: 'Rewrite', text: 'A sentence', signal: new AbortController().signal, feature: 'rewrite' });
    assert.equal(usedModel, 'claude-sonnet-5-5', 'writing help keeps an explicit translation choice');
    C.dispose(); chat._setDeps(null);
    console.log('W6 AI settings self-check ok · profile stars, reset, validation, picker order, summary and secret-free payloads');
  } finally { globalThis.fetch = realFetch; providers._setBase('anthropic', null); agent.setKeySource(null); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
