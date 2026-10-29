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
  if (typeof module !== 'undefined') module.exports = { create }; else root.DotVoice = { create };
})(typeof window === 'undefined' ? globalThis : window);
