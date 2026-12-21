// Shared renderer audio. Load audio-capture.css too; callers place controller.meter in their listening surface.
// Main's test flag is checked BEFORE any capture or playback API. fake(samples) is sticky for this document.
'use strict';
(() => {
  let fakeMode = false, fakeSamples = [], modePromise, epoch = 0, blurEpoch = 0, pendingPush = 0;
  const live = new Set(), players = new Set();
  async function testMode() {
    if (fakeMode) return true;
    if (!modePromise) modePromise = window.epochMedia?.capabilities().then(r => {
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
  const pcmRate = opts => opts.sampleRate === 16000 ? 16000 : 24000;
  function fakeCapture(opts = {}, stream) {
    const node = meter(); let streaming = !!opts.onPCM, closed = false, captureStopped = false, time = 0, chunkTime = 0, bytes = [];
    const end = () => { if (!closed) { opts.onSpeechEnd?.(streaming ? null : new Blob(bytes.length ? bytes : [new Uint8Array([0, 1, 2])], { type: 'audio/webm;codecs=opus' })); bytes = []; } };
    const detect = detector(opts, end);
    const controller = watch({ meter: node, fake: true, pushToTalk: opts.pushToTalk === true,
      push(sample) {
        if (closed || captureStopped) return;
        const level = Math.max(0, Math.min(1, typeof sample === 'number' ? sample : sample.level || 0)), ms = typeof sample === 'object' ? sample.ms || 100 : 100;
        if (streaming || opts.onRecordedPCM) { const pcm = new Int16Array(Math.min(pcmRate(opts), Math.floor(ms * pcmRate(opts) / 1000))); pcm.fill(Math.round(level * 32767)); const audio = new Uint8Array(pcm.buffer); opts.onRecordedPCM?.(audio); if (streaming) opts.onPCM(audio); }
        time += ms; chunkTime += ms; bytes.push(new Uint8Array([Math.round(level * 255)])); paint(node, level, opts); detect(level, ms);
        if (!streaming && chunkTime >= (opts.chunkMs || 1000)) { opts.onChunk?.(new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm;codecs=opus' })); chunkTime = 0; }
      },
      fallback() { streaming = false; },
      stopCapture() { if (captureStopped) return; captureStopped = true; stream?.getTracks().forEach(t => t.stop()); node.remove(); },
      async flush() { if (!closed && !streaming) opts.onChunk?.(new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm;codecs=opus' })); controller.close(); },
      finish() { const blob = new Blob(bytes.length ? bytes : [new Uint8Array([0, 1, 2])], { type: 'audio/webm;codecs=opus' }); controller.close(); return Promise.resolve(blob); },
      close() { if (closed) return; closed = true; bytes = []; controller.stopCapture(); live.delete(controller); opts.onClose?.(); }
    });
    queueMicrotask(() => { for (const sample of fakeSamples) controller.push(sample); });
    return controller;
  }
  async function fromStream(stream, opts = {}) {
    const started = epoch;
    if (await testMode()) { stream?.getTracks().forEach(t => t.stop()); return fakeCapture(opts); }
    if (document.hidden || started !== epoch) { stream?.getTracks().forEach(t => t.stop()); throw Error('Stopped'); }
    if (!stream?.getAudioTracks().length || stream.getVideoTracks().length) { stream?.getTracks().forEach(t => t.stop()); throw Error('Choose an audio-only stream'); }
    const node = meter(), recorders = new Set(); let streaming = !!opts.onPCM, closed = false, captureStopped = false, flushing = false, raf, context, processor, speech, speaking = false, speechVoiced = false, last = performance.now();
    const controller = watch({ meter: node, fake: false, pushToTalk: opts.pushToTalk === true,
      stopCapture() {
        if (captureStopped) return; captureStopped = true; cancelAnimationFrame(raf); processor?.disconnect();
        stream.getTracks().forEach(t => t.stop()); context?.close().catch(() => {}); node.remove();
      },
      async flush() {
        if (closed || flushing) return; flushing = true;
        stream.getTracks().forEach(t => t.stop());
        await Promise.all([...recorders].map(r => new Promise(resolve => { const previous = r.onstop; r.onstop = () => { previous?.(); resolve(); }; if (r.state !== 'inactive') r.stop(); else resolve(); })));
        controller.close();
      }, close() {
      if (closed) return; closed = true; controller.stopCapture();
      for (const r of recorders) if (r.state !== 'inactive') r.stop(); recorders.clear();
      live.delete(controller); opts.onClose?.();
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
      controller.fallback = () => { if (!streaming || closed) return; streaming = false; if (captureStopped) return; if (opts.onChunk) record(opts.onChunk, true); if (opts.onSpeechEnd && !opts.onRecordedPCM && !speech) startSpeech(); };
      if (!streaming && opts.onChunk) record(opts.onChunk, true);
      function wholeCapture() {
        let resolve; const finished = new Promise(r => { resolve = r; });
        const whole = record(blob => resolve(blob));
        controller.finish = async () => { if (closed) return null; controller.stopCapture(); if (whole.state !== 'inactive') whole.stop(); const blob = await finished; controller.close(); return blob; };
        const close = controller.close;
        controller.close = () => { resolve(null); close(); };
      }
      if (opts.capture && !opts.onRecordedPCM) wholeCapture();
      // Keep the current turn's standalone audio until streaming succeeds or fallback takes over.
      function startSpeech() {
        speechVoiced = speaking;
        speech = record(blob => { speech = null; if (!streaming && speechVoiced) opts.onSpeechEnd?.(blob); else if (streaming && !closed && !captureStopped) startSpeech(); });
      }
      if (streaming && opts.onSpeechEnd && !opts.onRecordedPCM) startSpeech();
      const originalStart = opts.onSpeechStart;
      const detect = detector({ ...opts, onSpeechStart: () => { speaking = true; if (!speech && opts.onSpeechEnd && !opts.onRecordedPCM) startSpeech(); speechVoiced = true; originalStart?.(); } }, () => { speaking = false; if (streaming || opts.onRecordedPCM) opts.onSpeechEnd?.(null); if (speech?.state === 'recording') speech.stop(); });
      context = new AudioContext({ sampleRate: pcmRate(opts) }); const source = context.createMediaStreamSource(stream), analyser = context.createAnalyser();
      if (opts.onPCM) {
        processor = context.createScriptProcessor(2048, 1, 1); const silent = context.createGain(); silent.gain.value = 0;
        source.connect(processor); processor.connect(silent); silent.connect(context.destination);
        processor.onaudioprocess = e => {
          if ((!streaming && !opts.onRecordedPCM) || closed || captureStopped) return; const samples = e.inputBuffer.getChannelData(0), bytes = new Uint8Array(samples.length * 2), view = new DataView(bytes.buffer);
          for (let i = 0; i < samples.length; i++) view.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
          opts.onRecordedPCM?.(bytes); if (streaming) opts.onPCM(bytes);
        };
      }
      analyser.fftSize = 512; source.connect(analyser); const values = new Float32Array(analyser.fftSize);
      const tick = () => {
        if (closed || captureStopped) return;
        analyser.getFloatTimeDomainData(values); const rms = Math.sqrt(values.reduce((sum, x) => sum + x * x, 0) / values.length), now = performance.now();
        paint(node, Math.min(1, rms * 5), opts); detect(rms, Math.min(100, now - last)); last = now; raf = requestAnimationFrame(tick);
      };
      for (const track of stream.getTracks()) track.addEventListener('ended', () => { if (!captureStopped) controller.close(); }, { once: true });
      await context.resume(); tick(); return controller;
    } catch { controller.close(); throw Error('Audio recording is unavailable'); }
  }
  async function openMic(opts = {}) {
    const started = epoch, blurred = blurEpoch;
    if (opts.pushToTalk) pendingPush++;
    try {
      if (await testMode()) return fakeCapture(opts);
      if (document.hidden || started !== epoch || opts.pushToTalk && (blurred !== blurEpoch || document.hasFocus?.() === false)) throw Error('Stopped');
      // Call epochMedia.armMic() from the owner's click/shortcut first; main refuses all unarmed media requests.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      if (document.hidden || started !== epoch || opts.pushToTalk && blurred !== blurEpoch) { stream.getTracks().forEach(t => t.stop()); throw Error('Stopped'); }
      return await fromStream(stream, opts);
    } finally { if (opts.pushToTalk) pendingPush--; }
  }
  // Caller arms the mic from an explicit owner start before entering this helper.
  async function transcribingMic(opts = {}) {
    const media = window.epochMedia, began = epoch;
    let capture, id, rate, ended = '', closed = false, queued = 0, rt = false, work = Promise.resolve(), tail = [], tailStart = 0, tailEnd = 0;
    function trimTail(end) {
      if (!Number.isSafeInteger(end) || end % 2 || end <= tailStart || end > tailEnd) return;
      while (tail.length && tailStart + tail[0].byteLength <= end) tailStart += tail.shift().byteLength;
      if (tailStart < end) { tail[0] = tail[0].slice(end - tailStart); tailStart = end; }
    }
    function takeTail() {
      const parts = tail, size = tailEnd - tailStart; tail = []; tailStart = tailEnd;
      // A standalone WAV can start at the exact PCM commit boundary; WebM fragments cannot.
      if (!size || !parts.some(bytes => { const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); for (let i = 0; i < bytes.byteLength; i += 2) if (Math.abs(v.getInt16(i, true)) > 492) return true; return false; })) return null;
      const header = new ArrayBuffer(44), v = new DataView(header), str = (at, text) => { for (let i = 0; i < text.length; i++) v.setUint8(at + i, text.charCodeAt(i)); };
      str(0, 'RIFF'); v.setUint32(4, size + 36, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, size, true);
      return new Blob([header, ...parts], { type: 'audio/wav' });
    }
    const off = media.onSTT(p => {
      if (closed || p.id !== id) return;
      if (p.ended) { ended = p.message || 'Stopped'; opts.onStatus?.(ended); close(); capture?.close(); return; }
      if (p.fallback) { rt = false; capture?.fallback(); opts.onStatus?.(p.message); return; }
      if (p.done) trimTail(p.audioEndBytes);
      opts.onTranscript?.(p);
    });
    const closeSession = () => { if (closed) return; closed = true; tail = []; off(); if (id) media.sttStop(id).catch(() => {}); };
    try {
      const r = await media.sttStart({ confirmationToken: opts.confirmationToken });
      if (began !== epoch || document.hidden && !await testMode()) { if (r.ok) media.sttStop(r.id); closeSession(); throw Error('Stopped'); }
      if (!r.ok && ['cap','aborted'].includes(r.error)) { closeSession(); throw Object.assign(Error(), { voiceMessage: r.message }); }
      rt = r.ok; id = r.id; rate = pcmRate(r);
      const armed = await media.armMic(opts.confirmationToken); if (!armed.ok || began !== epoch) { closeSession(); throw Object.assign(Error(), { voiceMessage: ended || armed.message || 'Stopped' }); }
      if (!rt) opts.onStatus?.('Realtime unavailable · using chunked transcription');
      const keepPCM = rt && !!opts.onSpeechEnd;
      capture = await openMic({ ...opts, sampleRate: rate,
        ...(keepPCM ? { onRecordedPCM: bytes => { tail.push(bytes); tailEnd += bytes.byteLength; if (tailEnd - tailStart > 25 * 1024 * 1024) capture?.close(); } } : {}),
        ...(rt ? { onPCM: audio => {
          if (closed || !rt) return;
          if (++queued > 16) { capture?.close(); return; }
          work = work.then(() => closed || !rt ? null : media.sttAudio({ id, audio })).then(r => { if (r && !r.ok && !closed && rt) capture?.close(); }).catch(() => capture?.close()).finally(() => queued--);
        } } : {}),
        onSpeechEnd: blob => {
          if (rt) { work = work.then(() => closed || !rt ? null : media.sttCommit(id)).catch(() => capture?.close()); opts.onRealtimeSpeechEnd?.(); }
          else if (!keepPCM || !opts.pushToTalk) { const audio = keepPCM ? takeTail() : blob; if (audio) opts.onSpeechEnd?.(audio); else opts.onRealtimeSpeechEnd?.(); }
        },
        onClose: () => { closeSession(); opts.onClose?.(); }
      });
      if (ended || began !== epoch) { capture.close(); throw Object.assign(Error(), { voiceMessage: ended || 'Stopped' }); }
      if (!rt) capture.fallback?.();
      const closeCapture = capture.close;
      capture.close = () => { closeSession(); closeCapture(); };
      if (keepPCM) capture.finish = async () => { capture.stopCapture(); const blob = takeTail(); capture.close(); return blob; };
      capture.streaming = () => rt;
      capture.commit = () => { if (rt) work = work.then(() => closed || !rt ? null : media.sttCommit(id)).catch(() => capture?.close()); };
      capture.finishTranscription = async () => {
        capture.stopCapture();
        await work;
        if (closed || !rt) return { ok: false, message: 'Transcription stopped · try again' };
        return media.sttCommit(id, true);
      };
      return capture;
    } catch (e) { closeSession(); if (began === epoch) media.stop?.().catch(() => {}); throw e; }
  }
  function play(arrayBuffer, { onEnd, speed = 1 } = {}) {
    let stopped = false, paused = false, audio, url, resolve;
    const finished = new Promise(r => { resolve = r; });
    const player = { finished, setSpeed(value) {
      if (!Number.isFinite(value) || value < .75 || value > 2) return;
      speed = value; if (audio) audio.playbackRate = value;
    }, pause() { paused = true; audio?.pause(); }, resume() { paused = false; if (audio && !stopped) audio.play().catch(() => player.stop()); }, stop() {
      if (stopped) return; stopped = true; audio?.pause(); if (audio) audio.src = ''; if (url) URL.revokeObjectURL(url); players.delete(player); resolve(); onEnd?.();
    } };
    players.add(player);
    (async () => {
      try {
        if (await testMode() || stopped) { player.stop(); return; }
        if (!(arrayBuffer instanceof ArrayBuffer || arrayBuffer instanceof Uint8Array) || arrayBuffer.byteLength > 25 * 1024 * 1024) { player.stop(); return; }
        url = URL.createObjectURL(new Blob([arrayBuffer], { type: 'audio/wav' })); audio = new Audio(url); player.setSpeed(speed);
        audio.onended = audio.onerror = () => player.stop(); if (!paused) await audio.play();
      } catch { player.stop(); }
    })();
    return player;
  }
  function close(keepPlayback = false) { epoch++; if (!(keepPlayback === true && window.epochRead)) window.epochMedia?.stop?.().catch(() => {}); for (const c of [...live]) c.close(); if (!(keepPlayback === true && window.epochRead)) for (const p of [...players]) p.stop(); }
  document.addEventListener('visibilitychange', () => { if (document.hidden && !window.EpochVoiceHost?.isRealtime?.()) close(true); });
  window.addEventListener('pagehide', close); window.addEventListener('beforeunload', close);
  window.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  window.addEventListener('blur', () => {
    blurEpoch++; const talk = [...live].filter(c => c.pushToTalk);
    if (talk.length || pendingPush) window.epochMedia?.stop?.().catch(() => {});
    for (const c of talk) c.close();
  });
  window.EpochAudio = { transcribingMic, openMic, fromStream, play, close, fake(samples = []) { fakeMode = true; fakeSamples = Array.isArray(samples) ? samples : []; return window.EpochAudio; } };
})();
