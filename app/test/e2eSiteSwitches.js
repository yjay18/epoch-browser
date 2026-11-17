// Hidden site switches (§186): JavaScript, autoplay, mobile site, dark page, hidden elements, Site broken? and Global
// Privacy Control, on a loopback page. Settings are put back afterwards.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, tabs, loaded, P0 }) => {
  const sw = require('../site-switches'), settings = require('../settings-store').of(P0), nav = require('../nav-extras');
  const saved = Object.fromEntries(['siteSwitches', 'blocker', 'fingerprint', 'cookieBanners'].map(k => [k, settings.get(k)]));
  const seen = [];
  const wav = (() => { const n = 8000 * 2, b = Buffer.alloc(44 + n); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44); return b; })();
  const page = '<!doctype html><title>Plain</title><script>document.title = "ran"</script><body style="font:16px sans-serif">' +
    '<audio id="a" src="/tone.wav" autoplay loop></audio><div id="ad" style="position:fixed;bottom:0;left:0;width:300px;height:80px;background:#c33;color:#fff">Buy now</div><p>Body text</p></body>';
  const server = http.createServer((req, res) => {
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
    check('186 the page menu offers Hide element beside Inspect', labels.includes('Hide element') && labels.indexOf('Hide element') === labels.indexOf('Inspect element') - 1, labels);
    const item = await sw.hide(P0, wc, box.x, box.y);
    const display = () => js('getComputedStyle(document.getElementById("ad")).display');
    check('186 Hide element hides the fixed bar under the pointer and names it', item?.label === 'Buy now' && !!await until(async () => await display() === 'none', 3000), { item, display: await display() });
    await again();
    check('186 ... it stays hidden on the next load', !!await until(async () => await display() === 'none', 3000));
    check('186 Show brings it back without a reload', sw.unhide(P0, wc, url, item.sel).ok && !!await until(async () => await display() === 'block', 3000) && sw.of(P0, url).hidden.length === 0);

    sw.set(P0, url, 'js', false); sw.setDark(P0, wc, url, true); await sw.hide(P0, wc, box.x, box.y);
    const r = sw.siteBroken(P0, url), now = sw.of(P0, url), site = now.site;
    check('186 Site broken? puts the switches back and turns the site\'s protections off', r.ok && now.js && now.autoplay && !now.mobile && !now.dark && !now.hidden.length &&
      settings.get('blocker').exceptions.includes(site) && settings.get('fingerprint').off.includes(site) && settings.get('cookieBanners').off.includes(site), { now, site });
    check('186 settings keep nothing for a site at its defaults', !Object.hasOwn(settings.get('siteSwitches').sites, site));
  } finally {
    for (const [k, v] of Object.entries(saved)) settings.set(k, v);
    if (tab && tabs.has(tab)) tabs.close(tab, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
