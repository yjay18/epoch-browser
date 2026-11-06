// Profile-owned home themes. Trusted installed renderers receive data only; web pages get no theme bridge.
'use strict';
const path = require('node:path');
const { readJson, writePrivate } = require('./store'), S = require('./theme-state'), registry = require('./theme-registry');
const records = new Map(), exits = new Map();
let ctx, testing = false, ticker;
function create(c = {}) {
  const file = c.userData ? path.join(c.userData, 'home-theme.json') : null;
  let state = S.normalize(file ? readJson(file, 8192) || {} : {});
  function save(next) { if (JSON.stringify(next) === JSON.stringify(state)) return; state = next; if (file) writePrivate(file, JSON.stringify(state)); }
  return { get state() { return { ...state }; }, arrive(event, now = Date.now(), random = Math.random) { save(S.arrive(state, event, now, random)); return this.state; }, configure(patch, now = Date.now(), random = Math.random) { save(S.configure(state, patch, now, random)); return this.state; }, dispose() {} };
}
const of = require('./profiles').scoped(create);
function usesHost(P) { if (!P) return false; try { return !!registry.bundles.find(b => b.id === of(P).state.theme)?.designs?.length; } catch { return false; } }
function backgroundId(P) { return registry.bundles.find(b => b.id === of(P).state.theme)?.background || null; }
function background(P, prefs) { const id = module.exports.backgroundId(P); return id ? require('./plugin-host').background(P, prefs, id) : null; }
function run(wc, method, ...args) {
  if (wc.isDestroyed()) return Promise.resolve(null);
  return wc.executeJavaScript(`window.DotThemeHost?.${method}(...${JSON.stringify(args)})`).catch(() => null);
}
function live(r) { return !r.wc.isDestroyed() && r.view.getVisible() && r.win.isVisible?.() === true && !r.win.isMinimized?.(); }
function payload(r) {
  const SI = require('./scene-info'), now = new Date();
  let look = 'dark'; try { look = require('./plugins').look(r.P, now, require('electron').nativeTheme.shouldUseDarkColors).tokens['color-scheme'] || 'dark'; } catch {}
  const state = of(r.P).arrive('surface'), wantsWeather = registry.designs.find(d => d.id === state.current)?.weather === true;
  const weather = wantsWeather ? SI.weather(r.P, r.kind === 'home' && live(r)) : null;
  return { ...state, visible: live(r), look, testing, hour12: SI.hour12(), country: SI.country(), weather: weather?.temp == null ? null : weather };
}
function sync(P) {
  const selected = [...records.values()].filter(r => (!P || r.P.id === P.id) && !r.wc.isDestroyed());
  for (const r of selected) { const visible = live(r); if (r.visible !== visible) { r.visible = visible; r.presentation++; } }
  for (const r of selected) if (r.arrival && live(r)) { of(r.P).arrive('home'); r.arrival = false; }
  for (const r of selected) if (r.ready) run(r.wc, 'configure', payload(r));
}
function arrival(P, event = 'home') { if (!usesHost(P)) return; of(P).arrive(event); sync(P); }
function cancelPresentation(P, win) {
  for (const r of records.values()) if (r.P.id === P?.id && r.win === win) {
    r.presentation++;
    if (r.ready) run(r.wc, 'settle');
  }
}
function present(r, name, from, to) {
  const generation = r.presentation, visible = live(r);
  return run(r.wc, 'configure', payload(r)).then(() => {
    if (name && visible && live(r) && records.get(r.wc) === r && r.presentation === generation && usesHost(r.P)) return run(r.wc, 'play', name, from, to);
  });
}
function attach(P, win, view, kind, moment = 'launch') {
  const wc = view.webContents;
  if (!P || records.has(wc)) return;
  const r = { P, win, view, wc, kind, ready: false, arrival: kind === 'home', presentation: 0 }; r.visible = live(r); records.set(wc, r);
  wc.on('did-finish-load', () => {
    r.ready = true;
    // Only the installed file that the manager assigned may receive configuration.
    const page = require('./internal-pages').pageOf(wc.getURL());
    if (page !== (kind === 'home' ? 'pages/start.html' : 'pages/dashboard.html')) { records.delete(wc); return; }
    if (r.arrival && live(r)) { of(P).arrive('home'); r.arrival = false; }
    present(r, kind === 'home' ? moment : null, { state: moment === 'frompage' ? 'page' : 'blank' }, { state: 'home' });
  });
  wc.once('destroyed', () => records.delete(wc));
}
function bindWindow(P, win) {
  arrival(P, 'window');
  for (const event of ['show', 'hide', 'minimize', 'restore', 'focus', 'blur']) win.on(event, () => sync(P));
  win.on('closed', () => { cancelExit(P); for (const [wc, r] of records) if (r.win === win) records.delete(wc); });
}
async function geometry(wc) {
  if (!records.has(wc)) return [];
  let timer; try { return await Promise.race([run(wc, 'rects'), new Promise(resolve => { timer = setTimeout(resolve, 100, []); })]) || []; } finally { clearTimeout(timer); }
}
function transition(P, from, to, { sourceRects = [], tabId: requestedTabId = null } = {}) {
  if (!usesHost(P) || from === to) return false;
  const W = require('./profiles').windowOf(P); if (!W) return false;
  const tabId = W.tabs.activeId(), wc = W.tabs.wcOf(tabId);
  if (!wc || requestedTabId !== null && requestedTabId !== tabId) return false;
  if (!records.has(wc)) { W.tabs.navigationOf?.(tabId)?.then(() => { if (W.tabs.activeId() === tabId && records.has(W.tabs.wcOf(tabId))) transition(P, from, to, { sourceRects, tabId }); }).catch(() => {}); return false; }
  const name = from === 'page' ? 'frompage' : to === 'home' ? 'home' : from === 'home' ? 'open' : 'switch';
  if (to === 'home') arrival(P);
  const destination = { state: to === 'home' ? 'home' : 'dashboard' }, source = { state: from === 'page' ? 'page' : from === 'home' ? 'home' : 'dashboard', rects: sourceRects };
  const record = records.get(wc), generation = record.presentation;
  const start = () => { const r = records.get(wc); if (r !== record || r.presentation !== generation || W.tabs.activeId() !== tabId) return; return present(r, name, source, destination); };
  if (records.get(wc).ready) start(); else wc.once('did-finish-load', start);
  return true;
}
function cancelExit(P) { exits.get(P?.id)?.(); }
// Retain only our own art view for <=360ms. Navigation has already started; no web-page snapshot is ever taken.
function exit(P, win, view, raiseShell, departing = false) {
  let wc; try { wc = view?.webContents; } catch { return false; }
  const r = records.get(wc);
  if (!r || wc.isDestroyed() || !usesHost(P) || !(departing ? win.isVisible?.() && !win.isMinimized?.() : live(r))) return false;
  cancelExit(P);
  let timer, stopped = false;
  const stop = () => { if (stopped) return; stopped = true; clearTimeout(timer); exits.delete(P.id); records.delete(wc); try { win.contentView.removeChildView(view); } catch {} try { if (!wc.isDestroyed()) wc.close(); } catch {} };
  exits.set(P.id, stop);
  // Do not await renderer work: even a hung shader cannot hold up loading the destination.
  wc.executeJavaScript("document.documentElement.dataset.dottedExit='true';true").catch(() => {});
  view.setBackgroundColor('#00000000');
  run(wc, 'configure', { ...payload(r), visible: true }).then(() => run(wc, 'play', 'topage', { state: r.kind === 'home' ? 'home' : 'dashboard' }, { state: 'page' }));
  setImmediate(() => { if (stopped || win.isDestroyed()) return; try { win.contentView.addChildView(view); view.setVisible(true); raiseShell(); } catch { stop(); } });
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
module.exports = { create, of, usesHost, backgroundId, background, attach, bindWindow, sync, arrival, transition, geometry, exit, cancelExit, cancelPresentation, configure, register };
