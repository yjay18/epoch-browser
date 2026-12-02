// Main owns clip authorization, the credential, network and accounting.
'use strict';
const keys = require('./keys');
const settings = require('./settings-store');
const usage = require('./usage');
const permissions = require('./permissions');
const SLOT = 'elevenlabs', MODEL = 'scribe_v3', REJECTED = 'Key not accepted';
const MAX_BYTES = 1024 * 1024;
// An alignment clip is longer than a transcription clip: on a real song 20 s aligned ~97% of clips, 10 s ~60% (§278).
const CLIP_SECONDS = 10, ALIGN_SECONDS = 20;
// Pooled clips break chorus ties: on a real song three clips placed every simulated music video, one did 69–98% (§279).
const ALIGN_CLIPS = 3;
const MIME = new Map([['audio/webm;codecs=opus', 'webm'], ['audio/webm', 'webm'],
  ['audio/ogg;codecs=opus', 'ogg'], ['audio/mp4', 'm4a']]);
const requests = [];
const documents = new WeakMap(), frameEpochs = new WeakMap();
// ElevenLabs Scribe batch, $0.20/hour, checked 2026-11-26
const USD_PER_SECOND = 0.20 / 3600;
const EBML = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const CALL_WORLD = 1015;
const realtimeMedia = `(function playing(root) {
  return Array.from(root.querySelectorAll('*')).some(el => {
    if (el.matches('audio, video') && !el.paused && !el.ended && el.srcObject instanceof MediaStream) return true;
    if (el.shadowRoot && playing(el.shadowRoot)) return true;
    return false;
  });
})(document)`;
const sourceOf = s => s.mic ? s.W : s.pin;
let inFlight;
const { createHash } = require('node:crypto');
const lrc = require('./visualizer-lrc');
const preferences = require('./visualizer-settings');
const songId = require('./visualizer-songid');
const { STOPWORDS } = lrc;
const privateOffsets = new WeakMap();
const hrNow = () => performance.timeOrigin + performance.now();

function offsetFor(profile, hash) {
  if (!hash || !profile) return 0;
  if (profile.incognito) return privateOffsets.get(profile)?.get(hash) || 0;
  return settings.of(profile).get('visualizer')?.lyricOffsets?.[hash] || 0;
}

function setOffsetFor(profile, hash, value) {
  if (!profile || !/^[0-9a-f]{64}$/.test(hash) || typeof value !== 'number' || !Number.isFinite(value)) return null;
  const clamped = preferences.roundOffset(value);
  if (profile.incognito) {
    let map = privateOffsets.get(profile);
    if (!map) privateOffsets.set(profile, map = new Map());
    map.delete(hash);
    if (clamped !== 0) map.set(hash, clamped);
    while (map.size > preferences.MAX_OFFSETS) map.delete(map.keys().next().value);
    return clamped;
  }
  preferences.setLyricOffset(settings.of(profile), hash, clamped);
  return clamped;
}

// Where a video's lyrics sit, remembered per video and lyric record so a replay syncs without a clip (§279).
function alignKey(meta, duration, result) {
  return createHash('sha256').update(JSON.stringify([meta.track.toLowerCase(), meta.artist.toLowerCase(), Math.round(duration),
    result.duration, result.lines.map(line => line.t)])).digest('hex');
}
function rememberAlign(profile, key, align) {
  if (!profile || profile.incognito || !key) return;
  const value = align?.segments?.length
    ? [[null, align.offset], ...align.segments.slice(-7).map(({ from, offset }) => [from, offset])]
    : align?.offset ?? null;
  preferences.setLyricAlign(settings.of(profile), key, value);
}

function nudge(s, delta, hashOverride) {
  const hash = hashOverride || s?.song?.hash;
  if (!s?.W?.profile || !hash || typeof delta !== 'number' || !Number.isFinite(delta)) return null;
  return setOffsetFor(s.W.profile, hash, offsetFor(s.W.profile, hash) + delta);
}


function inCall(wc) {
  if (!wc || wc.isDestroyed()) return false;
  try {
    // Electron exposes permission requests here, not reliable per-tab device stop events.
    return permissions.usedFor(wc, new URL(wc.getURL()).origin).some(name => name === 'camera' || name === 'microphone');
  } catch { return false; }
}

