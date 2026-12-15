// Google sign-in identity and owner-only recovery (ARCHITECTURE.md 112). Also the sandboxed frame/worker preload.
'use strict';

/** Runs before site code, with serialisable facts from main; no page-to-main capability is exposed.
 * g: the realm (a script-made same-origin frame's window when adopted); names and outer: shared with the parent realm,
 * so either realm's toString prints the other's overrides as native. */
function installIdentity(o, g = globalThis, names = new WeakMap(), outer = null, origin = Object.getOwnPropertyDescriptor(g, 'origin')?.get) {
  if (!o) return;
  const n = g.navigator, p = Object.getPrototypeOf(n), define = Object.defineProperty;
  const apply = Reflect.apply, local = g.Function.prototype.toString, original = outer || local, page = 'document' in g;
  const native = (fn, name) => {
    // A bound native target belongs to g's realm without eval (which the site's CSP can forbid).
    const value = new Proxy(apply(g.Function.prototype.bind, local, [null]), { apply: (_target, self, args) => apply(fn, self, args) });
    define(value, 'name', { configurable: true, value: name }); define(value, 'length', { configurable: true, value: fn.length });
    names.set(value, `function ${name}() { [native code] }`); return value;
  };
  define(g.Function.prototype, 'toString', { configurable: true, writable: true, value: native({ toString() { return names.get(this) || apply(original, this, []); } }.toString, 'toString') });
  const getter = (target, key, value) => {
    const original = Object.getOwnPropertyDescriptor(target, key)?.get;
    define(target, key, { configurable: true, enumerable: true, get: native(Object.getOwnPropertyDescriptor({ get value() { if (original) apply(original, this, []); return value; } }, 'value').get, 'get ' + key) });
  };
  getter(p, 'userAgent', o.ua); getter(p, 'appVersion', o.appVersion); getter(p, 'platform', o.platform);
  if ('vendor' in n) getter(p, 'vendor', 'Google Inc.');
  if ('webdriver' in n) getter(p, 'webdriver', false);
  if (n.userAgentData) {
    const u = Object.getPrototypeOf(n.userAgentData), desc = Object.getOwnPropertyDescriptor(u, 'brands');
    // The existing frame preload already supplies native-looking brands; workers and script-made frames need the same list.
    if (!desc || n.userAgentData.brands.length !== 3) {
      const brands = g.Object.freeze(g.JSON.parse(JSON.stringify(o.brands)).map(b => g.Object.freeze(b)));
      getter(u, 'brands', brands);
      const hev = u.getHighEntropyValues, then = Promise.prototype.then;
      define(u, 'getHighEntropyValues', { configurable: true, writable: true, value: native({ getHighEntropyValues(hints) {
        return apply(then, apply(hev, this, [hints]), [r => {
          if ('brands' in r) r.brands = brands;
          if ('fullVersionList' in r) r.fullVersionList = g.JSON.parse(JSON.stringify(o.fullBrands));
          if ('uaFullVersion' in r) r.uaFullVersion = o.version;
          return r;
        }]);
      } }.getHighEntropyValues, 'getHighEntropyValues') });
      const json = u.toJSON;
      define(u, 'toJSON', { configurable: true, writable: true, value: native({ toJSON() { const r = apply(json, this, []); r.brands = brands; return r; } }.toJSON, 'toJSON') });
    }
  }
  if (page) {
    const object = value => g.Object.assign(new g.Object(), value);
    const chrome = g.chrome || (g.chrome = new g.Object());
    // No fake extension runtime: Chrome exposes runtime only where an extension connection is available.
    if (!chrome.app) chrome.app = object({
      isInstalled: false, InstallState: object({ DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' }),
      RunningState: object({ CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' }),
      getDetails: native({ getDetails() { return null; } }.getDetails, 'getDetails'),
      getIsInstalled: native({ getIsInstalled() { return false; } }.getIsInstalled, 'getIsInstalled'),
      installState: native({ installState(cb) { if (typeof cb === 'function') queueMicrotask(() => cb('not_installed')); } }.installState, 'installState'),
      runningState: native({ runningState() { return 'cannot_run'; } }.runningState, 'runningState')
    });
    const perf = g.performance;
    if (!chrome.csi) chrome.csi = native({ csi() {
      const t = perf.timing; return object({ startE: t.navigationStart, onloadT: t.domContentLoadedEventEnd, pageT: Date.now() - t.navigationStart, tran: 15 });
    } }.csi, 'csi');
    if (!chrome.loadTimes) chrome.loadTimes = native({ loadTimes() {
      const t = perf.timing, nav = perf.getEntriesByType('navigation')[0], paint = perf.getEntriesByType('paint')[0];
      return object({ requestTime: t.navigationStart / 1000, startLoadTime: t.navigationStart / 1000, commitLoadTime: t.responseStart / 1000,
        finishDocumentLoadTime: t.domContentLoadedEventEnd / 1000, finishLoadTime: t.loadEventEnd / 1000,
        firstPaintTime: paint ? (perf.timeOrigin + paint.startTime) / 1000 : 0, firstPaintAfterLoadTime: 0,
        navigationType: nav?.type === 'reload' ? 'Reload' : 'Other', wasFetchedViaSpdy: nav?.nextHopProtocol === 'h2',
        wasNpnNegotiated: !!nav?.nextHopProtocol, npnNegotiatedProtocol: nav?.nextHopProtocol || 'unknown', wasAlternateProtocolAvailable: false, connectionInfo: nav?.nextHopProtocol || 'unknown' });
    } }.loadTimes, 'loadTimes');
  }
  if (o.workerURL) {
    const base = new URL(o.workerURL), location = Object.getPrototypeOf(g.location);
    for (const key of ['href', 'origin', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash']) getter(location, key, base[key]);
    define(location, 'toString', { configurable: true, writable: true, value: native({ toString() { return base.href; } }.toString, 'toString') });
    const resolve = value => new URL(String(value), base.href).href;
    if (g.importScripts) {
      const original = g.importScripts;
      g.importScripts = native({ importScripts(...urls) { return apply(original, g, urls.map(resolve)); } }.importScripts, 'importScripts');
    }
    const requestFetch = g.fetch;
    if (requestFetch) g.fetch = native({ fetch(input, ...rest) { return apply(requestFetch, this, [typeof input === 'string' ? resolve(input) : input, ...rest]); } }.fetch, 'fetch');
    const Request = g.Request;
    if (Request) g.Request = new Proxy(Request, { construct(target, args, newTarget) { return Reflect.construct(target, [typeof args[0] === 'string' ? resolve(args[0]) : args[0], ...args.slice(1)], newTarget); } });
  }
  if (o.frames && page) {
    // shortcut: reentrant callbacks can read indexed frames before refresh; closing this needs an engine hook for initial empty documents.
    const toString = g.Function.prototype.toString;
    const adopt = w => { try { if (w && w !== g && apply(origin, w, []) === apply(origin, g, []) && !(w.chrome && w.chrome.app)) installIdentity({ ...o, workerBlob: false }, w, names, toString, origin); } catch {} };
    const refresh = () => { for (let i = 0; i < g.length; i++) adopt(g[i]); };
    for (const C of [g.HTMLIFrameElement, g.HTMLFrameElement]) for (const key of ['contentWindow', 'contentDocument']) {
      const d = C && Object.getOwnPropertyDescriptor(C.prototype, key); if (!d || !d.get) continue;
      define(C.prototype, key, { ...d, get: native(Object.getOwnPropertyDescriptor({ get [key]() { const v = apply(d.get, this, []); adopt(key === 'contentWindow' ? v : v && v.defaultView); return v; } }, key).get, 'get ' + key) });
    }
    for (const [C, keys] of [[g.Node, ['appendChild', 'insertBefore', 'replaceChild']],
      [g.Element, ['append', 'prepend', 'replaceChildren', 'before', 'after', 'replaceWith', 'insertAdjacentElement', 'insertAdjacentHTML', 'setHTMLUnsafe']],
      [g.Document, ['append', 'prepend', 'replaceChildren', 'write', 'writeln']], [g.DocumentFragment, ['append', 'prepend', 'replaceChildren']],
      [g.CharacterData, ['before', 'after', 'replaceWith']], [g.DocumentType, ['before', 'after', 'replaceWith']], [g.Range, ['insertNode', 'surroundContents']]]) {
      for (const key of keys) {
        const d = C && Object.getOwnPropertyDescriptor(C.prototype, key); if (!d || !d.value) continue;
        const value = new Proxy(d.value, { apply(target, self, args) { const v = apply(target, self, args); refresh(); return v; } });
        names.set(value, `function ${key}() { [native code] }`); define(C.prototype, key, { ...d, value });
      }
    }
    for (const C of [g.Element, g.ShadowRoot]) for (const key of ['innerHTML', 'outerHTML']) {
      const d = C && Object.getOwnPropertyDescriptor(C.prototype, key); if (!d || !d.set) continue;
      const set = new Proxy(d.set, { apply(target, self, args) { const v = apply(target, self, args); refresh(); return v; } });
      names.set(set, `function set ${key}() { [native code] }`); define(C.prototype, key, { ...d, set });
    }
    const open = g.open;
    if (open) g.open = native({ open(...args) { const w = apply(open, this, args); adopt(w); return w; } }.open, 'open');
    refresh();
  }
  // Keep Chromium's real PluginArray, MimeTypeArray and pdfViewerEnabled: they describe its working PDF viewer.
  // Only sign-in hosts opt in; other sites keep native worker URLs, CSP and navigator values.
  let metaCSP = false, policies;
  if (page && o.workerBlob === true) {
    const inspect = node => {
      if (node?.localName === 'meta' && /^content-security-policy$/i.test(node.getAttribute('http-equiv') || '')) metaCSP = true;
      for (const el of node?.querySelectorAll?.('meta[http-equiv]') || []) inspect(el);
    };
    const changes = records => { for (const r of records) {
      inspect(r.target);
      if (r.attributeName === 'http-equiv' && /^content-security-policy$/i.test(r.oldValue || '')) metaCSP = true;
      for (const node of [...r.addedNodes || [], ...r.removedNodes || []]) inspect(node);
    } };
    try {
      inspect(g.document);
      policies = new g.MutationObserver(changes);
      policies.observe(g.document, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['http-equiv', 'content'] });
      policies.check = () => { changes(policies.takeRecords()); inspect(g.document); return metaCSP; };
    } catch { metaCSP = true; }
  }
  if (page && o.workerBlob === true) for (const key of ['Worker', 'SharedWorker']) {
    const C = g[key]; if (!C) continue;
    const shared = new Map();
    g[key] = new Proxy(C, { construct(target, args, newTarget) {
      const original = () => Reflect.construct(target, args, newTarget);
      const urls = [];
      // CSP failures arrive asynchronously; without proof of an unrestricted document, keep the native URL.
      if (metaCSP || policies?.check()) return original();
      try {
        const url = new URL(String(args[0]), g.document.baseURI);
        if (url.origin !== apply(origin, g, []) || !/^https?:$/.test(url.protocol)) return original();
        const opts = args[1], module = opts && typeof opts === 'object' && opts.type === 'module';
        const cacheKey = JSON.stringify([url.href, opts]);
        // URL/options coercion can install a policy after the first check.
        if (metaCSP || policies?.check()) return original();
        if (key === 'SharedWorker' && shared.has(cacheKey)) return Reflect.construct(target, [shared.get(cacheKey), ...args.slice(1)], newTarget);
        // An identity error must not stop the site's script from loading.
        const boot = `try { (${installIdentity.toString()})(${JSON.stringify({ ...o, frames: false, workerBlob: false, workerURL: url.href })}); } catch {}`;
        const blob = code => { const u = g.URL.createObjectURL(new g.Blob([code], { type: 'text/javascript' })); urls.push(u); return u; };
        const bootstrap = module ? blob(boot) : null;
        const wrapper = blob(module ? `import ${JSON.stringify(bootstrap)};import ${JSON.stringify(url.href)};` : boot + `importScripts(${JSON.stringify(url.href)});`);
        const worker = Reflect.construct(target, [wrapper, ...args.slice(1)], newTarget);
        if (key === 'SharedWorker') shared.set(cacheKey, wrapper);
        else g.setTimeout(() => urls.forEach(u => g.URL.revokeObjectURL(u)), 60000);
        return worker;
      } catch {
        for (const u of urls) { try { g.URL.revokeObjectURL(u); } catch {} }
        return original();
      }
    } });
  }
}

if (typeof process !== 'undefined' && ['renderer', 'service-worker'].includes(process.type)) {
  const { ipcRenderer, contextBridge } = require('electron');
  const o = ipcRenderer.sendSync('epoch:google-identity');
  if (o) contextBridge.executeInMainWorld({ func: installIdentity, args: [o] });
} else {
  const ACCOUNTS = Object.freeze(['accounts.google.com', 'accounts.youtube.com']);
  const COOKIE_HOSTS = Object.freeze(['google.com', 'youtube.com', 'gmail.com']);
  let testHosts = [], testMode = false, chromeUA = '';
  const sessions = new WeakMap();
  const reviews = new WeakMap();
  function activeChanged(W, id) {
    const review = reviews.get(W);
    if (review && review.id !== id) review.cancel();
  }
  // The rejection is specific to one tab, but these sign-ins are shared
  // by every space in the profile. Review the full scope before any read.
  async function reviewImport(ctx, W, name, id, wc) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const navigating = (event, _url, _inPlace, isMain) => {
      if (event?.isMainFrame ?? isMain) cancel();
    };
    reviews.set(W, { id, cancel });
    wc.once('destroyed', cancel);
    wc.on('did-start-navigation', navigating);
    try {
      const choice = await ctx.promptInWindow(W, {
        kind:'signin-import', origin:'Chrome · Default profile',
        text:'Import Google, Gmail and YouTube sign-ins?\nApplies to all spaces in the Epoch profile “' + name + '”.',
        choices:[{id:'cancel',label:'Cancel'},{id:'import',label:'Import'}], safe:'cancel'
      }, {signal:controller.signal});
      return choice === 'import' && !controller.signal.aborted;
    } finally {
      reviews.delete(W);
      wc.removeListener('destroyed', cancel);
      wc.removeListener('did-start-navigation', navigating);
    }
  }
  const workerDocuments = new WeakMap(); // authoritative main-frame response, before preloads run
  function response(d) {
    if (!d.webContents || d.resourceType !== 'mainFrame') return;
    workerDocuments.set(d.webContents, { url: d.url, unrestricted: !!d.responseHeaders && !Object.keys(d.responseHeaders).some(k => k.toLowerCase() === 'content-security-policy') });
  }
  const hostOf = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.hostname : ''; } catch { return ''; } };
  const accounts = url => (/^https:\/\//i.test(String(url)) && ACCOUNTS.includes(hostOf(url))) || testHosts.includes(hostOf(url));
  const googleCookie = c => {
    const h = String(c.domain || hostOf(c.url)).replace(/^\./, '').toLowerCase();
    return COOKIE_HOSTS.some(root => h === root || h.endsWith('.' + root));
  };
  const enabled = P => !P || require('./settings-store').of(P).get('googleSignIn').enabled;
  const chromeUserAgent = ua => String(ua).replace(/ Electron\/\S+/g, '').replace(/(\(KHTML, like Gecko\)) .*?Chrome\/(\d+)[\d.]*/, '$1 Chrome/$2.0.0.0');
  /** One Chrome identity everywhere (the engine really is Chromium); on sign-in hosts compatibility also adopts script-made frames. */
  function identity(url, on = true, ua = chromeUA || `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${parseInt(require('./package.json').chromeStable, 10)}.0.0.0 Safari/537.36`) {
    const value = chromeUserAgent(ua), s = require('./streaming'), version = s.CHROME_FULL || require('./package.json').chromeStable;
    return { ua: value, appVersion: value.replace(/^Mozilla\//, ''), platform: process.platform === 'win32' ? 'Win32' : 'MacIntel', version,
      brands: s.brands(version), fullBrands: s.brands(version, true), frames: on && accounts(url), workerBlob: on && accounts(url) };
  }
  // macOS as Chromium reports it (major.minor.bugfix); the page's getHighEntropyValues reads the same native value.
  const osVersion = () => { const v = typeof process.getSystemVersion === 'function' ? String(process.getSystemVersion()) : ''; return v ? [...v.split('.'), '0', '0'].slice(0, 3).join('.') : ''; };
  /** The high-entropy hints accounts.google.com asks for in Accept-CH (and delegates to every frame), with the values the page's JS sees. */
  const highEntropy = version => ({ 'sec-ch-ua-arch': `"${process.arch === 'arm64' ? 'arm' : 'x86'}"`, 'sec-ch-ua-bitness': '"64"',
    'sec-ch-ua-full-version': `"${version}"`, 'sec-ch-ua-model': '""', 'sec-ch-ua-platform-version': `"${osVersion()}"`, 'sec-ch-ua-wow64': '?0', 'sec-ch-ua-form-factors': '"Desktop"' });
  /** top: the requesting tab's top-level origin, when there is one. */
  function headers(url, input, on = true, full = false, top = null) {
    const h = {}, id = identity(url), sign = on && (accounts(url) || accounts(top));
    for (const [k, v] of Object.entries(input || {})) if (!/^sec-ch-ua(?:-|$)/i.test(k) && !/^user-agent$/i.test(k)) h[k] = v;
    h['User-Agent'] = id.ua;
    const out = require('./streaming').withHints(url, h, full || sign, id.version);
    return sign && out['sec-ch-ua'] ? Object.assign(out, highEntropy(id.version)) : out;
  }
  const isRejected = url => accounts(url) && /^\/(?:v\d+\/)?signin\/rejected\/?$/.test(new URL(url).pathname);
  function rejected(url) {
    if (!isRejected(url)) return null;
    const u = new URL(url);
    const next = u.searchParams.get('continue');
    // Never turn an untrusted rejected-page query into an arbitrary navigation after importing secrets.
    const h = hostOf(next);
    return next && (COOKIE_HOSTS.some(root => h === root || h.endsWith('.' + root)) && next.startsWith('https://') || testMode && testHosts.includes(h)) ? next : null;
  }
  function _setTestHosts(hosts) {
    if (!testMode) throw new Error('Fixture hosts require test mode');
    if (!Array.isArray(hosts) || hosts.some(h => !['localhost', '127.0.0.1', '[::1]'].includes(h))) throw new Error('Use loopback fixture hosts');
    testHosts = hosts.slice();
  }
  function guardDebugger(wc) {
    let pending = '';
    const blocked = () => accounts(pending) || accounts(wc.getURL());
    const attach = wc.debugger.attach.bind(wc.debugger), send = wc.debugger.sendCommand.bind(wc.debugger);
    wc.debugger.attach = (...args) => { if (blocked()) throw new Error('Debugger unavailable during Google sign-in'); return attach(...args); };
    wc.debugger.sendCommand = (...args) => blocked() ? Promise.reject(new Error('Debugger unavailable during Google sign-in')) : send(...args);
    const navigating = (e, url, _inPlace, main) => {
      if (!(e.isMainFrame ?? main)) return;
      pending = e.url || url;
      if (accounts(pending) && wc.debugger.isAttached()) wc.debugger.detach();
    };
    for (const event of ['did-start-navigation', 'will-redirect', 'will-frame-navigate']) wc.on(event, navigating);
    wc.on('did-navigate', () => { pending = ''; });
  }
  function hook(ses, P) {
    if (sessions.has(ses)) return;
    sessions.set(ses, P);
    const preload = { filePath: __filename };
    ses.registerPreloadScript({ ...preload, type: 'frame', id: 'epoch-google-identity' });
    ses.registerPreloadScript({ ...preload, type: 'service-worker', id: 'epoch-google-worker-identity' });
    if (!ses.serviceWorkers) return;
    const bound = new WeakSet();
    const bindWorker = versionId => {
      const worker = ses.serviceWorkers.getWorkerFromVersionID(versionId);
      if (!worker || bound.has(worker)) return; bound.add(worker);
      // Electron sends a sync reply on the first returnValue assignment, so each path assigns exactly once.
      worker.ipc.on('epoch:google-identity', e => {
        let value = null;
        try { if (e.session === ses && e.serviceWorker === worker && !require('./cloudflare').challengeURL(worker.scriptURL)) value = identity(worker.scriptURL, enabled(P)); } catch {}
        e.returnValue = value;
      });
    };
    ses.serviceWorkers.on('running-status-changed', d => { try { if (d.runningStatus === 'starting' || d.runningStatus === 'running') bindWorker(d.versionId); } catch {} });
    for (const id of Object.keys(ses.serviceWorkers.getAllRunning())) bindWorker(Number(id));
  }
  function register(ctx) {
    testMode = ctx.isTest === true; chromeUA = chromeUserAgent(ctx.app.userAgentFallback);
    require('./spaces').onSession((ses, _id, P) => hook(ses, P));
    const { ipcMain } = require('electron');
    ipcMain.on('epoch:google-identity', e => {
      let value = null; // one assignment: the first returnValue set is the reply the frame gets
      try {
        const P = sessions.get(e.sender.session), f = e.senderFrame;
        let frame = f;
        while (frame && /^about:(blank|srcdoc)/.test(frame.url) && frame.parent) frame = frame.parent;
        if (sessions.has(e.sender.session) && frame && hostOf(frame.url) && !require('./cloudflare').forFrame(e.sender, f)) value = { ...identity(frame.url, enabled(P)), workerBlob: f === frame && !f.parent && enabled(P) && accounts(frame.url) && workerDocuments.get(e.sender)?.url === frame.url && workerDocuments.get(e.sender)?.unrestricted === true };
        const mobile = value && require('./site-switches').forFrame(e.sender, f)?.mobile; // §186: the shield's Mobile site wins
        if (mobile) value = { ...value, ua: mobile, appVersion: mobile.slice(8), platform: 'Linux armv8l' };
      } catch {}
      e.returnValue = value;
    });
    ctx.handle('google-signin:state', (_p, { W }) => {
      const id = W.tabs.activeId(), wc = W.tabs.wcOf(id);
      return { ok: true, tabId: id, rejected: process.platform !== 'win32' && !W.profile.incognito && !!wc && isRejected(wc.getURL()) };
    }, 'shell');
    const busy = new WeakSet();
    ctx.handle('google-signin:import', async (p, { W, profile: P }) => {
      if (process.platform === 'win32') return { ok:false, error:'unavailable' };
      if (P.incognito) return { ok: false, error: 'incognito' };
      if (!Number.isSafeInteger(p.tabId) || p.tabId !== W.tabs.activeId()) return { ok: false, error: 'bad-input' };
      const wc = W.tabs.wcOf(p.tabId), url = wc?.getURL();
      if (!isRejected(url)) return { ok: false, error: 'not-found' };
      const next = rejected(url) || new URL('/', url).href;
      if (busy.has(P)) return { ok: false, error: 'busy' };
      busy.add(P);
      try {
        const name = P.name, space = W.tabs.currentSpace();
        if (!await reviewImport(ctx, W, name, p.tabId, wc) || wc.isDestroyed() || W.win.isDestroyed() ||
            W.profile !== P || name !== P.name || W.tabs.activeId() !== p.tabId ||
            W.tabs.wcOf(p.tabId) !== wc || W.tabs.currentSpace() !== space || wc.getURL() !== url)
          return { ok:false, error:'cancelled' };
        const r = await require('./importers').importGoogle(P, space);
        if (r.ok && !wc.isDestroyed() && wc.getURL() === url && W.tabs.activeId() === p.tabId) await wc.loadURL(next);
        return r;
      } catch { return { ok: false, error: 'import-failed', message: 'Google sign-in could not be imported' }; }
      finally { busy.delete(P); }
    }, 'shell');
  }
  module.exports = { ACCOUNTS, COOKIE_HOSTS, accounts, googleCookie, chromeUserAgent, identity, headers, rejected, isRejected, enabled, installIdentity, guardDebugger, hook, register, response, activeChanged, _setTestHosts };
}
