// The window owns its presentation. Capture belongs to the current source and subscription.
'use strict';
const { app, BaseWindow, WebContentsView, ipcMain, powerMonitor, screen, systemPreferences } = require('electron');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { media } = require('./permissions');
const { senderPage } = require('./internal-pages');
const playback = require('./media-state');
const states = new Map(), helpers = new Map(), screens = new Map(), grants = new WeakMap();
const captures = new WeakMap(), automatic = new Map();
const { DEFAULTS, placementOn } = require('./visualizer-settings');
const settingsStore = require('./settings-store');
const FADE = 5000;
const settings = W => settingsStore.of(W.profile).get('visualizer') || DEFAULTS;
const reduced = () => context.visualizerReduceMotion ?? systemPreferences.getAnimationSettings().prefersReducedMotion;
const enabled = (W, mode) => placementOn(settings(W), mode, reduced());
const subscribers = function* () { yield* states.values(); yield* automatic.values(); };
const currentState = s => (s.automatic ? automatic : states).get(s.W) === s;
const visible = W => !W.win.isDestroyed() && !W.vizHidden && (context.isTest || W.win.isVisible()) && !W.win.isMinimized();
const policy = (W, mode) => ({
  mode, quality: mode !== 'full' && powerMonitor.isOnBatteryPower() ? 'tile' : mode,
  calm: reduced(), settings: settings(W)
});

function deliver(s, packet) {
  if (s.screen && !s.screen.isDestroyed()) s.screen.send('viz:screen-frame', packet);
}
function updateAnalysis(source) {
  const owner = captures.get(source)?.owner;
  if (!owner?.helper || owner.helper.isDestroyed()) return;
  const full = [...subscribers()].some(s => s.source === source && s.rate && (!s.automatic || s.home));
  if (owner.full === full) return;
  owner.full = full;
  owner.helper.send('viz:analysis', full);
}

const playing = new Map(), privateConsent = new WeakSet();
let order = 0, context, suspended = false, locked = false;
const captureAllowed = () => !suspended && !locked;
const designs = 'constellation glyph-rain ink kaleidoscope liquid-metal orbit topography tunnel vinyl'.split(' ');
const url = name => pathToFileURL(join(__dirname, 'pages', name + '.html')).href;

