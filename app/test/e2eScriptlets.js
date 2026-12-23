// Scriptlets (ARCHITECTURE.md 33): `##+js(...)` rules run Epoch's own scriptlets in a real page and its frames, before their
// scripts, through the shared page preload. The lists come from a local server (the fixture lists plus a uBlock-filters
// stand-in holding the rules below and one real line from the shipped uBlock filters, its site swapped for real.test);
// every window stays hidden.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const HOST = 'scriptlets.test';
const RULES = [
  'aopr, adsDetector', 'rmnt, script, adblockDetect', 'rpnt, script, wantAds = 1, wantAds = 0', 'nostif, adblockCheck', 'nowoif',
  'aeld, click, popunder', 'json-prune, ads', 'no-fetch-if, /sl/ads.js', 'ra, onclick, #clicky', 'rc, blurred, #content',
  'set-attr, #lazy, data-loaded, true', 'href-sanitizer, a[href*="?url="], ?url', 'set-cookie, consent, accepted',
  'set, Object.prototype.adsEnabled, false', 'aopr, Object.prototype.loadAds', 'set, siteCfg.ads, false',
].map(r => `${HOST}##+js(${r})`);
// a page that reports what its own scripts saw (window.log), each check one scriptlet
const PAGE = `<!doctype html><title>Scriptlets</title><script>
window.log = {}; window.detect = 'clean';
try { window.x = window.adsDetector; log.aopr = 'read'; } catch (e) { log.aopr = e.name; }
try { const seen = []; for (const k in { a: 1 }) { ({ a: 1 })[k]; seen.push(k); } log.loop = seen.join() + '|' + ({}).adsEnabled + '|' + Object.keys(window).includes('siteCfg'); } catch (e) { log.loop = e.name; }
siteCfg = { ads: true }; log.wrote = Object.keys(window).includes('siteCfg') + '|' + siteCfg.ads;
</script><script>window.detect = 'ran'; /* adblockDetect */</script><script>window.wantAds = 1;</script><script>
setTimeout(function adblockCheck() { log.nag = 1; }, 0); setTimeout(function fine() { log.fine = 1; }, 0);
log.open = String(window.open('https://ads.test/'));
document.addEventListener('click', function popunder() { log.pu = 1; }); document.addEventListener('click', function keep() { log.keep = 1; });
log.json = JSON.stringify(JSON.parse('{"ads":1,"v":2}'));
fetch('/sl/ads.js').then(r => r.text()).then(t => { log.fetch = 'len:' + t.length; });
</script><a id=clicky onclick="void 0" href="#">c</a><div id=content class="content blurred">text</div><img id=lazy alt="">
<a id=out href="/go?url=https%3A%2F%2Fdest.test%2Fx">out</a>`;

