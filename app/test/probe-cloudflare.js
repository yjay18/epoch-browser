// cd app && test/electron-lock.sh ./node_modules/.bin/electron test/probe-cloudflare.js https://frame.work/
'use strict';
const FEATURES = ['identity', 'noise', 'blocker', 'scriptlets', 'shield', 'securedns'];
let output = process.stdout.write.bind(process.stdout), quit = code => process.exit(code);
function parseOff(value = '') {
  const off = new Set(value.split(',').map(x => x.trim()).filter(Boolean));
  for (const x of off) if (!FEATURES.includes(x)) throw new Error('Unknown EPOCH_PROBE_OFF feature: ' + x);
  return off;
}
const windowOptions = o => ({ ...o, show: false, x: -32000, y: -32000, opacity: 0, focusable: false, skipTaskbar: true });
function passed(title, url, status, challenge) {
  return !!title && /^https?:\/\//.test(url) && !/just a moment|performing security verification|verify you are human/i.test(title)
    && !new URL(url).pathname.startsWith('/cdn-cgi/') && status >= 200 && status < 400 && !challenge;
}
// Runs in each frame's main world, using WebFrameMain.executeJavaScript (no CDP/Runtime.enable).
async function identitySnapshot() {
  const n = navigator, u = n.userAgentData;
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(16); };
  const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 60;
  const c = canvas.getContext('2d'); c.fillStyle = '#f80'; c.fillRect(0, 0, 240, 60); c.fillStyle = '#123'; c.font = '18px Arial'; c.fillText('Epoch verification probe', 5, 35);
  const hashes = [hash(canvas.toDataURL()), hash(canvas.toDataURL())];
  const gl = document.createElement('canvas').getContext('webgl'), ext = gl?.getExtension('WEBGL_debug_renderer_info');
  const high = u ? await u.getHighEntropyValues(['fullVersionList', 'uaFullVersion', 'platformVersion', 'architecture', 'bitness', 'model', 'wow64', 'formFactors']) : null;
  const sources = { toString: Function.prototype.toString, canvas: HTMLCanvasElement.prototype.toDataURL,
    webgl: globalThis.WebGLRenderingContext?.prototype.getParameter, audio: globalThis.AudioBuffer?.prototype.getChannelData,
    userAgent: Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgent')?.get,
    brands: globalThis.NavigatorUAData && Object.getOwnPropertyDescriptor(NavigatorUAData.prototype, 'brands')?.get,
    getHighEntropyValues: u?.getHighEntropyValues, worker: globalThis.Worker, csi: window.chrome?.csi };
  const descriptors = {};
  for (const key of ['userAgent', 'webdriver', 'hardwareConcurrency']) {
    const d = Object.getOwnPropertyDescriptor(Navigator.prototype, key);
    descriptors[key] = d ? { configurable: d.configurable, enumerable: d.enumerable, getterName: d.get?.name, getterLength: d.get?.length } : null;
  }
  const raf = await Promise.race([new Promise(resolve => requestAnimationFrame(() => resolve(true))), new Promise(resolve => setTimeout(() => resolve(false), 500))]);
  return { url: location.href, userAgent: n.userAgent, userAgentData: u ? { brands: u.brands, platform: u.platform, ...high } : null,
    webdriver: n.webdriver, pluginsLength: n.plugins?.length, chromeKeys: Object.keys(window.chrome || {}),
    functionSources: Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, typeof v === 'function' ? Function.prototype.toString.call(v) : null])),
    descriptors, canvasHashes: hashes, webgl: ext ? { vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL), renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) } : null,
    hardwareConcurrency: n.hardwareConcurrency, deviceMemory: n.deviceMemory, visibility: document.visibilityState, focused: document.hasFocus(), raf };
}

