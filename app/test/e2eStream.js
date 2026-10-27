// Pass Streaming (ARCHITECTURE.md 30): Widevine from castLabs' Electron; DRM in normal and incognito tabs, never in an AI's
// ghost tab; Google Chrome's client hints in request headers and in navigator.userAgentData on every kind of web session.
// All hidden. The only network is the first run's Widevine download; when it cannot happen here the DRM checks are skipped
// with a note (the client-hint checks always run).
'use strict';
const http = require('node:http');

const CFG = [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }], audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }] }];
const MKSA = `navigator.requestMediaKeySystemAccess('com.widevine.alpha', ${JSON.stringify(CFG)}).then(async a => (await a.createMediaKeys()) && a.keySystem, e => e.name)`;
const UAD = `(async () => typeof navigator.userAgentData === 'undefined' ? null : { brands: navigator.userAgentData.brands, json: navigator.userAgentData.toJSON().brands,
  full: (await navigator.userAgentData.getHighEntropyValues(['fullVersionList'])).fullVersionList })()`;

module.exports = async h => {
  const { S, check, until, tabs, P0, mainExports } = h;
  const { components, webContents } = require('electron');
  const streaming = require('../streaming'), ghost = require('../ghost'), incognito = require('../incognito');
  const seen = []; // what the server got: { p, ch, full, platform, mobile }
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0], q = req.headers;
    seen.push({ p, ch: q['sec-ch-ua'], full: q['sec-ch-ua-full-version-list'], platform: q['sec-ch-ua-platform'], mobile: q['sec-ch-ua-mobile'] });
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (p === '/st/opt-in') res.setHeader('accept-ch', 'Sec-CH-UA-Full-Version-List');
    res.end(`<!doctype html><title>Stream</title><p>${p}</p>`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const at = (p, host = '127.0.0.1') => `http://${host}:${server.address().port}${p}`;
  const got = p => until(() => seen.find(s => s.p === p), 10000);
  const want = streaming.header(streaming.brands(process.versions.chrome)), wantFull = streaming.header(streaming.brands(process.versions.chrome, true));
  const fromPage = r => !!r && streaming.header(r.brands) === want && streaming.header(r.json) === want && streaming.header(r.full) === wantFull;
  const load = async (wc, url) => { await wc.loadURL(url).catch(() => {}); return until(() => !wc.isLoading() && wc.getURL() === url, 10000); };
  const opened = [], ghosts = [];
  let IW = null;
  try {
    // ---- Widevine (castLabs' component updater): first run in this throwaway profile, so it downloads here ----
    let why = '';
    try { await Promise.race([components.whenReady(), new Promise((_, no) => setTimeout(() => no(new Error('no answer in 90 s')), 90000))]); } catch (e) { why = e.message; }
    const st = components.status(), wv = Object.values(st).find(c => /widevine/i.test((c && c.title) || ''));
    const drm = !!(wv && wv.version);
    if (drm) check('ST components.status() reports Widevine installed and ready', /^(new|updated|up-to-date)$/.test(wv.status), st);
    else { process.stderr.write(`NOTE ST Widevine could not be installed in this environment (${why || JSON.stringify(st)}): the DRM checks are skipped\n`); check('ST Widevine checks skipped: the CDM could not download here', true); }

    // ---- a normal tab: Chrome's brands in headers and in the page, Widevine plays ----
    const id = tabs.create({ url: at('/st/page') }); opened.push(id);
    await until(() => tabs.wcOf(id) && !tabs.wcOf(id).isLoading() && tabs.wcOf(id).getURL().endsWith('/st/page'), 10000);
    const wc = tabs.wcOf(id), hit = await got('/st/page');
    check('ST requests carry Google Chrome\'s Sec-CH-UA, mobile and platform hints', !!hit && hit.ch === want && hit.mobile === '?0' && hit.platform === '"macOS"' && !hit.full, { hit, want });
    check('ST navigator.userAgentData lists the same brands as the header, Google Chrome among them (brands, toJSON, fullVersionList)',
      fromPage(await wc.executeJavaScript(UAD)) && want.includes('"Google Chrome"'), await wc.executeJavaScript(UAD));
    await load(wc, at('/st/opt-in')); await load(wc, at('/st/after'));
    check('ST the full version list is sent once the site asks for it (Accept-CH)', (await got('/st/after'))?.full === wantFull && !seen.find(s => s.p === '/st/opt-in').full, seen.at(-1));
    await load(wc, at('/st/plain', 'plain.test'));
    check('ST plain http gets no client hints and no userAgentData, as in Chrome', !(await got('/st/plain')).ch && await wc.executeJavaScript(UAD) === null);
    await load(wc, at('/st/page2'));
    if (drm) check('ST requestMediaKeySystemAccess(Widevine) resolves in a normal tab', await wc.executeJavaScript(MKSA) === 'com.widevine.alpha');

    // ---- an incognito window: the same ----
    await S('dot.incognito.open()');
    const Pi = await until(() => incognito.childOf(P0)); IW = Pi && mainExports.windowOf(Pi);
    await IW.shellReady;
    await IW.shellView.webContents.executeJavaScript(`dot.nav.go(${JSON.stringify(at('/st/incognito'))})`, true);
    const iwc = await until(() => { const w = IW.tabs.wcOf(IW.tabs.activeId()); return w && !w.isLoading() && w.getURL().endsWith('/st/incognito') && w; }, 10000);
    check('ST incognito: Chrome\'s hints in its headers and its pages', (await got('/st/incognito'))?.ch === want && !!iwc && fromPage(await iwc.executeJavaScript(UAD)));
    if (drm) check('ST requestMediaKeySystemAccess(Widevine) resolves in an incognito tab', !!iwc && await iwc.executeJavaScript(MKSA) === 'com.widevine.alpha');

    // ---- ghost tabs (on the space's session, and an isolated one): Chrome's hints, but no DRM ----
    for (const isolated of [false, true]) {
      const g = ghost.open({ owner: 'stream check', ownerKind: 'plugin', profile: P0, isolated }); ghosts.push(g);
      const p = `/st/ghost-${isolated ? 'isolated' : 'space'}`;
      await g.navigate(at(p));
      const gwc = webContents.getAllWebContents().find(w => !w.isDestroyed() && w.getURL().endsWith(p) && ghost.ownerOf(w));
      check(`ST ${isolated ? 'an isolated' : 'a'} ghost tab sends and shows Chrome's brands`, (await got(p))?.ch === want && !!gwc && fromPage(await gwc.executeJavaScript(UAD)));
      check(`ST requestMediaKeySystemAccess is refused in ${isolated ? 'an isolated' : 'a'} ghost tab (no DRM for an AI)`, !!gwc && await gwc.executeJavaScript(MKSA) === 'NotSupportedError');
    }
  } finally {
    for (const g of ghosts) { try { g.close(); } catch {} }
    if (IW && !IW.win.isDestroyed()) { const gone = new Promise(r => IW.win.once('closed', r)); IW.win.close(); await gone; }
    for (const id of opened) { try { tabs.close(id); } catch {} }
    server.close();
  }
};