function bind(s) {
  const source = sourceOf(s);
  if (source) s.lyricBinding = { source, document: documents.get(source) };
}

function candidates(s, ctx) {
  if (!s.mic) return [s.pin];
  return ctx.windows().flatMap(W => W.tabs ? Object.values(W.tabs.listAll().spaces).flatMap(
    space => space.tabs.map(tab => W.tabs.wcOf(tab.id))
  ) : []).filter(wc => wc && !wc.isDestroyed());
}

function controlsAvailable(s) {
  const { profile } = s.W;
  return s.design === 'glyph-rain' && !profile.incognito && (!s.mic || (settings.aiOn() && !!keys.keyFor(SLOT, profile)));
}

// Whether clips could reach ElevenLabs for this presentation at all: AI on, a working key and a pinned tab.
function canClip(s) {
  const profile = s.W.profile;
  return !!s.pin && s.source === s.pin && !s.pin.isDestroyed() && settings.aiOn() &&
    !!keys.keyFor(SLOT, profile) && !keys.info(SLOT, profile).rejected;
}

function eligible(s, ctx, incoming = false) {
  const profile = s.W.profile, source = sourceOf(s), binding = s.lyricBinding;
  if (!s.rate || profile.incognito || !settings.aiOn() || !s.helper || s.helper.isDestroyed() ||
      s.design !== 'glyph-rain' || !(s.mic ? s.micLyrics : settings.of(profile).get('visualizer').lyrics) ||
      !binding || binding.source !== source || binding.document !== documents.get(source)) return false;
  // While an alignment clip is transcribed the policy rests, so the next clip starts on a fresh one (§279).
  if (!s.mic && (s.alignRequest || !(s.song?.state === 'none' || (incoming ? alignNeeded(s) : alignArmed(s))) || !s.pin ||
      s.source !== s.pin || s.pin.isDestroyed())) return false;
  if (s.mic && ctx.visualizerPlaybackAudible()) return false;
  return !candidates(s, ctx).some(wc => inCall(wc) || (s.mic && wc.isCurrentlyAudible()));
}

const probes = new WeakMap();
function probeChildren(wc, count, until) {
  const pending = (probes.get(wc) || Promise.resolve()).catch(() => {}).then(async () => {
    if (Date.now() >= until || wc.isDestroyed()) return true;
    const client = wc.debugger, sessions = new Map(), seen = new Set();
    const command = (name, args, session) => client.sendCommand(name, args, session);
    const auto = (autoAttach, session) => command('Target.setAutoAttach', {
      autoAttach, waitForDebuggerOnStart: false, flatten: true
    }, session);
    const attached = (_event, method, params, parent) => {
      if (method === 'Target.attachedToTarget') sessions.set(params.sessionId, { parent, type: params.targetInfo.type });
    };
    const ids = tree => [tree.frame.id, ...(tree.childFrames || []).flatMap(ids)];
    async function inspect(session) {
      const { frameTree } = await command('Page.getFrameTree', {}, session);
      const frames = ids(frameTree);
      if (!session) frames.shift();
      for (const frameId of frames) {
        if (Date.now() >= until || seen.has(frameId)) return true;
        seen.add(frameId);
        const { executionContextId } = await command('Page.createIsolatedWorld', {
          frameId, worldName: 'dot-visualizer-lyrics'
        }, session);
        const { result, exceptionDetails } = await command('Runtime.evaluate', {
          expression: realtimeMedia, contextId: executionContextId, returnByValue: true
        }, session);
        if (exceptionDetails || result?.value !== false) return true;
      }
      return false;
    }
    if (!client.isAttached()) client.attach();
    client.on('message', attached);
    try {
      if (await inspect()) return true;
      await auto(true);
      for (const [session, { type }] of sessions) {
        if (Date.now() >= until) return true;
        if (type !== 'iframe') continue;
        if (await inspect(session)) return true;
        await auto(true, session);
      }
      return seen.size !== count;
    } finally {
      for (const [sessionId, { parent }] of [...sessions].reverse()) {
        await command('Target.detachFromTarget', { sessionId }, parent).catch(() => {});
      }
      await auto(false).catch(() => {});
      client.removeListener('message', attached);
    }
  });
  probes.set(wc, pending);
  return pending;
}