async function run() {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const electron = require('electron'), { app, ipcMain } = electron;
  quit = app.exit.bind(app);
  const off = parseOff(process.env.EPOCH_PROBE_OFF), target = new URL(process.argv[2] || 'https://frame.work/');
  if (!/^https?:$/.test(target.protocol) || target.username || target.password) throw new Error('Use an http(s) URL without credentials');
  // Always replace caller-supplied test paths; never adopt any existing profile or key file.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-cf-probe-'));
  process.env.EPOCH_TEST_USER_DATA = root;
  delete process.env.ANTHROPIC_API_KEY;
  process.argv = [process.argv[0], process.argv[1], '--smoke']; // main must not also route the target from argv
  const stdout = output, exit = quit;
  process.stdout.write = (...args) => process.stderr.write(...args); // smoke/app diagnostics never add a second JSON line
  let smokeDone; const smoke = new Promise(resolve => { smokeDone = resolve; });
  app.exit = code => smokeDone(code); // wait for smoke's home-tab work before opening the probe tab
  process.on('exit', () => {
    // Chromium finishes writing after app.exit; remove only this mkdtemp path after the process has gone.
    require('node:child_process').spawn('/bin/sh', ['-c', 'sleep 2; rm -rf "$0"', root], { detached: true, stdio: 'ignore' }).unref();
  });
  const requests = [], consoleErrors = [], headers = [], responses = [], identities = new Map(), failures = [];
  let dropped = 0, wc, W, status = 0, challenge = false, reloads = 0, navigations = 0, done = false, navigationDeadline;
  const add = (list, item) => { if (list.length < 1000) list.push(item); else dropped++; };
  const cleanHeaders = h => Object.fromEntries(Object.entries(h || {}).map(([k, v]) => [k, /cookie|authorization/i.test(k) ? '[redacted]' : v]));
  const reasons = new Map();
  const note = (d, feature, action) => { reasons.set(d.id, feature); add(requests, { id: d.id, url: d.url, type: d.resourceType, feature, action }); };
  // All monkey patches live in this test entry point; production never reads EPOCH_PROBE_OFF.
  const Base = electron.BaseWindow;
  const testElectron = Object.create(electron); // Electron's lazy export getters can be non-configurable.
  Object.defineProperty(testElectron, 'BaseWindow', { value: new Proxy(Base, { construct(C, args, N) {
    const win = Reflect.construct(C, [windowOptions(args[0])], N);
    win.setOpacity(0); win.setFocusable(false); win.setSkipTaskbar(true); win.setIgnoreMouseEvents(true);
    return win;
  } }) });
  app.on('web-contents-created', (_e, contents) => {
    contents.setBackgroundThrottling(false);
    contents.on('console-message', (_e, details, message, line, sourceId) => {
      const d = typeof details === 'object' ? details : { level: details, message, lineNumber: line, sourceId };
      if (d.level === 'error' || d.level === 'warning' || d.level >= 2) add(consoleErrors, { webContentsId: contents.id, frame: d.frame?.url || d.sourceId, level: d.level, message: d.message, line: d.lineNumber });
    });
    contents.on('preload-error', (_e, file, error) => add(failures, { feature: 'preload', file, error: error.message }));
    contents.on('render-process-gone', (_e, d) => add(failures, { feature: 'renderer', ...d }));
  });
  const on = ipcMain.on.bind(ipcMain);
  ipcMain.on = (channel, listener) => on(channel, (e, ...args) => {
    if (off.has('scriptlets') && channel === 'epoch:scriptlets') { e.returnValue = null; return; }
    if (off.has('identity') && channel === 'epoch:google-identity') { e.returnValue = null; return; }
    if (off.has('identity') && channel === 'epoch:page-policy') { e.returnValue = { native: require('../cloudflare').forFrame(e.sender, e.senderFrame), identity: false }; return; }
    return listener(e, ...args);
  });
  const settings = require('../settings-store'), site = require('../agent').siteOf(target.href);
  const applySettings = P => {
    const s = settings.of(P), set = (k, v) => { const r = s.set(k, v); if (!r.ok) throw new Error('Probe setting failed: ' + k); };
    if (off.has('noise')) set('fingerprint', { ...s.get('fingerprint'), level: 'off' });
    if (off.has('blocker')) set('blocker', { ...s.get('blocker'), enabled: false });
    if (off.has('identity')) set('googleSignIn', { enabled: false });
    if (off.has('shield')) {
      set('blocker', { ...s.get('blocker'), exceptions: [site] });
      set('fingerprint', { ...s.get('fingerprint'), off: [site] });
      set('cookieBanners', { ...s.get('cookieBanners'), off: [site] });
    }
    if (off.has('securedns')) set('dns', { provider: 'off', nextdns: '', custom: '', strict: false });
  };
  // Register first: observe the actual Epoch handlers, without replacing Electron's single listener for each phase.
  require('../spaces').onSession((ses, _id, P) => {
    applySettings(P);
    const registerPreload = ses.registerPreloadScript.bind(ses);
    ses.registerPreloadScript = s => off.has('identity') && s.id.startsWith('epoch-google-') ? undefined : registerPreload(s);
    for (const event of ['onBeforeRequest', 'onBeforeSendHeaders', 'onHeadersReceived']) {
      const register = ses.webRequest[event].bind(ses.webRequest);
      ses.webRequest[event] = (filter, listener) => register(filter, (d, cb) => listener(d, result => {
        if (event === 'onBeforeRequest' && (result?.cancel || result?.redirectURL) && !reasons.has(d.id)) note(d, 'blocker', result.cancel ? 'cancelled' : 'redirected');
        if (result?.requestHeaders && JSON.stringify(result.requestHeaders) !== JSON.stringify(d.requestHeaders)) note(d, 'identity', 'headers modified');
        if (result?.responseHeaders && JSON.stringify(result.responseHeaders) !== JSON.stringify(d.responseHeaders)) note(d, 'streaming/private policy', 'response headers modified');
        if (event === 'onHeadersReceived' && d.resourceType === 'mainFrame' && d.webContents === wc) { status = d.statusCode; challenge = require('../cloudflare').mitigated(d.responseHeaders); }
        if (event === 'onHeadersReceived' && (d.webContents === wc && d.resourceType === 'mainFrame' || require('../cloudflare').challengeURL(d.url))) {
          add(responses, { url: d.url, status: d.statusCode, headers: Object.fromEntries(Object.entries(d.responseHeaders || {}).filter(([k]) => /^(accept-ch|critical-ch|cf-mitigated)$/i.test(k))) });
        }
        cb(result);
      }));
    }
    ses.webRequest.onSendHeaders({ urls: ['https://challenges.cloudflare.com/*', 'http://challenges.cloudflare.com/*'] }, d => add(headers, { id: d.id, url: d.url, headers: cleanHeaders(d.requestHeaders) }));
    ses.webRequest.onErrorOccurred(d => add(requests, { id: d.id, url: d.url, type: d.resourceType, action: 'failed', feature: reasons.get(d.id) || 'Chromium/network (no Epoch cancellation recorded)', error: d.error }));
    ses.webRequest.onCompleted(d => { reasons.delete(d.id); });
  });
  for (const [module, method] of [['https-only', 'beforeRequest'], ['safe-browsing', 'beforeRequest']]) {
    const m = require('../' + module), fn = m[method];
    m[method] = function (...args) {
      const record = r => { if (r?.cancel || r?.redirectURL) note(args.at(-1), module, r.cancel ? 'cancelled' : 'redirected'); return r; };
      const r = fn.apply(this, args); return r?.then ? r.then(record) : record(r);
    };
  }
  const originalUA = app.userAgentFallback;
  if (off.has('identity')) require('../google-signin').headers = (_url, input) => input;
  const Module = require('node:module'), load = Module._load;
  let main;
  try {
    Module._load = function (name, ...args) { return name === 'electron' ? testElectron : load.call(this, name, ...args); };
    main = require('../main');
  } finally { Module._load = load; }
  if (off.has('identity')) {
    app.userAgentFallback = originalUA;
    const flags = app.commandLine.getSwitchValue('disable-blink-features').split(',').filter(x => x && x !== 'AutomationControlled');
    app.commandLine.removeSwitch('disable-blink-features');
    if (flags.length) app.commandLine.appendSwitch('disable-blink-features', flags.join(','));
  }
  async function sample(onlyFrame) {
    if (done || !wc || wc.isDestroyed()) return;
    for (const frame of onlyFrame ? [onlyFrame] : wc.mainFrame.framesInSubtree) {
      if (frame !== wc.mainFrame && !/^https?:\/\/challenges\.cloudflare\.com\//.test(frame.url)) continue;
      try {
        const value = await Promise.race([frame.executeJavaScript(`(${identitySnapshot.toString()})()`), new Promise((_, reject) => setTimeout(() => reject(new Error('frame snapshot timeout')), 1500))]);
        const key = frame === wc.mainFrame ? 'main' : frame.processId + ':' + frame.routingId;
        const old = identities.get(key);
        identities.set(key, { role: frame === wc.mainFrame ? 'main' : 'challenge', first: old?.first || value, latest: value });
      } catch (e) { add(failures, { feature: 'snapshot', url: frame.url, error: e.message }); }
    }
  }
  async function finish(error) {
    if (done) return; done = true;
    clearTimeout(deadline); clearTimeout(navigationDeadline);
    const title = wc && !wc.isDestroyed() ? wc.getTitle() : '', url = wc && !wc.isDestroyed() ? wc.getURL() : '';
    let cookies = {};
    try {
      for (const host of new Set([target.hostname, ...(url.startsWith('http') ? [new URL(url).hostname] : []), 'challenges.cloudflare.com'])) {
        cookies[host] = [...new Set((await wc.session.cookies.get({ domain: host })).map(c => c.name))].sort();
      }
    } catch (e) { add(failures, { feature: 'cookies', error: e.message }); }
    const result = { passed: !error && passed(title, url, status, challenge), off: [...off], reloadCount: reloads, navigationCount: navigations,
      finalTitle: title, finalURL: url, status, challenge, cookies, requests, responses, consoleErrors, identity: [...identities.values()], cloudflareRequestHeaders: headers,
      dns: require('../secure-dns').applied(), engine: process.versions, failures, dropped, ...(error ? { error } : {}) };
    stdout(JSON.stringify(result) + '\n', () => exit(error ? 2 : result.passed ? 0 : 1));
  }
  const deadline = setTimeout(() => finish('probe deadline exceeded'), 95000);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    const start = Date.now();
    while (!(W = main.firstWindow()) || !W.tabs) { if (Date.now() - start > 15000) throw new Error('Epoch startup timeout'); await sleep(50); }
    const smokeCode = await Promise.race([smoke, new Promise((_, reject) => setTimeout(() => reject(new Error('smoke timeout')), 16000))]);
    if (smokeCode !== 0) throw new Error('Epoch smoke failed');
    await W.shellReady;
    W.win.setPosition(-32000, -32000); W.win.setOpacity(0); W.win.showInactive(); // a real mapped window, never visible/focusable
    const id = W.tabs.create({ url: 'about:blank' });
    wc = W.tabs.wcOf(id); wc.setBackgroundThrottling(false);
    wc.on('frame-created', (_e, { frame }) => { frame.once('dom-ready', () => { sample(frame).catch(() => {}); }); });
    let previousURL = '';
    wc.on('did-start-navigation', (e, url, inPlace, mainFrame) => {
      if ((e.isMainFrame ?? mainFrame) && !(e.isSameDocument ?? inPlace)) {
        const next = e.url || url;
        if (previousURL === next) reloads++; // counts repeated same-URL document starts, including an aborted reload
        previousURL = next; navigations++;
      }
    });
    const until = Date.now() + 60000;
    navigationDeadline = setTimeout(() => finish(), 60000);
    W.tabs.navigate(id, target.href);
    let stableSince = 0;
    while (Date.now() < until) {
      await sample();
      const okay = passed(wc.getTitle(), wc.getURL(), status, challenge) && !wc.isLoading();
      stableSince = okay ? stableSince || Date.now() : 0;
      if (stableSince && Date.now() - stableSince >= 3000) break;
      await sleep(500);
    }
    await finish();
  } catch (e) { await finish(e.message); }
}
module.exports = { parseOff, windowOptions, passed, identitySnapshot };
if (require.main === module) run().catch(e => {
  output(JSON.stringify({ passed: false, error: e.message }) + '\n', () => quit(2));
});
