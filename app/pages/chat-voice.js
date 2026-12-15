// Text-only voice loop. The host owns system dictation; synthesis uses local system voices only.
'use strict';
(function (root) {
  function create({ input, listen, stopListening, send, speak, cancelSpeech, state, later = setTimeout, cancel = clearTimeout }) {
    let active = false, phase = '', timer, generation = 0;
    const update = next => { phase = next; state(active, phase); };
    function stop() { active = false; generation++; cancel(timer); stopListening(); cancelSpeech(); update(''); }
    async function listening() {
      if (!active) return;
      const g = generation; update('listening');
      const ok = await listen(); if (g !== generation) return;
      if (!ok) stop();
    }
    function changed(composing = false) {
      cancel(timer);
      if (!active || phase !== 'listening' || composing || !input().trim()) return;
      const g = generation, text = input();
      timer = later(async () => {
        if (!active || g !== generation || input() !== text) return;
        update('sending'); stopListening();
        const reply = await send(); if (!active || g !== generation) return;
        if (!reply) return stop();
        update('speaking');
        if (!await speak(reply) || !active || g !== generation) { if (g === generation) stop(); return; }
        await listening();
      }, 1500);
    }
    return { start() { if (active) return stop(); active = true; generation++; listening(); }, stop, changed, active: () => active };
  }
  if (typeof module !== 'undefined') module.exports = { create }; else root.EpochVoice = { create };
})(typeof window === 'undefined' ? globalThis : window);

// Standard audio engine. The legacy create() above remains the dictation-only fallback.
(function (root) {
  function createAudio({ openMic, transcribe, send, speak, cancelSpeech, cancelSend = () => {}, stopMedia = () => {}, state, error = () => {}, later = setTimeout, cancel = clearTimeout }) {
    let active = false, phase = '', capture, timer, generation = 0, turn = 0, reply = '', spoken = 0, chain = Promise.resolve(), micPending = false;
    const update = next => { phase = next; state(active, phase); };
    const idle = () => { cancel(timer); timer = later(() => stop('Voice mode stopped after 2 minutes of silence'), 120000); };
    function stop(message) { active = false; generation++; turn++; cancel(timer); capture?.close(); capture = null; cancelSpeech(); cancelSend(); stopMedia(); update(''); if (message) error(message); }
    function barge() {
      if (!active) return;
      cancel(timer); turn++; reply = ''; spoken = 0; chain = Promise.resolve(); cancelSpeech(); cancelSend(); update('listening');
    }
    function queue(text, flush = false) {
      if (!active || typeof text !== 'string' || text.length > 200000) return;
      reply = text;
      const completed = flush ? text.length : [...text.matchAll(/[.!?。！？](?:["'”’)]*)\s/g)].at(-1);
      const end = typeof completed === 'number' ? completed : completed ? completed.index + completed[0].length : 0;
      if (end <= spoken) return;
      const say = text.slice(spoken, end); spoken = end; const current = turn, g = generation;
      chain = chain.then(async () => {
        if (!active || current !== turn || g !== generation) return;
        update('speaking'); const result = await speak(say);
        if (!active || current !== turn || g !== generation) return;
        if (result === false || result?.ok === false) stop(result?.message || 'Speech stopped');
      });
    }
    async function speech(blob, transcript) {
      if (!active || (!blob?.size && transcript === undefined)) return;
      idle(); const current = turn, g = generation; update('thinking');
      try {
        const result = transcript === undefined ? await transcribe(blob) : { ok: true, text: transcript }; blob = null;
        if (!active || current !== turn || g !== generation) return;
        if (!result.ok) return stop(result.message);
        if (!result.text.trim()) { update('listening'); return; }
        reply = ''; spoken = 0;
        const answer = await send(result.text);
        if (!active || current !== turn || g !== generation) return;
        if (!answer) return stop();
        queue(answer, true); await chain;
        if (active && current === turn && g === generation) update('listening');
      } catch { if (active && current === turn && g === generation) stop('Voice mode could not continue'); }
    }
    return { active: () => active, phase: () => phase, changed() {}, delta: queue, stop, hide: () => stop(), barge,
      async start() {
        if (active) return stop(); active = true; const g = ++generation; turn++; idle(); update('listening'); micPending = true;
        try {
          const mic = await openMic({ vad: { silenceMs: 800, minSpeechMs: 180 }, onSpeechStart: barge, onSpeechEnd: speech, onTranscript: value => { if (value.done) speech(null, value.text); }, onClose: () => { if (!micPending && active && g === generation) stop(); } });
          if (!active || g !== generation) { mic.close(); return; } capture = mic;
        } catch (e) { if (active && g === generation) stop(e.voiceMessage || 'Microphone could not start'); }
        finally { micPending = false; }
      }
    };
  }
  if (typeof module === 'object') module.exports.createAudio = createAudio; else root.EpochVoice.createAudio = createAudio;
})(typeof window === 'undefined' ? globalThis : window);
