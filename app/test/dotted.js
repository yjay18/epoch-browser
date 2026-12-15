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
const switched = S.configure({ theme: 'city' }, { theme: 'dotted' }, 100);
const surfaceBins = Object.fromEntries(dottedIds.map(id => [id, 0]));
for (let i = 0; i < dottedIds.length * 100; i++) {
  const s = S.arrive(switched, 'surface', 100, () => (i + .5) / (dottedIds.length * 100));
  a.ok(dottedIds.includes(s.current), 'a first dashboard after City must have a design');
  surfaceBins[s.current]++;
  a.deepEqual(S.arrive(s, 'surface', 100 + S.GATE, () => .99), s, 'later surfaces never consume a due shuffle');
}
a.equal(new Set(Object.values(surfaceBins)).size, 1, 'first hosted selection has equal weight');
for (const id of dottedIds) {
  const s = { ...initial, current: id, chosenAt: 10 };
  for (const event of ['switch', 'dashboard', 'frame', 'minute', 'tab', 'settings']) a.deepEqual(S.arrive(s, event, 10 + S.GATE), s);
  a.equal(S.arrive(s, 'home', 10 + S.GATE - 1).current, id);
  for (const event of ['home', 'window']) a.notEqual(S.arrive(s, event, 10 + S.GATE).current, id);
  a.deepEqual(S.arrive({ ...s, shuffle: false }, 'home', 10 + S.GATE), { ...s, shuffle: false });
  for (const pinned of dottedIds) { const p = S.configure(s, { pinned }, 12, () => .99); a.equal(p.current, pinned); a.equal(S.arrive(p, 'window', 12 + S.GATE).current, pinned); }
  a.equal(S.arrive({ ...s, theme: 'city' }, 'home', 10 + S.GATE).current, id);
  // §160: a new tab moves Shuffle on at once, never repeats the last design, and leaves a pinned or unshuffled choice alone
  a.notEqual(S.arrive(s, 'newtab', 11).current, id); a.equal(S.arrive(S.configure(s, { pinned: id }, 11), 'newtab', 12).current, id); a.equal(S.arrive({ ...s, shuffle: false }, 'newtab', 11).current, id);
}
a.equal(S.arrive(initial, 'home', 100, () => 0).shape, 1);
let randomCalls = 0; a.equal(S.arrive(initial, 'home', 100, () => randomCalls++ ? .499 : 0).shape, 3);
for (const patch of [{ theme: 'unknown' }, { pinned: 'other' }, { shuffle: 'true' }, { current: 'nebula' }]) a.throws(() => S.configure(initial, patch, 1));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-dotted-'));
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
const uniforms = new Map(), uploads = [], drawCalls = [], renderState = new Map();
const record = (name, args) => renderState.set(name, args.map(value => ArrayBuffer.isView(value) ? Array.from(value) : value));
let floatTargets = true;
const gl = new Proxy({ getShaderParameter: () => true, getProgramParameter: () => true, getShaderInfoLog: () => '', getProgramInfoLog: () => '', getExtension: name => name === 'EXT_color_buffer_float' ? floatTargets ? {} : null : { loseContext() {} }, getUniformLocation: (_p, name) => name,
  uniform1f(name, value) { a.ok(Number.isFinite(value), name); uniforms.set(name, value); record(name, [value]); },
  ...Object.fromEntries(['uniform1i','uniform2f','uniform3f','uniform4f','uniform1fv','uniform2fv','uniform3fv','uniform4fv'].map(method => [method, (name, ...args) => { for (const value of args.flatMap(v => ArrayBuffer.isView(v) ? Array.from(v) : v)) a.ok(Number.isFinite(value), name); record(name, args); }])),
  clearColor(...args) { record('clearColor', args); }, blendFunc(...args) { record('blendFunc', args); }, bufferData(_target, data) { uploads.push(data.slice()); },
  checkFramebufferStatus: () => 1, FRAMEBUFFER_COMPLETE: 1, drawArraysInstanced(...args) { draws++; drawCalls.push(args); record('drawArraysInstanced', args); }, drawArrays(...args) { draws++; drawCalls.push(args); record('drawArrays', args); } }, { get(target, key) { if (key in target) return target[key]; if (String(key).startsWith('create')) return () => ({}); if (String(key).startsWith('delete')) return () => { deletes++; }; return /^[A-Z_0-9]+$/.test(key) ? 1 : () => {}; } });
