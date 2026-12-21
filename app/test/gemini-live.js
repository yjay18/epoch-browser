// Device-free Gemini protocol checks. Only structural counters survive the fake HTTP and socket callbacks.
'use strict';
const assert = require('node:assert/strict'), { randomUUID } = require('node:crypto');
const media = require('../media-ai'), config = require('../media-config'), providers = require('../providers');
const P = { id: 'live-fixture' }, saved = { ...config.DEFAULTS }, rows = [], gates = [], sockets = [];
const tick = () => new Promise(resolve => setImmediate(resolve));
const present = new Set([providers.slotOf('gemini')]);
let capped = false, reject = false, nextSetup, token, rotation;
const key = randomUUID();
async function auth(path, options) {
  assert(path === 'https://generativelanguage.googleapis.com/v1beta/auth_tokens');
  assert(options.headers['x-goog-api-key'] === key && options.redirect === 'error' && options.credentials === 'omit');
  assert.equal(options.method, 'POST');
  const body = JSON.parse(options.body), now = Date.now();
  assert.equal(body.uses, 1);
  assert(Date.parse(body.expireTime) - now <= 1800000 && Date.parse(body.expireTime) - now > 1700000);
  assert(Math.abs(Date.parse(body.newSessionExpireTime) - now - 60000) < 2000);
  if (reject) return new Response(null, { status: 429 });
  nextSetup = body.bidiGenerateContentSetup;
  token = randomUUID();
  return Response.json({ name: token });
}
class Socket {
  constructor(url) {
    const u = new URL(url);
    assert(u.origin === 'wss://generativelanguage.googleapis.com' && u.pathname === '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained');
    assert(u.searchParams.get('access_token') === token && !url.includes(key));
    this.frames = []; this.replies = []; this.flushes = 0;
    sockets.push(this); queueMicrotask(() => this.onopen());
  }
  send(data) {
    const msg = JSON.parse(data); assert.equal(Object.keys(msg).length, 1);
    if (msg.setup) {
      assert(JSON.stringify(msg.setup) === JSON.stringify(nextSetup));
      const { model, inputAudioTranscription, generationConfig, tools, contextWindowCompression } = msg.setup;
      this.setup = { model, inputAudioTranscription, generationConfig, tools: tools?.[0].functionDeclarations.map(t => [t.name, t.behavior]), contextWindowCompression };
      nextSetup = null; queueMicrotask(() => this.emit({ setupComplete: {} })); return;
    }
    if (msg.realtimeInput?.audio) {
      assert.equal(msg.realtimeInput.audio.mimeType, 'audio/pcm;rate=16000');
      this.frames.push(Buffer.from(msg.realtimeInput.audio.data, 'base64').length);
    } else if (msg.realtimeInput?.audioStreamEnd) this.flushes++;
    else for (const { id, name, response } of msg.toolResponse.functionResponses) this.replies.push({ id, name, ok: response.ok });
  }
  emit(event) { this.onmessage({ data: new TextEncoder().encode(JSON.stringify(event)).buffer }); }
  close() { this.closed = true; this.onclose(); }
}
async function transcription() {
  const segments = []; let fallback = 0;
  const start = () => media.streamTranscription(P, { feature: 'voice', language: 'en-US',
    segment: ({ id, text, done, audioEndBytes }) => segments.push({ id, length: text.length, done, audioEndBytes }), fallback: () => fallback++ });
  assert.equal((await media.streamTranscription(P, { feature: 'voice', isTest: true })).ok, false);
  assert.equal(sockets.length, 0);
  capped = true; assert.equal((await start()).error, 'cap'); capped = false;
  reject = true; assert.equal((await start()).error, 'quota'); reject = false;
  assert.equal(sockets.length, 0);
  const c = await start(), first = sockets.at(-1);
  assert(c.ok && c.sampleRate === 16000);
  assert.equal(first.setup.model, 'models/gemini-transcribe-live-1');
  assert.deepEqual(first.setup.inputAudioTranscription, { languageCodes: ['en-US'], mode: 'VERBATIM' });
  assert.deepEqual(first.setup.generationConfig.responseModalities, ['TEXT']);
  assert(!c.append(Buffer.alloc(3)) && !c.append(Buffer.alloc(32002)));
  c.append(Buffer.alloc(7300, 40)); assert.deepEqual(first.frames, [3200, 3200]);
  const partial = n => first.emit({ serverContent: { interimInputTranscription: { text: 'a'.repeat(n) + ' ' } } });
  partial(9); partial(4);
  assert.equal(segments[0].id, segments[1].id); assert.equal(segments[1].length, 5);
  assert(rotation); rotation();
  assert.equal(first.flushes, 1); assert.deepEqual(first.frames, [3200, 3200, 900]);
  c.append(Buffer.alloc(3200, 30));
  first.emit({ serverContent: { inputTranscription: { text: 'sk-ant-' + 'x'.repeat(45) } } });
  await new Promise(resolve => setTimeout(resolve, 50));
  const second = sockets.at(-1); assert(first.closed && second !== first);
  assert.deepEqual(second.frames, [3200]); assert.equal(segments.at(-1).length, '[hidden key]'.length);
  assert(segments.at(-1).done && segments.at(-1).audioEndBytes === 7300);
  first.emit({ serverContent: { inputTranscription: { text: 'x' } } });
  assert.equal(segments.length, 3);
  const drain = c.finish(); second.emit({ serverContent: { inputTranscription: { text: 'a' } } });
  assert((await drain).ok); assert.equal(segments.at(-1).audioEndBytes, 10500); assert.notEqual(segments[2].id, segments[3].id);
  c.language('auto'); await tick();
  const last = sockets.at(-1); assert(second.closed); assert.deepEqual(last.setup.inputAudioTranscription.languageCodes, []);
  last.close(); last.close(); assert(!c.active && fallback === 1);
  assert.equal(rows.at(-1).provider, 'gemini'); assert.equal(rows.at(-1).model, 'gemini-transcribe-live-1');
  assert(Math.abs(rows.at(-1).usd - .0064 * 10500 / 32000 / 60) < 1e-10);
  assert(gates.every(g => g.provider === 'gemini' && g.stopOnCap && g.usd > 0));
  present.add(providers.slotOf('openai')); saved.sttModel = 'gemini-transcribe-1';
  const both = await start(); assert(both.ok); both.stop(); assert(sockets.at(-1).closed);
}
async function main() {
  const original = { fetch, WebSocket, setTimeout };
  globalThis.fetch = auth; globalThis.WebSocket = Socket;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 570000) rotation = fn;
    return original.setTimeout(fn, ms, ...args);
  };
  media._setDeps({ providers, keys: { get: slot => present.has(slot) ? key : null },
    settings: { of: () => ({ get: () => saved }) },
    usage: { FEATURES: ['voice', 'captions'], capGate: async g => { gates.push(g); return capped ? 'stop' : 'ok'; }, record: r => rows.push(r) } });
  try {
    await transcription();
  } finally { media.abortProfile(P); media._setDeps(null); Object.assign(globalThis, original); }
  console.log('Gemini Live checks ok');
}
main().catch(e => { console.error(e.stack.split('\n').filter(line => line.includes(' at ')).join('\n')); process.exitCode = 1; });
