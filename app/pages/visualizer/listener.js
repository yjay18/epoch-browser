// Analyse on the silent sink. Only captured tab audio gets a playback element.
'use strict';
dotViz.onConfig(async ({ mic, muted, fixture, fallback, full = true }) => {
  const context = new AudioContext({ sinkId: { type: 'none' } });
  let stream, playback, timer, active, lastClip = 0, disposed = false;
  let policy = { enabled: false };
  const started = performance.now();
  const attempts = [];
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  const mime = typeof MediaRecorder !== 'undefined' && types.find(type => MediaRecorder.isTypeSupported(type));
  function cancelClip() {
    const clip = active;
    active = null;
    if (!clip) return;
    clearTimeout(clip.timer);
    if (clip.rec.state !== 'inactive') clip.rec.stop();
  }
  dotViz.onLyricsPolicy(value => {
    cancelClip();
    policy = value;
    lastClip = 0;
  });
  function record(audio, input) {
    if (!policy.enabled || !input || !mime) return;
    if (mic && !audio.playing) return cancelClip();
    if (active) {
      active.drop ||= audio.section === 'drop';
      return;
    }
    if (!audio.playing) return;
    const now = performance.now();
    while (attempts.length && now - attempts[0] >= 60000) attempts.shift();
    if (attempts.length >= 2 || (!audio.drop && (lastClip ? now - lastClip < 30000 : now - started < 1500))) return;
    try {
      const rec = new MediaRecorder(input, { mimeType: mime, audioBitsPerSecond: 48000 });
      const clip = { rec, drop: audio.drop || audio.section === 'drop', generation: policy.generation };
      const chunks = [];
      rec.ondataavailable = event => { if (active === clip && event.data.size) chunks.push(event.data); };
      rec.onerror = cancelClip;
      rec.onstop = async () => {
        if (active !== clip) return;
        active = null;
        clearTimeout(clip.timer);
        const seconds = Math.min(12, (performance.now() - now) / 1000);
        const blob = new Blob(chunks);
        if (!blob.size || blob.size > 1024 * 1024) return;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (policy.enabled && clip.generation === policy.generation) {
          dotViz.clip({ bytes, mime, generation: clip.generation, drop: clip.drop, seconds });
        }
      };
      rec.start();
      active = clip;
      attempts.push(now);
      lastClip = now;
      clip.timer = setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, 10000);
    } catch {}
  }
  let resetRate;
  dotViz.onAnalysis(value => { full = value; resetRate?.(); });
  dotViz.onMute(value => { muted = value; if (playback) playback.muted = value; });
  function dispose() {
    disposed = true;
    clearTimeout(timer);
    policy = { enabled: false };
    cancelClip();
    if (playback) { playback.pause(); playback.srcObject = null; }
    stream?.getTracks().forEach(track => track.stop());
    context.close().catch(() => {});
  }
  window.addEventListener('pagehide', dispose, { once: true });
  try {
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    analyser.connect(context.destination);
    if (fixture) {
      const tone = context.createOscillator();
      const output = context.createMediaStreamDestination();
      tone.frequency.value = 440;
      tone.connect(output);
      tone.start();
      stream = output.stream;
    } else if (!fallback) {
      const id = mic ? null : await dotViz.captureId();
      if (!mic && !id) throw Error('Tab capture unavailable');
      stream = await navigator.mediaDevices.getUserMedia(mic ? { audio: true } : {
        audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: id } },
        video: false
      });
    }
    if (stream) {
      context.createMediaStreamSource(stream).connect(analyser);
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        dispose();
        dotViz.status('failed');
      }, { once: true });
    }
    if (stream && !mic && !fixture) {
      playback = new Audio();
      document.body.append(playback);
      playback.muted = muted;
      playback.srcObject = stream;
      await playback.play();
    }
    const output = fallback ? context.createMediaStreamDestination() : null;
    if (fallback) {
      let next = 0;
      dotViz.onPCM(({ bytes, rate }) => {
        const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
        const buffer = context.createBuffer(1, pcm.length, rate);
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768;
        const input = context.createBufferSource();
        input.buffer = buffer;
        input.connect(analyser);
        input.connect(output);
        next = Math.max(context.currentTime, next);
        input.start(next);
        next += buffer.duration;
      });
    }
    await context.resume();
    DotVizAudio.attach(context, analyser);
    dotViz.status('live');
    const events = { beat: 0, drop: 0, kick: 0, snare: 0, hat: 0 };
    let last = performance.now() / 1000;
    const wave = new Float32Array(analyser.fftSize);
    let average = 0, lastBeat = -1;
    const tick = () => {
      if (!full) {
        analyser.getFloatTimeDomainData(wave);
        let sum = 0;
        const start = Math.max(0, wave.length - 512);
        for (let i = start; i < wave.length; i += 2) sum += wave[i] ** 2;
        const level = Math.min(1, Math.sqrt(sum / ((wave.length - start) / 2)) * 3.2);
        const now = performance.now();
        const beat = now - lastBeat > 220 && level > average * 1.42 + 0.03;
        if (beat) lastBeat = now;
        average += (level - average) * 0.14;
        dotViz.frame({ level, beat });
        return;
      }
      const now = performance.now() / 1000;
      const audio = DotVizAudio.update(now, Math.min(0.1, now - last));
      last = now;
      for (const key of Object.keys(events)) {
        if (audio[key]?.hit || audio[key] === true) events[key]++;
      }
      record(audio, stream || output?.stream);
      dotViz.frame({ ...audio, events });
    };
    let nextTick = 0;
    const schedule = () => {
      if (disposed) return;
      const step = 1000 / (full ? 60 : 20);
      const now = performance.now();
      nextTick = nextTick ? Math.max(now, nextTick + step) : now + step;
      timer = setTimeout(() => {
        if (disposed) return;
        tick();
        schedule();
      }, Math.max(1, nextTick - now));
    };
    resetRate = () => {
      clearTimeout(timer);
      nextTick = 0;
      schedule();
    };
    resetRate();
  } catch {
    dispose();
    dotViz.status('failed');
  }
});
