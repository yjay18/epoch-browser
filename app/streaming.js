// Streaming (ARCHITECTURE.md 30, 239): castLabs manages Widevine at launch without a window wait, and every web session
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
const NO_DRM = 'encrypted-media=()'; // a ghost's top document and every frame under it: no EME (frames cannot re-allow it)

/** The full version Dot reports: Chrome Stable's for this major (package.json chromeStable, beside the castLabs tag:
 * castLabs' 45 alpha is the pre-branch 156.0.8077.0), else Chromium's own when the majors differ (update it then). */
const chromeFull = (chromium = process.versions.chrome, stable = require('./package.json').chromeStable) =>
  (parseInt(stable, 10) === parseInt(chromium, 10) ? stable : chromium);
const CHROME_FULL = chromeFull();
/** additionalArguments for a web view: the page preload cannot read files, so it gets the full version (and a ghost's flag) here. */
const pageArgs = (ghost = false, privateWindow = false) => [`--dot-chrome-full=${CHROME_FULL}`, ...(ghost ? ['--dot-ghost'] : []), ...(privateWindow ? ['--dot-private'] : [])];

/** Google Chrome's brand list for Chrome `version` ('156.0.8078.48'); full: full versions (Sec-CH-UA-Full-Version-List). */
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
function withHints(url, requestHeaders, full, version = CHROME_FULL) {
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

/** responseHeaders plus Permissions-Policy encrypted-media=() (last, so it wins over the page's own directive). */
function withoutDrm(responseHeaders) {
  const h = {}, pp = [];
  for (const [k, v] of Object.entries(responseHeaders || {})) { if (k.toLowerCase() === 'permissions-policy') pp.push(...v); else h[k] = v; }
  h['Permissions-Policy'] = [[...pp, NO_DRM].join(', ')];
  return h;
}

const isGhost = wc => { try { return !!wc && !wc.isDestroyed() && !!require('./ghost').ownerOf(wc); } catch { return false; } };
const topOf = wc => { try { return wc && !wc.isDestroyed() ? askableOrigin(wc.getURL()) : null; } catch { return null; } };
// shortcut: the opt-in is per origin per session in memory and first-party only (no Permissions-Policy delegation to
// third parties; Chrome keeps it on disk); upgrade if a site needs either
const optIns = new WeakMap(); // session -> Set of origins whose top-level response sent Accept-CH: Sec-CH-UA-Full-Version-List
const optedIn = ses => optIns.get(ses) || optIns.set(ses, new Set()).get(ses);
/** privacy:clear (cookies and site data): the session's opt-ins go with them. */
const forget = ses => { optIns.delete(ses); };

/** One web session: the hints on its requests, no DRM in its ghosts, the page preload. Spaces (normal and incognito) and isolated ghosts. */
function hook(ses, privateWindow = false, profile = null) {
  ses.webRequest.onHeadersReceived({ urls: URLS }, (d, cb) => {
    require('./cloudflare').response(d);
    require('./google-signin').response(d);
    const sw = require('./site-switches').responseHeaders(profile, d); // §186: the site's JavaScript switch, on its documents
    if (d.resourceType && d.resourceType !== 'mainFrame') return cb(sw ? { responseHeaders: sw } : {});
    const o = askableOrigin(d.url), set = optedIn(ses);
    if (d.resourceType === 'mainFrame' && o && asksFull(d.responseHeaders) && set.size < MAX_OPT_IN) set.add(o);
    // the preload refuses EME in every frame it runs in; this covers the about:blank and srcdoc frames it never reaches
    let headers = isGhost(d.webContents) ? withoutDrm(sw || d.responseHeaders) : sw;
    if (privateWindow) {
      headers = { ...(headers || d.responseHeaders) };
      const key = Object.keys(headers).find(k => k.toLowerCase() === 'permissions-policy') || 'Permissions-Policy';
      const existing = [].concat(headers[key] || []).join(', ').split(',').filter(v => !/^\s*publickey-credentials-(get|create)\s*=/i.test(v)).join(', ').trim();
      headers[key] = [(existing ? existing + ', ' : '') + 'publickey-credentials-create=(), publickey-credentials-get=()'];
    }
    cb(headers ? { responseHeaders: headers } : {});
  });
  ses.webRequest.onCompleted({ urls: URLS }, d => require('./autofill').onResponse(d));
  ses.webRequest.onBeforeSendHeaders({ urls: URLS }, (d, cb) => {
    require('./autofill').onRequest(d);
    const o = askableOrigin(d.url), top = d.resourceType === 'mainFrame' ? o : topOf(d.webContents);
    if (require('./cloudflare').forRequest(d)) return cb({ requestHeaders: d.requestHeaders });
    const h = require('./google-signin').headers(d.url, d.requestHeaders, require('./google-signin').enabled(profile), !!o && o === top && optedIn(ses).has(o), top);
    cb({ requestHeaders: { ...require('./site-switches').requestHeaders(profile, d, h), 'Sec-GPC': '1' } }); // §186: mobile site; Global Privacy Control
  });
  if (!ses.getPreloadScripts().some(s => s.id === 'dot-page')) ses.registerPreloadScript({ type: 'frame', id: 'dot-page', filePath: PRELOAD }); // a space's session can be hooked again after spaces.forget
  return ses;
}

// About can show an installed component version. It cannot infer whether a
// particular service or title will play, and must never wait for an update.
function componentVersion(components) {
  try {
    const item = Object.values(components.status()).find(c => /widevine/i.test(c?.title || ''));
    if (item && ['new','updated','up-to-date'].includes(item.status) && typeof item.version === 'string' &&
        /^\d{1,8}(?:\.\d{1,8}){1,4}$/.test(item.version)) return item.version;
  } catch {}
  return '';
}

function register() {
  require('./cloudflare').register();
  require('./spaces').onSession((ses, _id, P) => hook(ses, P?.incognito === true, P));
}

module.exports = { CHROME_FULL, chromeFull, pageArgs, brands, header, withHints, withoutDrm, asksFull, hook, forget, register, componentVersion, PRELOAD };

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
  // the reported full version: Chrome Stable's for the same major, never castLabs' pre-branch snapshot
  assert.strictEqual(chromeFull('156.0.8077.0', '156.0.8078.48'), '156.0.8078.48');
  assert.strictEqual(chromeFull('157.0.8100.0', '156.0.8078.48'), '157.0.8100.0', 'a new major without its stable version: Chromium\'s own');
  assert.match(chromeFull('156.0.8077.0'), /^156\.0\.\d+\.\d+$/, 'package.json chromeStable is a 156 version'); // the e2e checks it against this Electron
  assert.deepStrictEqual(pageArgs(true), [`--dot-chrome-full=${CHROME_FULL}`, '--dot-ghost']);
  assert.ok(pageArgs(false, true).includes('--dot-private'));
  assert.deepStrictEqual(pageArgs(), [`--dot-chrome-full=${CHROME_FULL}`]);
  // ghosts: the page's own policy is kept and encrypted-media=() comes last
  assert.deepStrictEqual(withoutDrm({ 'Content-Type': ['text/html'], 'permissions-policy': ['camera=(), encrypted-media=*'] }),
    { 'Content-Type': ['text/html'], 'Permissions-Policy': ['camera=(), encrypted-media=*, encrypted-media=()'] });
  assert.deepStrictEqual(withoutDrm(undefined), { 'Permissions-Policy': ['encrypted-media=()'] });
  const ses0 = {}; optedIn(ses0).add('https://a.example'); forget(ses0); assert.strictEqual(optedIn(ses0).size, 0);
  let receive;
  const privateSession = { webRequest: { onHeadersReceived: (_f, fn) => { receive = fn; }, onBeforeSendHeaders() {}, onCompleted() {} }, getPreloadScripts: () => [], registerPreloadScript() {} };
  hook(privateSession, true);
  receive({ url: 'https://fixture.test', responseHeaders: { 'permissions-policy': ['publickey-credentials-get=(self), camera=()'] } }, r => {
    assert.ok(!r.responseHeaders['permissions-policy'][0].includes('get=(self)'));
    assert.ok(r.responseHeaders['permissions-policy'][0].includes('publickey-credentials-get=()') && r.responseHeaders['permissions-policy'][0].includes('publickey-credentials-create=()'));
  });
  assert.equal(componentVersion(null), '');
  const sample = (status, version) => componentVersion({status:() => ({wv:{title:'Widevine module', status, version}})});
  assert.equal(sample('updated', '4.1.2.3'), '4.1.2.3');
  assert.equal(sample('failed', '4.1.2.3'), '');
  assert.equal(sample('new', 'file:///path'), '');
  console.log('streaming self-check ok');
}
