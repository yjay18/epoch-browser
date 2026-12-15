// The window owns its presentation. Capture belongs to the current source and subscription.
'use strict';
const { app, BaseWindow, WebContentsView, ipcMain, powerMonitor, screen, systemPreferences } = require('electron');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { media } = require('./permissions');
const { senderPage } = require('./internal-pages');
const playback = require('./media-state');
const preferences = require('./visualizer-settings');
const lyrics = require('./visualizer-lyrics');
const states = new Map(), helpers = new Map(), screens = new Map(), grants = new WeakMap();
const captures = new WeakMap(), restoring = new WeakMap(), automatic = new Map();
const playbackHelpers = new Set();
const { DEFAULTS, placementOn } = require('./visualizer-settings');
const settingsStore = require('./settings-store');
const FADE = 5000;
const settings = W => settingsStore.of(W.profile).get('visualizer') || DEFAULTS;
const reduced = () => context.visualizerReduceMotion ?? systemPreferences.getAnimationSettings().prefersReducedMotion;
const enabled = (W, mode) => placementOn(settings(W), mode, reduced());
let picture;
const presentations = function* () { yield* states.values(); if (picture) yield picture; };
const pictureFor = wc => !!picture?.panel && picture.pin === wc;
const visualizing = wc => !!wc && Array.from(presentations()).some(s => !s.mic && s.screen && (s.pin || s.source) === wc);
const subscribers = function* () { yield* presentations(); yield* automatic.values(); };
const currentState = s => s.explicit ? picture === s : (s.automatic ? automatic : states).get(s.W) === s;
const visible = W => !W.win.isDestroyed() && !W.vizHidden && (context.isTest || W.win.isVisible()) && !W.win.isMinimized();
function policy(W, mode) {
  // Catalogue ids and timing maps are used only by main. The design, Home
  // and Mini receive the look and the current frame.
  const { lyricRecordings, lyricAligns, lyricOffsets, ...look } = settings(W);
  return { mode, quality: mode !== 'full' && powerMonitor.isOnBatteryPower() ? 'tile' : mode,
    calm: reduced(), settings: look };
}
const clampNum = (v, lo, hi) => Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo;
function displayLatencyOf(W) {
  try {
    const bounds = W?.win && !W.win.isDestroyed() ? W.win.getBounds() : null;
    const d = bounds ? screen.getDisplayMatching(bounds) : screen.getPrimaryDisplay();
    const hz = Number.isFinite(d?.displayFrequency) && d.displayFrequency > 0 ? clampNum(d.displayFrequency, 24, 240) : 60;
    return clampNum(1.5 / hz, 0.006, 0.05);
  } catch { return 0.025; }
}
function computeCompensation(s) {
  const raw = s.rawLatency || { capture: 0, output: 0, base: 0 };
  const capture = clampNum(raw.capture, 0, 0.25);
  const output = clampNum(raw.output, 0, 0.5);
  const base = clampNum(raw.base, 0, 0.2);
  const display = displayLatencyOf(s.W);
  const playback = output + base;
  // Screens hold frames back by `visual`; the lyric clock only shifts by the delay those frames don't cover.
  const visual = clampNum(playback - display, 0, 0.4);
  return {
    capture, output, base, display, visual,
    lyric: clampNum(capture + playback - display - visual, -0.05, 0.45)
  };
}
function applyLatency(owner, raw) {
  const clean = {
    capture: clampNum(raw?.capture, 0, 0.25),
    output: clampNum(raw?.output, 0, 0.5),
    base: clampNum(raw?.base, 0, 0.2)
  };
  for (const subscriber of subscribers()) {
    if (subscriber !== owner && (!owner.source || subscriber.source !== owner.source || subscriber.helper)) continue;
    subscriber.rawLatency = clean;
    const prevVisual = subscriber.compensation?.visual ?? 0;
    subscriber.compensation = computeCompensation(subscriber);
    if (!subscriber.automatic && Math.abs(subscriber.compensation.visual - prevVisual) > 0.002) configure(subscriber);
  }
}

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

