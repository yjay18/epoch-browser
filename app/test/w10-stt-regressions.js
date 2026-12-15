'use strict';
const assert = require('node:assert/strict'), test = require('node:test'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const app = path.resolve(__dirname, '..');
// Run the same behavioral tests against the reviewed revision without changing the worktree.
const source = file => process.env.STT_BASELINE ? require('node:child_process').execFileSync('git', ['show', 'c1e11bf:app/' + file], { cwd: app, encoding: 'utf8' }) : fs.readFileSync(path.join(app, file), 'utf8');
const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; };
const settle = () => new Promise(r => setImmediate(r));
function load(file, deps = {}) {
  const module = { exports: {} };
  vm.runInNewContext(source(file), { module, exports: module.exports, require: name => name in deps ? deps[name] : require(name.startsWith('.') ? path.resolve(app, path.dirname(file), name) : name), __dirname: app, Buffer, URL, AbortController, AbortSignal, setTimeout, clearTimeout, setInterval, clearInterval, console }, { filename: file });
  return module.exports;
}
function captionsFixture(noteDeps = {}) {
  let enabled = true, opens = [], captures = [];
  const wc = new EventEmitter(); Object.assign(wc, { isDestroyed: () => false, getURL: () => 'https://example.test/', executeJavaScriptInIsolatedWorld: async () => true });
  const tab = { id: 1, url: wc.getURL(), title: 'Original' }, win = new EventEmitter();
  Object.assign(win, { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, getContentSize: () => [1000, 800], contentView: { addChildView() {}, removeChildView() {} } });
  const updates = [], W = { profile: { id: 'regression' }, win, barH: 60, tabs: { activeId: () => 1, wcOf: () => wc, listAll: () => ({ spaces: { main: { tabs: [tab] } } }), dockView() {}, viewOf: () => ({ getBounds: () => ({ x: 0, width: 1000 }) }), fullscreenId: () => null }, shellView: { webContents: { isDestroyed: () => false, send: (_ch, p) => updates.push(p) }, getBounds: () => ({ x: 0, y: 0 }) } };
  class View { constructor() { this.webContents = new EventEmitter(); Object.assign(this.webContents, { isDestroyed: () => false, close() {}, send() {}, loadFile: async () => {}, setWindowOpenHandler() {} }); } setBackgroundColor() {} setBounds() {} setVisible() {} }
  const audio = load('tab-audio.js'), create = audio.create;
  audio.create = opts => { captures.push(opts); return create(opts); };
  const settings = { aiOn: () => true, of: () => ({ get: () => ({ siteCaptions: enabled, captionsLanguage: 'auto', translateTo: '' }) }), onAnyChange() {} };
  const media = { capabilities: () => ({ stt: true }), PRICES: { transcribePerMin: 0 }, streamTranscription: (_P, opts) => { const ready = deferred(); opens.push({ opts, ready }); return ready.promise; }, transcribe: async () => ({ ok: true, text: 'Yes. Please continue.', durationSec: 1 }) };
  let C;
  const site = load('site-captions.js', { './settings-store': settings, './captions': new Proxy({}, { get: (_t, key) => C[key] }) });
  C = load('captions.js', { './tab-audio': audio, './media-ai': media, './settings-store': settings, './site-captions': { ...site, refresh() {} }, './meeting-notes': { MAX_TRANSCRIPT: 100000, MAX_MS: 10000000, ...noteDeps }, './profiles': { tag() {} }, './looks': { attach() {} }, electron: { WebContentsView: View } });
  C.register({ isTest: true, handle() {} });
  return { C, site, media, wc, W, opens, captures, updates, enable: value => enabled = value,
    state: () => ({ W, tab, mode: 'captions', active: true, started: Date.now(), ctrl: new AbortController(), queue: Promise.resolve(), pending: 0, lines: [], transcript: '', usd: 0, language: 'auto', translateTo: '' }),
    close: () => C.closeWindow(W, { save: false }) };
}
function session() { return { ok: true, active: true, stop() { this.active = false; }, append() {}, commit() {} }; }
function audioFixture(pill = false) {
  let listener, processor, frame, level = 0, now = 0, stopped = 0, sessionStops = 0;
  const commits = [], prepared = [], recorders = [], audio = [], uploads = [], drain = deferred(), handlers = {};
  const node = () => ({ children: [], dataset: {}, style: { setProperty() {} }, classList: { toggle() {} }, setAttribute() {}, append(...nodes) { this.children.push(...nodes); }, replaceChildren(...nodes) { this.children = nodes; }, remove() {}, before() {}, connect() {}, disconnect() {} });
  const track = { stop() { stopped++; }, addEventListener() {} }, stream = { getAudioTracks: () => [track], getVideoTracks: () => [], getTracks: () => [track] };
  class Recorder {
    static isTypeSupported() { return true; }
    constructor() { this.samples = []; this.state = 'inactive'; recorders.push(this); }
    start() { this.state = 'recording'; }
    stop() { if (this.state === 'inactive') return; this.state = 'inactive'; this.ondataavailable?.({ data: new Blob([this.samples.join(',')]) }); this.onstop?.(); }
  }
  class Context {
    constructor() { this.destination = node(); }
    createMediaStreamSource() { return node(); }
    createAnalyser() { return { fftSize: 512, getFloatTimeDomainData: values => values.fill(level) }; }
    createScriptProcessor() { return processor = node(); }
    createGain() { return { ...node(), gain: { value: 0 } }; }
    async resume() {} async close() {}
  }
  const document = { documentElement: { dataset: { epochAi: 'on' } }, hidden: false, hasFocus: () => true, head: node(), body: node(), createElement: node, getElementById: () => node(), addEventListener() {} };
  const media = { capabilities: async () => ({ ok: true, stt: true, isTest: false, symbols: {} }), confirm: async () => ({ ok: true }), armMic: async () => ({ ok: true }), onSTT: fn => { listener = fn; return () => listener = null; }, sttStart: async () => ({ ok: true, id: 'session' }), sttAudio: async p => { audio.push(p); return { ok: true }; }, sttCommit: (id, wait) => { commits.push({ id, wait }); return wait ? drain.promise : Promise.resolve({ ok: true }); }, sttStop: async () => sessionStops++, stop: async () => {}, transcribe: async p => { uploads.push(p); return { ok: true, text: 'the remaining words' }; } };
  const window = { epochMedia: media, addEventListener() {}, epochPanelPresets: { addMasks() {}, symbol: () => '' } };
  const epoch = { on: (name, fn) => handlers[name] = fn, voice: { state: async () => ({}), prepare: async text => { prepared.push(text); return { ok: true, route: { kind: 'ignore' } }; } } };
  const sandbox = { window, document, epoch, syncOverlay() {}, location: { search: '' }, URLSearchParams, navigator: { mediaDevices: { getUserMedia: async () => stream } }, AudioContext: Context, MediaRecorder: Recorder, performance: { now: () => now }, requestAnimationFrame: fn => { frame = fn; return 1; }, cancelAnimationFrame() {}, Uint8Array, Int16Array, ArrayBuffer, DataView, Blob, Float32Array, queueMicrotask, setTimeout, clearTimeout };
  vm.createContext(sandbox); vm.runInContext(source('pages/audio-capture.js'), sandbox);
  if (pill) vm.runInContext(source('shell/voice-pill.js'), sandbox);
  return { window, commits, prepared, recorders, audio, uploads, drain, stopped: () => stopped, sessionStops: () => sessionStops,
    emit: p => listener?.({ id: 'session', ...p }),
    tick(value) { level = value; now += 100; for (const r of recorders) if (r.state === 'recording') r.samples.push(value); processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(2400).fill(value) } }); frame?.(); },
    close() { drain.resolve({ ok: true }); if (pill) window.epochVoicePill.stop(); window.EpochAudio.close(); } };
}

