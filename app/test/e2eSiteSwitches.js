// Hidden site switches (§186): JavaScript, autoplay, mobile site, dark page, hidden elements, Site broken? and Global
// Privacy Control, on a loopback page; §188 tracking parameters and Wi-Fi sign-in. Settings are put back afterwards.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ check, until, tabs, loaded, P0, mainExports, invoke, shell }) => {
  const sw = require('../site-switches'), settings = require('../settings-store').of(P0), nav = require('../nav-extras');
  const saved = Object.fromEntries(['siteSwitches', 'blocker', 'fingerprint', 'cookieBanners'].map(k => [k, settings.get(k)]));
  const blocker = require('../blocker');
  const files = new Map(blocker.LISTS.map(({ id }) => ['/lists/' + id, path.join(__dirname, '../adblock-lists', id + '.txt')]));
  const seen = [];
  const wav = (() => { const n = 8000 * 2, b = Buffer.alloc(44 + n); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44); return b; })();
  const page = '<!doctype html><title>Plain</title><script>document.title = "ran"</script><body style="font:16px sans-serif">' +
    '<audio id="a" src="/tone.wav" autoplay loop></audio><div id="ad" style="position:fixed;bottom:0;left:0;width:300px;height:80px;background:#c33;color:#fff">Buy now</div><p>Body text</p><div role="dialog" id="block-newsletterpopup">Sign up</div>' +
    '<aside id="share-bar">Share</aside><button id="WACLauncher__Button">Chat</button></body>';
  const server = http.createServer((req, res) => {
    if (files.has(req.url)) {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end(fs.readFileSync(files.get(req.url)));
    }
    seen.push({ path: req.url, ua: req.headers['user-agent'] || '', gpc: req.headers['sec-gpc'] || '' });
    if (req.url === '/tone.wav') { res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length }); return res.end(wav); }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(page);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/page', previous = tabs.activeId();
  let tab;
  try {
    tab = tabs.create({ url }); await loaded(tab);
    const wc = tabs.wcOf(tab); wc.setBackgroundThrottling(false);
    const js = code => wc.executeJavaScript(code);
    const again = async () => { const n = seen.length; wc.reload(); await until(() => seen.length > n && !wc.isLoading(), 8000); await until(() => js('document.readyState').then(s => s === 'complete'), 5000); };
    const last = () => seen.filter(s => s.path === '/page').at(-1);
    check('186 a plain page runs its scripts and is sent Global Privacy Control', await js('document.title') === 'ran' && last()?.gpc === '1' && await js('navigator.globalPrivacyControl === true'), last());
    const playing = await until(() => js('!document.getElementById("a").paused'), 3000);

    check('186 JavaScript off: the site\'s scripts do not run', sw.set(P0, url, 'js', false).ok && (await again(), await js('document.title')) === 'Plain', await js('document.title'));
    sw.set(P0, url, 'js', true);

    sw.set(P0, url, 'autoplay', false); await again();
    await new Promise(r => setTimeout(r, 800));
    check('186 autoplay off: media that starts without a click is paused', await js('document.getElementById("a").paused'), { playingBefore: !!playing });
    sw.set(P0, url, 'autoplay', true);

    sw.set(P0, url, 'mobile', true); await again();
    check('186 mobile site: the request and the page say Android Chrome', /Android.*Mobile Safari/.test(last()?.ua) && await js('/Mobile/.test(navigator.userAgent) && navigator.maxTouchPoints === 5'), { header: last()?.ua, page: await js('[navigator.userAgent, navigator.maxTouchPoints, navigator.platform]') });
    sw.set(P0, url, 'mobile', false); await again();
    check('186 mobile off: the desktop user agent again', !/Mobile/.test(last()?.ua) && await js('!/Mobile/.test(navigator.userAgent)'));

    const filter = () => js('getComputedStyle(document.documentElement).filter');
    sw.setDark(P0, wc, url, true);
    check('186 dark page applies at once, without a reload', !!await until(async () => /invert/.test(await filter()), 3000), await filter());
    await again();
    check('186 ... and on the next load', !!await until(async () => /invert/.test(await filter()), 3000));
    sw.setDark(P0, wc, url, false);
    check('186 dark off removes it at once', !!await until(async () => await filter() === 'none', 3000), await filter());

    const box = await js('(() => { const b = document.getElementById("ad").getBoundingClientRect(); return { x: b.x + 20, y: b.y + 20 }; })()');
    const labels = nav.contextMenuItems(tab, { x: box.x, y: box.y, editFlags: {} }, P0).map(i => i.label).filter(Boolean);
    check('186 the page menu offers Hide element with Inspect', labels.includes('Hide element') && labels.indexOf('Hide element') === labels.indexOf('Inspect element') - 2 && labels[labels.indexOf('Inspect element') - 1] === 'Identify font', labels); // §200 sits between
    const item = await sw.hide(P0, wc, box.x, box.y);
    const display = () => js('getComputedStyle(document.getElementById("ad")).display');
    check('186 Hide element hides the fixed bar under the pointer and names it', item?.label === 'Buy now' && !!await until(async () => await display() === 'none', 3000), { item, display: await display() });
    await again();
    check('186 ... it stays hidden on the next load', !!await until(async () => await display() === 'none', 3000));
    check('186 Show brings it back without a reload', sw.unhide(P0, wc, url, item.sel).ok && !!await until(async () => await display() === 'block', 3000) && sw.of(P0, url).hidden.length === 0);

    const visibleClutter = contents => contents.executeJavaScript(
      '["block-newsletterpopup", "share-bar", "WACLauncher__Button"].map(id => getComputedStyle(document.getElementById(id)).display !== "none")');
    const clutter = (contents, visible) => until(async () => !contents.isLoading() &&
      (await visibleClutter(contents).catch(() => [])).filter(v => v === visible).length === 3, 5000);
    await until(() => blocker.status().source !== 'domains', 15000);
    // Earlier suites may have replaced the shared engine with their own loopback lists.
    if (!blocker.status().lists.some(l => l.id === 'easylist-chat')) {
      const origin = new URL(url).origin;
      blocker._setListUrls(Object.fromEntries(blocker.LISTS.map(({ id }) => [id, origin + '/lists/' + id])));
      try {
        const next = blocker.status().nextCheck || Date.now();
        blocker._setNow(() => next + 1);
        const refreshed = await blocker._check();
        check('261 loopback refresh restores the bundled lists', refreshed?.ok, refreshed);
      } finally { blocker._setListUrls(null); blocker._setNow(null); }
    }
    await again();
    check('261 default hides newsletter, social and chat clutter', !!await clutter(wc, false), await visibleClutter(wc));
    const setBlocker = next => settings.set('blocker', { ...settings.get('blocker'), ...next });
    setBlocker({ annoyances: false }); await again();
    check('261 profile switch off shows all three widgets', !!await clutter(wc, true));
    const incognito = require('../incognito');
    await incognito.open(P0);
    try {
      const iw = mainExports.windowOf(incognito.childOf(P0));
      await iw.shellReady;
      const privateTab = iw.tabs.create({ url }), privateWC = iw.tabs.wcOf(privateTab);
      check('261 incognito starts with the parent switch off', !!await clutter(privateWC, true));
      setBlocker({ annoyances: true });
      await privateWC.loadURL(url);
      check('261 an open incognito follows the parent switch on', !!await clutter(privateWC, false));
    } finally { await incognito.closeFor(P0); }
    const siteTarget = { tabId: tab, url };
    const beforeToggle = seen.length;
    const siteToggle = await invoke('site:set', shell, { ...siteTarget, op: 'annoyances', value: false });
    await until(() => seen.length > beforeToggle);
    check('261 the shield switch shows clutter while ad blocking stays on', siteToggle.ok && !!await clutter(wc, true) && blocker.blockingFor(P0, url));
    sw.set(P0, url, 'annoyances', true);
    setBlocker({ enabled: false }); await again();
    check('261 turning off ad blocking also shows the widgets', !!await clutter(wc, true));
    setBlocker({ enabled: true, exceptions: [sw.of(P0, url).site] }); await again();
    check('261 a site with blocking off shows all three widgets', !!await clutter(wc, true));
    setBlocker({ exceptions: saved.blocker.exceptions }); await again();
    check('261 restoring site blocking hides the widgets again', !!await clutter(wc, false));

    // §188: a page load loses the tracking parameters the filter lists name (once the lists' engine is ready)
    if (await until(() => blocker.status().source !== 'domains', 15000)) {
      // an earlier suite in the same run may have swapped in its own lists, so the live engine says what to expect
      const input = url + '?gclid=abc&id=7&fbclid=def', want = blocker.cleanUrl(input, settings.get('blocker'));
      wc.loadURL(input).catch(() => {}); await until(() => !wc.isLoading() && /id=7/.test(wc.getURL()) && wc.getURL() === (want || input), 8000);
      check('188 tracking parameters are stripped from the address', wc.getURL() === (want || input) && (!want || want === url + '?id=7'), { got: wc.getURL(), want });
    } else check('188 the lists\' engine is ready', false, blocker.status());
    // §188: a failed load on a network behind a sign-in page opens that page in the tab, with HTTPS-only paused there
    const H = require('../https-only'), closed = http.createServer(); await new Promise(r => closed.listen(0, '127.0.0.1', r));
    const dead = 'http://127.0.0.1:' + closed.address().port + '/'; await new Promise(r => closed.close(r));
    H.setPortal({ url: url.replace('/page', '/portal'), fetch: async () => ({ status: 302, text: async () => '' }) });
    try {
      wc.loadURL(dead).catch(() => {});
      check('188 a Wi-Fi sign-in page in the way opens in the tab', !!await until(() => wc.getURL().endsWith('/portal') && H.inPortal(wc), 8000), wc.getURL());
    } finally { H.setPortal(null); }
    await wc.loadURL(url).catch(() => {});

    sw.set(P0, url, 'js', false); sw.setDark(P0, wc, url, true); await sw.hide(P0, wc, box.x, box.y);
    const r = sw.siteBroken(P0, url), now = sw.of(P0, url), site = now.site;
    check('186 Site broken? puts the switches back and turns the site\'s protections off', r.ok && now.js && now.autoplay && !now.mobile && !now.dark && !now.hidden.length &&
      settings.get('blocker').exceptions.includes(site) && settings.get('fingerprint').off.includes(site) && settings.get('cookieBanners').off.includes(site), { now, site });
    await again();
    check('261 Site broken? shows all three widgets', !!await clutter(wc, true));
    check('186 settings keep nothing for a site at its defaults', !Object.hasOwn(settings.get('siteSwitches').sites, site));
  } finally {
    for (const [k, v] of Object.entries(saved)) settings.set(k, v);
    if (tab && tabs.has(tab)) tabs.close(tab, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
