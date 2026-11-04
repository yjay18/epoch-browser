// Google sign-in identity and owner-only recovery (ARCHITECTURE.md 112). Also the sandboxed frame/worker preload.
'use strict';

/** Runs before site code, with serialisable facts from main; no page-to-main capability is exposed.
 * g: the realm (a script-made same-origin frame's window when adopted); names and outer: shared with the parent realm,
 * so either realm's toString prints the other's overrides as native. */
function installIdentity(o, g = globalThis, names = new WeakMap(), outer = null, origin = Object.getOwnPropertyDescriptor(g, 'origin')?.get) {
  if (!o) return;
  const blobWorkersAllowed = function (policies, module = false) {
    return policies.every(value => String(value).split(',').every(policy => {
      const directives = new Map();
      for (const part of policy.split(';')) {
        const [name, ...sources] = part.trim().split(/\s+/);
        if (!directives.has(name.toLowerCase())) directives.set(name.toLowerCase(), sources.map(s => s.toLowerCase()));
      }
      const script = module === true || module === 'source';
      const list = (script ? ['script-src', 'default-src'] : ['worker-src', 'child-src', 'script-src', 'default-src']).find(k => directives.has(k));
      // 'self', * and network schemes do not authorize a blob bootstrap. Be conservative on other expressions.
      if (!list) return true;
      const sources = directives.get(list);
      if (script && sources.includes("'strict-dynamic'")) return false;
      return module === 'source' || module === 'worker-source' ? sources.some(s => s === "'self'" || s === '*') : sources.includes('blob:');
    }));
  };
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
  // Unknown/header-blocked policies leave constructors and arguments untouched. Meta can only restrict further.
  if (page && o.workerBlob === true) for (const key of ['Worker', 'SharedWorker']) {
    const C = g[key]; if (!C) continue;
    const shared = new Map();
    g[key] = new Proxy(C, { construct(target, args, newTarget) {
      const original = () => Reflect.construct(target, args, newTarget);
      const urls = [];
      try {
        const policies = Array.from(g.document.querySelectorAll('meta[http-equiv]'))
          .filter(el => el.httpEquiv.toLowerCase() === 'content-security-policy').map(el => el.content);
        if (!blobWorkersAllowed(policies) || !blobWorkersAllowed(policies, 'worker-source') || !o.workerScript || !blobWorkersAllowed(policies, 'source')) return original();
        const url = new URL(String(args[0]), g.document.baseURI);
        if (url.origin !== apply(origin, g, []) || !/^https?:$/.test(url.protocol)) return original();
        const opts = args[1], module = opts && typeof opts === 'object' && opts.type === 'module';
        // A module also imports the identity module; worker-src permission alone does not authorize that import.
        if (module && (!o.workerModuleBlob || !blobWorkersAllowed(policies, true))) return original();
        const cacheKey = JSON.stringify([url.href, opts]);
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
  const o = ipcRenderer.sendSync('dot:google-identity');
  if (o) contextBridge.executeInMainWorld({ func: installIdentity, args: [o] });
} else {
  const ACCOUNTS = Object.freeze(['accounts.google.com', 'accounts.youtube.com']);
  const COOKIE_HOSTS = Object.freeze(['google.com', 'youtube.com', 'gmail.com']);
  let testHosts = [], testMode = false, chromeUA = '';
  const sessions = new WeakMap();
  const documents = new WeakMap(); // WebContents -> frame tree node -> response policy, never keyed just by URL
  const blobWorkersAllowed = function (policies, module = false) {
    return policies.every(value => String(value).split(',').every(policy => {
      const directives = new Map();
      for (const part of policy.split(';')) {
        const [name, ...sources] = part.trim().split(/\s+/);
        if (!directives.has(name.toLowerCase())) directives.set(name.toLowerCase(), sources.map(s => s.toLowerCase()));
      }
      const script = module === true || module === 'source';
      const list = (script ? ['script-src', 'default-src'] : ['worker-src', 'child-src', 'script-src', 'default-src']).find(k => directives.has(k));
      // 'self', * and network schemes do not authorize a blob bootstrap. Be conservative on other expressions.
      if (!list) return true;
      const sources = directives.get(list);
      if (script && sources.includes("'strict-dynamic'")) return false;
      return module === 'source' || module === 'worker-source' ? sources.some(s => s === "'self'" || s === '*') : sources.includes('blob:');
    }));
  };
  function response(d) {
    if (!['mainFrame', 'subFrame'].includes(d.resourceType) || !d.webContents || !d.frame || d.statusCode < 200 || d.statusCode >= 300) return;
    let frames = documents.get(d.webContents);
    if (!frames) documents.set(d.webContents, frames = new Map());
    const policies = Object.entries(d.responseHeaders || {}).filter(([k]) => k.toLowerCase() === 'content-security-policy').flatMap(([, v]) => v);
    if (frames.size > 1000) frames.clear();
    frames.set(d.frame.frameTreeNodeId, { url: d.url, blob: blobWorkersAllowed(policies) && blobWorkersAllowed(policies, 'worker-source'), moduleBlob: blobWorkersAllowed(policies, true), script: blobWorkersAllowed(policies, 'source') });
  }
  function workerPolicy(wc, frame, module = false) {
    const doc = documents.get(wc)?.get(frame.frameTreeNodeId);
    return !!doc && doc.url === frame.url && (module === 'source' ? doc.script : module ? doc.moduleBlob : doc.blob);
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
    return { ua: value, appVersion: value.replace(/^Mozilla\//, ''), platform: 'MacIntel', version,
      brands: s.brands(version), fullBrands: s.brands(version, true), frames: on && accounts(url) };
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
    ses.registerPreloadScript({ ...preload, type: 'frame', id: 'dot-google-identity' });
    ses.registerPreloadScript({ ...preload, type: 'service-worker', id: 'dot-google-worker-identity' });
    if (!ses.serviceWorkers) return;
    const bound = new WeakSet();
    const bindWorker = versionId => {
      const worker = ses.serviceWorkers.getWorkerFromVersionID(versionId);
      if (!worker || bound.has(worker)) return; bound.add(worker);
      // Electron sends a sync reply on the first returnValue assignment, so each path assigns exactly once.
      worker.ipc.on('dot:google-identity', e => {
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
    ipcMain.on('dot:google-identity', e => {
      let value = null; // one assignment: the first returnValue set is the reply the frame gets
      try {
        const P = sessions.get(e.sender.session), f = e.senderFrame;
        let frame = f;
        while (frame && /^about:(blank|srcdoc)/.test(frame.url) && frame.parent) frame = frame.parent;
        if (sessions.has(e.sender.session) && frame && hostOf(frame.url) && !require('./cloudflare').forFrame(e.sender, f)) value = { ...identity(frame.url, enabled(P)), workerBlob: f === frame && workerPolicy(e.sender, frame), workerModuleBlob: f === frame && workerPolicy(e.sender, frame, true), workerScript: f === frame && workerPolicy(e.sender, frame, 'source') };
      } catch {}
      e.returnValue = value;
    });
    ctx.handle('google-signin:state', (_p, { W }) => {
      const id = W.tabs.activeId(), wc = W.tabs.wcOf(id);
      return { ok: true, tabId: id, rejected: !W.profile.incognito && !!wc && isRejected(wc.getURL()) };
    }, 'shell');
    const busy = new WeakSet();
    ctx.handle('google-signin:import', async (p, { W, profile: P }) => {
      if (P.incognito) return { ok: false, error: 'incognito' };
      if (!Number.isSafeInteger(p.tabId) || p.tabId !== W.tabs.activeId()) return { ok: false, error: 'bad-input' };
      const wc = W.tabs.wcOf(p.tabId), url = wc?.getURL();
      if (!isRejected(url)) return { ok: false, error: 'not-found' };
      const next = rejected(url) || new URL('/', url).href;
      if (busy.has(P)) return { ok: false, error: 'busy' };
      busy.add(P);
      try {
        const r = await require('./importers').importGoogle(P, W.tabs.currentSpace());
        if (r.ok && !wc.isDestroyed() && wc.getURL() === url && W.tabs.activeId() === p.tabId) await wc.loadURL(next);
        return r;
      } catch { return { ok: false, error: 'import-failed', message: 'Google sign-in could not be imported' }; }
      finally { busy.delete(P); }
    }, 'shell');
  }
  module.exports = { ACCOUNTS, COOKIE_HOSTS, accounts, googleCookie, chromeUserAgent, identity, headers, rejected, isRejected, enabled, response, workerPolicy, blobWorkersAllowed, installIdentity, guardDebugger, hook, register, _setTestHosts };
}
