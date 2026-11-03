// Pass Streaming (ARCHITECTURE.md 30): Widevine from castLabs' Electron; DRM in normal and incognito tabs, never in an AI's
// ghost tab (nor in any frame under it); Google Chrome's client hints in request headers and in navigator.userAgentData on
// every kind of web session and in subframes. All hidden. The only network is the first run's Widevine download; when it
// cannot happen here the Widevine checks are skipped with a note. The DRM switch itself is proved with Clear Key, which
// Chromium always has, so it holds whether or not Widevine is installed.
'use strict';
const http = require('node:http');

const KEYS = { widevine: ['com.widevine.alpha', [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }], audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }] }]],
  clearkey: ['org.w3.clearkey', [{ initDataTypes: ['keyids'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }] }]] };
/** an expression: the key system's name when access (and MediaKeys) is granted in window `w`, else the error's name */
const MKSA = (which, w = 'window') => `${w}.navigator.requestMediaKeySystemAccess(...${JSON.stringify(KEYS[which])}).then(async a => (await a.createMediaKeys()) && a.keySystem, e => e.name)`;
const UAD = `(async () => typeof navigator.userAgentData === 'undefined' ? null : { brands: navigator.userAgentData.brands, json: navigator.userAgentData.toJSON().brands,
  full: (await navigator.userAgentData.getHighEntropyValues(['fullVersionList'])).fullVersionList })()`;
// the overrides look native and read nothing the page can patch
const NATIVE = `(() => { const P = NavigatorUAData.prototype, g = Object.getOwnPropertyDescriptor(P, 'brands').get, h = P.getHighEntropyValues;
  return [g.name, Function.prototype.toString.call(g), String(h), h.name, h.length, 'prototype' in h, String(P.toJSON), String(Function.prototype.toString)]; })()`;
const NATIVE_WANT = ['get brands', 'function get brands() { [native code] }', 'function getHighEntropyValues() { [native code] }', 'getHighEntropyValues', 1, false,
  'function toJSON() { [native code] }', 'function toString() { [native code] }'];
const SPIED = `(async () => { let n = 0; const f = Array.prototype.find, t = Promise.prototype.then;
  Array.prototype.find = function (...a) { n++; return f.apply(this, a); }; Promise.prototype.then = function (...a) { n++; return t.apply(this, a); };
  const u = navigator.userAgentData, b = u.brands, j = u.toJSON(), p = u.getHighEntropyValues(['fullVersionList', 'uaFullVersion']);
  Array.prototype.find = f; Promise.prototype.then = t; const r = await p; return { n, b: b.length, j: j.brands.length, r }; })()`;
const FRAME = (url, allow = true) => `new Promise(r => { const x = document.createElement('iframe'); ${allow ? "x.allow = 'encrypted-media';" : ''} x.src = ${JSON.stringify(url)}; x.onload = () => r(true); document.body.appendChild(x); })`;