function view(session, backgroundThrottling = false) {
  const result = new WebContentsView({ webPreferences: {
    session, preload: join(__dirname, 'pages/preload-visualizer.js'),
    sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling
  } });
  const wc = result.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', event => event.preventDefault());
  return result;
}
function isListener(wc) {
  return helpers.has(wc) && wc.getURL() === url('visualizer/listener');
}
function allowCapture(wc, details) {
  if (context?.isTest) context.visualizerPermissionProbe?.(wc, details);
  const grant = grants.get(wc);
  if (!grant || grant.until < Date.now() || wc.getURL() !== grant.url || details.isMainFrame === false ||
      (details.requestingUrl != null && details.requestingUrl !== grant.url) || !isListener(grant.helper)) return false;
  grants.delete(wc);
  return true;
}
function release(s, retry = false) {
  const wc = s.helper, source = s.source;
  s.helper = null;
  s.helperView = null;
  s.tap?.stop();
  s.tap = null;
  if (wc) {
    helpers.delete(wc);
    media.disarmMic(wc);
    if (grants.get(source)?.helper === wc) grants.delete(source);
    const diverted = source && !s.fallback;
    const destroyed = async () => {
      if (!source) return;
      if (diverted && !source.isDestroyed()) {
        // Let the source's audio-state notification settle after Chromium removes diversion.
        await new Promise(resolve => setTimeout(resolve, 150));
        const record = playing.get(source);
        const state = await playback.reconcile(source);
        if (record && playing.get(source) === record && !state?.playing) {
          playing.delete(source);
          refreshPlayback();
        }
      }
      captures.delete(source);
      if (retry && currentState(s) && s.source === source) start(s, true);
      for (const subscriber of subscribers()) {
        if (subscriber.source !== source || subscriber === s || subscriber.helper || !subscriber.rate) continue;
        subscriber.lastFrame = 0;
        deliver(subscriber, null);
        start(subscriber);
      }
      if (!retry && s.waitingSource === source && s.source === source) start(s);
    };
    if (wc.isDestroyed()) queueMicrotask(destroyed);
    else { wc.once('destroyed', destroyed); wc.close(); }
  }
  s.lastFrame = 0;
  if (!s.fading) deliver(s, null);
}
function close(W, focus = true) {
  const s = states.get(W);
  if (!s) return false;
  states.delete(W);
  s.prompt?.abort();
  s.unwatch?.();
  release(s);
  if (s.screen) {
    screens.delete(s.screen);
    if (!W.win.isDestroyed()) W.win.contentView.removeChildView(s.view);
    if (!s.screen.isDestroyed()) s.screen.close();
    if (s.panel && !s.panel.isDestroyed()) {
      s.panel.contentView.removeChildView(s.view);
      s.panel.destroy();
    }
  }
  clearTimeout(s.fadeTimer);
  sync(W);
  if (focus && !s.panel && !W.win.isDestroyed()) W.tabs.wcOf(W.tabs.activeId())?.focus();
  return true;
}
function raise(W) {
  const s = states.get(W);
  if (!s?.view || s.panel) return;
  const [width, height] = W.win.getContentSize();
  s.view.setBounds({ x: 0, y: 0, width, height });
  W.win.contentView.addChildView(s.view);
}
function choose(s) {
  if (s.pin) return s.pin;
  let best;
  for (const record of playing.values()) {
    const sameScope = s.W.profile.incognito ? record.W === s.W : record.W.profile === s.W.profile;
    if (sameScope && (!best || record.order > best.order)) best = record;
  }
  return best?.wc;
}
function refresh(s) {
  if (s.mic || s.panel) return;
  const source = choose(s);
  if (source === s.source) return;
  release(s);
  s.source = source;
  if (s.rate && source) start(s);
}
function watch(W, id, wc) {
  const stop = playback.observe(wc, ({ playing: active, paused }) => {
    if (active && /^https?:/.test(wc.getURL()) && !playing.has(wc)) playing.set(wc, { W, wc, id, order: ++order });
    // Diversion makes Web Audio-only pages appear inaudible to Chromium.
    if (!active && (paused || !captures.get(wc)?.diverted)) playing.delete(wc);
    refreshPlayback();
  });
  const changed = (event, _url, inPage, mainFrame) => {
    if (event?.isSameDocument ?? inPage) return;
    if ((event?.isMainFrame ?? mainFrame) === false) return;
    playing.delete(wc);
    for (const s of states.values()) {
      if (s.source === wc || (!s.panel && s.W === W && W.tabs.wcOf(W.tabs.activeId()) === wc)) close(s.W);
    }
    refreshPlayback();
  };
  const dispose = () => {
    const mini = states.get(W);
    if (mini?.panel && mini.tabId === id && !W.tabs.has(id)) close(W, false);
    stop();
    changed();
    wc.removeListener('did-start-navigation', changed);
  };
  wc.on('did-start-navigation', changed);
  return dispose;
}
function muteChanged(W) {
  for (const s of subscribers()) if (s.source && s.helper && s.W.profile === W.profile) {
    const muted = s.source.isAudioMuted();
    if (muted !== s.muted) {
      s.muted = muted;
      if (!s.helper.isDestroyed()) s.helper.send('viz:mute', muted);
    }
  }
}
async function start(s, fallback = false) {
  if (!currentState(s) || s.helper || !s.rate || (!s.mic && !s.source) || s.source?.isDestroyed()) return;
  // A page must never be diverted to two independent playback elements.
  if (s.source && captures.has(s.source)) { s.waitingSource = s.source; return; }
  s.waitingSource = null;
  s.helperView = view(s.source?.session || s.screen.session);
  const wc = s.helper = s.helperView.webContents;
  const current = () => currentState(s) && s.helper === wc && !wc.isDestroyed();
  helpers.set(wc, s);
  if (s.source) captures.set(s.source, { diverted: !fallback, owner: s });
  s.fallback = fallback;
  wc.once('render-process-gone', () => { if (current()) s.automatic ? release(s) : close(s.W); });
  try {
    await wc.loadURL(url('visualizer/listener'));
    if (!current()) return;
    if (s.mic) {
      const arm = await media.armMic(wc);
      if (!current()) return;
      if (!arm.ok) return release(s);
    }
    s.muted = s.source?.isAudioMuted() ?? true;
    if (context.isTest && !context.visualizerFixture) return release(s);
    const fixture = context.isTest && (s.mic || context.visualizerFixture === true);
    s.full = !s.automatic || !!s.home;
    wc.send('viz:config', { mic: s.mic, muted: s.muted, fixture, fallback, full: s.full });
    updateAnalysis(s.source);
    if (fallback) {
      const tap = s.tap = require('./tab-audio').create({
        wc: s.source, streaming: true, onChunk() {},
        onPCM: (bytes, rate) => { if (current()) wc.send('viz:pcm', { bytes: Uint8Array.from(bytes), rate }); },
        onStop: () => { if (current()) s.tap = null; }
      });
      if (await tap.start() === false) tap.stop();
    }
  } catch {
    if (!current()) return;
    release(s, !fallback && !s.mic);
  }
}
async function open(W, { mic = false, design = settings(W).design, tabId } = {}) {
  close(W, false);
  const pin = tabId == null ? null : W.tabs.wcOf(tabId);
  if (tabId != null && (!pin || !/^https?:/.test(pin.getURL()))) return;
  const s = { W, mic, pin, rate: 0, requestedRate: 0, tabId: W.tabs.activeId() };
  states.set(W, s);
  try {
    const page = W.tabs.wcOf(W.tabs.activeId());
    if (page) s.unwatch = require('./tab-audio').watchDocument(page, () => { if (states.get(W) === s) close(W); });
    if (mic && W.profile.incognito && !privateConsent.has(W)) {
      s.prompt = new AbortController();
      const choice = await context.promptInWindow(W, {
        kind: 'action', origin: 'Visualizer', text: 'Use the microphone in this private window?',
        choices: [{ id: 'yes', label: 'Allow' }, { id: 'no', label: 'Cancel' }], safe: 'no'
      }, { signal: s.prompt.signal });
      s.prompt = null;
      if (states.get(W) !== s) return;
      if (choice !== 'yes') return close(W);
      privateConsent.add(W);
    }
    const v = s.view = view(W.shellView.webContents.session, !context.isTest);
    const wc = s.screen = v.webContents;
    screens.set(wc, s);
    refresh(s);
    raise(W);
    sync(W);
    wc.on('before-input-event', (event, key) => input(W, event, key));
    wc.once('render-process-gone', () => { if (states.get(W) === s) close(W); });
    await wc.loadURL(url('visualizer') + '?design=' + encodeURIComponent(design) + (context.visualizerFixture ? '&fixture=1' : ''));
    if (states.get(W) === s) {
      configure(s);
      if (!s.panel) wc.focus();
    }
  } catch { if (states.get(W) === s) close(W); }
}
function toggle(W) {
  if (!close(W)) return open(W);
}
function due(s, key, rate, now) {
  const step = 1000 / rate;
  const next = s[key] || now;
  if (now + 1 < next) return false;
  s[key] = Math.max(next + step, now + 1);
  return true;
}

