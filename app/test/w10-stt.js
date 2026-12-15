'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const protocol = require('../transcription'), media = require('../media-ai'), config = require('../media-config');
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(fn) { const end = Date.now() + 3000; while (!fn() && Date.now() < end) await pause(10); assert(fn(), 'timed out'); }
function reducer() {
  const sent = [], rows = []; let closed = 0, failed = 0;
  const c = protocol.create({ send: e => sent.push(e), close: () => closed++, segment: p => rows.push(p), failure: () => failed++, redact: require('../media-text').redact });
  assert.deepEqual(protocol.session('en'), { type: 'transcription', audio: { input: { format: { type: 'audio/pcm', rate: 24000 }, transcription: { model: 'gpt-live-transcribe', delay: 'low', languages: ['en'] }, turn_detection: null } } });
  assert.equal(protocol.session('auto').audio.input.transcription.languages, undefined);
  assert.equal(protocol.session().audio.input.transcription.language, undefined);
  c.event({ type: 'input_audio_buffer.committed', item_id: 'a' }); c.event({ type: 'input_audio_buffer.committed', item_id: 'b' });
  c.event({ type: protocol.EVENTS.delta, item_id: 'a', delta: 'hello ' }); c.event({ type: protocol.EVENTS.delta, item_id: 'a', delta: 'world' });
  assert.equal(rows.at(-1).text, 'hello '); assert.equal(rows.at(-1).done, false);
  c.event({ type: protocol.EVENTS.completed, item_id: 'b', transcript: 'second' }); assert(!rows.some(r => r.done));
  c.event({ type: protocol.EVENTS.completed, item_id: 'a', transcript: 'Hello world.' });
  assert.deepEqual(rows.filter(r => r.done).map(r => r.text), ['Hello world.', 'second']);
  c.event({ type: protocol.EVENTS.completed, item_id: 'a', transcript: 'duplicate' }); assert.equal(rows.filter(r => r.done).length, 2);
  // A later turn's delta/completion may precede either commit acknowledgement.
  c.event({ type: protocol.EVENTS.delta, item_id: 'd', content_index: 0, delta: 'later ' });
  c.event({ type: protocol.EVENTS.completed, item_id: 'd', content_index: 0, transcript: 'fourth' });
  c.event({ type: protocol.EVENTS.completed, item_id: 'c', content_index: 0, transcript: 'third' });
  assert.equal(rows.filter(r => r.done).length, 2, 'unacknowledged completions wait for commit order');
  c.event({ type: 'input_audio_buffer.committed', item_id: 'c' }); c.event({ type: 'input_audio_buffer.committed', item_id: 'd' });
  assert.deepEqual(rows.filter(r => r.done).map(r => r.text), ['Hello world.', 'second', 'third', 'fourth']);
  c.event({ type: protocol.EVENTS.delta, item_id: 'other-part', content_index: 1, delta: 'wrong audio ' }); assert(!rows.some(r => r.id === 'other-part'));
  c.append(Buffer.alloc(48000, 40)); c.append(Buffer.alloc(48000)); assert(sent.some(e => e.type === 'input_audio_buffer.append')); assert(sent.some(e => e.type === 'input_audio_buffer.commit'));
  assert.equal(sent[0].audio, Buffer.alloc(48000, 40).toString('base64'));
  assert.equal(c.append(Buffer.alloc(48001)), false);
  c.event({ type: 'error' }); c.event({ type: 'error' }); assert.equal(closed, 1); assert.equal(failed, 1);
  const before = rows.length; c.event({ type: protocol.EVENTS.delta, item_id: 'late', delta: 'late' }); c.append(Buffer.alloc(24000)); assert.equal(rows.length, before);
  const d = protocol.create({ send() {}, close() {}, segment() { throw Error('late'); }, failure() { throw Error('Stop cannot reconnect'); } }); d.stop(); d.fail();
  const redacted = [], clean = protocol.create({ send() {}, close() {}, segment: p => redacted.push(p.text), failure() {}, redact: require('../media-text').redact });
  clean.event({ type: protocol.EVENTS.delta, item_id: 'secret', delta: 'sk-ant-' }); assert.equal(redacted.at(-1), '');
  clean.event({ type: protocol.EVENTS.delta, item_id: 'secret', delta: 'x'.repeat(45) + ' ' }); assert(!redacted.at(-1).includes('sk-ant'));
  clean.event({ type: protocol.EVENTS.completed, item_id: 'secret', transcript: 'sk-ant-' + 'x'.repeat(45) }); assert(!redacted.at(-1).includes('sk-ant')); clean.stop();
  const input = Buffer.alloc(3200); input.writeInt16LE(1000, 2); assert.equal(protocol.resample16(input).length, 4800);
  const vad = [], v = protocol.create({ send: e => vad.push(e), close() {}, segment() {}, failure() {} });
  v.append(Buffer.alloc(4800, 40)); v.append(Buffer.alloc(33600)); assert.equal(vad.filter(e => e.type === 'input_audio_buffer.commit').length, 0);
  v.append(Buffer.alloc(4800)); assert.equal(vad.filter(e => e.type === 'input_audio_buffer.commit').length, 1, 'client commits at 800 ms of silence');
  v.commit(); assert.equal(vad.filter(e => e.type === 'input_audio_buffer.commit').length, 1, 'no duplicate empty commit');
  for (let i = 0; i < 15; i++) v.append(Buffer.alloc(48000, 40)); assert.equal(vad.filter(e => e.type === 'input_audio_buffer.commit').length, 2, 'continuous speech is segmented');
  v.event({ type: protocol.EVENTS.failed, item_id: 'failed', content_index: 0, error: { message: 'synthetic' } }); assert(!v.active());
}
async function transport() {
  const fake = await require('./stt-fixture').create(), rows = [], gates = [], P = { id: 'w10-fake' }; let cap = false, keyed = true;
  media._setBase(fake.base); media._setDeps({ keys: { get: () => keyed ? 'synthetic-stt-key' : null }, transcriptionTransport: require('./stt-fixture').nodeTransport,
    settings: { of: () => ({ get: () => config.DEFAULTS }) }, usage: { FEATURES: ['captions','notes','voice'], capGate: async p => { gates.push(p); return cap ? 'stop' : 'ok'; }, record: p => rows.push(p) } });
  try {
    const segments = []; let fallback = 0, ended = 0;
    const ctrl = new AbortController(), c = await media.streamTranscription(P, { feature: 'captions', signal: ctrl.signal, segment: p => segments.push(p), fallback: () => fallback++, end: () => ended++ }); assert(c.ok);
    c.append(Buffer.alloc(24000, 40)); await until(() => segments.some(p => !p.done)); assert(!segments.some(p => p.done));
    c.commit(); await until(() => segments.some(p => p.done)); assert.equal(segments.at(-1).text, 'Words as you speak.');
    ctrl.abort(); assert(!c.active); assert(rows.some(r => r.model === protocol.MODEL && r.est && r.usd > 0)); assert(gates.every(g => g.stopOnCap)); assert.equal(fallback, 0);
    const c2 = await media.streamTranscription(P, { feature: 'voice', fallback: () => fallback++ }); assert(c2.ok); fake.error(); await until(() => fallback === 1); assert(!c2.active); fake.drop(); await pause(20); assert.equal(fallback, 1, 'one fallback, no reconnect');
    cap = true; assert.equal((await media.streamTranscription(P, { feature: 'notes' })).error, 'cap'); cap = false;
    keyed = false; const count = fake.requests.length; assert.equal((await media.streamTranscription(P, { feature: 'voice' })).error, 'no-key'); assert.equal(fake.requests.length, count); keyed = true;
    fake.reject(true); assert.equal((await media.streamTranscription(P, { feature: 'voice' })).error, 'api'); fake.reject(false);
    const c3 = await media.streamTranscription(P, { feature: 'voice', end: () => ended++ }); c3.append(Buffer.alloc(24000)); cap = true; await until(() => ended === 1); assert(!c3.active); cap = false;
    const privateP = { id: 'w10-private', incognito: true }; require('../incognito').setAi(privateP, true);
    const c4 = await media.streamTranscription(privateP, { feature: 'captions' }); c4.append(Buffer.alloc(24000)); c4.stop(); assert(rows.at(-1).transient); require('../incognito').setAi(privateP, false);
    assert(fake.requests.every(p => p === '/v1/realtime/client_secrets'));
    assert.deepEqual(fake.sessions[0], protocol.session());
    assert(fake.connections.length > 0 && fake.connections.every(r => r.host === new URL(fake.base).host && r.path === '/v1/realtime?intent=transcription'), 'sockets use the same override as auth, without a model query');
    // The existing provider override also drives both transports when no media override is set.
    const providers = require('../providers'); media._setBase(null); providers._setBase('openai', { baseUrl: fake.base });
    try { const c5 = await media.streamTranscription(P, { feature: 'voice', isTest: true }); assert(c5.ok); c5.stop(); }
    finally { providers._setBase('openai', null); }
    const fetch = globalThis.fetch; let requests = 0;
    globalThis.fetch = () => { requests++; throw Error('Tests must not reach the network'); };
    try { assert.equal((await media.streamTranscription(P, { feature: 'captions', isTest: true })).ok, false); assert.equal(requests, 0, 'test mode refuses the real endpoint before auth or sockets'); }
    finally { globalThis.fetch = fetch; }
  } finally { media._setDeps(null); media._setBase(null); await fake.close(); }
}
async function captions() {
  const { captionText } = require('../shell/captions');
  assert.equal(captionText({ interim: 'Partial words', lines: [{ text: 'Earlier final' }] }), 'Partial words');
  assert.equal(captionText({ interim: '', lines: [{ text: 'Completed words' }] }), 'Completed words');
  assert.equal(captionText({ site: true, siteText: '', lines: [{ text: 'Expired cue' }] }), '');
  const C = require('../captions'), { EventEmitter } = require('node:events'), events = [], W = { profile: { id: 'w10-captions' }, shellView: { webContents: { isDestroyed: () => false, send: (_ch, value) => events.push(value) } } };
  C.register({ isTest: true, handle() {} });
  const s = { W, tab: { id: 1 }, mode: 'captions', active: true, started: Date.now(), ctrl: new AbortController(), queue: Promise.resolve(), lines: [], transcript: '', usd: 0, language: 'auto', translateTo: '' };
  C.segment(s, 'Tab', { id: 'one', text: 'as you', done: false }); assert.equal(events.at(-1).interim, 'as you'); assert.equal(s.lines.length, 0);
  C.segment(s, 'Tab', { id: 'one', text: 'As you speak.', done: true }); await s.queue; assert.equal(s.lines[0].text, 'As you speak.'); assert.equal(events.at(-1).interim, '');
  C.segment(s, 'Tab', { id: 'two', text: 'you speak. Next line.', done: true }); await s.queue; assert.equal(s.lines.at(-1).text, 'you speak. Next line.');
  s.mode = 'notes'; s.lines = []; C.segment(s, 'Mic', { text: 'unfinished', done: false }); assert.equal(s.transcript, '');
  C.segment(s, 'Mic', { text: 'My words.', done: true }); C.segment(s, 'Tab', { text: 'Their words.', done: true }); await s.queue; assert.equal(s.transcript, 'Mic: My words.\nTab: Their words.');
  const siteState = { ...s, mode: 'captions', site: true, transcript: '', lines: [], queue: Promise.resolve(), ctrl: new AbortController(), translateTo: '' };
  const originalText = media.text; let translations = 0;
  media.text = async () => { translations++; return { ok: true, text: 'Translated cue', usd: .0001 }; };
  try {
    C.siteCue(siteState, 'First cue'); await siteState.queue; assert.equal(translations, 0);
    C.siteCue(siteState, 'First cue continues'); await siteState.queue; assert.equal(siteState.siteText, 'First cue continues');
    siteState.translateTo = 'fr'; C.siteCue(siteState, 'First cue continues'); await siteState.queue; assert.equal(translations, 1); assert.equal(siteState.siteText, 'Translated cue');
    C.siteCue(siteState, ''); await siteState.queue; assert.equal(siteState.siteText, '');
  } finally { media.text = originalText; }
  s.ctrl.abort(); C.segment(s, 'Tab', { text: 'late', done: true }); await s.queue; assert(!s.transcript.includes('late'));
  // None of the follow-up IPC messages may start capture without an explicit owner begin/start.
  const handlers = {}; C.register({ isTest: true, handle: (ch, fn) => handlers[ch] = fn }); let starts = 0;
  W.win = new EventEmitter(); W.win.isDestroyed = () => false;
  assert.equal((await handlers['listen:mic-ready']({}, { W })).ok, false);
  assert.equal((await handlers['listen:pcm']({ audio: new Uint8Array(2) }, { W })).ok, false);
  const ipc = require('../media-ipc'), sender = new EventEmitter(); sender.isDestroyed = () => false; sender.getURL = () => 'file:///chat.html';
  ipc.register({ isTest: true, windows: () => [], handle: (ch, fn) => handlers[ch] = fn });
  const original = media.streamTranscription; media.streamTranscription = () => { starts++; throw Error('Unauthorized'); };
  try { assert.equal((await handlers['media:stt-start']({}, { profile: W.profile, sender })).ok, false); assert.equal(starts, 0); } finally { media.streamTranscription = original; sender.emit('destroyed'); }
  // Turning the site preference off while a DOM probe is pending cannot open a late plate.
  const settingsStore = require('../settings-store'), originalOf = settingsStore.of; let enabled = true, releaseProbe, siteStarts = 0;
  const pageWC = { isDestroyed: () => false, getURL: () => 'https://local.test/', executeJavaScriptInIsolatedWorld: (_world, scripts) => { if (scripts[0].code.includes('"probe"')) return new Promise(r => releaseProbe = r); siteStarts++; return Promise.resolve(false); } };
  const windowForSite = { profile: W.profile, win: new EventEmitter(), tabs: { activeId: () => 1, wcOf: () => pageWC } };
  Object.assign(windowForSite.win, { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false });
  settingsStore.of = () => ({ get: () => ({ siteCaptions: enabled }) });
  try { require('../site-captions').refresh(windowForSite); enabled = false; require('../site-captions').refresh(windowForSite, true); releaseProbe(true); await pause(0); assert.equal(siteStarts, 0); }
  finally { enabled = false; require('../site-captions').refresh(windowForSite); settingsStore.of = originalOf; }
  // Auto-start call sites are forbidden: site preference refresh can only call beginSite.
  const site = fs.readFileSync(require.resolve('../site-captions'), 'utf8'); assert(!/\.begin\(|streamTranscription|openMic|tabAudioPage/.test(site));
  const page = fs.readFileSync(require.resolve('../tab-audio-page'), 'utf8'); assert(page.includes("if (op !== 'start' || globalThis[key]) return false"));
  assert(!/listen:start|openMic|transcribingMic/.test(fs.readFileSync(require.resolve('../pages/media-listen-settings'), 'utf8')));
}
function site() {
  assert.equal(config.DEFAULTS.siteCaptions, false); assert.equal(config.validate({}).siteCaptions, false); assert.throws(() => config.validate({ siteCaptions: 1 }));
  const showing = { kind: 'captions', mode: 'showing', cues: [{}], activeCues: [{ text: 'First cue' }, { text: '<b>Second</b>' }] }, disabled = { kind: 'subtitles', mode: 'disabled', cues: [{}] };
  const video = { isConnected: true, textTracks: [showing, disabled] }, sandbox = { document: { querySelectorAll: q => q === 'video,audio' ? [video] : [] } };
  vm.createContext(sandbox); const run = op => vm.runInContext(`(${require('../site-captions').sitePage})('${op}')`, sandbox);
  assert(run('probe')); assert.equal(showing.mode, 'showing'); assert(run('start')); assert.equal(showing.mode, 'hidden'); assert.equal(disabled.mode, 'disabled'); assert.equal(run('poll'), 'First cue\nSecond');
  showing.activeCues = []; assert.equal(run('poll'), ''); run('stop'); assert.equal(showing.mode, 'showing'); assert.equal(disabled.mode, 'disabled');
  showing.mode = 'disabled'; run('start'); assert.equal(showing.mode, 'hidden'); run('stop'); assert.equal(showing.mode, 'disabled');
  showing.mode = 'hidden'; run('start'); run('stop'); assert.equal(showing.mode, 'hidden'); video.textTracks = []; assert.equal(run('probe'), false); assert.equal(run('start'), false);
}
async function dictation() {
  let onSTT, opened = 0, mic = 0, stopped = 0, final = 0; const texts = [], listeners = {};
  const node = () => ({ children: [], style: { setProperty() {} }, classList: { toggle() {} }, setAttribute() {}, append(n) { this.children.push(n); }, remove() {} });
  const window = { addEventListener: (k, v) => listeners[k] = v, epochMedia: { capabilities: async () => ({ ok: true, isTest: true }), armMic: async () => ({ ok: true }),
    onSTT: fn => { onSTT = fn; return () => { onSTT = null; }; }, sttStart: async () => { opened++; return { ok: true, id: 'one' }; }, sttStop: async () => stopped++, sttAudio: async () => ({ ok: true }), sttCommit: async () => {}, stop: async () => {} } };
  const document = { hidden: true, body: { append() {} }, createElement: node, addEventListener: (k, v) => listeners[k] = v };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/audio-capture'), 'utf8'), { window, document, Uint8Array, ArrayBuffer, DataView, Blob, queueMicrotask, setTimeout, clearTimeout, navigator: { mediaDevices: { getUserMedia() { mic++; throw Error('real microphone'); } } } });
  assert.equal(opened, 0, 'loading does not start transcription');
  const c = await window.EpochAudio.transcribingMic({ onTranscript: p => { texts.push(p.text); if (p.done) final++; } });
  assert.equal(c.fake, true, 'hidden Electron windows still use the fake mic');
  onSTT({ id: 'one', text: 'Words as', done: false }); assert.equal(texts.at(-1), 'Words as'); assert.equal(final, 0);
  onSTT({ id: 'one', text: 'Words as you speak.', done: true }); assert.equal(final, 1);
  onSTT({ id: 'one', fallback: true, message: 'fallback' }); assert.equal(c.streaming(), false); c.close(); assert.equal(stopped, 1); assert.equal(onSTT, null); assert.equal(mic, 0);
  window.epochMedia.armMic = async () => { onSTT({ id: 'one', fallback: true, message: 'fallback during open' }); return { ok: true }; };
  const openingFallback = await window.EpochAudio.transcribingMic({}); assert.equal(openingFallback.streaming(), false); openingFallback.close();
  window.epochMedia.armMic = async () => { onSTT({ id: 'one', ended: true, message: 'Stopped at your spending cap' }); return { ok: true }; };
  await assert.rejects(window.EpochAudio.transcribingMic({}), e => e.voiceMessage === 'Stopped at your spending cap'); assert.equal(onSTT, null); assert.equal(mic, 0);
  window.epochMedia.armMic = async () => ({ ok: true }); window.epochMedia.capabilities = async () => ({ ok: true, isTest: false });
  // A new document has no sticky test flag: hidden real capture must still fail before hardware access.
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/audio-capture'), 'utf8'), { window, document, Uint8Array, ArrayBuffer, DataView, Blob, queueMicrotask, setTimeout, clearTimeout, navigator: { mediaDevices: { getUserMedia() { mic++; throw Error('real microphone'); } } } });
  await assert.rejects(window.EpochAudio.transcribingMic({}), /Stopped/); assert.equal(mic, 0); assert.equal(onSTT, null);
  // Exercise the actual chat composer revision and cancellation logic, without installing its UI.
  const chatSource = fs.readFileSync(require.resolve('../pages/chat'), 'utf8'), input = { value: 'Draft', dispatchEvent() {}, focus() {}, blur() {} }, state = { prepend() {}, hidden: true };
  let dictationOptions;
  const composer = { window: { epochMedia: { capabilities: async () => ({ stt: true }), confirm: async () => ({ ok: true }), armMic: async () => ({ ok: true }), stop() {} }, EpochAudio: { close() {}, transcribingMic: async opts => { dictationOptions = opts; return { meter: {}, close() { opts.onClose(); } }; } } }, $: id => id === 'input' ? input : state, Event, setTimeout, clearTimeout, status() {} };
  vm.createContext(composer); vm.runInContext(chatSource.slice(chatSource.indexOf('let dictationAvailable ='), chatSource.indexOf('const dictationVoice =')), composer);
  await composer.dictate(); dictationOptions.onTranscript({ text: 'Words as ', done: false }); assert.equal(input.value, 'Draft Words as ');
  dictationOptions.onTranscript({ text: 'Words as you speak.', done: true }); assert.equal(input.value, 'Draft Words as you speak.');
  dictationOptions.onClose(); dictationOptions.onTranscript({ text: 'late', done: true }); assert.equal(input.value, 'Draft Words as you speak.'); composer.stopDictation();
  const voice = require('../pages/chat-voice'); let options, sends = [];
  const v = voice.createAudio({ openMic: async opts => { options = opts; return { close() {} }; }, transcribe: async () => { throw Error('Realtime must not upload'); }, send: async text => { sends.push(text); return ''; }, speak: async () => true, cancelSpeech() {}, state() {} });
  await v.start(); options.onTranscript({ text: 'interim', done: false }); assert.equal(sends.length, 0); await options.onTranscript({ text: 'final', done: true }); await pause(0); assert.deepEqual(sends, ['final']); v.stop();
}
async function bridges() {
  for (const file of ['../preload-shell', '../pages/preload-chat', '../pages/preload-internal']) {
    const source = fs.readFileSync(require.resolve(file), 'utf8'), start = source.indexOf("contextBridge.exposeInMainWorld('epochMedia', {");
    const calls = [], events = new Map(); let bridge;
    vm.runInNewContext(source.slice(start, source.indexOf('\n  });', start) + 7), {
      contextBridge: { exposeInMainWorld: (_name, value) => bridge = value },
      ipcRenderer: { invoke: async (ch, p) => { calls.push([ch, p]); return { ok: true }; }, on: (ch, fn) => events.set(ch, fn), removeListener: (ch, fn) => { assert.equal(events.get(ch), fn); events.delete(ch); } }
    });
    await bridge.sttStart({}); await bridge.sttAudio({ audio: new Uint8Array(2) }); await bridge.sttCommit('one', true); await bridge.sttStop('one');
    assert.deepEqual(calls.map(c => c[0]), ['media:stt-start', 'media:stt-audio', 'media:stt-commit', 'media:stt-stop'], file);
    assert.equal(calls[2][1].id, 'one'); assert.equal(calls[2][1].drain, true); assert.equal(calls[3][1].id, 'one');
    let value; const off = bridge.onSTT(p => value = p); events.get('media:stt')({}, { text: 'Words' }); assert.equal(value.text, 'Words'); off(); assert.equal(events.size, 0);
  }
}
async function ipcTranscripts() {
  const { EventEmitter } = require('node:events'), handlers = {}, messages = [], sender = new EventEmitter(), P = { id: 'stt-ipc' };
  Object.assign(sender, { isDestroyed: () => false, getURL: () => 'file:///shell/index.html', send: (ch, value) => { assert.equal(ch, 'media:stt'); messages.push(value); } });
  require('../media-ipc').register({ isTest: true, windows: () => [{ shellView: { webContents: sender } }], handle: (ch, fn) => handlers[ch] = fn });
  const fake = await require('./stt-fixture').create(), meta = { sender, profile: P };
  media._setBase(fake.base); media._setDeps({ keys: { get: () => 'synthetic-stt-key' }, transcriptionTransport: require('./stt-fixture').nodeTransport,
    usage: { capGate: async () => 'ok', record() {} } });
  try {
    assert((await handlers['media:arm-mic']({}, meta)).ok);
    const r = await handlers['media:stt-start']({}, meta); assert(r.ok);
    assert((await handlers['media:stt-audio']({ id: r.id, audio: new Uint8Array(Buffer.alloc(12000, 40)) }, meta)).ok);
    await until(() => messages.some(p => !p.done));
    assert((await handlers['media:stt-commit']({ id: r.id, drain: true }, meta)).ok); assert(messages.some(p => p.done));
    assert(messages.every(p => p.id === r.id), 'turn IDs must not overwrite the session ID used by renderer listeners');
    assert(messages.filter(p => p.text).every(p => p.item_id), 'renderer events retain the provider item ID');
    assert.equal(messages.at(-1).text, 'Words as you speak.');
  } finally { await handlers['media:stt-stop']({ id: messages.at(-1)?.id }, meta); sender.emit('destroyed'); media._setDeps(null); media._setBase(null); await fake.close(); }
}
// Exercise the production transport and renderer, including ownership across GC, without launching Electron.
async function socketLifetime() {
  assert.equal(typeof global.gc, 'function');
  let viewRef;
  function contents() {
    const context = vm.createContext({ window: {}, WebSocket, setTimeout, clearTimeout });
    return { destroyed: false, setWindowOpenHandler() {}, on() {}, isDestroyed() { return this.destroyed; }, close() { this.destroyed = true; },
      async loadFile() { vm.runInContext(fs.readFileSync(require.resolve('../pages/transport/transcription-socket'), 'utf8'), context); },
      async executeJavaScript(code) { assert(!this.destroyed); return structuredClone(await vm.runInContext(code, context)); }
    };
  }
  class View { constructor() { this.webContents = contents(); viewRef = new WeakRef(this); } }
  require.cache[require.resolve('electron')] = { exports: { WebContentsView: View, session: { fromPartition: () => ({}) } } };
  const fake = await require('./stt-fixture').create(), segments = [], ctrl = new AbortController(); let transport;
  const client = protocol.create({ send: e => transport.send(e), close() {}, segment: p => segments.push(p), failure: () => assert.fail('socket failed') });
  try {
    transport = await require('../transcription-socket').connect({ url: fake.base.replace('http:', 'ws:') + '/realtime?intent=transcription', token: 'synthetic-stt', session: protocol.session(), event: client.event, signal: ctrl.signal });
    for (let i = 0; i < 10; i++) { await new Promise(r => setImmediate(r)); global.gc(); }
    assert(viewRef.deref(), 'the live transport must retain its owning WebContentsView');
    client.append(Buffer.alloc(12000, 40)); await until(() => segments.some(p => !p.done));
    client.commit(); await until(() => segments.some(p => p.done)); assert.equal(segments.at(-1).text, 'Words as you speak.');
    const wc = viewRef.deref().webContents; ctrl.abort(); assert(wc.isDestroyed());
    assert(fake.events.includes('session.update') && fake.events.includes('input_audio_buffer.append') && fake.events.includes('input_audio_buffer.commit'));
  } finally { transport?.close(); await fake.close(); }
}
async function microphonePCM() {
  let hardware = 0, stopped = 0, resumed = 0, closed = 0, processor; const pcm = [];
  const node = () => ({ children: [], style: { setProperty() {} }, classList: { toggle() {} }, setAttribute() {}, append(n) { this.children.push(n); }, remove() {}, connect() {}, disconnect() {} });
  const track = { stop() { stopped++; }, addEventListener() {} }, stream = { getAudioTracks: () => [track], getVideoTracks: () => [], getTracks: () => [track] };
  class AudioContext {
    constructor(opts) { assert.equal(opts.sampleRate, 24000); this.destination = node(); }
    createMediaStreamSource(s) { assert.equal(s, stream); return node(); }
    createAnalyser() { return { fftSize: 512, getFloatTimeDomainData: values => values.fill(0) }; }
    createScriptProcessor(size, inputs, outputs) { assert.equal(size, 2048); assert.equal(inputs, 1); assert.equal(outputs, 1); return processor = node(); }
    createGain() { return { ...node(), gain: { value: 1 } }; }
    async resume() { resumed++; }
    async close() { closed++; }
  }
  const window = { addEventListener() {}, epochMedia: { capabilities: async () => ({ ok: true, isTest: false }) } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/audio-capture'), 'utf8'), {
    window, document: { hidden: false, body: { append() {} }, createElement: node, addEventListener() {} },
    navigator: { mediaDevices: { async getUserMedia(opts) { hardware++; assert.equal(opts.video, false); return stream; } } },
    AudioContext, MediaRecorder: { isTypeSupported: () => true }, performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    Uint8Array, ArrayBuffer, DataView, Blob, Float32Array, setTimeout, clearTimeout
  });
  const c = await window.EpochAudio.openMic({ onPCM: bytes => pcm.push(bytes) }); assert.equal(c.fake, false); assert.equal(hardware, 1); assert.equal(resumed, 1);
  processor.onaudioprocess({ inputBuffer: { getChannelData: channel => { assert.equal(channel, 0); return new Float32Array([-1, -.5, 0, .5, 1]); } } });
  assert.equal(pcm[0].length, 10); const bytes = Buffer.from(pcm[0]); assert.deepEqual(Array.from({ length: 5 }, (_, i) => bytes.readInt16LE(i * 2)), [-32767, -16383, 0, 16384, 32767]);
  c.close(); assert.equal(stopped, 1); assert.equal(closed, 1);
}
(async () => {
  if (process.argv.includes('--socket-lifetime')) { await socketLifetime(); return; }
  reducer(); site(); await bridges(); await microphonePCM(); await captions(); await dictation(); await transport(); await ipcTranscripts();
  const child = require('node:child_process').spawnSync(process.execPath, ['--expose-gc', __filename, '--socket-lifetime'], { encoding: 'utf8', timeout: 15000 });
  assert.equal(child.status, 0, child.stderr || child.error?.message);
  console.log('w10-stt checks ok · bridges, socket lifetime, PCM capture, realtime, interim/final, caps, fallback, owner starts and site captions');
})().catch(e => { console.error(e); process.exitCode = 1; });