module.exports = async h => {
  const { S, check, until, tabs, P0, mainExports } = h;
  const { components, webContents } = require('electron');
  const streaming = require('../streaming'), ghost = require('../ghost'), incognito = require('../incognito');
  const seen = []; // what the server got: { p, host, ch, full, platform, mobile }
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0], q = req.headers;
    seen.push({ p, host: (q.host || '').split(':')[0], ch: q['sec-ch-ua'], full: q['sec-ch-ua-full-version-list'], platform: q['sec-ch-ua-platform'], mobile: q['sec-ch-ua-mobile'] });
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (p === '/st/opt-in') res.setHeader('accept-ch', 'Sec-CH-UA-Full-Version-List');
    const port = server.address().port;
    if (p === '/st/after') return res.end('<!doctype html><title>After</title><img src="/st/first-party.png">'); // the opted-in origin's own subresource
    if (p === '/st/third') return res.end(`<!doctype html><title>Third</title><img src="http://127.0.0.1:${port}/st/third-party.png">`); // another top site
    res.end(`<!doctype html><title>Stream</title><p>${p}</p>`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const at = (p, host = '127.0.0.1') => `http://${host}:${server.address().port}${p}`;
  const got = p => until(() => seen.find(s => s.p === p), 10000);
  const full = streaming.CHROME_FULL, want = streaming.header(streaming.brands(full)), wantFull = streaming.header(streaming.brands(full, true));
  const fromPage = r => !!r && streaming.header(r.brands) === want && streaming.header(r.json) === want && streaming.header(r.full) === wantFull;
  const load = async (wc, url) => { await wc.loadURL(url).catch(() => {}); return until(() => !wc.isLoading() && wc.getURL() === url, 10000); };
  /** runs js in wc's first subframe whose URL contains part */
  const inFrame = (wc, part, js) => { const f = wc.mainFrame.framesInSubtree.find(x => x !== wc.mainFrame && x.url.includes(part)); return f ? f.executeJavaScript(js) : 'no frame'; };
  const opened = [], ghosts = [];
  let IW = null;
  try {
    // ---- the version Dot reports: Chrome Stable's for this Chromium's major, never castLabs' pre-branch snapshot ----
    check('ST package.json chromeStable is a Chrome Stable version of this Chromium\'s major, and Dot reports it',
      full === require('../package.json').chromeStable && parseInt(full, 10) === parseInt(process.versions.chrome, 10), { full, chromium: process.versions.chrome });

    // ---- Widevine (castLabs' component updater): first run in this throwaway profile, so it downloads here ----
    let why = '';
    try { await Promise.race([components.whenReady(), new Promise((_, no) => setTimeout(() => no(new Error('no answer in 90 s')), 90000))]); } catch (e) { why = e.message; }
    const wvOf = () => Object.values(components.status()).find(c => /widevine/i.test((c && c.title) || ''));
    await until(() => !wvOf() || wvOf().status !== 'checking', 60000); // a fresh process may still be checking for an update after whenReady
    const st = components.status(), wv = Object.values(st).find(c => /widevine/i.test((c && c.title) || ''));
    const drm = !!(wv && wv.version);
    if (drm) check('ST components.status() reports Widevine installed and ready', /^(new|updated|up-to-date)$/.test(wv.status), st);
    else { process.stderr.write(`NOTE ST Widevine could not be installed in this environment (${why || JSON.stringify(st)}): the Widevine checks are skipped\n`); check('ST Widevine checks skipped: the CDM could not download here', true); }

    // ---- a normal tab: Chrome's brands in headers, in the page and in its frames; DRM works, frames included ----
    const id = tabs.create({ url: at('/st/page') }); opened.push(id);
    await until(() => tabs.wcOf(id) && !tabs.wcOf(id).isLoading() && tabs.wcOf(id).getURL().endsWith('/st/page'), 10000);
    const wc = tabs.wcOf(id), hit = await got('/st/page');
    check('ST requests carry Google Chrome\'s Sec-CH-UA, mobile and platform hints', !!hit && hit.ch === want && hit.mobile === '?0' && hit.platform === '"macOS"' && !hit.full, { hit, want });
    const ua = await wc.executeJavaScript(UAD);
    check('ST navigator.userAgentData lists the header\'s brands, Google Chrome among them; full versions are Chrome Stable\'s',
      fromPage(ua) && want.includes('"Google Chrome"') && ua.full.filter(b => b.version === full).length === 2, ua);
    check('ST the user agent says Chrome/<major>.0.0.0, as Chrome does', (await wc.executeJavaScript('navigator.userAgent')).includes(`Chrome/${parseInt(full, 10)}.0.0.0 Safari/`));
    check('ST the overrides look native (names, [native code], no prototype)', JSON.stringify(await wc.executeJavaScript(NATIVE)) === JSON.stringify(NATIVE_WANT), await wc.executeJavaScript(NATIVE));
    const spied = await wc.executeJavaScript(SPIED); // a fresh document: the brands getter has not cached yet
    check('ST reading the brands calls no Array.prototype.find or Promise.prototype.then the page could patch', spied.n === 0 && spied.b === 3 && spied.j === 3
      && spied.r.uaFullVersion === full, spied);
    await wc.executeJavaScript(FRAME(at('/st/inner', 'localhost')));
    check('ST a cross-origin frame (a captcha, say) reads the same brands', fromPage(await inFrame(wc, '/st/inner', UAD)));
    check('ST Clear Key works in a normal tab, its cross-origin frame (allow=encrypted-media) and an about:blank frame',
      await wc.executeJavaScript(MKSA('clearkey')) === 'org.w3.clearkey' && await inFrame(wc, '/st/inner', MKSA('clearkey')) === 'org.w3.clearkey'
      && await wc.executeJavaScript(MKSA('clearkey', 'document.body.appendChild(document.createElement("iframe")).contentWindow')) === 'org.w3.clearkey');
    if (drm) check('ST requestMediaKeySystemAccess(Widevine) resolves in a normal tab', await wc.executeJavaScript(MKSA('widevine')) === 'com.widevine.alpha');

    // the full version list: only after the site asks (Accept-CH), only to that site under its own top document
    await load(wc, at('/st/opt-in')); await load(wc, at('/st/after'));
    check('ST the full version list is sent once the site asks for it (Accept-CH), to its page and its own subresources',
      (await got('/st/after'))?.full === wantFull && (await got('/st/first-party.png'))?.full === wantFull && !seen.find(s => s.p === '/st/opt-in').full, seen.slice(-2));
    await load(wc, at('/st/third', 'localhost'));
    check('ST …never to it as a third party under another site', !!await got('/st/third-party.png') && !seen.find(s => s.p === '/st/third-party.png').full && !!seen.find(s => s.p === '/st/third-party.png').ch);
    streaming.forget(wc.session); await load(wc, at('/st/forgotten'));
    check('ST clearing site data forgets the opt-in', !!(await got('/st/forgotten')) && !seen.find(s => s.p === '/st/forgotten').full);
    await load(wc, at('/st/plain', 'plain.test'));
    check('ST plain http gets no client hints and no userAgentData, as in Chrome', !(await got('/st/plain')).ch && await wc.executeJavaScript(UAD) === null);
    await load(wc, at('/st/page2'));

    // ---- an incognito window: the same ----
    await S('dot.incognito.open()');
    const Pi = await until(() => incognito.childOf(P0)); IW = Pi && mainExports.windowOf(Pi);
    await IW.shellReady;
    await IW.shellView.webContents.executeJavaScript(`dot.nav.go(${JSON.stringify(at('/st/incognito'))})`, true);
    const iwc = await until(() => { const w = IW.tabs.wcOf(IW.tabs.activeId()); return w && !w.isLoading() && w.getURL().endsWith('/st/incognito') && w; }, 10000);
    check('ST incognito: Chrome\'s hints in its headers and its pages', (await got('/st/incognito'))?.ch === want && !!iwc && fromPage(await iwc.executeJavaScript(UAD)));
    check('ST Clear Key works in an incognito tab', !!iwc && await iwc.executeJavaScript(MKSA('clearkey')) === 'org.w3.clearkey');
    if (drm) check('ST requestMediaKeySystemAccess(Widevine) resolves in an incognito tab', !!iwc && await iwc.executeJavaScript(MKSA('widevine')) === 'com.widevine.alpha');

    // ---- ghost tabs (on the space's session, and an isolated one): Chrome's hints, but no DRM in any frame ----
    for (const isolated of [false, true]) {
      const g = ghost.open({ owner: 'stream check', ownerKind: 'plugin', profile: P0, isolated }); ghosts.push(g);
      const p = `/st/ghost-${isolated ? 'isolated' : 'space'}`, a = isolated ? 'an isolated' : 'a';
      await g.navigate(at(p));
      const gwc = webContents.getAllWebContents().find(w => !w.isDestroyed() && w.getURL().endsWith(p) && ghost.ownerOf(w));
      check(`ST ${a} ghost tab sends and shows Chrome's brands`, (await got(p))?.ch === want && !!gwc && fromPage(await gwc.executeJavaScript(UAD)));
      if (!isolated) check('ST a ghost never shares a renderer process with a normal tab of the same site (--dot-ghost stays in the ghost)',
        !!gwc && gwc.getOSProcessId() !== wc.getOSProcessId() && new URL(gwc.getURL()).origin === new URL(wc.getURL()).origin, [gwc && gwc.getOSProcessId(), wc.getOSProcessId()]);
      if (!gwc) continue;
      await gwc.executeJavaScript(FRAME(at(`/st/ghost-inner-${isolated}`, 'localhost')));
      const r = { top: await gwc.executeJavaScript(MKSA('clearkey')), cross: await inFrame(gwc, `/st/ghost-inner-${isolated}`, MKSA('clearkey')),
        blank: await gwc.executeJavaScript(MKSA('clearkey', 'document.body.appendChild(document.createElement("iframe")).contentWindow')),
        srcdoc: await gwc.executeJavaScript(`(async () => { const x = document.createElement('iframe'); x.srcdoc = '<p>x'; document.body.appendChild(x); await new Promise(r => x.onload = r); return ${MKSA('clearkey', 'x.contentWindow')}; })()`) };
      check(`ST DRM is refused in ${a} ghost tab: the page, a cross-origin frame allowed encrypted-media, an about:blank and a srcdoc frame`,
        r.top === 'NotSupportedError' && Object.values(r).every(v => v === 'NotSupportedError' || v === 'SecurityError'), r);
      if (drm) check(`ST requestMediaKeySystemAccess(Widevine) is refused in ${a} ghost tab`, await gwc.executeJavaScript(MKSA('widevine')) === 'NotSupportedError');
    }
  } finally {
    for (const g of ghosts) { try { g.close(); } catch {} }
    if (IW && !IW.win.isDestroyed()) { const gone = new Promise(r => IW.win.once('closed', r)); IW.win.close(); await gone; }
    for (const id of opened) { try { tabs.close(id); } catch {} }
    server.close();
  }
};