async function hasRealtimeMedia(s, ctx) {
  const webTabs = () => candidates(s, ctx).filter(wc => wc && !wc.isDestroyed() && /^https?:/.test(wc.getURL()));
  const tabs = new Map(webTabs().map(wc => [wc, frameEpochs.get(wc)]));
  let deadline;
  const until = Date.now() + 1000;
  try {
    return await Promise.race([
      new Promise(resolve => { deadline = setTimeout(() => resolve(true), 1000); }),
      Promise.all([...tabs].map(async ([wc, epoch]) => {
        const frames = wc.mainFrame.framesInSubtree;
        const playing = await Promise.all([
          wc.executeJavaScriptInIsolatedWorld(CALL_WORLD, [{ code: realtimeMedia }]),
          frames.length > 1 ? probeChildren(wc, frames.length - 1, until) : false
        ]);
        const current = wc.mainFrame.framesInSubtree;
        return playing.some(result => result !== false) || frameEpochs.get(wc) !== epoch ||
          current.length !== frames.length || current.some(frame => !frames.includes(frame));
      })).then(results => results.some(Boolean) ||
        webTabs().some(wc => !tabs.has(wc) || tabs.get(wc) !== frameEpochs.get(wc)))
    ]);
  } catch { return true; }
  finally { clearTimeout(deadline); }
}

// Clips may align lyrics whose length differs from the media (music videos, §276): up to ALIGN_CLIPS per song until
// one places them, at any length gap within a factor of three; a Resync tries again even when the lengths agree (§279).
const alignable = song => {
  const ratio = song.result.duration / song.clock.duration;
  return Math.abs(song.clock.duration - song.result.duration) > 3 && ratio >= 1 / 3 && ratio <= 3;
};
function alignNeeded(s) {
  const song = s.song, result = song?.result, clock = song?.clock;
  if (result?.status !== 'synced' || !clock?.initialized || !(clock.duration > 0) || !(result.duration > 0)) return false;
  return song.alignClips < ALIGN_CLIPS && (song.resync || (song.align ? checkNeeded(song) : alignable(song)));
}
// Shifts that keep the whole record inside the video (an intro before it, an outro after it).
function likely(song) {
  const gap = song.clock.duration - song.result.duration;
  return { lo: Math.min(0, gap) - 2, hi: Math.max(0, gap) + 2 };
}
// Search the likely shifts first, then anywhere the record could sit, for cuts and edits.
function place(song) {
  const { lines, duration } = song.result;
  return lrc.alignTranscript(song.alignHeard, lines, 0, likely(song)) ||
    lrc.alignTranscript(song.alignHeard, lines, 0, { lo: -duration, hi: song.clock.duration });
}
function checkNeeded(song) {
  return !song.align.restored && !song.clock.paused && Math.abs(song.clock.rate - 1) <= 0.01 &&
    Math.abs(song.clock.duration - song.align.offset - song.result.duration) > 6;
}

function fullRange(song) {
  return { lo: -song.result.duration, hi: song.clock.duration };
}

function addSegment(song, from, offset) {
  from = Math.round(Math.max(0, from) * 1000) / 1000;
  const segments = (song.align.segments || []).filter(segment => segment.from < from);
  song.align = { ...song.align, segments: [...segments, { from, offset }] };
}

