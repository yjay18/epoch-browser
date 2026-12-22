// Pass D1 (ARCHITECTURE.md 25): picture in picture, incognito windows, split view, PDF and print, spellcheck, ad and
// tracker blocking. Only fakes reach the OS (no floating PiP window, print dialog, save panel or macOS dictionary), the
// filter lists come from a local server, every window stays hidden, and the data is the throwaway profile's.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

// a fixture PDF with one line of text (no external tools)
function makePdf(text) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>'];
  const stream = `BT /F1 36 Tf 72 700 Td (${text}) Tj ET`;
  objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let s = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(s + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`, 'latin1');
}
// a playing <video> with real frames: a canvas stream (no media files, no network); audible unless attrs mute it
const VIDEO = (attrs = '', w = 640, h = 360) => `<video id=v autoplay playsinline ${attrs} width=${w} height=${h}></video><script>
const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d'); let n = 0;
setInterval(() => { g.fillStyle = 'hsl(' + (n++ % 360) + ',80%,50%)'; g.fillRect(0, 0, 320, 180); }, 40);
v.srcObject = c.captureStream(25); v.play().catch(() => {});</script>`;

module.exports = async h => {
  const { S, check, until, sleep, tabs, W, loaded, P0, PB, mainExports, visible, app, userData, card, clickCard, invoke } = h;
  const only = h.only ? String(h.only).split(',') : null, part = n => !only || only.includes(n);
  const { Menu, session } = require('electron');
  const pip = require('../pip'), incognito = require('../incognito'), split = require('../split'), print = require('../print'), blocker = require('../blocker');
  const tabsMod = require('../tabs'), settings = require('../settings-store').of(P0), navExtras = require('../nav-extras'), history = require('../history');
  const plugins = require('../plugins'), profiles = require('../profiles');
  const Wr = mainExports.windowOf(P0), dl = app.getPath('downloads'), FIX = path.join(__dirname, '..', 'adblock-lists', 'fixture'), pdf = makePdf('Epoch fixture PDF');
  const hits = []; // { host, path, cookie }
  // the owner's own click, in the page margin (never on a frame): a real input event, which an agent's scripted step is not
  const ownerClick = async wc => { for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 4, y: 4, button: 'left', clickCount: 1 }); await sleep(150); };
  const server = http.createServer((req, res) => {
    const host = String(req.headers.host || '').split(':')[0], p = req.url.split('?')[0], port = server.address().port;
    hits.push({ host, path: p, url: req.url, cookie: req.headers.cookie || '' });
    const html = (title, body) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(`<!doctype html><title>${title}</title>${body}`); };
    if (p.startsWith('/lists/')) { // the fixture filter lists (adblock-lists/fixture), standing in for easylist.to and uBlock's servers
      const f = path.join(FIX, path.basename(p));
      if (!fs.existsSync(f)) { res.statusCode = 404; return res.end(); }
      res.setHeader('content-type', 'text/plain'); return res.end(fs.readFileSync(f));
    }
    if (p === '/d1/doc.pdf') { res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': pdf.length }); return res.end(pdf); }
    if (p === '/d1/dl.pdf') { res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="dl.pdf"', 'content-length': pdf.length }); return res.end(pdf); }
    if (p === '/d1/incog.txt') { res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="incognito-report.txt"', 'content-length': 11 }); return res.end('dot report\n'); }
    if (p === '/d1/pixel.gif') { // a tracker pixel that sets a long-lived cookie
      res.writeHead(200, { 'content-type': 'image/gif', 'set-cookie': 'trk=from-incognito; Max-Age=86400; Path=/', 'cache-control': 'max-age=86400' });
      return res.end(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64'));
    }
    if (/\.(js|gif)$/.test(p)) { res.setHeader('content-type', p.endsWith('.js') ? 'text/javascript' : 'image/gif'); return res.end(p.endsWith('.js') ? '/* ok */' : Buffer.from('R0lGODlhAQABAAAAACw=', 'base64')); }
    if (p === '/d1/video') return html('Video', VIDEO());
    if (p === '/d1/video-off') return html('No PiP', VIDEO('disablepictureinpicture'));
    if (p === '/d1/video-muted') return html('Hero', VIDEO('muted loop'));
    if (p === '/d1/video-small') return html('Clip', VIDEO('', 160, 90));
    // another site's player that moves the whole tab as soon as it gets a user activation (an ad or a hostile embed)
    if (p === '/d1/busy') return html('Player', VIDEO() + `<script>setInterval(() => { if (navigator.userActivation.isActive) top.location = 'http://landing.test:${port}/d1/page?t=Landing'; }, 30);</script>`);
    if (p === '/d1/news') return html('News', `<p>article</p><iframe src="http://embed.test:${port}/d1/busy" allow="picture-in-picture" width=700 height=400></iframe>`);
    if (p === '/d1/embed') return html('Embed', `<iframe src="http://embed.test:${port}/d1/video" allow="picture-in-picture" width=700 height=400></iframe>`);
    if (p === '/d1/set-cookie') { res.setHeader('set-cookie', `${new URL(req.url, 'http://x').searchParams.get('name') || 'secret'}=incog; Path=/; Max-Age=3600`); return html('Cookie', '<p>set</p>'); }
    if (p === '/d1/spell') return html('Spell', '<textarea id=t spellcheck=true>teh</textarea>');
    if (p === '/d1/track') return html('Track', `<p>track</p><script src="http://www.quantserve.com:${port}/collect-d1.js"></script>`);
    if (p === '/d1/ads') return html('Ads', `<div class="ad-box">ad box</div><div class="sponsored">sponsored</div><div class="from-include">included</div>
      <div class="styled" style="width:10px;height:10px">styled</div><div id="urlish" style="background:url(data:,)">kept</div><p class="keep">article</p>
      <script src="http://tracker.test:${port}/t.js"></script><img src="http://pixel.test:${port}/p.gif"><script src="http://include-tracker.test:${port}/i.js"></script>
      <script src="http://www.quantserve.com:${port}/collect-ads.js"></script>`);
    const q = new URL(req.url, 'http://x').searchParams.get('t');
    return html(q || 'D1 page', `<h1>${q || 'D1 page'}</h1><p>split and print fixture</p>`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const PORT = server.address().port, at = (host, p) => `http://${host}:${PORT}${p}`;
  const st = id => tabs.list().tabs.find(t => t.id === id) || {};
  const labels = items => items.map(i => i.type === 'separator' ? '-' : i.label);
  const opened = new Set(), open = url => { const id = tabs.create({ url }); opened.add(id); return id; };
  const close = id => { if (tabs.list().tabs.some(t => t.id === id)) tabs.close(id); opened.delete(id); };
  const savedPip = settings.get('pip'), savedSpell = settings.get('spellcheck'), savedBlocker = settings.get('blocker');
  const savedLayout = JSON.parse(JSON.stringify(plugins.of(P0).data.layout || {}));
  let r;
  try {
    // =========================== picture in picture (25.3), fake mode: never a real floating window ===========================
    if (part('pip')) {
      const marked = wc => wc.mainFrame.executeJavaScript(`!!document.querySelector('[data-epoch-pip="1"]')`);
      check('picture in picture uses its fake in tests (no floating window ever opens)', pip._fake() === true);
      const A = open(at('127.0.0.1', '/d1/video'));
      check('a playing video marks its tab and shows the bar\'s picture-in-picture button', !!await until(() => st(A).video === true, 12000)
        && !!await until(() => visible('#pip')), st(A));
      await S(`document.getElementById('pip').click(); true`);
      check('the button pops the video out', !!await until(() => st(A).pip === true) && await marked(W(A))
        && !!await until(() => S(`document.getElementById('pip').getAttribute('aria-pressed') === 'true'`)), st(A));
      check('the tab shows the picture-in-picture glyph in the strip', !!await until(() => S(`(t => !!t && !t.querySelector('.pipmark').hidden)(document.querySelector('.tab:not(.leaving)[aria-selected=true]'))`)));
      await S(`run('/pip')`);
      check('/pip brings it back', !!await until(() => st(A).pip === false) && !await marked(W(A)));
      const B = open(at('127.0.0.1', '/d1/page?t=Plain'));
      check('auto: switching away from a playing video pops it out', !!await until(() => st(A).pip === true, 8000) && await marked(W(A)), st(A));
      tabs.activate(A);
      check('auto: coming back ends it', !!await until(() => st(A).pip === false, 6000) && !await marked(W(A)), st(A));
      await pip.toggle(P0, A); tabs.activate(B); await sleep(400); tabs.activate(A); await sleep(800);
      check('a picture in picture you started stays when you come back', st(A).pip === true, st(A));
      await pip.toggle(P0, A);
      settings.set('pip', { auto: false }); tabs.activate(B); await sleep(900);
      check('with auto off, switching away leaves the video in the page', st(A).pip !== true && !await marked(W(A)), st(A));
      settings.set('pip', savedPip); tabs.activate(A); await sleep(200);
      // auto picture in picture hands the page a user activation: only once the owner has used the page, and only for a
      // video worth popping out (audible, at least 320x180)
      await W(A).executeJavaScript(`document.getElementById('v').pause(); true`); await until(() => st(A).video === false); // A out of the way
      const U = open(at('127.0.0.1', '/d1/video')); await until(() => st(U).video === true, 12000);
      tabs.activate(B); await sleep(1200);
      check('auto: never for a page the owner has not used (no gesture handed to it)', st(U).pip !== true && !await marked(W(U))
        && await W(U).executeJavaScript('navigator.userActivation.hasBeenActive') === false, st(U));
      tabs.activate(U); await W(U).executeJavaScript('0', true); // what the agent's scripted step gives a visible tab: an activation, no input
      tabs.activate(B); await sleep(1200);
      check('auto: never for a video only the agent used (front-screen agent: a scripted gesture is not the owner)', st(U).pip !== true && !await marked(W(U)), st(U));
      tabs.activate(U); await ownerClick(W(U));
      tabs.activate(B);
      check('auto: once the owner has used it, switching away pops the video out', !!await until(() => st(U).pip === true, 8000), st(U));
      tabs.activate(U); await until(() => st(U).pip === false, 6000); close(U);
      const MU = open(at('127.0.0.1', '/d1/video-muted')); await until(() => st(MU).video === true, 12000); await ownerClick(W(MU));
      tabs.activate(B); await sleep(1200);
      check('auto: a muted background video stays in the page (its button still shows)', st(MU).video === true && st(MU).pip !== true && !await marked(W(MU)), st(MU));
      close(MU);
      const SM = open(at('127.0.0.1', '/d1/video-small')); await loaded(SM); await sleep(1500); // kept: the button would show by now
      check('a small clip (160x90) shows no picture-in-picture button', st(SM).video !== true, st(SM));
      close(SM); tabs.activate(A); await W(A).executeJavaScript(`document.getElementById('v').play(); true`); await until(() => st(A).video === true);
      const C = open(at('127.0.0.1', '/d1/video-off')); await loaded(C); await sleep(1500); // kept: the button would show by now
      r = await pip.toggle(P0, C);
      check('a video with disablePictureInPicture is never popped out', r.error === 'not-found' && r.message === 'no video to pop out here' && st(C).video !== true, r);
      r = await S(`epoch.pip.toggle()`);
      check('the bar says so in the page\'s words', r.error === 'not-found', r);
      const E = open(at('127.0.0.1', '/d1/embed'));
      check('a video in a cross-origin frame counts', !!await until(() => st(E).video === true, 12000), st(E));
      const frame = () => W(E).mainFrame.framesInSubtree.find(f => f !== W(E).mainFrame && f.url.includes('embed.test'));
      r = await pip.toggle(P0, E);
      check('the button never hands another site\'s frame a gesture: it asks for a right-click on that video', r.error === 'not-found'
        && r.message === 'right-click the video to pop it out' && await frame().executeJavaScript('navigator.userActivation.hasBeenActive') === false, r);
      navExtras.contextMenuItems(E, { mediaType: 'video', mediaFlags: { canShowPictureInPicture: true }, editFlags: {}, x: 10, y: 10, frame: frame() }, P0)
        .find(i => i.label === 'Picture in picture').click();
      check('the right-clicked video in the frame pops out from its context menu', !!await until(() => st(E).pip === true)
        && await frame().executeJavaScript(`!!document.querySelector('[data-epoch-pip="1"]')`), st(E));
      await pip.toggle(P0, E); await until(() => st(E).pip === false);
      // a hostile embed that moves the whole tab once it has an activation: auto picture in picture never gives it one
      const N = open(at('news.test', '/d1/news')); await until(() => st(N).video === true, 12000); await ownerClick(W(N));
      const newsUrl = W(N).getURL(); tabs.activate(B); await sleep(2500); // kept: room for the hostile frame to try
      const busy = W(N).mainFrame.framesInSubtree.find(f => f.url.includes('/d1/busy'));
      check('auto: another site\'s frame is never popped out or activated, so it cannot move the hidden tab', W(N).getURL() === newsUrl && st(N).pip !== true
        && !!busy && await busy.executeJavaScript('navigator.userActivation.hasBeenActive') === false && !hits.some(x => x.host === 'landing.test'), { url: W(N).getURL(), pip: st(N).pip });
      r = await pip.toggle(P0, N);
      check('... nor by the button', r.error === 'not-found' && W(N).getURL() === newsUrl && !hits.some(x => x.host === 'landing.test'), r);
      close(N);
      navExtras.contextMenuItems(E, { mediaType: 'video', mediaFlags: { canShowPictureInPicture: true }, editFlags: {}, x: 10, y: 10, frame: frame() }, P0)
        .find(i => i.label === 'Picture in picture').click(); await until(() => st(E).pip === true);
      r = await pip.toggle(P0, A);
      check('one picture in picture at a time: a new one ends the other', r.ok && !!await until(() => st(A).pip === true && st(E).pip === false), [st(A).pip, st(E).pip]);
      const items = labels(navExtras.contextMenuItems(A, { mediaType: 'video', mediaFlags: { canShowPictureInPicture: true }, editFlags: {}, x: 10, y: 10 }, P0));
      check('a video\'s context menu has Picture in picture', items.includes('Picture in picture'), items);
      W(A).loadURL(at('127.0.0.1', '/d1/page?t=Away'));
      check('leaving the page ends it', !!await until(() => st(A).pip === false && st(A).video === false, 8000), st(A));
      check('Document Picture-in-Picture is there for sites that use it (read only, never called)',
        await W(B).executeJavaScript(`typeof window.documentPictureInPicture === 'object' && typeof documentPictureInPicture.requestWindow === 'function'`));
      for (const id of [A, B, C, E]) close(id);
    }

    // =========================== ad and tracker blocking (25.8): shipped lists, then fixture lists from a local server ===========================
    if (part('ads')) {
      const ready = await until(() => blocker.status().source !== 'domains' && blocker.status(), 60000);
      check('the shipped filter lists become the engine without delaying startup', !!ready && ['shipped', 'cache'].includes(ready.source) && ready.rules > 100000
        && ['easylist', 'easyprivacy', 'ublock-filters', 'ublock-privacy', 'ublock-unbreak', 'ublock-quick-fixes', 'epoch-domains'].every(id => ready.lists.some(l => l.id === id)), ready && { ...ready, lists: ready.lists.map(l => l.id) });
      r = await S(`epoch.blocker.status()`);
      check('blocker:status reaches the bar', r.ok && r.rules === blocker.status().rules, r.source);
      const fetched = [], realFetch = globalThis.fetch;
      globalThis.fetch = (u, o) => { fetched.push(String(u)); return realFetch(u, o); };
      try {
        blocker._setListUrls({ easylist: at('127.0.0.1', '/lists/easylist.txt'), easyprivacy: at('127.0.0.1', '/lists/easyprivacy.txt') });
        const fresh = blocker.status().updatedAt; if (fresh) blocker._setNow(() => fresh + 432e5); // shipped lists age in real time: test half a day after they were fetched
        r = await blocker._check();
        check('the hourly check does nothing while the lists are under a day old', r === null && !fetched.length, r);
        const later = Date.now() + 8 * 864e5; blocker._setNow(() => later);
        r = await blocker._check();
        const cache = path.join(userData, 'Shared', 'adblock'), mode = f => fs.statSync(path.join(cache, f)).mode & 0o777;
        check('a week on, the lists update from the (local) list servers only, sub-lists included', r && r.ok && r.updatedAt === later && fetched.length >= 3
          && fetched.every(u => new URL(u).hostname === '127.0.0.1') && fetched.some(u => u.endsWith('/more.txt')), { r, fetched });
        const s = blocker.status(), meta = JSON.parse(fs.readFileSync(path.join(cache, 'lists.json'), 'utf8'));
        check('the new engine is cached for the install, owner-only', s.source === 'cache' && s.updatedAt === later && mode('engine.bin') === 0o600 && mode('lists.json') === 0o600
          && meta.fetchedAt === later && Object.keys(meta.lists).join() === 'easylist,easyprivacy,epoch-domains', { s: s.source, lists: Object.keys(meta.lists) });
        // Settings › Blocking: the filter lists row and Update now (epochInternal.blocker.update)
        const SET = tabs.openSettings(); opened.add(SET); const swc = W(SET), I = js => swc.executeJavaScript(js);
        await until(() => !swc.isLoading() && I(`document.querySelectorAll('#filterLists li').length >= 2`), 8000);
        await I(`openSettingsSection('browsing'); openSettingsSection('blocking'); true`);
        check('Settings › Blocking lists the filter lists with their rules', await I(`(t => t.includes('EasyList') && t.includes('EasyPrivacy') && /\\d/.test(t))(document.getElementById('filterLists').textContent)`)
          && await I(`document.getElementById('listsWhen').textContent.startsWith('updated ')`), await I(`document.getElementById('filterLists').textContent + ' | ' + document.getElementById('listsWhen').textContent`));
        const n = fetched.length;
        await I(`document.getElementById('listsUpdate').click(); true`);
        check('Update now fetches the lists again', !!await until(() => fetched.length > n && !blocker.status().busy && I(`!document.getElementById('listsUpdate').disabled`), 10000), fetched.length - n);
        await I("openSettingsSection('general')");
        check('General shows Browsing before Downloads, with both switches on', await I(`(b => !!b && !b.hidden && Number(b.style.order) < Number(document.getElementById('s-downloads').style.order) && document.getElementById('pipAuto').checked && document.getElementById('spellOn').checked)(document.getElementById('s-browsing'))`));
        await I(`document.getElementById('pipAuto').click(); true`);
        check('the Picture in picture switch turns auto off', !!await until(() => settings.get('pip').auto === false), settings.get('pip'));
        await I(`document.getElementById('pipAuto').click(); true`); await until(() => settings.get('pip').auto === true);
        await I(`document.getElementById('spellOn').click(); true`);
        const webSes = session.fromPartition(require('../spaces').of(P0).partitionOf('home'));
        check('the Check spelling switch turns the spellchecker off in the profile\'s sessions', !!await until(() => settings.get('spellcheck').enabled === false && !webSes.isSpellCheckerEnabled()), settings.get('spellcheck'));
        await I(`document.getElementById('spellOn').click(); true`); await until(() => settings.get('spellcheck').enabled === true);
        close(SET);
      } finally { blocker._setListUrls(null); blocker._setNow(null); globalThis.fetch = realFetch; }
      const cfg = { enabled: true, exceptions: [] };
      check('the lists decide: a third-party tracker is blocked, its exception rule lets one file through',
        !!blocker.verdict('http://tracker.test/t.js', 'http://fixture.test/', 'script', cfg) && blocker.verdict('http://tracker.test/allowed.js', 'http://fixture.test/', 'script', cfg) === null);
      check('sign-in, captcha and payment flows are never blocked, even when a list names them',
        ['https://accounts.google.com/gsi/client', 'https://challenges.cloudflare.com/turnstile/v0/api.js', 'https://js.stripe.com/v3/', 'https://www.recaptcha.net/recaptcha/api.js']
          .every(u => blocker.verdict(u, 'https://fixture.test/', 'script', cfg) === null)
        && blocker.verdict('http://tracker.test/t.js', 'https://accounts.google.com/signin', 'script', cfg) === null);
      check('a page load is never blocked', blocker.verdict('http://tracker.test/', '', 'mainFrame', cfg) === null);
      const AD = open(at('fixture.test', '/d1/ads')); await loaded(AD);
      const style = (sel, prop = 'display') => W(AD).executeJavaScript(`getComputedStyle(document.querySelector(${JSON.stringify(sel)}))[${JSON.stringify(prop)}]`);
      const fromAd = p => hits.some(x => x.path === p);
      check('third-party trackers on the page are blocked and counted', !!await until(() => st(AD).blocked >= 4, 8000) && !fromAd('/t.js') && !fromAd('/p.gif') && !fromAd('/i.js') && !fromAd('/collect-ads.js'), st(AD).blocked);
      check('cosmetic filtering hides the leftover ad boxes (generic, per-site and from a sub-list)', !!await until(async () => await style('.ad-box') === 'none' && await style('.sponsored') === 'none' && await style('.from-include') === 'none', 8000)
        && await style('.keep') !== 'none', [await style('.ad-box'), await style('.sponsored'), await style('.from-include')]);
      check('list styles and url() selectors never reach the page (hiding rules only)', await style('.styled') !== 'none' && await style('.styled', 'backgroundImage') === 'none' && await style('#urlish') !== 'none'
        && !hits.some(x => x.host === 'evil.test'));
      check('the shield shows the count on the page', !!await until(() => S(`/^\\d+$/.test(document.getElementById('blockedCount').textContent) && !document.getElementById('blocked').hidden`)));
      await S(`document.getElementById('blocked').click(); true`);
      check('the shield opens its menu: the count, the site switch and when the lists were updated', !!await until(() => visible('#shieldMenu'))
        && await S(`/^\\d+ blocked on this page$/.test(document.getElementById('shieldCount').textContent) && document.getElementById('shieldSite').getAttribute('aria-checked') === 'true'`)
        && !!await until(() => S(`document.getElementById('shieldWhen').textContent.startsWith('Lists updated ')`)), await S(`document.getElementById('shieldMenu').textContent`));
      const before = hits.length;
      await S(`document.getElementById('shieldSite').click(); true`);
      check('Don\'t block on this site: the page reloads with everything let through', !!await until(() => settings.get('blocker').exceptions.includes('fixture.test')
        && hits.slice(before).some(x => x.path === '/t.js') && st(AD).blocking === false, 8000) && !await visible('#shieldMenu'), settings.get('blocker').exceptions);
      check('and nothing is hidden there; the shield says off', !!await until(async () => await style('.ad-box') !== 'none', 6000) && !!await until(() => S(`document.getElementById('blockedCount').textContent === 'off'`)));
      await S(`document.getElementById('blocked').click(); true`); await until(() => visible('#shieldMenu'));
      await S(`document.getElementById('shieldSite').click(); true`);
      check('switching it back blocks again', !!await until(() => !settings.get('blocker').exceptions.includes('fixture.test') && st(AD).blocking === true && st(AD).blocked >= 4, 8000), st(AD));
      const UN = open(at('unhide.test', '/d1/ads')); await loaded(UN);
      const unhid = await until(() => W(UN).executeJavaScript(`getComputedStyle(document.querySelector('.from-include')).display === 'none'`), 8000); // the generic rules did run there
      check('a list\'s per-site unhide rule wins on that site', !!unhid && await W(UN).executeJavaScript(`getComputedStyle(document.querySelector('.ad-box')).display !== 'none'`));
      close(UN); close(AD);
    }

    // =========================== incognito windows (25.4) ===========================
    if (part('incog')) {
      const skip = /^(Partitions\/|Shared\/adblock|downloads\/|Code Cache|Session Storage|Crashpad|GPUCache|DawnGraphiteCache|DawnWebGPUCache|blob_storage|Shared Dictionary|SharedStorage|WebStorage|Network|Cookies|Local Storage|IndexedDB|Service Worker|Dictionaries|Trust Tokens|Preferences|Local State|Profiles\/default\/(bookmarks|history|session|usage|downloads)\.json|.*\.(log|tmp|pma)$)/;
      const tree = () => fs.readdirSync(userData, { recursive: true }).map(String).filter(f => !skip.test(f)).sort();
      await sleep(1600); // the parent's own saves settle first
      const treeBefore = tree();
      r = await S(`epoch.incognito.state()`);
      check('a normal window is not incognito', r.ok && r.incognito === false && r.parent === null, r);
      await S(`run('/incognito')`);
      const Pi = await until(() => incognito.childOf(P0)), IW = Pi && mainExports.windowOf(Pi);
      check('/incognito opens the profile\'s incognito window, hidden in tests, titled Epoch Browser · incognito', !!IW && Pi.incognito && Pi.parent === P0 && !IW.win.isVisible()
        && IW.win.getTitle() === 'Epoch Browser · incognito', Pi && { id: Pi.id, title: IW && IW.win.getTitle() });
      r = await S(`epoch.incognito.open()`);
      check('one incognito window per profile: asking again focuses it', r.ok && incognito.childOf(P0) === Pi && mainExports.windowOf(Pi) === IW);
      await IW.shellReady;
      const I = js => IW.shellView.webContents.executeJavaScript(js, true), m = IW.tabs, ses = session.fromPartition(Pi.partition);
      check('its bar has the incognito look and says incognito', !!await until(() => I(`document.documentElement.classList.contains('incognito') && document.querySelector('#profile .pn').textContent === 'incognito'`)));
      r = await I(`epoch.incognito.state()`);
      check('incognito:state names the parent; AI starts off', r.ok && r.incognito && r.ai === false && r.parent.id === P0.id && r.parent.name === P0.name, r);
      check('its session is in memory, never a persist: partition, never the parent\'s', !Pi.partition.startsWith('persist:') && !ses.isPersistent()
        && Pi.dir.startsWith('/dev/null/'), Pi.partition);
      await S(`(async () => { await epoch.nav.go(${JSON.stringify(at('parent.test', '/d1/set-cookie?name=parentonly'))}); return true; })()`); // the parent sets its own cookie
      await until(() => hits.some(x => x.host === 'parent.test'));
      await I(`epoch.nav.go(${JSON.stringify(at('incog.test', '/d1/set-cookie'))})`);
      const id = m.activeId();
      await until(() => m.wcOf(id) && !m.wcOf(id).isLoading() && m.wcOf(id).getURL().endsWith('/d1/set-cookie'), 8000);
      const parentSes = session.fromPartition(require('../spaces').of(P0).partitionOf('home'));
      const inC = await ses.cookies.get({ name: 'secret' }), outC = await parentSes.cookies.get({ name: 'secret' });
      await I(`epoch.nav.go(${JSON.stringify(at('parent.test', '/d1/page?t=peek'))})`);
      await until(() => hits.some(x => x.host === 'parent.test' && x.url.includes('peek')), 8000);
      check('cookies never cross: incognito\'s stay there, the parent\'s are not sent', m.wcOf(id).session === ses && inC.length === 1 && outC.length === 0
        && hits.find(x => x.host === 'parent.test' && x.url.includes('peek')).cookie === '', { inC: inC.length, outC: outC.length });
      await sleep(300);
      check('its visits are not in the parent\'s history', !history.of(P0).search('incog.test', { limit: 50 }).some(x => String(x.url).includes('incog.test'))
        && !history.of(P0).search('peek', { limit: 50 }).some(x => String(x.url).includes('peek')));
      // AI and agents: off until the owner turns them on for this window; channels that would write are always off
      const isw = IW.shellView.webContents;
      r = await I(`epoch.agent.ask('hello')`);
      check('AI is off in an incognito window', r.error === 'incognito' && r.message === 'AI is off in this window', r);
      const ISET = m.openSettings(); await until(() => m.wcOf(ISET) && !m.wcOf(ISET).isLoading(), 8000); // its settings tab: the memory copy
      const offs = await Promise.all([['keys:set', isw], ['history:delete', isw], ['profiles:create', isw], ['lab:open', isw], ['privacy:clear', m.wcOf(ISET)],
        ['vault:list', m.wcOf(ISET)], ['plugins:configure', m.wcOf(ISET)], ['settings:pick-downloads-dir', m.wcOf(ISET)]].map(async ([ch, from]) => [ch, await invoke(ch, from, {})]));
      m.close(ISET);
      check('channels that would write outside the window are refused there', offs.every(([, x]) => x && x.error === 'incognito' && x.message === 'not in an incognito window'), offs.filter(([, x]) => !x || x.error !== 'incognito'));
      await I(`window.__upd = []; epoch.on('incognito:update', d => __upd.push(d)); true`);
      r = await I(`epoch.incognito.setAi(true)`);
      check('AI can be turned on for this window only, and its bar hears it', r.ok && r.ai === true && !!await until(() => I(`__upd.some(d => d.ai === true)`))
        && (await S(`epoch.incognito.state()`)).ai === false && (await S(`epoch.incognito.setAi(true)`)).error === 'bad-input');
      r = await invoke('chat:toggle', isw, {});
      check('with AI on, chat is no longer refused there', !(r && r.error === 'incognito'), r);
      if (IW.dockOpen) await invoke('chat:toggle', isw, {});
      await I(`epoch.incognito.setAi(false)`);
      await I(`document.getElementById('profile').click(); true`);
      check('its profile menu: AI in this window and Open main, nothing that makes or changes a profile', !!await until(() => I(`!document.getElementById('profileMenu').hidden`))
        && await I(`(m => !!m.querySelector('[data-act="ai"]') && !m.querySelector('[data-act="incognito"], [data-act="new"], [data-act="manage"]') && m.textContent.includes('Open ' + ${JSON.stringify(P0.name)}))(document.getElementById('profileMenu'))`),
        await I(`document.getElementById('profileMenu').textContent`));
      check('the incognito profile menu also offers Settings', await I(`document.querySelector('#profileMenu [data-act="settings"] button')?.textContent === 'Settings'`));
      const parentSettings = tabs.openSettings(), privateTab = m.activeId();
      await loaded(parentSettings);
      await I(`document.querySelector('#profileMenu [data-act="settings"] button').click(); true`);
      check('Settings from incognito focuses the parent profile\'s normal settings without a private tab', !!await until(() => tabs.activeId() === parentSettings)
        && m.activeId() === privateTab && !m.list().tabs.some(t => t.internal === 'settings')
        && await W(parentSettings).executeJavaScript(`(async () => (await epochInternal.settings.get()).profile.id === ${JSON.stringify(P0.id)})()`));
      await S(`document.getElementById('profile').click(); true`);
      check('a normal window\'s profile menu offers New incognito window', !!await until(() => S(`!!document.querySelector('#profileMenu [data-act="incognito"]')`)));
      await S(`document.getElementById('profile').click(); true`);
      r = await I(`epoch.bookmarks.toggle()`);
      check('private windows cannot persist bookmarks in the parent', r.error === 'incognito' && !require('../bookmarks').of(P0).list('home').some(b => b.url.includes('parent.test')), r);
      check('private bookmark add and remove are also refused', (await I(`epoch.bookmarks.add('https://parent.test/','Private')`)).error === 'incognito' && (await I(`epoch.bookmarks.remove('https://parent.test/')`)).error === 'incognito');
      const items = labels(navExtras.contextMenuItems(id, { isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the'], editFlags: {} }, Pi));
      check('spelling works there, without Add to dictionary (the session cannot keep words)', ses.isSpellCheckerEnabled() && items[0] === 'the' && !items.includes('Add to dictionary'), items);
      // Settings opened from incognito edit the parent: its browsing switches reach this window's memory copy at once
      const sPi = require('../settings-store').of(Pi), b0 = settings.get('blocker');
      settings.set('spellcheck', { enabled: false }); settings.set('pip', { auto: false }); settings.set('blocker', { ...b0, enabled: false });
      const followed = [ses.isSpellCheckerEnabled(), sPi.get('pip').auto, sPi.get('blocker').enabled, (m.list().tabs.find(t => t.id === id) || {}).blocking];
      settings.set('spellcheck', savedSpell); settings.set('pip', savedPip); settings.set('blocker', b0);
      check('the parent\'s spelling, auto picture in picture and blocking switches reach the open incognito window', JSON.stringify(followed) === '[false,false,false,false]'
        && ses.isSpellCheckerEnabled() === true && sPi.get('blocker').enabled === b0.enabled, followed);
      // its internal pages (a dashboard with an image widget here) never use the saved default session
      const D = require('../dashboards'), dash = D.of(Pi).list().dashboards[0];
      D.of(Pi).add(dash.id, { type: 'image', title: 'pic', recipe:{urls:[at('incog.test', '/d1/pixel.gif?from=incognito')],instructions:'Read fixture image URL',shape:'{url,alt}'},schedule:0,runtime:{hasValue:true,status:'idle',checkedAt:Date.now()}, data: { url: at('incog.test', '/d1/pixel.gif?from=incognito'), alt: 'x' } });
      const dr = D.open(Pi, dash.id), dwc = m.wcOf(dr.tabId), dses = dwc && dwc.session;
      check('its internal pages run in a session of their own, in memory, never the saved default session', !!dses && dses !== session.defaultSession
        && !dses.isPersistent() && !!await until(() => hits.some(x => x.path === '/d1/pixel.gif'), 8000), dses && dses.isPersistent());
      const dItems = labels(navExtras.contextMenuItems(dr.tabId, { isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the'], editFlags: {} }, Pi));
      check('nor Add to dictionary on its internal pages', dItems[0] === 'the' && !dItems.includes('Add to dictionary'), dItems);
      m.close(dr.tabId); m.activate(id);
      await I(`epoch.nav.go(${JSON.stringify(at('incog.test', '/d1/track'))})`);
      check('ad and tracker blocking stays on in incognito', !!await until(() => (m.list().tabs.find(t => t.id === id) || {}).blocked >= 1, 8000) && !hits.some(x => x.path === '/collect-d1.js'),
        m.list().tabs.find(t => t.id === id));
      await I(`window.__asks = []; epoch.on('prompt:ask', p => __asks.push(p)); true`);
      m.wcOf(id).downloadURL(at('incog.test', '/d1/incog.txt'));
      const ask = await until(() => I(`__asks.find(a => a.kind === 'download')`), 8000);
      const stage = path.join(P0.dir, 'downloads-staging-incognito', Pi.id);
      check('a download asks in that window and waits in a staging folder of its own', !!ask && fs.existsSync(stage), ask && ask.kind);
      await sleep(600); if (ask) await I(`epoch.prompt.reply(${JSON.stringify(ask.id)}, 'save')`);
      check('and goes to the Downloads folder like any download', !!await until(() => fs.existsSync(path.join(dl, 'incognito-report.txt')), 8000));
      const gone = new Promise(res => IW.win.once('closed', res));
      IW.win.close(); await gone;
      let threw = null;
      const wiped = async () => { threw = null; try { require('../settings-store').of(Pi); } catch (e) { threw = e.code; }
        return incognito.childOf(P0) === null && mainExports.windowOf(Pi) === null && (await ses.cookies.get({})).length === 0
          && !fs.existsSync(path.join(P0.dir, 'downloads-staging-incognito')) && threw === 'incognito'; };
      check('closing it wipes the session: no cookies, no staging folder, no stores', !!await until(wiped, 6000), threw);
      check('the dashboard\'s tracker cookie never reached the saved default session', (await session.defaultSession.cookies.get({ name: 'trk' })).length === 0
        && (await dses.cookies.get({})).length === 0);
      r = await S(`epoch.incognito.open()`);
      const Pj = incognito.childOf(P0), IW2 = Pj && mainExports.windowOf(Pj);
      await IW2.shellReady;
      await IW2.shellView.webContents.executeJavaScript(`epoch.nav.go(${JSON.stringify(at('incog.test', '/d1/page?t=again'))})`, true);
      const again = await until(() => hits.find(x => x.host === 'incog.test' && x.url.includes('again')), 8000);
      check('a reopened incognito window starts empty: a new partition, no old cookie', r.ok && Pj !== Pi && Pj.partition !== Pi.partition && !!again && again.cookie === '', again);
      const g2 = new Promise(res => IW2.win.once('closed', res)); IW2.win.close(); await g2; await sleep(900);
      const treeAfter = tree(), extra = treeAfter.filter(f => !treeBefore.includes(f)), lost = treeBefore.filter(f => !treeAfter.includes(f));
      check('two incognito sessions leave the profile folder tree as it was', !extra.length && !lost.length, { extra, lost });
      const leaks = fs.readdirSync(userData, { recursive: true }).map(String).filter(f => {
        try { const b = fs.readFileSync(path.join(userData, f)); return b.includes('incog.test') || b.includes('secret=incog') || b.includes(Pi.id) || b.includes(Pj.id); } catch { return false; } });
      check('no file anywhere under the data folder holds the incognito host, cookie or ids', !leaks.length, leaks);
    }

    // =========================== split view (25.5) ===========================
    if (part('split')) {
      // the panes and the divider draw offscreen here: a hidden window runs no animation frames, and the divider's
      // pointer moves (and its ratio updates) are frame-aligned, so only an offscreen divider can be dragged in a test
      const prefs = Wr.viewPrefs, hadOffscreen = Object.hasOwn(prefs, 'offscreen'); Object.assign(prefs, { offscreen: true });
      try {
      const L = open(at('left.test', '/d1/page?t=Left%20page')), R = open(at('right.test', '/d1/page?t=Right%20page')), T = open(at('127.0.0.1', '/d1/page?t=Third'));
      await Promise.all([loaded(L), loaded(R), loaded(T)]);
      const vb = id => tabs.viewOf(id).getBounds();
      const splitter = () => Wr.win.contentView.children.find(v => { try { return v.webContents.getURL().includes('index.html?split=1'); } catch { return false; } });
      const frameNow = async () => { tabs.activate(T); await sleep(120); return vb(T); };
      /** The two panes and the 6 px divider fill the content frame at the split's ratio. */
      const panesOk = async (focusId, label) => {
        let f, s, l, rr, g, ok = false; // the layout and the divider view land after a relayout: measure again until they do (6 s at most)
        for (const t0 = Date.now(); !ok && Date.now() - t0 < 6000;) {
          f = await frameNow(); tabs.activate(focusId); await sleep(200);
          s = tabs.splitOf(focusId); l = vb(s.left); rr = vb(s.right); g = splitter() && splitter().getBounds();
          ok = !!g && l.x === f.x && l.y === f.y && l.height === f.height && rr.y === f.y && rr.height === f.height && g.x === l.x + l.width && g.width === 6
            && g.y === f.y && g.height === f.height && rr.x === g.x + 6 && rr.x + rr.width === f.x + f.width && Math.abs(l.width - Math.round((f.width - 6) * s.ratio)) <= 1
            && tabs.viewOf(s.left).getVisible() && tabs.viewOf(s.right).getVisible() && !tabs.viewOf(T).getVisible();
        }
        check(`split panes and the divider fill the frame: ${label}`, ok, { f, l, rr, g, ratio: s.ratio });
      };
      tabs.activate(L);
      r = await S(`epoch.split.new(${R})`);
      check('split:new puts the active tab left and the other right', r.ok && r.left === L && r.right === R && JSON.stringify(tabs.splitOf(L)) === JSON.stringify({ left: L, right: R, ratio: 0.5 }), r);
      check('each side\'s TabState says which split it is in', JSON.stringify(st(L).split) === JSON.stringify({ with: R, side: 'left', ratio: 0.5 }) && st(R).split.side === 'right');
      await panesOk(L, 'top bar');
      const sv = splitter(), swp = sv.webContents.getLastWebPreferences();
      check('the divider is a sandboxed, isolated shell view with no node', swp.sandbox === true && swp.contextIsolation === true && swp.nodeIntegration === false
        && /split=1/.test(sv.webContents.getURL()), { sandbox: swp.sandbox, ci: swp.contextIsolation });
      check('the strip draws the pair as one group and the bar marks the focused side', !!await until(() => S(`!!document.querySelector('.tab:not(.leaving).split-left') && !!document.querySelector('.tab:not(.leaving).split-right')`))
        && !!await until(() => S(`(m => !m.hidden && parseInt(m.style.left) === ${vb(L).x} && parseInt(m.style.width) === ${vb(L).width})(document.getElementById('splitMark'))`)));
      // focus: a click in the other side makes it the focused (active) side, with no hiding
      let deact = 0; const pl = pip.leave; pip.leave = (...a) => { deact++; return pl(...a); };
      for (const type of ['mouseDown', 'mouseUp']) W(R).sendInputEvent({ type, x: 30, y: 30, button: 'left', clickCount: 1 });
      check('a click in the other side focuses it: tab:active fires, the bar shows its address', !!await until(() => tabs.activeId() === R)
        && !!await until(() => S(`document.getElementById('cmd').value.includes('right.test')`)) && tabs.viewOf(L).getVisible() && deact === 0, { active: tabs.activeId(), deact });
      pip.leave = pl;
      check('the bar\'s focus mark moves to that side', !!await until(() => S(`parseInt(document.getElementById('splitMark').style.left) === ${vb(R).x}`)));
      await S(`epoch.zoom.set('in')`);
      check('zoom acts on the focused side only', !!await until(() => st(R).zoom === 110) && st(L).zoom === 100, [st(L).zoom, st(R).zoom]);
      await S(`epoch.zoom.set('reset')`);
      await S(`run('/block')`);
      check('/block acts on the focused side\'s site', !!await until(() => settings.get('blocker').exceptions.includes('right.test')) && !settings.get('blocker').exceptions.includes('left.test'));
      await S(`run('/block')`); await until(() => !settings.get('blocker').exceptions.includes('right.test'));
      r = await S(`epoch.print.print()`);
      check('Print prints the focused side', r.ok && print._hooks().printed.at(-1).tabId === R, print._hooks().printed.at(-1));
      // layouts: vertical tabs, the bottom bar and the chat dock
      const store = plugins.of(P0), lay = o => { store.configure({ layout: { ...savedLayout, position: 'top', verticalTabs: false, autoHide: false, compact: false, ...o } }); Wr.win.emit('resize'); };
      lay({ verticalTabs: true }); await panesOk(R, 'vertical tabs');
      lay({ position: 'bottom' }); await panesOk(R, 'bottom bar');
      lay({});
      if (!Wr.dockOpen) await S(`epoch.chat.toggle()`);
      check('the chat dock is open for the split layout check', !!await until(() => Wr.dockOpen));
      await panesOk(R, 'chat dock');
      if (Wr.dockOpen) await S(`epoch.chat.toggle()`);
      check('the chat dock closes before the next layout', !!await until(() => !Wr.dockOpen));
      store.configure({ layout: savedLayout }); Wr.win.emit('resize'); await sleep(200);
      r = await S(`epoch.split.swap()`);
      check('swap puts each side on the other', r.ok && JSON.stringify(tabs.splitOf(L)) === JSON.stringify({ left: R, right: L, ratio: 0.5 }) && vb(R).x < vb(L).x
        && tabs.list().tabs.findIndex(t => t.id === R) + 1 === tabs.list().tabs.findIndex(t => t.id === L));
      // the divider's own IPC: drag covers the frame, the ratio follows, release shrinks it back
      const spw = splitter().webContents, D = js => spw.executeJavaScript(js, true), f0 = await frameNow(); tabs.activate(R); await sleep(150);
      r = await D(`epoch.split.drag(true)`);
      check('dragging, the divider covers the whole content frame', r.ok && !!await until(() => JSON.stringify(splitter().getBounds()) === JSON.stringify(f0)), splitter().getBounds());
      r = await D(`epoch.split.ratio(0.3)`); await D(`epoch.split.drag(false)`);
      check('the ratio follows the drag; released, it is the 6 px gap again', r.ok && tabs.splitOf(R).ratio === 0.3 && splitter().getBounds().width === 6
        && Math.abs(vb(R).width - Math.round((f0.width - 6) * 0.3)) <= 1, { ratio: tabs.splitOf(R).ratio, g: splitter().getBounds() });
      await D(`epoch.split.ratio(0.01)`);
      check('the ratio is clamped (0.2 to 0.8, each pane at least 240 px)', tabs.splitOf(R).ratio >= 0.2 && vb(R).width >= 240, tabs.splitOf(R).ratio);
      // a real pointer drag on the divider (pointer events in its page)
      await D(`epoch.split.ratio(0.5)`); await sleep(150);
      const g0 = splitter().getBounds();
      spw.sendInputEvent({ type: 'mouseDown', x: 3, y: 40, button: 'left', clickCount: 1 });
      const covered = await until(async () => splitter().getBounds().width === f0.width && await D('innerWidth') === f0.width, 3000);
      check('the expanded splitter is ready to track a drag across both panes', !!covered,
        { frame: f0.width, shell: await D('innerWidth'), splitter: splitter().getBounds().width, dock: Wr.dockOpen });
      for (const k of [0.45, 0.4]) spw.sendInputEvent({ type: 'mouseMove', x: Math.round(f0.width * k), y: 40, modifiers: ['leftButtonDown'] });
      check('the divider follows the pointer while held', !!await until(() => Math.abs(tabs.splitOf(R).ratio - 0.4) < 0.015, 3000), tabs.splitOf(R));
      // Release past the last painted move, before another frame can draw.
      spw.sendInputEvent({ type: 'mouseUp', x: Math.round(f0.width * 0.35), y: 40, button: 'left', clickCount: 1 });
      check('a pointer drag on the divider moves it', !!await until(() => splitter().getBounds().width === 6 && Math.abs(tabs.splitOf(R).ratio - 0.35) < 0.03, 3000), { ratio: tabs.splitOf(R).ratio, g0, g: splitter().getBounds() });
      r = await invoke('split:ratio', W(L), { ratio: 0.6 });
      check('a web page can never drive the split', !r.ok && tabs.splitOf(R).ratio !== 0.6, r);
      // the tab's own menu (recorded in tests, a native menu in the app)
      r = await S(`epoch.tabs.menu(${L})`);
      const menu = split._lastMenu() || [];
      // the tab pass (27.7) composes the whole tab menu around split.js's three items, which keep their order
      const item = (mm, l) => mm.find(i => i.label === l), sw = item(menu, 'Split with…') || { submenu: [] };
      check('a tab in a split has Split with…, Swap sides, Leave split and Close tab', r.ok && JSON.stringify(labels(menu).filter(l => ['Split with…', 'Swap sides', 'Leave split', 'Close tab'].includes(l))) === JSON.stringify(['Split with…', 'Swap sides', 'Leave split', 'Close tab'])
        && labels(menu).indexOf('Leave split') + 1 === labels(menu).indexOf('Swap sides') + 2 && sw.submenu.some(i => i.label === 'Third') && !sw.submenu.some(i => i.label === 'Right page'), labels(menu));
      item(menu, 'Leave split').click();
      check('Leave split keeps both tabs', tabs.splitOf(L) === null && tabs.list().tabs.some(t => t.id === L) && tabs.list().tabs.some(t => t.id === R));
      await S(`epoch.tabs.menu(${L})`);
      const m2 = split._lastMenu(); item(m2, 'Split with…').submenu.find(i => i.label === 'Right page').click();
      check('Split with… makes a split from the tab menu', JSON.stringify(tabs.splitOf(L)) === JSON.stringify({ left: L, right: R, ratio: 0.5 }), tabs.splitOf(L));
      await S(`epoch.split.close(${L})`);
      tabs.activate(L); await S(`run('/split third')`);
      check('/split <tab> splits with that tab', !!await until(() => JSON.stringify(tabs.splitOf(L)) === JSON.stringify({ left: L, right: T, ratio: 0.5 })), tabs.splitOf(L));
      r = await S(`epoch.split.close()`);
      check('split:close ends the split and keeps both tabs', r.ok && tabs.splitOf(L) === null && tabs.splitOf(T) === null && tabs.list().tabs.some(t => t.id === T));
      // auto picture in picture in a split: never for the side that stays visible
      const V = open(at('127.0.0.1', '/d1/video')); await until(() => st(V).video === true, 12000); await ownerClick(W(V)); // the owner used it
      tabs.split(L, V, { focus: 'right' }); await sleep(200);
      tabs.activate(L); await sleep(800);
      check('focusing the other side never pops the visible video out', st(V).pip !== true, st(V));
      tabs.activate(T);
      check('switching away from the pair does', !!await until(() => st(V).pip === true, 6000), st(V));
      tabs.activate(L);
      check('and coming back to either side ends it', !!await until(() => st(V).pip === false, 6000), st(V));
      tabs.activate(V);
      await S(`epoch.tabs.close(${V})`); opened.delete(V);
      check('closing a side lets the other fill the frame', !!await until(() => tabs.splitOf(L) === null && tabs.activeId() === L) && !splitter().getVisible()
        && !!await until(() => S(`document.getElementById('splitMark').hidden`)), { split: tabs.splitOf(L), active: tabs.activeId() });
      const f1 = await frameNow(); tabs.activate(L); await sleep(150);
      check('the remaining tab has the whole frame', JSON.stringify(vb(L)) === JSON.stringify(f1), [vb(L), f1]);
      // a split survives a relaunch: the second profile's two tabs are paired now, e2e.js checks its relaunch child
      if (PB && mainExports.windowOf(PB)) {
        const mB = tabsMod.of(PB); let list = mB.list().tabs.filter(t => !t.homeItem);
        if (list.length === 1) { mB.create({ url: h.BASE + '/next?split-fixture', activate: false }); list = mB.list().tabs.filter(t => !t.homeItem); }
        if (list.length === 2) r = mB.split(list[0].id, list[1].id, { ratio: 0.4, activate: false });
        check('the second profile\'s tabs pair up for the relaunch check', list.length === 2 && r.ok && mB.splitOf(list[0].id).ratio === 0.4, list.map(t => t.url));
      }
      for (const id of [L, R, T]) close(id);
      } finally { if (!hadOffscreen) delete prefs.offscreen; }
    }

    // =========================== PDF viewer and print (25.6) ===========================
    if (part('print')) {
      await S(`window.__d1asks = []; epoch.on('prompt:ask', p => __d1asks.push(p.kind)); true`);
      const X = open(at('127.0.0.1', '/d1/doc.pdf')); await loaded(X);
      const viewer = await until(() => W(X).mainFrame.framesInSubtree.find(f => f.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/')), 10000);
      await sleep(800);
      const xp = W(X).getLastWebPreferences();
      check('a PDF opens in Chromium\'s viewer inside the tab, at its own address', !!viewer && W(X).getURL() === at('127.0.0.1', '/d1/doc.pdf') && st(X).url === W(X).getURL()
        && !await S(`__d1asks.includes('download')`), { url: W(X).getURL(), frames: W(X).mainFrame.framesInSubtree.map(f => f.url.slice(0, 60)) });
      check('the PDF tab is still a plain web tab: sandboxed, no preload, no node', xp.sandbox === true && xp.contextIsolation === true && !xp.nodeIntegration && !xp.preload, { preload: xp.preload });
      check('the PDF is in history like any page', history.of(P0).search('doc.pdf', { limit: 5 }).some(x => String(x.url).endsWith('/d1/doc.pdf')));
      const DLP = open(at('127.0.0.1', '/d1/dl.pdf'));
      const c = await until(card, 8000);
      check('an attachment PDF still asks to download', !!c && /dl\.pdf/.test(c.text), c);
      if (c) { await sleep(550); await clickCard('cancel'); await until(async () => !await card(), 5000); } // a card takes clicks only after half a second; none may outlive this suite
      await until(() => !tabs.list().tabs.some(t => t.id === DLP), 5000); opened.delete(DLP);
      const Y = open(at('127.0.0.1', '/d1/page?t=Print%20me%20%2F%20now')); await loaded(Y);
      await until(() => S(`document.querySelector('.tab:not(.leaving)[aria-selected=true] .t')?.textContent === 'Print me / now'`));
      const n = print._hooks().printed.length;
      await S(`run('/print')`);
      check('/print opens the print dialog for this tab (the fake printer in tests)', !!await until(() => print._hooks().printed.length === n + 1)
        && print._hooks().printed.at(-1).tabId === Y && print._hooks().printed.at(-1).url === W(Y).getURL(), print._hooks().printed.at(-1));
      const file = path.join(dl, 'Print me - now.pdf'); try { fs.rmSync(file); } catch {}
      const [saved, said] = await S(`(async () => { const r = await run('/pdf'); return [r, document.getElementById('echo').textContent]; })()`);
      check('/pdf saves the page as a PDF in Downloads and says so', !!await until(() => fs.existsSync(file) && fs.readFileSync(file).subarray(0, 5).toString() === '%PDF-', 10000)
        && saved.ok && saved.file === 'Print me - now.pdf' && said === '✓ Saved Print me - now.pdf', { saved, said });
      tabs.activate(X); r = await S(`epoch.print.print()`);
      check('a PDF tab prints too', r.ok && print._hooks().printed.at(-1).tabId === X);
      const home = tabs.homeTab({ create: true }); tabs.activate(home);
      r = await S(`epoch.print.print()`);
      const r2 = await print.savePdf(P0, home);
      check('the start page and internal pages are not printable', r.error === 'no-page' && r2.error === 'no-page', [r, r2]);
      const flat = items => items.flatMap(i => [i, ...(i.submenu ? flat(i.submenu.items || i.submenu) : [])]);
      const all = flat(Menu.getApplicationMenu().items), pr = all.find(i => i.label === 'Print…'), sp = all.find(i => i.label === 'Save as PDF…'), ni = all.find(i => i.label === 'New incognito window');
      check('the menu has Print… on ⌘P (the one new shortcut), Save as PDF… and New incognito window without one', !!pr && pr.accelerator === 'CmdOrCtrl+P'
        && !!sp && !sp.accelerator && !!ni && !ni.accelerator, [pr && pr.accelerator, sp && sp.accelerator, ni && ni.accelerator]);
      const echoNow = () => S(`document.getElementById('echo').textContent`);
      await S(`document.getElementById('echo').textContent = ''; true`); pr.click();
      check('⌘P on the start page says so in the bar, as /print does', !!await until(async () => (await echoNow()) === 'Open a web page first', 5000), await echoNow());
      tabs.activate(Y); const n2 = print._hooks().printed.length; pr.click();
      check('⌘P on a page prints the active tab', !!await until(() => print._hooks().printed.length === n2 + 1) && print._hooks().printed.at(-1).tabId === Y);
      close(X); close(Y);
    }

    // =========================== spellcheck (25.7) ===========================
    if (part('spell')) {
      const Z = open(at('127.0.0.1', '/d1/spell')); await loaded(Z);
      const ses = W(Z).session;
      check('the system spellchecker is on in web forms by default', ses.isSpellCheckerEnabled() === true && settings.get('spellcheck').enabled === true);
      settings.set('spellcheck', { enabled: false });
      const off = ses.isSpellCheckerEnabled();
      settings.set('spellcheck', { enabled: true });
      check('the spellcheck setting turns it off and on', off === false && ses.isSpellCheckerEnabled() === true);
      const items = navExtras.contextMenuItems(Z, { isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'ten', 'tea', 'ted', 'tee', 'toe'], editFlags: { canPaste: true }, x: 5, y: 5 }, P0);
      check('a misspelled word: up to five suggestions, then Add to dictionary, first in the menu', JSON.stringify(labels(items).slice(0, 7)) === JSON.stringify(['the', 'ten', 'tea', 'ted', 'tee', 'Add to dictionary', '-']), labels(items));
      const n = print._hooks().added.length;
      items.find(i => i.label === 'Add to dictionary').click();
      check('Add to dictionary goes to the dictionary (the fake in tests, never the real macOS list)', print._hooks().added.length === n + 1 && print._hooks().added.at(-1) === 'teh');
      const none = navExtras.contextMenuItems(Z, { isEditable: true, misspelledWord: 'qzxw', dictionarySuggestions: [], editFlags: {} }, P0);
      check('no suggestions says so', none[0].label === 'No suggestions' && none[0].enabled === false, labels(none));
      close(Z);
    }
  } finally {
    for (const id of [...opened]) close(id);
    settings.set('pip', savedPip); settings.set('spellcheck', savedSpell); settings.set('blocker', savedBlocker);
    try { plugins.of(P0).configure({ layout: savedLayout }); Wr.win.emit('resize'); } catch {}
    server.close();
  }
};
module.exports.makePdf = makePdf;