test('1 navigation, reload and destruction during connection cancel the original authorization', async () => {
  for (const event of ['navigate', 'reload', 'destroyed', 'render-process-gone']) for (const mode of ['captions', 'notes']) {
    const f = captionsFixture();
    try {
      const pending = f.C.begin(f.W, mode, { includeMic: false }); assert.equal(f.opens.length, 1);
      if (event === 'navigate' || event === 'reload') f.wc.emit('did-start-navigation', {}, event === 'reload' ? f.wc.getURL() : 'https://other.test/', false, true); else f.wc.emit(event);
      f.opens[0].ready.resolve(session()); await pending; await settle();
      assert.equal(f.captures.length, 0, event + ' must not authorize the replacement document');
      assert.equal(f.C.state(f.W).active, false); assert(f.opens[0].opts.signal.aborted);
      assert.equal(f.wc.listenerCount('did-start-navigation'), 0);
    } finally { f.close(); }
  }
});
test('2 hold release stops hardware and PCM immediately while keeping the session for final results', async () => {
  const f = audioFixture(true);
  try {
    await f.window.epochVoicePill.start(true); f.tick(.3); await settle();
    const release = f.window.epochVoicePill.release();
    assert.equal(f.stopped(), 1, 'release must stop hardware before awaiting a transcript');
    assert.equal(f.sessionStops(), 0, 'the transcription connection must remain open');
    const sent = f.audio.length; f.tick(.4); await settle(); assert.equal(f.audio.length, sent, 'PCM forwarding must also stop'); assert.equal(f.commits.at(-1).wait, true);
    f.emit({ text: 'Search for dogs', done: true }); assert.equal(f.prepared.length, 0);
    f.drain.resolve({ ok: true }); await release;
    assert.deepEqual(f.prepared, ['Search for dogs']); assert.equal(f.sessionStops(), 1);
  } finally { f.close(); }
});
test('3 held text waits for the committed tail and all pending turns before interpretation', async () => {
  const f = audioFixture(true);
  try {
    await f.window.epochVoicePill.start(true); f.tick(.3); await settle();
    f.emit({ item_id: 'a', text: 'Search for cats', done: true }); f.emit({ item_id: 'b', text: 'Actually dogs', done: false });
    const release = f.window.epochVoicePill.release(); await settle();
    assert.equal(f.commits.at(-1)?.wait, true, 'release must commit even with an earlier final'); assert.equal(f.prepared.length, 0);
    f.emit({ item_id: 'b', text: 'Actually dogs', done: true }); assert.equal(f.prepared.length, 0);
    f.emit({ item_id: 'c', text: 'with spots', done: true }); f.drain.resolve({ ok: true }); await release;
    assert.deepEqual(f.prepared, ['Search for cats Actually dogs with spots']);
  } finally { f.close(); }
  for (const cancel of [false, true]) {
    const failed = audioFixture(true);
    try {
      await failed.window.epochVoicePill.start(true); failed.emit({ text: 'An incomplete command', done: true });
      const release = failed.window.epochVoicePill.release(); await settle();
      if (cancel) failed.window.epochVoicePill.stop();
      failed.drain.resolve({ ok: cancel }); await release;
      assert.equal(failed.prepared.length, 0, 'a cancelled or incomplete drain must never execute partial text');
    } finally { failed.close(); }
  }
});
test('4 mid-utterance fallback retains recorded speech before and after the handoff', async () => {
  const f = audioFixture(), delivered = [];
  try {
    const c = await f.window.EpochAudio.transcribingMic({ onSpeechEnd: blob => { if (blob) delivered.push(blob); } });
    for (let i = 0; i < 4; i++) f.tick(.3);
    f.emit({ fallback: true }); for (let i = 0; i < 4; i++) f.tick(.4); for (let i = 0; i < 8; i++) f.tick(0);
    assert.equal(delivered.length, 1, 'fallback must finish the utterance already in progress');
    const audio = Buffer.from(await delivered[0].arrayBuffer()), samples = [];
    for (let i = 44; i < audio.length; i += 2) samples.push(audio.readInt16LE(i));
    assert(samples.includes(Math.round(.3 * 32767)), 'pre-handoff speech must survive'); assert(samples.includes(Math.round(.4 * 32767)), 'post-handoff speech must survive');
    c.close();
  } finally { f.close(); }
  const silent = audioFixture(), silence = [];
  try {
    await silent.window.EpochAudio.transcribingMic({ onSpeechEnd: blob => silence.push(blob) });
    silent.tick(0); silent.emit({ fallback: true });
    for (const r of silent.recorders) r.stop();
    assert.equal(silence.length, 0, 'a buffered silence-only recording is not an utterance');
  } finally { silent.close(); }
});
test('5 tab failure during mic setup is latched and closes both sessions', async () => {
  const f = captionsFixture(), tab = session(), mic = session();
  try {
    const pending = f.C.begin(f.W, 'notes'); f.opens[0].ready.resolve(tab); await settle(); assert.equal(f.opens.length, 2);
    f.opens[0].opts.fallback('fallback'); f.opens[1].ready.resolve(mic); await pending;
    assert.equal(f.C.state(f.W).streaming, false); assert.equal(tab.active, false); assert.equal(mic.active, false);
    assert(f.opens[1].opts.signal.aborted); assert.equal(f.captures[0].streaming, false);
  } finally { f.close(); }
});
test('6 disabling automatic site captions invalidates a pending isolated-world start', async () => {
  for (const transition of ['disabled', 'reenabled', 'authorization']) {
    const f = captionsFixture(), ready = deferred(); let mode = 'showing';
    f.wc.executeJavaScriptInIsolatedWorld = async (_world, scripts) => {
      if (scripts[0].code.endsWith('("start")')) { mode = 'hidden'; await ready.promise; return true; }
      if (scripts[0].code.endsWith('("stop")')) mode = 'showing'; return true;
    };
    try {
      const pending = f.C.beginSite(f.W, { automatic: true }); assert.equal(mode, 'hidden');
      f.enable(false); if (transition !== 'authorization') f.site.refresh(f.W, true);
      if (transition === 'reenabled') f.enable(true); // Re-enabling cannot revive an older owner authorization.
      ready.resolve(); await pending; await settle();
      assert.equal(mode, 'showing'); assert.equal(f.C.states.has(f.W), false); assert.equal(f.wc.listenerCount('did-start-navigation'), 0);
    } finally { f.enable(false); f.site.refresh(f.W); f.close(); }
  }
});
test('7 streaming turns preserve repetition while only chunked transcripts remove overlap', async () => {
  const f = captionsFixture(), s = f.state();
  f.C.segment(s, 'Tab', { id: 'a', text: 'Yes.', done: true }); f.C.segment(s, 'Tab', { id: 'b', text: 'Yes. Please continue.', done: true }); await s.queue;
  assert.deepEqual(Array.from(s.lines, r => r.text), ['Yes.', 'Yes. Please continue.']);
  s.lines = []; s.previous = 'Yes.';
  await f.C.consume(s, { audio: Buffer.alloc(1), mime: 'audio/webm' }); assert.equal(s.lines[0].text, 'Please continue.');
});
test('8 silence never commits and its unvoiced buffer is bounded independently', () => {
  const sent = [], c = load('transcription.js').create({ send: p => sent.push(p), close() {}, segment() {}, failure() {} });
  for (let i = 0; i < 30; i++) c.append(Buffer.alloc(48000));
  c.append(Buffer.alloc(9600)); c.commit();
  assert.equal(sent.filter(p => p.type === 'input_audio_buffer.commit').length, 0);
  assert(sent.some(p => p.type === 'input_audio_buffer.clear'));
  for (let i = 0; i < 15; i++) c.append(Buffer.alloc(48000, 40));
  assert.equal(sent.filter(p => p.type === 'input_audio_buffer.commit').length, 1); c.stop();
});
test('9 completing an earlier item retains a later item interim on the same source', async () => {
  const f = captionsFixture(), s = f.state();
  f.C.segment(s, 'Tab', { item_id: 'a', text: 'First ', done: false }); f.C.segment(s, 'Tab', { item_id: 'b', text: 'Second ', done: false });
  f.C.segment(s, 'Tab', { item_id: 'a', text: 'First final.', done: true }); await s.queue;
  assert.equal(f.updates.at(-1).interim, 'Second ');
  f.C.segment(s, 'Mic', { item_id: 'b', text: 'Mic ', done: false }); f.C.segment(s, 'Tab', { item_id: 'b', text: 'Second final.', done: true }); await s.queue;
  assert.equal(f.updates.at(-1).interim, 'Mic ');
});