function applyAlignmentClip(song, heard, clipStart) {
  song.alignArmed = false;
  song.alignHeard = [...song.alignHeard, ...heard].slice(-1000);
  if (song.resync || !song.align) {
    song.resyncStart ??= clipStart;
    const moved = song.align
      ? lrc.alignTranscript(song.alignHeard, song.result.lines, 0, fullRange(song))
      : place(song);
    if (!moved) return false;
    if (song.align) addSegment(song, song.resyncStart, moved.offset);
    else song.align = moved;
    song.align.restored = false;
    song.alignConfirmed = moved.last;
    song.resync = false;
    song.resyncStart = undefined;
    return true;
  }

  const cur = lrc.segmentOffset(song.align, clipStart);
  const { lines } = song.result;
  const confirmed = lrc.alignTranscript(heard, lines, 0, { lo: cur - 1.5, hi: cur + 1.5 });
  if (confirmed) {
    song.alignConfirmed = Math.max(song.alignConfirmed, confirmed.last);
    return false;
  }
  const moved = lrc.alignTranscript(heard, lines, 0, fullRange(song));
  if (!moved || Math.abs(moved.offset - cur) <= 1.5 || moved.first <= song.alignConfirmed ||
      lines.at(-1).t + moved.offset > song.clock.duration + 3) return false;
  const from = lrc.breakBoundary(lines, song.alignConfirmed, moved.first, cur, moved.offset);
  addSegment(song, from, moved.offset);
  song.alignConfirmed = moved.last;
  return true;
}

function checkReady(song, position) {
  const shift = lrc.segmentOffset(song.align, position);
  const from = position - shift + 1, to = from + ALIGN_SECONDS - 2;
  return song.result.lines.filter(line => line.t >= from && line.t <= to && line.words?.length >= 3).length >= 2;
}

// Record where half or more of the likely shifts put two or more line openings (three or more words) inside the clip.
// On a real song this placed every simulated video within three clips; waiting for 90% never recorded behind a
// two-minute outro (§279).
function alignReady(s) {
  if (!alignNeeded(s) || s.song.clock.paused || Math.abs(s.song.clock.rate - 1) > 0.01) return false;
  const position = s.song.clock.position(hrNow());
  if (s.song.align && !s.song.resync) return checkReady(s.song, position);
  const { lo, hi } = likely(s.song);
  const starts = s.song.result.lines.filter(line => (line.words || []).length >= 3).map(line => line.t);
  if (starts.length < 2) return false;
  let good = 0, all = 0;
  for (let shift = lo; shift <= hi + 1e-9; shift += 0.5, all++) {
    const from = position - shift + 1, to = from + ALIGN_SECONDS - 2;
    if (starts.filter(t => t >= from && t <= to).length >= 2) good++;
  }
  // A video far longer than its song has more likely shifts than the lyrics can ever fill.
  const reachable = (starts.at(-1) - starts[0] + ALIGN_SECONDS) / 0.5;
  return good >= Math.min(all, reachable) * 0.5;
}

// Once a dense stretch is found, the clip policy stays up until that clip has been transcribed, however long the
// listener waits for its spacing and limits (§279).
function alignArmed(s) {
  if (!alignNeeded(s)) return false;
  if (!s.song.alignArmed && alignReady(s)) s.song.alignArmed = true;
  return s.song.alignArmed;
}

function clearSong(s) {
  s.alignRequest?.abort();
  s.song?.lookup?.abort();
  s.song = null;
}

function invalidate(s) {
  clearSong(s);
  invalidateClips(s);
}

function invalidateClips(s) {
  s.lyricRequest?.abort();
  s.lyricGeneration = (s.lyricGeneration || 0) + 1;
  s.lyricPolicy = undefined;
  s.lyricEnabled = false;
  s.lyricStatus = '';
  s.lyricWords = new Map();
  s.lyricResult = undefined;
}

const NOW_PLAYING_WORLD = 1016;
const PREVIEW_LEAD = 0.35;
let songRevision = 0;
const nowPlaying = `(() => {
  const metadata = navigator.mediaSession?.metadata;
  const media = [...document.querySelectorAll('audio, video')]
    .filter(el => Number.isFinite(el.duration) && el.duration > 0 && !el.ended)
    .sort((a, b) => Number(a.paused) - Number(b.paused) || b.duration - a.duration)[0];
  const currentTime = media?.currentTime;
  const at = performance.timeOrigin + performance.now();
  return { title: metadata?.title, artist: metadata?.artist, album: metadata?.album,
    duration: media?.duration, currentTime, paused: media?.paused, rate: media?.playbackRate, at };
})()`;
const number = (value, min, max) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;

