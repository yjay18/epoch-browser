// Verbatim Gemini segments. Keep ids and PCM offsets monotonic across ten-minute socket boundaries.
'use strict';
const live = require('./gemini-live'), { redact } = require('./media-text');
const CHUNK = live.RATE / 5; // 100 ms of mono PCM16
function setup(language) {
  return { model: 'models/' + live.STT_MODEL, generationConfig: { responseModalities: ['TEXT'] },
    inputAudioTranscription: { languageCodes: language && language !== 'auto' ? [language] : [], mode: 'VERBATIM' } };
}
async function create({ endpoint, signal, language, segment, failure }) {
  let socket, closed = false, timer, rotation, current, index = 0, sent = 0, tail = Buffer.alloc(0);
  let interim = false, voiced = false, dirty = false, boundary, queued = [], queuedBytes = 0;
  function stop() {
    closed = true; clearTimeout(timer); socket?.close(); queued = []; tail = Buffer.alloc(0);
  }
  function event({ serverContent: content }) {
    if (closed || !content) return;
    const final = content.inputTranscription, partial = content.interimInputTranscription;
    if (!final && !partial) return;
    const text = (final || partial).text ?? '';
    if (typeof text !== 'string' || text.length > 64000) throw Error();
    const id = 'segment-' + index;
    if (!final) {
      interim = true;
      segment({ id, text: redact(text.replace(/[A-Za-z0-9_-]+$/, '')), done: false }); return;
    }
    index++; interim = false; voiced = false;
    segment({ id, text: redact(text), done: true, audioEndBytes: boundary ?? sent });
    boundary = undefined;
  }
  async function open() {
    current = language;
    const next = await live.connect(endpoint, setup(current), signal, event, failure);
    if (closed || signal.aborted) { next.close(); throw Error(); }
    socket = next;
    timer = setTimeout(rotate, 9.5 * 60000); timer.unref?.();
  }
  function write(audio) {
    sent += audio.length; dirty = true;
    if (!voiced) for (let i = 0; i < audio.length; i += 2) {
      if (Math.abs(audio.readInt16LE(i)) > 492) { voiced = true; break; }
    }
    return live.sendAudio(socket, audio);
  }
  function flush() {
    if (tail.length) { const last = tail; tail = Buffer.alloc(0); write(last); }
    if (!dirty || closed) return;
    dirty = false; boundary = sent;
    socket.send({ realtimeInput: { audioStreamEnd: true } });
  }
  async function drain() {
    flush();
    const until = Date.now() + 2000;
    while (!closed && (interim || voiced) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 25));
    return !closed && !interim && !voiced;
  }
  function rotate() {
    if (rotation || closed) return;
    clearTimeout(timer);
    rotation = (async () => {
      await drain();
      if (closed) return;
      socket.close();
      if (interim) segment({ id: 'segment-' + index, text: '', done: false });
      index++; interim = voiced = false; boundary = undefined;
      await open();
      rotation = null;
      const buffered = queued; queued = []; queuedBytes = 0;
      for (const packet of buffered) if (packet) append(packet); else commit();
      if (language !== current) rotate();
    })().catch(() => { if (!closed) failure(); });
  }
  function append(audio) {
    if (closed || !Buffer.isBuffer(audio) || !audio.length || audio.length > live.RATE * 2 || audio.length % 2) return false;
    if (rotation) {
      queuedBytes += audio.length;
      if (queuedBytes > live.RATE * 2 * 15 || queued.length >= 512) { failure(); return false; }
      queued.push(audio); return true;
    }
    const bytes = tail.length ? Buffer.concat([tail, audio]) : audio;
    let offset = 0;
    for (; offset + CHUNK <= bytes.length; offset += CHUNK) if (!write(bytes.subarray(offset, offset + CHUNK))) return false;
    tail = bytes.subarray(offset); return true;
  }
  function commit() {
    if (closed) return;
    if (rotation) { if (queued.at(-1)) queued.push(null); }
    else flush();
  }
  await open();
  return { append, commit, stop, async finish() { while (rotation && !closed) await rotation; return drain(); },
    language(value) { language = value; if (current !== language) rotate(); } };
}
module.exports = { create };