module.exports = async h => {
  const { check, until, sleep, tabs, W, loaded, P0 } = h;
  // a reload, awaited on its own did-stop-loading instead of a fixed wait (10 s at most)
  const reload = wc => new Promise(r => { const t = setTimeout(r, 10000); wc.once('did-stop-loading', () => { clearTimeout(t); r(); }); wc.reload(); });
  const blocker = require('../blocker'), settings = require('../settings-store').of(P0), ghost = require('../ghost'), { webContents } = require('electron');
  const FIX = path.join(__dirname, '..', 'adblock-lists', 'fixture');
  // one real filter line from the shipped uBlock filters: a set-constant of a plain name to a plain value
  const real = /^([a-z0-9.-]+)##\+js\(set, ([A-Za-z_$][\w$]*), (true|false|null|0)\)$/m.exec(fs.readFileSync(path.join(__dirname, '..', 'adblock-lists', 'ublock-filters.txt'), 'utf8'));
  const list = ['[Adblock Plus 2.0]', '! Title: Epoch scriptlet fixture', ...Array.from({ length: 100 }, (_, i) => `||dummy-${i}.invalid^`), ...RULES,
    real ? real[0].replace(real[1], 'real.test') : ''].join('\n') + '\n';
  const hits = [];
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    hits.push(p);
    if (p === '/lists/ublock-filters.txt') { res.setHeader('content-type', 'text/plain'); return res.end(list); }
    if (p.startsWith('/lists/')) { const f = path.join(FIX, path.basename(p)); res.setHeader('content-type', 'text/plain'); return res.end(fs.existsSync(f) ? fs.readFileSync(f) : ''); }
    if (p === '/sl/ads.js') { res.setHeader('content-type', 'text/javascript'); return res.end('/* ad */'); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (p === '/sl/slow') return void setTimeout(() => res.end(PAGE), 5500); // longer than any old registration timeout
    if (p === '/sl/embed') return res.end(`<!doctype html><title>Embed</title><p>news</p><iframe src="http://${HOST}:${server.address().port}/sl/page" width=400 height=200></iframe>`);
    if (p === '/sl/real' && real) return res.end(`<!doctype html><title>Real</title><script>const P = ${JSON.stringify(real[2])}; try { window[P] = 'page'; } catch (e) {} window.seen = String(window[P]);</script>`);
    res.end(PAGE);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const at = (host, p) => `http://${host}:${server.address().port}${p}`;
  const opened = new Set(), open = url => { const id = tabs.create({ url, activate: false }); opened.add(id); return id; };
  const saved = settings.get('blocker');
  try {
    await until(() => blocker.status().source !== 'domains', 30000); // the shipped engine loads just after start; a chunk's first suite can get here sooner
    blocker._setListUrls({ easylist: at('127.0.0.1', '/lists/easylist.txt'), easyprivacy: at('127.0.0.1', '/lists/easyprivacy.txt'), 'ublock-filters': at('127.0.0.1', '/lists/ublock-filters.txt') });
    const later = Math.max(Date.now(), blocker.status().nextCheck || 0) + 864e5; blocker._setNow(() => later); // past the weekly check
    const r = await blocker._check();
    check('33 the scriptlet lists load into the engine', !!r && r.ok && blocker.status().lists.some(l => l.id === 'ublock-filters'), r);
    blocker._setNow(null);

    const A = open(at(HOST, '/sl/page')); await loaded(A);
    const L = js => W(A).executeJavaScript(js);
    await until(() => L(`!!log.fetch && !!log.fine`), 8000);
    await L(`document.dispatchEvent(new Event('click')); true`);
    const log = await L(`JSON.stringify(log)`).then(JSON.parse);
    check('33 abort-on-property-read throws in the page\'s first script (registered before the document)', log.aopr === 'ReferenceError', log);
    check('452 names set on every object, or not used yet, stay out of the page\'s loops; one the page writes is listed', log.loop === 'a|false|false' && log.wrote === 'true|false', [log.loop, log.wrote]);
    check('33 remove-node-text and replace-node-text change inline scripts before they run', await L(`detect === 'clean' && wantAds === 0`), await L(`[detect, wantAds]`));
    check('33 the timer, pop-up, listener, JSON and fetch scriptlets defuse only what matches',
      !log.nag && log.fine === 1 && log.open === 'null' && !log.pu && log.keep === 1 && log.json === '{"v":2}' && log.fetch === 'len:0' && !hits.includes('/sl/ads.js'), log);
    check('33 the DOM scriptlets: remove-attr, remove-class, set-attr, href-sanitizer', !!await until(() => L(`!document.getElementById('clicky').hasAttribute('onclick')
      && document.getElementById('content').className === 'content' && document.getElementById('lazy').getAttribute('data-loaded') === 'true'
      && document.getElementById('out').getAttribute('href') === 'https://dest.test/x'`), 6000), await L(`document.body.innerHTML.slice(-260)`));
    check('33 set-cookie', await L(`document.cookie.includes('consent=accepted')`), await L('document.cookie'));
    check('33 the page sees no trace in its own globals (no kit, no names)', await L(`typeof K === 'undefined' && typeof S === 'undefined' && !Object.keys(window).some(k => /^(?:epoch|dot)/.test(k))`));

    check('33 a real line from the shipped uBlock filters, mapped to a fixture host, takes effect', !!real && await (async () => {
      const R = open(at('real.test', '/sl/real')); await loaded(R);
      return await until(() => W(R).executeJavaScript(`window.seen`), 6000) === real[3];
    })(), real && real[0]);

    // a link to another site with other scriptlets, in the same tab: the new set is in place before that document's first script
    if (real) {
      await L(`location.href = ${JSON.stringify(at('real.test', '/sl/real?from=page'))}; true`);
      check('33 moving to another site in the same tab swaps in its scriptlets before its first script', await until(() => W(A).executeJavaScript(`window.seen`), 6000) === real[3]
        && !await W(A).executeJavaScript(`'log' in window`));
      await W(A).loadURL(at(HOST, '/sl/page')).catch(() => {}); await loaded(A); // (Chromium's back skips an entry made without a gesture)
      check('33 and back to the first site: its set again', !!await until(() => L(`window.detect === 'clean' && log.aopr === 'ReferenceError'`), 6000), await L(`JSON.stringify([window.detect, window.log && log.aopr, location.href])`));
    }
    // a cross-origin frame on a listed host, inside a page with no rules of its own: the frame gets its host's scriptlets
    const E = open(at('plain.test', '/sl/embed')); await loaded(E);
    const inFrame = js => { const f = W(E).mainFrame.framesInSubtree.find(x => x !== W(E).mainFrame && x.url.includes(HOST)); return f ? f.executeJavaScript(js) : null; };
    check('33 a cross-origin frame on a listed host gets its scriptlets before its first script', await until(() => inFrame(`log.aopr === 'ReferenceError' && window.detect === 'clean'`), 8000) === true
      && await W(E).executeJavaScript(`typeof log === 'undefined'`), await inFrame(`JSON.stringify([log.aopr, window.detect])`));

    // a page whose server takes 5.5 s: the frame's own sync IPC is answered whenever the document starts
    const slow = open(at(HOST, '/sl/slow'));
    check('33 a slow page (5.5 s) still gets them before its first script', !!await until(() => W(slow).executeJavaScript(`window.log && log.aopr === 'ReferenceError' && window.detect === 'clean'`), 15000));

    // DevTools (and shot.js, e2e's offline checks) attach the debugger freely: scriptlets no longer use it
    const dbg = W(A).debugger;
    let attached = false;
    try { dbg.attach('1.3'); attached = true; await dbg.sendCommand('Page.enable'); } catch {}
    await reload(W(A)); await loaded(A);
    check('33 an attached debugger (DevTools) changes nothing', attached && !!await until(() => L(`window.detect === 'clean' && log.aopr === 'ReferenceError'`), 6000));
    try { dbg.detach(); } catch {}

    // ghosts: one working for an AI gets none; surfaced as a tab it does; handed back, none again
    const g = ghost.open({ owner: 'scriptlet check', ownerKind: 'plugin', profile: P0 });
    try {
      await g.navigate(at(HOST, '/sl/page?ghost'));
      const gwc = await until(() => webContents.getAllWebContents().find(w => !w.isDestroyed() && w.getURL().endsWith('/sl/page?ghost') && !w.isLoading() && ghost.ownerOf(w)), 10000);
      const G = js => gwc.executeJavaScript(js);
      check('33 a ghost working for the agent gets none', !!gwc && await until(() => G(`window.log && log.aopr === 'read' && window.detect === 'ran'`), 6000) === true);
      const sf = ghost.surface(g.id, { activate: false }, P0);
      await reload(gwc); await until(() => !gwc.isLoading(), 10000);
      check('33 surfaced as the owner\'s tab, it gets them', sf.ok && !!await until(() => G(`window.log && log.aopr === 'ReferenceError'`), 6000), sf);
      const sb = ghost.submerge(g.id, P0);
      await reload(gwc); await until(() => !gwc.isLoading(), 10000);
      check('33 handed back to the agent, none again', sb.ok && !!ghost.ownerOf(gwc) && !!await until(() => G(`window.log && log.aopr === 'read' && window.detect === 'ran'`), 6000), sb);
    } finally { try { g.close(); } catch {} }

    // the site switch: Don't block on this site turns its scriptlets off too
    settings.set('blocker', { ...saved, enabled: true, exceptions: [...saved.exceptions, HOST] });
    await reload(W(A)); await loaded(A);
    check('33 an excepted site runs none of them', !!await until(() => L(`window.detect === 'ran' && window.wantAds === 1 && log.aopr === 'read'`), 6000), await L(`JSON.stringify([window.detect, window.wantAds, log.aopr])`));
    settings.set('blocker', { ...saved, enabled: true });
    await reload(W(A)); await loaded(A);
    check('33 switched back on, they run again', !!await until(() => L(`window.detect === 'clean' && log.aopr === 'ReferenceError'`), 6000), await L(`JSON.stringify([window.detect, log.aopr, location.href])`));
  } finally {
    blocker._setListUrls(null); blocker._setNow(null); settings.set('blocker', saved);
    for (const id of opened) if (tabs.list().tabs.some(t => t.id === id)) tabs.close(id);
    server.close();
  }
};
