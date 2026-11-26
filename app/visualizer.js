// The window owns its presentation. Capture belongs to the current source and subscription.
'use strict';
const { WebContentsView, ipcMain } = require('electron');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { media } = require('./permissions');
const { senderPage } = require('./internal-pages');
const playback = require('./media-state');
const preferences = require('./visualizer-settings');
const settings = require('./settings-store');
const lyrics = require('./visualizer-lyrics');
const states = new Map(), helpers = new Map(), screens = new Map(), grants = new WeakMap();
const captures = new WeakMap();
const playing = new Map(), privateConsent = new WeakSet();
let order = 0, context;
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
  clearInterval(s.lyricTimer);
  lyrics.invalidate(s);
  s.lyricReady = false;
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
          for (const subscriber of states.values()) refresh(subscriber);
        }
      }
      captures.delete(source);
      if (retry && states.get(s.W) === s && s.source === source) start(s, true);
      for (const subscriber of states.values()) {
        if (subscriber.source !== source || subscriber === s || subscriber.helper || !subscriber.rate) continue;
        subscriber.lastFrame = 0;
        subscriber.screen.send('viz:screen-frame', null);
        start(subscriber);
      }
      if (!retry && s.waitingSource === source && s.source === source) start(s);
    };
    if (wc.isDestroyed()) queueMicrotask(destroyed);
    else { wc.once('destroyed', destroyed); wc.close(); }
  }
  s.lastFrame = 0;
  if (s.screen && !s.screen.isDestroyed()) s.screen.send('viz:screen-frame', null);
}
function close(W, focus = true) {
  const s = states.get(W);
  if (!s) return false;
  states.delete(W);
  s.prompt?.abort();
  s.unwatch?.();
  release(s);
  delete s.lyricBinding;
  if (s.screen) {
    screens.delete(s.screen);
    if (!W.win.isDestroyed()) W.win.contentView.removeChildView(s.view);
    if (!s.screen.isDestroyed()) s.screen.close();
  }
  if (focus && !W.win.isDestroyed()) W.tabs.wcOf(W.tabs.activeId())?.focus();
  return true;
}
function raise(W) {
  const s = states.get(W);
  if (!s?.view) return;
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
  if (s.mic) return;
  const source = choose(s);
  if (source === s.source) return;
  release(s);
  s.source = source;
  if (s.rate && source) start(s);
}
function watch(W, _id, wc) {
  const refreshAll = () => { for (const s of states.values()) refresh(s); };
  const stop = playback.observe(wc, ({ playing: active, paused }) => {
    if (active && /^https?:/.test(wc.getURL()) && !playing.has(wc)) playing.set(wc, { W, wc, order: ++order });
    // Diversion makes Web Audio-only pages appear inaudible to Chromium.
    if (!active && (paused || !captures.get(wc)?.diverted)) playing.delete(wc);
    refreshAll();
    mediaPolicyChanged();
  });
  const changed = (event, _url, inPage, mainFrame) => {
    if (event?.isSameDocument ?? inPage) return;
    if ((event?.isMainFrame ?? mainFrame) === false) return;
    playing.delete(wc);
    lyrics.documentChanged(wc);
    for (const s of states.values()) {
      if (s.source === wc || (s.W === W && W.tabs.wcOf(W.tabs.activeId()) === wc)) close(s.W);
    }
  };
  const dispose = () => {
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
  for (const s of states.values()) if (s.source && s.helper && s.W.profile === W.profile) {
    const muted = s.source.isAudioMuted();
    if (muted !== s.muted) {
      s.muted = muted;
      if (!s.helper.isDestroyed()) s.helper.send('viz:mute', muted);
    }
  }
}
async function start(s, fallback = false) {
  if (states.get(s.W) !== s || s.helper || !s.rate || (!s.mic && !s.source) || s.source?.isDestroyed()) return;
  // A page must never be diverted to two independent playback elements.
  if (s.source && captures.has(s.source)) { s.waitingSource = s.source; return; }
  s.waitingSource = null;
  s.helperView = view(s.source?.session || s.screen.session);
  const wc = s.helper = s.helperView.webContents;
  const current = () => states.get(s.W) === s && s.helper === wc && !wc.isDestroyed();
  helpers.set(wc, s);
  if (s.source) captures.set(s.source, { diverted: !fallback });
  s.fallback = fallback;
  wc.once('render-process-gone', () => { if (current()) close(s.W); });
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
    wc.send('viz:config', { mic: s.mic, muted: s.muted, fixture, fallback });
    s.lyricReady = true;
    lyrics.sync(s, context);
    s.lyricTimer = setInterval(() => lyrics.sync(s, context), 500).unref();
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
async function open(W, { mic = false, design, tabId } = {}) {
  close(W, false);
  const pin = tabId == null ? null : W.tabs.wcOf(tabId);
  if (tabId != null && (!pin || !/^https?:/.test(pin.getURL()))) return;
  const saved = settings.of(W.profile).get('visualizer');
  const s = { W, mic, pin, design: preferences.DESIGNS.includes(design) ? design : saved.design, rate: 0 };
  lyrics.bind(s);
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
    wc.on('before-input-event', (event, key) => input(W, event, key));
    wc.once('render-process-gone', () => { if (states.get(W) === s) close(W); });
    await wc.loadURL(url('visualizer') + '?design=' + encodeURIComponent(s.design) + (context.visualizerFixture ? '&fixture=1' : ''));
    if (states.get(W) === s) wc.focus();
  } catch { if (states.get(W) === s) close(W); }
}
function toggle(W) {
  if (!close(W)) return open(W);
}
function register(ctx) {
  context = ctx;
  lyrics.register(ctx, states);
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
  channel('look', screens, 'visualizer', (s, value) => {
    const patch = {};
    if (preferences.DESIGNS.includes(value?.design)) patch.design = value.design;
    if (preferences.PALETTES.includes(value?.palette)) patch.palette = value.palette;
    if (Object.keys(patch).length !== 1) return;
    preferences.patch(settings.of(s.W.profile), patch);
    if (patch.design) s.design = patch.design;
    lyrics.sync(s, ctx);
  });
  channel('lyrics-clip', helpers, 'visualizer/listener', (s, value) => {
    if (states.get(s.W) === s) void lyrics.clip(s, value, ctx);
  });
  channel('subscribe', screens, 'visualizer', (s, rate) => {
    if (![0, 20, 30, 60].includes(rate)) return;
    s.rate = rate;
    if (rate) s.screen.send('viz:preferences', { ...settings.of(s.W.profile).get('visualizer'), design: s.design });
    if (!rate) {
      if (s.mic) close(s.W);
      else release(s);
    } else start(s);
  });
  channel('close', screens, 'visualizer', s => close(s.W));
  ipcMain.handle('viz:capture-id', event => {
    const wc = event.sender, s = helpers.get(wc);
    if (!s || states.get(s.W) !== s || !isListener(wc) || event.senderFrame !== wc.mainFrame ||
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
    release(s, !s.fallback && !s.mic);
  });
  channel('frame', helpers, 'visualizer/listener', (s, audio) => {
    if (context.isTest) s.testAudio = audio;
    if (!audio?.events || audio.waveform?.length !== 2048 || audio.spectrum?.length !== 128) return;
    const now = performance.now();
    for (const subscriber of states.values()) {
      if (subscriber !== s && (!s.source || subscriber.source !== s.source || subscriber.helper)) continue;
      if (!subscriber.rate || now + 1 < subscriber.lastFrame + 1000 / subscriber.rate) continue;
      subscriber.lastFrame = now;
      subscriber.screen.send('viz:screen-frame', { audio, mic: subscriber.mic, lyrics: lyrics.snapshot(subscriber) });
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
  if (key.key === 'Escape' && states.has(W)) {
    event.preventDefault();
    close(W);
    return true;
  }
  return false;
}
function testFixture(enabled, permissionProbe, lyricsBaseURL) {
  if (!context?.isTest) return;
  context.visualizerFixture = enabled;
  context.visualizerPermissionProbe = permissionProbe;
  context.visualizerLyricsBaseURL = lyricsBaseURL;
  lyrics.resetFixture();
  return W => states.get(W);
}
function mediaPolicyChanged() {
  for (const s of states.values()) lyrics.sync(s, context);
}
module.exports = { mediaPolicyChanged, input, testFixture, register, watch, close, raise, toggle, open, muteChanged, isListener, allowCapture };
