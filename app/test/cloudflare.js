'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const C = require('../cloudflare'), streaming = require('../streaming'), blocker = require('../blocker'), privacy = require('../privacy-guard');
const probe = require('./probe-cloudflare');
const site = 'https://shop.test/', challenge = 'https://challenges.cloudflare.com/turnstile/v0/abc';
for (const url of [challenge, 'https://CHALLENGES.CLOUDFLARE.COM./x', 'https://shop.test/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1']) assert.ok(C.challengeURL(url), url);
for (const url of ['https://challenges.cloudflare.com.evil.test/', 'https://evilchallenges.cloudflare.com/', 'file://challenges.cloudflare.com/a', 'https://shop.test/cdn-cgi/challenge-platformish/x', 'https://shop.test/?next=/cdn-cgi/challenge-platform/', 'bad']) assert.ok(!C.challengeURL(url), url);
const top = { url: site }, child = { url: challenge, parent: top }, blank = { url: 'about:blank', parent: child };
top.top = top; child.top = top; blank.top = top;
const wc = { mainFrame: top, getURL: () => top.url, isDestroyed: () => false };
assert.ok(C.forFrame(wc, child) && C.forFrame(wc, blank));
assert.equal(privacy.forFrame(wc, child), null, 'verification gets no fingerprint or banner edits');
assert.ok(privacy.forFrame(wc, top)?.fp, 'ordinary pages keep protection');
C.response({ webContents: wc, resourceType: 'mainFrame', url: site, responseHeaders: { 'Cf-Mitigated': ['challenge'] } });
assert.ok(C.forFrame(wc, top), 'a managed challenge at the original URL is exempt before preloads');
assert.equal(privacy.forFrame(wc, top), null);
assert.ok(C.forRequest({ webContents: wc, url: 'https://tracker.test/helper.js' }));
C.response({ webContents: wc, resourceType: 'script', url: site, responseHeaders: {} });
assert.ok(C.forFrame(wc, top), 'subresource responses cannot clear document policy');
C.response({ webContents: wc, resourceType: 'mainFrame', url: site, responseHeaders: {} });
assert.ok(!C.forFrame(wc, top), 'successful reload at the same URL restores privacy');
assert.ok(privacy.forFrame(wc, top)?.fp);
assert.ok(!C.forFrame({}, top), 'another tab gets no exemption');
const engine = { matchAll: () => [], match: () => ({ match: true }) }, cfg = { enabled: true, exceptions: [] };
for (const url of [challenge, 'https://shop.test/cdn-cgi/challenge-platform/h/g/scripts/jsd/main.js']) {
  assert.equal(blocker.verdict(url, site, 'script', cfg, new Set(), engine), null, 'challenge requests survive an explicit blocking rule');
}
assert.deepEqual(blocker.verdict('https://tracker.test/ad.js', site, 'script', cfg, new Set(), engine), { cancel: true });
// Exercise the real streaming hook: response observation and raw challenge headers, without replacing its listeners.
let receive, send;
const ses = { webRequest: { onCompleted() {}, onHeadersReceived: (_f, cb) => { receive = cb; }, onBeforeSendHeaders: (_f, cb) => { send = cb; } }, getPreloadScripts: () => [], registerPreloadScript() {} };
streaming.hook(ses);
receive({ webContents: wc, resourceType: 'mainFrame', url: site, responseHeaders: { 'cf-mitigated': ['challenge'] } }, () => {});
const raw = { 'User-Agent': 'native reduced UA', 'sec-ch-ua': 'native brands', Cookie: 'cf_clearance=fixture; __cf_bm=fixture' };
for (const d of [{ url: challenge }, { webContents: wc, url: 'https://shop.test/helper.js' }]) send({ ...d, requestHeaders: raw }, r => assert.equal(r.requestHeaders, raw, 'no header/cookie rewriting in verification'));
receive({ webContents: wc, resourceType: 'mainFrame', url: site, responseHeaders: {} }, () => {});
send({ webContents: wc, url: site, resourceType: 'mainFrame', requestHeaders: raw }, r => assert.notEqual(r.requestHeaders, raw));
// Execute the actual frame preload: verification must not even replace Function.prototype.toString.
for (const native of [true, false]) {
  const calls = [], context = vm.createContext({ location: { protocol: 'https:', origin: 'https://shop.test' }, window: {},
    process: { argv: [] }, require: () => ({ contextBridge: { executeInMainWorld: () => calls.push('inject') }, webFrame: {},
      ipcRenderer: { sendSync: ch => { calls.push(ch); return ch === 'epoch:page-policy' ? { native } : null; } } }) });
  vm.runInContext(fs.readFileSync(require.resolve('../preload-page'), 'utf8'), context);
  assert.equal(calls.includes('inject'), !native);
  if (native) assert.deepEqual(calls, ['epoch:page-policy']);
}
// Actual Google IPC decision: no second identity layer in the challenge frame or its initial blank children.
require('electron'); const electronModule = require.cache[require.resolve('electron')], saved = electronModule.exports;
const spaces = require('../spaces'), oldHook = spaces.onSession, handlers = {};
try {
  electronModule.exports = { ipcMain: { on: (ch, fn) => { handlers[ch] = fn; } } };
  let sessionHook; spaces.onSession = fn => { sessionHook = fn; };
  require('../google-signin').register({ isTest: true, app: { userAgentFallback: 'Chrome/156.0.0.0' }, handle() {} });
  sessionHook(ses, 'home', null);
  for (const frame of [child, blank]) {
    const e = { sender: { session: ses }, senderFrame: frame };
    handlers['epoch:google-identity'](e); assert.equal(e.returnValue, null);
  }
} finally { spaces.onSession = oldHook; electronModule.exports = saved; }
assert.deepEqual([...probe.parseOff('identity,noise, identity')], ['identity', 'noise']);
assert.throws(() => probe.parseOff('noize'));
assert.deepEqual(probe.windowOptions({ show: true, x: 10, opacity: 1 }), { show: false, x: -32000, y: -32000, opacity: 0, focusable: false, skipTaskbar: true });
assert.ok(probe.passed('Framework', 'https://frame.work/', 200, false));
for (const args of [['Just a moment...', site, 200, false], ['Shop', site, 403, true], ['Shop', 'file:///error.html', 200, false], ['Shop', site + 'cdn-cgi/challenge-platform/a', 200, false], ['', site, 200, false]]) assert.ok(!probe.passed(...args));
console.log('cloudflare self-check ok');