const playing = new Map(), privateConsent = new WeakSet(), offered = new WeakSet();
let order = 0, context, suspended = false, locked = false;
const captureAllowed = () => !suspended && !locked;
const designs = 'constellation glyph-rain ink kaleidoscope liquid-metal orbit paradox topography tunnel vinyl'.split(' ');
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
  s.homeFlight = null;
  clearInterval(s.lyricTimer);
  lyrics.invalidate(s);
  s.lyricReady = false;
  s.rawLatency = null;
  s.compensation = null;
  s.helper = null;
  s.helperView = null;
  s.tap?.stop();
  s.tap = null;
  if (wc) {
    helpers.delete(wc);
    media.disarmMic(wc);
    if (grants.get(source)?.helper === wc) grants.delete(source);
    const reservation = captures.get(source);
    const record = playing.get(source);
    const destroyed = () => {
      if (playbackHelpers.delete(wc)) mediaPolicyChanged();
      if (!source || captures.get(source) !== reservation) return;
      captures.delete(source);
      if (reservation?.diverted && record && !source.isDestroyed()) {
        restoring.set(source, reservation);
        setTimeout(async () => {
          const current = () => restoring.get(source) === reservation && !captures.has(source) &&
            playing.get(source) === record && !source.isDestroyed();
          const state = current() && await playback.reconcile(source, { wasPlaying: true, current });
          if (restoring.get(source) !== reservation) return;
          if (current() && state && !state.playing) playing.delete(source);
          restoring.delete(source);
          refreshPlayback();
        }, 150).unref();
      }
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
  return disposePresentation(states.get(W), focus);
}
function disposePresentation(s, focus = false) {
  if (!s || !currentState(s)) return false;
  const { W } = s;
  if (s.explicit) picture = null;
  else states.delete(W);
  s.prompt?.abort();
  s.unwatch?.();
  release(s);
  delete s.lyricBinding;
  if (s.screen) {
    screens.delete(s.screen);
    if (!W.win.isDestroyed() && !s.panel) W.win.contentView.removeChildView(s.view);
    if (!s.screen.isDestroyed()) s.screen.close();
    if (s.panel && !s.panel.isDestroyed()) {
      s.panel.contentView.removeChildView(s.view);
      s.panel.destroy();
    }
  }
  clearTimeout(s.fadeTimer);
  sync(W);
  context?.audioChanged?.(W);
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
  if (!s.automatic) context?.audioChanged?.(s.W);
  if (s.rate && source) start(s);
  configure(s);
}
function watch(W, id, wc) {
  const stop = playback.observe(wc, ({ playing: active, paused }) => {
    if (active && /^https?:/.test(wc.getURL()) && !playing.has(wc)) playing.set(wc, { W, wc, id, order: ++order });
    // Diversion makes Web Audio-only pages appear inaudible to Chromium.
    if (!active && (paused || !(captures.get(wc)?.diverted || restoring.has(wc)))) playing.delete(wc);
    refreshPlayback();
    mediaPolicyChanged();
  });
  const changed = (event, _url, inPage, mainFrame) => {
    if (event?.isSameDocument ?? inPage) return;
    const top = (event?.isMainFrame ?? mainFrame) !== false;
    lyrics.documentChanged(wc, top);
    for (const s of presentations()) if (s.mic || s.pin === wc) lyrics.invalidate(s);
    mediaPolicyChanged();
    if (!top) return;
    offered.delete(wc);
    restoring.delete(wc);
    playing.delete(wc);
    for (const s of presentations()) {
      if (s.pin === wc || s.source === wc || (!s.panel && s.W === W && W.tabs.wcOf(W.tabs.activeId()) === wc)) disposePresentation(s, true);
    }
    refreshPlayback();
  };
  const dispose = () => {
    for (const mini of states.values()) {
      if (mini.panel && (mini.returnWindow || mini.W) === W && mini.tabId === id && !W.tabs.has(id)) close(mini.W, false);
    }
    stop();
    changed();
    wc.removeListener('did-start-navigation', changed);
    wc.removeListener('audio-state-changed', mediaPolicyChanged);
  };
  wc.on('did-start-navigation', changed);
  wc.on('audio-state-changed', mediaPolicyChanged);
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
  // Give playback a chance to recover before automatically diverting it again.
  if (!fallback && !s.pin && restoring.has(s.source)) return;
  // A page must never be diverted to two independent playback elements.
  const owner = captures.get(s.source)?.owner;
  if (owner) {
    s.waitingSource = s.source;
    if (owner.helper && s.lyricBinding && settings(s.W).lyrics && !owner.lyricBinding) release(owner);
    return;
  }
  s.waitingSource = null;
  s.helperView = view(s.source?.session || s.screen.session);
  const wc = s.helper = s.helperView.webContents;
  const current = () => currentState(s) && s.helper === wc && !wc.isDestroyed();
  helpers.set(wc, s);
  if (s.source) {
    restoring.delete(s.source);
    captures.set(s.source, { diverted: !fallback, owner: s });
    if (!fallback) {
      let audible = false;
      playbackHelpers.add(wc);
      wc.on('audio-state-changed', event => {
        if (audible === event.audible) return;
        audible = event.audible;
        for (const mic of presentations()) if (mic.mic) lyrics.invalidate(mic);
        mediaPolicyChanged();
      });
    }
  }
  s.fallback = fallback;
  wc.once('destroyed', () => { if (s.helper === wc) release(s, !fallback && !s.mic); });
  wc.once('render-process-gone', () => { if (current()) s.automatic || s.explicit ? release(s) : close(s.W); });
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
    if (!s.automatic) {
      s.lyricReady = true;
      lyrics.sync(s, context);
      s.lyricTimer = setInterval(() => lyrics.poll(s, context), 250).unref();
    }
    if (fallback) {
      const tap = s.tap = require('./tab-audio').create({
        wc: s.source, streaming: true, analysis: true, onChunk() {},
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
async function open(W, { mic = false, design, tabId, pip = false } = {}) {
  const pin = tabId == null ? null : W.tabs.wcOf(tabId);
  if ((pip || tabId != null) && (!pin || !/^https?:/.test(pin.getURL()))) return;
  close(W, false);
  const s = { W, mic, pin, design: preferences.DESIGNS.includes(design) ? design : settings(W).design, rate: 0, requestedRate: 0, tabId };
  if (pin && !mic) playback.request(pin);
  s.savedDesign = settings(W).design;
  lyrics.bind(s);
  states.set(W, s);
  try {
    const page = !pip && W.tabs.wcOf(W.tabs.activeId());
    if (page) s.unwatch = require('./tab-audio').watchDocument(page, () => { if (currentState(s)) disposePresentation(s, true); });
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
    const v = s.view = view(W.profile.incognito ? require('./incognito').uiSession(W.profile) : W.shellView.webContents.session, !context.isTest);
    const wc = s.screen = v.webContents;
    screens.set(wc, s);
    refresh(s);
    if (pip) floatPicture(s, tabId);
    else raise(W);
    sync(W);
    wc.on('before-input-event', (event, key) => input(W, event, key, wc));
    wc.once('render-process-gone', () => { if (currentState(s)) disposePresentation(s, true); });
    await wc.loadURL(url('visualizer') + '?design=' + encodeURIComponent(s.design) + (pip ? '&mode=mini' : '') + (context.visualizerFixture ? '&fixture=1' : ''));
    if (currentState(s)) {
      configure(s);
      if (!W.profile.incognito) void require('./keys').readyFor(W.profile).then(() => {
        if (currentState(s)) configure(s);
      });
      if (!s.panel) wc.focus();
    }
  } catch { if (currentState(s)) disposePresentation(s, true); }
}
function toggle(W) {
  if (!close(W)) return open(W);
}
function due(s, key, rate, now) {
  const step = 1000 / rate;
  const next = s[key] || now;
  // Match a sample to its nearest presentation slot, rather than dropping it
  // for arriving a few ms early. Skip missed slots after a stall without a burst.
  if (now < next - step / 2) return false;
  s[key] = now >= next + step / 2 ? now + step : next + step;
  return true;
}

function configure(s, saveError = '') {
  if (!s.screen || s.screen.isDestroyed()) return;
  const value = policy(s.W, s.panel ? 'mini' : 'full');
  value.settings = { ...value.settings, design: s.design, lyrics: s.mic ? !!s.micLyrics : value.settings.lyrics };
  value.lyricsAvailable = !s.panel && lyrics.controlsAvailable(s);
  value.canFind = lyrics.canFind(s) && !value.settings.lyrics;
  value.mic = !!s.mic;
  if (value.lyricsAvailable && !s.mic) value.lyricServices = lyrics.services(s.W.profile, !!s.pin);
  if (saveError) value.saveError = saveError;
  value.pipAvailable = pictureTab(s) != null;
  if (!s.compensation && s.rawLatency) s.compensation = computeCompensation(s);
  value.visualDelay = s.compensation?.visual ?? 0;
  s.screen.send('viz:policy', value);
  if (s.explicit && !playing.has(s.pin)) deliver(s, null);
}

function pulse(W, value) {
  for (const v of [W.shellView, W.tabRail]) {
    if (v && !v.webContents.isDestroyed()) v.webContents.send('viz:bar', value);
  }
}

const homeURL = () => url('visualizer') + '?mode=home' + (context.isTest ? '&fixture=1' : '');
function homeFrame(s, value) {
  const home = s.home;
  let frame;
  try { frame = home?.frames.find(f => !f.detached && f.url === homeURL()); }
  catch { return; } // The start page can disappear between paints.
  if (!frame) return;
  // Home uses an asynchronous frame call. Slow paints must not queue a
  // second of stale music. Keep one current sample for the next turn.
  if (value.audio && s.homeFlight?.frame === frame) {
    s.homeFlight.next = { value, at: performance.now() };
    return;
  }
  // Control changes always go through and retire the previous pending sample.
  const flight = s.homeFlight = value.audio ? { frame } : null;
  const initial = frame !== s.lastHomeFrame;
  if (initial && !value.policy) value = { ...value, policy: policy(s.W, 'home') };
  if (value.audio) {
    const { waveform, spectrum, mode, beat, drop, ...audio } = value.audio;
    value = { ...value, audio: { ...audio, spectrum: Array.from(spectrum) } };
  }
  let result;
  try { result = frame.executeJavaScript('window.epochVizHome?.(' + JSON.stringify(value) + ')'); }
  catch { return finish(); }
  result.then(ready => {
    if (!initial || !ready || !flight || s.homeFlight !== flight || frame.detached || s.home !== frame.parent || s.homeFade) return;
    s.lastHomeFrame = frame;
    s.home.executeJavaScript("document.getElementById('epoch-viz-home')?.classList.add('ready', 'playing')").catch(() => {});
  }).then(finish, finish);
  function finish() {
    if (!flight || s.homeFlight !== flight) return;
    s.homeFlight = null;
    const next = flight.next;
    if (next && s.home === home && !s.homeFade && performance.now() - next.at < 100) {
      homeFrame(s, next.value);
    }
  }
}
function homeDocument(wc) {
  if (!wc || wc.isDestroyed()) return null;
  let frame, base;
  // A render frame mid-swap or already disposed throws on access; it is no Home document.
  try { frame = wc.mainFrame; base = frame.url.split(/[?#]/)[0]; } catch { return null; }
  return base === url('start') ? frame : null;
}
function allowsHomeFrame(wc, event, target) {
  if (!context || event.isMainFrame !== false || target !== homeURL()) return false;
  const frame = homeDocument(wc);
  return !!frame && [...automatic.values()].some(s => s.home === frame);
}
function removeHome(s) {
  if (!s.home) return;
  clearTimeout(s.homeFade);
  if (!s.home.detached) s.home.executeJavaScript("document.getElementById('epoch-viz-home')?.remove()").catch(() => {});
  s.home = null;
  s.homeFlight = null;
  s.lastHomeFrame = null;
  s.homeFade = null;
}

function lyricsPrompt(on, services) {
  return {
    kind: 'visualizer', origin: 'Visualizer',
    text: on ? 'Show lyrics for this song?' : 'Use ' + services + ' for automatic lyrics in this profile?',
    choices: [{ id: 'yes', label: on ? 'Show lyrics' : 'Turn on lyrics' }, { id: 'no', label: 'Not now' }], safe: 'no'
  };
}
function offerLyrics(s, record) {
  const { W } = s;
  const on = settings(W).lyrics;
  if (s.offer && (s.offer.record !== record || s.offer.on !== on)) {
    s.offer.controller.abort();
    s.offer = null;
  }
  if (!record || record.W !== W || W.profile.incognito || offered.has(record.wc) ||
      W.prompts.size || W.shellView.webContents.isFocused()) return;
  offered.add(record.wc);
  const controller = new AbortController();
  const offer = s.offer = { record, controller, on };
  const services = !on && lyrics.services(W.profile, true);
  void context.promptInWindow(W, lyricsPrompt(on, services), { signal: controller.signal, timeoutMs: 15000 }).then(choice => {
    if (s.offer !== offer) return;
    s.offer = null;
    if (choice !== 'yes' || W.win.isDestroyed() || W.tabs.wcOf(record.id) !== record.wc || settings(W).lyrics !== on ||
        record.wc.isDestroyed() || !/^https?:/.test(record.wc.getURL())) return;
    if (!on && services !== lyrics.services(W.profile, true)) {
      const shell = W.shellView.webContents;
      if (!shell.isDestroyed()) shell.send('ui:echo', { text: 'Lyrics settings changed' });
      return;
    }
    if (!on && !preferences.patch(settingsStore.of(W.profile), { lyrics: true }).ok) {
      const shell = W.shellView.webContents;
      if (!shell.isDestroyed()) shell.send('ui:echo', { text: 'Couldn’t turn on lyrics' });
      return;
    }
    return open(W, { tabId: record.id });
  });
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
          const id = 'epoch-viz-home';
          if (document.getElementById(id)) return;
          const frame = document.createElement('iframe');
          frame.id = id;
          frame.src = ${JSON.stringify(homeURL())};
          frame.setAttribute('aria-hidden', 'true');
          frame.tabIndex = -1;
          frame.inert = true;
          Object.assign(frame.style, { position: 'fixed', inset: '0', width: '100%', height: '100%',
            border: '0', pointerEvents: 'none', zIndex: '40' });
          document.body.append(frame);
        })()`).catch(() => {});
      }
      homeFrame(s, { policy: policy(W, 'home'), active: true });
    } else if (s.home && !s.homeFade) {
      s.lastHomeFrame = null;
      s.home.executeJavaScript("document.getElementById('epoch-viz-home')?.classList.remove('playing')").catch(() => {});
      homeFrame(s, { active: false });
      s.homeFade = setTimeout(() => removeHome(s), FADE);
    }
    offerLyrics(s, home && source ? record : null);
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
  if (picture?.W === W) syncRate(picture);
  const sScreen = states.get(W);
  if (!sScreen) return;
  if (sScreen.panel) {
    if (!(sScreen.returnWindow || W).tabs.has(sScreen.tabId) || !enabled(W, 'mini')) { close(W, false); return; }
    const source = choose(sScreen);
    if (playing.has(source)) {
      if (source !== sScreen.source || sScreen.fading) {
        sScreen.fading = false;
        clearTimeout(sScreen.fadeTimer);
        deliver(sScreen, { active: true });
        release(sScreen);
        sScreen.source = source;
        setReturnTab(sScreen);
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
    : visible(W) && (!W.vizOccluded || W.tabs.fullscreenId() != null) && !W.welcomeModal && !W.feedbackModal &&
      view?.getVisible() && W.win.contentView.children.includes(view);
  const previousRate = s.rate;
  s.rate = captureAllowed() && showing && !s.fading && (!s.explicit || playing.has(s.pin)) ? s.requestedRate : 0;
  if (s.rate) start(s);
  else if (s.helper || (s.explicit && previousRate)) release(s);
  lyrics.sync(s, context);
  updateAnalysis(s.source);
}

function refreshPlayback() {
  for (const s of presentations()) refresh(s);
  for (const W of automatic.keys()) sync(W);
}

function bind(W) {
  const s = { W, automatic: true, rate: 0 };
  automatic.set(W, s);
  const win = W.win;
  const stop = settingsStore.of(W.profile).onChange(key => {
    if (key !== 'visualizer') return;
    for (const presentation of presentations()) {
      if (presentation.W !== W) continue;
      const previous = presentation.savedDesign;
      presentation.savedDesign = settings(W).design;
      if (previous !== presentation.savedDesign) presentation.design = presentation.savedDesign;
      lyrics.sync(presentation, context);
      configure(presentation);
    }
    sync(W);
  });
  for (const event of ['show', 'restore', 'focus']) win.on(event, () => {
    W.vizHidden = false;
    for (const presentation of presentations()) {
      if (presentation.W !== W) continue;
      const previous = presentation.savedDesign;
      presentation.savedDesign = settings(W).design;
      if (previous !== presentation.savedDesign) presentation.design = presentation.savedDesign;
      lyrics.sync(presentation, context);
      configure(presentation);
    }
    sync(W);
  });
  for (const event of ['hide', 'minimize']) win.on(event, () => {
    W.vizHidden = true;
    depart(W);
  });
  win.on('blur', () => depart(W));
  win.once('closed', () => {
    stop();
    automatic.delete(W);
    offerLyrics(s, null);
    removeHome(s);
    release(s);
    if (picture?.W === W) disposePresentation(picture);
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

function sourceTab(s) {
  const source = s.pin || s.source;
  const W = playing.get(source)?.W || s.W;
  return { W, id: source ? W.tabs.idOf(source) : null };
}

function setReturnTab(s) {
  const { W, id } = sourceTab(s);
  s.returnWindow = W;
  s.tabId = id;
}

function pictureTab(s) {
  if (s.mic || s.panel) return null;
  const { W, id } = sourceTab(s);
  const tabId = id ?? s.W.tabs.activeId();
  const window = id == null ? s.W : W;
  const wc = window.tabs.wcOf(tabId);
  return wc && /^https?:/.test(wc.getURL()) ? { W: window, id: tabId } : null;
}

function floatPicture(s, id, W = s.W) {
  disposePresentation(picture);
  const origin = s.W;
  states.delete(origin);
  if (W !== origin) {
    origin.win.contentView.removeChildView(s.view);
    s.W = W;
  }
  picture = s;
  s.explicit = true;
  s.tabId = id;
  s.returnWindow = W;
  s.pin = W.tabs.wcOf(id);
  s.unwatch?.();
  s.unwatch = require('./tab-audio').watchDocument(s.pin, () => disposePresentation(s));
  if (s.source !== s.pin) {
    release(s);
    s.source = s.pin;
  }
  if (!s.lyricBinding) lyrics.bind(s);
  moveToPanel(s);
  if (W !== origin) sync(origin);
  sync(W);
}

function moveToPanel(s) {
  const { W } = s;
  for (const other of states.values()) if (other.panel) close(other.W, false);
  // Not fullscreenable: when Epoch's window is in macOS full screen, a fullscreenable window opens full screen too.
  const panel = new BaseWindow({ ...(process.platform === 'win32' ? {} : { type: 'panel', hiddenInMissionControl: true }), show: false, focusable: false,
    frame: false, width: 320, height: 180, alwaysOnTop: true, resizable: false,
    fullscreenable: false, maximizable: false, minimizable: false, backgroundColor: '#0b0b0c',
    acceptFirstMouse: true, skipTaskbar: true });
  s.panel = panel;
  s.testPanelVisible = context.isTest;
  placeMini(W, panel);
  for (const event of ['show', 'hide']) panel.on(event, () => syncRate(s));
  if (W.win.contentView.children.includes(s.view)) W.win.contentView.removeChildView(s.view);
  panel.contentView.addChildView(s.view);
  s.view.setBounds({ x: 0, y: 0, width: 320, height: 180 });
  panel.on('closed', () => { if (s.panel === panel) disposePresentation(s); });
  configure(s);
  if (process.platform !== 'win32') panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  if (!context.isTest) panel.showInactive();
}

function depart(W) {
  const s = states.get(W);
  if (s && !s.panel) {
    if (!s.view || s.mic || picture || !enabled(W, 'mini')) close(W, false);
    else {
      setReturnTab(s);
      if (s.tabId == null) close(W, false);
      else moveToPanel(s);
    }
  }
  sync(W);
}

function restore(s) {
  const { panel } = s, origin = s.W, W = s.returnWindow || origin;
  if (!panel) return;
  if (W.win.isDestroyed() || !W.tabs.has(s.tabId)) { disposePresentation(s); return; }
  W.tabs.activate(s.tabId);
  if (s.explicit || W !== origin) {
    close(W, false);
    if (s.explicit) picture = null;
    else {
      states.delete(origin);
      s.unwatch?.();
      s.unwatch = null;
    }
    s.explicit = false;
    s.W = W;
    states.set(W, s);
  }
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
  if (origin !== W) sync(origin);
  sync(W);
  s.screen.focus();
}

function refreshPolicy() {
  for (const W of automatic.keys()) sync(W);
  for (const s of presentations()) configure(s);
}

function register(ctx) {
  context = ctx;
  ctx.visualizerPlaybackAudible = () => [...playbackHelpers].some(wc => !wc.isDestroyed() && wc.isCurrentlyAudible());
  lyrics.register(ctx, presentations, configure);
  ipcMain.on('viz:visibility', (event, hidden) => {
    if (ctx.isTest || typeof hidden !== 'boolean' || senderPage(event) !== 'shell/index.html') return;
    const W = ctx.windows().find(W => W.shellView.webContents === event.sender);
    if (!W) return;
    W.vizOccluded = hidden;
    sync(W);
  });
  ctx.handle('visualizer:open', ({ command }, { W, sender }) => {
    const match = typeof command === 'string' && /^\/visualize(?: (mic|pip))?(?: ([a-z-]+))?$/.exec(command);
    if (!match || (match[2] && !designs.includes(match[2]))) return { ok: false, error: 'bad-input' };
    const mic = match[1] === 'mic', pip = match[1] === 'pip', id = W.tabs.activeId();
    if (pip && sender !== W.shellView.webContents) return { ok: false, error: 'forbidden' };
    // From a page, the visualizer pins that page; from Home it pins the one tab playing, so lyrics can sync (§278).
    const audible = [...playing.values()].filter(record => record.W === W && W.tabs.wcOf(record.id) === record.wc);
    const tabId = mic ? undefined : /^https?:/.test(W.tabs.wcOf(id)?.getURL()) ? id : audible.length === 1 ? audible[0].id : undefined;
    if (pip && tabId == null) return { ok: false, error: 'no-tab' };
    open(W, { mic, pip, design: match[2], tabId });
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
  ipcMain.handle('viz:lyrics', (event, value) => {
    const s = screens.get(event.sender);
    if (!s || s.screen !== event.sender || !currentState(s) || event.senderFrame !== event.sender.mainFrame ||
        senderPage(event) !== 'pages/visualizer.html') return null;
    return lyrics.reader(s, ctx, value);
  });
  channel('look', screens, 'visualizer', (s, value) => {
    if (typeof value?.dialogOpen === 'boolean' && Object.keys(value).length === 1) {
      s.dialogOpen = value.dialogOpen;
      return;
    }
    if (typeof value?.lyricNudge === 'number' && Number.isFinite(value.lyricNudge) && Object.keys(value).length === 1) {
      if (Math.abs(value.lyricNudge) <= 0.5 && !s.panel) lyrics.nudge(s, value.lyricNudge);
      return;
    }
    if (value?.lyricResync === true && Object.keys(value).length === 1) {
      if (!s.panel) lyrics.resync(s, ctx);
      return;
    }
    const patch = {};
    if (preferences.DESIGNS.includes(value?.design)) patch.design = value.design;
    const pal = value?.palette === 'dot' ? 'epoch' : value?.palette;
    if (preferences.PALETTES.includes(pal)) patch.palette = pal;
    if (typeof value?.lyrics === 'boolean' && !s.panel && lyrics.controlsAvailable(s)) patch.lyrics = value.lyrics;
    if (Object.keys(patch).length !== 1) return;
    if (s.mic && typeof patch.lyrics === 'boolean') s.micLyrics = patch.lyrics;
    else if (!preferences.patch(settingsStore.of(s.W.profile), patch).ok) {
      configure(s, 'Couldn’t save ' + (patch.design ? 'design' : patch.palette ? 'palette' : 'lyrics setting'));
      return;
    }
    if (patch.design) s.design = patch.design;
    syncRate(s);
    configure(s);
  });
  channel('latency', helpers, 'visualizer/listener', (s, value) => {
    if (currentState(s)) applyLatency(s, value);
  });
  channel('lyrics-clip', helpers, 'visualizer/listener', (s, value) => {
    if (currentState(s) && !s.automatic) void lyrics.clip(s, value, ctx);
  });
  for (const event of ['on-ac', 'on-battery']) powerMonitor.on(event, refreshPolicy);
  powerMonitor.on('suspend', () => { suspended = true; refreshPolicy(); });
  powerMonitor.on('resume', () => { suspended = false; refreshPolicy(); });
  powerMonitor.on('lock-screen', () => { locked = true; refreshPolicy(); });
  powerMonitor.on('unlock-screen', () => { locked = false; refreshPolicy(); });
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(event, () => {
      for (const s of presentations()) {
        if (s.panel) placeMini(s.W, s.panel);
        if (s.rawLatency) {
          s.compensation = computeCompensation(s);
          configure(s);
        }
      }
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
  channel('close', screens, 'visualizer', s => disposePresentation(s, true));
  channel('pip', screens, 'visualizer', s => {
    const target = pictureTab(s);
    if (target) floatPicture(s, target.id, target.W);
  });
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
        deliver(subscriber, { audio, mic: subscriber.mic, lyrics: lyrics.snapshot(subscriber) });
      }
    }
  });
}
function input(W, event, key, source) {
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
  // The reader and gallery take the first Escape while they have the keyboard.
  if (key.key === 'Escape' && s?.dialogOpen && s.screen === source) return false;
  if (key.key === 'Escape' && !s?.panel && (s?.view || s?.prompt)) {
    event.preventDefault();
    close(W);
    return true;
  }
  return false;
}
function testFixture(enabled, permissionProbe, reduceMotion, lyricsBaseURL) {
  if (!context?.isTest) return;
  context.visualizerFixture = enabled;
  context.visualizerPermissionProbe = permissionProbe;
  context.visualizerLyricsBaseURL = lyricsBaseURL;
  lyrics.resetFixture();
  context.visualizerReduceMotion = reduceMotion;
  refreshPolicy();
  return (W, placements = false) => placements ? automatic.get(W) : states.get(W) || (picture?.W === W ? picture : undefined);
}
function mediaPolicyChanged() {
  for (const s of presentations()) lyrics.sync(s, context);
}
module.exports = { pictureFor, visualizing, mediaPolicyChanged, allowsHomeFrame, bind, sync, depart, input, testFixture, register, watch, close, raise, toggle, open, muteChanged, isListener, allowCapture, lyricsPrompt };