test('10 site captions cannot replace notes while summarising or awaiting a save retry', async () => {
  const summary = deferred(), saved = [], f = captionsFixture({ summarise: () => summary.promise, of: () => ({ add: note => { saved.push(note); return { ok: true }; } }), open() {} });
  try {
    const s = { ...f.state(), mode: 'notes', includeMic: false, transcript: 'Keep these notes', capture: { stop() {} } };
    f.C.states.set(f.W, s);
    const stopping = f.C.stop(f.W); await settle();
    assert.equal(s.active, false); assert.equal(s.stopping, true);
    assert.equal((await f.C.beginSite(f.W)).ok, false); assert.equal(f.C.states.get(f.W), s);
    summary.resolve({ ok: true, note: { id: 'saved' } }); await stopping;
    assert.deepEqual(saved, [{ id: 'saved' }]);
    const unsaved = { ...f.state(), mode: 'notes', active: false, unsaved: { ok: true, note: { id: 'retry' } } };
    f.C.states.set(f.W, unsaved);
    assert.equal((await f.C.beginSite(f.W, { automatic: true })).ok, false); assert.equal(f.C.states.get(f.W), unsaved);
  } finally { summary.resolve({ ok: false }); f.close(); }
});

test('11 non-held voice waits for real speech end and drains every completed item once', async () => {
  for (const outcome of ['success', 'failed', 'cancelled']) {
    const f = audioFixture(true);
    try {
      await f.window.epochVoicePill.start();
      for (let i = 0; i < 150; i++) { f.tick(.3); await settle(); }
      f.emit({ item_id: 'first', text: 'Search for cats', done: true }); await settle();
      assert.equal(f.stopped(), 0, 'a 15-second commit must keep the microphone open'); assert.equal(f.prepared.length, 0);
      for (let i = 0; i < 3; i++) { f.tick(.4); await settle(); }
      f.emit({ item_id: 'second', text: 'Actually dogs', done: true });
      for (let i = 0; i < 9; i++) { f.tick(0); await settle(); }
      assert.equal(f.stopped(), 1); assert.equal(f.commits.at(-1)?.wait, true); assert.equal(f.prepared.length, 0);
      f.emit({ item_id: 'tail', text: 'with spots', done: true });
      if (outcome === 'cancelled') f.window.epochVoicePill.stop();
      f.drain.resolve({ ok: outcome !== 'failed' }); await settle();
      assert.deepEqual(f.prepared, outcome === 'success' ? ['Search for cats Actually dogs with spots'] : []);
    } finally { f.close(); }
  }
});

