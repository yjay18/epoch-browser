// Main owns clip authorization, the credential, network and accounting.
'use strict';
const keys = require('./keys');
const settings = require('./settings-store');
const usage = require('./usage');
const permissions = require('./permissions');
const SLOT = 'elevenlabs', MODEL = 'scribe_v3', REJECTED = 'Key not accepted';
const MAX_BYTES = 1024 * 1024;
const MIME = new Map([['audio/webm;codecs=opus', 'webm'], ['audio/webm', 'webm'],
  ['audio/ogg;codecs=opus', 'ogg'], ['audio/mp4', 'm4a']]);
const requests = [];
const bindings = new WeakMap(), documents = new WeakMap();
const sourceOf = s => s.mic ? s.W : s.pin;
let inFlight;
  const STOPWORDS = new Set([
    'the', 'and', 'for', 'that', 'this', 'with', 'you', 'your', 'youre', 'yours',
    'are', 'was', 'were', 'have', 'has', 'had', 'not', 'but', 'all', 'can', 'cant',
    'out', 'one', 'two', 'our', 'ours', 'who', 'whom', 'get', 'got', 'let', 'lets',
    'say', 'said', 'she', 'her', 'hers', 'him', 'his', 'its', 'they', 'them',
    'their', 'theirs', 'there', 'then', 'than', 'what', 'when', 'where', 'why',
    'how', 'will', 'would', 'could', 'should', 'just', 'like', 'from', 'into',
    'onto', 'over', 'under', 'been', 'being', 'very', 'some', 'more', 'most',
    'only', 'also', 'back', 'down', 'here', 'come', 'came', 'know', 'knew',
    'make', 'made', 'take', 'took', 'want', 'yeah', 'yea', 'yep', 'nah', 'ooh',
    'ooo', 'ahh', 'aah', 'hey', 'whoa', 'woah', 'uhh', 'hmm', 'mmm', 'lalala',
    'gonna', 'wanna', 'gotta', 'dont', 'doesnt', 'didnt', 'wont', 'isnt', 'arent',
    'wasnt', 'werent', 'ive', 'thats', 'theres', 'theyre', 'couldnt', 'wouldnt',
    'shouldnt', 'aint', 'cause', 'cuz', 'bout', 'right', 'well', 'now', 'too',
    'off', 'way', 'see', 'saw', 'look', 'keep', 'kept', 'tell', 'told', 'give',
    'gave', 'still', 'even', 'much', 'many', 'such', 'each', 'both', 'few',
    'own', 'same', 'other', 'through', 'about', 'after', 'before', 'between',
    'while', 'because', 'until', 'since', 'every', 'never', 'really', 'think',
    'thought', 'doing', 'done', 'does', 'did', 'going', 'goes', 'went', 'put',
    'she', 'hes', 'shes', 'weve', 'youve', 'youd', 'hed', 'shed', 'theyd',
    'ill', 'youll', 'hell', 'shell', 'theyll',
    'yes', 'nope', 'okay', 'alright', 'ohhh', 'yeahh', 'uhuh',
  ]);


function inCall(wc) {
  if (!wc || wc.isDestroyed()) return false;
  try {
    // Electron exposes permission requests here, not reliable per-tab device stop events.
    return permissions.usedFor(wc, new URL(wc.getURL()).origin).some(name => name === 'camera' || name === 'microphone');
  } catch { return false; }
}

function eligible(s, ctx) {
  const profile = s.W.profile;
  if (profile.incognito || !settings.aiOn() || !s.helper || s.helper.isDestroyed() ||
      s.design !== 'glyph-rain' || !settings.of(profile).get('visualizer').lyrics) return false;
  if (!s.mic) return s.pin && s.source === s.pin && !s.pin.isDestroyed() && !inCall(s.pin);
  return !ctx.windows().some(W => W.tabs && Object.values(W.tabs.listAll().spaces).some(
    space => space.tabs.some(tab => inCall(W.tabs.wcOf(tab.id)))
  ));
}

function invalidate(s) {
  s.lyricRequest?.abort();
  s.lyricGeneration = (s.lyricGeneration || 0) + 1;
  s.lyricPolicy = undefined;
  s.lyricWords = new Map();
  s.lyricResult = undefined;
}

