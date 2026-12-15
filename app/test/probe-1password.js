// cd app && test/electron-lock.sh ./node_modules/.bin/electron test/probe-1password.js
'use strict';
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'";
const FEATURES = ['identity', 'noise', 'blocker', 'scriptlets'];
function parseOff(value = '') {
  const off = new Set(value.split(',').map(s => s.trim()).filter(Boolean));
  for (const key of off) if (!FEATURES.includes(key)) throw Error('Unknown EPOCH_PROBE_OFF feature: ' + key);
  return off;
}
function loopback(url) {
  try { const u = new URL(url); return /^(https?|wss?):$/.test(u.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname); } catch { return false; }
}
// Serialized into both page and worker scripts. No eval or inline page scripts under this CSP.
async function capabilities(report, name) {
  report('wasm', 'running');
  // (module (func (export "answer") (result i32) i32.const 42))
  const bytes = new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,127,3,2,1,0,7,10,1,6,97,110,115,119,101,114,0,0,10,6,1,4,0,65,42,11]);
  const { instance } = await WebAssembly.instantiate(bytes);
  if (instance.exports.answer() !== 42) throw Error('WASM result');
  report('wasm', 'ok'); report('crypto', 'running');
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array([1, 2, 3]));
  if (digest.byteLength !== 32) throw Error('SHA-256 result');
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 128 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12)), input = new Uint8Array([4, 5, 6]);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, input);
  const decrypted = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, encrypted));
  if (decrypted.join() !== input.join()) throw Error('AES-GCM round trip');
  report('crypto', 'ok'); report('indexedDB', 'running');
  const db = await new Promise((resolve, reject) => {
    const r = indexedDB.open('epoch-worker-' + name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('values');
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    r.onblocked = () => reject(Error('IndexedDB open blocked'));
  });
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('values', 'readwrite'), store = tx.objectStore('values');
      store.put('ready', 'state'); const read = store.get('state');
      tx.oncomplete = () => read.result === 'ready' ? resolve() : reject(Error('IndexedDB round trip'));
      tx.onabort = () => reject(tx.error || Error('IndexedDB aborted'));
    });
  } finally { db.close(); }
  report('indexedDB', 'ok');
}
function fixture(req, res) {
  res.setHeader('Content-Security-Policy', CSP); res.setHeader('Cache-Control', 'no-store');
  const p = new URL(req.url, 'http://127.0.0.1').pathname;
  if (p === '/dependency.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end('globalThis.dependencyLoaded = true;'); }
  if (p === '/page.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(`(${page.toString()})(${capabilities.toString()});`); }
  if (/^\/(classic|module|shared-classic|shared-module)\.js$/.test(p)) {
    res.setHeader('Content-Type', 'text/javascript');
    const shared = p.includes('shared'), module = p.includes('module');
    const body = `const instanceId = crypto.randomUUID(); let connections = 0;
      async function run(port) { const connection = ++connections;
        const report = (step, status, error) => port.postMessage({step, status, error});
        try { if (!globalThis.dependencyLoaded) throw Error('relative dependency');
          report('dependency', 'ok'); await (${capabilities.toString()})(report, ${JSON.stringify(p)});
          port.postMessage({step:'ready',status:'ok',instanceId,connection,url:location.href,
            moduleURL:${module ? 'import.meta.url' : 'null'},ua:navigator.userAgent,brands:navigator.userAgentData?.brands});
        } catch(e) { report('ready','error',e.name+': '+e.message); }
      }
      ${shared ? 'onconnect = e => { const port = e.ports[0]; port.start(); run(port); };' : 'run(self);'}`;
    return res.end((module ? "import './dependency.js';\n" : "importScripts('./dependency.js');\n") + body);
  }
  if (p === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('data: ready\n\n');
    const timer = setInterval(() => res.write(': keepalive\n\n'), 1000);
    req.on('close', () => clearInterval(timer)); return;
  }
  if (p !== '/') { res.writeHead(404); return res.end(); }
  res.setHeader('Content-Type', 'text/html');
  res.end('<!doctype html><title>Strict CSP vault fixture</title><pre id="status">starting</pre><script src="/page.js" defer></script>');
}
async function page(capabilities) {
  const state = globalThis.probe = { done: false, passed: false, steps: {}, errors: [], violations: [], workers: {},
    identity: { ua: navigator.userAgent, brands: navigator.userAgentData?.brands } };
  const note = (who, step, status, error) => {
    (state.steps[who] ||= {})[step] = status;
    if (error) state.errors.push({ who, step, error });
    document.getElementById('status').textContent = JSON.stringify(state, null, 2);
  };
  addEventListener('securitypolicyviolation', e => state.violations.push({ directive: e.effectiveDirective, blocked: e.blockedURI }));
  addEventListener('error', e => state.errors.push({ who: 'page', error: e.message }));
  const test = async (name, fn) => { try { await fn(); note(name, 'ready', 'ok'); } catch(e) { note(name, 'ready', 'error', e.name + ': ' + e.message); } };
  await Promise.all([
    test('page', () => capabilities((...args) => note('page', ...args), 'page')),
    ...['classic', 'module', 'shared-classic', 'shared-module'].map(name => test(name, () => new Promise((resolve, reject) => {
      let worker, port; const shared = name.startsWith('shared');
      const timer = setTimeout(() => { stop(); reject(Error('worker deadline')); }, 8000);
      const stop = () => { clearTimeout(timer); if (shared) port?.close(); else worker?.terminate(); };
      try {
        note(name, 'construct', 'running');
        const opts = { type: name.includes('module') ? 'module' : 'classic', credentials: 'same-origin', name: 'vault-' + name };
        worker = shared ? new SharedWorker('/' + name + '.js', opts) : new Worker('/' + name + '.js', opts);
        port = shared ? worker.port : worker; note(name, 'construct', 'ok');
        port.onmessage = e => { const v = e.data; note(name, v.step, v.status, v.error);
          if (v.step === 'ready') { state.workers[name] = v;
            if (shared && v.status === 'ok') { clearTimeout(timer); addEventListener('pagehide', stop, { once: true }); } else stop();
            v.status === 'ok' ? resolve() : reject(Error(v.error)); } };
        worker.onerror = e => { stop(); reject(Error(e.message || 'worker error')); };
        port.onmessageerror = () => { stop(); reject(Error('message deserialization')); };
        if (shared) port.start();
      } catch(e) { stop(); reject(e); }
    }))),
    test('broadcast', () => new Promise((resolve, reject) => {
      const a = new BroadcastChannel('vault-sync'), b = new BroadcastChannel('vault-sync');
      const stop = () => { clearTimeout(t); a.close(); b.close(); };
      const t = setTimeout(() => { stop(); reject(Error('BroadcastChannel deadline')); }, 5000);
      b.onmessage = e => { stop(); e.data === 'ready' ? resolve() : reject(Error('BroadcastChannel data')); }; a.postMessage('ready');
    })),
    test('stream', async () => {
      const controller = new AbortController(), t = setTimeout(() => controller.abort(), 5000);
      try { const res = await fetch('/events', { signal: controller.signal }), reader = res.body.getReader();
        const chunk = await reader.read(); if (!new TextDecoder().decode(chunk.value).includes('ready')) throw Error('stream data');
        await reader.cancel();
      } finally { clearTimeout(t); controller.abort(); }
    })
  ]);
  state.passed = state.errors.length === 0 && state.violations.length === 0;
  state.done = true;
}
async function readResult(wc) {
  const until = Date.now() + 12000;
  while (Date.now() < until) {
    const value = await wc.executeJavaScript('globalThis.probe || null');
    if (value?.done) return value;
    await new Promise(r => setTimeout(r, 50));
  }
  throw Error('fixture deadline');
}

let output = process.stdout.write.bind(process.stdout), quit = code => process.exit(code);
async function run() {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
  const electron = require('electron'), { app, ipcMain } = electron;
  quit = app.exit.bind(app);
  app.commandLine.appendSwitch('disable-component-update');
  app.commandLine.appendSwitch('disable-background-networking');
  const off = parseOff(process.env.EPOCH_PROBE_OFF), root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-1password-probe-'));
  process.env.EPOCH_TEST_USER_DATA = root; delete process.env.ANTHROPIC_API_KEY;
  process.argv = [process.argv[0], process.argv[1], '--smoke'];
  process.on('exit', () => require('node:child_process').spawn('/bin/sh', ['-c', 'sleep 2; rm -rf "$0"', root], { detached: true, stdio: 'ignore' }).unref());
  const stdout = output, exit = quit, consoleErrors = [], failures = [], requests = [];
  process.stdout.write = (...args) => process.stderr.write(...args);
  let smokeDone; const smoke = new Promise(r => { smokeDone = r; }); app.exit = code => smokeDone(code);
  const hidden = require('./probe-cloudflare').windowOptions;
  const testElectron = Object.create(electron);
  Object.defineProperty(testElectron, 'BaseWindow', { value: new Proxy(electron.BaseWindow, { construct(C, args, N) {
    const win = Reflect.construct(C, [hidden(args[0])], N); win.setIgnoreMouseEvents(true); return win;
  } }) });
  const add = (list, item) => { if (list.length < 1000) list.push(item); };
  app.on('web-contents-created', (_e, wc) => {
    wc.setBackgroundThrottling(false);
    wc.on('console-message', (_e, details, message, line, sourceId) => {
      const d = typeof details === 'object' ? details : { level: details, message, lineNumber: line, sourceId };
      if (d.level === 'error' || d.level === 'warning' || d.level >= 2) add(consoleErrors, { id: wc.id, message: d.message, source: d.sourceId, line: d.lineNumber });
    });
    wc.on('preload-error', (_e, file, error) => add(failures, { id: wc.id, file, error: error.message }));
    wc.on('render-process-gone', (_e, details) => add(failures, { id: wc.id, ...details }));
  });
  // Keep Epoch's one request listener, enforcing the test's network boundary before it runs.
  app.on('session-created', ses => {
    const register = ses.webRequest.onBeforeRequest.bind(ses.webRequest);
    const guard = listener => (d, cb) => {
      if (!loopback(d.url)) { add(requests, { url: d.url, action: 'external request refused by probe' }); return cb({ cancel: true }); }
      if (!listener) return cb({});
      listener(d, result => { if (result?.cancel || result?.redirectURL) add(requests, { url: d.url, type: d.resourceType, ...result }); cb(result); });
    };
    const filter = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] };
    register(filter, guard(null));
    ses.webRequest.onBeforeRequest = (input, listener) => register(filter, guard(typeof input === 'function' ? input : listener));
  });
  const on = ipcMain.on.bind(ipcMain);
  ipcMain.on = (channel, listener) => on(channel, (e, ...args) => {
    if (off.has('scriptlets') && channel === 'epoch:scriptlets') { e.returnValue = null; return; }
    if (off.has('identity') && channel === 'epoch:google-identity') { e.returnValue = null; return; }
    if (off.has('identity') && channel === 'epoch:page-policy') { e.returnValue = { native: require('../cloudflare').forFrame(e.sender, e.senderFrame), identity: false }; return; }
    return listener(e, ...args);
  });
  require('../spaces').onSession((ses, _id, P) => {
    const s = require('../settings-store').of(P);
    for (const [key, value] of [
      ...(off.has('noise') ? [['fingerprint', { ...s.get('fingerprint'), level: 'off' }]] : []),
      ...(off.has('blocker') ? [['blocker', { ...s.get('blocker'), enabled: false }]] : [])
    ]) { if (!s.set(key, value).ok) throw Error('Probe setting failed: ' + key); }
    const register = ses.registerPreloadScript.bind(ses);
    ses.registerPreloadScript = script => off.has('identity') && script.id.startsWith('epoch-google-') ? undefined : register(script);
  });
  const originalUA = app.userAgentFallback;
  if (off.has('identity')) require('../google-signin').headers = (_url, h) => h;
  const Module = require('node:module'), load = Module._load;
  let main, server, plain, result;
  const deadline = setTimeout(() => { stdout(JSON.stringify({ passed: false, error: 'probe deadline', consoleErrors, failures }) + '\n', () => exit(2)); }, 45000);
  try {
    try { Module._load = function (name, ...args) { return name === 'electron' ? testElectron : load.call(this, name, ...args); }; main = require('../main'); }
    finally { Module._load = load; }
    if (off.has('identity')) {
      app.userAgentFallback = originalUA;
      const flags = app.commandLine.getSwitchValue('disable-blink-features').split(',').filter(x => x && x !== 'AutomationControlled');
      app.commandLine.removeSwitch('disable-blink-features');
      if (flags.length) app.commandLine.appendSwitch('disable-blink-features', flags.join(','));
    }
    if (await smoke !== 0) throw Error('Epoch smoke failed');
    const W = main.firstWindow(); await W.shellReady;
    server = http.createServer(fixture); await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const url = `http://127.0.0.1:${server.address().port}/`;
    const id = W.tabs.create({ url: 'about:blank' }), patchedWC = W.tabs.wcOf(id);
    // A fresh, unprepared memory partition: no spaces.onSession hooks, preloads or extensions.
    plain = new electron.BrowserWindow(hidden({ webPreferences: { partition: 'probe-plain', sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } }));
    await patchedWC.loadURL(url); const patched = await readResult(patchedWC);
    await plain.loadURL(url); const native = await readResult(plain.webContents);
    const patchedPreloads = patchedWC.session.getPreloadScripts().map(s => s.id), plainPreloads = plain.webContents.session.getPreloadScripts().map(s => s.id);
    const setupPassed = patchedPreloads.includes('epoch-page') && plainPreloads.length === 0
      && (off.has('identity') || patchedPreloads.includes('epoch-google-identity') && patched.identity.brands?.some(b => b.brand === 'Google Chrome'));
    result = { passed: setupPassed && patched.passed && native.passed && failures.length === 0, off: [...off], url, csp: CSP,
      patched: { id: patchedWC.id, preloads: patchedPreloads, ...patched },
      plain: { id: plain.webContents.id, preloads: plainPreloads, ...native },
      comparison: { setupPassed, patchedPassed: patched.passed, plainPassed: native.passed }, consoleErrors, failures, requests, engine: process.versions };
    W.tabs.close(id);
  } catch(e) { result = { passed: false, off: [...off], error: e.message, consoleErrors, failures, requests }; }
  finally { clearTimeout(deadline); plain?.destroy(); server?.closeAllConnections(); server?.close(); }
  stdout(JSON.stringify(result) + '\n', () => exit(result.passed ? 0 : 1));
}
module.exports = { CSP, parseOff, loopback, capabilities, fixture, page, readResult };
if (require.main === module) run().catch(e => output(JSON.stringify({ passed: false, error: e.message }) + '\n', () => quit(2)));
