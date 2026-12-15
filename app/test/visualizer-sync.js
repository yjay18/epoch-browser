// Exercise the live analyser contract with synthetic drum spectra and PCM.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const window = { EpochViz: { util: {
  clamp: (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x)),
  fract: x => x - Math.floor(x)
} } };
vm.runInNewContext(fs.readFileSync(require.resolve('../pages/visualizer/audio.js'), 'utf8'), { window });
const audio = window.EpochVizAudio;
const sampleRate = 48000;

// The chorus used to stretch as the viewport widened. On an ultrawide
// display a two-line verse could touch both the hook and the bottom edge.
{
  const { fitText } = require('../pages/visualizer/ink');
  const line = new Float32Array(4), hook = new Float32Array(4);
  for (const aspect of [9 / 16, 1, 4 / 3, 16 / 9, 2, 21 / 9, 32 / 9, 4]) {
    for (const word of [.62, 1.7, 3.5, 6, 12]) {
      fitText(line, aspect, 4, false, true);
      const centre = fitText(hook, aspect, word, true);
      assert.ok(line[1] >= .06 && hook[1] + hook[3] < .93);
      assert.ok(line[1] + line[3] + .019 < hook[1], 'ink overlap at ' + aspect);
      assert.ok(Math.abs(centre - hook[1] - hook[3] / 2) < 1e-6);
      for (const [box, ratio] of [[line, 4], [hook, word]]) {
        assert.ok(box[0] >= .08 && box[0] + box[2] < .92);
        assert.ok(Math.abs(box[2] * aspect / box[3] - ratio) < 1e-5, 'stretched word');
      }
    }
  }
}

// Deliver a burst of fallback packets to a stalled listener. Only two
// unstarted buffers may survive, and already-playing audio stays intact.
{
  const sandbox = {epochViz:{ onConfig() {} }};
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/visualizer/listener.js'),'utf8'),sandbox);
  const live = new Set(), context = {
    currentTime:0,
    createBuffer(channels, n, rate) {
      const data = new Float32Array(n);
      return {duration:n/rate, getChannelData:()=>data};
    },
    createBufferSource() {
      return { connect() {}, disconnect() {}, stop() { live.delete(this); },
        start(at) { this.at=at; live.add(this); } };
    }
  };
  const feed = sandbox.analysisInput(context, {}, {});
  const push = sample => feed({bytes:new Int16Array(1024).fill(sample),rate:16000});
  const retained = () => [...live].map(item=>item.buffer.getChannelData(0)[0]*32768);
  for (let i=1;i<=16;i++) push(i);
  assert.deepEqual(retained(),[15,16]);
  context.currentTime=.018;
  for (let i=17;i<=48;i++) push(i);
  assert.deepEqual(retained(),[15,47,48]);
  assert.deepEqual([...live].map(s=>s.at),[0,.064,.128]);
  live.clear();
  context.currentTime=2;
  push(50);
  assert.deepEqual(retained(),[50]);
  assert.equal([...live][0].at,2,'a fresh packet has no leftover wait');
  context.state='closed';
  push(51);
  assert.deepEqual(retained(),[50]);
}

// Change devices in the middle of a line, and advance a stalled renderer
// without relying on real wall-clock scheduling.
{
  let now = 0, index = 0;
  const pending = new Map(), shown = [];
  const queue = audio.createFrameQueue(value => shown.push(value?.audio?.id ?? value), {
    performance: { now: () => now },
    setTimeout(fn, ms) { pending.set(index, { fn, at: now + ms }); return index++; },
    clearTimeout(id) { pending.delete(id); }
  });
  function advance(ms) {
    now += ms;
    for (const [id, timer] of pending) {
      if (timer.at > now) continue;
      pending.delete(id);
      timer.fn();
    }
    assert.ok(pending.size <= 1);
  }
  const frame = id => queue.push({ audio: { id } });
  queue.setDelay(0.18);
  frame(1); advance(20); frame(2); advance(159);
  assert.deepEqual(shown, []);
  advance(1);
  assert.deepEqual(shown, [1]);
  // The pending second frame becomes due when switching to speakers. It
  // cannot arrive after a newer frame or bring a dismissed line back.
  queue.setDelay(0.002); frame(3); advance(300);
  assert.deepEqual(shown, [1, 2, 3]);
  queue.setDelay(0.1); frame(4); advance(50);
  queue.setDelay(0.3); advance(200);
  assert.equal(shown.at(-1), 3);
  advance(50);
  assert.equal(shown.at(-1), 4);
  frame(5); advance(10); frame(6); queue.push(null); advance(600);
  assert.deepEqual(shown, [1, 2, 3, 4, null]);
  frame(7); queue.clear(); advance(500);
  assert.equal(shown.at(-1), null);
  queue.setDelay(5);
  frame(8); advance(399); advance(1);
  assert.equal(shown.at(-1), 8);
  for (let id = 9; id < 75; id++) frame(id);
  assert.equal(pending.size, 1);
  advance(1500);
  assert.deepEqual(shown.slice(-2), [8, 74]);
  assert.equal(pending.size, 0);
}

