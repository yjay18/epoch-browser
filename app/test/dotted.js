// Dotted selection, persistence and real design lifecycle checks; disposable stores and a fake GPU only.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const S = require('../theme-state'), R = require('../theme-registry'), H = require('../home-themes');
const initial = S.normalize();
// Another visual family is a registry bundle, without special-casing its name in the state machine.
const future = { id: 'paper-fixture', name: 'Paper fixture' }, futureModule = { exports: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../theme-state.js'), 'utf8'), { module: futureModule, require: () => ({ designs: [...R.designs, future], bundles: [...R.bundles, { id: 'paper-fixture', designs: [future] }] }), Math });
const futureState = futureModule.exports.arrive({ theme: 'paper-fixture', pinned: 'kinetic' }, 'window', 1, () => 0);
a.equal(futureState.current, 'paper-fixture'); a.equal(futureState.pinned, null);

a.equal(initial.theme, 'dotted'); a.equal(initial.shuffle, true); a.equal(initial.current, null);
const dottedIds = R.bundles.find(b => b.id === 'dotted').designs.map(d => d.id);
const bins = Object.fromEntries(dottedIds.map(id => [id, 0]));
for (let i = 0; i < dottedIds.length * 100; i++) bins[S.arrive(initial, 'window', 100, () => (i + .5) / (dottedIds.length * 100)).current]++;
a.equal(new Set(Object.values(bins)).size, 1, 'launch has equal weight and no preferred design');
for (const id of dottedIds) {
  const s = { ...initial, current: id, chosenAt: 10 };
  for (const event of ['switch', 'dashboard', 'frame', 'minute', 'tab', 'settings']) a.deepEqual(S.arrive(s, event, 10 + S.GATE), s);
  a.equal(S.arrive(s, 'home', 10 + S.GATE - 1).current, id);
  for (const event of ['home', 'window']) a.notEqual(S.arrive(s, event, 10 + S.GATE).current, id);
  a.deepEqual(S.arrive({ ...s, shuffle: false }, 'home', 10 + S.GATE), { ...s, shuffle: false });
  for (const pinned of dottedIds) { const p = S.configure(s, { pinned }, 12, () => .99); a.equal(p.current, pinned); a.equal(S.arrive(p, 'window', 12 + S.GATE).current, pinned); }
  a.equal(S.arrive({ ...s, theme: 'city' }, 'home', 10 + S.GATE).current, id);
}
a.equal(S.arrive(initial, 'home', 100, () => 0).shape, 1);
let randomCalls = 0; a.equal(S.arrive(initial, 'home', 100, () => randomCalls++ ? .499 : 0).shape, 3);
for (const patch of [{ theme: 'unknown' }, { pinned: 'other' }, { shuffle: 'true' }, { current: 'nebula' }]) a.throws(() => S.configure(initial, patch, 1));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-dotted-'));
try {
  for (const id of ['a', 'b']) fs.mkdirSync(path.join(tmp, id));
  const first = H.create({ userData: path.join(tmp, 'a') }); first.arrive('window', 100, () => .9); first.configure({ pinned: 'kinetic', shuffle: false }, 101, () => .7);
  a.deepEqual(H.create({ userData: path.join(tmp, 'a') }).state, first.state);
  a.equal(H.create({ userData: path.join(tmp, 'b') }).state.current, null);
  a.equal(fs.statSync(path.join(tmp, 'a/home-theme.json')).mode & 0o777, 0o600);
  const memory = H.create(); memory.arrive('window', 100); a.ok(memory.state.current);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
// Execute the shipped factories and every lifecycle/moment with a recording GL, not a duplicate renderer.
let draws = 0, deletes = 0;
const uniforms = new Map(), uploads = [];
let floatTargets = true;
const gl = new Proxy({ getShaderParameter: () => true, getProgramParameter: () => true, getShaderInfoLog: () => '', getProgramInfoLog: () => '', getExtension: name => name === 'EXT_color_buffer_float' ? floatTargets ? {} : null : { loseContext() {} }, getUniformLocation: (_p, name) => name,
  uniform1f(name, value) { a.ok(Number.isFinite(value), name); uniforms.set(name, value); }, bufferData(_target, data) { uploads.push(data.slice()); },
  checkFramebufferStatus: () => 1, FRAMEBUFFER_COMPLETE: 1, drawArraysInstanced() { draws++; }, drawArrays() { draws++; } }, { get(target, key) { if (key in target) return target[key]; if (String(key).startsWith('create')) return () => ({}); if (String(key).startsWith('delete')) return () => { deletes++; }; return /^[A-Z_0-9]+$/.test(key) ? 1 : () => {}; } });
const image = { width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4).fill(180) };
const context2d = new Proxy({ getImageData: () => image, measureText: text => ({ width: String(text).length * 8 }) }, { get: (target, key) => key in target ? target[key] : () => {} });
const context = { window: {}, document: { createElement: () => ({ width: 16, height: 16, style: {}, dataset: {}, remove() {}, getContext: () => context2d }) }, Float32Array, Float64Array, Uint8ClampedArray, Math, console };
vm.createContext(context);
for (const file of ['gpu', ...R.designs.map(d => d.id)]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../pages/themes', file + '.js'), 'utf8'), context);
  if (file === 'gpu') { context.DotThemeGPU = context.window.DotThemeGPU; }
}
for (const { id, durations } of R.designs) {
  const design = context.window.DotDesigns[id]();
  for (const method of R.lifecycle) a.equal(typeof design[method], 'function', `${id}.${method}`);
  for (const shape of id === 'kinetic' ? [1, 2, 3, 4, 5] : [1]) {
    design.mount({ canvas: { width: 800, height: 600, before() {}, getContext: () => gl }, shape });
    design.resize({ width: 800, height: 600, ratio: 1 });
    for (const theme of ['light', 'dark']) for (const reduced of [true, false]) {
      design.theme(theme); design.reducedMotion(reduced); design.pointer({ x: 30, y: 20, strength: .5 });
      for (const name of R.moments) { design.moment(name, { state: 'home', rects: [] }, { state: 'dashboard', rects: [{ x: 30, y: 40, width: 120, height: 60 }] }, durations); design.frame({ time: 3, tickAge: .5, t: .5, active: true, from: 'home', to: 'dashboard', art: .8 }); a.equal(uniforms.get('uLight'), theme === 'light' ? 1 : 0, `${id} forwards the Look to its shader`); }
    }
    design.reducedMotion(false);
    if (id === 'kinetic') {
      design.frame({ time: 1793888520, tickAge: 99, t: 1, active: false, from: 'home', to: 'home', art: 1, frozen: true });
      a.equal(uniforms.get('uTime'), 0, 'Kinetic freeze retains the prototype resting pose');
    } else {
      a.equal(uniforms.get('uHDR'), 1, 'HDR-capable devices retain faint dust radiance');
      design.moment('frompage', { state: 'page', rects: [] }, { state: 'dashboard', rects: [] }, durations);
      design.frame({ time: 0, tickAge: 99, t: 0, active: true, from: 'page', to: 'dashboard', art: 1 });
      a.equal(uniforms.get('uMorph'), 1, 'frompage starts on a sheet before the galaxy flight');
      a.equal(uniforms.get('uDpr'), 1, 'sprite radius is in CSS pixels independent of backing ratio');
    }
    design.dispose();
  }
}
// The galaxy upload must contain a spatial volume, not a flattened axis or mispacked attributes.
const particles = uploads.find(data => data.length === 196608 * 8);
a.ok(particles);
for (let axis = 0; axis < 3; axis++) {
  let min = Infinity, max = -Infinity;
  for (let i = axis; i < particles.length; i += 8) { a.ok(Number.isFinite(particles[i])); min = Math.min(min, particles[i]); max = Math.max(max, particles[i]); }
  a.ok(max-min > 4, `nebula axis ${axis} spans a volume`);
}
// Exercise the original lower-range fallback as well as HDR-capable hardware.
floatTargets = false;
const fallback = context.window.DotDesigns.nebula();
fallback.mount({ canvas: { width: 800, height: 600, getContext: () => gl } });
fallback.resize({ width: 800, height: 600, ratio: 1.5 });
a.equal(uniforms.get('uHDR'), 0);
a.deepEqual(uploads.at(-1), particles, 'remounts retain the approved seeded galaxy');
fallback.dispose();
a.ok(draws > 100 && deletes > 20);
for (const file of ['start', 'dashboard']) {
  const html = fs.readFileSync(path.join(__dirname, '../pages', file + '.html'), 'utf8');
  a.match(html, /script-src 'self'/); a.ok(!/<script\b[^>]*>\s*[^<\s]/.test(html), 'no inline scripts');
  for (const { id } of R.designs) a.ok(html.includes('themes/' + id + '.js'));
}
console.log('Dotted selection, persistence and design contract checks ok');
// Run the actual host with fake rendering: visibility, freeze, reduced motion and tab-switch cleanup.
{
  const events = new Map(), mediaEvents = new Map(), callbacks = new Map(), frames = [], themes = [];
  let serial = 0, mounted = 0, disposed = 0, now = 1;
  const main = { style: {} }, clock = {}, date = {};
  const element = () => ({ style: {}, dataset: {}, children: [], setAttribute() {}, append(n) { this.children.push(n); }, remove() {} });
  const doc = { hidden: false, body: { prepend() {} }, documentElement: { dataset: {} }, createElement: element, getElementById: () => null,
    querySelector: () => main, querySelectorAll: selector => selector === '[data-dotted-clock]' ? [clock] : selector === '[data-dotted-date]' ? [date] : [],
    addEventListener: (name, fn) => events.set(name, fn) };
  const media = { matches: false, addEventListener: (name, fn) => mediaEvents.set(name, fn) };
  const make = () => ({ mount() { mounted++; }, resize() {}, theme(value) { themes.push(value); }, moment() {}, frame(frame) { frames.push(frame); }, pointer() {}, reducedMotion() {}, dispose() { disposed++; } });
  const runtime = { window: { DotThemeRegistry: R, DotDesigns: { kinetic: make, nebula: make } }, document: doc, matchMedia: () => media,
    innerWidth: 2560, innerHeight: 1600, devicePixelRatio: 2, console, performance: { now: () => now },
    setInterval: () => 1, clearInterval() {}, addEventListener() {},
    requestAnimationFrame(fn) { callbacks.set(++serial, fn); return serial; }, cancelAnimationFrame(id) { callbacks.delete(id); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/themes/host.js'), 'utf8'), runtime);
  const host = runtime.window.DotThemeHost;
  const step = (ms = 16) => { now += ms; const pending = [...callbacks.values()]; callbacks.clear(); for (const fn of pending) fn(now); };
  a.equal(host.freeze({}), false, 'production cannot freeze');
  host.configure({ current: 'kinetic', theme: 'dotted', shape: 3, visible: false }); a.equal(mounted, 0);
  host.configure({ visible: true }); step(); a.equal(host.status().mounted, true);
  host.configure({ look: 'light' }); step(); a.equal(themes.at(-1), 'light');
  host.configure({ look: 'dark' }); step(); a.equal(themes.at(-1), 'dark');
  host.play('open', { state: 'home' }, { state: 'dashboard' }); step();
  host.configure({ visible: false }); a.equal(host.status().active, null); a.equal(host.status().mounted, false);
  a.equal(callbacks.size, 0, 'hidden tabs release GPU resources and stop frames');
  host.configure({ visible: true }); step(); a.equal(host.status().mounted, false, 'a settled dashboard has no context');
  host.configure({ testing: true }); media.matches = true; mediaEvents.get('change')();
  a.equal(host.freeze({ design: 'nebula', look: 'light', state: 'start', moment: 'launch', shape: 1, t: .5, time: 1793888520000 }), true);
  a.equal(runtime.window.__frameReady, true); a.equal(host.status().reduced, true);
  a.equal(doc.documentElement.dataset.dottedMotion, 'crossfade'); a.equal(frames.at(-1).time, .65, 'shader time is animation seconds, never epoch seconds');
  a.equal(themes.at(-1), 'light', 'freeze applies the pinned Look');
  a.equal(frames.at(-1).t, .5); a.equal(clock.textContent, new Date(1793888520000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }));
  host.dispose(); a.equal(mounted, disposed, 'every allocated design was disposed');
}
console.log('Dotted host visibility, freeze and reduced-motion checks ok');
// A hung outgoing renderer and native child-removal failure must not retain a topage view.
(async () => {
  const { EventEmitter } = require('node:events');
  const profile = { id: 'dotted-exit-fixture', name: 'Fixture', locked: false };
  function fixture() {
    const wc = new EventEmitter(); wc.isDestroyed = () => !!wc.closed; wc.executeJavaScript = () => new Promise(() => {});
    wc.close = () => { wc.closed = true; wc.emit('destroyed'); };
    const view = { webContents: wc, getVisible: () => true, setVisible() {}, setBackgroundColor() {} };
    const win = { isVisible: () => true, isMinimized: () => false, isDestroyed: () => false, contentView: { addChildView() {}, removeChildView() { throw Error('already removed'); } } };
    H.attach(profile, win, view, 'home'); return { wc, view, win };
  }
  const first = fixture();
  a.equal(H.exit(profile, first.win, first.view, () => {}), true);
  a.equal(first.wc.closed, undefined, 'exit starts without awaiting the hung renderer');
  await new Promise(resolve => setTimeout(resolve, 420));
  a.equal(first.wc.closed, true, 'deadline closes even when removing the native view throws');
  const second = fixture(); H.exit(profile, second.win, second.view, () => {}); H.cancelExit(profile);
  a.equal(second.wc.closed, true, 'tab activation cancels a retained exit immediately');
  console.log('Dotted topage deadline and cancellation checks ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
