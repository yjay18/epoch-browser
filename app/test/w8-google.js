// Plain Node: synthetic realms, hidden-runner policy and disposable importer fixtures only.
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const G = require('../google-signin'), settings = require('../settings-store'), spaces = require('../spaces'), importer = require('../importers');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-w8-google-'));
const P = { id: 'google-check', dir: root }, handlers = {}, ipc = {};
require('electron'); const electron = require.cache[require.resolve('electron')], originalElectron = electron.exports;
const oldSession = spaces.onSession, oldSpaces = spaces.of, backup = require('../backup'), oldBackup = backup.beforeImport;
let sessionHook;
electron.exports = { ipcMain: { on: (name, fn) => { ipc[name] = fn; } } };
spaces.onSession = fn => { sessionHook = fn; };
assert.throws(() => G._setTestHosts(['127.0.0.1']));
G.register({ isTest: true, app: { userAgentFallback: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) dot-browser/0.1 Chrome/156.0.8077.0 Electron/45 Safari/537.36' }, handle: (ch, fn, from) => { assert.equal(from, 'shell'); handlers[ch] = fn; } });
const fakeNavigator = `globalThis.Function = Function; globalThis.Object = Object; globalThis.JSON = JSON; // a browser window exposes its builtins; a vm sandbox only what it is given
    class NavigatorUAData { get brands() { return [{brand:'Chromium',version:'156'},{brand:'Not:A-Brand',version:'8'}]; }
      async getHighEntropyValues(hints) { return { brands: this.brands, fullVersionList: this.brands, uaFullVersion: '156.0.8077.0' }; }
      toJSON() { return {brands:this.brands,mobile:false,platform:'macOS'}; } }
    class Navigator { get userAgent() { return 'Electron'; } get appVersion() { return 'Electron'; } get platform() { return 'MacIntel'; }
      get webdriver() { return true; } get userAgentData() { return this.data ||= new NavigatorUAData(); } }
    globalThis.navigator = new Navigator(); globalThis.location = {href:'https://accounts.google.com/',origin:'https://accounts.google.com',inheritedOrigin:'https://accounts.google.com'};
    Object.defineProperty(globalThis,'origin',{configurable:true,enumerable:true,get(){return this.location.inheritedOrigin;},set(value){Object.defineProperty(this,'origin',{configurable:true,enumerable:true,writable:true,value});}}); // replaceable; initial empty documents keep an inherited origin
    globalThis.performance = {timing:{navigationStart:1000,domContentLoadedEventEnd:2000,responseStart:1500,loadEventEnd:2500},timeOrigin:1000,getEntriesByType(){return [];}};
    navigator.plugins = {length:5}; navigator.mimeTypes = {length:2}; navigator.pdfViewerEnabled = true;`;
function realm(o, worker = false, install = true) {
  const c = vm.createContext({ o, URL, Blob, setTimeout });
  vm.runInContext(fakeNavigator + (worker ? '' : 'globalThis.window = globalThis; globalThis.document = { baseURI: location.href }; globalThis.chrome = {};')
    + 'globalThis.HTMLIFrameElement = class { get contentWindow() { return this.w; } get contentDocument() { return { defaultView: this.w }; } };'
    + `globalThis.length = 0; globalThis.frames = globalThis;
      globalThis.Node = class { appendChild(f) { globalThis[length++] = f.w; return f; } };
      globalThis.Element = class extends Node { append(f) { globalThis[length++] = f.w; } };
      globalThis.open = function open() { return globalThis.popup; };`
    + (install ? `(${G.installIdentity.toString()})(o);` : ''), c);
  return c;
}
(async () => {
  let fx;
  try {
    for (const h of G.ACCOUNTS) assert.ok(G.accounts('https://' + h + '/'));
    for (const u of ['https://mail.google.com/', 'https://google.com/search', 'https://accounts.google.com.evil.test/', 'https://evilaccounts.google.com/', 'file://accounts.google.com/', 'https://x@accounts.google.com/']) assert.ok(!G.accounts(u), u);
    assert.throws(() => G._setTestHosts(['accounts.evil.test'])); G._setTestHosts(['127.0.0.1']); assert.ok(G.accounts('http://127.0.0.1:8123/')); G._setTestHosts([]);
    const input = { 'sEc-Ch-Ua': 'bad', 'SEC-CH-UA-ARCH': 'arm', 'Sec-CH-UA-Full-Version': 'bad', 'User-Agent': 'Electron', Accept: '*/*' };
    const sign = G.headers('https://accounts.google.com/', input), cr = G.headers('https://mail.google.com/', input), off = G.headers('https://accounts.google.com/', input, false);
    const delegated = G.headers('https://www.gstatic.com/x.js', input, true, false, 'https://accounts.google.com');
    // Sign-in claims the Chrome it is: the old Firefox UA sat beside Chrome hints on the same page's gstatic/play requests.
    for (const h of [sign, cr, off, delegated]) { assert.equal(h['User-Agent'], sign['User-Agent']); assert.match(h['User-Agent'], /Chrome\/156\.0\.0\.0/); assert.ok(!/Electron|dot-browser/.test(h['User-Agent'])); assert.match(h['sec-ch-ua'], /Google Chrome/); assert.equal(h.Accept, '*/*'); }
    const high = ['sec-ch-ua-arch', 'sec-ch-ua-bitness', 'sec-ch-ua-full-version', 'sec-ch-ua-full-version-list', 'sec-ch-ua-model', 'sec-ch-ua-platform-version', 'sec-ch-ua-wow64', 'sec-ch-ua-form-factors'];
    for (const h of [sign, delegated]) assert.deepEqual(high.filter(k => !(k in h)), [], 'accounts asks for these in Accept-CH');
    assert.equal(sign['sec-ch-ua-arch'], process.arch === 'arm64' ? '"arm"' : '"x86"'); assert.equal(sign['sec-ch-ua-wow64'], '?0'); assert.equal(sign['sec-ch-ua-full-version'], `"${G.identity('https://accounts.google.com/').version}"`);
    for (const h of [cr, off]) assert.ok(!high.some(k => k in h), 'other origins and compatibility off: no high-entropy hints unasked');
    assert.ok(!Object.keys(sign).some(k => k !== k.toLowerCase() && /^sec-ch-ua/i.test(k)), 'stale casings replaced');
    assert.equal(input['sEc-Ch-Ua'], 'bad');
    for (const worker of [false, true]) for (const on of [false, true]) {
      const o = G.identity('https://accounts.google.com/', on), c = realm(o, worker), n = c.navigator;
      assert.equal(o.frames, on); assert.match(o.ua, /Chrome\/156\.0\.0\.0 Safari/);
      assert.equal(n.userAgent, o.ua); assert.equal(n.appVersion, o.appVersion); assert.equal(n.platform, o.platform); assert.equal(n.webdriver, false); assert.equal(n.vendor, undefined);
      assert.equal(n.plugins.length, 5); assert.equal(n.mimeTypes.length, 2); assert.equal(n.pdfViewerEnabled, true);
      assert.equal(n.userAgentData.brands.length, 3); assert.ok(n.userAgentData.brands instanceof vm.runInContext('Array', c), 'brands belong to the page realm');
      const high = await n.userAgentData.getHighEntropyValues(['fullVersionList']); assert.equal(high.uaFullVersion, o.version); assert.equal(high.fullVersionList.length, 3);
      if (!worker) { assert.equal(c.chrome.app.isInstalled, false); assert.equal(c.chrome.runtime, undefined); assert.equal(typeof c.chrome.csi, 'function'); assert.equal(typeof c.chrome.loadTimes, 'function'); }
    }
    // A script-made same-origin frame's initial document (no preload there): adopted on first contentWindow/contentDocument read.
    for (const on of [true, false]) for (const key of ['contentWindow', 'contentDocument']) {
      const top = realm(G.identity('https://accounts.google.com/', on)), child = realm(null, false, false);
      if (on && key === 'contentDocument') delete child.chrome;
      top.child = child; vm.runInContext(`globalThis.frame = new HTMLIFrameElement(); frame.w = child; frame.${key};`, top);
      const cn = child.navigator, ts = vm.runInContext('Function.prototype.toString', child), topGet = vm.runInContext("Object.getOwnPropertyDescriptor(Object.getPrototypeOf(navigator), 'userAgent').get", top);
      if (!on) { assert.equal(cn.userAgent, 'Electron'); assert.equal(child.chrome.app, undefined); continue; }
      assert.equal(cn.userAgent, top.navigator.userAgent); assert.equal(cn.webdriver, false); assert.equal(cn.userAgentData.brands.length, 3); assert.equal(typeof child.chrome.loadTimes, 'function');
      assert.equal((await cn.userAgentData.getHighEntropyValues(['fullVersionList'])).uaFullVersion, G.identity('https://accounts.google.com/').version);
      assert.equal(ts.call(topGet), 'function get userAgent() { [native code] }', 'the child realm prints the parent override as native');
      assert.equal(vm.runInContext('Function.prototype.toString', top).call(ts), 'function toString() { [native code] }', 'and the parent prints the child one as native');
      const fp = vm.runInContext('Function.prototype', child);
      for (const fn of [ts, Object.getOwnPropertyDescriptor(Object.getPrototypeOf(cn), 'userAgent').get, cn.userAgentData.getHighEntropyValues, cn.userAgentData.toJSON, child.chrome.app.getDetails, child.chrome.loadTimes]) {
        assert.equal(Object.getPrototypeOf(fn), fp, 'adopted functions belong to the child realm');
        assert.match(ts.call(fn), /\{ \[native code\] \}/);
        assert.throws(() => Reflect.construct(fn, []), TypeError, 'native methods stay non-constructable');
      }
      const O = vm.runInContext('Object', child);
      for (const value of [child.chrome, child.chrome.app, child.chrome.app.InstallState, child.chrome.app.RunningState, child.chrome.csi(), child.chrome.loadTimes()]) {
        assert.equal(Object.getPrototypeOf(value), O.prototype, 'adopted Chrome objects belong to the child realm');
        assert.equal(value.constructor, O, 'adopted Chrome objects resolve the child Object constructor');
      }
      const before = child.navigator.userAgent; vm.runInContext('frame.contentWindow', top); assert.equal(child.navigator.userAgent, before, 'adopted once');
    }
    for (const spoof of ["origin='https://different.test'", "child.origin='https://different.test'"]) {
      const top = realm(G.identity('https://accounts.google.com/')), child = realm(null, false, false); top.child = child;
      vm.runInContext(`${spoof}; const f=new HTMLIFrameElement(); f.w=child; new Node().appendChild(f);`, top);
      assert.equal(child.navigator.userAgentData.brands.length, 3, 'replaced window.origin cannot skip indexed frame adoption');
    }
    { const top = realm(G.identity('https://accounts.google.com/')), other = realm(null, false, false);
      vm.runInContext("location.inheritedOrigin='https://evil.test';origin='https://accounts.google.com';", other);
      top.child = other; vm.runInContext('const f = new HTMLIFrameElement(); f.w = child; f.contentWindow;', top); assert.equal(other.navigator.userAgent, 'Electron', 'other origins are never touched'); }
    // No contentWindow/contentDocument read: insertion and open must adopt before returning to the caller.
    for (const on of [true, false]) for (const access of ['new Node().appendChild(f); globalThis.w = frames[length - 1]', 'new Element().append(f); globalThis.w = window[length - 1]', 'globalThis.w = open()']) {
      const top = realm(G.identity('https://accounts.google.com/', on)), child = realm(null, false, false);
      top.child = top.popup = child;
      vm.runInContext(`const f = new HTMLIFrameElement(); f.w = child; ${access};`, top);
      assert.equal(top.w.navigator.userAgentData.brands.length, on ? 3 : 2, 'indexed and popup realms are adopted synchronously, gated by the setting');
      if (on) {
        assert.equal(vm.runInContext('w.Function.prototype.toString.call(Function.prototype.toString)', top), 'function toString() { [native code] }');
        assert.equal(vm.runInContext('Object.getPrototypeOf(w.Function.prototype.toString) === w.Function.prototype', top), true);
      }
    }
    for (const href of ['about:blank', 'about:srcdoc']) {
      const top = realm(G.identity('https://accounts.google.com/')), child = realm(null, false, false);
      child.setTimeout = () => 0; top.child = child;
      vm.runInContext(`location.href = ${JSON.stringify(href)}; location.origin = 'null'; document.baseURI = 'https://accounts.google.com/base/';
        globalThis.Worker = globalThis.SharedWorker = class { constructor(url) { this.url = url; } };`, child);
      vm.runInContext("origin='https://different.test';child.origin='https://also-different.test';const f = new HTMLIFrameElement(); f.w = child; f.contentWindow;", top);
      for (const C of ['Worker', 'SharedWorker']) for (const url of ['./worker.js', 'https://accounts.google.com/worker.js']) {
        const blob = vm.runInContext(`new ${C}(${JSON.stringify(url)}).url`, child);
        assert.match(blob, /^blob:/, href + ' ' + C + ' bootstraps relative and absolute same-origin URLs');
        const source = await require('node:buffer').resolveObjectURL(blob).text();
        assert.ok(source.endsWith(`importScripts(${JSON.stringify(new URL(url, child.document.baseURI).href)});`));
        URL.revokeObjectURL(blob);
      }
      assert.equal(vm.runInContext("new Worker('https://other.test/worker.js').url", child), 'https://other.test/worker.js');
    }
    // Execute the actual worker bootstrap and preserve relative import/fetch bases.
    const c = realm(G.identity('https://accounts.google.com/', true));
    c.setTimeout = () => 0;
    vm.runInContext(`class FakeWorker { constructor(url, opts) { this.url = url; this.opts = opts; } } globalThis.Worker=FakeWorker; globalThis.SharedWorker=FakeWorker;`, c);
    vm.runInContext(`(${G.installIdentity.toString()})(o);origin='https://different.test';globalThis.child = new Worker('./workers/child.js');globalThis.sharedA = new SharedWorker('./shared.js','owner');globalThis.sharedB = new SharedWorker('./shared.js','owner');`, c);
    assert.equal(c.sharedA.url, c.sharedB.url);
    const source = await require('node:buffer').resolveObjectURL(c.child.url).text();
    const worker = vm.createContext({ URL, Blob, setTimeout: () => 0 });
    vm.runInContext(`class Navigator {get userAgent(){return 'Electron'}get userAgentData(){return {}}}globalThis.navigator=new Navigator();class WorkerLocation {} globalThis.location=new WorkerLocation();globalThis.seen=[];globalThis.importScripts=(...urls)=>seen.push(...urls);globalThis.fetch=(url)=>{seen.push(url);return Promise.resolve(url)};`, worker);
    vm.runInContext(source, worker);
    assert.equal(worker.navigator.userAgent, G.identity('https://accounts.google.com/').ua); assert.equal(worker.location.href, 'https://accounts.google.com/workers/child.js');
    assert.equal(vm.runInContext('String(location)', worker), 'https://accounts.google.com/workers/child.js');
    vm.runInContext(`importScripts('./nested.js');fetch('./request');`, worker);
    assert.deepEqual(Array.from(worker.seen), ['https://accounts.google.com/workers/child.js', 'https://accounts.google.com/workers/nested.js', 'https://accounts.google.com/workers/request']);
    URL.revokeObjectURL(c.child.url); URL.revokeObjectURL(c.sharedA.url);
    // Evaluate the generated module graph: identity and onconnect must be ready before evaluation yields.
    for (const C of ['Worker', 'SharedWorker']) {
      vm.runInContext(`globalThis.moduleWorker = new ${C}('./shared.js', {type:'module'});`, c);
      const source = await require('node:buffer').resolveObjectURL(c.moduleWorker.url).text();
      const blobs = [...source.matchAll(/import "(blob:[^"]+)"/g)].map(m => m[1]);
      const graph = Object.fromEntries(await Promise.all(blobs.map(async url => [url, await require('node:buffer').resolveObjectURL(url).text()])));
      graph[c.moduleWorker.url] = source;
      graph['https://accounts.google.com/shared.js'] = `if(navigator.userAgent!==${JSON.stringify(G.identity('https://accounts.google.com/').ua)})throw Error('identity installed too late');onconnect=e=>e.ports[0].postMessage(navigator.userAgent);`;
      require('node:child_process').execFileSync(process.execPath, ['--experimental-vm-modules', '-e', `
        const assert=require('node:assert/strict'),vm=require('node:vm');
        const {graph,entry,ua}=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
        const c=vm.createContext({URL,Blob,setTimeout,onconnect:null});
        vm.runInContext("globalThis.Function=Function;globalThis.Object=Object;globalThis.JSON=JSON;class Navigator{}globalThis.navigator=new Navigator();class WorkerLocation{}globalThis.location=new WorkerLocation();",c);
        const modules=new Map(),get=url=>{if(!modules.has(url))modules.set(url,new vm.SourceTextModule(graph[url],{context:c,identifier:url,
          importModuleDynamically:async url=>{const m=get(url);await m.link(url=>get(url));await m.evaluate();return m;}}));return modules.get(url);};
        (async()=>{const main=get(entry);await main.link(url=>get(url));const evaluated=main.evaluate();
          let seen;c.onconnect?.({ports:[{postMessage:v=>seen=v}]});
          assert.equal(seen,ua,'the initial shared-worker connection must not be lost during an async bootstrap');await evaluated;
        })().catch(e=>{console.error(e);process.exitCode=1;});
      `], { input: JSON.stringify({ graph, entry: c.moduleWorker.url, ua: G.identity('https://accounts.google.com/').ua }), stdio: ['pipe', 'pipe', 'pipe'] });
      for (const url of [c.moduleWorker.url, ...blobs]) URL.revokeObjectURL(url);
    }
    {
      const original = new Error('original worker failure'), cleanup = new Error('close failed'), cleaned = [];
      await assert.rejects(require('./e2eW8Google')({ P0: P, check() {},
        mainExports: { windowOf: () => ({ win: { isVisible: () => false }, shellView: { webContents: {} } }) },
        tabs: { activeId: () => 1, create: () => 2, has: () => true,
          close: id => { cleaned.push(id); throw cleanup; }, activate: id => cleaned.push(id) },
        loaded: async () => { throw original; }
      }), error => error === original, 'tab cleanup must not mask the try-block error');
      assert.deepEqual(cleaned, [2, 1], 'cleanup continues after a tab fails to close');
    }
    const S = settings.of(P); assert.equal(S.get('googleSignIn').enabled, true); assert.ok(S.set('googleSignIn', { enabled: false }).ok); assert.equal(G.enabled(P), false);
    assert.ok(!S.set('googleSignIn', { enabled: 'yes' }).ok); assert.ok(S.set('googleSignIn', { enabled: true }).ok); assert.equal(G.enabled(P), true);
    const next = 'https://mail.google.com/mail/u/0/', rejected = 'https://accounts.google.com/v3/signin/rejected?continue=' + encodeURIComponent(next);
    assert.equal(G.rejected(rejected), next); assert.ok(G.isRejected('https://accounts.google.com/v3/signin/rejected')); assert.ok(!G.isRejected('https://mail.google.com/signin/rejected')); assert.ok(!G.accounts('http://accounts.google.com/'));
    for (const u of ['https://mail.google.com/signin/rejected?continue=' + next, 'https://accounts.google.com/signin/rejected', rejected.replace('rejected', 'challenge'), rejected.replace(encodeURIComponent(next), encodeURIComponent('https://evil.test/')), rejected.replace(encodeURIComponent(next), encodeURIComponent('javascript:alert(1)'))]) assert.equal(G.rejected(u), null);
    for (const h of ['google.com', '.google.com', '.accounts.google.com', '.youtube.com', 'gmail.com']) assert.ok(G.googleCookie({ domain: h }));
    for (const h of ['notgoogle.com', '.google.com.evil.test', 'google.com.', 'shop.test']) assert.ok(!G.googleCookie({ domain: h }));
    // Already-attached CDP is removed before sign-in, and both attach and Runtime.enable are refused.
    const { EventEmitter } = require('node:events'); let current = 'https://mail.google.com/', attached = true;
    const wc = new EventEmitter(); Object.assign(wc, { getURL: () => current, debugger: { attach() { attached = true; }, isAttached: () => attached, detach() { attached = false; }, sendCommand: async () => 'ok' } });
    G.guardDebugger(wc); wc.emit('did-start-navigation', { isMainFrame: true, url: rejected }); assert.equal(attached, false); assert.throws(() => wc.debugger.attach()); await assert.rejects(wc.debugger.sendCommand('Runtime.enable'));
    current = rejected; wc.emit('did-navigate'); assert.throws(() => wc.debugger.attach()); current = next; wc.emit('did-navigate'); wc.debugger.attach(); assert.equal(attached, true);
    // Only a registered web session/frame gets public identity facts; no renderer-supplied origin is accepted.
    const events = {}, sw = new EventEmitter(), registered = [];
    sw.getAllRunning = () => ({}); const ses = { registerPreloadScript: s => registered.push(s), serviceWorkers: sw };
    sessionHook(ses, 'home', P); assert.deepEqual(registered.map(s => s.type), ['frame', 'service-worker']);
    // Electron replies to a sync IPC on the first returnValue assignment; later assignments are lost.
    const sync = o => { const r = []; return Object.defineProperties(o, { returnValue: { set: v => r.push(v), get: () => r[0] }, replies: { get: () => r.length } }); };
    const e = sync({ sender: { session: ses }, senderFrame: { url: rejected } }); ipc['dot:google-identity'](e); assert.equal(e.returnValue.frames, true); assert.equal(e.replies, 1);
    const blank = sync({ sender: { session: ses }, senderFrame: { url: 'about:blank', parent: { url: rejected } } }); ipc['dot:google-identity'](blank); assert.equal(blank.returnValue.frames, true); assert.equal(blank.replies, 1);
    const outsider = sync({ sender: { session: {} }, senderFrame: { url: rejected } }); ipc['dot:google-identity'](outsider); assert.equal(outsider.returnValue, null); assert.equal(outsider.replies, 1);
    const swMain = { ipc: new EventEmitter(), scriptURL: 'https://accounts.google.com/sw.js' }; sw.getWorkerFromVersionID = id => id === 4 ? swMain : undefined;
    sw.emit('running-status-changed', { versionId: 4, runningStatus: 'starting' });
    const swe = sync({ session: ses, serviceWorker: swMain }); swMain.ipc.emit('dot:google-identity', swe); assert.equal(swe.returnValue.ua, G.identity('https://accounts.google.com/').ua); assert.equal(swe.replies, 1);
    const W = { profile: P, tabs: { activeId: () => 7, wcOf: () => ({ getURL: () => rejected }), currentSpace: () => 'home' } };
    assert.equal(handlers['google-signin:state']({}, { W }).rejected, true);
    assert.equal((await handlers['google-signin:import']({ tabId: '7' }, { W, profile: P })).error, 'bad-input');
    assert.equal((await handlers['google-signin:import']({ tabId: 7 }, { W, profile: { incognito: true } })).error, 'incognito');
    // The existing Chromium reader and transaction run against its fixture, with a memory cookie jar.
    fx = require('../importers/fixture').fixture();
    const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(path.join(fx.profile, 'Network/Cookies'));
    const add = db.prepare('INSERT INTO cookies VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const host of ['.google.com', 'accounts.google.com', '.youtube.com', '.gmail.com', '.google.com.evil.test']) add.run(host, 'w8-fixture', '', require('../importers/fixture').encrypt(Buffer.concat([require('node:crypto').createHash('sha256').update(host).digest(), Buffer.from(fx.cookieValue)]), fx.secret), '/', (BigInt(Date.now()) + 11644473600000n + 86400000n) * 1000n, 1, 1, 1, 1, 1, 2, ''); db.close();
    importer.register({ isTest: true, handle() {}, forProfile: () => ({ send() {} }) });
    importer._setOverrides({ profilePaths: { chrome: fx.profile }, secretProvider: () => fx.secret });
    const cookies = []; let backed = false;
    spaces.of = () => ({ sessionFor: space => { assert.equal(space, 'home'); return { cookies: { get: async () => [], set: async c => { assert.ok(backed); cookies.push({ ...c }); }, flushStore: async () => {} } }; } });
    backup.beforeImport = async () => { backed = true; return root; };
    const result = await importer.importGoogle(P, 'home'); assert.deepEqual(result, { ok: true }); assert.equal(cookies.length, 4); assert.ok(cookies.every(G.googleCookie));
    assert.ok(!JSON.stringify(result).includes(fx.cookieValue)); assert.equal((await importer.importGoogle({ incognito: true }, 'home')).error, 'incognito');
    console.log('w8-google self-check ok');
  } finally {
    fx?.cleanup(); importer._setOverrides({}); spaces.onSession = oldSession; spaces.of = oldSpaces; backup.beforeImport = oldBackup; electron.exports = originalElectron;
    settings.of.drop(P.id); fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