function configure(s) {
  if (s.screen && !s.screen.isDestroyed()) s.screen.send('viz:policy', policy(s.W, s.panel ? 'mini' : 'full'));
}

function pulse(W, value) {
  for (const v of [W.shellView, W.tabRail]) {
    if (v && !v.webContents.isDestroyed()) v.webContents.send('viz:bar', value);
  }
}

const homeURL = () => url('visualizer') + '?mode=home' + (context.isTest ? '&fixture=1' : '');
function homeFrame(s, value) {
  const frame = s.home?.frames.find(f => f.url === homeURL());
  if (!frame) return;
  const initial = frame !== s.lastHomeFrame;
  if (initial && !value.policy) value = { ...value, policy: policy(s.W, 'home') };
  if (value.audio) {
    const { waveform, spectrum } = value.audio;
    value = { ...value, audio: { ...value.audio, waveform: Array.from(waveform), spectrum: Array.from(spectrum) } };
  }
  frame.executeJavaScript('window.dotVizHome?.(' + JSON.stringify(value) + ')').then(ready => {
    if (initial && ready && !frame.detached && s.home === frame.parent) s.lastHomeFrame = frame;
  }).catch(() => {});
}
function homeDocument(wc) {
  if (!wc || wc.isDestroyed()) return null;
  const frame = wc.mainFrame, base = frame.url.split(/[?#]/)[0];
  return base === url('start') || base === pathToFileURL(require('./paths').HOME_FILE).href ? frame : null;
}
function allowsHomeFrame(wc, event, target) {
  if (!context || event.isMainFrame !== false || target !== homeURL()) return false;
  const frame = homeDocument(wc);
  return !!frame && [...automatic.values()].some(s => s.home === frame);
}
function removeHome(s) {
  if (!s.home) return;
  clearTimeout(s.homeFade);
  if (!s.home.detached) s.home.executeJavaScript("document.getElementById('dot-viz-home')?.remove()").catch(() => {});
  s.home = null;
  s.lastHomeFrame = null;
  s.homeFade = null;
}

function sync(W, snapshot) {
  if (snapshot) W.vizTabs = snapshot;
  const s = automatic.get(W);
  if (s) {
    const full = states.get(W);
    const showing = visible(W) && !W.vizOccluded && (!full?.view || full.panel) && !W.welcomeModal && !W.feedbackModal;
    const source = showing && captureAllowed() && (!context.isTest || context.visualizerFixture === true) ? choose(s) : null;
    const record = playing.get(source);
    const stripState = record?.W === W && W.vizTabs;
    const tab = stripState?.tabs?.find(t => t.id === record.id && !t.homeItem &&
      (t.pinned || !stripState.groups.some(g => g.id === t.group && g.collapsed)));
    const strip = showing && (W.tabRail?.getVisible()
      ? W.tabRail.getBounds().width > 4
      : W.shellView.getVisible() && W.shellView.getBounds().height > 4);
    const bar = tab && strip && W.tabs.fullscreenId() == null && enabled(W, 'bar') ? tab.id : null;
    const id = W.tabs.activeId();
    const home = showing && !W.ghostsOpen && !W.pageOnly && W.tabs.viewOf(id)?.getVisible() &&
      enabled(W, 'home') && homeDocument(W.tabs.wcOf(id));
    if (s.bar != null && s.bar !== bar) {
      s.barFading = !source && showing && enabled(W, 'bar');
      pulse(W, { fade: s.barFading });
    }
    if (s.barFading && (!showing || !enabled(W, 'bar') || source)) {
      s.barFading = false;
      pulse(W, {});
    }
    if (s.bar !== bar) {
      s.bar = bar;
      s.barFrame = 0;
      s.beatCount = 0;
      s.beat = false;
    }
    if (s.home && home !== s.home) removeHome(s);
    if (home && source) {
      clearTimeout(s.homeFade);
      s.homeFade = null;
      if (!s.home) {
        s.home = home;
        s.homeFrame = 0;
        home.executeJavaScript(`(() => {
          const id = 'dot-viz-home';
          if (document.getElementById(id)) return;
          const frame = document.createElement('iframe');
          frame.id = id;
          frame.src = ${JSON.stringify(homeURL())};
          frame.setAttribute('aria-hidden', 'true');
          frame.tabIndex = -1;
          frame.inert = true;
          Object.assign(frame.style, { position: 'fixed', inset: '0', width: '100%', height: '100%',
            border: '0', pointerEvents: 'none', zIndex: location.pathname.endsWith('/start.html') ? '40' : '1' });
          document.body.append(frame);
        })()`).catch(() => {});
      }
      homeFrame(s, { policy: policy(W, 'home'), active: true });
    } else if (s.home && !s.homeFade) {
      homeFrame(s, { active: false });
      s.homeFade = setTimeout(() => removeHome(s), FADE);
    }
    if (source !== s.source) {
      release(s);
      s.source = source;
      s.failed = false;
    }
    s.rate = source ? (home ? 30 : bar != null ? 20 : 0) : 0;
    if (!s.rate && s.helper) release(s);
    if (s.rate && !s.failed) start(s);
    updateAnalysis(source);
  }
  const sScreen = states.get(W);
  if (!sScreen) return;
  if (sScreen.panel) {
    if (!W.tabs.has(sScreen.tabId) || !enabled(W, 'mini')) { close(W, false); return; }
    const source = choose(sScreen);
    if (playing.has(source)) {
      if (source !== sScreen.source || sScreen.fading) {
        sScreen.fading = false;
        clearTimeout(sScreen.fadeTimer);
        deliver(sScreen, { active: true });
        release(sScreen);
        sScreen.source = source;
      }
    } else if (!sScreen.fading) {
      sScreen.fading = true;
      deliver(sScreen, { active: false });
      sScreen.fadeTimer = setTimeout(() => close(W, false), FADE);
    }
  }
  syncRate(sScreen);
}

function syncRate(s) {
  if (!currentState(s)) return;
  const { W, panel, view } = s;
  const showing = panel ? !panel.isDestroyed() && (panel.isVisible() || s.testPanelVisible)
    : visible(W) && !W.vizOccluded && !W.welcomeModal && !W.feedbackModal &&
      view?.getVisible() && W.win.contentView.children.includes(view);
  s.rate = captureAllowed() && showing && !s.fading ? s.requestedRate : 0;
  if (s.rate) start(s);
  else if (s.helper) release(s);
  updateAnalysis(s.source);
}

function refreshPlayback() {
  for (const s of states.values()) refresh(s);
  for (const W of automatic.keys()) sync(W);
}

function bind(W) {
  const s = { W, automatic: true, rate: 0 };
  automatic.set(W, s);
  const win = W.win;
  const stop = settingsStore.of(W.profile).onChange(key => {
    if (key !== 'visualizer') return;
    sync(W);
    const screen = states.get(W);
    if (screen) configure(screen);
  });
  for (const event of ['show', 'restore', 'focus']) win.on(event, () => {
    W.vizHidden = false;
    sync(W);
    const screen = states.get(W);
    if (screen) configure(screen);
  });
  for (const event of ['hide', 'minimize']) win.on(event, () => {
    W.vizHidden = true;
    depart(W);
  });
  win.on('blur', () => depart(W));
  win.once('closed', () => {
    stop();
    automatic.delete(W);
    removeHome(s);
    release(s);
    close(W, false);
  });
}

function placeMini(W, panel) {
  if (panel.isDestroyed() || W.win.isDestroyed()) return;
  const area = screen.getDisplayMatching(W.win.getBounds()).workArea;
  const { width, height } = panel.getBounds();
  const margin = 16;
  panel.setBounds({ x: Math.max(area.x, area.x + area.width - width - margin),
    y: Math.max(area.y, area.y + area.height - height - margin), width, height });
}

function depart(W) {
  const s = states.get(W);
  if (s && !s.panel) {
    if (!s.view || s.mic || !enabled(W, 'mini')) close(W, false);
    else {
      for (const other of states.values()) if (other.panel) close(other.W, false);
      const panel = new BaseWindow({ type: 'panel', show: false, focusable: false,
        frame: false, width: 320, height: 180, alwaysOnTop: true, resizable: false,
        acceptFirstMouse: true, skipTaskbar: true });
      s.panel = panel;
      s.testPanelVisible = context.isTest;
      placeMini(W, panel);
      for (const event of ['show', 'hide']) panel.on(event, () => syncRate(s));
      W.win.contentView.removeChildView(s.view);
      panel.contentView.addChildView(s.view);
      s.view.setBounds({ x: 0, y: 0, width: 320, height: 180 });
      panel.on('closed', () => { if (s.panel === panel) close(W, false); });
      configure(s);
      if (!context.isTest) {
        panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        panel.showInactive();
      }
    }
  }
  sync(W);
}

function restore(s) {
  const { W, panel } = s;
  if (!panel) return;
  if (W.win.isDestroyed() || !W.tabs.has(s.tabId)) { close(W, false); return; }
  W.tabs.activate(s.tabId);
  panel.contentView.removeChildView(s.view);
  s.panel = null;
  panel.destroy();
  clearTimeout(s.fadeTimer);
  s.fading = false;
  deliver(s, null);
  refresh(s);
  if (!context.isTest) {
    if (W.win.isMinimized()) W.win.restore();
    W.win.show();
    W.win.focus();
  }
  raise(W);
  configure(s);
  sync(W);
  s.screen.focus();
}

function refreshPolicy() {
  for (const W of automatic.keys()) sync(W);
  for (const s of states.values()) configure(s);
}

function register(ctx) {
  context = ctx;
  ipcMain.on('viz:visibility', (event, hidden) => {
    if (ctx.isTest || typeof hidden !== 'boolean' || senderPage(event) !== 'shell/index.html') return;
    const W = ctx.windows().find(W => W.shellView.webContents === event.sender);
    if (!W) return;
    W.vizOccluded = hidden;
    sync(W);
  });
  ctx.handle('visualizer:open', ({ command }, { W }) => {
    const match = typeof command === 'string' && /^\/visualize(?: (mic))?(?: ([a-z-]+))?$/.exec(command);
    if (!match || (match[2] && !designs.includes(match[2]))) return { ok: false, error: 'bad-input' };
    const mic = !!match[1], id = W.tabs.activeId();
    const tabId = !mic && /^https?:/.test(W.tabs.wcOf(id)?.getURL()) ? id : undefined;
    open(W, { mic, design: match[2], tabId });
    return { ok: true };
  });
  function channel(name, registry, page, fn) {
    ipcMain.on('viz:' + name, (event, value) => {
      const s = registry.get(event.sender);
      if (!s || event.senderFrame !== event.sender.mainFrame) return;
      const trusted = page === 'visualizer' ? senderPage(event) === 'pages/visualizer.html' : event.senderFrame?.url === url(page);
      if (trusted) fn(s, value);
    });
  }
  for (const event of ['on-ac', 'on-battery']) powerMonitor.on(event, refreshPolicy);
  powerMonitor.on('suspend', () => { suspended = true; refreshPolicy(); });
  powerMonitor.on('resume', () => { suspended = false; refreshPolicy(); });
  powerMonitor.on('lock-screen', () => { locked = true; refreshPolicy(); });
  powerMonitor.on('unlock-screen', () => { locked = false; refreshPolicy(); });
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(event, () => {
      for (const s of states.values()) if (s.panel) placeMini(s.W, s.panel);
    });
  }
  if (process.platform === 'darwin') {
    const notification = systemPreferences.subscribeWorkspaceNotification(
      'NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification', refreshPolicy);
    app.once('will-quit', () => systemPreferences.unsubscribeWorkspaceNotification(notification));
  }
  channel('subscribe', screens, 'visualizer', (s, rate) => {
    if (![0, 20, 30, 60].includes(rate)) return;
    s.requestedRate = rate;
    syncRate(s);
  });
  channel('close', screens, 'visualizer', s => close(s.W));
  channel('restore', screens, 'visualizer', restore);
  ipcMain.handle('viz:capture-id', event => {
    const wc = event.sender, s = helpers.get(wc);
    if (!s || !currentState(s) || !isListener(wc) || event.senderFrame !== wc.mainFrame ||
        s.mic || s.fallback || s.requested === wc || !s.source || s.source.isDestroyed() ||
        (context.isTest && context.visualizerFixture !== 'native')) return;
    s.requested = wc;
    const id = s.source.getMediaSourceId(wc);
    if (!id) return;
    const source = s.source, grant = { helper: wc, url: source.getURL(), until: Date.now() + 2000 };
    grants.set(source, grant);
    setTimeout(() => { if (grants.get(source) === grant) grants.delete(source); }, 2000).unref();
    return id;
  });
  channel('status', helpers, 'visualizer/listener', (s, status) => {
    if (status === 'live' && s.source) {
      s.muted = s.source.isAudioMuted();
      s.helper.send('viz:mute', s.muted);
    }
    if (status === 'live' && s.mic) {
      media.disarmMic(s.helper);
      s.screen.send('viz:screen-frame', { mic: true });
    }
    if (status !== 'failed') return;
    if (s.automatic && s.fallback) s.failed = true;
    release(s, !s.fallback && !s.mic);
  });
  channel('frame', helpers, 'visualizer/listener', (s, audio) => {
    if (context.isTest) s.testAudio = audio;
    const cheap = typeof audio?.beat === 'boolean' && Number.isFinite(audio.level) && !audio.events;
    if (!cheap && (!audio?.events || audio.waveform?.length !== 2048 || audio.spectrum?.length !== 128)) return;
    const now = performance.now();
    for (const subscriber of subscribers()) {
      if (subscriber !== s && (!s.source || subscriber.source !== s.source || subscriber.helper)) continue;
      if (subscriber.automatic) {
        if (subscriber.bar != null) {
          subscriber.beat ||= cheap ? audio.beat : subscriber.beatCount !== audio.events.beat;
          if (!cheap) subscriber.beatCount = audio.events.beat;
          if (due(subscriber, 'barFrame', 20, now)) {
            pulse(subscriber.W, { id: subscriber.bar, level: audio.level, beat: subscriber.beat });
            subscriber.beat = false;
          }
        }
        if (!cheap && subscriber.rate === 30 && subscriber.home && due(subscriber, 'homeFrame', 30, now)) homeFrame(subscriber, { audio });
      } else if (!cheap && subscriber.rate && due(subscriber, 'lastFrame', subscriber.rate, now)) {
        deliver(subscriber, { audio, mic: s.mic });
      }
    }
  });
}
function input(W, event, key) {
  if (key.type !== 'keyDown') return false;
  const saved = require('./settings-store').of(W.profile).get('shortcuts');
  const id = require('./shortcuts').match({
    key: key.key, code: key.code, metaKey: key.meta, ctrlKey: key.control, altKey: key.alt, shiftKey: key.shift
  }, saved, process.platform);
  if (id === '/visualize') {
    event.preventDefault();
    if (!key.isAutoRepeat) toggle(W);
    return true;
  }
  const s = states.get(W);
  if (key.key === 'Escape' && !s?.panel && (s?.view || s?.prompt)) {
    event.preventDefault();
    close(W);
    return true;
  }
  return false;
}
function testFixture(enabled, permissionProbe, reduceMotion) {
  if (!context?.isTest) return;
  context.visualizerFixture = enabled;
  context.visualizerPermissionProbe = permissionProbe;
  context.visualizerReduceMotion = reduceMotion;
  refreshPolicy();
  return (W, placements = false) => (placements ? automatic : states).get(W);
}
module.exports = { allowsHomeFrame, bind, sync, depart, input, testFixture, register, watch, close, raise, toggle, open, muteChanged, isListener, allowCapture };