test('12 fallback trims at the finalized commit boundary, preserving audio recorded while its result was pending', async () => {
  const protocol = load('transcription.js'), rows = [], sent = [];
  const c = protocol.create({ send: e => sent.push(e), close() {}, segment: p => rows.push(p), failure() {} });
  // Include cleared silence, automatic 15-second commits, and out-of-order results.
  c.append(Buffer.alloc(48000));
  for (let i = 0; i < 30; i++) c.append(Buffer.alloc(48000, 40));
  c.event({ type: 'input_audio_buffer.committed', item_id: 'first' }); c.event({ type: 'input_audio_buffer.committed', item_id: 'second' });
  c.event({ type: protocol.EVENTS.completed, item_id: 'second', transcript: 'Second' }); assert.equal(rows.length, 0);
  c.event({ type: protocol.EVENTS.completed, item_id: 'first', transcript: 'First' });
  assert.deepEqual(Array.from(rows, r => r.audioEndBytes), [16 * 48000, 31 * 48000]); c.stop();
  for (const fake of [false, true]) for (const finish of [false, true]) {
    const f = audioFixture(), blobs = [];
    try {
      if (fake) f.window.EpochAudio.fake();
      const mic = await f.window.EpochAudio.transcribingMic({ capture: finish, onSpeechEnd: blob => { if (blob) blobs.push(blob); } });
      const tick = async value => { if (fake) mic.push(value); else f.tick(value); await settle(); };
      for (let i = 0; i < 4; i++) await tick(.3);
      const boundary = f.audio.reduce((n, p) => n + p.audio.byteLength, 0);
      for (let i = 0; i < 4; i++) await tick(.4);
      f.emit({ item_id: 'first', text: 'Already delivered', done: true, audioEndBytes: boundary });
      f.emit({ fallback: true });
      for (let i = 0; i < 4; i++) await tick(.5);
      if (finish) blobs.push(await mic.finish()); else for (let i = 0; i < 8; i++) await tick(0);
      assert.equal(blobs.length, 1); assert.equal(blobs[0].type, 'audio/wav');
      const wav = Buffer.from(await blobs[0].arrayBuffer()); assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
      const samples = []; for (let i = 44; i < wav.length; i += 2) samples.push(wav.readInt16LE(i));
      assert(!samples.includes(Math.round(.3 * 32767)), 'finalized speech must not be replayed');
      assert(samples.includes(Math.round(.4 * 32767)), 'speech captured before the delayed final must survive');
      assert(samples.includes(Math.round(.5 * 32767)), 'speech captured after fallback must survive');
      mic.close();
    } finally { f.close(); }
  }
});

