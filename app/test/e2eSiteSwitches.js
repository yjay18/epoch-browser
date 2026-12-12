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
  const nlText = fs.readFileSync(path.join(__dirname, '../adblock-lists/easylist-newsletters.txt'), 'utf8');
  const slMatch = /^([a-z0-9.-]+)##\+js\(set-cookie,\s*([a-zA-Z0-9_-]+),\s*([a-zA-Z0-9_-]+)\)$/m.exec(nlText);
  const slCookie = slMatch ? `${slMatch[2]}=${slMatch[3]}` : '';
  const files = new Map(blocker.LISTS.map(({ id }) => ['/lists/' + id, path.join(__dirname, '../adblock-lists', id + '.txt')]));
  const seen = [];
  const wav = (() => { const n = 8000 * 2, b = Buffer.alloc(44 + n); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44); return b; })();
  const page = '<!doctype html><title>Plain</title><script>document.title = "ran"</script><script src="/ame-newsletter-public.js"></script><body style="font:16px sans-serif">' +
    '<audio id="a" src="/tone.wav" autoplay loop></audio><div id="ad" style="position:fixed;bottom:0;left:0;width:300px;height:80px;background:#c33;color:#fff">Buy now</div><p>Body text</p><div role="dialog" id="block-newsletterpopup">Sign up</div>' +
    '<aside id="share-bar">Share</aside><button id="WACLauncher__Button">Chat</button></body>';
  const server = http.createServer((req, res) => {
    if (files.has(req.url)) {
      res.writeHead(200, { 'content-type': 'text/plain' });
      let text = fs.readFileSync(files.get(req.url), 'utf8');
      if (req.url === '/lists/easylist-newsletters' && slMatch) text += '\n' + slMatch[0].replace(slMatch[1], 'clutter.test') + '\n';
      return res.end(text);
    }
    seen.push({ path: req.url, ua: req.headers['user-agent'] || '', gpc: req.headers['sec-gpc'] || '' });
    if (req.url === '/ame-newsletter-public.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('window.annoyanceNetLoaded = true;'); }
    if (req.url === '/tone.wav') { res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length }); return res.end(wav); }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(page);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, url = 'http://127.0.0.1:' + port + '/page', clutterUrl = 'http://clutter.test:' + port + '/page', previous = tabs.activeId();
  let tab, setTab;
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
    const clearSlCookie = contents => slMatch
      ? contents.executeJavaScript(`document.cookie = ${JSON.stringify(slMatch[2] + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/')}; true`)
      : Promise.resolve();
    const netLoaded = contents => contents.executeJavaScript('!!window.annoyanceNetLoaded');
    const hasSlCookie = contents => contents.executeJavaScript(`document.cookie.includes(${JSON.stringify(slCookie)})`);
    const reloadClean = async (contents = wc) => {
      await clearSlCookie(contents);
      const n = seen.length;
      contents.reload();
      await until(() => seen.length > n && !contents.isLoading(), 8000);
      await until(() => contents.executeJavaScript('document.readyState').then(s => s === 'complete'), 5000);
    };
    await until(() => blocker.status().source !== 'domains', 15000);
    // Load the bundled lists with one real easylist-newsletters scriptlet rule mapped to clutter.test.
    check('261 bundled easylist-newsletters contains a set-cookie scriptlet rule', !!slMatch);
    {
      const origin = new URL(url).origin;
      blocker._setListUrls(Object.fromEntries(blocker.LISTS.map(({ id }) => [id, origin + '/lists/' + id])));
      try {
        const next = Math.max(Date.now(), blocker.status().nextCheck || 0) + 864e5;
        blocker._setNow(() => next);
        const refreshed = await blocker._check();
        check('261 loopback refresh loads the bundled lists and clutter scriptlet', refreshed?.ok, refreshed);
      } finally { blocker._setListUrls(null); blocker._setNow(null); }
    }
    await wc.loadURL(clutterUrl);
    await until(() => !wc.isLoading() && wc.getURL() === clutterUrl, 8000);
    check('261 default hides newsletter, social and chat clutter', !!await clutter(wc, false), await visibleClutter(wc));
    check('261 default applies annoyance network rules and scriptlets', !await netLoaded(wc) && await hasSlCookie(wc),
      { netLoaded: await netLoaded(wc), cookie: await js('document.cookie') });

    // Settings › Blocking control #annoyancesOn (and its master switch #blockOn).
    setTab = tabs.openSettings(); await loaded(setTab);
    const setWC = tabs.wcOf(setTab), I = code => setWC.executeJavaScript(code);
    await until(() => I("!!document.getElementById('annoyancesOn') && document.getElementById('annoyancesOn').checked && !document.getElementById('annoyancesOn').disabled"), 5000);
    await I("document.getElementById('annoyancesOn').click(); true");
    check('261 Settings #annoyancesOn turns Hide annoyances off', !!await until(() => !settings.get('blocker').annoyances && I("!document.getElementById('annoyancesOn').checked"), 5000));
    tabs.activate(tab);
    await reloadClean();
    check('261 profile switch off shows widgets and skips annoyance network rules and scriptlets',
      !!await clutter(wc, true) && await netLoaded(wc) && !await hasSlCookie(wc),
      { visible: await visibleClutter(wc), netLoaded: await netLoaded(wc), cookie: await js('document.cookie') });

    const setBlocker = next => settings.set('blocker', { ...settings.get('blocker'), ...next });
    const incognito = require('../incognito');
    await incognito.open(P0);
    try {
      const iw = mainExports.windowOf(incognito.childOf(P0));
      await iw.shellReady;
      const privateTab = iw.tabs.create({ url: clutterUrl }), privateWC = iw.tabs.wcOf(privateTab);
      await until(() => !privateWC.isLoading() && privateWC.getURL() === clutterUrl, 8000);
      check('261 incognito starts with the parent switch off', !!await clutter(privateWC, true) && await netLoaded(privateWC));
      await I("document.getElementById('annoyancesOn').click(); true");
      await until(() => settings.get('blocker').annoyances, 5000);
      await privateWC.loadURL(clutterUrl);
      await until(() => !privateWC.isLoading() && privateWC.getURL() === clutterUrl, 8000);
      check('261 an open incognito follows Settings #annoyancesOn back on', !!await clutter(privateWC, false) && !await netLoaded(privateWC) && await hasSlCookie(privateWC));
    } finally { await incognito.closeFor(P0); }

    // #blockOn master switch disables and unchecks #annoyancesOn in Settings.
    await I("document.getElementById('blockOn').click(); true");
    check('261 Settings #blockOn off disables and unchecks #annoyancesOn',
      !!await until(() => !settings.get('blocker').enabled && I("document.getElementById('annoyancesOn').disabled && !document.getElementById('annoyancesOn').checked"), 5000));
    await I("document.getElementById('blockOn').click(); true");
    check('261 Settings #blockOn on re-enables and checks #annoyancesOn',
      !!await until(() => settings.get('blocker').enabled && I("!document.getElementById('annoyancesOn').disabled && document.getElementById('annoyancesOn').checked"), 5000));
    tabs.close(setTab, { quiet: true }); setTab = null;

    // Shield control #shieldAnnoyances: real UI toggle sets per-site override and reloads.
    tabs.activate(tab);
    await reloadClean();
    check('261 clutter rules are active before clicking #shieldAnnoyances', !!await clutter(wc, false) && !await netLoaded(wc) && await hasSlCookie(wc));
    await until(() => shell.executeJavaScript(`activeId === ${tab} && active()?.url === ${JSON.stringify(clutterUrl)}`), 5000);
    await shell.executeJavaScript('openShield(); true');
    check('261 shield shows #shieldAnnoyances checked by default', !!await until(() => shell.executeJavaScript(
      "(() => { const b = document.getElementById('shieldAnnoyances'); return !!b && !b.hidden && b.getAttribute('aria-checked') === 'true'; })()"
    ), 5000));
    await clearSlCookie(wc);
    const beforeShieldClick = seen.length;
    await shell.executeJavaScript("document.getElementById('shieldAnnoyances').click(); true");
    await until(() => seen.length > beforeShieldClick && !wc.isLoading(), 8000);
    await until(() => js('document.readyState').then(s => s === 'complete'), 5000);
    check('261 clicking #shieldAnnoyances shows clutter, allows annoyance network/scriptlets, and keeps ad blocking on',
      sw.of(P0, clutterUrl).annoyances === false &&
      !!await until(() => shell.executeJavaScript("document.getElementById('shieldAnnoyances').getAttribute('aria-checked') === 'false'"), 5000) &&
      !!await clutter(wc, true) && await netLoaded(wc) && !await hasSlCookie(wc) && blocker.blockingFor(P0, clutterUrl),
      { sw: sw.of(P0, clutterUrl), netLoaded: await netLoaded(wc), cookie: await js('document.cookie') });
    await shell.executeJavaScript('closeShield(); true');

    // Verify master ad-blocking off and per-site exception still bypass annoyance filters (using a fresh override on).
    sw.set(P0, clutterUrl, 'annoyances', true);
    setBlocker({ enabled: false }); await reloadClean();
    check('261 turning off ad blocking also shows the widgets and allows annoyance requests', !!await clutter(wc, true) && await netLoaded(wc) && !await hasSlCookie(wc));
    setBlocker({ enabled: true, exceptions: [sw.of(P0, clutterUrl).site] }); await reloadClean();
    check('261 a site with blocking off shows all three widgets', !!await clutter(wc, true) && await netLoaded(wc) && !await hasSlCookie(wc));
    setBlocker({ exceptions: saved.blocker.exceptions }); await reloadClean();
    check('261 restoring site blocking hides the widgets and blocks annoyances again', !!await clutter(wc, false) && !await netLoaded(wc) && await hasSlCookie(wc));

    // §357: retry affects this document alone, including requests, cosmetics and scriptlets.
    const S = code => shell.executeJavaScript(code, true);
    const readSettings = () => Object.keys(saved).map(key => settings.get(key));
    const beforeRetry = JSON.stringify(readSettings());
    const clickAndWait = async button => {
      const count = seen.length;
      await S("document.getElementById(" + JSON.stringify(button) + ").click(); true");
      return until(() => seen.length > count && !wc.isLoading() && S('shieldMenu.hidden && !active().loading'), 8000);
    };
    const openControls = async () => {
      await S('openShield(); true');
      return until(() => S("!shieldMenu.hidden && !document.getElementById('siteJs').disabled"), 5000);
    };
    await clearSlCookie(wc);
    await openControls();
    const clicked = await clickAndWait('siteRetry');
    check('357 retry pauses one page, shows Paused, and preserves protections and saved choices',
      !!clicked && blocker.pausedFor(P0,wc,clutterUrl) && await S("active().blockingPaused && document.getElementById('blockedCount').textContent==='Paused'") &&
      !!await clutter(wc, true) && await netLoaded(wc) && !await hasSlCookie(wc) && last()?.gpc==='1' && JSON.stringify(readSettings())===beforeRetry,
      [!!clicked, blocker.pausedFor(P0,wc,clutterUrl), await netLoaded(wc), await visibleClutter(wc), last()?.gpc]);
    const other = tabs.create({url:clutterUrl});
    try {
      await loaded(other);
      const second = tabs.wcOf(other);
      check('357 a second tab on the same origin still filters requests and clutter',
        !blocker.pausedFor(P0,second,clutterUrl) && !!await clutter(second,false) && !await netLoaded(second) && blocker.pausedFor(P0,wc,clutterUrl));
    } finally { tabs.close(other,{quiet:true}); tabs.activate(tab); }
    await until(()=>S('activeId === '+tab),5000);
    await openControls();
    const restoreLabel = await S("document.getElementById('siteRetry').textContent");
    check('357 Restore blocking and reload reapplies the filters without a saved change',
      restoreLabel==='Restore blocking and reload' && !!await clickAndWait('siteRetry') && !blocker.pausedFor(P0,wc,clutterUrl) &&
      !!await clutter(wc,false) && !await netLoaded(wc) && JSON.stringify(readSettings())===beforeRetry, restoreLabel);
    await openControls();
    const againPaused = !!await clickAndWait('siteRetry') && blocker.pausedFor(P0,wc,clutterUrl);
    await reloadClean();
    check('357 an ordinary reload ends the retry even at the same address', againPaused && !blocker.pausedFor(P0,wc,clutterUrl) &&
      !!await clutter(wc,false) && !await netLoaded(wc) && await hasSlCookie(wc));
    await openControls();
    check('357 review names the affected site and changes and starts on Cancel',
      await S("document.getElementById('siteBroken').click(); document.activeElement.id==='siteReviewCancel' && document.getElementById('siteReviewTitle').textContent.includes('clutter.test') && document.getElementById('siteReviewChanges').textContent.includes('Blocking off')"));
    check('357 Escape leaves all saved choices unchanged and restores focus to the opener',
      await S("onEscape(); !shieldMenu.hidden && document.activeElement.id==='siteBroken'") && JSON.stringify(readSettings())===beforeRetry);
    await S("document.getElementById('siteBroken').click(); true");
    check('357 a reviewed reset changes the site only on Save', !!await clickAndWait('siteReviewSave') &&
      !blocker.blockingFor(P0,clutterUrl) && !!await clutter(wc,true) && await netLoaded(wc));
    await openControls();
    check('357 Undo returns all four preferences and reloads under the saved policy',
      await S("!document.getElementById('siteUndoReset').hidden") && !!await clickAndWait('siteUndoReset') &&
      JSON.stringify(readSettings())===beforeRetry && !!await clutter(wc,false) && !await netLoaded(wc));
    await S('closeShield();true');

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
    await wc.loadURL(clutterUrl).catch(() => {});
    await until(() => !wc.isLoading() && wc.getURL() === clutterUrl, 8000);

    // Set an active per-site annoyances: false override BEFORE calling Site broken?, and verify Site broken? clears it.
    sw.set(P0, clutterUrl, 'js', false); sw.setDark(P0, wc, clutterUrl, true); await sw.hide(P0, wc, box.x, box.y);
    sw.set(P0, clutterUrl, 'annoyances', false);
    const beforeBroken = sw.of(P0, clutterUrl);
    check('261 per-site annoyances: false override is stored before Site broken?',
      beforeBroken.annoyances === false && settings.get('siteSwitches').sites[beforeBroken.site]?.annoyances === false, beforeBroken);
    const r = sw.siteBroken(P0, clutterUrl), now = sw.of(P0, clutterUrl), site = now.site;
    check('186 Site broken? puts the switches back (including annoyances) and turns the site\'s protections off', r.ok && now.js && now.autoplay && now.annoyances && !now.mobile && !now.dark && !now.hidden.length &&
      settings.get('blocker').exceptions.includes(site) && settings.get('fingerprint').off.includes(site) && settings.get('cookieBanners').off.includes(site), { now, site });
    await reloadClean();
    check('261 Site broken? shows all three widgets and skips annoyance rules', !!await clutter(wc, true) && await netLoaded(wc) && !await hasSlCookie(wc));
    check('186 settings keep nothing for a site at its defaults', !Object.hasOwn(settings.get('siteSwitches').sites, site));
  } finally {
    await shell.executeJavaScript('closeShield(); true').catch(() => {});
    for (const [k, v] of Object.entries(saved)) settings.set(k, v);
    if (setTab && tabs.has(setTab)) tabs.close(setTab, { quiet: true });
    if (tab && tabs.has(tab)) tabs.close(tab, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
