// Owner-only navigation surfaces. Peek never enters the tab registry or an agent page adapter.
'use strict';
const path = require('node:path');
const rules = require('./pages/link-rules');
const profiles = require('./profiles');
const tabs = require('./tabs');
const settings = require('./settings-store');
const archives = require('./archived-tabs');
const motion = require('./motion');
const states = new WeakMap();
const BAD = { ok: false, error: 'bad-input' };
const WORLD = 1016, THRESHOLD = 160;
let context;
const state = W => {
  if (!states.has(W)) states.set(W, { peek: null, closing: null, chrome: null, mode: null, cache: new Map(), captures: new Set(), gestures: new WeakMap(), generation: new Map(), swipe: null, hover: 0 });
  return states.get(W);
};
const windowFor = m => context?.windowsOf(m.profile).find(W => W.tabs === m);
function matching(m, url) { return !!m.profile && !m.profile.incognito && rules.match(url, settings.of(m.profile).get('links').rules); }
async function openLink(m, value, { activate = true, space = m.currentSpace() } = {}) {
  const url = rules.webUrl(value), space0 = space;
  if (!url) return BAD;
  const rule = matching(m, url);
  let target = m;
  // a rule whose profile or space is gone falls back to this profile / the current space: a link is never dropped
  const P = rule?.profile && rule.profile !== m.profile.id ? profiles.get(rule.profile) : null;
  if (P) {
    const result = await profiles.open(P.id);
    if (!result.ok) return result;
    target = tabs.of(P);
    if (!target) return { ok: false, error: 'no-window' };
    space = target.currentSpace();
  }
  const asked = space0;
  if (rule?.space && target.spaces.has(rule.space)) space = rule.space;
  if (rule?.target === 'peek') return peekLink(target, url, space);
  const id = target.create({ url, space, activate });
  if (target !== m || space !== asked) routed(m, { target, id, url, space: asked, label: target !== m ? target.profile.name : target.spaces.labelOf(space) || space });
  return { ok: true, id };
}
// §192: a rule that moved a link to another profile or space says so in the window it came from, with Undo for 8 seconds
const routes = new Map(); // token -> { m, target, id, url, space, until }
function routed(m, r) {
  const W = windowFor(m);
  if (!W || !W.shellView || W.shellView.webContents.isDestroyed()) return;
  for (const [k, x] of routes) if (x.until < Date.now()) routes.delete(k);
  const token = require('node:crypto').randomBytes(8).toString('hex');
  routes.set(token, { ...r, m, until: Date.now() + 8000 });
  W.shellView.webContents.send('tabs:routed', { token, label: String(r.label || '').slice(0, 60) });
}
/** Undo: the routed tab closes and the link opens where it was going, without the rule. */
function unroute(W, token) {
  const r = routes.get(token);
  routes.delete(token);
  if (!r || r.m !== W.tabs || r.until < Date.now()) return { ok: false, error: 'not-found' };
  if (r.target.has(r.id)) r.target.close(r.id, { quiet: true });
  return { ok: true, id: r.m.create({ url: r.url, space: r.m.spaces.has(r.space) ? r.space : r.m.currentSpace(), activate: true }) };
}
async function external(P, url) {
  if (!rules.webUrl(url) || !P || P.incognito) return BAD;
  const result = await profiles.open(P.id);
  if (!result.ok) return result;
  const m = tabs.of(P);
  return m ? openLink(m, url) : { ok: false, error: 'no-window' };
}
function externalUrls(argv) { return Array.isArray(argv) ? argv.filter(s => rules.webUrl(s)).slice(0, 32) : []; }
function chrome(W) {
  const s = state(W);
  if (s.chrome && !s.chrome.webContents.isDestroyed()) return s.chrome;
  const view = s.chrome = W.navigationView = new (require('electron').WebContentsView)({ webPreferences: { ...W.viewPrefs,
    preload: path.join(__dirname, 'preload-shell.js'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  profiles.tag(view.webContents, W.profile);
  require('./looks').attach(view.webContents, W.profile, 'shell');
  view.setBackgroundColor('#00000000'); view.setVisible(false);
  W.win.contentView.addChildView(view);
  view.webContents.on('will-navigate', e => e.preventDefault());
  view.webContents.on('will-redirect', e => e.preventDefault());
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('did-finish-load', () => paint(W));
  view.webContents.on('before-input-event', (e, input) => { if (input.key === 'Escape' && input.type === 'keyDown') { e.preventDefault(); close(W); } });
  view.webContents.on('render-process-gone', () => { close(W); W.win.contentView.removeChildView(view); s.chrome = null; W.navigationView = null; if (!view.webContents.isDestroyed()) view.webContents.close(); });
  view.webContents.loadFile(path.join(__dirname, 'shell/navigation.html')).catch(() => {});
  return view;
}
function paint(W) {
  const s = state(W);
  if (s.chrome && !s.chrome.webContents.isDestroyed()) s.chrome.webContents.send('navigation:update', { mode: s.mode, ...(s.info || {}) });
}
function peekBounds(W) {
  const f = W.tabs.frame(), width = Math.max(160, Math.min(920, f.width - 64)), height = Math.max(120, Math.min(650, f.height - 64));
  return { x: Math.round(f.x + (f.width - width) / 2), y: Math.round(f.y + (f.height - height) / 2), width, height };
}
function layout(W) {
  const s = states.get(W);
  if (!s?.mode || !s.chrome || W.win.isDestroyed()) return;
  const [width, height] = W.win.getContentSize();
  if (s.mode === 'peek') {
    const b = peekBounds(W);
    s.peek.view.setBackgroundColor('#ffffff');
    motion.place(W.win, s.chrome, { x: 0, y: 0, width, height }, true);
    motion.place(W.win, s.peek.view, { ...b, y: b.y + 44, height: Math.max(1, b.height - 44) }, true);
    s.info = { ...s.info, bounds: b, frame: W.tabs.frame() }; paint(W);
  } else if (s.mode === 'hover') {
    const r = s.info.rect, w = 272, h = s.info.image ? 212 : 66; // thumbnail 148 + title, domain and padding
    s.chrome.setBounds({ x: Math.round(Math.max(8, Math.min(width - w - 8, r.x))),
      y: Math.round(r.y + r.height + h + 8 <= height ? r.y + r.height + 8 : Math.max(8, r.y - h - 8)), width: w, height: h });
  } else {
    const f = W.tabs.frame();
    s.chrome.setBounds({ x: s.info.direction === 'back' ? f.x + 12 : f.x + f.width - 64, y: Math.round(f.y + f.height / 2 - 26), width: 52, height: 52 });
  }
  raise(W);
}
function raise(W) {
  const s = states.get(W);
  if (W.welcomeModal || W.feedbackModal || !s?.mode || W.tabs.fullscreenId() != null) { s?.chrome?.setVisible(false); s?.peek?.view.setVisible(false); return; }
  s.chrome.setVisible(true); W.win.contentView.addChildView(s.chrome);
  if (s.peek) { s.peek.view.setVisible(true); W.win.contentView.addChildView(s.peek.view); }
}
function show(W, mode, info) {
  const s = state(W); chrome(W); s.mode = mode; s.info = info; layout(W); paint(W);
}
function close(W, focus = true, animate = true) {
  const s = states.get(W);
  if (!s) return;
  clearTimeout(s.swipeTimer); clearTimeout(s.hoverTimer); s.hover++; s.swipe = null;
  if (!animate && s.closing) motion.cancel(s.closing.view);
  const p = s.peek, frame = s.chrome;
  s.peek = null; s.mode = null; s.info = null;
  if (p) {
    p.cleanup?.(); p.off?.();
    const dispose = () => { if (s.closing === p) s.closing = null; if (!W.win.isDestroyed()) W.win.contentView.removeChildView(p.view); if (!p.view.webContents.isDestroyed()) p.view.webContents.close(); };
    if (animate && !W.win.isDestroyed()) {
      s.closing = p;
      motion.place(W.win, p.view, motion.target(p.view), false, { y: 12 }, dispose);
      if (frame) motion.place(W.win, frame, motion.target(frame), false);
    } else { motion.cancel(p.view); dispose(); if (frame) { motion.place(W.win, frame, motion.target(frame), false); motion.cancel(frame); } }
  } else if (frame) { motion.place(W.win, frame, motion.target(frame), false); motion.cancel(frame); }
  motion.settled().then(() => { if (s.chrome === frame && !s.mode && frame) { s.chrome = null; if (W.navigationView === frame) W.navigationView = null; if (!W.win.isDestroyed()) W.win.contentView.removeChildView(frame); if (!frame.webContents.isDestroyed()) frame.webContents.close(); } });
  if (focus && !W.win.isDestroyed() && W.win.isFocused()) W.tabs.wcOf(W.tabs.activeId())?.focus();
}
function peekLink(m, value, space = m.currentSpace()) {
  const W = windowFor(m), url = rules.webUrl(value);
  if (!url || !W || !m.spaces.has(space)) return BAD;
  close(W, false, false);
  const s = state(W), source = m.resourceTabs().find(t => t.id === m.activeId() && t.space === space && !t.internal);
  // the tab's own webPreferences: "Open as tab" adopts this view as it is
  const view = new (require('electron').WebContentsView)({ webPreferences: { ...W.viewPrefs, ...tabs.tabPrefs(W.profile),
    session: source && !require('./local-file-session').isSession(source.wc.session) ? source.wc.session : m.spaces.sessionFor(space), sandbox: true, contextIsolation: true, nodeIntegration: false, disableHtmlFullscreenWindowResize: true } });
  view.setBorderRadius(14); view.setBackgroundColor('#ffffff'); profiles.tag(view.webContents, W.profile);
  const wc = view.webContents;
  const off = require('./blocker').watch(W.profile, null, wc); require('./safe-browsing').watch(W.profile, wc);
  s.peek = { view, url, space, off };
  W.win.contentView.addChildView(view);
  const guard = (e, legacy) => { if (!rules.webUrl(e.url || legacy)) e.preventDefault(); };
  wc.on('will-navigate', guard); wc.on('will-redirect', guard);
  let gestureAt = 0;
  const gesture = (_e, input) => { if (['mouseDown', 'keyDown', 'rawKeyDown', 'touchEnd'].includes(input.type)) gestureAt = Date.now(); };
  wc.on('input-event', gesture);
  wc.setWindowOpenHandler(({ url }) => {
    if (rules.webUrl(url) && Date.now() - gestureAt <= 5000) { gestureAt = 0; close(W); openLink(m, url, { space }).catch(() => {}); }
    return { action: 'deny' };
  });
  const escape = (e, input) => { if (input.key === 'Escape' && input.type === 'keyDown') { e.preventDefault(); close(W); } };
  wc.on('before-input-event', escape);
  const navigated = (_e, u) => { if (s.peek?.view === view && rules.webUrl(u)) { s.peek.url = u; s.info.url = u; paint(W); } };
  wc.on('did-navigate', navigated);
  s.peek.cleanup = () => { wc.removeListener('input-event', gesture); wc.removeListener('will-navigate', guard); wc.removeListener('will-redirect', guard); wc.removeListener('before-input-event', escape); wc.removeListener('did-navigate', navigated); };
  show(W, 'peek', { url });
  wc.loadURL(url).catch(() => {});
  if (W.win.isFocused()) wc.focus();
  return { ok: true };
}
function promote(W) {
  const p = state(W).peek;
  if (!p) return { ok: false, error: 'no-page' };
  // The preview itself becomes the tab, retaining its session, scroll and navigation history.
  motion.cancel(p.view); motion.cancel(state(W).chrome);
  const view = p.view; p.cleanup?.(); p.off?.(); state(W).peek = null; close(W, false);
  const id = W.tabs.create({ url: p.url, space: p.space, view });
  view.setBorderRadius(0);
  return { ok: true, id };
}
async function capture(W, id) {
  if (W.profile.incognito) return;
  const s = state(W), t = W.tabs.resourceTabs().find(t => t.id === id);
  if (!t || t.internal || t.isHome || !rules.webUrl(t.url) || s.captures.has(id)) return;
  const generation = s.generation.get(id) || 0, wc = t.wc;
  s.captures.add(id);
  try {
    const image = await wc.capturePage();
    if (states.get(W) !== s || wc.isDestroyed() || W.tabs.wcOf(id) !== wc || generation !== (s.generation.get(id) || 0) || image.isEmpty()) return;
    const bytes = image.resize({ width: 256, height: 148, quality: 'good' }).toJPEG(65);
    if (bytes.length > 96 * 1024) return;
    s.cache.delete(id); s.cache.set(id, 'data:image/jpeg;base64,' + bytes.toString('base64'));
    while (s.cache.size > 40) s.cache.delete(s.cache.keys().next().value);
  } catch {} finally { s.captures.delete(id); }
}
function hover(W, id, rect, sender) {
  const s = state(W), t = W.tabs.resourceTabs().find(t => t.id === id);
  if (W.profile.incognito || !t || s.peek || !rect || !['x', 'y', 'width', 'height'].every(k => Number.isFinite(rect[k]) && Math.abs(rect[k]) <= 20000) || rect.width < 0 || rect.height < 0) return BAD;
  const rail = sender === W.tabRail?.webContents, view = rail ? W.tabRail : W.shellView, b = view.getBounds();
  clearTimeout(s.hoverTimer); const token = ++s.hover;
  s.hoverTimer = setTimeout(() => {
    if (token !== s.hover || !W.tabs.has(id) || W.win.isDestroyed() || s.peek) return;
    show(W, 'hover', { id, title: t.title, domain: rules.webUrl(t.url) ? new URL(t.url).hostname : t.url,
      image: s.cache.get(id) || null, rect: rail ? { x: b.x + b.width + 8, y: b.y + rect.y - rect.height - 8, width: 0, height: rect.height } : { ...rect, x: b.x + rect.x, y: b.y + rect.y } });
  }, 500);
  return { ok: true };
}
function hideHover(W) {
  const s = state(W); clearTimeout(s.hoverTimer); s.hover++;
  if (s.mode === 'hover') close(W, false);
  return { ok: true };
}
function advance(gesture, dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) < Math.abs(dy) * 1.2) return 0;
  gesture.distance = Math.max(-THRESHOLD, Math.min(THRESHOLD, gesture.distance + dx));
  return Math.abs(gesture.distance) / THRESHOLD;
}
const swipeDefault = value => !/^(0|false|no)$/i.test(String(value));
function swipeEnabled(P) {
  if (!settings.of(P).get('navigation').swipe) return false;
  if (process.platform !== 'darwin' || context?.isTest) return true;
  return swipeDefault(require('electron').systemPreferences.getUserDefault('AppleEnableSwipeNavigateWithScrolls', 'string'));
}
function wheel(W, id, input) {
  const s = state(W), wc = W.tabs.wcOf(id);
  if (!wc || id !== W.tabs.activeId() || s.peek || !swipeEnabled(W.profile) || input.modifiers?.some(m => ['control', 'meta', 'alt'].includes(m))) return;
  const dx = input.deltaX, dy = input.deltaY || 0;
  if (!Number.isFinite(dx) || Math.abs(dx) < 1 || Math.abs(dx) <= Math.abs(dy) * 1.2) return;
  if (!s.swipe || s.swipe.id !== id) s.swipe = { id, distance: 0, allowed: input.allowed === true };
  const gesture = s.swipe;
  if (input.allowed !== true) gesture.allowed = false;
  applyWheel(W, gesture, dx, dy);
  clearTimeout(s.swipeTimer);
  s.swipeTimer = setTimeout(() => finishSwipe(W, gesture), 180);
}
function applyWheel(W, gesture, dx, dy) {
  if (!gesture.allowed) return;
  const progress = advance(gesture, dx, dy), direction = gesture.distance > 0 ? 'back' : 'forward';
  const t = W.tabs.list().tabs.find(t => t.id === gesture.id);
  if (progress && t?.[direction === 'back' ? 'canGoBack' : 'canGoForward']) show(W, 'swipe', { direction, progress });
}
function finishSwipe(W, gesture) {
  const s = state(W);
  if (s.swipe !== gesture) return;
  const navigate = gesture.allowed && Math.abs(gesture.distance) >= THRESHOLD && gesture.id === W.tabs.activeId();
  close(W, false);
  if (navigate) W.tabs[gesture.distance > 0 ? 'back' : 'forward'](gesture.id);
}
function popup(W, id, url, disposition) {
  const m = W.tabs, space = m.spaceOf(id), shift = state(W).gestures.get(m.wcOf(id));
  if (shift?.() && disposition === 'new-window') { peekLink(m, url, space); return true; }
  // rules route links a page opens in a new tab; a scripted pop-up (OAuth, payments) keeps its opener
  if (disposition !== 'new-window' && matching(m, url)) { openLink(m, url, { space, activate: disposition !== 'background-tab' }).catch(() => {}); return true; }
  return false;
}
function watch(W, id, wc) {
  let shiftDown = false, timer = null, disposed = false;
  const keys = (_e, i) => { shiftDown = i.key === 'Shift' ? i.type !== 'keyUp' : i.shift === true; };
  const inject = () => {
    if (!rules.webUrl(wc.getURL())) return;
    wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: '(' + require('./navigation-page').install.toString() + ')()' }]).catch(() => {});
  };
  const drain = async () => {
    timer = null;
    if (disposed || wc.isDestroyed() || W.tabs.activeId() !== id) return;
    try {
      const queue = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: 'globalThis.__epochNavigation ? globalThis.__epochNavigation.take() : []' }]);
      if (disposed || W.tabs.wcOf(id) !== wc || W.tabs.activeId() !== id || !Array.isArray(queue)) return;
      for (const input of queue.slice(0, 32)) {
        if (input?.kind === 'peek' && rules.webUrl(input.url)) peekLink(W.tabs, input.url, W.tabs.spaceOf(id));
        else if (input?.kind === 'wheel') wheel(W, id, input);
      }
    } catch {}
  };
  const input = (_e, i) => {
    if (['mouseUp', 'mouseWheel', 'gestureScrollUpdate', 'gestureScrollEnd'].includes(i.type) && !timer) timer = setTimeout(drain, 20);
  };
  state(W).gestures.set(wc, () => shiftDown);
  const blur = () => { shiftDown = false; }; // a Shift released elsewhere never leaves Peek armed
  wc.on('blur', blur); wc.on('before-input-event', keys); wc.on('input-event', input); wc.on('dom-ready', inject);
  inject();
  const navigated = (_e, _url, inPlace, main) => {
    if ((_e?.isMainFrame ?? main) === false || (_e?.isSameDocument ?? inPlace)) return;
    const s = state(W); s.cache.delete(id); s.generation.set(id, (s.generation.get(id) || 0) + 1);
  };
  wc.on('did-start-navigation', navigated);
  const loaded = () => { if (W.tabs.activeId() === id) capture(W, id); };
  wc.on('did-stop-loading', loaded);
  const gone = () => { const s = state(W); s.cache.delete(id); s.generation.delete(id); clearTimeout(timer); };
  wc.once('destroyed', gone);
  return { dispose: () => {
    disposed = true; wc.removeListener('blur', blur); wc.removeListener('before-input-event', keys); wc.removeListener('input-event', input); wc.removeListener('dom-ready', inject);
    wc.removeListener('did-start-navigation', navigated); wc.removeListener('did-stop-loading', loaded); wc.removeListener('destroyed', gone); gone();
  } };
}
function changed(W) {
  const s = states.get(W);
  if (!s) return;
  if (s.mode === 'peek' || s.mode === 'swipe') close(W, false);
  hideHover(W);
}
function dispose(W) {
  close(W, false, false);
  const s = states.get(W);
  if (s?.chrome && !s.chrome.webContents.isDestroyed()) s.chrome.webContents.close();
  s?.cache.clear(); states.delete(W);
}
function register(c) {
  context = c;
  c.handle('navigation:close', (_p, { W }) => { close(W); return { ok: true }; });
  c.handle('tabs:unroute', ({ token }, { W }) => typeof token === 'string' && /^[a-f0-9]{16}$/.test(token) ? unroute(W, token) : BAD); // §192
  c.handle('navigation:promote', (_p, { W }) => promote(W));
  c.handle('navigation:hover', ({ id, rect }, { W, sender }) => Number.isInteger(id) && id > 0 ? hover(W, id, rect, sender) : BAD);
  c.handle('navigation:hide-hover', (_p, { W }) => hideHover(W));
  c.handle('archived:list', ({ text = '' }, { profile }) => typeof text === 'string' && text.length <= 200 ? { ok: true, items: archives.of(profile).search(text, 500) } : BAD);
  c.handle('archived:reopen', ({ id }, { W, profile }) => {
    if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) return BAD;
    const tab = archives.of(profile).reopen(W.tabs, id);
    return tab == null ? { ok: false, error: 'not-found' } : { ok: true, id: tab };
  });
  const timer = setInterval(() => {
    for (const m of tabs.allManagers()) {
      if (!m.profile || m.profile.incognito) continue;
      const W = windowFor(m), busy = new Set(require('./takeover').list(m.profile).flatMap(t => t.tabs || []));
      for (const id of W?.agentTabs || []) busy.add(id);
      try { archives.tick(m, Date.now(), busy); } catch (e) { process.stderr.write(`archive failed: ${e.code || 'error'}\n`); }
    }
  }, 60000); timer.unref();
  c.app.once('before-quit', () => clearInterval(timer));
}
module.exports = { register, openLink, unroute, _routes: routes, external, externalUrls, matching, peekLink, promote, close, layout, raise, capture, hover, hideHover, wheel, advance, swipeDefault, finishSwipe, popup, watch, changed, dispose, state, THRESHOLD };