function syncSong(s, ctx) {
  const wc = s.source, profile = s.W.profile;
  if (s.automatic || s.mic || s.design !== 'glyph-rain' || profile.incognito || !s.rate ||
      !settings.of(profile).get('visualizer').lyrics || !wc || wc.isDestroyed() || !/^https?:/.test(wc.getURL())) {
    clearSong(s);
    return;
  }
  const base = providerBase(ctx, 'https://lrclib.net');
  const document = documents.get(wc);
  if (s.song?.wc !== wc || s.song.document !== document) {
    clearSong(s);
    s.song = { wc, document, state: base ? 'pending' : 'none', lastRead: 0, revision: 0, clock: lrc.createClock(), hash: '' };
  }
  const song = s.song;
  const now = hrNow();
  if (!base || s.songRead || now - song.lastRead < 220) return;
  song.lastRead = now;
  const read = s.songRead = wc.executeJavaScriptInIsolatedWorld(NOW_PLAYING_WORLD, [{ code: nowPlaying }]);
  const current = () => s.song === song && documents.get(wc) === document;
  void read.catch(() => null).then(raw => {
    if (!current()) return;
    const string = key => String(raw?.[key] ?? '').slice(0, 300);
    const duration = number(raw?.duration, 0, Number.MAX_SAFE_INTEGER);
    // Rounded: pages refine the media length while loading, which must not restart the song.
    const metadata = { title: string('title'), artist: string('artist'), album: string('album'), duration: Math.round(duration) };
    const meta = lrc.clean(metadata);
    const choice = songId.choice(profile);
    const key = JSON.stringify([metadata, choice]);
    const changed = key !== song.key;
    if (changed) {
      song.clock = lrc.createClock();
      s.alignRequest?.abort();
    }
    const { snapped } = song.clock.update({
      duration,
      currentTime: raw?.currentTime,
      paused: raw?.paused !== false,
      rate: raw?.rate,
      sampleAt: raw?.at,
      now: hrNow()
    });
    // An alignment clip maps to media time only if it never spans a seek, a pause or another speed (§276).
    if (snapped || song.clock.paused || Math.abs(song.clock.rate - 1) > 0.01) {
      song.clockJump = hrNow();
      if (song.align && !song.resync) song.alignArmed = false;
    }
    if (!changed) return;
    song.key = key;
    song.hash = meta.track ? lrc.songHash(meta.track, meta.artist) : '';
    song.choice = choice;
    song.align = null;
    song.alignKey = '';
    song.alignClips = 0;
    song.alignHeard = [];
    song.resync = song.alignArmed = false;
    song.resyncStart = song.alignConfirmed = undefined;
    song.alignPolicyAt = 0;
    song.revision = ++songRevision;
    song.lookup?.abort();
    song.result = null;
    song.state = meta.track ? 'pending' : 'none';
    sync(s, ctx);
    if (!meta.track) return;
    const lookup = song.lookup = new AbortController();
    void lrc.lookup({ ...meta, duration }, { base, fetch, userAgent: 'Dot/' + ctx.app.getVersion(),
      signal: lookup.signal, identify: choice ? (_meta, signal) =>
        songId.identify(profile, metadata, choice, signal, ctx.isTest) : undefined }).then(result => {
      if (!current() || lookup.signal.aborted) return;
      song.result = result;
      if (result.status === 'synced') {
        song.alignKey = alignKey(meta, duration, result);
        const saved = settings.of(profile).get('visualizer').lyricAligns?.[song.alignKey];
        if (Number.isFinite(saved)) song.align = { offset: saved, words: 0, restored: true };
        else if (Array.isArray(saved)) song.align = { offset: saved[0][1], words: 0, restored: true,
          segments: saved.slice(1).map(([from, offset]) => ({ from, offset })) };
      }
      song.words = [...new Set([...result.hook, ...result.words])];
      song.state = result.status;
      sync(s, ctx);
    });
  }).finally(() => { if (s.songRead === read) s.songRead = null; });
}

function poll(s, ctx) {
  syncSong(s, ctx);
  s.lyricPollTick = (s.lyricPollTick || 0) + 1;
  if (s.lyricPollTick % 2 === 0 || s.lyricPolicy === undefined) sync(s, ctx);
}

