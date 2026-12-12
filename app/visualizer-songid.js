// Identify a song using only its transient media-session metadata.
'use strict';
const answers = new WeakMap();
const system = 'Identify the song from the media metadata. Return only JSON with track and artist string fields, or {"unknown":true} if uncertain.';
const field = value => typeof value === 'string' && value.length > 0 && value.length <= 200 &&
  value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value);

function parse(text) {
  if (typeof text !== 'string' || text.length > 2500) return null;
  try {
    // Many models wrap JSON in a code fence even when asked not to.
    const value = JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.unknown === true) return null;
    const track = typeof value.track === 'string' ? value.track.trim() : '';
    const artist = typeof value.artist === 'string' ? value.artist.trim() : '';
    if (field(track) && field(artist)) return { track, artist };
  } catch {}
  return null;
}

function choice(profile) {
  const settings = require('./settings-store');
  if (profile.incognito || !settings.aiOn()) return null;
  const visualizer = settings.of(profile).get('visualizer');
  return visualizer.lyrics && visualizer.songLookup !== 'off' ? visualizer.songLookup : null;
}

function route(selected) {
  const at = selected.indexOf(':');
  return { cheapest: selected === 'cheapest', selection: at < 0 ? undefined :
    { id: selected.slice(0, at), model: selected.slice(at + 1) } };
}

function available(profile, selected) {
  if (!selected || selected === 'off' || profile.incognito || !require('./settings-store').aiOn()) return false;
  const { cheapest, selection } = route(selected);
  return !!require('./media-ai').textChoice(profile, cheapest, selection);
}

function identify(profile, { title, artist, album, duration }, selected, signal, isTest) {
  if (signal?.aborted || choice(profile) !== selected || !selected) return null;
  const text = JSON.stringify({ title, artist, album, duration });
  let cache = answers.get(profile);
  if (!cache) answers.set(profile, cache = new Map());
  if (cache.has(text)) return cache.get(text);
  const timeout = AbortSignal.timeout(15000);
  const pending = require('./media-ai').text(profile, {
    feature: 'song-lookup', text, system, untrusted: true, maxTokens: 256,
    ...route(selected),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout, loopbackOnly: isTest
  }).then(result => {
    // Only a real answer is remembered; a failed or timed-out call may be retried on a later play.
    if (!result.ok) cache.delete(text);
    return result.ok ? parse(result.text) : null;
  }, () => { cache.delete(text); return null; });
  cache.set(text, pending);
  return pending;
}

module.exports = { choice, available, identify };

if (require.main === module) {
  const assert = require('node:assert/strict');
  const valid = { track: 'Mr. Brightside', artist: 'The Killers' };
  assert.deepEqual(parse(JSON.stringify(valid)), valid);
  assert.deepEqual(parse('```json\n' + JSON.stringify({ ...valid, album: 'Hot Fuss' }) + '\n```'), valid);
  assert.deepEqual(parse(JSON.stringify({ track: ' Mr. Brightside ', artist: 'The Killers' })), valid);
  for (const answer of [
    '{"unknown":true}', '[]', 'null', 'malformed', JSON.stringify({ ...valid, unknown: true }),
    ...['', '   ', 'line\nbreak', 'a\u007fb', 'a\u200bb', 'x'.repeat(201), 12].map(track =>
      JSON.stringify({ ...valid, track })), ' '.repeat(2501) + JSON.stringify(valid)
  ]) assert.equal(parse(answer), null);
  console.log('visualizer-songid self-check ok');
}