for (const bpm of [95, 120, 126, 132]) {
  for (const gain of [0.1, 0.2, 0.5, 1]) {
    const beat = 60 / bpm;
    let t = 0, muted = false, random = 91;
    const tones = [[3, 0.44, 28, 0, 1], [4, 0.19, 40, 0, 1],
      [12, 0.11, 58, 1, 2], [165, 0.12, 85, 1, 2], [420, 0.07, 120, 0.5, 1]];
    const amplitude = (time, peak, decay, offset, period) => {
      const position = time / beat - offset;
      return muted || position < 0 ? 0 : gain * peak * Math.exp(-(position % period) * beat * decay);
    };
    audio.attach({ sampleRate }, {
      getFloatFrequencyData(out) {
        out.fill(-Infinity);
        for (const [bin, ...shape] of tones) {
          out[bin] = 20 * Math.log10(amplitude(t - 0.008, ...shape) / 2);
        }
      },
      getFloatTimeDomainData(out) {
        out.fill(0);
        if (muted) return;
        for (const [bin, ...shape] of tones) {
          for (let i = 1408; i < out.length; i++) {
            const time = t + (i - out.length + 1) / sampleRate;
            out[i] += amplitude(time, ...shape) * Math.sin(2 * Math.PI * bin * sampleRate / 2048 * time);
          }
        }
      }
    });

    const kicks = new Set();
    const wraps = [];
    let previous = 0, maxError = 0;
    const start = 16, end = 48;
    while (t < (end - 0.1) * beat) {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      const dt = (1 + 0.26 * (random / 2 ** 32 - 0.5)) / 60;
      t += dt;
      const frame = audio.update(t, dt);
      const index = Math.floor(t / beat);
      if (index >= start && frame.kick.hit && t - index * beat < 0.08) kicks.add(index);
      if (index >= start) {
        maxError = Math.max(maxError, Math.abs(frame.bpm - bpm));
        if (frame.barPhase < previous - 0.5) wraps.push(t);
      }
      previous = frame.barPhase;
    }

    const label = `${bpm} BPM at gain ${gain}`;
    console.log(`${label} | max BPM error ${maxError.toFixed(2)} | kicks ${kicks.size}/32 | bar wraps ${wraps.length}`);
    assert.ok(maxError <= 2, label);
    assert.ok(kicks.size >= 29, label);
    assert.equal(wraps.length, 8, label);
    for (let i = 1; i < wraps.length; i++) {
      assert.ok(Math.abs((wraps[i] - wraps[i - 1]) / beat - 4) < 0.25, label);
    }
    muted = true;
    for (let i = 0; i < 180; i++) {
      t += 1 / 60;
      const frame = audio.update(t, 1 / 60);
      assert.ok(!frame.beat && !frame.drop && !frame.kick.hit && !frame.snare.hit && !frame.hat.hit, label);
    }
  }
}
console.log('Silence produced zero onsets at every tempo and gain.');