function sync(s, ctx) {
  if (!s.helper || s.helper.isDestroyed()) return;
  const profile = s.W.profile;
  const candidate = sourceOf(s);
  if (!profile.incognito && candidate && s.design === 'glyph-rain' && settings.aiOn() &&
      settings.of(profile).get('visualizer').lyrics && !bindings.has(profile)) {
    bindings.set(profile, { source: new WeakRef(candidate), document: documents.get(candidate) });
  }
  const binding = bindings.get(profile);
  const allowed = !!eligible(s, ctx) && binding?.source.deref() === candidate && binding.document === documents.get(candidate);
  const status = !allowed ? '' : keys.info(SLOT, profile).rejected ? REJECTED
    : !keys.keyFor(SLOT, profile) ? 'ElevenLabs key required'
    : s.lyricRetry > Date.now() ? 'Could not reach ElevenLabs' : 'Listening for lyrics';
  const enabled = allowed && status === 'Listening for lyrics' && (!ctx.isTest || !!ctx.visualizerLyricsBaseURL);
  const policy = enabled + ':' + status;
  if (s.lyricPolicy === policy) return;
  if (!allowed || s.lyricPolicy === undefined) invalidate(s);
  else if (!enabled) s.lyricGeneration++;
  s.lyricPolicy = policy;
  s.lyricEnabled = enabled;
  s.lyricStatus = status;
  s.helper.send('viz:lyrics-policy', { enabled, generation: s.lyricGeneration });
}

function snapshot(s) {
  return {
    enabled: !!s.lyricEnabled, status: s.lyricStatus || '',
    words: s.lyricResult?.words || [], latest: s.lyricResult?.latest || []
  };
}

function ingest(s, data, drop, key) {
  const latest = new Set(), counts = s.lyricWords;
  const raw = Array.isArray(data?.words) ? data.words.slice(0, 1000) : [];
  const secret = key.toLowerCase().replace(/[^a-z]+/g, '');
  for (const item of raw) {
    if (item?.type !== 'word' || typeof item.text !== 'string') continue;
    const word = item.text.slice(0, 160).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, '');
    if (word.length < 3 || word.length > 40 || STOPWORDS.has(word) || secret.includes(word)) continue;
    const score = (counts.get(word) || 0) + (drop ? 2 : 1);
    counts.delete(word);
    counts.set(word, score);
    latest.add(word);
  }
  const words = [...counts].reverse().sort((a, b) => b[1] - a[1]).slice(0, 24).map(([word]) => word);
  while (counts.size > 2048) counts.delete(counts.keys().next().value);
  s.lyricResult = { words, latest: [...latest].slice(0, 100) };
}

function endpoint(ctx) {
  if (!ctx.isTest) return 'https://api.elevenlabs.io/v1/speech-to-text';
  try {
    const base = new URL(ctx.visualizerLyricsBaseURL);
    if (base.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(base.hostname) && !base.username && !base.password) {
      return new URL('/v1/speech-to-text', base).href;
    }
  } catch {}
}