test('13 notes reconcile fallback while the microphone is opening before reporting it ready', async () => {
  const opening = deferred(), handlers = {}, events = [];
  const node = () => ({ dataset: {}, children: [], classList: { add() {} }, append(...nodes) { this.children.push(...nodes); }, replaceChildren(...nodes) { this.children = nodes; }, setAttribute() {}, querySelector: () => node() });
  const host = node(), document = { body: node(), createElement: node, createTextNode: text => ({ textContent: text }), getElementById: id => id === 'listenSurface' ? host : null, addEventListener() {} };
  const initial = { mode: 'notes', title: 'Meeting', active: true, ready: true, includeMic: true, streaming: true, lines: [], symbols: {} };
  const api = { state: async () => initial, on: (name, fn) => handlers[name] = fn, micReady: async () => { events.push('ready'); return { ok: true }; }, micFailed: () => events.push('failed'), stop() {} };
  const window = { epochListen: api, epochMedia: { armMic: async () => ({ ok: true }) }, EpochAudio: { openMic: () => { events.push('opening'); return opening.promise; }, close() {} }, epochPanelPresets: { addMasks() {}, symbol: () => '' } };
  vm.runInNewContext(source('shell/captions.js'), { window, document, location: { search: '' }, URLSearchParams, addEventListener() {}, setTimeout, clearTimeout });
  await settle(); assert.deepEqual(events, ['opening']);
  handlers['listen:update']({ ...initial, streaming: false });
  opening.resolve({ meter: {}, fallback() { events.push('fallback'); }, close() {} }); await settle();
  assert.deepEqual(events, ['opening', 'fallback', 'ready']);
});

