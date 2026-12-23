// Native views move at their final size; layout always owns the destination.
'use strict';
const running = new Map(), placed = new WeakMap(), owners = new WeakMap(), epochs = new WeakMap();
let timer;
let cached = false, initialized = false, runtime = false;
function reduced() {
  if (!initialized) {
    initialized = true;
    try {
      const electron = require('electron');
      if (!Object.hasOwn(electron, 'systemPreferences') || !Object.hasOwn(electron, 'nativeTheme')) return cached;
      const { systemPreferences, nativeTheme } = electron;
      runtime = typeof systemPreferences?.getAnimationSettings === 'function';
      const refresh = () => { cached = !!systemPreferences.getAnimationSettings().prefersReducedMotion; if (cached) snap(); };
      if (!runtime) return cached;
      refresh();
      if (process.platform !== 'win32') systemPreferences.on('accessibility-display-options-changed', refresh);
      nativeTheme.on('updated', refresh);
    } catch {} // Node self-checks have no Electron runtime.
  }
  return cached;
}
function bezier(x1, y1, x2, y2) {
  const at = (t, a, b) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
  return x => {
    if (x <= 0 || x >= 1) return Math.max(0, Math.min(1, x));
    let lo = 0, hi = 1;
    for (let i = 0; i < 22; i++) { const t = (lo + hi) / 2; if (at(t, x1, x2) < x) lo = t; else hi = t; }
    return at((lo + hi) / 2, y1, y2);
  };
}
const out = bezier(.16, 1, .3, 1), into = bezier(.5, 0, .75, 0);
const enabled = () => !reduced() && runtime && module.exports.scale > 0;
const alive = v => !v.webContents?.isDestroyed();
function cancel(view) { running.get(view)?.finish(); }
function snap(win) { for (const [v, job] of [...running]) if (!win || job.win === win) job.finish(); }
function bind(win, view) {
  const state = placed.get(view) || {};
  state.win = win; placed.set(view, state);
  if (!win?.on) return;
  if (!owners.has(win)) {
    owners.set(win, true);
    for (const event of ['resize', 'close', 'closed']) win.on(event, () => snap(win));
  }
}
function tick() {
  timer = null;
  const now = performance.now();
  for (const [v, job] of [...running]) if (running.get(v) === job) job.step(now);
  if (running.size && !timer) timer = setTimeout(tick, 16);
}
function slide(view, from, to, ms = 240, ease = out, done) {
  cancel(view);
  const shown = placed.get(view)?.win, duration = enabled() && (module.exports.film || shown?.isVisible?.() !== false && !shown?.isMinimized?.()) ? ms * module.exports.scale : 0; // only shot scenes opt hidden windows into motion
  let resolve, finished = false;
  const promise = new Promise(r => { resolve = r; });
  const destroyed = () => finish();
  const finish = () => {
    if (finished) return;
    finished = true; running.delete(view);
    if (!running.size) { clearTimeout(timer); timer = null; }
    view.webContents?.removeListener?.('destroyed', destroyed);
    if (alive(view)) view.setBounds(to);
    try { done?.(); } finally { resolve(); }
  };
  if (!alive(view)) { finish(); return promise; }
  if (!duration) { finish(); return promise; }
  const win = placed.get(view)?.win;
  if (win && !epochs.has(win)) { epochs.set(win, performance.now()); queueMicrotask(() => epochs.delete(win)); }
  const start = win ? epochs.get(win) : performance.now(), curve = typeof ease === 'function' ? ease : ease === 'in' ? into : out;
  const step = now => {
    if (!alive(view) || !enabled()) return finish();
    const t = Math.min(1, (now - start) / duration), k = curve(t);
    view.setBounds({ ...to, x: Math.round(from.x + (to.x - from.x) * k), y: Math.round(from.y + (to.y - from.y) * k) });
    if (t === 1) finish();
  };
  running.set(view, { finish, promise, win, to, step });
  view.webContents?.once?.('destroyed', destroyed);
  step(start); if (!timer) timer = setTimeout(tick, 16);
  return promise;
}
// A second layout settles the old offset before applying the new final bounds.
function place(win, view, bounds, visible, offset = { x: 0, y: 12 }, done) {
  bind(win, view); cancel(view);
  const state = placed.get(view), was = !!state.visible, previous = state.bounds;
  state.visible = !!visible; state.bounds = { ...bounds };
  if (was === !!visible || !enabled()) { view.setBounds(bounds); view.setVisible(!!visible); if (was !== !!visible) done?.(); return; }
  const b = visible ? bounds : previous || bounds, edge = { ...b, x: b.x + (offset.x || 0), y: b.y + (offset.y || 0) };
  view.setVisible(true);
  slide(view, visible ? edge : b, visible ? b : edge, visible ? 240 : 160, visible ? out : into, () => {
    if (alive(view)) { view.setVisible(!!visible); if (!visible) view.setBounds(bounds); }
    done?.();
  });
}
function bounds(win, view, to, key) {
  bind(win, view); cancel(view);
  const state = placed.get(view), changed = state.key != null && key != null && state.key !== key;
  state.key = key; state.bounds = { ...to };
  if (changed && view.getVisible?.() && enabled()) slide(view, { ...to, x: to.x + 12 }, to, 170, out);
  else view.setBounds(to);
}
function target(view) { return placed.get(view)?.bounds || running.get(view)?.to || view.getBounds(); }
async function settled() { while (running.size) await Promise.all([...running.values()].map(j => j.promise)); }
function color(P) {
  try { const e = require('electron'); if (Object.hasOwn(e, 'nativeTheme')) return require('./plugins').look(P, new Date(), e.nativeTheme.shouldUseDarkColors).tokens.bg || '#09090a'; } catch {}
  return '#09090a';
}
module.exports = { reduced, scale: 1, film: false, slide, cancel, snap, bind, place, bounds, target, settled, enabled, out, into, color };
if (require.main === module) (async () => {
  initialized = true; runtime = true;
  const a = require('node:assert/strict'), { EventEmitter } = require('node:events');
  for (const curve of [out, into]) { a.equal(curve(0), 0); a.equal(curve(1), 1); let last = 0; for (let i = 0; i <= 1000; i++) { const k = curve(i / 1000); a.ok(k >= last && k <= 1); last = k; } }
  const wc = new EventEmitter(); wc.isDestroyed = () => false;
  const writes = [], view = { webContents: wc, setBounds(b) { this.b = b; writes.push(b); }, setVisible(v) { this.visible = v; } }, win = new EventEmitter();
  const from = { x: 500, y: 30, width: 200, height: 300 }, to = { ...from, x: 300 }; let calls = 0;
  bind(win, view); const first = slide(view, from, to, 240, out, () => calls++);
  const second = slide(view, to, from, 240); await first; a.equal(calls, 1); a.deepEqual(writes[1], to);
  win.emit('resize'); await second; a.deepEqual(view.b, from); a.equal(running.size, 0);
  slide(view, from, to, 240); wc.emit('destroyed'); await settled(); a.deepEqual(view.b, to);
  for (const event of ['close', 'closed']) { slide(view, from, to, 240); win.emit(event); await settled(); a.deepEqual(view.b, to); }
  a.ok(writes.every(b => b.width === 200 && b.height === 300), 'no size interpolation');
  const peer = { ...view, webContents: Object.assign(new EventEmitter(), { isDestroyed: () => false }), setBounds(b) { this.b = b; } };
  bind(win, peer); slide(view, from, to, 240); slide(peer, from, to, 240);
  await new Promise(r => setTimeout(r, 40)); a.deepEqual(view.b, peer.b, 'panel layers share one frame clock'); snap(win); await settled();
  module.exports.scale = 0; place(win, view, to, true); a.deepEqual(view.b, to); a.equal(view.visible, true); place(win, view, from, false); a.equal(view.visible, false);
  module.exports.scale = 1; place(win, view, to, true); a.deepEqual(target(view), to); snap(win); await settled(); a.deepEqual(view.b, to);
  place(win, view, from, false); a.equal(view.visible, true); snap(win); await settled(); a.equal(view.visible, false); a.deepEqual(view.b, from);
  win.isVisible = () => false;
  await slide(view, from, to); a.deepEqual(view.b, to); a.equal(running.size, 0, 'hidden e2e windows stay instant');
  module.exports.film = true; slide(view, from, to); a.deepEqual(view.b, from); a.equal(running.size, 1, 'shots can film hidden native views'); snap(win); await settled(); module.exports.film = false;
  // Exercise main's real bounds contract: the page waits for entry, grows before exit, and relayout snaps.
  const fs = require('node:fs'), vm = require('node:vm'), source = fs.readFileSync(require('node:path').join(__dirname, 'main.js'), 'utf8');
  const hostWin = new EventEmitter(); hostWin.getContentSize = () => [1024, 800]; hostWin.isDestroyed = () => false;
  const makeView = () => ({ webContents: Object.assign(new EventEmitter(), { isDestroyed: () => false, focus() {} }), setBounds(b) { this.b = b; }, setVisible(v) { this.visible = v; }, getVisible() { return this.visible; }, setBackgroundColor() {} });
  const opts = { verticalTabs: false }, frames = [], W = { win: hostWin, profile: {}, dock: makeView(), tabRail: makeView(), shellView: makeView(), prompts: new Set(), live: new Set(),
    tabs: { fullscreenId: () => null, setFrame(f) { frames.push(f); }, layout() {} } };
  const code = source.slice(source.indexOf('function layout(W)'), source.indexOf('/** The ghost list')) + source.slice(source.indexOf('function setDock(W, open)'), source.indexOf('function setDock(W, open)') + source.slice(source.indexOf('function setDock(W, open)')).indexOf('\n}\n') + 3);
  const world = { WINDOWS: false, motion: module.exports, alive: () => true, plugins: { of: () => ({ data: { layout: opts } }) }, sidebar: { state: () => ({ enabled: false }), layout: () => ({ strip: 0 }) }, wantBarH: () => 80, DOCK_W: 360,
    navigation: { layout() {} }, raiseShell() {}, send() {}, pluginHost: { layout() {} }, dashboards: { syncBackground() {} }, ensureDock: () => W.dock, require: () => ({ handsFreeActive: () => false }), settings: { aiOn: () => true, of: () => ({ get: () => ({}) }) }, process: { platform: 'linux' }, queueMicrotask };
  const host = vm.runInNewContext(code + ';({layout,setDock})', { ...world }), onWindows = vm.runInNewContext(code + ';({layout})', { ...world, WINDOWS: true, winOverlay: () => ({}) });
  host.layout(W); host.setDock(W, true); a.equal(frames.at(-1).right, 0); a.equal(W.dock.b.width, 360); a.ok(W.dock.b.x > 664);
  await settled(); a.equal(frames.at(-1).right, 360); a.equal(W.dock.b.x, 664);
  host.setDock(W, false); a.equal(frames.at(-1).right, 0); a.equal(W.dock.visible, true); await settled(); a.equal(W.dock.visible, false);
  host.setDock(W, true); W.overlayOpen = true; host.layout(W); a.equal(frames.at(-1).right, 360); a.equal(W.dock.b.x, 664); await settled();
  host.setDock(W, false); await settled();
  host.setDock(W, true); host.setDock(W, false); await Promise.resolve(); a.equal(W.dock.visible, true, 'a stale entry completion cannot cut short the replacement exit'); await settled(); a.equal(W.dock.visible, false);
  opts.verticalTabs = true; host.layout(W); a.equal(frames.at(-1).left, 0); a.equal(frames.at(-1).barHeight, 35, '451: side tabs leave only the bookmarks row on top'); await settled(); a.equal(frames.at(-1).left, 232); a.equal(W.tabRail.b.y, 0);
  W.barHeld = true; host.layout(W); a.equal(frames.at(-1).barHeight, 35, 'a bar that comes up under an open list floats over the page'); W.overlayOpen = false; host.layout(W); a.equal(frames.at(-1).barHeight, 80, 'it takes its row once nothing is open'); W.barHeld = false; host.layout(W); a.equal(frames.at(-1).barHeight, 35);
  hostWin.setTitleBarOverlay = () => {}; onWindows.layout(W); await settled(); a.deepEqual([frames.at(-1).barHeight, frames.at(-1).left, W.tabRail.b.y], [80, 184, 80], 'Windows keeps its row above the side tabs: its window buttons are in it');
  opts.verticalTabs = false; host.layout(W); a.equal(frames.at(-1).left, 0); await settled(); a.equal(W.tabRail.visible, false);
  let prefers = false, reads = 0;
  const systemPreferences = new EventEmitter(), nativeTheme = new EventEmitter(), fresh = { exports: {} };
  systemPreferences.getAnimationSettings = () => { reads++; return { prefersReducedMotion: prefers }; };
  vm.runInNewContext(fs.readFileSync(__filename, 'utf8'), { module: fresh, process: { platform: 'darwin' }, require: name => name === 'electron' ? { systemPreferences, nativeTheme } : require(name), performance, setTimeout, clearTimeout, queueMicrotask });
  a.equal(fresh.exports.reduced(), false); a.equal(fresh.exports.reduced(), false); a.equal(reads, 1);
  fresh.exports.slide(view, from, to, 240); prefers = true; nativeTheme.emit('updated'); a.equal(fresh.exports.reduced(), true); a.deepEqual(view.b, to);
  prefers = false; systemPreferences.emit('accessibility-display-options-changed'); a.equal(fresh.exports.reduced(), false); a.equal(reads, 3);
  console.log('motion self-check ok · curves, fixed sizes, replacement, resize/close/destroy, reduced-motion cache, instant mode and main dock/rail layout');
})().catch(e => { console.error(e); process.exitCode = 1; });