async function clip(s, value, ctx) {
  const { bytes, generation, mime, drop, seconds } = value || {};
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > MAX_BYTES ||
      !MIME.has(mime) || !Number.isFinite(seconds) || seconds <= 0 || seconds > 12) return;
  sync(s, ctx);
  const now = Date.now(), profile = s.W.profile, target = endpoint(ctx);
  while (requests.length && now - requests[0] >= 60000) requests.shift();
  if (!target || generation !== s.lyricGeneration || !s.lyricEnabled || !eligible(s, ctx) ||
      inFlight || requests.length >= 2 || usage.checkCap({ provider: SLOT })) return;
  const key = keys.keyFor(SLOT, profile);
  if (!key) return;
  const body = new FormData();
  body.append('file', new Blob([bytes], { type: mime }), 'clip.' + MIME.get(mime));
  body.append('model_id', MODEL);
  body.append('tag_audio_events', 'false');
  body.append('timestamps_granularity', 'word');
  const ctrl = inFlight = s.lyricRequest = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  const current = () => generation === s.lyricGeneration && eligible(s, ctx) && keys.keyFor(SLOT, profile) === key;
  requests.push(now);
  let retry = 0;
  try {
    const res = await fetch(target, { method: 'POST', redirect: 'error', signal: ctrl.signal, headers: { 'xi-api-key': key }, body });
    if (res.ok) usage.record({ profile, provider: SLOT, model: MODEL, feature: 'lyrics', audioSeconds: seconds });
    if (!current() || ctrl.signal.aborted) { void res.body?.cancel().catch(() => {}); return; }
    if (!res.ok) void res.body?.cancel().catch(() => {});
    if (res.status === 401 || res.status === 403) {
      keys.flagRejected(SLOT, REJECTED, profile);
      for (const W of ctx.windows()) if (!W.profile.incognito) ctx.forProfile(W.profile).sendInternal('keys:update', {});
      return;
    }
    if (!res.ok) {
      retry = Math.max(0, Number(res.headers.get('retry-after')) || 0) * 1000;
      if (res.status === 429) retry = Math.max(retry, 30000);
      throw Error('Transcription failed');
    }
    const data = await res.json();
    if (!current() || ctrl.signal.aborted) return;
    s.lyricErrors = 0;
    ingest(s, data, drop === true, key);
  } catch {
    if (current()) {
      s.lyricErrors = (s.lyricErrors || 0) + 1;
      s.lyricRetry = Date.now() + Math.min(300000, Math.max(retry, 15000 * 2 ** (s.lyricErrors - 1)));
    }
  } finally {
    clearTimeout(timer);
    if (s.lyricRequest === ctrl) s.lyricRequest = null;
    inFlight = null;
    sync(s, ctx);
  }
}

function resetFixture() { requests.length = 0; }

function documentChanged(wc) { documents.set(wc, (documents.get(wc) || 0) + 1); }

function register(ctx, states) {
  ctx.handle('visualizer:placements', ({ reduceMotion }, { profile }) => {
    const { placementOn } = require('./visualizer-settings');
    const saved = settings.of(profile).get('visualizer');
    return { ok: true, private: !!profile.incognito, placements: Object.fromEntries(
      ['bar', 'home', 'mini'].map(name => [name, placementOn(saved, name, reduceMotion === true)])) };
  }, 'settings');
  ctx.handle('visualizer:lyrics-status', async (_value, { profile }) => {
    if (profile.incognito || !settings.aiOn()) return { ok: false };
    await keys.readyFor(profile);
    if (!settings.aiOn()) return { ok: false };
    return { ok: true, saved: !!keys.keyFor(SLOT, profile), rejected: !!keys.info(SLOT, profile).rejected };
  }, 'settings');
  ctx.handle('visualizer:lyrics-key', async ({ key }, { profile }) => {
    if (profile.incognito || !settings.aiOn()) return { ok: false };
    if (typeof key !== 'string' || (key !== '' && !/^[!-~]{20,512}$/.test(key))) return { ok: false, error: 'bad-input' };
    await keys.readyFor(profile);
    if (!settings.aiOn()) return { ok: false };
    try {
      const scope = keys.scopeOf(SLOT, profile) === 'profile' ? { profile } : {};
      if (key) await keys.set(key, SLOT, scope);
      else await keys.clear(SLOT, scope);
      return { ok: true, saved: !!key };
    } catch { return { ok: false, error: 'no-keychain' }; }
  }, 'settings');
  settings.onAnyChange((profile, name, value) => {
    if (name === 'visualizer' && !value.lyrics) bindings.delete(profile);
    if (name === 'visualizer' || name === 'aiFeatures') for (const s of states.values()) sync(s, ctx);
  });
  keys.onChange(slot => {
    if (slot !== SLOT) return;
    for (const W of ctx.windows()) if (!W.profile.incognito) ctx.forProfile(W.profile).sendInternal('keys:update', {});
    for (const s of states.values()) {
      invalidate(s);
      s.lyricRetry = 0;
      s.lyricErrors = 0;
      sync(s, ctx);
    }
  });
}

module.exports = { clip, invalidate, snapshot, sync, register, documentChanged, resetFixture };
