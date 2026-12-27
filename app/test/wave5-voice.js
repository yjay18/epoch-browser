// Synthetic voice, clocks, DOM and loopback HTTP. Never Electron, owner profiles, Keychain, microphone or sound.
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const route = require('../voice-command').routeUtterance, reading = require('../read-aloud'), media = require('../media-ai'), config = require('../media-config');
const P = { id: 'voicefixture' };
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function routes() {
  const commands = { 'new tab': '/new', 'close this tab': '/close', 'go back': 'back', 'open settings': '/settings', 'switch to Work space': '/space Work', 'reopen closed tab': '/reopen', 'mute this tab': '/mute' };
  for (const [text, command] of Object.entries(commands)) assert.equal(route(text).command, command);
  assert.equal(route('open github.com').input, 'github.com'); assert.equal(route('search for orange birds').kind, 'search');
  const close = route('close all YouTube tabs', { tabs: [{ id: 1, title: 'YouTube', url: 'https://youtube.com' }, { id: 2, title: 'Video', url: 'https://youtube.com/watch' }, { id: 3, title: 'Elsewhere' }] });
  assert.deepEqual(close.ids, [1, 2]); assert(close.needsConfirmation);
  for (const text of ["what's this page about", 'summarise this', 'summarize this page']) assert.equal(route(text).kind, 'page');
  assert.equal(route('Find three hotels for Friday').kind, 'agent');
  for (const text of ['', '   ', '...', '[noise]', 'um', null, 'x'.repeat(4001)]) assert.equal(route(text).kind, 'ignore');
  assert.equal(route('yes').kind, 'agent', 'spoken yes is never a confirmation');
  assert.equal(route('close this tab').needsConfirmation, true);
  assert.deepEqual(require('../shortcuts').validate({}), {});
  assert.equal(require('../shortcuts').effective('/talk'), 'Alt+Space');
}
function extraction() {
  const elements = [], texts = [], highlights = new Map(), state = {};
  const element = (tag, parent = null, properties = {}) => {
    const e = { tagName: tag.toUpperCase(), id: '', parentElement: parent, style: { opacity: '1', display: 'block', visibility: 'visible', webkitTextSecurity: 'none' }, getAttribute(k) { return this[k] || ''; },
      matches(selector) { return selector.split(',').some(raw => { const s = raw.trim(); return s === tag || s === 'form' && tag === 'form' || s === '[hidden]' && this.hidden || s === '[aria-hidden="true"]' && this['aria-hidden'] === 'true' || s.startsWith('[contenteditable]') && this.isContentEditable || s === '[autocomplete]' && !!this.autocomplete; }); },
      closest(selector) { for (let p = this; p; p = p.parentElement) if (selector.split(',').includes(p.tagName.toLowerCase())) return p; return null; },
      getClientRects: () => [1], getBoundingClientRect: () => ({ top: 20, bottom: 60 }), addEventListener() {}, removeEventListener() {}, getRootNode: () => document, attachShadow: () => ({replaceChildren(...nodes){state.plates=nodes;}}), setAttribute() {}, remove() {state.removed=true;},
      scrollIntoView() { state.scrolled = true; }, ...properties };
    Object.defineProperty(e, 'value', { get() { throw Error('Field value read'); } }); elements.push(e); return e;
  };
  const text = (value, parent) => { const n = { nodeType: 3, textContent: value, parentElement: parent, isConnected: true }; texts.push(n); return n; };
  const main = element('main'), p1 = element('p', main), p2 = element('p', main);
  text('Hello world. ', p1); text('Second sentence!', p1); text('Another paragraph.', p2);
  text('password-secret', element('input', main)); text('card-secret', element('p', element('form', main))); text('OTP-secret', element('span', main, { id: 'one-time-code' }));
  text('hidden-secret', element('span', element('div', main, { hidden: true }))); text('invisible-secret', element('span', main, { style: { opacity: '0' } })); text('4111 1111 1111 1111', p1);
  let cursor = 0;
  const document = { documentElement: {append() {}}, createElement: tag => element(tag), title: 'Fixture article', body: main, querySelector: () => main, createTreeWalker: () => ({ nextNode: () => texts[cursor++] || null }),
    createRange: () => ({ getClientRects: () => [{x:20,y:20,width:160,height:20},{x:20,y:40,width:80,height:20}], setStart(n, p) { state.from = [n.textContent, p]; }, setEnd(n, p) { state.to = [n.textContent, p]; } }), adoptedStyleSheets: [] };
  const window = { getSelection: () => null, addEventListener() {}, removeEventListener() {} };
  const sandbox = { window, document, NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: e => e.style, innerHeight: 800, CSS: { highlights }, Highlight: class { constructor(r) { this.range = r; } }, ShadowRoot: class {}, CSSStyleSheet: class { replaceSync() {} }, matchMedia: () => ({ matches: true }) };
  const run = (op, args) => vm.runInNewContext('(' + require('../read-aloud-page').readAloudPage + ')(' + JSON.stringify(op) + ',' + JSON.stringify(args || {}) + ')', sandbox);
  const result = run('extract');
  assert.equal(result.text, 'Hello world. Second sentence!\n\nAnother paragraph.');
  for (const marker of ['password-secret', 'card-secret', 'OTP-secret', 'hidden-secret', 'invisible-secret', '4111']) assert(!result.text.includes(marker));
  const chunks = reading.sentences(result.text);
  assert.deepEqual(chunks.map(c => c.text), ['Hello world.', 'Second sentence!', 'Another paragraph.']);
  for (const chunk of chunks) { assert.equal(result.text.slice(chunk.start, chunk.end), chunk.text); assert.equal(run('highlight', chunk), true); }
  assert.equal(highlights.size, 1); assert.equal(state.plates.length,2); assert.match(state.plates[0].style.cssText,/padding:0 2px;border-radius:3px;box-decoration-break:clone/); run('stop'); assert.equal(highlights.size, 0); assert(state.removed);
  assert.equal(reading.position(chunks, 15), 1);
  const long = reading.sentences('word '.repeat(2000)); assert(long.length > 1); assert(long.every(c => c.text.length <= 800 && c.text === 'word '.repeat(2000).slice(c.start, c.end)));
  assert.equal(reading.costCopy, undefined, 'read aloud has no cost helper copy');
}
function timerFixture() {
  let now = 0, id = 0; const timers = new Map();
  return { later(fn, delay) { const n = ++id; timers.set(n, { fn, at: now + delay }); return n; }, cancel: id => timers.delete(id),
    async advance(ms) { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); await t.fn(); } await flush(); } };
}
async function chatReplyDelivery() {
  const chatSource = fs.readFileSync(require.resolve('../pages/chat.js'), 'utf8');
  // invoke() completion and streamed renderer events are separate deliveries. Test both orders, including a saved chat.
  for (const delivery of ['late-new', 'late-saved', 'late-done', 'events-first']) {
    const reply = { id: 'answer', role: 'assistant', text: 'Fixture answer.' };
    const nodes = { input: { value: '' }, lab: { checked: false }, bg: { checked: false }, attachmentPreview: { open: false } };
    const S = { chatId: delivery === 'late-new' ? null : 'saved', busy: false, provider: 'openai', model: 'fixture',
      messages: delivery === 'late-saved' ? [{ id: 'previous', role: 'assistant', text: 'Previous reply.' }]
        : delivery === 'late-done' ? [{ ...reply, text: 'Fixture', streaming: true }] : [] };
    const chat = { S, $: id => nodes[id], document: { getElementById: id => nodes[id] }, selection: null, attachmentJob: null, mention: undefined,
      currentModel: () => 'fixture', status() {}, setBusy: on => { S.busy = on; }, loadList() {}, autosize() {}, call: p => p,
      api: {
        async send() {
          if (delivery === 'events-first') { S.chatId = 'saved'; S.messages = [reply]; }
          return { ok: true, chatId: 'saved', messageId: reply.id };
        },
        async get(id) { assert.equal(id, 'saved'); return { ok: true, chat: { messages: [reply] } }; }
      } };
    const composer = chatSource.slice(chatSource.indexOf('const drafts = new Map()'), chatSource.indexOf('let opening ='));
    vm.runInNewContext(composer + chatSource.slice(chatSource.indexOf('let startingChat;'), chatSource.indexOf('async function stop()')), chat);
    const time = timerFixture(); let events, spoken, finishSpeech, failure;
    const voice = require('../pages/chat-voice').createAudio({ ...time,
      openMic: async opts => { events = opts; return { close() {} }; }, transcribe: async () => ({ ok: true, text: 'Tell me about the coast' }),
      send: text => { nodes.input.value = text; return chat.send(); },
      speak: text => { spoken = text; return new Promise(resolve => { finishSpeech = resolve; }); },
      cancelSpeech() {}, state() {}, error: e => { failure = e; } });
    await voice.start(); events.onSpeechStart(); const turn = events.onSpeechEnd(new Blob(['fake'])); await flush();
    // Deliver the events after invoke has resolved: the reply may appear even after the old loop already stopped.
    S.chatId = 'saved'; S.messages = [reply];
    assert.equal(failure, undefined, delivery + ': ' + failure);
    assert.equal(spoken, reply.text, delivery); assert.equal(voice.phase(), 'speaking', delivery); assert(voice.active(), delivery);
    assert.equal(nodes.input.value, '', 'the completed voice turn does not reappear as a draft');
    finishSpeech(true); await turn; voice.stop();
  }
}
async function voiceLoop() {
  const time = timerFixture(), states = [], errors = []; let events, spoken, speechResolve, cancelled = 0, sent = 0, mic = 0;
  const voice = require('../pages/chat-voice').createAudio({ ...time,
    openMic: async opts => { mic++; events = opts; return { close() {} }; }, transcribe: async () => ({ ok: true, text: 'Hello Epoch' }),
    send: async () => { sent++; return 'Hello owner.'; }, speak: text => { spoken = text; return new Promise(r => { speechResolve = r; }); },
    cancelSpeech: () => { cancelled++; speechResolve?.(false); }, cancelSend() {}, stopMedia() {}, state: (on, phase) => states.push([on, phase]), error: e => errors.push(e) });
  await voice.start(); assert.equal(mic, 1); events.onSpeechStart(); const first = events.onSpeechEnd(new Blob(['fake'])); await flush();
  assert.equal(sent, 1); assert.equal(spoken, 'Hello owner.'); assert.equal(voice.phase(), 'speaking');
  events.onSpeechStart(); await flush(); assert.equal(voice.phase(), 'listening'); assert(cancelled > 0); await first;
  voice.hide(); assert(!voice.active()); await time.advance(120000); assert(!voice.active());
  await voice.start(); await time.advance(119999); assert(voice.active()); await time.advance(1); assert(!voice.active()); assert(errors.some(e => e.includes('2 minutes')));
  let capEvents; const capLoop = require('../pages/chat-voice').createAudio({ ...time, openMic: async events => { capEvents = events; return { close() {} }; }, transcribe: async () => ({ ok: true, text: 'Hello' }), send: async () => 'Hello.', speak: async () => ({ ok: false, message: 'Stopped at your spending cap' }), cancelSpeech() {}, state() {}, error: e => errors.push(e) });
  await capLoop.start(); capEvents.onSpeechStart(); await time.advance(120000); assert(capLoop.active(), 'continuous speech is not idle silence'); await capEvents.onSpeechEnd(new Blob(['fake'])); assert(!capLoop.active()); assert.equal(errors.at(-1), 'Stopped at your spending cap');
  let release; const pending = require('../pages/chat-voice').createAudio({ ...time, openMic: () => new Promise(r => release = r), state() {}, cancelSpeech() {}, stopMedia() {}, stopListening() {}, transcribe() {}, send() {}, speak() {} });
  const starting = pending.start(); pending.stop(); let closed = false; release({ close() { closed = true; } }); await starting; assert(closed, 'late mic closes after Stop');
}
async function noDevices() {
  const events = {}; let microphones = 0, sounds = 0;
  const node = () => ({ children: [], style: { setProperty() {} }, classList: { toggle() {} }, setAttribute() {}, append(n) { this.children.push(n); }, remove() {} });
  const window = { epochMedia: { capabilities: async () => ({ ok: true, isTest: true }), stop: async () => ({ ok: true }) }, addEventListener: (n, f) => events[n] = f };
  const sandbox = { window, document: { hidden: false, createElement: node, body: { append() {} }, addEventListener: (n, f) => events[n] = f }, Blob, Uint8Array, ArrayBuffer, queueMicrotask, setTimeout, clearTimeout,
    navigator: { mediaDevices: { getUserMedia() { microphones++; throw Error(); } } }, Audio: function () { sounds++; throw Error(); } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/audio-capture'), 'utf8'), sandbox);
  const c = await window.EpochAudio.openMic({ capture: true }); assert(c.fake); assert((await c.finish()).size); await window.EpochAudio.play(new Uint8Array([1])).finished;
  events.pagehide(); assert.equal(microphones, 0); assert.equal(sounds, 0);
}
function dependencies() {
  const rows = [], gates = [], settings = { ...config.DEFAULTS }; let capped = false;
  return { rows, gates, settings, cap: v => capped = v, value: { providers: require('../providers'), keys: { get: () => 'synthetic-private-key' }, settings: { of: () => ({ get: () => settings }) },
    usage: { FEATURES: ['voice'], record: row => rows.push(row), capGate: async args => { gates.push(args); return capped ? 'stop' : 'ok'; } } } };
}
async function realtimeWire() {
  const server = await require('./media-fake').create(), d = dependencies();
  media._setDeps(d.value); media._setBase(server.base);
  try {
    const offer = 'v=0\r\ns=Epoch fake offer\r\n';
    let r = await media.realtimeConnect(P, { sdp: offer, feature: 'voice' }); assert(r.ok); assert(!JSON.stringify(r).includes('synthetic-private-key'));
    const req = server.requests.at(-1); assert.deepEqual(req.fields.map(f => f.name), ['sdp', 'session']); assert.equal(req.session.type, 'realtime'); assert.equal(req.session.model, 'gpt-realtime-2.1'); assert.equal(req.session.audio.output.voice, 'marin'); assert.equal(req.session.audio.input.turn_detection.type, 'semantic_vad'); assert.equal(req.session.tools.length, 11); assert.equal(req.session.audio.input.transcription.model, 'gpt-transcribe');
    const u = { audioIn: 1000, audioOut: 2000, textIn: 100, textOut: 200, cachedAudioIn: 500 };
    assert(Math.abs(media.realtimeUsageCost('gpt-realtime-2.1', u) - .1654) < 1e-12);
    assert.equal(media.realtimeUsageCost('gpt-realtime-2.1', { ...u, audioIn: '2' }), null);
    assert(Math.abs(media.realtimeUsageCost('gpt-realtime-2.1-mini', u) - .05069) < 1e-12);
    const row0 = d.rows.length; const usage = await media.realtimeUsage(P, { callId: r.callId, responseId: 'r1', usage: u }); assert(usage.ok && usage.usd > 0);
    await media.realtimeUsage(P, { callId: r.callId, responseId: 'r1', usage: u }); assert.equal(d.rows.length, row0 + 1, 'usage deduplicated');
    assert.equal((await media.realtimeUsage({ id: 'other' }, { callId: r.callId, responseId: 'r2', usage: u })).ok, false);
    d.cap(true); assert.equal((await media.realtimeUsage(P, { callId: r.callId, responseId: 'r2', usage: u })).error, 'cap'); d.cap(false);
    await media.realtimeHangup(P, r); assert(server.requests.at(-1).path.endsWith('/hangup'));
    d.settings.realtimeVoice = 'cedar';
    server.fail(404); r = await media.realtimeConnect(P, { sdp: offer, feature: 'voice' }); assert(r.ok);
    assert.equal(server.requests.at(-2).json.session.audio.output.voice, 'cedar');
    assert(server.requests.some(r => r.path.endsWith('/client_secrets'))); assert(server.requests.at(-1).sdpSize > 0); assert(!JSON.stringify(r).includes('ephemeral')); await media.realtimeHangup(P, r);
    server.fail(400, 'unknown endpoint'); r = await media.realtimeConnect(P, { sdp: offer, feature: 'voice' }); assert(r.ok); await media.realtimeHangup(P, r);
    server.fail(400, 'synthetic-private-key'); r = await media.realtimeConnect(P, { sdp: offer, feature: 'voice' }); assert.equal(r.error, 'api'); assert.match(r.message, /400/); assert(!r.message.includes('synthetic'));
    d.cap(true); const calls = server.requests.length; assert.equal((await media.realtimeConnect(P, { sdp: offer, feature: 'voice' })).error, 'cap'); assert.equal(server.requests.length, calls);
    assert.equal((await media.realtimeConnect(P, { sdp: 'not SDP', feature: 'voice' })).error, 'bad-input');
    const oldFetch = globalThis.fetch; d.cap(false);
    try { globalThis.fetch = async () => new Response('v=0\r\ns=synthetic-private-key\r\n', { status: 201, headers: { 'Content-Type': 'application/sdp', location: '/v1/realtime/calls/test' } }); const leak = await media.realtimeConnect(P, { sdp: offer, feature: 'voice' }); assert.equal(leak.ok, false); assert(!JSON.stringify(leak).includes('synthetic-private-key')); }
    finally { globalThis.fetch = oldFetch; }
  } finally { media._setBase(null); media._setDeps(null); await server.close(); }
}
async function realtimeEvents() {
  const events = [], transcripts = [], meters = [], states = [], ended = [];
  const C = require('../pages/realtime-client'); let tapped = 0;
  const client = C.create({ transport: { send: e => events.push(e), close: () => events.push({ type: 'closed' }) }, transcript: p => transcripts.push(p), meter: p => { meters.push(p); return { ok: true, usd: .21 }; },
    tool: async (name, args) => name === 'browser_command' ? { ok: true, needsTap: true, token: 'one-tap', text: args.utterance } : { ok: true, untrusted_page_data: 'page text', untrusted: true }, confirmTool: async token => { assert.equal(token, 'one-tap'); tapped++; return { ok: true }; }, state: s => states.push(s), end: e => ended.push(e) });
  assert.equal(client.update, undefined, 'voice selection stays in main at session creation');
  await client.event({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u', transcript: 'Hello' });
  await client.event({ type: 'response.created' }); await client.event({ type: 'response.output_audio_transcript.delta', item_id: 'a', delta: 'Hel' });
  await client.event({ type: 'response.audio_transcript.delta', item_id: 'a', delta: 'lo' }); await client.event({ type: 'response.audio_transcript.done', item_id: 'a', transcript: 'Hello' });
  assert.equal(transcripts.at(-1).text, 'Hello'); assert(transcripts.at(-1).done);
  await client.event({ type: 'input_audio_buffer.speech_started' }); assert(events.some(e => e.type === 'output_audio_buffer.clear')); assert(events.some(e => e.type === 'response.cancel'));
  await client.event({ type: 'response.function_call_arguments.done', call_id: 'tool', name: 'read_page', arguments: '{}' }); assert(events.some(e => e.item?.type === 'function_call_output')); assert(events.some(e => e.type === 'response.create'));
  await client.event({ type: 'response.function_call_arguments.done', call_id: 'close', name: 'browser_command', arguments: '{"utterance":"close all YouTube tabs"}' }); assert(states.at(-1).pending); assert.equal(tapped, 0);
  await client.event({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'yes', transcript: 'yes' }); assert.equal(tapped, 0, 'speech never confirms');
  await client.confirm(true); assert.equal(tapped, 1);
  const done = { type: 'response.done', response: { id: 'r', usage: { input_tokens: 10, output_tokens: 20, input_token_details: { audio_tokens: 8, text_tokens: 2 }, output_token_details: { audio_tokens: 18, text_tokens: 2 } } } };
  await client.event(done); await client.event(done); assert.equal(meters.length, 1);
  client.stop(); assert(!client.active());
  const capped = C.create({ transport: { send() {}, close() {} }, meter: async () => ({ ok: false, message: 'Stopped at your spending cap' }), end: e => ended.push(e) }); await capped.event(done); assert(!capped.active()); assert(ended.at(-1).includes('cap'));
  const cached = C.usageTokens({ input_tokens: 100, output_tokens: 0, input_token_details: {
    text_tokens: 60, audio_tokens: 40, cached_tokens: 30, cached_tokens_details: { text_tokens: 20, audio_tokens: 10 } } });
  assert.deepEqual(cached, { textIn: 40, audioIn: 30, cachedTextIn: 20, cachedAudioIn: 10, textOut: 0, audioOut: 0 });
  assert(Math.abs(media.realtimeUsageCost('gpt-realtime-2.1-mini', cached) - .0003282) < 1e-12);
  assert.equal(C.usageTokens({ input_tokens: -1, output_tokens: 0 }), null);
}
function settings() {
  const path = require('node:path'), dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'epoch-media-migration-'));
  try {
    const kept = { speed: 1.75, voice: 'system:Fixture', geminiVoice: 'Kore', captionsLanguage: 'fr', translateTo: 'en', siteCaptions: true,
      realtimeVoice: 'ash', voiceEngine: 'realtime', realtimeMaxMinutes: 7, naturalVoice: false, notesSaveTranscript: false, describeMissingAlt: true };
    const models = { liveModel: 'gpt-live-1.2', liveVoice: 'marin', personality: 'default', customPersonality: '',
      replyEagerness: 'medium', pushToTalk: false, chimeIn: false, standby: false, sttModel: 'gpt-transcribe', ttsModel: 'gpt-realtime-2.1-mini', imageModel: 'gpt-image-2.6-flare', realtimeModel: 'gpt-realtime-2.1' };
    const load = values => {
      fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ v: 1, media: { ...kept, ...values } }));
      const settings = require('../settings-store').create({ userData: dir });
      try { return settings.get('media'); } finally { settings.dispose(); }
    };
    assert.deepEqual(load({ sttModel: 'whisper-1', ttsModel: 'tts-1-hd', imageModel: 'gpt-image-1.5', realtimeModel: 'gpt-realtime-mini' }), { ...kept, ...models });
    for (const key of Object.keys(models)) if (key !== 'customPersonality') assert.deepEqual(load({ [key]: 'unknown-model' }), { ...kept, ...models });
    const gemini = { sttModel: 'gemini-transcribe-1', ttsModel: 'gemini-3.8-flash-lite-tts', imageModel: 'gemini-3.1-flash-lite-image', geminiVoice: 'Sulafat' };
    assert.deepEqual(load({ ...gemini, realtimeModel: 'unknown' }), { ...kept, ...models, ...gemini });
    assert.deepEqual(load({ geminiVoice: undefined }), { ...kept, ...models });
    assert.equal(new Set(config.GEMINI_VOICES).size, 30);
    assert.equal(new Set(config.LIVE_VOICES).size, 39);
    assert.equal(config.LIVE_VOICES[0], 'marin');
    const voices = { voice: 'echo', realtimeVoice: 'cedar', geminiVoice: 'Puck', liveVoice: 'luciernaga' };
    for (const field of Object.keys(voices)) {
      const prefs = { ...voices, personality: 'warm', standby: true };
      assert.deepEqual(load({ ...prefs, [field]: 'unknown' }), { ...kept, ...models, ...prefs, [field]: config.DEFAULTS[field] });
      assert.throws(() => config.validate({ [field]: 'unknown' }));
    }
    assert.throws(() => config.validate({ geminiVoice: 'marin' }));
    assert.equal(config.modelFor('ttsModel', gemini.ttsModel, ['openai']), models.ttsModel);
    assert.equal(config.modelFor('imageModel', models.imageModel, ['gemini']), 'gemini-nano-banana-3');
    assert.equal(config.modelFor('ttsModel', gemini.ttsModel, ['openai', 'gemini']), gemini.ttsModel);
    assert.equal(config.modelFor('realtimeModel', models.realtimeModel, ['gemini']), 'gemini-live-1');
    assert.equal(config.modelFor('realtimeModel', 'gemini-live-1', ['openai']), models.realtimeModel);
    assert.deepEqual(load({ voiceEngine: 'obsolete', realtimeModel: 'gemini-live-1' }),
      { ...kept, ...models, voiceEngine: 'standard', realtimeModel: 'gemini-live-1' });
    assert.equal(config.modelFor('liveModel', 'gpt-live-1.2', ['gemini']), 'gemini-live-duplex-1');
    assert.equal(load({ voiceEngine: 'live', liveModel: 'gemini-live-duplex-1' }).voiceEngine, 'live');
    assert.equal(config.modelFor('sttModel', models.sttModel, []), undefined);
    assert.deepEqual(load({ voice: 'nova', realtimeVoice: 'onyx', imageModel: 'gpt-image-2.6-sunburst' }),
      { ...kept, ...models, voice: 'alloy', realtimeVoice: 'marin', imageModel: 'gpt-image-2.6-sunburst' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(config.validate({}).voiceEngine, 'standard'); assert.equal(config.validate({}).realtimeMaxMinutes, 30);
  const store = require('../settings-store').create({});
  try {
    const sample = require('node:crypto').randomUUID(), key = 'sk-' + sample;
    assert(store.set('media', { personality: 'custom', customPersonality: '\0' + sample + '\u007f\u0085\u2028\u202e' }).ok);
    assert(store.get('media.customPersonality') === sample);
    assert(!Object.hasOwn(config.playbackSettings(store.get('media')), 'customPersonality'));
    for (const input of [key, 'sk-\n' + sample, 'sk-\0' + sample, 'x'.repeat(601), 42]) {
      const r = store.set('media.customPersonality', input);
      assert(!r.ok && !r.message.includes(sample) && store.get('media.customPersonality') === sample);
      const migrated = config.validate({ customPersonality: input, speed: 2 }, { saved: true });
      assert(!migrated.customPersonality && migrated.speed === 2);
    }
    assert(store.set('media.customPersonality', 'x'.repeat(600)).ok);
    assert(!store.set('media.personality', 'other').ok);
  } finally { store.dispose(); }
  for (const patch of [{ liveModel: 'gemini-live-1' }, { replyEagerness: 'auto' }, { pushToTalk: 1 }, { standby: 10 }, { chimeIn: 'yes' }, { voiceEngine: 'other' }, { realtimeModel: 'other' }, { realtimeVoice: 'other' }, { realtimeMaxMinutes: 0 }, { realtimeMaxMinutes: 121 }, { realtimeMaxMinutes: 1.5 }]) assert.throws(() => config.validate(patch));
  assert.equal(require('../settings-store').create({}).set('media', { ...config.DEFAULTS, voiceEngine: 'realtime', realtimeMaxMinutes: 120 }).ok, true);
}
async function ipcBoundaries() {
  const { EventEmitter } = require('node:events'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-voice-ipc-')), profile = { id: 'voiceipc', dir };
  const commands = require('../command-sources'), original = commands.inShell, actions = require('../tab-actions'), originalEdits = actions.chatTurn, handlers = {}, sent = [], agentGoals = [];
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: (name, value) => sent.push({ name, value }) }), forged = new EventEmitter();
  const list = [{ id: 1, title: 'YouTube one', url: 'https://youtube.com/one' }, { id: 2, title: 'YouTube two', url: 'https://youtube.com/two' }];
  const W = { profile, shellView: { webContents: sender }, win: Object.assign(new EventEmitter(), { isDestroyed: () => false }), tabs: { list: () => ({ tabs: list }), activeId: () => 1, navigate: (_id, url) => { sent.push({ url }); return true; } } };
  const meta = { sender, profile, W }, ctx = { isTest: true, handle: (channel, fn, from) => { handlers[channel] = fn; if (channel.startsWith('media:realtime-')) assert.equal(from, 'chat'); },
    useWindow: () => true, runVoiceAgent: async (_W, goal, tainted) => { agentGoals.push({ goal, tainted }); return { ok: true, summary: 'Fixture task' }; }, windows: () => [W] };
  const d = dependencies(); d.value.settings = require('../settings-store');
  try {
    let focused = 0; sender.focus = () => focused++;
    const input = require('../voice-command').input, key = { type: 'keyDown', key: ' ', code: 'Space', alt: true }, event = { preventDefault() {} };
    input(W, event, key); assert.equal(focused, 1, 'push-to-talk focuses the trusted shell before capture'); assert(W.voiceHeld);
    input(W, event, { ...key, type: 'keyUp' }); assert.equal(W.voiceHeld, false);
    input(W, event, key); W.win.emit('blur'); assert.equal(sent.at(-1).value.cancel, true); assert.equal(W.voiceHeld, false);
    commands.inShell = async (_P, command) => { sent.push({ command }); return { ok: true }; };
    actions.chatTurn = (_P, _tabs, options) => ({ async call(name, args) { assert.equal(name, 'close_tabs'); assert(await options.confirm()); assert(options.tainted()); sent.push({ closed: args.ids }); return { ok: true, closed: args.ids.length }; }, keep() {} });
    require('../voice-command').register(ctx); require('../voice-realtime').register(ctx); media._setDeps(d.value);
    const prepare = text => handlers['voice:prepare']({ text }, meta), execute = (token, tapped) => handlers['voice:execute']({ token, tapped }, meta);
    let p = prepare('new tab'); assert((await execute(p.token)).ok); assert.equal(sent.at(-1).command, '/new');
    p = prepare('close all YouTube tabs'); assert.equal((await execute(p.token, false)).ok, false); assert(!sent.some(p => p.closed));
    p = prepare('close all YouTube tabs'); list[0].url += '#changed'; assert.equal((await execute(p.token, true)).ok, false, 'stale target rejected');
    p = prepare('close all YouTube tabs'); assert((await execute(p.token, true)).ok); assert.deepEqual(sent.at(-1).closed, [1, 2]);
    p = prepare('new tab'); assert.equal((await handlers['voice:execute']({ token: p.token }, { ...meta, sender: forged })).ok, false);
    assert.equal(prepare('sk-' + 'x'.repeat(40)).ok, false);
    const call = await handlers['media:realtime-connect']({ sdp: 'v=0\r\ns=fixture\r\n' }, meta); assert(call.ok);
    assert.equal((await handlers['media:realtime-usage']({ callId: call.callId }, { ...meta, sender: forged })).ok, false);
    const tool = (toolId, name, args) => handlers['media:realtime-tool']({ callId: call.callId, toolId, name, args }, meta);
    const destructive = await tool('t1', 'browser_command', { utterance: 'close all YouTube tabs' }); assert(destructive.needsTap);
    assert.equal((await handlers['media:realtime-tool-confirm']({ callId: call.callId, token: destructive.token, allow: false }, meta)).ok, false);
    const next = await tool('t2', 'ask_agent', { goal: 'Find a lighthouse' }); assert(next.needsTap, 'Cancel releases the pending main-process card');
    assert.equal(agentGoals.length, 0); assert((await handlers['media:realtime-tool-confirm']({ callId: call.callId, token: next.token, allow: true }, meta)).ok);
    assert.deepEqual(agentGoals, [{ goal: 'Find a lighthouse', tainted: true }]);
    assert.equal((await tool('t2', 'ask_agent', { goal: 'Try again' })).ok, false, 'tool ids deduplicated');
    assert.equal((await handlers['media:realtime-transcript']({ callId: call.callId, role: 'system' }, meta)).ok, false);
    await handlers['media:realtime-hangup']({ callId: call.callId }, meta);
    assert.equal((await handlers['media:realtime-usage']({ callId: call.callId }, meta)).ok, false);
    assert.equal(media.realtimeUsageCost('gpt-realtime-2.1', { audioIn: Infinity }), null);
    const memorySettings = require('../settings-store').create({}); require('../chat-store')._setDeps({ settings: { of: () => memorySettings } });
    const C = require('../chat-store').create({ profile: { id: 'privatevoice', incognito: true }, userData: dir }); await C.ready;
    const user = await C.voiceMessage({ role: 'user', text: 'Hello', realtime: true });
    const assistant = await C.voiceMessage({ chatId: user.chatId, role: 'assistant', text: 'Hi', realtime: true, model: 'gemini-live-1', tainted: true }); await C.queue;
    assert.equal(C._chats()[0].messages[1].provider, 'gemini');
    const other = await C.voiceMessage({ role: 'user', text: 'Another chat', realtime: true }); assert.equal(C._chats()[0].id, other.chatId);
    await C.voiceMessage({ chatId: user.chatId, role: 'user', text: 'Back here', realtime: true }); await C.queue;
    assert.equal(C._chats()[0].id, user.chatId, '457: the chat spoken in moves to the front, so it is never the oldest one dropped');
    assert(user.ok && assistant.ok); assert.equal(C._chats()[0].model, require('../settings-store').DEFAULTS.ai.model, 'Realtime history keeps the normal typed-chat model'); assert.equal(C._chats()[0].messages[0].voice, 'realtime'); assert.equal(C._chats()[0].messages[1].tabTainted, true); assert.equal(C._chats()[0].messages[1].dashboardTainted, true); assert(!fs.existsSync(path.join(dir, 'chats.bin')), 'private voice transcript never persists'); C.dispose();
  } finally {
    await require('../voice-realtime').stopSender(sender); require('../chat-store')._setDeps({ settings: require('../settings-store') }); commands.inShell = original; actions.chatTurn = originalEdits; media._setDeps(null); fs.rmSync(dir, { recursive: true, force: true });
  }
}

