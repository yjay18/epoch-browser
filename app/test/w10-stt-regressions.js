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
function captionsFixture() {
  let enabled = true, opens = [], captures = [];
  const wc = new EventEmitter(); Object.assign(wc, { isDestroyed: () => false, getURL: () => 'https://example.test/', executeJavaScriptInIsolatedWorld: async () => true });
  const tab = { id: 1, url: wc.getURL(), title: 'Original' }, win = new EventEmitter();
  Object.assign(win, { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, getContentSize: () => [1000, 800], contentView: { addChildView() {}, removeChildView() {} } });
  const updates = [], W = { profile: { id: 'regression' }, win, barH: 60, tabs: { activeId: () => 1, wcOf: () => wc, listAll: () => ({ spaces: { main: { tabs: [tab] } } }), dockView() {}, viewOf: () => ({ getBounds: () => ({ x: 0, width: 1000 }) }), fullscreenId: () => null }, shellView: { webContents: { isDestroyed: () => false, send: (_ch, p) => updates.push(p) }, getBounds: () => ({ x: 0, y: 0 }) } };
  class View { constructor() { this.webContents = new EventEmitter(); Object.assign(this.webContents, { isDestroyed: () => false, close() {}, send() {}, loadFile: async () => {}, setWindowOpenHandler() {} }); } setBackgroundColor() {} setBounds() {} setVisible() {} }
  const audio = load('tab-audio.js'), create = audio.create;
  audio.create = opts => { captures.push(opts); return create(opts); };
  const settings = { of: () => ({ get: () => ({ siteCaptions: enabled, captionsLanguage: 'auto', translateTo: '' }) }), onAnyChange() {} };
  const media = { capabilities: () => ({ stt: true }), PRICES: { transcribePerMin: 0 }, streamTranscription: (_P, opts) => { const ready = deferred(); opens.push({ opts, ready }); return ready.promise; }, transcribe: async () => ({ ok: true, text: 'Yes. Please continue.', durationSec: 1 }) };
  let C;
  const site = load('site-captions.js', { './settings-store': settings, './captions': new Proxy({}, { get: (_t, key) => C[key] }) });
  C = load('captions.js', { './tab-audio': audio, './media-ai': media, './settings-store': settings, './site-captions': { ...site, refresh() {} }, './meeting-notes': { MAX_TRANSCRIPT: 100000, MAX_MS: 10000000 }, './profiles': { tag() {} }, './looks': { attach() {} }, electron: { WebContentsView: View } });
  C.register({ isTest: true, handle() {} });
  return { C, site, media, wc, W, opens, captures, updates, enable: value => enabled = value,
    state: () => ({ W, tab, mode: 'captions', active: true, started: Date.now(), ctrl: new AbortController(), queue: Promise.resolve(), pending: 0, lines: [], transcript: '', usd: 0, language: 'auto', translateTo: '' }),
    close: () => C.closeWindow(W, { save: false }) };
}
function session() { return { ok: true, active: true, stop() { this.active = false; }, append() {}, commit() {} }; }
function audioFixture(pill = false) {
  let listener, processor, frame, level = 0, now = 0, stopped = 0, sessionStops = 0;
  const commits = [], prepared = [], recorders = [], audio = [], drain = deferred(), handlers = {};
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
  const document = { hidden: false, hasFocus: () => true, head: node(), body: node(), createElement: node, getElementById: () => node(), addEventListener() {} };
  const media = { capabilities: async () => ({ ok: true, stt: true, isTest: false, symbols: {} }), confirm: async () => ({ ok: true }), armMic: async () => ({ ok: true }), onSTT: fn => { listener = fn; return () => listener = null; }, sttStart: async () => ({ ok: true, id: 'session' }), sttAudio: async p => { audio.push(p); return { ok: true }; }, sttCommit: (id, wait) => { commits.push({ id, wait }); return wait ? drain.promise : Promise.resolve({ ok: true }); }, sttStop: async () => sessionStops++, stop: async () => {} };
  const window = { dotMedia: media, addEventListener() {}, dotPanelPresets: { addMasks() {}, symbol: () => '' } };
  const dot = { on: (name, fn) => handlers[name] = fn, voice: { state: async () => ({}), prepare: async text => { prepared.push(text); return { ok: true, route: { kind: 'ignore' } }; } } };
  const sandbox = { window, document, dot, syncOverlay() {}, location: { search: '' }, URLSearchParams, navigator: { mediaDevices: { getUserMedia: async () => stream } }, AudioContext: Context, MediaRecorder: Recorder, performance: { now: () => now }, requestAnimationFrame: fn => { frame = fn; return 1; }, cancelAnimationFrame() {}, Uint8Array, Int16Array, ArrayBuffer, DataView, Blob, Float32Array, queueMicrotask, setTimeout, clearTimeout };
  vm.createContext(sandbox); vm.runInContext(source('pages/audio-capture.js'), sandbox);
  if (pill) vm.runInContext(source('shell/voice-pill.js'), sandbox);
  return { window, commits, prepared, recorders, audio, drain, stopped: () => stopped, sessionStops: () => sessionStops,
    emit: p => listener?.({ id: 'session', ...p }),
    tick(value) { level = value; now += 100; for (const r of recorders) if (r.state === 'recording') r.samples.push(value); processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(2400).fill(value) } }); frame?.(); },
    close() { drain.resolve({ ok: true }); if (pill) window.dotVoicePill.stop(); window.DotAudio.close(); } };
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
    await f.window.dotVoicePill.start(true); f.tick(.3); await settle();
    const release = f.window.dotVoicePill.release();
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
    await f.window.dotVoicePill.start(true); f.tick(.3); await settle();
    f.emit({ item_id: 'a', text: 'Search for cats', done: true }); f.emit({ item_id: 'b', text: 'Actually dogs', done: false });
    const release = f.window.dotVoicePill.release(); await settle();
    assert.equal(f.commits.at(-1)?.wait, true, 'release must commit even with an earlier final'); assert.equal(f.prepared.length, 0);
    f.emit({ item_id: 'b', text: 'Actually dogs', done: true }); assert.equal(f.prepared.length, 0);
    f.emit({ item_id: 'c', text: 'with spots', done: true }); f.drain.resolve({ ok: true }); await release;
    assert.deepEqual(f.prepared, ['Search for cats Actually dogs with spots']);
  } finally { f.close(); }
  for (const cancel of [false, true]) {
    const failed = audioFixture(true);
    try {
      await failed.window.dotVoicePill.start(true); failed.emit({ text: 'An incomplete command', done: true });
      const release = failed.window.dotVoicePill.release(); await settle();
      if (cancel) failed.window.dotVoicePill.stop();
      failed.drain.resolve({ ok: cancel }); await release;
      assert.equal(failed.prepared.length, 0, 'a cancelled or incomplete drain must never execute partial text');
    } finally { failed.close(); }
  }
});
test('4 mid-utterance fallback retains recorded speech before and after the handoff', async () => {
  const f = audioFixture(), delivered = [];
  try {
    const c = await f.window.DotAudio.transcribingMic({ onSpeechEnd: blob => { if (blob) delivered.push(blob); } });
    for (let i = 0; i < 4; i++) f.tick(.3);
    f.emit({ fallback: true }); for (let i = 0; i < 4; i++) f.tick(.4); for (let i = 0; i < 8; i++) f.tick(0);
    assert.equal(delivered.length, 1, 'fallback must finish the utterance already in progress');
    const text = await delivered[0].text(); assert(text.includes('0.3'), 'pre-handoff speech must survive'); assert(text.includes('0.4'), 'post-handoff speech must survive');
    c.close();
  } finally { f.close(); }
  const silent = audioFixture(), silence = [];
  try {
    await silent.window.DotAudio.transcribingMic({ onSpeechEnd: blob => silence.push(blob) });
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
