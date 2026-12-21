// Synthetic Interactions requests, in-memory key slots and loopback HTTP. No devices or profile files.
'use strict';
const assert = require('node:assert/strict'), media = require('../media-ai'), config = require('../media-config');
const { create, PCM, PNG } = require('./media-fake');
async function main() {
  const P = { id: 'media-fixture' }, saved = { ...config.DEFAULTS }, rows = [], gates = [];
  const providers = require('../providers'), keys = new Set([providers.slotOf('gemini')]);
  const key = require('node:crypto').randomUUID(), server = await create(), original = globalThis.fetch;
  let capped = false;
  const deps = { providers: { ...providers, keyAccepted() {}, keyRejected() {} },
    keys: { get: (slot, profile) => profile.id === P.id && keys.has(slot) ? key : null },
    settings: { of: () => ({ get: k => k === 'media' ? saved : { provider: 'openai', model: 'gpt-4o-mini' } }) },
    usage: { FEATURES: ['voice', 'image'], capGate: async q => { gates.push(q); return capped ? 'stop' : 'ok'; }, record: r => rows.push(r) } };
  media._setDeps(deps);
  const transcribe = extra => media.transcribe(P, { audio: PCM, mime: 'audio/webm;codecs=opus', feature: 'voice', ...extra });
  const speak = extra => media.speak(P, { text: 'x'.repeat(32), feature: 'voice', ...extra });
  const last = () => server.requests.at(-1).json;
  try {
    let calls = 0;
    globalThis.fetch = async (url, opts) => {
      calls++;
      assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
      assert.equal(opts.redirect, 'error'); assert.equal(opts.credentials, 'omit');
      assert(opts.headers['x-goog-api-key'] === key && !opts.headers.Authorization);
      return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '1' }] }] });
    };
    assert((await transcribe()).ok); assert.equal(calls, 1);
    assert.equal((await transcribe({ isTest: true })).error, 'api'); assert.equal(calls, 1);
    for (const host of ['https://generativelanguage.googleapis.com.example.test', 'https://generativelanguage.googleapis.com:444', 'http://127.0.0.1']) {
      deps.providers.effectiveBase = id => id === 'gemini' ? host : providers.effectiveBase(id);
      assert.equal((await transcribe()).error, 'api'); assert.equal(calls, 1);
    }
    deps.providers.effectiveBase = providers.effectiveBase;
    assert.throws(() => media._setGeminiBase('https://example.test'));
    media._setGeminiBase(server.base); media._setBase(server.base);
    globalThis.fetch = (url, opts) => {
      assert.equal(new URL(url).origin, new URL(server.base).origin);
      return original(url, opts);
    };
    const caps = media.capabilities(P);
    assert(caps.stt && caps.naturalVoice && caps.imageGen && caps.imageEdit && caps.realtime);
    assert.deepEqual(caps.providers, ['gemini']); assert(!JSON.stringify(caps).includes(key));
    assert(!media.capabilities({ ...P, incognito: true }).imageGen);
    assert(!media.capabilities({ id: 'other' }).stt);
    const t = await transcribe({ language: 'en-US' });
    assert(t.ok && t.language === 'en' && t.text === String(PCM.length));
    assert.deepEqual(last(), { model: 'gemini-transcribe-1', store: false, input: [{ type: 'audio', size: PCM.length, mime_type: 'audio/webm' }],
      generation_config: { transcription_config: { language_codes: ['en-US'] } } });
    assert.equal(t.usd, .0005); assert.equal(rows.at(-1).usd, t.usd);
    for (const mime of ['flac', 'opus', 'aac', 'wav', 'mp3', 'mpeg', 'ogg', 'm4a']) {
      assert((await transcribe({ mime: 'audio/' + mime })).ok);
      assert.equal(last().input[0].mime_type, 'audio/' + mime);
      assert(!('language_codes' in last().generation_config.transcription_config));
    }
    const before = server.requests.length;
    assert.equal((await transcribe({ audio: Buffer.alloc(15000000) })).error, 'bad-input', 'the JSON envelope also counts');
    assert.equal((await transcribe({ mime: 'video/mp4' })).error, 'bad-input');
    capped = true; assert.equal((await speak()).error, 'cap'); capped = false;
    assert.equal(server.requests.length, before);

    const r = await speak({ voice: 'alloy' }); assert(r.ok && r.audio.subarray(44).equals(PCM)); assert.equal(r.mime, 'audio/wav');
    assert.deepEqual(last(), { model: 'gemini-3.8-flash-tts', store: false,
      input: [{ type: 'user_input', content: [{ type: 'text', text: { length: 32 } }] }],
      response_format: { type: 'audio', mime_type: 'audio/wav' }, generation_config: { speech_config: [{ voice: 'Kore' }] } });
    assert.equal(rows.at(-1).usd, .001); assert(!rows.at(-1).est);
    saved.ttsModel = 'gemini-3.8-flash-lite-tts'; saved.geminiVoice = 'Puck';
    assert((await speak()).ok); assert.equal(last().generation_config.speech_config[0].voice, 'Puck');
    assert.equal(rows.at(-1).usd, .0007);
    for (const [personality, hint] of Object.entries({ warm: 'warm and friendly', concise: 'clear and brisk', playful: 'bright and playful', coach: 'encouraging and steady', custom: '' })) {
      saved.personality = personality;
      assert((await speak()).ok);
      const item = last().input[0].content[0];
      assert.equal(item.text.length, 32);
      assert.deepEqual(item.annotations, hint ? [{ type: 'speech_metadata', style: hint }] : undefined);
    }
    saved.personality = 'warm';
    assert((await speak({ standardVoice: true })).ok && !last().input[0].content[0].annotations);
    saved.personality = 'default';
    server.interaction({ usage: null }); assert((await speak()).ok);
    assert(rows.at(-1).est && rows.at(-1).usd === gates.at(-1).usd);
    const generate = (size, background) => media.generateImage(P, { feature: 'image', prompt: 'x'.repeat(12), size, background });
    for (const [size, ratio] of [['1024x1024', '1:1'], ['1536x1024', '3:2'], ['1024x1536', '2:3']]) {
      const made = await generate(size, 'transparent');
      assert(made.png.equals(PNG));
      assert.deepEqual(last(), { model: 'gemini-nano-banana-3', store: false, input: { length: 12 },
        response_format: { type: 'image', image_size: '1K', aspect_ratio: ratio, mime_type: 'image/png', background: 'transparent' } });
      assert.equal(server.requests.at(-1).headers['api-revision'], '2026-05-20');
      assert.equal(rows.at(-1).usd, .00171); assert.equal(rows.at(-1).outTokens, 58);
      assert.equal(gates.at(-1).usd, media.mediaOptions(P).prices.imagePerSize[size]);
    }
    saved.imageModel = 'gemini-3.1-flash-lite-image';
    const count = server.requests.length;
    assert(!media.mediaOptions(P).transparent);
    assert.equal((await generate('1024x1024', 'transparent')).error, 'bad-input');
    assert.equal(server.requests.length, count);
    server.interaction({ usage: { total_input_tokens: 100, total_output_tokens: 60, total_thought_tokens: 10,
      output_tokens_by_modality: [{ modality: 'TEXT', tokens: 10 }, { modality: 'IMAGE', tokens: 50 }] } });
    assert((await generate('1024x1024')).ok);
    assert.equal(last().model, saved.imageModel); assert(!last().response_format.background);
    assert.equal(rows.at(-1).usd, .001555);
    server.interaction({ usage: { total_input_tokens: 1, total_output_tokens: -1 } });
    assert((await generate('1024x1024')).ok); assert(rows.at(-1).est);
    assert.equal(rows.at(-1).usd, gates.at(-1).usd);
    assert((await media.speak({ ...P, incognito: true }, { text: 'x', feature: 'voice' })).ok); assert(rows.at(-1).transient);
    for (const override of [{ status: 'failed' }, { status: 'incomplete' }, { errors: [{ code: 'failed', message: key }] },
      { steps: [{ type: 'user_input', content: [{ type: 'text', text: '1' }] }] },
      { steps: [{ type: 'model_output', content: [{ type: 'text', text: key }] }] }]) {
      server.interaction(override); const result = await transcribe();
      assert.equal(result.error, 'api'); assert(!JSON.stringify(result).includes(key));
    }
    const other = await create();
    try { server.redirect(other.base); assert.equal((await speak()).error, 'api'); assert.equal(other.requests.length, 0); }
    finally { await other.close(); }
    assert(gates.every(q => q.provider === 'gemini' && q.usd > 0 && q.stopOnCap));
    assert(rows.every(row => row.provider === 'gemini' && row.profile === P.id));
    assert(server.requests.every(req => req.method === 'POST' && req.path === '/v1beta/interactions' && req.googleAuth && !req.authPresent && req.json.store === false));
    assert(!JSON.stringify([server.requests, rows]).includes(key));
    keys.add(providers.slotOf('openai')); saved.sttModel = 'gemini-transcribe-1';
    assert.equal(media.realtimeSession(P).audio.input.transcription.model, 'gpt-transcribe');
    assert((await transcribe()).ok); assert.equal(last().model, saved.sttModel);
    keys.delete(providers.slotOf('gemini'));
    assert((await transcribe()).ok); assert.equal(server.requests.at(-1).model, 'gpt-transcribe');
    assert.equal(rows.at(-1).provider, 'openai'); assert.equal(saved.sttModel, 'gemini-transcribe-1');
    assert((await generate('1024x1024')).ok); assert.equal(last().model, 'gpt-image-2.6-flare');
    assert((await speak({ voice: 'Puck' })).ok); assert.equal(last().session.model, 'gpt-realtime-2.1-mini');
    console.log('Gemini media checks ok');
  } finally { globalThis.fetch = original; media._setDeps(null); media._setBase(null); media._setGeminiBase(null); await server.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