function sync(s, ctx) {
  syncSong(s, ctx);
  if (!s.lyricReady || !s.helper || s.helper.isDestroyed()) return;
  if (!eligible(s, ctx)) return applyPolicy(s, ctx, false);
  if (s.lyricProbe === s.helper) return;
  const helper = s.lyricProbe = s.helper;
  const generation = s.lyricGeneration;
  void hasRealtimeMedia(s, ctx).then(realtime => {
    if (s.lyricProbe !== helper) return;
    s.lyricProbe = null;
    if (s.helper === helper && !helper.isDestroyed() && generation === s.lyricGeneration) {
      applyPolicy(s, ctx, !realtime && eligible(s, ctx));
    }
  });
}

function applyPolicy(s, ctx, allowed) {
  const profile = s.W.profile;
  const status = !allowed ? '' : keys.info(SLOT, profile).rejected ? REJECTED
    : !keys.keyFor(SLOT, profile) ? 'ElevenLabs key required'
    : s.lyricRetry > Date.now() ? 'Could not reach ElevenLabs' : 'Listening for lyrics';
  const enabled = allowed && status === 'Listening for lyrics' && (!ctx.isTest || !!ctx.visualizerLyricsBaseURL);
  const seconds = enabled && alignNeeded(s) ? ALIGN_SECONDS : CLIP_SECONDS;
  const policy = enabled + ':' + status + ':' + seconds;
  if (s.lyricPolicy === policy) return;
  if (!allowed || s.lyricPolicy === undefined) invalidateClips(s);
  else if (!enabled) s.lyricGeneration++;
  s.lyricPolicy = policy;
  s.lyricEnabled = enabled;
  s.lyricStatus = status;
  if (s.song) s.song.alignPolicyAt = enabled && seconds === ALIGN_SECONDS ? hrNow() : 0;
  s.helper.send('viz:lyrics-policy', { enabled, generation: s.lyricGeneration, seconds });
}

