// Profile-owned home themes. Trusted installed renderers receive data only; web pages get no theme bridge.
'use strict';
const path = require('node:path');
const { readJson, writePrivate } = require('./store'), S = require('./theme-state'), registry = require('./theme-registry');
const records = new Map(), exits = new Map(), requests = new WeakMap();
let sequence = 0;
let ctx, testing = false, ticker;
function create(c = {}) {
  const file = c.userData ? path.join(c.userData, 'home-theme.json') : null;
  let state = S.normalize(file ? readJson(file, 8192) || {} : {});
  function save(next) { if (JSON.stringify(next) === JSON.stringify(state)) return; state = next; if (file) writePrivate(file, JSON.stringify(state)); }
  return { get state() { return { ...state }; }, arrive(event, now = Date.now(), random = Math.random) { save(S.arrive(state, event, now, random)); return this.state; }, configure(patch, now = Date.now(), random = Math.random) { save(S.configure(state, patch, now, random)); return this.state; }, remember(next) { save(S.normalize(next)); return this.state; }, dispose() {} };
}
const of = require('./profiles').scoped(create);
function usesHost(P) { if (!P) return false; try { return !!registry.bundles.find(b => b.id === of(P).state.theme)?.designs?.length; } catch { return false; } }
function backgroundId(P) { return registry.bundles.find(b => b.id === of(P).state.theme)?.background || null; }
function background(P, prefs) { const id = module.exports.backgroundId(P); return id ? require('./plugin-host').background(P, prefs, id) : null; }
function run(wc, method, ...args) {
  if (wc.isDestroyed()) return Promise.resolve(null);
  return wc.executeJavaScript(`window.EpochThemeHost?.${method}(...${JSON.stringify(args)})`).catch(() => null);
}
function available(r) {
  try { if (!r.wc.isDestroyed() && !r.win.isDestroyed?.()) return true; } catch {}
  records.delete(r.wc); return false;
}
// Reuse the host registry, including hidden Homes and retained views in other windows.
function lookContents(P) {
  if (!P) return [];
  return [...records.values()].filter(r => r.P.id === P.id && available(r) && r.ready && r.kind === 'home' &&
    require('./internal-pages').pageOf(r.wc.getURL()) === 'pages/start.html').map(r => r.wc);
}
function windowVisible(r) {
  try {
    if (!available(r)) return false;
    return r.win.isVisible?.() === true && !r.win.isMinimized?.();
  } catch { records.delete(r.wc); return false; }
}
function live(r) {
  if (!windowVisible(r)) return false;
  try { return r.view.getVisible(); } catch { return false; }
}
// §171: a Home tab keeps the design it opened with. A new tab takes the profile's latest pick; a tab re-picks only
// on its own return Home after the 30-minute gate (or a pin), and a design chosen in Settings reaches new tabs only.
function design(r, event = null, now = Date.now()) {
  const s = of(r.P).state;
  if (r.design === undefined || r.theme !== s.theme) {
    const t = event === 'home' ? of(r.P).arrive('home', now) : of(r.P).arrive('surface', now);
    Object.assign(r, { theme: t.theme, design: t.current, shape: t.shape, chosenAt: t.chosenAt });
  } else if (event === 'home') {
    const next = S.arrive({ ...s, current: r.design, chosenAt: r.chosenAt, shape: r.shape }, 'home', now);
    if (next.current !== r.design) { Object.assign(r, { design: next.current, shape: next.shape, chosenAt: next.chosenAt }); of(r.P).remember(next); }
  }
  return { current: r.design, shape: r.shape };
}
function payload(r) {
  const SI = require('./scene-info'), now = new Date();
  let look = 'dark'; try { look = require('./plugins').look(r.P, now, require('electron').nativeTheme.shouldUseDarkColors).tokens['color-scheme'] || 'dark'; } catch {}
  const state = { ...of(r.P).arrive('surface'), ...design(r) }, wantsWeather = registry.designs.find(d => d.id === state.current)?.weather === true;
  const weather = wantsWeather ? SI.weather(r.P, r.kind === 'home' && live(r)) : null;
  return { ...state, visible: live(r), look, testing, hour12: SI.hour12(), country: SI.country(), weather: weather?.temp == null ? null : weather, sound: soundOf(r.win) };
}
// §196: the Dotted designs pulse while a tab in their window plays sound (not muted); never under reduced motion (host.js)
const audible = W => !!W?.tabs && W.tabs.list().tabs.some(t => t.audible && !t.muted);
const soundOf = win => audible(ctx?.windows?.().find(W => W.win === win));
const heard = new WeakMap(); // W -> what its Home last heard
/** main's tab-change hook: tell the window's Home pages when sound starts or stops. */
function soundChanged(W) { const now = audible(W); if (heard.get(W) === now) return now; heard.set(W, now); if (usesHost(W.profile)) sync(W.profile); return now; }
// One origin survives internal navigation stages; only a newer owner action cancels it.
function request(P, win, tabId) {
  let pending = requests.get(win); if (!pending) requests.set(win, pending = new Map());
  pending.get(tabId)?.cancel();
  const origin = { id: ++sequence, P, tabId, valid: true, cancel() {
    if (!origin.valid) return;
    origin.valid = false;
    if (pending.get(origin.tabId) === origin) pending.delete(origin.tabId);
    const superseded = ++sequence;
    for (const r of records.values()) if (r.origin === origin) { if (r.ready) run(r.wc, 'settle', superseded); r.stop?.(); }
  }, move(id) {
    if (!origin.valid || id === origin.tabId) return;
    pending.get(id)?.cancel();
    if (pending.get(origin.tabId) === origin) pending.delete(origin.tabId);
    origin.id = ++sequence; origin.tabId = id; pending.set(id, origin);
    for (const r of records.values()) if (r.win === win && r.origin.tabId === id) r.origin = origin;
  } };
  pending.set(tabId, origin);
  for (const r of records.values()) if (r.win === win && r.origin.tabId === tabId) r.origin = origin;
  return origin;
}
function sync(P, origin = null) {
  const selected = [...records.values()].filter(r => (!P || r.P.id === P.id) && available(r));
  for (const r of selected) { const visible = live(r); if (r.visible !== visible) { r.visible = visible; if (!visible && r.origin !== origin) r.origin?.cancel(); } }
  for (const r of selected) if (r.arrival && live(r)) { design(r, 'home'); r.arrival = false; }
  for (const r of selected) if (r.ready && records.get(r.wc) === r) run(r.wc, 'configure', payload(r));
}
function arrival(P, event = 'home') { if (!usesHost(P)) return; of(P).arrive(event); sync(P); }
function cancelPresentation(P, win, except = null) {
  for (const origin of requests.get(win)?.values() || []) if (origin.P?.id === P?.id && origin !== except) origin.cancel();
}
function present(r, name, from, to, origin) {
  if (!origin.valid || !live(r) || records.get(r.wc) !== r) return;
  r.origin = origin;
  return run(r.wc, 'configure', { ...payload(r), origin: origin.id }).then(() => {
    if (name && origin.valid && live(r) && records.get(r.wc) === r && usesHost(r.P)) return run(r.wc, 'play', name, from, to, origin.id);
  });
}
function attach(P, win, view, kind, moment = 'launch', origin = null) {
  let wc; try { wc = view.webContents; } catch { return; }
  if (!P || records.has(wc)) return;
  const r = { P, win, view, wc, kind, ready: false, arrival: kind === 'home', origin: origin ||= request(P, win, wc) };
  records.set(wc, r); r.visible = live(r); if (records.get(wc) !== r) return;
  wc.on('did-finish-load', () => {
    if (records.get(wc) !== r || !available(r)) return;
    const visible = live(r); if (records.get(wc) !== r) return;
    r.ready = true;
    // Only the installed file that the manager assigned may receive configuration.
    const page = require('./internal-pages').pageOf(wc.getURL());
    if (page !== (kind === 'home' ? 'pages/start.html' : 'pages/dashboard.html')) { records.delete(wc); return; }
    if (kind === 'home') require('./looks').apply(wc, P, 'start');
    if (r.arrival && visible) { design(r, 'home'); r.arrival = false; }
    if (origin.valid && visible) present(r, kind === 'home' ? moment : null, { state: moment === 'frompage' ? 'page' : 'blank' }, { state: 'home' }, origin);
    else run(wc, 'configure', payload(r));
  });
  wc.once('destroyed', () => records.delete(wc));
}
function bindWindow(P, win) {
  arrival(P, 'window');
  for (const event of ['show', 'hide', 'minimize', 'restore', 'focus', 'blur']) win.on(event, () => sync(P));
  win.on('closed', () => { cancelPresentation(P, win); cancelExit(P); for (const [wc, r] of records) if (r.win === win) records.delete(wc); });
}
async function geometry(wc, origin) {
  if (origin && !origin.valid || !records.has(wc)) return [];
  let timer; try { const rects = await Promise.race([run(wc, 'rects'), new Promise(resolve => { timer = setTimeout(resolve, 100, []); })]); return origin && !origin.valid ? [] : rects || []; } finally { clearTimeout(timer); }
}
function transition(P, from, to, { sourceRects = [], tabId: requestedTabId = null, origin } = {}) {
  if (origin && !origin.valid) return false;
  if (!usesHost(P) || from === to) return false;
  const W = require('./profiles').windowOf(P); if (!W) return false;
  const tabId = W.tabs.activeId(), wc = W.tabs.wcOf(tabId);
  if (!wc || requestedTabId !== null && requestedTabId !== tabId) return false;
  origin ||= W.tabs.presentationRequest(tabId);
  if (!origin.valid) return false;
  if (!records.has(wc)) { W.tabs.navigationOf?.(tabId)?.then(() => { if (origin.valid && W.tabs.activeId() === tabId && records.has(W.tabs.wcOf(tabId))) transition(P, from, to, { sourceRects, tabId, origin }); }).catch(() => {}); return false; }
  const name = from === 'page' ? 'frompage' : to === 'home' ? 'home' : from === 'home' ? 'open' : 'switch';
  if (to === 'home' && records.get(wc)) design(records.get(wc), 'home');
  const destination = { state: to === 'home' ? 'home' : 'dashboard' }, source = { state: from === 'page' ? 'page' : from === 'home' ? 'home' : 'dashboard', rects: sourceRects };
  const record = records.get(wc);
  const start = () => { const r = records.get(wc); if (r !== record || !origin.valid || W.tabs.activeId() !== tabId) return; return present(r, name, source, destination, origin); };
  if (records.get(wc).ready) start(); else wc.once('did-finish-load', start);
  return true;
}
function cancelExit(P) { exits.get(P?.id)?.(); }
// Retain only our own art view for <=360ms. Navigation has already started; no web-page snapshot is ever taken.
function exit(P, win, view, raiseShell, departing = false, origin = null) {
  let wc; try { wc = view?.webContents; } catch { return false; }
  const r = records.get(wc);
  if (!r || !usesHost(P) || !(departing ? windowVisible(r) : live(r))) return false;
  origin ||= r.origin;
  if (!origin.valid) return false;
  r.origin = origin;
  cancelExit(P);
  let timer, stopped = false;
  const stop = () => { if (stopped) return; stopped = true; clearTimeout(timer); exits.delete(P.id); records.delete(wc); try { win.contentView.removeChildView(view); } catch {} try { if (!wc.isDestroyed()) wc.close(); } catch {} };
  r.stop = stop; exits.set(P.id, stop);
  // Do not await renderer work: even a hung shader cannot hold up loading the destination.
  wc.executeJavaScript("document.documentElement.dataset.dottedExit='true';true").catch(() => {});
  try { view.setBackgroundColor('#00000000'); } catch { stop(); return true; }
  run(wc, 'configure', { ...payload(r), visible: true, origin: origin.id }).then(() => { if (origin.valid && !stopped && windowVisible(r)) return run(wc, 'play', 'topage', { state: r.kind === 'home' ? 'home' : 'dashboard' }, { state: 'page' }, origin.id); });
  setImmediate(() => { if (stopped) return; if (!origin.valid || !windowVisible(r)) { stop(); return; } try { win.contentView.addChildView(view); view.setVisible(true); raiseShell(); } catch { stop(); } });
  timer = setTimeout(stop, 360); timer.unref?.();
  return true;
}
function view(P) { return { ok: true, ...of(P).state, bundles: registry.bundles.map(({ id, name }) => ({ id, name })), designs: registry.bundles.find(b => b.id === of(P).state.theme)?.designs || [] }; }
function configure(P, patch) {
  try { of(P).configure(patch); } catch { return { ok: false, error: 'bad-input' }; }
  cancelExit(P); const m = require('./tabs').of(P); m?.refreshBackgrounds?.(); sync(P);
  require('./dashboards').closeBackground(P); require('./dashboards').syncBackground(P);
  ctx?.forProfile(P).send('sources:update', { sources: require('./command-sources').list(P) });
  ctx?.forProfile(P).sendTo('settings', 'themes:update', view(P)); ctx?.forProfile(P).send('themes:update', view(P));
  return view(P);
}
function register(c) {
  ctx = c; testing = !!c.isTest;
  c.handle('themes:get', (_p, { profile }) => view(profile), ['shell', 'settings']);
  c.handle('themes:set', ({ patch }, { profile }) => configure(profile, patch), ['shell', 'settings']);
  ticker = setInterval(() => sync(), 60000); ticker.unref();
}
module.exports = { lookContents, soundChanged, create, of, design, usesHost, backgroundId, background, request, attach, bindWindow, sync, arrival, transition, geometry, exit, cancelExit, cancelPresentation, configure, register };
