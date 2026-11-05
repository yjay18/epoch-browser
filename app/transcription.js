// Transcription-only Realtime protocol. No capture, credentials, files or automatic reconnect.
'use strict';
const MODEL = 'gpt-live-transcribe', RATE = 24000;
const EVENTS = Object.freeze({ delta: 'conversation.item.input_audio_transcription.delta', completed: 'conversation.item.input_audio_transcription.completed', failed: 'conversation.item.input_audio_transcription.failed' });
function session(language) {
  return { type: 'transcription', audio: { input: { format: { type: 'audio/pcm', rate: RATE }, transcription: { model: MODEL, delay: 'low', ...(language && language !== 'auto' ? { languages: [language] } : {}) }, turn_detection: null } } };
}
function create({ send, close, redact = s => s, segment, failure }) {
  let active = true, bytes = 0, quiet = 0, voiced = false, turnMs = 0, commits = 0, totalBytes = 0;
  const items = new Map(), order = [], completed = new Set(), boundaries = new Map(), pendingBoundaries = [];
  function stop() { if (!active) return; active = false; items.clear(); order.length = 0; completed.clear(); boundaries.clear(); pendingBoundaries.length = 0; close(); }
  function fail() { if (!active) return; stop(); failure(); }
  function emit(id, text, done) {
    // Hold unfinished tokens to avoid exposing a credential split across arbitrary deltas.
    segment({ id, text: redact(done ? text : text.replace(/[A-Za-z0-9_-]+$/, '')), done, ...(done ? { audioEndBytes: boundaries.get(id) } : {}) });
  }
  function drain() {
    while (order.length && items.get(order[0])?.done) {
      const id = order.shift(), row = items.get(id); items.delete(id); completed.add(id);
      if (completed.size > 2000) completed.delete(completed.values().next().value);
      commits = Math.max(0, commits - 1); emit(id, row.text, true); boundaries.delete(id);
    }
  }
  function event(e) {
    if (!active || !e || typeof e.type !== 'string') return;
    if (e.type === 'error' || e.type === EVENTS.failed) return fail();
    const id = e.item_id;
    if (typeof id !== 'string' || !id || id.length > 180 || completed.has(id)) return;
    if (e.type === 'input_audio_buffer.committed') {
      if (order.length >= 120 && !order.includes(id)) return fail();
      if (!order.includes(id)) { order.push(id); boundaries.set(id, pendingBoundaries.shift()); } drain(); return;
    }
    if (![EVENTS.delta, EVENTS.completed].includes(e.type)) return;
    // PCM input creates one audio content part per item.
    if (e.content_index !== undefined && e.content_index !== 0) return;
    if (items.size >= 120 || order.length > 120) return fail();
    const row = items.get(id) || { text: '', done: false };
    if (row.done) return;
    const done = e.type === EVENTS.completed, text = done ? e.transcript : row.text + (typeof e.delta === 'string' ? e.delta : '');
    if (typeof text !== 'string' || text.length > 64000) return fail();
    row.text = text; row.done = done; items.set(id, row);
    // Only commit acknowledgements define turn order; transcript events can arrive first.
    if (done) drain(); else emit(id, text, false);
  }
  function commit() {
    if (!active || !voiced || bytes < RATE / 5) return; // API requires at least 100 ms of PCM16.
    commits++; pendingBoundaries.push(totalBytes); send({ type: 'input_audio_buffer.commit' }); bytes = quiet = turnMs = 0; voiced = false;
  }
  function append(audio) {
    if (!active || !Buffer.isBuffer(audio) || !audio.length || audio.length > RATE * 2 || audio.length % 2) return false;
    totalBytes += audio.length; send({ type: 'input_audio_buffer.append', audio: audio.toString('base64') }); bytes += audio.length;
    const ms = audio.length / (RATE * 2) * 1000; let energy = 0;
    for (let i = 0; i < audio.length; i += 2) energy += (audio.readInt16LE(i) / 32768) ** 2;
    if (Math.sqrt(energy / (audio.length / 2)) > .015) { if (!voiced) turnMs = 0; voiced = true; quiet = 0; } else quiet += ms;
    turnMs += ms;
    if (voiced && (quiet >= 800 || turnMs >= 15000)) commit();
    else if (!voiced && turnMs >= 1000) { send({ type: 'input_audio_buffer.clear' }); bytes = quiet = turnMs = 0; }
    return true;
  }
  return { event, append, commit, stop, fail, active: () => active, pending: () => Math.max(commits, order.length) };
}
// Continuous tab capture stays 16 kHz mono; the API wire is PCM16 mono at 24 kHz.
function resample16(audio) {
  const count = audio.length / 2, out = Buffer.alloc(Math.floor(count * 1.5) * 2);
  for (let i = 0; i < out.length / 2; i++) { const at = i / 1.5, j = Math.floor(at), a = audio.readInt16LE(j * 2), b = audio.readInt16LE(Math.min(count - 1, j + 1) * 2); out.writeInt16LE(Math.round(a + (b - a) * (at - j)), i * 2); }
  return out;
}
module.exports = { MODEL, RATE, EVENTS, session, create, resample16 };