function snapshot(s) {
  const song = s.song, result = song?.result;
  if (result && result.status !== 'none') {
    const clock = song.clock;
    const gap = Math.abs(clock.duration - result.duration);
    // Lengths within 3 s play as they are, also while a Resync looks for the video's own timing (§279).
    const synced = result.status === 'synced' && clock.duration > 0 && result.duration > 0 && (!!song.align || gap <= 3);
    const offset = synced ? offsetFor(s.W.profile, song.hash) : 0;
    const mediaPosition = clock.position(hrNow());
    const align = synced && song.align ? lrc.segmentOffset(song.align, mediaPosition) : 0;
    let line = null;
    if (synced) {
      const comp = s.compensation?.lyric || 0;
      // A position on the lyric record's own timeline, which a shorter cut of the song can reach beyond the video's end.
      const position = Math.max(-0.5, Math.min(Math.max(clock.duration, result.duration),
        mediaPosition - comp - offset - align));
      const lines = result.lines;
      let lo = 0, hi = lines.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (lines[mid].t <= position) lo = mid + 1;
        else hi = mid;
      }
      let idx = lo - 1;
      let entry = idx >= 0 ? lines[idx] : null;
      const next = lo < lines.length ? lines[lo] : null;
      const entryActive = !!(entry?.text && (entry.end === undefined || position < entry.end));
      if (next?.text) {
        const nextFirst = next.t + (next.words?.[0]?.at ?? 0);
        if (nextFirst <= position + PREVIEW_LEAD) {
          const lastWordEnd = entryActive && entry.words?.length
            ? entry.t + entry.words[entry.words.length - 1].at + 0.05
            : -Infinity;
          if (!entryActive || position >= lastWordEnd) {
            idx = lo;
            entry = next;
          }
        }
      }
      if (entry?.text && (entry.end === undefined || position < entry.end)) line = {
        id: song.revision + ':' + (idx + 1), at: position - entry.t, chorus: entry.chorus,
        start: entry.start, wordSync: !!entry.wordSync, words: entry.words
      };
    }
    // Where syncing stands, for the owner (§278). A clip is under way from the moment its clip policy is on.
    const placing = (!song.align || song.resync) && alignNeeded(s);
    const syncing = s.alignRequest && (!song.align || song.resync);
    const sync = result.status !== 'synced' ? 'untimed' : syncing ? 'syncing'
      : placing ? (s.lyricEnabled && !clock.paused ? 'syncing' : 'waiting')
      : song.align || (gap <= 3 && !song.resync) ? 'synced' : song.alignClips > 0 ? 'failed' : gap <= 3 ? 'synced' : 'mismatch';
    const progress = sync !== 'syncing' ? 0 : syncing ? 1
      : Math.max(0, Math.min(1, (hrNow() - (song.alignPolicyAt || hrNow())) / (ALIGN_SECONDS * 1000)));
    const resync = sync !== 'syncing' && result.status === 'synced' && clock.duration > 0 && result.duration > 0 && !s.alignRequest && canClip(s);
    return { enabled: true, status: s.lyricStatus || '', words: song.words,
      latest: [], mode: synced ? 'synced' : 'plain', hook: result.hook, sync, progress, resync,
      offset, align, rate: synced ? clock.rate : 0, paused: synced ? clock.paused : false, line };
  }
  return {
    mode: s.lyricEnabled ? 'transcribed' : '', hook: [], line: null,
    sync: song?.state === 'pending' ? 'finding' : s.lyricEnabled ? 'listening' : song?.state === 'none' && song.key ? 'none' : '',
    progress: 0, resync: false, offset: 0, align: 0, rate: 0, paused: false,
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

function providerBase(ctx, production) {
  if (!ctx.isTest) return production;
  try {
    const base = new URL(ctx.visualizerLyricsBaseURL);
    if (base.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(base.hostname) && !base.username && !base.password) {
      return base.origin;
    }
  } catch {}
}

async function clip(s, value, ctx) {
  const { bytes, generation, mime, drop, seconds, startedAt } = value || {};
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > MAX_BYTES ||
      !MIME.has(mime) || !Number.isFinite(seconds) || seconds <= 0 || seconds > ALIGN_SECONDS + 2) return;
  const header = Buffer.from(bytes.subarray(0, 8));
  const format = MIME.get(mime);
  if (format === 'webm' ? !header.subarray(0, 4).equals(EBML)
    : format === 'ogg' ? header.toString('latin1', 0, 4) !== 'OggS'
    : header.toString('latin1', 4, 8) !== 'ftyp') return;
  if (generation !== s.lyricGeneration || !s.lyricEnabled || !eligible(s, ctx, true)) return;
  if (await hasRealtimeMedia(s, ctx)) {
    if (generation === s.lyricGeneration && s.helper && !s.helper.isDestroyed()) applyPolicy(s, ctx, false);
    return;
  }
  const usd = seconds * USD_PER_SECOND;
  const now = Date.now(), profile = s.W.profile, base = providerBase(ctx, 'https://api.elevenlabs.io');
  const target = base && new URL('/v1/speech-to-text', base).href;
  while (requests.length && now - requests[0] >= 60000) requests.shift();
  if (!target || generation !== s.lyricGeneration || !s.lyricEnabled || !eligible(s, ctx, true) ||
      inFlight || requests.length >= 2 || usage.checkCap({ provider: SLOT, usd })) return;
  const key = keys.keyFor(SLOT, profile);
  if (!key) return;
  // An alignment clip needs to know where it sits in the media.
  const song = s.song, aligning = alignNeeded(s), revision = song?.revision;
  let clipStart;
  if (aligning) {
    const at = hrNow(), age = (at - startedAt) / 1000;
    if (!Number.isFinite(startedAt) || age < seconds - 1 || age > seconds + 30) return;
    // The clock only runs forward from its last sample, so step back from now. A clip that spans a seek or
    // pause cannot be placed; it is set aside and the song keeps its clips.
    if (!(song.clockJump < startedAt)) return;
    clipStart = song.clock.position(at) - age - (s.compensation?.capture ?? 0.045);
    if (song.align && !song.resync && !checkReady(song, clipStart)) {
      song.alignArmed = false;
      sync(s, ctx);
      return;
    }
    // Counted when sent, handed back unless a transcript returns (§279).
    song.alignClips++;
  }
  const body = new FormData();
  body.append('file', new Blob([bytes], { type: mime }), 'clip.' + MIME.get(mime));
  body.append('model_id', MODEL);
  body.append('tag_audio_events', 'false');
  body.append('timestamps_granularity', 'word');
  const ctrl = inFlight = new AbortController();
  if (aligning) s.alignRequest = ctrl; else s.lyricRequest = ctrl;
  const timer = setTimeout(() => ctrl.abort(), 30000);
  // Alignment answers stay wanted while the same song plays, even after the clip policy switches off.
  const sameSong = () => s.song === song && song.revision === revision;
  const current = () => keys.keyFor(SLOT, profile) === key && (aligning ? sameSong()
    : generation === s.lyricGeneration && eligible(s, ctx, true));
  let transcribed = false;
  requests.push(now);
  let retry = 0;
  try {
    const res = await fetch(target, { method: 'POST', redirect: 'error', signal: ctrl.signal, headers: { 'xi-api-key': key }, body });
    if (res.ok) usage.record({ profile, provider: SLOT, model: MODEL, feature: 'lyrics', audioSeconds: seconds, usd, est: true });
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
    if (aligning) {
      // Every clip of the song pools in media time, so a later clip can settle what an earlier one could not (§279).
      const words = (Array.isArray(data?.words) ? data.words.slice(0, 1000) : [])
        .filter(word => word?.type === 'word' && typeof word.text === 'string');
      const heard = words.filter(word => Number.isFinite(word.start))
        .map(word => ({ text: word.text.slice(0, 160), start: clipStart + word.start }));
      // Any transcript counts, even an empty one: ElevenLabs bills it, and the clip budget bounds the spend (§279).
      transcribed = true;
      if (applyAlignmentClip(song, heard, clipStart)) rememberAlign(profile, song.alignKey, song.align);
    } else ingest(s, data, drop === true, key);
  } catch {
    if (current()) {
      s.lyricErrors = (s.lyricErrors || 0) + 1;
      s.lyricRetry = Date.now() + Math.min(300000, Math.max(retry, 15000 * 2 ** (s.lyricErrors - 1)));
    }
  } finally {
    clearTimeout(timer);
    if (aligning && !transcribed && sameSong()) song.alignClips--;
    if (s.lyricRequest === ctrl) s.lyricRequest = null;
    if (s.alignRequest === ctrl) s.alignRequest = null;
    inFlight = null;
    sync(s, ctx);
  }
}