test('14 voice fallback combines finalized text with only the tail, including a held pause before release', async () => {
  for (const held of [false, true]) for (const hasTail of [false, true]) {
    const f = audioFixture(true);
    try {
      await f.window.epochVoicePill.start(held);
      for (let i = 0; i < 4; i++) { f.tick(.3); await settle(); }
      f.emit({ item_id: 'first', text: 'Search for dogs', done: true, audioEndBytes: f.audio.reduce((n, p) => n + p.audio.byteLength, 0) });
      f.emit({ fallback: true });
      if (hasTail) for (let i = 0; i < 4; i++) { f.tick(.4); await settle(); }
      for (let i = 0; i < 9; i++) { f.tick(0); await settle(); }
      if (held) { assert.equal(f.prepared.length, 0); await f.window.epochVoicePill.release(); }
      await settle();
      assert.deepEqual(f.prepared, ['Search for dogs' + (hasTail ? ' the remaining words' : '')]);
      assert.equal(f.uploads.length, hasTail ? 1 : 0);
      if (hasTail) {
        assert.equal(f.uploads[0].mime, 'audio/wav');
        const wav = Buffer.from(f.uploads[0].audio), samples = []; for (let i = 44; i < wav.length; i += 2) samples.push(wav.readInt16LE(i));
        assert(!samples.includes(Math.round(.3 * 32767))); assert(samples.includes(Math.round(.4 * 32767)));
      }
    } finally { f.close(); }
  }
});