// A kick can arrive either under a fading vowel or together with a new one.
// Its broadband tail should not give the fading vowel a second onset.
for (const rate of [44100, 48000]) for (const kick of [0.005, 0.05, 0.15]) for (const fresh of [false, true]) {
  let beat = false;
  audio.attach({ sampleRate: rate }, {
    getFloatFrequencyData(out) {
      out.fill(-Infinity);
      const bin = (i, amplitude) => { out[i] = 20 * Math.log10(amplitude); };
      if (beat) {
        bin(3, kick); bin(4, kick * 0.8); bin(5, kick * 0.5);
        for (let i = 8; i < 100; i++) bin(i, 0.001 * Math.exp(-(i - 8) / 20));
      }
      if (!fresh || beat) {
        const vowel = !fresh && beat ? 0.021 : 0.022;
        for (let h = 1; h <= 4; h++) bin(h * 15, vowel / h);
      }
    },
    getFloatTimeDomainData(out) {
      for (let i = 0; i < out.length; i++) {
        const t = 2 * Math.PI * i / 2048;
        out[i] = (!fresh || beat ? 0.05 * Math.sin(15 * t) : 0) + (beat ? kick * Math.sin(4 * t) : 0);
      }
    }
  });
  for (let i = 0; i < 20; i++) audio.update(i / 60, 1 / 60);
  beat = true;
  const frame = audio.update(20 / 60, 1 / 60);
  assert.equal(frame.vocal.hit, fresh, 'vocal, Hz ' + rate + ', kick ' + kick + ', new vowel ' + fresh);
  if (kick >= 0.05) assert.equal(frame.kick.hit, true, 'kick, Hz ' + rate + ', kick ' + kick);
}

// With the same high, broadband snare, only a new pair of low harmonics
// should drive a vocal accent. A single prominent drum resonance is not a pair.
for (const rate of [44100, 48000]) for (const peaks of [0, 1, 2, 3]) {
  let beat = false;
  audio.attach({ sampleRate: rate }, {
    getFloatFrequencyData(out) {
      out.fill(-Infinity);
      const put = (i, x) => { out[i] = 20 * Math.log10(x); };
      put(3, 0.012);
      if (!beat) return;
      for (let i = 9; i < 450; i++) put(i, 0.001);
      put(3, 0.043); put(4, 0.03); put(5, 0.016);
      if (peaks) put(15, 0.012);
      if (peaks >= 2) put(peaks === 2 ? 20 : 80, 0.009);
    },
    getFloatTimeDomainData(out) {
      for (let i = 0; i < out.length; i++) {
        const t = 2 * Math.PI * i / 2048;
        out[i] = 0.025 * Math.sin(3 * t) + (beat ? 0.12 * Math.sin(4 * t) + 0.02 * Math.sin(315 * t) : 0);
      }
    }
  });
  for (let i = 0; i < 24; i++) audio.update(i / 60, 1 / 60);
  beat = true;
  const frame = audio.update(24 / 60, 1 / 60);
  assert(frame.kick.hit && frame.snare.hit);
  assert.equal(frame.vocal.hit, peaks === 2, 'new harmonics over snare, Hz ' + rate + ', case ' + peaks);
}

audio.attach({ sampleRate }, {
  getFloatFrequencyData(out) {
    out.fill(-Infinity);
    out[3] = -20; // 70 Hz, inside Vinyl's low grooves
    out[32] = -20; // 750 Hz
  },
  getFloatTimeDomainData(out) {
    for (let i = 0; i < out.length; i++) {
      out[i] = 0.2 * (Math.sin(2 * Math.PI * 3 * i / 2048) + Math.sin(2 * Math.PI * 32 * i / 2048));
    }
  }
});
const { spectrum } = audio.update(1, 1 / 60);
assert.ok(spectrum[17] > 0.1 && spectrum[66] > 0.1);
assert.equal(spectrum[35], 0);
// Compare the same audio over exactly a second on Home and the full view.
const host = {};
vm.runInNewContext(fs.readFileSync(require.resolve('../pages/visualizer/host.js'), 'utf8'),
  { window: host, ResizeObserver: class {} });
const response = host.EpochViz.util.createResponse;
const fixture = { spectrum: new Float32Array(128), sub: 0.9, bass: 0.5, high: 0.35,
  mid: 0.5, vocal: { strength: 0.6 }, snare: { strength: 0.8 } };