// Resync keeps earlier timing while fresh clips place the rest of the video.
function resync(s, ctx) {
  const song = s.song;
  if (!snapshot(s).resync) return;
  if (song.align) {
    const position = song.clock.position(hrNow());
    song.align = { ...song.align, segments: song.align.segments?.filter(segment => segment.from < position) };
    rememberAlign(s.W.profile, song.alignKey, song.align);
  }
  Object.assign(song, { alignClips: 0, alignHeard: [], resync: true, resyncStart: undefined, alignArmed: true });
  sync(s, ctx);
}

function resetFixture() { requests.length = 0; }

function documentChanged(wc, mainFrame) {
  frameEpochs.set(wc, (frameEpochs.get(wc) || 0) + 1);
  if (mainFrame) documents.set(wc, (documents.get(wc) || 0) + 1);
}

function register(ctx, presentations, configure) {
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
  settings.onAnyChange((_profile, name) => {
    if (name === 'visualizer' || name === 'aiFeatures') for (const s of presentations()) {
      if (s.song?.choice && s.song.choice !== songId.choice(s.W.profile) && s.song.state === 'pending') {
        s.song.lookup?.abort();
        s.song.key = null;
      }
      sync(s, ctx);
      if (name === 'aiFeatures') configure(s);
    }
  });
  keys.onChange(slot => {
    if (slot !== SLOT) return;
    for (const W of ctx.windows()) if (!W.profile.incognito) ctx.forProfile(W.profile).sendInternal('keys:update', {});
    for (const s of presentations()) {
      configure(s);
      invalidate(s);
      s.lyricRetry = 0;
      s.lyricErrors = 0;
      sync(s, ctx);
    }
  });
}

module.exports = { controlsAvailable, bind, clip, invalidate, snapshot, sync, poll, nudge, resync, offsetFor, setOffsetFor, register, documentChanged, resetFixture, alignNeeded, alignReady, applyAlignmentClip };
