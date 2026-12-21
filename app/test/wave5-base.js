// Pure Node: synthetic keys/buffers, in-memory settings, local HTTP only. No Electron, Keychain or owner folders.
'use strict';
const assert = require('node:assert/strict'), media = require('../media-ai'), config = require('../media-config');
const { create, PNG, PCM } = require('./media-fake');
function fixture() {
  const real = require('../providers'), saved = { ...config.DEFAULTS }, ai = { provider: 'openai', model: 'gpt-4o-mini', mode: 'paid' }, rows = [], gates = [], rejected = [], keys = new Set(['openai', 'anthropic']);
  let capped = false;
  const providers = { ...real, keyRejected: (...args) => rejected.push(args), keyAccepted() {} };
  const dependencies = { providers, keys: { get(slot) { return keys.has(slot === 'anthropic' ? 'anthropic' : slot?.includes('openai') || slot?.includes('127.0.0.1') ? 'openai' : 'none') ? 'synthetic-secret' : null; } },
    settings: { of: () => ({ get: k => k === 'ai' ? ai : saved }) }, usage: { FEATURES: require('../usage').FEATURES, capGate: async q => { gates.push(q); return capped ? 'stop' : 'ok'; }, record: row => rows.push(row) } };
  return { saved, ai, rows, gates, rejected, keys, dependencies, cap: value => capped = value };
}
async function selfcheck() {
  const f = fixture(), oldFetch = globalThis.fetch;
  media._setDeps(f.dependencies);
  globalThis.fetch = async (url, opts) => { assert.equal(new URL(url).host, 'api.openai.com'); assert.equal(opts.redirect, 'error'); assert.equal(opts.headers.Authorization, 'Bearer synthetic-secret'); assert.equal(new URL(url).pathname, '/v1/audio/transcriptions'); return Response.json({ text: 'Fixture' }); };
  try {
    assert.equal((await media.transcribe({ id: 'fake' }, { audio: PCM, mime: 'audio/wav', feature: 'voice' })).ok, true);
    assert.equal(f.rows[0].est, true);
    const freeDeps = {
      ...f.dependencies,
      providers: { ...f.dependencies.providers, mode: () => 'free' },
      keys: { get: () => 'synthetic-secret' },
      settings: { of: () => ({ get: k => k === 'ai' ? { provider: 'groq', model: 'llama-3.3-70b-versatile', mode: 'free' } : f.saved }) },
      chat: { requestMedia: async () => ({ text: 'Hola', inTokens: 1000, outTokens: 500 }) }
    };
    media._setDeps(freeDeps);
    f.gates.length = 0; f.rows.length = 0;
    const tr = await media.text({ id: 'fake' }, { text: 'Hello', system: 'Translate', feature: 'captions', untrusted: true });
    assert.equal(tr.ok, true);
    assert.equal(tr.usd, 0, 'free-tier preset in Free mode returns $0');
    assert.equal(f.gates.at(-1).usd, 0, 'free-tier preset in Free mode reserves $0 against cap');
    assert.equal(f.rows.at(-1).usd, 0, 'free-tier preset in Free mode records $0 spend, not paid');
    assert.equal(f.rows.at(-1).free, true, 'free-tier preset in Free mode marks usage row free');
    console.log('media-ai self-check ok');
  }
  finally { globalThis.fetch = oldFetch; media._setDeps(null); }
}
async function audioChecks() {
  const fs = require('node:fs'), vm = require('node:vm'), listeners = {}, nodes = [];
  let mic = 0, sound = 0, speechStarts = 0, speechEnds = 0, chunks = 0, stopped = 0;
  const node = () => ({ children: [], style: { setProperty(k,v) { this[k]=v; } }, classList: { toggle() {} }, setAttribute() {}, append(n) { this.children.push(n); }, remove() {} });
  const window = { epochMedia: { capabilities: async () => ({ ok: true, isTest: true }) }, addEventListener: (name, cb) => listeners[name] = cb };
  const document = { body: { append: n => nodes.push(n) }, createElement: node, addEventListener: (name, cb) => listeners[name] = cb };
  const sandbox = { window, document, Blob, Uint8Array, ArrayBuffer, queueMicrotask, setTimeout, clearTimeout, navigator: { mediaDevices: { getUserMedia() { mic++; throw Error('Real mic'); } } }, Audio: function () { sound++; throw Error('Real sound'); } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/audio-capture'), 'utf8'), sandbox);
  const c = await window.EpochAudio.openMic({ onSpeechStart: () => speechStarts++, onSpeechEnd: b => { assert(b.size); speechEnds++; }, onChunk: () => chunks++ });
  assert.equal(c.fake, true); assert.equal(c.meter.children.length, 5);
  c.push({ level: .2, ms: 200 }); c.push({level:.5,ms:100}); const opacity=c.meter.children.map(n=>n.style['--level-opacity']); assert.equal(opacity[0],1); assert.equal(opacity[4],.35); assert(opacity[2]>opacity[4] && opacity[2]<opacity[0]); c.push({ level: 0, ms: 900 }); assert.equal(speechStarts, 1); assert.equal(speechEnds, 1); assert.equal(chunks, 1);
  await window.EpochAudio.play(new Uint8Array([1])).finished;
  await window.EpochAudio.fromStream({ getTracks: () => [{ stop: () => stopped++ }] }); assert.equal(stopped, 1);
  let closed = 0; await window.EpochAudio.openMic({ pushToTalk: true, onClose: () => closed++ }); listeners.blur(); assert.equal(closed, 1);
  // Only a second isolated VM with a stub Audio constructor takes the playback branch.
  const sink = { play: async () => {}, pause() {} }, host = { ...window, epochMedia: { capabilities: async () => ({ ok: true, isTest: false }) } };
  let format, revoked = false;
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/audio-capture'), 'utf8'), { ...sandbox, window: host,
    Audio: function () { return sink; }, URL: { createObjectURL(blob) { format = blob.type; return 'blob:fixture'; }, revokeObjectURL() { revoked = true; } } });
  const player = host.EpochAudio.play(PCM, { speed: 1.5 }); await new Promise(resolve => setImmediate(resolve));
  assert.equal(format, 'audio/wav'); assert.equal(sink.playbackRate, 1.5); player.setSpeed(.75); assert.equal(sink.playbackRate, .75);
  player.setSpeed(5); assert.equal(sink.playbackRate, .75); player.stop(); await player.finished; assert(revoked);
  window.EpochAudio.fake([.2, .2, 0]); const fake = await window.EpochAudio.openMic({}); assert(fake.fake); window.EpochAudio.close(); assert.equal(mic, 0); assert.equal(sound, 0);
}
async function ipcChecks() {
  const ipc = require('../media-ipc'), perms = require('../permissions'), handlers = {}, sender = new (require('node:events').EventEmitter)();
  sender.getURL = () => 'file:///synthetic/settings.html'; sender.isDestroyed = () => false;
  const P = { id: 'fake' }, Pi = { id: 'private', incognito: true }, ctx = { isTest: true, windows: () => [{ shellView: { webContents: sender } }], handle: (ch, fn, from) => { assert(from.includes('shell') && (ch.startsWith('media:stt-') ? from.includes('chat') && !from.includes('settings') : from.includes('settings'))); handlers[ch] = fn; } };
  ipc.register(ctx); const meta = { profile: P, sender };
  assert.equal((await handlers['media:arm-mic']({}, meta)).fake, true);
  assert.equal(perms.media.allowed(sender, { mediaTypes: ['audio'] }), false, 'test mode cannot grant real microphone');
  for (const ch of ['generate-image', 'edit-image']) assert.equal((await handlers['media:' + ch]({}, { ...meta, profile: Pi })).ok, false);
  for (const ch of ['speak', 'transcribe', 'see']) assert.equal((await handlers['media:' + ch]({}, { ...meta, profile: Pi })).ok, false);
  assert.equal((await handlers['media:transcribe']({ audio: new Uint8Array(media.MAX_AUDIO + 1) }, meta)).ok, false);
  assert.equal((await handlers['media:speak']({ text: 'x'.repeat(4001), feature: 'voice' }, meta)).ok, false);
  assert.equal(ipc.binary([], 10), null); assert.equal(ipc.binary(new ArrayBuffer(2), 10).length, 2);
  const incognito = require('../incognito'); incognito.setAi(Pi, true); ctx.promptInWindow = async () => 'yes';
  const token = await handlers['media:confirm']({ operation: 'speak' }, { profile: Pi, sender, W: {} }); assert(token.ok && token.confirmationToken);
  const args = { feature: 'voice', text: 'Private fixture', confirmationToken: token.confirmationToken };
  assert.equal((await handlers['media:speak'](args, { profile: Pi, sender })).error, 'no-key', 'valid confirmation reaches only the no-key gate');
  assert.equal((await handlers['media:see']({ ...args }, { profile: Pi, sender })).error, 'bad-input', 'tokens are operation-bound');
  await handlers['media:stop']({}, meta);
  assert.equal((await handlers['media:speak'](args, { profile: Pi, sender })).error, 'bad-input', 'stopping revokes private use');
  incognito.setAi(Pi, false);
  let asks = 0, release;
  perms.media.configure({ isTest: false, isInternal: wc => wc === sender, askMicrophone: async () => { asks++; return true; } });
  assert.equal((await perms.media.armMic(sender)).ok, true);
  assert(perms.media.allowed(sender, { mediaTypes: ['audio'] }));
  for (const mediaTypes of [[], ['video'], ['audio', 'video']]) assert.equal(perms.media.allowed(sender, { mediaTypes }), false);
  assert.equal(perms.media.allowed(sender, { mediaTypes: ['audio'], isMainFrame: false }), false);
  perms.media.disarmMic(sender); assert.equal(perms.media.allowed(sender, { mediaTypes: ['audio'] }), false);
  if (process.platform === 'darwin') {
    assert.equal(asks, 1);
    perms.media.configure({ isTest: false, isInternal: () => true, askMicrophone: async () => false });
    assert.match((await perms.media.armMic(sender)).message, /System Settings/);
    perms.media.configure({ isTest: false, isInternal: () => true, askMicrophone: () => new Promise(r => release = r) });
    const pending = perms.media.armMic(sender); perms.media.disarmMic(sender); release(true); assert.equal((await pending).error, 'aborted', 'Stop during OS permission cannot arm a later microphone');
  }
  perms.media.configure({ isTest: true, isInternal: () => false }); sender.emit('destroyed');
}
async function main() {
  await selfcheck();
  let delivery = '', checked = false;
  const fx = await create({ inspectInstructions(text) {
    const base = require('../realtime-speech').session('gpt-realtime-2.1-mini', 'cedar').instructions;
    checked = /verbatim/.test(text) && !text.includes('Read this.') && text === base + delivery;
  } }), f = fixture(), P = { id: 'fake' }, real = require('../providers');
  real._setBase('openai', { baseUrl: fx.base }); real._setBase('anthropic', { baseUrl: fx.base + '/anthropic', messagesUrl: fx.base + '/messages' });
  media._setDeps(f.dependencies); media._setBase(fx.base); require('../chat-store')._setDeps({ providers: f.dependencies.providers });
  const trans = (more = {}) => media.transcribe(P, { audio: Buffer.from([1, 2, 3, 4]), mime: 'audio/webm;codecs=opus', feature: 'captions', ...more });
  try {
    assert.deepEqual(Object.keys(media.capabilities(P)).sort(), ['imageEdit', 'imageGen', 'naturalVoice', 'provider', 'providers', 'realtime', 'stt', 'systemVoice', 'vision'].sort());
    let r = await trans({ language: 'en', prompt: 'Fixture vocabulary' }); assert.equal(r.text, 'Audio bytes: 4'); assert.equal(r.durationSec, 2); assert.equal(r.language, 'en'); assert.equal(fx.requests.at(-1).model, 'gpt-transcribe');
    assert.deepEqual(fx.requests.at(-1).fields.map(x => x.name), ['model', 'response_format', 'file', 'languages[]', 'prompt']);
    assert.equal(fx.requests.at(-1).fields.find(x => x.name === 'file').size, 4);
    assert.equal(fx.requests.at(-1).headers.authorization, undefined); assert(fx.requests.at(-1).authPresent);
    assert.equal(f.rows.at(-1).feature, 'captions'); assert.equal(f.rows.at(-1).provider, 'openai'); assert.equal(f.rows.at(-1).usd, 2 / 60 * media.PRICES.transcribePerMin);
    const speak = extra => media.speak(P, { text: 'Read this.', feature: 'voice', voice: 'cedar', speed: 1.75, ...extra });
    r = await speak(); assert(r.ok); assert.equal(r.mime, 'audio/wav'); assert(r.audio.subarray(44).equals(PCM));
    assert.equal(r.audio.readUInt16LE(22), 1); assert.equal(r.audio.readUInt32LE(24), 24000); assert.equal(r.audio.readUInt16LE(34), 16);
    const auth = fx.requests.at(-1); assert.equal(auth.path, '/v1/realtime/client_secrets'); assert(auth.authPresent);
    const session = auth.json.session;
    assert.equal(session.model, 'gpt-realtime-2.1-mini'); assert.equal(session.type, 'realtime'); assert.deepEqual(session.tools, []);
    assert.deepEqual(session.audio.output, { voice: 'cedar', format: { type: 'audio/pcm', rate: 24000 } });
    assert.deepEqual(session.output_modalities, ['audio']); assert.equal(session.audio.input.turn_detection, null);
    assert(checked && !('instructions' in session)); assert.equal(fx.speech[0].length, 10);
    const cost = f.rows.at(-1); assert.equal(cost.model, session.model); assert.equal(cost.est, false); assert.equal(cost.inTokens, 100);
    assert.equal(cost.outTokens, 50); assert(Math.abs(cost.usd - .000884) < 1e-12);
    for (const [personality, hint] of Object.entries({ warm: 'warm and friendly', concise: 'clear and brisk', playful: 'bright and playful', coach: 'encouraging and steady', custom: '' })) {
      f.saved.personality = personality;
      delivery = hint ? '\nDelivery: ' + hint + '.' : '';
      checked = false;
      assert((await speak()).ok && checked && fx.speech.at(-1).length === 10);
    }
    f.saved.personality = 'warm'; checked = false;
    assert((await speak({ standardVoice: true })).ok && checked);
    f.saved.personality = 'default';
    const count = fx.requests.length; f.cap(true); assert.equal((await speak()).error, 'cap'); f.cap(false);
    assert.equal((await speak({ voice: 'nova' })).error, 'bad-input'); assert.equal(fx.requests.length, count);
    fx.speechMode('estimate'); assert((await speak()).ok); assert(f.rows.at(-1).est); assert.equal(f.rows.at(-1).usd, f.gates.at(-1).usd);
    for (const mode of ['error', 'partial', 'malformed']) {
      fx.speechMode(mode); const bad = await speak(); assert.equal(bad.error, 'api'); assert(!bad.audio && !JSON.stringify(bad).includes('synthetic'));
    }
    fx.speechMode('stall'); const stop = new AbortController(), expected = fx.speech.length + 1;
    const stalled = speak({ signal: stop.signal });
    for (let n = 0; n < 200 && fx.speech.length < expected; n++) await new Promise(resolve => setTimeout(resolve, 10));
    stop.abort(); assert.equal((await stalled).error, 'aborted'); assert.equal(fx.speech.length, expected); fx.speechMode('ok');
    r = await media.generateImage(P, { prompt: 'A dot', size: '1536x1024', feature: 'image' }); assert(r.png.equals(PNG)); assert.equal(f.rows.at(-1).usd, media.PRICES.imagePerSize['1536x1024']);
    r = await media.editImage(P, { image: PNG, mime: 'image/png', mask: PNG, prompt: 'An orange dot', feature: 'image' }); assert(r.png.equals(PNG)); assert.deepEqual(fx.requests.at(-1).json.mask, { size: PNG.length });
    assert(f.rows.every(x => (x.feature === 'voice' || x.est) && x.profile === P.id));
    let before = fx.requests.length; f.cap(true); assert.equal((await trans()).error, 'cap'); assert.equal(fx.requests.length, before); f.cap(false);
    assert.equal((await trans({ mime: 'video/mp4' })).error, 'bad-input'); assert.equal((await trans({ audio: Buffer.alloc(media.MAX_AUDIO + 1) })).error, 'bad-input');
    for (const [status, error] of [[401, 'no-key'], [429, 'quota'], [500, 'api']]) { fx.fail(status, 'synthetic-secret'); r = await trans(); assert.equal(r.error, error); assert(!JSON.stringify(r).includes('synthetic-secret')); }
    assert.equal(f.rejected.length, 1);
    const other = await create(); try { fx.redirect(other.base + '/audio/transcriptions'); assert.equal((await trans()).error, 'api'); assert.equal(other.requests.length, 0, 'authorization never follows a redirect'); } finally { await other.close(); }
    assert.throws(() => media._setBase('https://evil.test/v1'));
    const ac = new AbortController(); ac.abort(); before = fx.requests.length; assert.equal((await trans({ signal: ac.signal })).error, 'aborted'); assert.equal(fx.requests.length, before);
    fx.delay(80); const pending = Array.from({ length: 7 }, () => trans()); await new Promise(resolve => setTimeout(resolve, 25)); media.abortProfile(P); const stopped = await Promise.all(pending); assert(stopped.every(r => r.error === 'aborted')); assert(fx.peak <= 3); fx.delay(0);
    const see = () => media.see(P, { image: { mime: 'image/png', data: PNG.toString('base64') }, question: 'What is here?', feature: 'image' });
    f.ai.model = 'gpt-4o-mini'; r = await see(); assert.equal(r.text, 'Fixture image answer'); assert.equal(f.rows.at(-1).provider, 'openai'); assert(r.untrusted);
    f.ai.model = 'text-only-model'; r = await see(); assert(r.ok); assert.equal(f.rows.at(-1).provider, 'anthropic');
    f.keys.delete('anthropic'); r = await see(); assert(r.ok); assert.equal(f.rows.at(-1).provider, 'openai');
    f.keys.clear(); before = fx.requests.length; assert.equal((await see()).error, 'no-key'); assert.equal((await trans()).error, 'no-key'); assert.equal(fx.requests.length, before);
    const chunks = media.chunkText('One sentence. Another sentence! Last paragraph.', 20); assert.deepEqual(chunks, ['One sentence.', 'Another sentence!', 'Last paragraph.']);
    assert(media.chunkText('x'.repeat(9000)).every(x => x.length <= 4000)); assert.deepEqual(media.chunkText(''), []); assert.deepEqual(media.chunkText('x'.repeat(200001)), []);
    const S = require('../settings-store').create({ profile: P });
    assert(S.set('media', { voice: 'coral', speed: 1.25, unknown: 'drop' }).ok); assert.equal(S.get('media').unknown, undefined); assert.equal(S.get('media').sttModel, 'gpt-transcribe');
    for (const patch of [{ speed: 2.1 }, { naturalVoice: 'yes' }, { voice: 'remote' }, { ttsModel: 'evil/model' }, { captionsLanguage: 'bad code' }]) assert.equal(S.set('media', patch).ok, false);
    assert(S.set('media', { voice: 'system:Samantha' }).ok); S.dispose();
    for (const method of ['generateImage', 'editImage']) assert.equal((await media[method]({ ...P, incognito: true }, { feature: 'image' })).ok, false);
    await audioChecks(); await ipcChecks();
    const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), usage = require('../usage'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-wave5-')), h = {};
    try {
      usage.register({ userData: dir, isTest: true, handle: (ch, fn) => h[ch] = fn });
      h['usage:caps']({ caps: { browser: .01 } });
      assert.equal(await usage.capGate({ provider: 'openai', usd: .02, stopOnCap: true }), 'stop');
      const row = usage.record({ provider: 'openai', model: config.DEFAULTS.ttsModel, feature: 'voice', profile: P.id, usd: .005, est: true }); assert(row.est); assert.equal(usage.report(P).byFeature.voice.usd, .005);
      usage.record({ provider: 'openai', model: config.DEFAULTS.sttModel, feature: 'captions', profile: P.id, usd: .001, transient: true }); usage.flush();
      const disk = JSON.parse(fs.readFileSync(path.join(dir, 'usage.json'), 'utf8')); assert.equal(disk.spend.length, 1, 'private media usage is never written');
    } finally { usage.flush(); fs.rmSync(dir, { recursive: true, force: true }); }
    console.log('wave5-base checks ok');
  } finally { media.abortProfile(P); media._setDeps(null); media._setBase(null); real._setBase('openai', null); real._setBase('anthropic', null); await fx.close(); }
}
module.exports = { selfcheck, main };
if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 1; });
