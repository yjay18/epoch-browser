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
    } else if (msg.realtimeInput?.activityStart) this.frames.push('start');
    else if (msg.realtimeInput?.activityEnd) this.frames.push('end');
    else if (msg.realtimeInput?.audioStreamEnd) this.flushes++;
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
async function voice() {
  const { EventEmitter } = require('node:events'), authority = require('../voice-realtime');
  const handlers = {}, events = [], messages = [], win = new EventEmitter();
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, send(name, data) {
    assert(!JSON.stringify(data).includes(key) && !JSON.stringify(data).includes(token));
    if (name === 'voice:realtime-output') events.push(data);
  } });
  const W = { win, tabs: { list: () => ({ tabs: [] }), activeId: () => 1 } }, meta = { sender, profile: P, W };
  const chat = require('../chat-store'), original = chat.of;
  chat.of = () => ({ async voiceMessage(p) {
    assert(!p.text.includes('sk-ant-'));
    messages.push({ role: p.role, model: p.model, length: p.text.length, id: p.chatId, usd: p.usd });
    return { ok: true, chatId: '0'.repeat(16), messageId: String(messages.length) };
  } });
  let calls = 0;
  const ctx = { handle: (name, fn, source) => {
    if (name.startsWith('media:realtime')) assert.equal(source, 'chat');
    handlers[name] = fn;
  }, useWindow: () => true, runVoiceAgent: async () => { calls++; return { ok: true }; } };
  require('../voice-command').register(ctx); authority.register(ctx);
  const connect = () => handlers['media:realtime-connect']({}, meta);
  saved.realtimeModel = 'gemini-live-1'; saved.geminiVoice = 'Puck'; saved.realtimeMaxMinutes = 1;
  const now = Date.now;
  try {
    assert.equal((await handlers['media:realtime-connect']({ sdp: 'v=0\r\n' }, meta)).ok, false);
    capped = true; assert.equal((await connect()).error, 'cap'); capped = false;
    const r = await connect(), ws = sockets.at(-1), { callId } = r;
    assert(r.ok && r.provider === 'gemini' && r.mode === 'realtime' && !r.sdp && !JSON.stringify(r).includes(token));
    assert.equal(ws.setup.model, 'models/gemini-live-1');
    assert.deepEqual(ws.setup.generationConfig.responseModalities, ['AUDIO']);
    assert.equal(ws.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Puck');
    assert.deepEqual(ws.setup.contextWindowCompression, { slidingWindow: {} });
    assert.deepEqual(ws.setup.tools, ['browser_command', 'read_page', 'ask_agent', 'tabs', 'switch_tab', 'page_action', 'find', 'read_selection', 'click', 'type', 'look'].map(n => [n, 'BLOCKING']));
    const invoke = (name, p, who = sender) => handlers['media:realtime-' + name]({ ...p, callId }, { ...meta, sender: who });
    assert(!(await invoke('audio', { audio: Buffer.alloc(40) }, {})).ok);
    for (const n of [0, 3, 32002]) assert(!(await invoke('audio', { audio: Buffer.alloc(n) })).ok);
    assert((await invoke('audio', { audio: Buffer.alloc(4096) })).ok);
    assert.deepEqual(ws.frames, [4096]);
    for (const name of ['tool', 'transcript', 'usage']) assert(!(await invoke(name, {})).ok);
    const audio = { inlineData: { data: Buffer.alloc(4800).toString('base64'), mimeType: 'audio/pcm;rate=24000' } };
    ws.emit({ serverContent: { inputTranscription: { text: 'sk-ant-' }, modelTurn: { parts: [audio, audio] } } });
    assert.equal(events.at(-1).audio.byteLength, 4800);
    ws.emit({ serverContent: { inputTranscription: { text: 'z'.repeat(45) }, outputTranscription: { text: 'y' } } });
    const usageMetadata = { promptTokenCount: 1100, responseTokenCount: 600, promptTokensDetails: [
      { modality: 'AUDIO', tokenCount: 1000 }, { modality: 'TEXT', tokenCount: 100 }], cacheTokensDetails: [{ modality: 'AUDIO', tokenCount: 100 }],
      responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 500 }, { modality: 'TEXT', tokenCount: 100 }] };
    ws.emit({ usageMetadata, serverContent: { interrupted: true } });
    assert(events.at(-1).interrupted);
    await tick();
    assert.equal(messages[0].length, '[hidden key]'.length); assert.equal(messages[1].id, '0'.repeat(16));
    assert.equal(messages[1].model, 'gemini-live-1');
    assert.equal(rows.at(-1).provider, 'gemini');
    assert(Math.abs(rows.at(-1).usd - .00924) < 1e-10);
    // An unexpected modality is priced at the audio rate instead of ending the call.
    assert.deepEqual(require('../gemini-live').usage({ promptTokenCount: 10, promptTokensDetails: [{ modality: 'IMAGE', tokenCount: 10 }] }).audioIn, 10);
    assert(Math.abs(messages.at(-1).usd - .00924) < 1e-10);
    const ask = async (id, name = 'ask_agent', args = { goal: 'x' }) => {
      ws.emit({ toolCall: { functionCalls: [{ id, name, args }] } }); await tick();
    };
    await ask('a'); const first = events.at(-1).pending.token;
    assert(!calls && !ws.replies.length);
    assert(!(await invoke('tool-confirm', { token: first, allow: true }, {})).ok);
    await ask('b'); assert(!ws.replies.at(-1).ok && !calls);
    ws.emit({ toolCallCancellation: { ids: ['a'] } }); assert.equal(events.at(-1).pending, null);
    assert(!(await invoke('tool-confirm', { token: first, allow: true })).ok);
    await ask('a'); assert(!ws.replies.at(-1).ok && !calls);
    await ask('c'); const second = events.at(-1).pending.token;
    assert((await invoke('tool-confirm', { token: second, allow: true })).ok);
    assert.equal(calls, 1); assert.deepEqual(ws.replies.at(-1), { id: 'c', name: 'ask_agent', ok: true });
    assert(!(await invoke('tool-confirm', { token: second, allow: true })).ok);
    await ask('d', 'browser_command', { utterance: ['new', 'tab'].join(' ') });
    assert(events.at(-1).pending.token);
    await invoke('tool-confirm', { token: events.at(-1).pending.token, allow: false });
    assert(!ws.replies.at(-1).ok);
    win.emit('hide'); assert(!(await invoke('audio', { audio: Buffer.alloc(32) })).ok);
    win.emit('show'); assert((await invoke('audio', { audio: Buffer.alloc(32) })).ok);
    ws.emit({ goAway: { timeLeft: '1s' } }); await tick(); assert(ws.closed && !authority.active(sender));
    assert(!(await invoke('audio', { audio: Buffer.alloc(32) })).ok);
    assert((await connect()).ok); sender.emit('did-start-navigation'); assert(sockets.at(-1).closed);
    const limit = await connect(), later = performance.now() + 61000; performance.now = () => later;
    assert.equal((await media.realtimeCheck(P, limit)).error, 'cap'); delete performance.now;
    assert(sockets.at(-1).closed && !authority.active(sender));
    assert((await connect()).ok); capped = true; sockets.at(-1).emit({ usageMetadata }); await tick(); capped = false;
    assert(sockets.at(-1).closed && !authority.active(sender));
    assert((await connect()).ok); sockets.at(-1).close(); await tick(); assert(!authority.active(sender));
    saved.pushToTalk = true;
    const manual = await connect(), latest = sockets.at(-1);
    const packet = p => handlers['media:realtime-audio']({ ...p, callId: manual.callId }, meta);
    assert(!(await packet({ audio: Buffer.alloc(20) })).ok);
    assert((await packet({ activity: true })).ok);
    assert(!(await packet({ activity: true })).ok);
    assert((await packet({ audio: Buffer.alloc(20) })).ok);
    assert((await packet({ activity: false })).ok);
    assert(!(await packet({ audio: Buffer.alloc(20) })).ok);
    assert.deepEqual(latest.frames, ['start', 20, 'end']);
    saved.pushToTalk = false;
    const last = await connect(); assert((await handlers['media:realtime-hangup'](last, meta)).ok);
    assert(!authority.active(sender) && sockets.at(-1).closed && win.listenerCount('hide') === 0);
    assert(gates.every(g => g.provider === 'gemini' && g.stopOnCap));
  } finally { Date.now = now; delete performance.now; chat.of = original; await authority.stopSender(sender); }
}
async function playback() {
  const nodes = [], context = { currentTime: 1, createBuffer(channels, size, rate) {
    assert.equal(rate, 24000); assert.equal(channels, 1);
    return { duration: size / rate, getChannelData: () => new Float32Array(size) };
  }, createBufferSource() {
    const node = { connect() {}, disconnect() {}, stop() { this.stopped = true; }, start(t) { this.time = t; } };
    nodes.push(node); return node;
  }, async close() { this.closed = true; } };
  let released = 0;
  const client = require('../pages/realtime-client').gemini({ createContext: () => context, state() {},
    openMic: async opts => { assert.equal(opts.sampleRate, 16000); return { close() { released++; } }; } });
  await client.listen();
  const audio = new Uint8Array(4800);
  client.event({ audio }); client.event({ audio });
  assert.equal(nodes[1].time, 1.1); client.event({ interrupted: true }); assert(nodes.every(n => n.stopped));
  client.event({ audio }); assert.equal(nodes[2].time, 1);
  client.hide(); assert(nodes[2].stopped && released === 1);
  client.stop(); client.event({ audio }); assert(context.closed && nodes.length === 3);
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
    await transcription(); await voice(); await playback();
  } finally { media.abortProfile(P); media._setDeps(null); Object.assign(globalThis, original); }
  console.log('Gemini Live checks ok');
}
main().catch(e => { console.error(e.stack.split('\n').filter(line => line.includes(' at ')).join('\n')); process.exitCode = 1; });