function readAloudMultiWindow() {
  const ra = require('../read-aloud'), tabs = require('../tabs'), origOf = tabs.of;
  const f1 = { id: 'main-1' }, f2 = { id: 'main-2' }, sub2 = { id: 'sub-2' };
  const wc1 = { mainFrame: f1, getURL: () => 'https://one.test/', isDestroyed: () => false };
  const wc2 = { mainFrame: f2, getURL: () => 'https://two.test/', isDestroyed: () => false };
  const W1 = { profile: P, tabs: { has: id => id === 1, wcOf: id => id === 1 ? wc1 : null } };
  const W2 = { profile: P, tabs: { has: id => id === 2, wcOf: id => id === 2 ? wc2 : null } };
  tabs.of = () => W1.tabs;
  try {
    ra.register({ handle() {}, windows: () => [W1, W2] });
    assert.equal(ra.menuItems(2, { selectionText: 'Hello world', isEditable: false, frame: f2 }, P).length, 1, 'Read aloud menu item appears for main-frame selection in a second window');
    assert.equal(ra.menuItems(2, { selectionText: 'Hello world', isEditable: false, frame: sub2 }, P).length, 0, 'Read aloud still refuses subframe selection in a second window');
  } finally { tabs.of = origOf; }
}
async function main() { routes(); extraction(); settings(); await chatReplyDelivery(); await voiceLoop(); await noDevices(); await realtimeWire(); await realtimeEvents(); await ipcBoundaries(); readAloudMultiWindow(); console.log('wave5-voice checks ok'); }
module.exports = { main };
if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 1; });
