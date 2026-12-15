// Runs only in Epoch's dedicated isolated world. There is no main-world bridge or page IPC.
'use strict';
function tabAudioPage(op, arg = {}) {
  const key = '__epochTabAudio';
  if (op === 'fallback') { globalThis[key]?.fallback(); return true; }
  if (op === 'stop') { globalThis[key]?.close(); delete globalThis[key]; return true; }
  if (op === 'finish') return globalThis[key]?.finish() || [];
  if (op === 'poll') return globalThis[key]?.poll() ?? null;
  if (op !== 'start' || globalThis[key]) return false;
  const context = new AudioContext({ sampleRate: arg.sampleRate }), destination = context.createMediaStreamDestination(), analyser = context.createAnalyser();
  destination.channelCount = 1; destination.channelCountMode = 'explicit'; analyser.fftSize = 512;
  const s = globalThis[key] = { chunks: [], pcm: [], level: 0, reason: 'No playing media elements were found', error: '', closed: false };
  s.poll = () => ({ chunks:s.chunks.splice(0), pcm:s.pcm.splice(0), level:s.level, reason:s.reason, error:s.error });
  let processor, silent;
  const pending = new Set();
  const sources = new Map(), tracks = new Set(), observers = new Map(), recorders = new Set(), timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };
  s.close = () => { if (s.closed) return; s.closed = true; clearInterval(scanTimer); clearInterval(levelTimer); for (const t of timers) clearTimeout(t);
    for (const o of observers.values()) o.disconnect(); for (const r of recorders) if (r.state !== 'inactive') r.stop();
    for (const source of sources.values()) source.node.disconnect(); for (const t of tracks) t.stop(); destination.stream.getTracks().forEach(t => t.stop());
    processor?.disconnect(); silent?.disconnect(); s.chunks = []; s.pcm = []; context.close().catch(() => {}); };
  s.finish = async () => {
    if (s.closed) return []; if (arg.streaming) { const pcm = s.pcm.splice(0); s.close(); return { chunks: [], pcm }; } s.finishing = true; for (const t of timers) clearTimeout(t); timers.clear();
    const finishing = [...recorders].map(r => r.finished);
    for (const r of recorders) if (r.state !== 'inactive') r.stop();
    await Promise.all(finishing); await Promise.all([...pending]); const chunks = s.chunks.splice(0); s.close(); return chunks;
  };
  function scan(doc = document) {
    if (s.closed) return;
    if (!observers.has(doc)) { const observer = new MutationObserver(() => scan(doc)); observer.observe(doc, { childList: true, subtree: true }); observers.set(doc, observer); }
    for (const el of doc.querySelectorAll('video,audio')) {
      if (el.paused || el.ended) { if (sources.has(el)) { const old = sources.get(el); old.node.disconnect(); old.owned.forEach(t => { t.stop(); tracks.delete(t); }); sources.delete(el); } continue; }
      if (sources.has(el) && sources.get(el).src === (el.srcObject || el.currentSrc)) continue;
      try {
        const old = sources.get(el); if (old) { old.node.disconnect(); old.owned.forEach(t => { t.stop(); tracks.delete(t); }); sources.delete(el); }
        // Clone WebRTC tracks: stopping Epoch must never stop the call's own tracks.
        const stream = el.srcObject instanceof MediaStream ? new MediaStream(el.srcObject.getAudioTracks().map(t => t.clone())) : (el.captureStream || el.mozCaptureStream)?.call(el);
        if (!stream) { s.reason = 'This player does not support media capture'; continue; }
        stream.getVideoTracks().forEach(t => t.stop()); const owned = stream.getAudioTracks();
        if (!owned.length) { s.reason = 'The player has no capturable audio · cross-origin media may require CORS'; continue; }
        owned.forEach(t => tracks.add(t)); const node = context.createMediaStreamSource(new MediaStream(owned)); node.connect(destination); node.connect(analyser);
        sources.set(el, { node, owned, src: el.srcObject || el.currentSrc }); s.reason = 'Cross-origin media without CORS or protected media can capture silence';
      } catch { s.reason = 'Cross-origin media without CORS or protected media can capture silence'; }
    }
    for (const el of doc.querySelectorAll('iframe,frame')) { try { const child = el.contentWindow?.document; if (child) scan(child); } catch { s.reason = 'A player is in a cross-origin frame that cannot be captured'; } }
    for (const [doc, observer] of observers) if (doc !== document && !doc.defaultView?.frameElement?.isConnected) { observer.disconnect(); observers.delete(doc); }
    for (const [el, old] of sources) if (!el.isConnected) { old.node.disconnect(); old.owned.forEach(t => { t.stop(); tracks.delete(t); }); sources.delete(el); }
  }
  function record() {
    if (s.closed || s.finishing) return;
    const r = new MediaRecorder(destination.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32000 }); recorders.add(r); r.finished = new Promise(resolve => { r.finish = resolve; });
    let blobs = [], bytes = 0;
    r.ondataavailable = e => { if (!s.closed && e.data.size) { bytes += e.data.size; if (bytes > 25 * 1024 * 1024) { s.error = 'Audio chunk is too large'; s.close(); return; } blobs.push(e.data); } };
    r.onerror = () => { s.error = 'This player cannot be captured'; s.close(); };
    r.onstop = () => { const job = (async () => { recorders.delete(r); if (s.closed || !blobs.length) return;
      const blob = new Blob(blobs, { type: 'audio/webm;codecs=opus' }); blobs = [];
      const data = new Uint8Array(await blob.arrayBuffer()); if (s.closed) return;
      if (s.chunks.length >= 3) { s.error = 'Audio processing fell behind'; s.close(); return; }
      let binary = ''; for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192));
      s.chunks.push({ data: btoa(binary), mime: blob.type, ms: arg.chunkMs });
    })(); pending.add(job); job.then(() => { pending.delete(job); r.finish(); }, () => { pending.delete(job); s.error = 'Audio capture stopped'; r.finish(); }); };
    r.start(); later(() => { if (r.state !== 'inactive') r.stop(); }, arg.chunkMs);
    later(record, arg.chunkMs - arg.overlapMs);
  }
  const samples = new Float32Array(analyser.fftSize);
  const levelTimer = setInterval(() => { analyser.getFloatTimeDomainData(samples); s.level = Math.sqrt(samples.reduce((n, v) => n + v * v, 0) / samples.length); }, 200);
  const scanTimer = setInterval(() => scan(), 1000);
  addEventListener('pagehide', s.close, { once: true }); addEventListener('beforeunload', s.close, { once: true });
  s.fallback = () => { if (!arg.streaming || s.closed) return; arg.streaming = false; s.pcm = []; processor?.disconnect(); silent?.disconnect(); record(); };
  if (arg.streaming) {
    // The effects tap is a silent analyser. Keep the two newest 64 ms packets.
    // Speech needs contiguous samples. Its bounded queue holds 6.144 s at 16 kHz.
    const analysis = arg.analysis === true;
    processor = context.createScriptProcessor(analysis ? 1024 : 2048, 1, 1); silent = context.createGain(); silent.gain.value = 0;
    const mixed = context.createMediaStreamSource(destination.stream); mixed.connect(processor); processor.connect(silent); silent.connect(context.destination);
    processor.onaudioprocess = e => {
      if (s.closed || !arg.streaming) return;
      if (analysis && s.pcm.length >= 2) s.pcm.shift();
      if (s.pcm.length >= 48) { s.error = 'Audio processing fell behind'; s.close(); return; }
      const samples = e.inputBuffer.getChannelData(0), bytes = new Uint8Array(samples.length * 2), view = new DataView(bytes.buffer);
      for (let i = 0; i < samples.length; i++) view.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
      let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte); s.pcm.push(btoa(binary));
    };
  }
  scan(); context.resume().then(() => { if (!arg.streaming) record(); }).catch(() => { s.error = 'Audio capture is unavailable'; s.close(); }); return true;
}
// Poll without sending the entire recorder source through the debugger on every read.
module.exports = { PCM_RATE: 16000, tabAudioPage, POLL: 'globalThis.__epochTabAudio?.poll() ?? null' };
