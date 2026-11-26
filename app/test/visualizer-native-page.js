let fixture, stream, context, analyser, playback;
async function play() { fixture = new Audio('/tone?hz=1500'); fixture.loop = true; await fixture.play(); }
async function capture(id) {
  stream = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: id } }, video: false });
  context = new AudioContext({ sampleRate: 48000, sinkId: { type: 'none' } }); // never opens the speaker
  analyser = context.createAnalyser(); analyser.fftSize = 4096;
  context.createMediaStreamSource(stream).connect(analyser);
  await context.resume();
  return { sink: typeof context.sinkId === 'object' ? context.sinkId.type : context.sinkId, state: context.state };
}
function rmsDb() { const w = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(w); return 20 * Math.log10(Math.sqrt(w.reduce((s, v) => s + v * v, 0) / w.length)); }
function restore() { playback = new Audio(); playback.srcObject = stream; return playback.play(); }
async function stop() { if (playback) { playback.pause(); playback.srcObject = null; playback = null; } stream.getTracks().forEach(t => t.stop()); await context.close(); }
