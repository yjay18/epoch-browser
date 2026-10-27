// Streaming (ARCHITECTURE.md 30): Widevine comes from castLabs' Electron (main.js waits for it), and every web session
// presents Google Chrome's User-Agent Client Hints. OWNER: STREAMING. The only module that uses
// ses.webRequest.onBeforeSendHeaders / onHeadersReceived (blocker.js keeps onBeforeRequest) and the web pages' preload.
// Why headers plus a preload: Electron has no switch or API for the brand list (its brands are Chromium's, and it sends
// no Sec-CH-UA headers at all), and a debugger-attached Emulation.setUserAgentOverride per tab would clash with shot.js
// and DevTools; so requests get Chrome's three hints here and preload-page.js gives pages the same list.
const path = require('node:path');
const { askableOrigin } = require('./permissions'); // https, or http on a loopback host: where Chrome sends client hints

const PRELOAD = path.join(__dirname, 'preload-page.js');
const URLS = ['http://*/*', 'https://*/*'];
// Chromium's GREASE brand and brand order (components/embedder_support/user_agent_utils.cc), seeded by the major version
const GREASE_CHARS = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'], GREASE_VERSIONS = ['8', '99', '24'];
const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
const MAX_OPT_IN = 2000; // origins that asked for the full version list, per session

/** Google Chrome's brand list for Chromium `version` ('156.0.8077.0'); full: full versions (Sec-CH-UA-Full-Version-List). */
function brands(version, full = false) {
  const major = parseInt(version, 10), v = full ? version : String(major), gv = GREASE_VERSIONS[major % 3];
  const out = [], o = ORDERS[major % 6];
  out[o[0]] = { brand: `Not${GREASE_CHARS[major % 11]}A${GREASE_CHARS[(major + 1) % 11]}Brand`, version: full ? gv + '.0.0.0' : gv };
  out[o[1]] = { brand: 'Chromium', version: v };
  out[o[2]] = { brand: 'Google Chrome', version: v };
  return out;
}
/** A brand list as a structured header: "Chromium";v="156", … */
const header = list => list.map(b => `"${b.brand}";v="${b.version}"`).join(', ');
const PLATFORM = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform] || 'Unknown';

/** requestHeaders with Chrome's hints for url (unchanged when Chrome would send none); full: the origin opted in. */
function withHints(url, requestHeaders, full, version = process.versions.chrome) {
  if (!askableOrigin(url)) return requestHeaders;
  const h = {};
  for (const [k, v] of Object.entries(requestHeaders || {})) if (!/^sec-ch-ua(-mobile|-platform|-full-version-list)?$/i.test(k)) h[k] = v;
  h['sec-ch-ua'] = header(brands(version));
  h['sec-ch-ua-mobile'] = '?0';
  h['sec-ch-ua-platform'] = `"${PLATFORM}"`;
  if (full) h['sec-ch-ua-full-version-list'] = header(brands(version, true));
  return h;
}

/** True when a top-level response's Accept-CH asks for the full version list. */
function asksFull(responseHeaders) {
  const v = Object.entries(responseHeaders || {}).filter(([k]) => k.toLowerCase() === 'accept-ch').flatMap(([, x]) => x).join(',');
  return /(^|,)\s*sec-ch-ua-full-version-list\s*(,|$)/i.test(v);
}

/** One web session: the hints on its requests, the page preload. Spaces (normal and incognito) and isolated ghosts. */
function hook(ses) {
  // shortcut: the opt-in is per origin in memory (Chrome keeps it on disk and scopes it per top frame); good enough for
  // the sites that ask, upgrade if one needs it across restarts
  const optIn = new Set();
  ses.webRequest.onHeadersReceived({ urls: URLS }, (d, cb) => {
    if (d.resourceType === 'mainFrame' && asksFull(d.responseHeaders)) { const o = askableOrigin(d.url); if (o && optIn.size < MAX_OPT_IN) optIn.add(o); }
    cb({});
  });
  ses.webRequest.onBeforeSendHeaders({ urls: URLS }, (d, cb) => cb({ requestHeaders: withHints(d.url, d.requestHeaders, optIn.has(askableOrigin(d.url))) }));
  if (!ses.getPreloadScripts().some(s => s.id === 'dot-page')) ses.registerPreloadScript({ type: 'frame', id: 'dot-page', filePath: PRELOAD }); // a space's session can be hooked again after spaces.forget
  return ses;
}

function register() { require('./spaces').onSession(ses => hook(ses)); }

module.exports = { brands, header, withHints, asksFull, hook, register, PRELOAD };

// `node streaming.js`: assert-based self-check (no Electron).
if (require.main === module) {
  const assert = require('node:assert');
  // Chrome 120 sent "Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"; Chrome 121 "Not A(Brand";v="99", "Google Chrome";v="121", "Chromium";v="121"
  assert.strictEqual(header(brands('120.0.6099.71')), '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"');
  assert.strictEqual(header(brands('121.0.6167.85')), '"Not A(Brand";v="99", "Google Chrome";v="121", "Chromium";v="121"');
  assert.strictEqual(header(brands('156.0.8077.0')), '"Not:A-Brand";v="8", "Chromium";v="156", "Google Chrome";v="156"'); // Electron 45's own GREASE
  assert.deepStrictEqual(brands('156.0.8077.0', true).map(b => b.version), ['8.0.0.0', '156.0.8077.0', '156.0.8077.0']);
  // every request Chrome would hint: https and loopback http; plain http elsewhere gets none; old hints are replaced
  const h = withHints('https://www.netflix.com/browse', { 'User-Agent': 'x', 'Sec-CH-UA': '"Chromium";v="1"' }, false, '156.0.8077.0');
  assert.deepStrictEqual(h, { 'User-Agent': 'x', 'sec-ch-ua': '"Not:A-Brand";v="8", "Chromium";v="156", "Google Chrome";v="156"', 'sec-ch-ua-mobile': '?0', 'sec-ch-ua-platform': `"${PLATFORM}"` });
  assert.match(withHints('http://127.0.0.1:8080/', {}, true, '156.0.8077.0')['sec-ch-ua-full-version-list'], /"Google Chrome";v="156\.0\.8077\.0"/);
  const plain = { a: '1' };
  assert.strictEqual(withHints('http://example.com/', plain, true), plain);
  assert.strictEqual(withHints('file:///etc/hosts', plain, true), plain);
  assert.ok(asksFull({ 'Accept-CH': ['Sec-CH-UA-Model, Sec-CH-UA-Full-Version-List'] }) && asksFull({ 'accept-ch': ['sec-ch-ua-full-version-list'] }));
  assert.ok(!asksFull({ 'accept-ch': ['Sec-CH-UA-Full-Version'] }) && !asksFull({}) && !asksFull(undefined));
  console.log('streaming self-check ok');
}
