// Shared renderer audio. Load audio-capture.css too; callers place controller.meter in their listening surface.
// Main's test flag is checked BEFORE any capture or playback API. fake(samples) is sticky for this document.
'use strict';
(() => {
  let fakeMode = false, fakeSamples = [], modePromise, epoch = 0, blurEpoch = 0, pendingPush = 0;
  const live = new Set(), players = new Set();
  async function testMode() {
    if (fakeMode) return true;
    if (!modePromise) modePromise = window.dotMedia?.capabilities().then(r => {
      if (!r?.ok || typeof r.isTest !== 'boolean') throw Error('Audio is unavailable');
      return r.isTest;
    });
    if (!modePromise) throw Error('Audio is unavailable');
    return fakeMode || await modePromise;
  }
  function meter() {
    const node = document.createElement('span'); node.className = 'dot-audio-meter'; node.setAttribute('role', 'status'); node.setAttribute('aria-label', 'Listening');
    for (let i = 0; i < 5; i++) node.append(document.createElement('i'));
    // The meter is visible from the instant a stream opens; a lane may move it into its own surface.
    document.body.append(node);
    return node;
  }
  function detector(opts, speechEnd) {
    const silence = Math.max(100, Math.min(10000, opts.vad?.silenceMs || 800)), min = Math.max(0, Math.min(5000, opts.vad?.minSpeechMs ?? 150));
    let speaking = false, voiceMs = 0, quietMs = 0;
    return (level, ms) => {
      if (level >= .025) {
        quietMs = 0; voiceMs += ms;
        if (!speaking && voiceMs >= min) { speaking = true; opts.onSpeechStart?.(); }
      } else if (speaking) { quietMs += ms; if (quietMs >= silence) { speaking = false; voiceMs = quietMs = 0; speechEnd(); } }
      else voiceMs = 0;
    };
  }
  function paint(node, level, opts) { for (let i = 0; i < 5; i++) { node.children[i].classList.toggle('lit', level * 5 > i); node.children[i].style.setProperty('--level-opacity', .35 + .65 * Math.max(0, Math.min(1, level * 5 - i))); } opts.onLevel?.(level); }
  function watch(controller) {
    live.add(controller);
    return controller;
  }
  function fakeCapture(opts = {}, stream) {
    const node = meter(); let closed = false, time = 0, chunkTime = 0, bytes = [];
    const end = () => { if (!closed) { opts.onSpeechEnd?.(new Blob(bytes.length ? bytes : [new Uint8Array([0, 1, 2])], { type: 'audio/webm;codecs=opus' })); bytes = []; } };
    const detect = detector(opts, end);
    const controller = watch({ meter: node, fake: true, pushToTalk: opts.pushToTalk === true,
      push(sample) {
        if (closed) return;
        const level = Math.max(0, Math.min(1, typeof sample === 'number' ? sample : sample.level || 0)), ms = typeof sample === 'object' ? sample.ms || 100 : 100;
        time += ms; chunkTime += ms; bytes.push(new Uint8Array([Math.round(level * 255)])); paint(node, level, opts); detect(level, ms);
        if (chunkTime >= (opts.chunkMs || 1000)) { opts.onChunk?.(new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm;codecs=opus' })); chunkTime = 0; }
      },
      async flush() { if (!closed) opts.onChunk?.(new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm;codecs=opus' })); controller.close(); },
      finish() { const blob = new Blob(bytes.length ? bytes : [new Uint8Array([0, 1, 2])], { type: 'audio/webm;codecs=opus' }); controller.close(); return Promise.resolve(blob); },
      close() { if (closed) return; closed = true; bytes = []; stream?.getTracks().forEach(t => t.stop()); node.remove(); live.delete(controller); opts.onClose?.(); }
    });
    queueMicrotask(() => { for (const sample of fakeSamples) controller.push(sample); });
    return controller;
  }
  async function fromStream(stream, opts = {}) {
    const started = epoch;
    if (await testMode()) { stream?.getTracks().forEach(t => t.stop()); return fakeCapture(opts); }
    if (document.hidden || started !== epoch) { stream?.getTracks().forEach(t => t.stop()); throw Error('Stopped'); }
    if (!stream?.getAudioTracks().length || stream.getVideoTracks().length) { stream?.getTracks().forEach(t => t.stop()); throw Error('Choose an audio-only stream'); }
    const node = meter(), recorders = new Set(); let closed = false, flushing = false, raf, context, speech, last = performance.now();
    const controller = watch({ meter: node, fake: false, pushToTalk: opts.pushToTalk === true,
      async flush() {
        if (closed || flushing) return; flushing = true;
        stream.getTracks().forEach(t => t.stop());
        await Promise.all([...recorders].map(r => new Promise(resolve => { const previous = r.onstop; r.onstop = () => { previous?.(); resolve(); }; if (r.state !== 'inactive') r.stop(); else resolve(); })));
        controller.close();
      }, close() {
      if (closed) return; closed = true; cancelAnimationFrame(raf);
      for (const r of recorders) if (r.state !== 'inactive') r.stop(); recorders.clear();
      stream.getTracks().forEach(t => t.stop()); context?.close().catch(() => {}); node.remove(); live.delete(controller); opts.onClose?.();
    } });
    try {
      const mimeType = 'audio/webm;codecs=opus';
      if (!MediaRecorder.isTypeSupported(mimeType)) throw Error('Audio recording is unavailable');
      // Stop/restart makes each chunk a standalone WebM, rather than an undecodable continuation fragment.
      function record(done, cycle = false) {
        let chunks = [], size = 0, timer;
        const r = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 }); recorders.add(r);
        r.ondataavailable = e => { if (!closed && e.data.size) { size += e.data.size; if (size > 25 * 1024 * 1024) { controller.close(); return; } chunks.push(e.data); } };
        r.onerror = () => controller.close();
        r.onstop = () => {
          clearTimeout(timer); recorders.delete(r);
          const blob = !closed && chunks.length ? new Blob(chunks, { type: mimeType }) : null; chunks = [];
          if (blob) done?.(blob);
          if (!closed && !flushing && cycle) record(done, true);
        };
        r.start();
        timer = setTimeout(() => { if (r.state !== 'inactive') r.stop(); }, cycle ? Math.max(250, Math.min(60000, opts.chunkMs || 1000)) : 60000);
        return r;
      }
      if (opts.onChunk) record(opts.onChunk, true);
      if (opts.capture) {
        let resolve; const finished = new Promise(r => { resolve = r; });
        const whole = record(blob => resolve(blob));
        controller.finish = async () => { if (closed) return null; if (whole.state !== 'inactive') whole.stop(); const blob = await finished; controller.close(); return blob; };
        const close = controller.close;
        controller.close = () => { resolve(null); close(); };
      }
      const originalStart = opts.onSpeechStart;
      const detect = detector({ ...opts, onSpeechStart: () => { speech = record(blob => { speech = null; opts.onSpeechEnd?.(blob); }); originalStart?.(); } }, () => { if (speech?.state === 'recording') speech.stop(); });
      context = new AudioContext(); const source = context.createMediaStreamSource(stream), analyser = context.createAnalyser();
      analyser.fftSize = 512; source.connect(analyser); const values = new Float32Array(analyser.fftSize);
      const tick = () => {
        if (closed) return;
        analyser.getFloatTimeDomainData(values); const rms = Math.sqrt(values.reduce((sum, x) => sum + x * x, 0) / values.length), now = performance.now();
        paint(node, Math.min(1, rms * 5), opts); detect(rms, Math.min(100, now - last)); last = now; raf = requestAnimationFrame(tick);
      };
      for (const track of stream.getTracks()) track.addEventListener('ended', () => controller.close(), { once: true });
      await context.resume(); tick(); return controller;
    } catch { controller.close(); throw Error('Audio recording is unavailable'); }
  }
  async function openMic(opts = {}) {
    const started = epoch, blurred = blurEpoch;
    if (opts.pushToTalk) pendingPush++;
    try {
      if (await testMode()) return fakeCapture(opts);
      if (document.hidden || started !== epoch || opts.pushToTalk && (blurred !== blurEpoch || document.hasFocus?.() === false)) throw Error('Stopped');
      // Call dotMedia.armMic() from the owner's click/shortcut first; main refuses all unarmed media requests.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      if (document.hidden || started !== epoch || opts.pushToTalk && blurred !== blurEpoch) { stream.getTracks().forEach(t => t.stop()); throw Error('Stopped'); }
      return await fromStream(stream, opts);
    } finally { if (opts.pushToTalk) pendingPush--; }
  }
  function play(arrayBuffer, { onEnd } = {}) {
    let stopped = false, paused = false, audio, url, resolve;
    const finished = new Promise(r => { resolve = r; });
    const player = { finished, pause() { paused = true; audio?.pause(); }, resume() { paused = false; if (audio && !stopped) audio.play().catch(() => player.stop()); }, stop() {
      if (stopped) return; stopped = true; audio?.pause(); if (audio) audio.src = ''; if (url) URL.revokeObjectURL(url); players.delete(player); resolve(); onEnd?.();
    } };
    players.add(player);
    (async () => {
      try {
        if (await testMode() || stopped) { player.stop(); return; }
        if (!(arrayBuffer instanceof ArrayBuffer || arrayBuffer instanceof Uint8Array) || arrayBuffer.byteLength > 25 * 1024 * 1024) { player.stop(); return; }
        url = URL.createObjectURL(new Blob([arrayBuffer], { type: 'audio/mpeg' })); audio = new Audio(url);
        audio.onended = audio.onerror = () => player.stop(); if (!paused) await audio.play();
      } catch { player.stop(); }
    })();
    return player;
  }
  function close(keepPlayback = false) { epoch++; if (!(keepPlayback === true && window.dotRead)) window.dotMedia?.stop?.().catch(() => {}); for (const c of [...live]) c.close(); if (!(keepPlayback === true && window.dotRead)) for (const p of [...players]) p.stop(); }
  document.addEventListener('visibilitychange', () => { if (document.hidden) close(true); });
  window.addEventListener('pagehide', close); window.addEventListener('beforeunload', close);
  window.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  window.addEventListener('blur', () => {
    blurEpoch++; const talk = [...live].filter(c => c.pushToTalk);
    if (talk.length || pendingPush) window.dotMedia?.stop?.().catch(() => {});
    for (const c of talk) c.close();
  });
  window.DotAudio = { openMic, fromStream, play, close, fake(samples = []) { fakeMode = true; fakeSamples = Array.isArray(samples) ? samples : []; return window.DotAudio; } };
})();