const image = { width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4).fill(180) };
const context2d = new Proxy({ getImageData: () => image, createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }), measureText: text => ({ width: String(text).length * 8 }) }, { get: (target, key) => key in target ? target[key] : () => {} });
const context = { window: {}, document: { createElement: () => ({ width: 16, height: 16, style: {}, dataset: {}, remove() {}, getContext: () => context2d }) }, Float32Array, Float64Array, Uint8ClampedArray, Math, console };
vm.createContext(context);
for (const file of ['gpu', 'field', ...R.designs.map(d => d.id)]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../pages/themes', file + '.js'), 'utf8'), context);
  if (file === 'gpu') { context.EpochThemeGPU = context.window.EpochThemeGPU; }
}
for (const { id, durations, clock, coverage } of R.designs) {
  console.log('Dotted lifecycle and Look:', id);
  a.ok(clock && (clock.hidden || clock.left && clock.top && clock.size), id + ' declares its prototype clock');
  for (const key of ['area', 'tiles', 'width', 'height']) a.ok(coverage[key] > 0 && coverage[key] <= 1, id + ' spatial ' + key);
  const design = context.window.EpochDesigns[id]();
  for (const method of R.lifecycle) a.equal(typeof design[method], 'function', `${id}.${method}`);
  for (const shape of id === 'kinetic' ? [1, 2, 3, 4, 5] : [1]) {
    design.mount({ canvas: { width: 320, height: 240, before() {}, getContext: () => gl }, shape });
    design.resize({ width: 320, height: 240, ratio: 1 });
    for (const theme of ['light', 'dark']) for (const reduced of [true, false]) {
      design.theme(theme); design.reducedMotion(reduced); design.pointer({ x: 30, y: 20, strength: .5 });
      for (const name of R.moments) {
        const [from, to] = { launch: ['blank','home'], open: ['home','dashboard'], home: ['dashboard','home'], switch: ['dashboard','dashboard'], frompage: ['page','dashboard'], topage: ['home','page'] }[name];
        const rects = state => state === 'dashboard' ? [{ x: 30, y: 40, width: 120, height: 60 }] : [];
        design.moment(name, { state: from, rects: rects(from) }, { state: to, rects: rects(to) }, durations);
        design.frame({ time: 3, tickAge: .5, t: .5, active: true, from, to, art: .8 });
      }
    }
    design.reducedMotion(true); design.pointer({ x: 0, y: 0, strength: 0 });
    const lookState = look => {
      renderState.clear(); design.theme(look);
      design.frame({ time: 12, tickAge: 99, t: 1, active: false, from: 'home', to: 'home', art: 1, frozen: true });
      return new Map(renderState);
    };
    a.notDeepEqual(lookState('light'), lookState('dark'), `${id} changes rendering state for its Look`);
    if (id === 'weather') {
      a.equal(uniforms.get('weather'), 0, 'no forecast retains the prototype rain field');
      a.equal(drawCalls.at(-1)[2], 32768, 'the draw includes rain, reflections, splashes and ripple strata');
      design.frame({ time: 12, tickAge: 99, t: 1, active: false, from: 'home', to: 'home', art: 1, scene: { weather: { icon: 'snow' } } });
      a.equal(uniforms.get('weather'), 2, 'live forecast still selects the weather field');
      design.reducedMotion(false);
      design.frame({ time: 0, tickAge: 99, t: 1, active: false, from: 'home', to: 'home', art: 1, frozen: true });
      a.equal(uniforms.get('time'), 17.25, 'frozen precipitation retains the prototype phase');
    }
    design.reducedMotion(false);
    if (id === 'kinetic') {
      design.frame({ time: 1793888520, tickAge: 99, t: 1, active: false, from: 'home', to: 'home', art: 1, frozen: true });
      a.equal(uniforms.get('uTime'), 0, 'Kinetic freeze retains the prototype resting pose');
    } else if (id === 'nebula') {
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
const fallback = context.window.EpochDesigns.nebula();
fallback.mount({ canvas: { width: 320, height: 240, getContext: () => gl } });
fallback.resize({ width: 320, height: 240, ratio: 1.5 });
a.equal(uniforms.get('uHDR'), 0);
a.deepEqual(uploads.at(-1), particles, 'remounts retain the approved seeded galaxy');
fallback.dispose();
a.ok(draws > 100 && deletes > 20);
for (const file of ['start', 'dashboard']) {
  const html = fs.readFileSync(path.join(__dirname, '../pages', file + '.html'), 'utf8');
  a.match(html, /script-src 'self'/); a.ok(!/<script\b[^>]*>\s*[^<\s]/.test(html), 'no inline scripts');
  for (const { id } of R.designs) a.ok(html.includes('themes/' + id + '.js'));
}
const nebulaCoverage = R.designs.find(d => d.id === 'nebula').coverage;
a.ok(nebulaCoverage.area >= .015 && nebulaCoverage.tiles >= .25 && nebulaCoverage.width >= .4 && nebulaCoverage.height >= .4);
const mercuryCoverage = R.designs.find(d => d.id === 'mercury').coverage;
a.ok(mercuryCoverage.area < .003 && mercuryCoverage.width < .1 && mercuryCoverage.height < .1);
const shots = require('./shotDotted').scenes;
a.equal(shots.length, R.designs.length * 2 + 2); a.equal(new Set(shots.map(s => s.name)).size, shots.length);
for (const { id } of R.designs) for (const look of ['dark', 'light']) a.ok(shots.some(s => s.design === id && s.look === look && s.t === 1));
for (const id of ['kinetic', 'nebula']) a.ok(shots.some(s => s.design === id && s.look === 'dark' && s.moment === 'open' && s.t === .5));
console.log('Dotted selection, persistence and design contract checks ok');
// Run the actual host with fake rendering: visibility, freeze, reduced motion and tab-switch cleanup.
{
  const events = new Map(), mediaEvents = new Map(), callbacks = new Map(), frames = [], themes = [];
  let serial = 0, mounted = 0, disposed = 0, now = 1, vizFrame = null;
  const observers = [];
  class FakeMutationObserver {
    constructor(fn) { this.fn = fn; this.active = false; observers.push(this); }
    observe() { this.active = true; }
    disconnect() { this.active = false; }
    trigger() { if (this.active) this.fn(); }
  }
  const main = { style: { setProperty(key, value) { this[key] = value; } } }, clock = {}, date = {}, caption = {}, temperature = {}, condition = {};
  const element = () => ({ style: {}, dataset: {}, children: [], setAttribute() {}, append(n) { this.children.push(n); }, remove() {} });
  const doc = { hidden: false, body: { prepend() {} }, documentElement: { dataset: {} }, createElement: element, getElementById: id => id === 'epoch-viz-home' ? vizFrame : null,
    querySelector: selector => ({ '[data-dotted-weather]': caption, '[data-dotted-temperature]': temperature, '[data-dotted-condition]': condition }[selector] || main), querySelectorAll: selector => selector === '[data-dotted-clock]' ? [clock] : selector === '[data-dotted-date]' ? [date] : [],
    addEventListener: (name, fn) => events.set(name, fn) };
  const media = { matches: false, addEventListener: (name, fn) => mediaEvents.set(name, fn) };
  const make = () => ({ mount() { mounted++; }, resize() {}, theme(value) { themes.push(value); }, moment() {}, frame(frame) { frames.push(frame); }, pointer() {}, reducedMotion() {}, dispose() { disposed++; } });
  const runtime = { window: { EpochThemeRegistry: R, EpochDesigns: Object.fromEntries(R.designs.map(d => [d.id, make])) }, document: doc, matchMedia: () => media, MutationObserver: FakeMutationObserver,
    innerWidth: 2560, innerHeight: 1600, devicePixelRatio: 2, console, performance: { now: () => now },
    setInterval: () => 1, clearInterval() {}, addEventListener() {},
    requestAnimationFrame(fn) { callbacks.set(++serial, fn); return serial; }, cancelAnimationFrame(id) { callbacks.delete(id); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/themes/host.js'), 'utf8'), runtime);
  const host = runtime.window.EpochThemeHost;
  const step = (ms = 16) => { now += ms; const pending = [...callbacks.values()]; callbacks.clear(); for (const fn of pending) fn(now); };
  a.equal(host.freeze({}), false, 'production cannot freeze');
  host.configure({ current: 'kinetic', theme: 'dotted', shape: 3, visible: false }); a.equal(mounted, 0);
  host.play('launch', { state: 'blank' }, { state: 'home' });
  a.equal(host.status().active, null, 'a hidden Home must reject arrival playback');
  host.configure({ visible: true }); step(); a.equal(host.status().mounted, true);
  a.equal(host.status().active, null, 'activating a background Home must be instant');
  host.configure({ origin: 100 });
  host.play('launch', { state: 'blank' }, { state: 'home' }, 99);
  a.equal(host.status().active, null, 'host rejects a superseded origin');
  host.play('launch', { state: 'blank' }, { state: 'home' }, 100);
  a.equal(host.status().active, 'launch');
  host.settle(101); host.configure({ origin: 100 });
  host.play('open', { state: 'home' }, { state: 'dashboard' }, 100);
  a.equal(host.status().active, null, 'late configuration and playback cannot revive a canceled origin');
  doc.hidden = true;
  host.play('launch', { state: 'blank' }, { state: 'home' });
  a.equal(host.status().active, null, 'Chromium-hidden Home must reject playback too');
  doc.hidden = false;
  host.configure({ look: 'light' }); step(); a.equal(themes.at(-1), 'light');
  host.configure({ look: 'dark' }); step(); a.equal(themes.at(-1), 'dark');
  // §268: visualizer Home takeover (#epoch-viz-home.playing) pauses the Dotted rAF loop and resumes it afterwards.
  const classes = new Set();
  vizFrame = { classList: { contains: name => classes.has(name) } };
  for (const ob of observers) ob.trigger();
  a.equal(host.status().paused, false, 'unready visualizer iframe leaves Dotted running');
  a.ok(callbacks.size > 0, 'rAF still scheduled before .playing');
  classes.add('ready'); classes.add('playing');
  for (const ob of observers) ob.trigger();
  a.equal(host.status().paused, true, '.playing pauses Dotted');
  a.equal(callbacks.size, 0, 'paused Dotted cancels its rAF loop');
  const beforePauseFrames = frames.length;
  host.configure({ look: 'light' }); step();
  a.equal(frames.length, beforePauseFrames, 'no Dotted frames draw while visualizer takeover is active');
  a.equal(callbacks.size, 0, 'rAF stays stopped during takeover');
  classes.delete('playing');
  for (const ob of observers) ob.trigger();
  a.equal(host.status().paused, false, 'removing .playing resumes Dotted');
  a.ok(callbacks.size > 0, 'resumed Dotted schedules rAF again');
  step();
  a.ok(frames.length > beforePauseFrames, 'Dotted draws again after takeover ends');
  vizFrame = null;
  for (const ob of observers) ob.trigger();
  host.configure({ look: 'dark' }); step();
  host.play('open', { state: 'home' }, { state: 'dashboard' }); step();
  host.configure({ visible: false }); a.equal(host.status().active, null); a.equal(host.status().mounted, false);
  a.equal(callbacks.size, 0, 'hidden tabs release GPU resources and stop frames');
  host.configure({ visible: true }); step(); a.equal(host.status().mounted, false, 'a settled dashboard has no context');
  doc.hidden = true; host.configure({ visible: false });
  host.configure({ testing: true }); media.matches = true; mediaEvents.get('change')();
  a.equal(host.freeze({ design: 'nebula', look: 'light', state: 'start', moment: 'launch', shape: 1, t: .5, time: 1793888520000 }), true);
  a.equal(runtime.window.__frameReady, true, 'hidden host freezes synchronously without stepping animation frames');
  a.equal(host.status().mounted, true); a.equal(host.status().reduced, true);
  a.equal(doc.documentElement.dataset.dottedMotion, 'crossfade'); a.equal(frames.at(-1).time, .65, 'shader time is animation seconds, never epoch seconds');
  a.equal(themes.at(-1), 'light', 'freeze applies the pinned Look');
  a.equal(frames.at(-1).t, .5); a.equal(clock.textContent, new Date(1793888520000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }));
  for (const design of R.designs) {
    host.freeze({ design: design.id, look: 'dark', moment: 'launch', t: 1, time: 1793888520000 });
    a.equal(doc.documentElement.dataset.dottedDesign, design.id);
    a.equal(main.hidden, !!design.clock.hidden);
    if (!design.clock.hidden) {
      a.equal(main.style['--dotted-clock-left'], design.clock.left);
      a.equal(main.style['--dotted-clock-top'], design.clock.top);
    }
    a.equal(caption.hidden, design.id !== 'weather');
    if (design.id === 'weather') { a.equal(temperature.textContent, '12°'); a.equal(condition.textContent, 'Light rain'); a.equal(frames.at(-1).scene.weather.icon, 'rain'); }
  }
  host.freeze({ design: 'weather', look: 'light', moment: 'launch', t: 1, time: 1793888520000, weather: null });
  a.equal(caption.hidden, true, 'unavailable forecast hides the weather line');
  a.equal(frames.at(-1).scene.weather, null);
  host.dispose(); a.equal(mounted, disposed, 'every allocated design was disposed');
}
console.log('Dotted host visibility, freeze and reduced-motion checks ok');
// A hung outgoing renderer and native child-removal failure must not retain a topage view.
(async () => {
  const { EventEmitter } = require('node:events');
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const homeModule = { exports: {} }, lookApplications = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../home-themes.js'), 'utf8'), { module: homeModule,
    require: name => name === './looks' ? { apply: (wc, P, surface) => lookApplications.push({ wc, P, surface }) } : name === './scene-info' ? { weather: () => null, country: () => '', hour12: () => false } : require(name.startsWith('.') ? path.join(__dirname, '..', name) : name),
    setTimeout, clearTimeout, setInterval, setImmediate });
  const Home = homeModule.exports;
  { // Only loaded, installed Home surfaces in this profile receive look tokens.
    const P = { id: 'home-look-fixture', locked: false }, other = { id: 'other-home-look', locked: false }, fixtures = [];
    const fixture = (profile = P, kind = 'home', file = 'start.html') => {
      const wc = new EventEmitter(), win = new EventEmitter(); let url = file ? require('node:url').pathToFileURL(path.join(__dirname, '../pages', file)).href : '', dead = false;
      wc.isDestroyed = () => dead; wc.getURL = () => url; wc.executeJavaScript = async () => null;
      win.isDestroyed = () => false; win.isVisible = () => false;
      Home.attach(profile, win, { webContents: wc, getVisible: () => false }, kind);
      const f = { wc, win, navigate: () => { url = 'https://fixture.example/'; }, destroy: () => { dead = true; } }; fixtures.push(f); return f;
    };
    const persistent = fixture(), hidden = fixture(), retained = fixture(), foreign = fixture(other), dashboard = fixture(P, 'dashboard', 'dashboard.html'), lazy = fixture(P, 'home', null), unready = fixture(), navigated = fixture(), destroyed = fixture();
    for (const f of fixtures) if (f !== lazy && f !== unready) f.wc.emit('did-finish-load');
    a.ok(lookApplications.some(x => x.wc === persistent.wc && x.P === P && x.surface === 'start'), 'Home receives current tokens on load');
    a.ok(!lookApplications.some(x => x.wc === dashboard.wc || x.wc === lazy.wc));
    navigated.navigate(); destroyed.destroy();
    a.deepEqual([...Home.lookContents({ id: P.id })], [persistent.wc, hidden.wc, retained.wc], 'all windows and hidden Home views; never foreign, dashboard, lazy, destroyed or navigated content');
    a.deepEqual([...Home.lookContents()], [], 'missing profile gets no Home content');
    a.ok(!Home.lookContents(P).includes(unready.wc), 'installed URL alone does not make a Home ready');
    persistent.wc.emit('destroyed');
    a.ok(!Home.lookContents(P).includes(persistent.wc), 'destroyed Home leaves the registry');
    for (const f of fixtures) f.wc.emit('destroyed');
    Home.of.drop(P.id); Home.of.drop(other.id);
  }
  // Native views/windows can disappear before their still-live WebContents finishes loading.
  for (const part of ['view', 'window', 'minimized', 'destroyed']) for (const when of ['attach', 'load', 'configure']) {
    const P = { id: `dotted-destroyed-${part}-${when}`, locked: false }, wc = new EventEmitter(), win = new EventEmitter();
    let broken = when === 'attach', finishConfigure;
    const configs = [], plays = [];
    const native = (name, value) => { if (broken && part === name) throw Error('Object has been destroyed'); return value; };
    wc.isDestroyed = () => false;
    wc.getURL = () => require('node:url').pathToFileURL(path.join(__dirname, '../pages/start.html')).href;
    wc.executeJavaScript = code => {
      const args = JSON.parse(code.slice(code.indexOf('(...') + 4, -1));
      if (code.includes('?.configure')) { configs.push(args[0]); return new Promise(resolve => { finishConfigure = resolve; }); }
      if (code.includes('?.play')) plays.push(args[0]);
      return Promise.resolve();
    };
    win.isDestroyed = () => broken && part === 'destroyed';
    win.isVisible = () => native('window', true); win.isMinimized = () => native('minimized', false);
    const view = { webContents: wc, getVisible: () => native('view', true) };
    Home.bindWindow(P, win); Home.attach(P, win, view, 'home');
    if (when === 'load') broken = true;
    a.doesNotThrow(() => wc.emit('did-finish-load'), `${part}/${when} load survives native destruction`);
    if (when === 'configure') broken = true;
    finishConfigure?.(); await flush();
    a.deepEqual(plays, [], `${part}/${when} cannot present a destroyed surface`);
    const count = configs.length;
    a.doesNotThrow(() => { Home.sync(P); win.emit('hide'); win.emit('focus'); });
    a.equal(Home.exit(P, win, view, () => {}), false);
    if (part !== 'view') {
      a.equal(Home.exit(P, win, view, () => {}, true), false, 'departing exits also guard the window');
      a.equal(configs.length, count, 'a destroyed window receives no further configuration');
      broken = false; Home.sync(P);
      a.equal(configs.length, count, 'a removed window record cannot be revived');
    } else a.equal(configs.at(-1).visible, false, 'a destroyed view is configured as hidden');
    wc.emit('destroyed'); win.emit('closed'); Home.of.drop(P.id);
  }
  a.doesNotThrow(() => Home.attach({ id: 'dotted-destroyed-getter' }, {}, { get webContents() { throw Error('Object has been destroyed'); } }, 'home'));
  console.log('Dotted destroyed native surface checks ok');
  { // §171: each Home tab keeps its own design; new tabs and Settings picks never restyle an open one
    const P = { id: 'dotted-own-design', locked: false }, win = new EventEmitter();
    win.isDestroyed = () => false; win.isVisible = () => true; win.isMinimized = () => false;
    const tab = () => { const wc = new EventEmitter(), configs = [];
      wc.isDestroyed = () => false; wc.getURL = () => require('node:url').pathToFileURL(path.join(__dirname, '../pages/start.html')).href;
      wc.executeJavaScript = code => { if (code.includes('?.configure')) configs.push(JSON.parse(code.slice(code.indexOf('(...') + 4, -1))[0]); return Promise.resolve(); };
      const view = { webContents: wc, getVisible: () => true }; Home.attach(P, win, view, 'home'); wc.emit('did-finish-load'); return { wc, configs, now: () => configs.at(-1).current }; };
    Home.of(P).configure({ theme: 'dotted', pinned: null, shuffle: true }); Home.bindWindow(P, win);
    const first = tab(), mine = first.now();
    Home.arrival(P, 'newtab'); const second = tab();
    a.notEqual(second.now(), mine, 'a new tab shows a different design');
    Home.sync(P); a.equal(first.now(), mine, 'the open tab keeps its design after a new tab');
    const pick = R.bundles.find(b => b.id === 'dotted').designs.map(d => d.id).find(id => id !== mine && id !== second.now());
    Home.configure(P, { pinned: pick }); a.equal(first.now(), mine, 'a Settings pick leaves open tabs alone'); a.equal(tab().now(), pick, 'a Settings pick reaches the next tab');
    Home.configure(P, { pinned: null });
    const r = { P, design: mine, theme: 'dotted', shape: 1, chosenAt: 0 };
    a.notEqual(Home.design(r, 'home', S.GATE + 1).current, mine, 'its own return Home after the gate re-picks');
    a.equal(Home.design(r, 'home', S.GATE + 2).current, r.design, 'and then holds again');
    for (const t of [first, second]) t.wc.emit('destroyed'); win.emit('closed'); Home.of.drop(P.id);
    console.log('Dotted per-tab design checks ok');
  }
  // Run the shipped shot pass with delayed Look application and diagnostic timeout fixtures.
  for (const failure of [null, 'Look', 'ready']) {
    const shotModule = { exports: {} }, captured = [];
    let look, lookWaited = false, applied = 0;
    const renderer = { document: { documentElement: { dataset: {} }, querySelector: () => ({}), fonts: { ready: Promise.resolve() } }, __frameReady: false };
    renderer.window = renderer;
    renderer.EpochThemeHost = {
      freeze(args) {
        if (!args) return true;
        a.equal(renderer.document.documentElement.dataset.epochTheme, 'dot-' + args.look);
        a.ok(lookWaited, 'the Look dataset must be observed before freezing'); lookWaited = false;
        renderer.__frameReady = true; return true;
      },
      status: () => ({ fallback: false, frozen: true })
    };
    vm.createContext(renderer);
    const wc = { isDestroyed: () => false, executeJavaScript: async code => vm.runInContext(code, renderer), debugger: { sendCommand: async () => {} } };
    const plugins = { data: { theme: 'dot-dark', auto: {} }, configure(patch) { look = patch.theme; } };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'shotDotted.js'), 'utf8'), { module: shotModule, structuredClone,
      require: name => ({ '../theme-registry': R, '../home-themes': { of: () => ({ state: initial }), configure() {} }, '../plugins': { of: () => plugins },
        '../looks': { async apply(target) { a.equal(target, wc); await flush(); applied++; renderer.document.documentElement.dataset.epochTheme = look; renderer.__frameReady = false; } } })[name] });
    const run = shotModule.exports({ p: '', profile: {}, tabs: { activeId: () => 1, create: () => 2, activate() {}, wcOf: () => wc, viewOf: () => ({ getBounds: () => ({}) }), has: () => true, close() {} },
      loaded: async () => {}, fit: async () => {}, unfit: async () => {}, shoot: async name => { a.equal(renderer.__frameReady, true); captured.push(name); }, sleep: async () => {}, settle: 0,
      until: async (label, condition) => {
        if (failure && label.endsWith(' ' + failure)) { renderer.__frameReady = false; throw Error('timed out waiting for ' + label); }
        a.equal(await condition(), true, label);
        if (label.endsWith(' Look')) lookWaited = true;
      }
    });
    if (failure) await a.rejects(run, error => /timed out waiting/.test(error.message) && error.message.includes('"frameReady":false') && error.message.includes('"epochTheme":"dot-dark"') && error.message.includes('"status":{"fallback":false,"frozen":true}'));
    else { await run; a.equal(applied, shots.length); a.deepEqual(captured, shots.map(scene => scene.name)); }
  }
  console.log('Dotted shot Look ordering and timeout diagnostics checks ok');
  for (const scenario of ['background', 'reactivation', 'split-activation', 'activation-before-load', 'dashboard', 'foreground']) {
    const P = { id: 'dotted-arrival-' + scenario, locked: false };
    let visible = !['background', 'activation-before-load'].includes(scenario), finishConfigure;
    const plays = [], configs = [], wc = new EventEmitter();
    wc.isDestroyed = () => false;
    wc.getURL = () => require('node:url').pathToFileURL(path.join(__dirname, '../pages', scenario === 'dashboard' ? 'dashboard.html' : 'start.html')).href;
    wc.executeJavaScript = code => {
      const args = JSON.parse(code.slice(code.indexOf('(...') + 4, -1));
      if (code.includes('?.configure')) { configs.push(args[0]); return new Promise(resolve => { finishConfigure = resolve; }); }
      if (code.includes('?.play')) plays.push(args[0]);
      return Promise.resolve();
    };
    const view = { webContents: wc, getVisible: () => visible };
    const win = { isVisible: () => true, isMinimized: () => false };
    if (scenario === 'dashboard') { Home.of(P).configure({ theme: 'city' }); Home.of(P).configure({ theme: 'dotted' }); }
    Home.attach(P, win, view, scenario === 'dashboard' ? 'dashboard' : 'home');
    if (scenario === 'activation-before-load') { visible = true; Home.cancelPresentation(P, win); Home.sync(P); }
    wc.emit('did-finish-load');
    const finishArrival = finishConfigure;
    if (scenario === 'reactivation') { visible = false; Home.sync(P); visible = true; Home.sync(P); }
    if (scenario === 'split-activation') Home.cancelPresentation(P, win);
    finishArrival(); await flush();
    a.deepEqual(plays, scenario === 'foreground' ? ['launch'] : [], scenario + ' only plays the originating visible arrival');
    if (scenario === 'background') { visible = true; Home.sync(P); await flush(); a.deepEqual(plays, [], 'activation cannot resurrect a hidden arrival'); }
    if (scenario === 'dashboard') a.ok(dottedIds.includes(configs[0].current), 'first dashboard receives an initialized design after City');
    wc.emit('destroyed'); Home.of.drop(P.id);
  }
  console.log('Dotted delayed arrival and first dashboard checks ok');
  {
    const P = { id: 'dotted-transfer-fixture', name: 'Fixture', locked: false }, wc = new EventEmitter(); let settled = 0;
    wc.isDestroyed = () => false; wc.getURL = () => require('node:url').pathToFileURL(path.join(__dirname, '../pages/dashboard.html')).href;
    wc.executeJavaScript = code => { if (code.includes('?.settle')) settled = JSON.parse(code.slice(code.indexOf('(...') + 4, -1))[0]; return Promise.resolve(); };
    const win = { isVisible: () => true, isMinimized: () => false }, view = { webContents: wc, getVisible: () => true };
    const previous = Home.request(P, win, 2); Home.attach(P, win, view, 'dashboard', null, previous); wc.emit('did-finish-load');
    const incoming = Home.request(P, win, 1); incoming.move(2);
    a.equal(previous.valid, false); a.ok(settled > 0); a.ok(incoming.id > settled, 'transferred playback must pass the destination host cancellation epoch');
    Home.request(P, win, 2); a.equal(incoming.valid, false, 'new destination navigation supersedes transferred geometry/playback');
    wc.emit('destroyed'); Home.of.drop(P.id); await flush();
  }
  const profile = { id: 'dotted-exit-fixture', name: 'Fixture', locked: false };
  function fixture() {
    const wc = new EventEmitter(); wc.isDestroyed = () => !!wc.closed; wc.executeJavaScript = () => new Promise(() => {});
    wc.close = () => { wc.closed = true; wc.emit('destroyed'); };
    const view = { webContents: wc, getVisible: () => true, setVisible() {}, setBackgroundColor() {} };
    const win = { isVisible: () => true, isMinimized: () => false, isDestroyed: () => false, contentView: { addChildView() {}, removeChildView() { throw Error('already removed'); } } };
    Home.attach(profile, win, view, 'home'); return { wc, view, win };
  }
  const first = fixture();
  a.equal(Home.exit(profile, first.win, first.view, () => {}), true);
  a.equal(first.wc.closed, undefined, 'exit starts without awaiting the hung renderer');
  await new Promise(resolve => setTimeout(resolve, 420));
  a.equal(first.wc.closed, true, 'deadline closes even when removing the native view throws');
  const second = fixture(); Home.exit(profile, second.win, second.view, () => {}); Home.cancelExit(profile);
  a.equal(second.wc.closed, true, 'tab activation cancels a retained exit immediately');
  const third = fixture(); third.view.setBackgroundColor = () => { throw Error('Object has been destroyed'); };
  a.equal(Home.exit(profile, third.win, third.view, () => {}), true, 'a failed native exit still owns cleanup so the caller cannot detach it twice');
  a.equal(third.wc.closed, true, 'native setup failure immediately releases the retained WebContents');
  { // §196: Home hears a tab in its window playing sound; a muted one does not count
    const tabsNow = [{ audible: true, muted: false }], W = { profile, win: {}, tabs: { list: () => ({ tabs: tabsNow }) } };
    a.equal(Home.soundChanged(W), true); tabsNow[0].muted = true; a.equal(Home.soundChanged(W), false, 'muted');
    a.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '../pages/themes/host.js'), 'utf8'), /config\.sound && !reduced \? idle % 1\.25 : 99/, 'the beat stops under reduced motion');
  }
  console.log('Dotted topage deadline and cancellation checks ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
