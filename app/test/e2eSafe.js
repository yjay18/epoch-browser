// Safe Browsing: real session interception and owner clicks; local feeds and a fake Google v4 service only.
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');

module.exports = async ({ S, check, until, sleep, tabs, W, loaded, P0, PB, mainExports }) => {
  const safe = require('../safe-browsing'), settings = require('../settings-store').of(P0), ghost = require('../ghost').of(P0);
  const incognito = require('../incognito'), downloads = require('../downloads');
  const saved = settings.get('safeBrowsing'), active = tabs.activeId(), opened = [], ghosts = [], hits = [], posts = [];
  const hash = s => crypto.createHash('sha256').update(s).digest(), full = hash('google.safe.test/payload'), prefix = full.subarray(0, 4);
  const table = { threatType: 'MALWARE', platformType: 'OSX', threatEntryType: 'URL' };
  let fullCalls = 0, Pi = null, extraProfileWindow = null;
  const server = http.createServer(async (req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    hits.push({ host, path: req.url });
    if (req.url === '/lists/urlhaus') return res.end('blocked.safe.test\nhttp://url.safe.test:' + server.address().port + '/malware\n');
    if (req.url === '/lists/openphish') return res.end('http://phish.safe.test:' + server.address().port + '/login\n');
    if (req.url.startsWith('/google/')) {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : null; posts.push({ path: req.url, body });
      res.setHeader('content-type', 'application/json');
      if (req.url.startsWith('/google/threatLists?')) return res.end(JSON.stringify({ threatLists: [table] }));
      if (req.url.startsWith('/google/threatListUpdates:fetch?')) return res.end(JSON.stringify({ minimumWaitDuration: '3600s', listUpdateResponses: [{ ...table, responseType: 'FULL_UPDATE', newClientState: 'fixture-state',
        additions: [{ compressionType: 'RAW', rawHashes: { prefixSize: 4, rawHashes: prefix.toString('base64') } }], checksum: { sha256: hash(prefix).toString('base64') } }] }));
      if (req.url.startsWith('/google/fullHashes:find?')) { fullCalls++; return res.end(JSON.stringify({ negativeCacheDuration: '300s', matches: [{ ...table, threat: { hash: full.toString('base64') }, cacheDuration: '300s' }] })); }
      res.statusCode = 404; return res.end('{}');
    }
    if (req.url === '/sw.js') {
      res.setHeader('content-type', 'application/javascript');
      return res.end(`self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', e => e.waitUntil(clients.claim())); self.addEventListener('fetch', e => { if (new URL(e.request.url).pathname === '/sw-owned') e.respondWith(new Response('<!doctype html><title>Worker page</title><p>From the service worker</p>', {headers: {'content-type': 'text/html'}})); });`);
    }
    if (req.url === '/ghost-redirect') { res.writeHead(302, { location: at('blocked.safe.test', '/ghost-target') }); return res.end(); }
    if (req.url === '/redirect') { res.writeHead(302, { location: at('redirect.safe.test', '/redirected') }); return res.end(); }
    if (req.url === '/download.txt') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="download.txt"' }); return res.end('blocked download'); }
    res.setHeader('content-type', 'text/html');
    if (req.url === '/ghost-link') return res.end('<!doctype html><title>Ghost link</title><a id=jump href="' + at('127.0.0.1', '/ghost-redirect') + '">Open link</a>');
    res.end('<!doctype html><title>Safe fixture</title><h1>Fixture</h1>' + (req.url === '/frame' ? '<iframe src="' + at('blocked.safe.test', '/embedded') + '"></iframe>' : ''));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  function at(host, path = '/') { return `http://${host}:${server.address().port}${path}`; }
  const base = at('127.0.0.1', '/good'), bad = at('blocked.safe.test', '/danger');
  const open = (url = base, extra = {}) => { const id = tabs.create({ url, ...extra }); opened.push(id); return id; };
  const warning = (id, m = tabs) => until(() => { const wc = m.wcOf(id); return wc && !wc.isLoading() && wc.getURL().startsWith(safe.WARNING) && wc.executeJavaScript('document.getElementById("continue").href.includes("?action=continue")'); }, 12000);
  const ownerClick = async (wc, id) => {
    const p = await wc.executeJavaScript(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 });
  };
  const ownerKeys = async (wc, tabsToButton) => {
    await wc.executeJavaScript('document.body.tabIndex = -1; document.body.focus(); true');
    wc.focus();
    for (const keyCode of [...Array(tabsToButton).fill('Tab'), 'Return']) { // a real Return also sends its '\r' char, which is what activates a focused button or link
      wc.sendInputEvent({ type: 'keyDown', keyCode }); if (keyCode === 'Return') wc.sendInputEvent({ type: 'char', keyCode: '\r' }); wc.sendInputEvent({ type: 'keyUp', keyCode });
    }
  };
  const count = host => hits.filter(x => x.host === host).length;
  try {
    settings.set('safeBrowsing', { enabled: true });
    safe._fixtures({ urls: { urlhaus: at('127.0.0.1', '/lists/urlhaus'), openphish: at('127.0.0.1', '/lists/openphish') }, google: at('127.0.0.1', '/google/') });
    await safe.refresh(P0);
    check('safe without a saved key only local lists run', posts.length === 0);
    const keySaved = await S(`epoch.keys.set('fake-google-key-for-safe-e2e', 'google-safe-browsing')`);
    check('safe Google key uses the existing encrypted key slot', keySaved.ok && !JSON.stringify(keySaved).includes('fake-google-key'));
    await safe.refresh(P0);
    const id = open(); await loaded(id);
    tabs.navigate(id, bad);
    check('safe a fixture host shows Dangerous site before any request reaches it', !!await warning(id) && count('blocked.safe.test') === 0
      && await W(id).executeJavaScript(`document.querySelector('h1').textContent === 'Dangerous site' && document.getElementById('host').textContent === 'blocked.safe.test' && document.getElementById('list').textContent === 'URLhaus'`));
    // An untrusted page script (or a synthetic click) cannot grant an exception.
    await W(id).executeJavaScript('document.getElementById("continue").click(); true'); await sleep(150);
    check('safe a script cannot choose Continue anyway', W(id).getURL().startsWith(safe.WARNING) && count('blocked.safe.test') === 0);
    const firstWarning = W(id).getURL();
    await ownerKeys(W(id), 1);
    check('safe Go back returns to the previous safe page', !!await until(() => W(id).getURL() === base && !W(id).isLoading()));
    W(id).navigationHistory.goBack();
    check('safe Back re-arms a consumed Go back warning', !!await warning(id) && W(id).getURL() === firstWarning && !!safe.warningOf(W(id)));
    await ownerKeys(W(id), 2);
    check('safe Tab then Enter can continue from the restored warning', !!await until(() => W(id).getURL() === bad && !W(id).isLoading()));
    const continuedWarning = firstWarning;
    W(id).navigationHistory.goBack();
    check('safe Back re-arms a consumed Continue anyway warning', !!await warning(id) && W(id).getURL() === continuedWarning && !!safe.warningOf(W(id)));
    await ownerClick(W(id), 'continue');
    check('safe Continue anyway allows this host in the current session', !!await until(() => W(id).getURL() === bad && !W(id).isLoading()) && count('blocked.safe.test') > 0);
    tabs.navigate(id, at('blocked.safe.test', '/later'));
    check('safe the session exception covers another path on the same host', !!await until(() => W(id).getURL().endsWith('/later') && !W(id).isLoading()));

    // A second profile/session does not inherit the exception. Incognito is closed and reopened to prove its lifetime.
    if (!PB) PB = require('../profiles').get((await require('../profiles').create({ name: 'Safe second profile' })).id);
    if (!mainExports.windowOf(PB)) {
      const openedProfile = await require('../profiles').open(PB.id);
      check('safe second profile window opens', openedProfile.ok);
      extraProfileWindow = mainExports.windowOf(PB);
    }
    const otherTabs = mainExports.windowOf(PB).tabs;
    await safe.refresh(PB);
    const other = otherTabs.create({ url: bad });
    check('safe another profile has its own session exception set', !!await warning(other, otherTabs));
    otherTabs.close(other);
    await incognito.open(P0); Pi = incognito.childOf(P0);
    let iw = Pi && mainExports.windowOf(Pi);
    if (iw) {
      await iw.shellReady; const home = iw.tabs.activeId(); iw.tabs.navigate(home, bad); const it = iw.tabs.activeId();
      check('safe incognito navigation leaves its Home intact', it !== home && iw.tabs.list().tabs.find(t => t.id === home)?.isHome);
      check('safe incognito does not inherit the normal session exception', !!await warning(it, iw.tabs));
      await ownerClick(iw.tabs.wcOf(it), 'continue');
      check('safe an incognito owner can continue for that session', !!await until(() => iw.tabs.wcOf(it).getURL() === bad && !iw.tabs.wcOf(it).isLoading()));
      const gone = new Promise(r => iw.win.once('closed', r)); iw.win.close(); await gone;
      await incognito.open(P0); Pi = incognito.childOf(P0); iw = mainExports.windowOf(Pi); await iw.shellReady;
      const freshHome = iw.tabs.activeId(); iw.tabs.navigate(freshHome, bad); const fresh = iw.tabs.activeId();
      check('safe fresh incognito navigation leaves its Home intact', fresh !== freshHome && iw.tabs.list().tabs.find(t => t.id === freshHome)?.isHome);
      check('safe a fresh incognito session warns again', !!await warning(fresh, iw.tabs));
      const closed = new Promise(r => iw.win.once('closed', r)); iw.win.close(); await closed; Pi = null;
    } else check('safe incognito opened', false);

    const urlId = open(at('url.safe.test', '/malware'));
    check('safe full URL entries warn', !!await warning(urlId) && count('url.safe.test') === 0);
    const clean = open(at('url.safe.test', '/clean')); await loaded(clean);
    check('safe a full URL entry leaves other paths on shared hosts alone', W(clean).getURL() === at('url.safe.test', '/clean'));
    const phish = open(at('phish.safe.test', '/login'));
    check('safe OpenPhish supplies its own attribution', !!await warning(phish) && await W(phish).executeJavaScript('document.getElementById("list").textContent === "OpenPhish"'));
    // Use URL-only entries for frames and redirects, because the owner already bypassed blocked.safe.test above.
    safe._state(P0).lists.find(l => l.id === 'urlhaus').data.hosts.add('frame.safe.test');
    const framed = open(base); await loaded(framed);
    await W(framed).executeJavaScript(`(() => { const f = document.createElement('iframe'); f.src = ${JSON.stringify(at('frame.safe.test', '/embedded'))}; document.body.append(f); })()`);
    check('safe a dangerous subframe replaces the whole page before loading', !!await warning(framed) && count('frame.safe.test') === 0);
    check('safe subframe warnings keep the top-level address and session URL', tabs.list().tabs.find(t => t.id === framed).url === base);
    safe._state(P0).lists.find(l => l.id === 'urlhaus').data.hosts.add('object.safe.test');
    const objectId = open(base); await loaded(objectId);
    await W(objectId).executeJavaScript(`(() => { const o = document.createElement('object'); o.type = 'text/html'; o.data = ${JSON.stringify(at('object.safe.test', '/embedded'))}; document.body.append(o); return o.offsetWidth; })()`); // layout starts an object's load; a hidden test window may not lay out on its own
    check('safe an object document is blocked before reaching its server', !!await warning(objectId) && count('object.safe.test') === 0 && tabs.list().tabs.find(t => t.id === objectId).url === base);

    const workerTab = open(base); await loaded(workerTab);
    await W(workerTab).executeJavaScript(`navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => true)`);
    await until(() => W(workerTab).executeJavaScript('!!navigator.serviceWorker.controller'));
    tabs.navigate(workerTab, at('127.0.0.1', '/sw-owned')); await loaded(workerTab);
    check('safe the service worker controls an initially safe navigation', await W(workerTab).executeJavaScript('document.title === "Worker page"'));
    tabs.navigate(workerTab, base); await loaded(workerTab);
    safe._state(P0).lists.find(l => l.id === 'urlhaus').data.urls.add(at('127.0.0.1', '/sw-owned'));
    W(workerTab).navigationHistory.goBack();
    check('safe restored service-worker documents warn after being flagged', !!await warning(workerTab));
    safe._state(P0).lists.find(l => l.id === 'urlhaus').data.hosts.add('redirect.safe.test');
    const redirected = open(at('127.0.0.1', '/redirect'));
    check('safe redirects use the same session guard before loading the target', !!await warning(redirected) && count('redirect.safe.test') === 0);

    const gId = open(at('google.safe.test', '/payload'));
    check('safe a local Google prefix is confirmed against the fake full-hash endpoint', !!await warning(gId) && count('google.safe.test') === 0 && fullCalls === 1);
    check('safe Google requests contain only hash prefixes, never fixture URLs', posts.filter(p => p.path.includes('fullHashes')).every(p => p.body.threatInfo.threatEntries.every(e => !e.url && Buffer.from(e.hash, 'base64').length === 4))
      && !JSON.stringify(posts).includes('google.safe.test'));

    tabs.activate(id);
    const chat = require('../chat-store').of(P0), result = await chat.send({ text: 'open ' + bad, fromBar: true });
    check('safe an instant front-screen agent stops and tells the owner in chat', !result.ok && result.error === 'dangerous-site'
      && (await chat.getChat(result.chatId)).chat.messages.some(m => /Dangerous site.*blocked.safe.test/.test(m.error || m.text || '')), result);
    let stopped = false;
    try { await tabs.pageFor(id).navigate(bad); } catch (e) { stopped = e.code === 'dangerous-site'; }
    check('safe a front-screen page handle refuses the host even after the owner continued', stopped);
    check('safe agents cannot execute scripts on the warning', await tabs.pageFor(id).exec('document.getElementById("continue").click()').then(() => false, e => e.code === 'dangerous-site'));
    for (const isolated of [false, true]) {
      const g = ghost.open({ owner: 'Safe fixture', ownerKind: 'agent', isolated }); ghosts.push(g);
      stopped = false; try { await g.navigate(bad); } catch (e) { stopped = e.code === 'dangerous-site'; }
      check(`safe an ${isolated ? 'isolated' : 'ordinary'} ghost refuses the dangerous host`, stopped);
      check('safe a ghost cannot choose Continue anyway', await g.exec('document.getElementById("continue").click()').then(() => false, e => e.code === 'dangerous-site'));
      g.close();
    }
    const linkedGhost = ghost.open({ owner: 'Safe fixture link', ownerKind: 'agent', isolated: true }); ghosts.push(linkedGhost);
    await linkedGhost.navigate(at('127.0.0.1', '/ghost-link'));
    const beforeLink = count('blocked.safe.test');
    const originalRequest = safe.beforeRequest; let requestHookHit = false;
    safe.beforeRequest = async (...args) => { const result = await originalRequest(...args); if (args[2].url === at('blocked.safe.test', '/ghost-target') && result?.cancel) requestHookHit = true; return result; };
    try {
      await linkedGhost.exec('document.getElementById("jump").click(); true').catch(e => { if (e.code !== 'dangerous-site') throw e; });
      check('safe an isolated ghost link is cancelled by the actual request hook', !!await until(() => requestHookHit) && count('blocked.safe.test') === beforeLink);
      check('safe the isolated ghost link raises a warning', await linkedGhost.exec('true').then(() => false, e => e.code === 'dangerous-site'));
    } finally { safe.beforeRequest = originalRequest; linkedGhost.close(); }
    // downloadURL bypasses navigation checks; will-download must still cancel it and add the reason to the list.
    const downloadTab = open(); await loaded(downloadTab);
    W(downloadTab).downloadURL(at('blocked.safe.test', '/download.txt'));
    check('safe a flagged download is cancelled with a line in Downloads', !!await until(() => downloads.of(P0).list().some(d => d.filename === 'download.txt' && d.state === 'interrupted' && /Blocked.*URLhaus/.test(d.error)), 8000));

    const settingsId = tabs.openSettings(), swc = tabs.wcOf(settingsId);
    await until(() => !swc.isLoading() && swc.executeJavaScript('typeof epochInternal === "object" && document.getElementById("safeOn")?.checked === true'));
    await swc.executeJavaScript('document.getElementById("safeOn").click(); true');
    check('safe Settings › Privacy switch turns protection off', !!await until(() => settings.get('safeBrowsing').enabled === false));
    const off = open(at('url.safe.test', '/malware'));
    check('safe with the switch off a listed URL loads', !!await until(() => W(off).getURL() === at('url.safe.test', '/malware') && !W(off).isLoading()));
    await swc.executeJavaScript('document.getElementById("safeOn").click(); true');
    check('safe the switch turns protection back on', !!await until(() => settings.get('safeBrowsing').enabled === true));
    tabs.navigate(off, at('url.safe.test', '/malware')); check('safe re-enabling protection warns again', !!await warning(off));
    tabs.close(settingsId);
  } finally {
    settings.set('safeBrowsing', saved);
    for (const g of ghosts) { try { g.close(); } catch {} }
    if (Pi) { const iw = mainExports.windowOf(Pi); if (iw) { const closed = new Promise(r => iw.win.once('closed', r)); iw.win.close(); await closed; } }
    if (extraProfileWindow) { const closed = new Promise(r => extraProfileWindow.win.once('closed', r)); extraProfileWindow.win.close(); await closed; }
    for (const id of opened) { try { tabs.close(id); } catch {} }
    try { tabs.activate(active); } catch {}
    safe._fixtures(null); // turns all external list/provider network off again in this test process
    await S(`epoch.keys.clear('google-safe-browsing')`);
    await new Promise(r => server.close(r));
  }
};