fixture.spectrum.fill(0.6, 43, 53);
for (const gain of [0.3, 1, 1.7]) {
  const views = [30, 60, 120].map(hz => {
    const r = response();
    for (let i = 0; i < hz / 2; i++) r.update(fixture, 1 / hz, gain);
    assert.ok(r.bands[4] > 0.22 && r.bands.filter(x => x > 0).length === 1);
    assert.ok(r.bass > r.treble && r.voice > r.treble && r.hit > 0);
    for (let i = 0; i < hz / 2; i++) r.update({}, 1 / hz, gain);
    return [r.bass, r.treble, r.voice, r.hit, ...r.bands];
  });
  views.forEach(values => values.forEach((v, i) => {
    assert.ok(Number.isFinite(v) && v >= 0 && v < .16);
    assert.ok(Math.abs(v - views[0][i]) < 0.0001);
  }));
}
assert.equal(response().bands[4], 0);
// Follow a whole 16-word line through the shared drawing paths. Capture actual uniforms,
// including the first frame after a seek, without needing a GPU or a playing tab.
{
  const rig = {};
  for (const part of ['timer', 'a', 'b', 'c']) {
    vm.runInNewContext(fs.readFileSync(require.resolve('../pages/visualizer/lyric-' + part + '.js'), 'utf8'), rig);
  }
  const stub = methods => new Proxy(methods, { get: (o, k) => o[k] ?? (() => {}) });
  const uniforms = {}, lines = [];
  const gl = stub({
    getUniformLocation: (_, key) => key,
    uniform1f: (key, value) => { uniforms[key] = value; },
    uniform1fv: (key, values) => { uniforms[key] = Array.from(values); },
    uniform4f: (key, ...values) => { uniforms[key] = values; }
  });
  const g = { fillRect() {}, fillText() {}, measureText: text => ({ width: text.length * 50 }) };
  const ctx = { mode: 'full', createCanvas: () => ({ getContext: () => g }), lyrics: { enabled: true, mode: 'synced', hook: [] } };
  const words = Array.from({ length: 16 }, (_, i) => ({ text: 'glow', at: i * .25, content: true }));
  const line = (id, at, n = 16) => { ctx.lyrics.line = { id, at, words: words.slice(0, n), wordSync: true }; };
  const opts = { x: 0, y: -.76, H: 720, W: 1280, rowPx: 66 };
  const a = rig.EpochVizLyricA.create(ctx, stub({ gl }), {});
  function draw(slot, t) {
    a.drawText(slot, t, opts);
    assert.ok(uniforms.u_show.every(x => x >= 0 && x <= 1));
    const [, y, , h] = uniforms.u_rect;
    if (Math.max(...uniforms.u_show) > .05) assert.ok(y - h >= -1);
    return uniforms.u_show;
  }
  line(1, -.35); a.frame(5, {});
  line(1, 0); a.frame(5.35, {});
  assert.equal(draw(a.cur, 5.35).filter(x => x >= .98).length, 16);
  line(2, -.35); a.frame(6, {});
  draw(a.prev, 6);
  for (let i = 0; i < 38; i++) draw(a.cur, 6 + i / 100);
  line(3, 2.4); a.frame(7, {});
  assert.equal(draw(a.cur, 7).filter(x => x >= .98).length, 16);
  assert.equal(Math.max(...draw(a.prev, 7)), 0);

  const b = rig.EpochVizLyricB.create(ctx, {});
  const c = rig.EpochVizLyricC.createTrack(ctx);
  function sung(t, at, expected, seeked) {
    line(5, at, 4);
    b.step({}, t);
    const st = c.step({}, t);
    assert.equal(b.seeked, seeked);
    assert.equal(st.seeked, seeked);
    assert.equal(b.lit.filter(x => x >= 0).length, expected);
    assert.equal(st.litAt.filter(Number.isFinite).length, expected);
    if (seeked) {
      assert.ok(!b.changed && !st.changed, 'keep the same line textures on a seek');
      for (const base of [0, .62]) {
        const light = new Array(4).fill(1), flare = new Array(4).fill(1);
        c.restoreWords(light, flare, base);
        assert.deepEqual(light, words.slice(0, 4).map((_, i) => i < expected ? 1 : base));
        assert.deepEqual(flare, [0, 0, 0, 0]);
      }
    }
  }
  sung(10, .98, 4, false);
  sung(11, .11, 1, true);
  sung(11.15, .265, 2, false);
  sung(12, .98, 4, true);
  assert.equal(b.fired.length, 0);

  // Exercise a full chorus through the real Paradox layout. The outer
  // letters on the dial have a larger radius than the centre of the text.
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/visualizer/paradox-lyrics.js'), 'utf8'), rig);
  line(6, .8);
  ctx.lyrics.line.chorus = true;
  ctx.gl = stub({ gl, drawFullscreen() { lines.push(uniforms.layoutData[2]); } });
  ctx.intensity = 1;
  for (const act of [2, 4, 5, 6, 7, 8]) {
    const render = rig.EpochVizParadoxLyrics.create(ctx, act);
    if (act === 6) render.camera = { lamp: [1, 2, 3], lens: 1 };
    for (const ratio of [9 / 16, .75, 1, 4 / 3, 16 / 9, 32 / 9]) {
      render.foil = ratio < 1 ? 1 : 0;
      render({}, 16 + ratio, 720 * ratio, 720);
      const [aspect, span] = uniforms.layoutData;
      assert.equal(aspect, ratio);
      assert.ok(span > 0 && span <= aspect * .93, 'cropped chorus in act ' + act);
      if (act === 4) {
        const outside = .34 + span / 8;
        const angle = Math.min(Math.PI / 2, (.5 * span + .012) / .34);
        assert.ok(outside * Math.sin(angle) < aspect / 2 && outside + .005 < .5);
      }
      if (act === 7) assert.equal(uniforms.foil, render.foil);
    }
    // Both lines use the same print area. Test the tightest two-line
    // change with the normal preview and on a seek into the next line.
    for (let frame = 0; frame <= 24; frame++) {
      line(7, frame / 60 - .35);
      lines.length = 0;
      render({}, 20 + frame / 60, 1280, 720);
      assert.ok(lines.filter(a => a > .001).length <= 1, 'overprinted lines in act ' + act);
      if (frame >= 21) assert.deepEqual(lines, [1]);
    }
    line(8, 1.4);
    lines.length = 0;
    render({}, 22, 1280, 720);
    assert.deepEqual(lines, [1], 'no entrance delay after a seek');
    line(6, .8);
    ctx.lyrics.line.chorus = true;
  }
}
// Drive the actual design without a surface. A downbeat can light the glass
// immediately. Rotation and a change of symmetry have their own time scales.
{
  let design;
  const EpochViz = { register: d => { design = d; }, util: { TAU: Math.PI * 2, clamp: window.EpochViz.util.clamp } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/visualizer/kaleidoscope.js'), 'utf8'), { EpochViz });
  const stub = methods => new Proxy(methods, { get: (o, k) => o[k] ?? (() => {}) });
  const traces = [30, 60, 120].map(fps => {
    const u = {};
    const gl = stub({
      getUniformLocation: (_, key) => key,
      uniform1f: (key, v) => { u[key] = v; },
      uniform2f: (key, x, y) => { u[key] = [x, y]; }
    });
    const gpu = stub({ gl, createPingPong: () => stub({ write: stub({}), read: {} }),
      createTarget: (width, height) => stub({ width, height }) });
    const ctx = { gl: gpu, mode:'full', quality:'full', intensity: 1, settings: {}, rand:() => .66,
      palette: { id:'epoch', rgb: Array(5).fill([220, 200, 40]), bgRgb: [9, 9, 10] },
      response: { bands: new Float32Array(12), voice: 0 } };
    const screen = design.create(ctx);
    screen.resize(1280, 720);
    const rest = { hit: false, strength: 0 }, pulse = { hit: true, strength: 1 };
    const input = { level: 0, bass: 0, mid: 0, air: 0, section:'calm', kick: rest, snare: rest, hat: rest };
    screen.frame(input, 0, 0);
    const motion = [];
    let footprint = 1, decay = 1;
    for (let i = 1; i <= fps; i++) {
      const t = i / fps;
      const frame = i === 1 ? { ...input, kick: pulse, snare: pulse } : input;
      screen.frame(frame, t, 1 / fps);
      footprint *= u.u_zoom;
      if (i === 1) {
        assert.ok(u.u_kick > .7 && u.u_glint > .45);
        assert.ok(u.u_rot > 0 && u.u_rot < .06, 'turn should accelerate into the beat');
      }
      if (!(i % (fps / 10))) motion.push(u.u_rot, ...u.u_off);
    }
    for (let i = 1; i <= fps; i++) {
      screen.frame({ ...input, section:'break' }, 1 + i / fps, 1 / fps);
      decay *= u.u_decay;
    }
    for (let i = 1; i <= fps / 2; i++) {
      screen.frame({ ...input, section:'drop', drop: i === 1 }, 2 + i / fps, 1 / fps);
      assert.equal(u.u_N, 12);
      if (i === 1) {
        assert.deepEqual(u.u_shift, [6, 0]);
        assert.ok(u.u_dropA > .9 && u.u_zoom > .968, 'light the ring before the zoom gathers speed');
      }
      if (i === fps / 5) assert.ok(u.u_shift[1] > .25 && u.u_shift[1] < .9);
    }
    assert.equal(u.u_shift[1], 1);
    screen.dispose();
    return { motion, footprint, decay };
  });
  for (const t of traces.slice(1)) {
    assert.ok(t.motion.every((value, i) => Math.abs(value - traces[0].motion[i]) < .001));
    assert.ok(Math.abs(t.footprint - traces[0].footprint) < 1e-6);
    assert.ok(Math.abs(t.decay - traces[0].decay) < 1e-6);
  }
}

// Start the journey with one act. Give the next act its own idle turn,
// inherit the latest size, and never run an old warm-up after a jump.
{
  const created = [], disposed = [], warmed = [], sizes = new Map(), pending = new Map();
  let design, serial = 0, programs = 0;
  const acts = {};
  for (let i = 1; i <= 8; i++) acts['act' + i] = { create() {
    created.push(i);
    return { resize: (...args) => sizes.set(i, args), frame() {}, pose() {}, drawLyrics() {}, dispose: () => disposed.push(i),
      warmup() { warmed.push(i); return warmed.length === 2; } };
  } };
  const sandbox = { document: { hidden: false }, location: { search: '', hash: '' }, URLSearchParams,
    requestIdleCallback(fn) { pending.set(++serial, fn); return serial; },
    cancelIdleCallback(id) { pending.delete(id); },
    EpochViz: { _paradoxActs: acts, register(d) { design = d; }, util: { ...window.EpochViz.util, lerp: (a, b, t) => a + (b - a) * t, createRng: () => () => 0 } } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/visualizer/paradox-join.js'), 'utf8'), sandbox);
  const context = { rand: () => 0, mode: 'full', settings: { pace: 1 },
    palette: { id: 'epoch', rgb: Array(3).fill([55, 33, 99]), bgRgb: [5, 6, 8] },
    gl: { gl: { isContextLost: () => false, getProgramParameter: () => 0 }, createFullscreenProgram: () => ++programs } };
  const journey = design.create(context);
  const step = dt => journey.frame({ bpm: 120, barPhase: 0.1 }, 0, dt);
  function idle() {
    assert.equal(pending.size, 1);
    const [id, fn] = pending.entries().next().value;
    pending.delete(id); fn();
  }
  journey.resize(640, 400, 1);
  step(1 / 60);
  assert.deepEqual(created, [1]);
  assert.equal(programs, 0);
  assert.equal(pending.size, 0);
  step(150);
  idle();
  assert.equal(programs, 1);
  assert.deepEqual(created, [1]);
  // A queued act is constructed only after a later idle turn reports it ready.
  let canLink = false;
  acts.act2.warmShaders = g => g.prepareProgram('mesh', 'paint');
  context.gl.prepareProgram = () => canLink;
  step(1 / 60);
  idle();
  assert.deepEqual(created, [1]);
  canLink = true;
  step(1 / 60);
  journey.resize(1024, 800, 2);
  idle();
  assert.deepEqual(created, [1, 2]);
  assert.deepEqual(sizes.get(2), [1024, 800, 2]);
  assert.deepEqual(warmed, []);
  // No work on hidden tabs, even if visibility changes after scheduling.
  step(1 / 60);
  sandbox.document.hidden = true;
  idle();
  step(1 / 60);
  assert.equal(pending.size, 0);
  assert.deepEqual(warmed, []);
  sandbox.document.hidden = false;
  step(1 / 60);
  idle();
  assert.deepEqual(warmed, [2]);
  step(1 / 60);
  idle();
  assert.deepEqual(warmed, [2, 2]);
  step(1 / 60);
  assert.equal(pending.size, 0);
  journey.jump(5);
  step(150);
  assert.equal(pending.size, 1);
  journey.jump(8);
  assert.equal(pending.size, 0);
  assert.deepEqual(created, [1, 2, 5, 8]);
  journey.pose({ handoff: '6to7', p: 0.5 });
  assert.deepEqual(created.slice(-2), [6, 7]);
  journey.pose(null);
  step(150);
  assert.equal(pending.size, 1);
  journey.dispose();
  assert.equal(pending.size, 0);
  assert.deepEqual(disposed, [1, 2, 5, 6, 7, 8]);

  sandbox.location = { search: '?shots=1', hash: '#t=0&acts=72' };
  const still = design.create(context);
  still.resize(640, 400, 1);
  still.frame({ bpm: 120, barPhase: .1 }, 0, 30);
  assert.equal(pending.size, 0);
  still.dispose();
  sandbox.location = { search: '', hash: '' };
  context.gl.createFullscreenProgram = () => { throw Error('allocation failed'); };
  const retry = design.create(context);
  retry.resize(640, 400, 1);
  const play = dt => retry.frame({ bpm: 120, barPhase: 0.1 }, 0, dt);
  play(150);
  idle();
  play(1 / 60);
  assert.equal(pending.size, 0);
  retry.jump(3);
  assert.equal(retry.stats.act, 3);
  retry.dispose();
}

// A successfully linked pair needs only one driver result. A bad fragment
// must still report its numbered line and dispose the entire failed pair.
{
  const events = [], shaders = new Set(), programs = new Set();
  let bad = '';
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, getExtension() {}, createVertexArray() {}, isContextLost: () => false,
    createShader(type) { const s = { type }; shaders.add(s); return s; },
    shaderSource() {}, compileShader(s) { events.push('compile ' + s.type); },
    getShaderParameter(s) { events.push('check ' + s.type); return s.type !== bad; },
    getShaderInfoLog: () => 'ERROR: 0:2: fixture', getProgramInfoLog: () => 'fixture link',
    createProgram() { const p = {}; programs.add(p); return p; },
    attachShader() {}, linkProgram() { events.push('link'); },
    getProgramParameter() { events.push('result'); return !bad; },
    deleteShader(s) { assert.ok(shaders.delete(s)); }, deleteProgram(p) { assert.ok(programs.delete(p)); }
  };
  const surface = { window: {}, document: { createElement: () => ({ getContext: () => gl, addEventListener() {} }) } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/visualizer/gl.js'), 'utf8'), surface);
  const scope = surface.window.EpochVizGL.createScope();
  scope.createProgram('v', 'f');
  assert.deepEqual(events, ['compile 1', 'compile 2', 'link', 'result']);
  bad = 2;
  assert.throws(() => scope.createProgram('v', 'line one\nfailed line'), /FRAGMENT shader compile failed:[\s\S]*>>\s+2 \| failed line/);
  bad = 1;
  assert.throws(() => scope.compileShader(1, 'v'), /VERTEX shader compile failed/);
  bad = 'link';
  assert.throws(() => scope.createProgram('v', 'f'), /Program link failed:\nfixture link/);
  assert.equal(shaders.size, 0);
  assert.equal(programs.size, 1);
  // Missing extension leaves compilation to the ordinary path.
  assert.equal(scope.prepareProgram('v', 'f'), true);
  assert.equal(programs.size, 1);
  scope.dispose();
  assert.equal(programs.size, 0);

  bad = '';
  let completed = false;
  gl.getExtension = name => name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: 9 } : null;
  gl.getProgramParameter = (prog, query) => {
    assert.ok(programs.has(prog));
    events.push(query === 9 ? 'poll' : 'result');
    return query === 9 ? completed : !bad;
  };
  const lazy = surface.window.EpochVizGL.createScope();
  events.length = 0;
  assert.equal(lazy.prepareProgram('v', 'f'), false);
  const queued = [...programs][0];
  assert.equal(lazy.prepareProgram('v', 'f'), false);
  completed = true;
  assert.equal(lazy.prepareProgram('v', 'f'), true);
  assert.deepEqual(events, ['compile 1', 'compile 2', 'link', 'poll', 'poll']);
  assert.equal(lazy.createProgram('v', 'f'), queued);
  assert.equal(events.at(-1), 'result');
  assert.equal(lazy.prepareProgram('v', 'ink'), false);
  const ink = [...programs].at(-1);
  assert.notEqual(lazy.createProgram('other', 'ink'), ink);
  // An immediate seek can consume an unfinished program synchronously.
  assert.equal(lazy.createProgram('v', 'ink'), ink);
  bad = 2;
  lazy.prepareProgram('v', 'broken');
  assert.throws(() => lazy.createProgram('v', 'broken'), /FRAGMENT shader compile failed/);
  assert.equal(programs.size, 3);
  assert.equal(shaders.size, 0);
  bad = '';
  lazy.prepareProgram('v', 'abandoned');
  lazy.dispose();
  assert.equal(programs.size, 0);
}

console.log('visualizer sync, lyric rendering, spectrum and response checks ok');
