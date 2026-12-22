// Chrome extensions (ARCHITECTURE.md 31), in the first profile's window: Load unpacked (a fixture MV3 extension copied
// into the throwaway profile), its content script in a normal tab and never in a file page, a ghost tab, an incognito
// window or Epoch's own pages; Epoch's permission gates over the library (cookies, tab data, webNavigation, tabs.update,
// native messaging) exercised by real extension calls; the action button with its badge and pop-up (never shown: test
// mode) and the pop-up's guards; the overflow menu (recorded, never shown); disable and remove; Epoch's ad blocker next to
// it; and a store install, cancel, update, refused and rolled-back updates and remove, served from a local fixture store
// (the real Chrome Web Store is never reached: e2e.js maps its hosts to nowhere, and the store page is served here by an
// https handler on the test's own session). The fixture is left installed and pinned for the relaunch child in e2e.js.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');

const labels = items => items.map(i => (i.type === 'separator' ? '-' : i.label));
// Clear Key (always in Chromium): resolves in a tab, refused in a ghost (ARCHITECTURE.md 30.2)
const MKSA = `navigator.requestMediaKeySystemAccess('org.w3.clearkey', [{ initDataTypes: ['keyids'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }] }])
  .then(async a => (await a.createMediaKeys()) && a.keySystem, e => e.name)`;
const PAGE = (t, body = '') => `<!doctype html><title>${t}</title><body><h1>${t}</h1>${body}`;

module.exports = async h => {
  const { S, check, until, sleep, tabs, W, loaded, P0, mainExports, card, answerCard } = h;
  const { BrowserWindow, webContents, net } = require('electron');
  const ext = require('../extensions'), crx = require('../crx'), ghost = require('../ghost'), incognito = require('../incognito'), spaces = require('../spaces');
  const Wr = mainExports.windowOf(P0), shell = Wr.shellView.webContents;
  const ses = spaces.of(P0).sessionFor('home');
  const hits = [];
  let store = {}; // path -> Buffer (the fixture store's packages and update replies)
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    hits.push({ host: req.headers.host || '', url: req.url, cookie: req.headers.cookie || '', ch: req.headers['sec-ch-ua'] || '' });
    if (store[u.pathname]) { res.setHeader('content-type', u.pathname.endsWith('.crx') ? 'application/x-chrome-extension' : 'text/xml'); return res.end(store[u.pathname]); }
    if (u.pathname.endsWith('.js')) { res.setHeader('content-type', 'text/javascript'); return res.end('/* tracker */'); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (u.pathname === '/x/adopt-auth') {
      if (!(req.headers.cookie || '').includes('owner=signed-in')) { res.writeHead(302, { location: '/x/adopt-signin' }); return res.end(); }
      return res.end(PAGE('adopt authenticated'));
    }
    if (u.pathname === '/x/cookie') return res.end(PAGE('cookie ' + (req.headers.cookie || 'none')));
    if (u.pathname === '/x/set') { res.setHeader('set-cookie', 'back=from-ghost; Path=/'); return res.end(PAGE('set')); }
    if (u.pathname === '/x/del') { res.setHeader('set-cookie', 'dup=; Path=/x; Max-Age=0'); return res.end(PAGE('del')); }
    if (u.pathname === '/x/frame') return res.end(PAGE('frame', `<iframe src="http://localhost:${server.address().port}/x/page?t=inner"></iframe>`));
    if (u.pathname === '/x/track') return res.end(PAGE('track', `<script src="http://www.quantserve.com:${server.address().port}/collect.js"></script>`));
    res.end(PAGE(u.searchParams.get('t') || 'page'));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, at = p => `http://127.0.0.1:${port}${p}`, atHost = (host, p) => `http://${host}:${port}${p}`;
  const opened = new Set(), open = url => { const id = tabs.create({ url, space: 'home' }); opened.add(id); return id; }; // home: its session is `ses`
  const marked = async (id, key = 'epochExt') => { await loaded(id); return W(id).executeJavaScript(`document.documentElement.dataset.${key} || null`); };
  const ranIn = async (id, key) => !!await until(() => marked(id, key).then(v => v === 'ran'), 5000);
  /** a page's console lines (the library logs an API refusal there; the call itself then answers undefined) */
  const consoleOf = wc => { const lines = []; wc.on('console-message', e => lines.push(String(e.message || ''))); return lines; };
  const twinOf = url => webContents.getAllWebContents().find(w => w.getURL() === url && w.session !== ses)?.session;
  // the fixture, copied into the throwaway profile (Load unpacked keeps a folder where it is)
  const root = path.join(path.dirname(P0.dir), '..'), dir = path.join(root, 'ext-fixture'), src = path.join(__dirname, 'fixtures', 'ext-basic');
  fs.rmSync(dir, { recursive: true, force: true }); fs.cpSync(src, dir, { recursive: true });
  let pick = dir; ext._setPicker(() => pick);
  const space0 = tabs.currentSpace();
  const SET = tabs.openSettings(); opened.add(SET); await loaded(SET);
  const I = js => W(SET).executeJavaScript(js);
  await I(`openSettingsSection('extensions'); true`);
  const bar = () => S(`({ exts: [...document.querySelectorAll('#exts .ext')].map(b => ({ id: b.dataset.id, title: b.title, label: b.getAttribute('aria-label'), img: (b.querySelector('img').src || '').slice(0, 22),
    badge: b.querySelector('.xbadge')?.textContent || '' })), shown: !document.querySelector('#exts').hidden, menu: !document.querySelector('#extMenu').hidden,
    add: document.querySelector('#extAdd').hidden ? null : document.querySelector('#extAdd').dataset.id })`);
  let storePage = false;
  try {
    check('31 Settings has an Extensions section, empty at first', await I(`!!document.querySelector('#s-extensions #extLoad') && document.querySelector('#s-extensions .n').textContent === '30'
      && !document.querySelector('#noExts').hidden && document.querySelector('#s-about .n').textContent === '34'`));
    check('31 no extension: no extension buttons and no menu in the bar', JSON.stringify(await bar()) === JSON.stringify({ exts: [], shown: false, menu: false, add: null }));

    const search = text => I(`(() => {
      const field = document.getElementById('settingsSearch');
      field.focus(); field.value = ${JSON.stringify(text)};
      field.dispatchEvent(new Event('input'));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      return document.activeElement?.tagName;
    })()`);
    // A native disclosure can lay out its children while content-visibility
    // keeps them hidden. Check what is visible and reachable by keyboard.
    const folded = await I(`(() => {
      const d = document.getElementById('extDeveloper'), toggles = [...d.querySelectorAll('button')];
      d.querySelector('summary').focus();
      for (const b of toggles) b.focus();
      return { closed: !d.open, count: toggles.length, hidden: toggles.every(b => !b.checkVisibility()),
        focus: document.activeElement === d.querySelector('summary') };
    })()`);
    check('394 The developer pickers start folded', folded.closed && folded.count === 2 && folded.hidden && folded.focus, folded);
    await search('Load unpacked');
    check('394 Search opens Developer tools without invoking its picker', await I(
      "document.getElementById('extDeveloper').open && document.activeElement === document.querySelector('#extDeveloper summary') && !extList.children.length && extLoad.checkVisibility() && pluginLoad.checkVisibility()"));
    await I("document.getElementById('extDeveloper').open = false; true");

    // ---- Load unpacked ----
    let r = await I(`epochInternal.extensions.loadUnpacked()`);
    const ID = r && r.id;
    check('31 Load unpacked loads the folder into the profile', r.ok && crx.ID_RE.test(ID) && r.name === 'Epoch test extension', r);
    r = await I(`epochInternal.extensions.list()`);
    const row = r.ok && r.items[0];
    check('31 the list: name, version, unpacked, on, not pinned, its icon, an options page', r.items.length === 1 && row.id === ID && row.version === '1.0.0' && row.kind === 'unpacked'
      && row.enabled && !row.pinned && row.icon.startsWith('data:image/png;base64,') && row.options && !row.error, row);
    check('31 its row shows in Settings', !!await until(() => I(`document.querySelector('#extList li[data-id="${ID}"] .label')?.textContent === 'Epoch test extension' && document.querySelector('#noExts').hidden`)));
    check('394 Site and script requests remain distinct, including the all-sites pattern',
      row.access.allSites && row.access.hosts.items[0] === '<all_urls>' && row.access.scripts.items[0] === '<all_urls>' &&
      row.access.permissions.items.includes('storage') && await I("!document.querySelector('#extList details').open"));
    await search('Epoch test extension');
    check('394 Search opens requested access without disabling the extension', await I(
      "document.querySelector('#extList details').open && document.querySelector('#extList .switch').checked && document.activeElement.dataset.control === 'access' && document.querySelector('#extList dd').textContent === 'All sites' && document.querySelector('#extList dd bdi').title === '<all_urls>'"));
    // The test profile cannot atomically replace its extension record.
    const obstructed = path.join(P0.dir, 'extensions.json.tmp');
    fs.mkdirSync(obstructed);
    try {
      await I("document.querySelector('#extList [data-control=pin]').click(); true");
      const reported = await until(() => I("document.getElementById('st-extensions').textContent === 'Could not save extension settings'"));
      check('394 A failed pin reports the problem and leaves the toolbar untouched', !!reported &&
        !(await I('epochInternal.extensions.list()')).items[0].pinned &&
        await I("document.querySelector('#extList [data-control=pin]').textContent === 'Pin to toolbar'"));
    } finally { fs.rmdirSync(obstructed); }
    const pinInSettings = async title => {
      await I("document.querySelector('#extList [data-control=pin]').focus();document.activeElement.click();true");
      return !!await until(() => I("document.activeElement.dataset.control === 'pin' && document.activeElement.textContent === " +
        JSON.stringify(title) + " && document.querySelector('#extList details').open"));
    };
    check('394 Pin and unpin preserve focus and the expanded requests',
      await pinInSettings('Unpin from toolbar') && (await I('epochInternal.extensions.list()')).items[0].pinned &&
      await pinInSettings('Pin to toolbar') && !(await I('epochInternal.extensions.list()')).items[0].pinned &&
      await I("!document.getElementById('st-extensions').textContent"));
    await I("document.querySelector('#extList details').open = false; true");
    const saved = JSON.parse(fs.readFileSync(path.join(P0.dir, 'extensions.json'), 'utf8'));
    check('31 the list is saved in the profile, owner-only, without icons', saved.v === 1 && saved.items[0].id === ID && saved.items[0].path === dir && !('icon' in saved.items[0])
      && (fs.statSync(path.join(P0.dir, 'extensions.json')).mode & 0o777) === 0o600, saved);
    check('31 it is loaded into the space session', !!await until(() => ses.extensions.getExtension(ID)));

    // ---- where it runs ----
    const T1 = open(at('/x/page?t=one'));
    check('31 its content script (matches <all_urls>) runs in a normal tab', await ranIn(T1));
    const filePage = path.join(root, 'ext-file-page.html'); fs.writeFileSync(filePage, PAGE('local file'));
    const TF = open(pathToFileURL(filePage).href); await loaded(TF); await sleep(500);
    const fileMark = await marked(TF);
    check('31 content scripts never run in an owner-opened file page', fileMark === null && W(TF).getURL() === pathToFileURL(filePage).href && await W(TF).executeJavaScript("document.body.innerText.includes('local file')")
      && W(TF).session !== ses && require('../local-file-session').isSession(W(TF).session) && W(TF).session.extensions.getAllExtensions().length === 0,
      { fileMark, url: W(TF).getURL(), same: W(TF).session === ses, space: tabs.spaceOf(TF), cur: tabs.currentSpace() });
    check('31 never in Epoch\'s settings page', await I(`document.documentElement.dataset.epochExt || null`) === null && W(SET).session !== ses);
    tabs.activate(T1); // Options opens in the window's current space: home, beside the tabs above
    const OPT = (await I(`epochInternal.extensions.options(${JSON.stringify(ID)})`)).id; opened.add(OPT);
    check('31 Options opens the extension\'s page in a tab', !!OPT && !!await until(() => W(OPT) && W(OPT).getURL() === `chrome-extension://${ID}/options.html` && !W(OPT).isLoading()));
    const E = js => W(OPT).executeJavaScript(js), optLog = consoleOf(W(OPT));
    r = await E(`(async () => { const q = await chrome.tabs.query({}); return q.map(t => t.url); })()`);
    check('31 chrome.tabs sees Epoch\'s web tabs, never an Epoch page', Array.isArray(r) && r.includes(at('/x/page?t=one')) && !r.some(u => /^(?:epoch|dot):/.test(String(u))) && !r.includes(tabs.SETTINGS_URL), r);
    // preloads: an extension page gets the library's (its chrome.* above) and never Epoch's page preload; a web page and its
    // cross-origin frame get Epoch's (Chrome's three brands) and nothing of the library's
    const brands = (wc, frame) => (frame || wc).executeJavaScript(`navigator.userAgentData ? navigator.userAgentData.brands.map(b => b.brand).join('|') : ''`);
    const TFR = open(at('/x/frame')); await loaded(TFR);
    const inner = await until(() => W(TFR).mainFrame.frames.find(f => f.url.includes('t=inner')), 6000);
    r = { ext: await brands(W(OPT)), web: await brands(W(TFR)), frame: inner && await brands(W(TFR), inner),
      lib: await W(TFR).executeJavaScript(`typeof window.electron`), libFrame: inner && await inner.executeJavaScript(`typeof window.electron`) };
    check('31 an extension page never gets Epoch\'s page preload; web pages and their frames do, and never the library\'s', !/Google Chrome/.test(r.ext)
      && /Google Chrome/.test(r.web) && /Google Chrome/.test(r.frame) && r.lib === 'undefined' && r.libFrame === 'undefined', r);
    const exec = id => E(`chrome.scripting.executeScript({ target: { tabId: ${id} }, func: () => document.title }).then(x => 'RAN ' + x[0].result, e => 'ERR ' + e.message)`);
    r = await exec(W(T1).id);
    check('31 chrome.scripting reaches a web tab it may access', r === 'RAN one', r);
    r = await Promise.all([W(TF).id, W(SET).id, shell.id].map(exec));
    check('31 chrome.scripting never reaches a file page, the settings page or the bar', r.every(x => String(x).startsWith('ERR')), r);
    // tabs.update goes through Epoch's address rules and an agent's gate (a main-process load would skip both)
    const upd = (id, url) => E(`chrome.tabs.update(${id}, { url: ${JSON.stringify(url)} }).then(t => 'OK ' + (t && t.id), e => 'ERR ' + e.message)`);
    const T2 = open(at('/x/page?t=two'));
    await loaded(T2);
    r = await Promise.all([pathToFileURL(filePage).href, 'data:text/html,<b>x</b>', 'javascript:alert(1)', 'chrome://gpu'].map(u => upd(W(T2).id, u)));
    await sleep(500);
    check('31 chrome.tabs.update cannot send a tab to file:, data:, javascript: or chrome:', W(T2).getURL() === at('/x/page?t=two') && r.every(x => x === undefined || x === 'OK undefined' || String(x).startsWith('ERR')), { r, url: W(T2).getURL() });
    const page2 = tabs.pageFor(T2); page2.setGate(() => false);
    r = await upd(W(T2).id, at('/x/page?t=gated')); await sleep(500);
    check('31 … nor past an agent\'s gate on that tab', W(T2).getURL() === at('/x/page?t=two'), { r, url: W(T2).getURL() });
    page2.setGate(null);
    r = await upd(W(T2).id, at('/x/page?t=moved'));
    check('31 … while a web address loads as usual', !!await until(() => W(T2).getURL() === at('/x/page?t=moved')), r);
    // native messaging and cookies, asked by the extension itself
    const nm0 = ext._nativeRefusals();
    r = await E(`chrome.runtime.sendNativeMessage('com.example.host', { hi: 1 }).then(v => v === undefined ? 'NONE' : 'GOT', e => 'ERR')`);
    check('31 native messaging is refused (a real call from the extension)', r !== 'GOT' && ext._nativeRefusals() === nm0 + 1
      && !!await until(() => optLog.some(l => /native messaging is not available in Epoch/.test(l))), { r, log: optLog.slice(-3) });
    await ses.cookies.set({ url: at('/'), name: 'sid', value: 'secret', httpOnly: true });
    r = await E(`chrome.cookies.getAll({}).then(v => v === undefined ? 'NONE' : JSON.stringify(v), e => 'ERR')`);
    check('31 an extension without the cookies permission gets no cookies', r === 'NONE', r);
    check('31 … refused by Epoch\'s cookie gate', !!await until(() => optLog.some(l => /needs the "cookies" permission/.test(l))), optLog.slice(-3));
    await ses.cookies.remove(at('/'), 'sid');
    tabs.close(OPT); opened.delete(OPT);

    // ---- ghost tabs: a twin session (the space's hooks and unpartitioned cookies, exact echoes back), never an extension ----
    const changes = []; const onSpace = (_e, c, cause, removed) => changes.push([c.name, cause, removed]); ses.cookies.on('changed', onSpace);
    await ses.cookies.set({ url: at('/'), name: 'owner', value: 'signed-in' });
    await ses.cookies.set({ url: at('/'), name: 'dup', value: 'root', path: '/' });
    await ses.cookies.set({ url: at('/x/'), name: 'dup', value: 'deep', path: '/x' });
    { // a partitioned cookie in the space (Electron's cookie API cannot make one; DevTools can)
      const { WebContentsView } = require('electron'), v = new WebContentsView({ webPreferences: { session: ses, offscreen: true } });
      await v.webContents.loadURL('about:blank').catch(() => {}); v.webContents.debugger.attach('1.3');
      await v.webContents.debugger.sendCommand('Network.setCookie', { name: 'part', value: '1', domain: 'shop.test', path: '/', secure: true, sameSite: 'None',
        partitionKey: { topLevelSite: 'https://news.test', hasCrossSiteAncestor: true } });
      v.webContents.debugger.detach(); v.webContents.close();
    }
    await sleep(200); changes.length = 0;
    // §121: delay an extension-free twin's cookie seed before adopting authenticated history.
    const authTab = open(at('/x/adopt-auth')); await loaded(authTab);
    const realTwin = ext.ghostTwin;
    const seedSession = require('electron').session.fromPartition('viewer2-seed-' + require('node:crypto').randomUUID());
    const delayedTwin = realTwin(seedSession, P0, 'home'), delayedSession = delayedTwin.ses;
    await delayedTwin.ready;
    let releaseSeed, adopted;
    const seed = new Promise(r => releaseSeed = r), beforeAdopt = hits.length;
    try {
      ext.ghostTwin = () => ({ ...delayedTwin, ready: seed });
      adopted = ghost.of(P0).adopt(authTab, { owner: 'adoption test', manager: tabs, window: Wr.win });
      await sleep(150);
      check('W9 extension adoption sends no history request while cookie seeding waits', !hits.slice(beforeAdopt).some(h => /adopt-auth|adopt-signin/.test(h.url)));
      await delayedSession.cookies.set({ url: at('/'), name: 'owner', value: 'signed-in' }); releaseSeed();
      await adopted.ready; await adopted.settle();
      check('W9 extension adoption restores authenticated history after seeding', await adopted.exec('document.title') === 'adopt authenticated' && !ext.inSession(delayedSession) &&
        await adopted.exec('document.documentElement.dataset.epochExt || null') === null &&
        hits.slice(beforeAdopt).some(h => h.url === '/x/adopt-auth' && h.cookie.includes('owner=signed-in')) &&
        !hits.slice(beforeAdopt).some(h => h.url === '/x/adopt-signin'));
    } finally { ext.ghostTwin = realTwin; releaseSeed(); adopted?.close(); await seedSession.clearStorageData(); }
    // Collapse while the twin is still empty: the original stays until readiness, then returns in Home's session.
    const viewer = require('../chat-viewer'), collapseChat = 'eeeeeeeeeeeeeeee', full = tabs.create({ url: tabs.CHAT_URL, space: 'home' }); opened.add(full);
    const collapseSource = tabs.wcOf(full), authAgain = open(at('/x/page?t=adopt-back')); await loaded(authAgain);
    await tabs.navigate(authAgain, at('/x/adopt-auth')); await loaded(authAgain);
    const pendingTwin = realTwin(seedSession, P0, 'home'); await pendingTwin.ready;
    let finishSeed, returning;
    try {
      ext.ghostTwin = () => ({ ...pendingTwin, ready: new Promise(r => finishSeed = r) });
      viewer.showTabs(P0, collapseChat, Wr, collapseSource, [authAgain]);
      let returned = false; returning = viewer.collapse(P0, Wr, collapseChat, collapseSource).then(ids => { returned = true; return ids; });
      await sleep(150);
      check('W9 collapse waits for cookie seeding and keeps the original page', !returned && tabs.has(authAgain));
      await pendingTwin.ses.cookies.set({ url: at('/'), name: 'owner', value: 'signed-in' }); finishSeed();
      const ids = await returning; for (const id of ids) opened.add(id);
      const out = ids[0]; if (out != null) await loaded(out);
      check('W9 delayed collapse returns the authenticated URL and history to its space session', out != null && W(out).getURL() === at('/x/adopt-auth') &&
        W(out).session === ses && W(out).navigationHistory.canGoBack() && await W(out).executeJavaScript('document.title') === 'adopt authenticated');
    } finally {
      ext.ghostTwin = realTwin; finishSeed?.(); await returning; await viewer.closeChat(P0, collapseChat); tabs.close(full, { quiet: true });
    }
    const g = ghost.open({ owner: 'extension test', ownerKind: 'plugin', profile: P0, space: 'home' });
    r = await g.navigate(at('/x/cookie'));
    const gTitle = await g.exec('document.title'), gMark = await g.exec('document.documentElement.dataset.epochExt || null');
    check('31 never in a ghost tab: its page is unmarked', r.ok && gMark === null, { r, gMark });
    check('31 … and the ghost carries the space\'s sign-in cookies', /owner=signed-in/.test(gTitle), gTitle);
    const gses = twinOf(at('/x/cookie'));
    check('31 … on a twin session with no extension', !!gses && gses !== ses && !ext.inSession(gses) && gses.extensions.getAllExtensions().length === 0);
    check('31 … the seeded copies never echo back to the space', !changes.some(([n]) => ['owner', 'dup'].includes(n)), changes);
    check('31 … a partitioned cookie never reaches the twin', !(await ext.cdpCookies(gses)).some(c => c.name === 'part') && (await ext.cdpCookies(ses)).some(c => c.name === 'part' && c.partitionKey));
    await g.navigate(at('/x/set'));
    check('31 … a cookie the ghost gets goes back to the space', !!await until(async () => (await ses.cookies.get({ name: 'back' })).some(c => c.value === 'from-ghost')));
    await g.navigate(at('/x/del'));
    const dups = await until(async () => { const d = await ses.cookies.get({ name: 'dup' }); return d.length === 1 && d; }, 4000);
    check('31 … a cookie the ghost deletes goes in the space exactly (its path only)', !!dups && dups[0].path === '/' && dups[0].value === 'root', dups || await ses.cookies.get({ name: 'dup' }));
    const trackHits = () => hits.filter(x => x.host.startsWith('www.quantserve.com')).length, th0 = trackHits();
    await g.navigate(atHost('ghost.test', '/x/track')); await sleep(600);
    check('31 … Epoch\'s blocker works in the twin too', trackHits() === th0 && (await g.exec('document.title')) === 'track');
    await g.navigate(at('/x/page?t=drm'));
    const gwc = webContents.getAllWebContents().find(w => w.getURL() === at('/x/page?t=drm') && w.session === gses);
    r = gwc && await gwc.executeJavaScript(MKSA);
    check('31 … and streaming\'s hooks: Chrome\'s client hints, and no DRM in a ghost', hits.some(x => x.url === '/x/page?t=drm' && /Google Chrome/.test(x.ch)) && !!r && r !== 'org.w3.clearkey', r);
    r = ghost.takeOver(g.id, P0);
    const TK = r && r.tabId; if (TK != null) opened.add(TK);
    const tk = TK != null && await until(() => W(TK) && !W(TK).isLoading() && W(TK).getURL() === at('/x/page?t=drm') && W(TK), 8000);
    check('31 taking over a twin ghost reopens its page in the space\'s session, with DRM and the extension', !!tk && r.adopted === false && tk.session === ses
      && await tk.executeJavaScript(MKSA) === 'org.w3.clearkey' && await ranIn(TK), r);
    ses.cookies.removeListener('changed', onSpace);
    for (const [n, u] of [['owner', at('/')], ['back', at('/')], ['dup', at('/')]]) await ses.cookies.remove(u, n);

    // an extension turned on while a shared ghost works waits until that ghost ends
    await I(`epochInternal.extensions.set(${JSON.stringify(ID)}, { enabled: false })`);
    const g2 = ghost.open({ owner: 'extension test 2', ownerKind: 'plugin', profile: P0, space: 'home' });
    await g2.navigate(at('/x/page?t=shared'));
    check('31 with every extension off, a ghost shares the space\'s session', twinOf(at('/x/page?t=shared')) === undefined
      && webContents.getAllWebContents().some(w => w.getURL() === at('/x/page?t=shared') && w.session === ses));
    await I(`epochInternal.extensions.set(${JSON.stringify(ID)}, { enabled: true })`);
    await sleep(500); await g2.navigate(at('/x/page?t=shared2')); await sleep(400);
    check('31 … turning one on then does not load it into the ghost\'s session', !ses.extensions.getExtension(ID) && await g2.exec('document.documentElement.dataset.epochExt || null') === null);
    g2.close();
    check('31 … it loads once the ghost ends', !!await until(() => ses.extensions.getExtension(ID)));

    // incognito: off (Electron cannot load an extension into an in-memory session; Epoch never tries)
    r = await S(`epoch.incognito.open()`);
    const Pi = await until(() => incognito.childOf(P0)), IW = Pi && mainExports.windowOf(Pi);
    if (IW) {
      await IW.shellReady;
      const m = IW.tabs, iid = m.create({ url: at('/x/page?t=incog') });
      await until(() => m.wcOf(iid) && !m.wcOf(iid).isLoading(), 8000); await sleep(400);
      const mark = await m.wcOf(iid).executeJavaScript(`document.documentElement.dataset.epochExt || null`);
      check('31 never in an incognito window', mark === null && m.wcOf(iid).session.extensions.getAllExtensions().length === 0, mark);
      r = await IW.shellView.webContents.executeJavaScript(`epoch.extensions.bar()`);
      check('31 an incognito bar shows no extensions and no Add to Epoch (the channel is refused there)', !r.ok && r.error === 'incognito'
        && await IW.shellView.webContents.executeJavaScript(`document.querySelector('#exts').hidden && document.querySelector('#extMenu').hidden && document.querySelector('#extAdd').hidden`), r);
      const gone = new Promise(res => IW.win.once('closed', res)); IW.win.close(); await gone; await sleep(600);
    } else check('31 incognito window opened', false, r);

    // ---- the bar: badge, pin, pop-up, the menu ----
    check('31 no extensions button in the bar; an unpinned extension has no button', !!await until(async () => { const b = await bar(); return !b.menu && !b.shown; }), await bar());
    r = await I(`epochInternal.extensions.set(${JSON.stringify(ID)}, { pinned: true })`);
    const pinned = await until(async () => { const b = await bar(); return b.shown && b.exts.length === 1 && b.exts[0].badge === '7' && b; });
    check('31 pinned: its action button, icon and the badge its service worker set', r.ok && !!pinned && pinned.exts[0].id === ID && pinned.exts[0].title === 'Epoch test · extension badge: 7' && pinned.exts[0].label === pinned.exts[0].title
      && pinned.exts[0].img === 'data:image/png;base64,', pinned || await bar());
    const btn = await S(`(r => ({ x: r.x, y: r.y, w: r.width, h: r.height }))(document.querySelector('#exts .ext').getBoundingClientRect())`);
    const wins0 = BrowserWindow.getAllWindows().length;
    await S(`document.querySelector('#exts .ext').click(); true`);
    // Settings is not redrawn by a badge: a half-done Remove keeps its confirm state while the pop-up changes the badge
    await I(`document.querySelector('#extList li[data-id="${ID}"] [data-control=remove]').click(); true`);
    const pop = await until(() => { const p = ext._lastPopup(); return p && p.browserWindow && !p.browserWindow.isDestroyed() && !p.browserWindow.webContents.isLoading() && p; }, 6000);
    const pw = pop && pop.browserWindow;
    const hello = pw && await until(() => pw.webContents.executeJavaScript(`document.getElementById('hello')?.textContent`), 4000);
    check('31 a click opens its pop-up (never shown in a test)', !!pw && pw.webContents.getURL() === `chrome-extension://${ID}/popup.html` && hello === 'Hello from the test extension'
      && !pw.isVisible(), pw && pw.webContents.getURL());
    await sleep(400);
    const wb = Wr.win.getBounds(), pb = pw && pw.getBounds();
    check('31 the pop-up hangs under the button, its right edge at the button\'s', !!pb && Math.abs(pb.x + pb.width - (wb.x + btn.x + btn.w)) <= 2
      && Math.abs(pb.y - (wb.y + (wb.height - Wr.win.getContentBounds().height) + btn.y + btn.h + 5)) <= 2, { pb, btn, wb });
    check('31 the pop-up\'s script uses chrome.action: the badge reads ok', !!await until(async () => (await bar()).exts[0]?.badge === 'ok'), await bar());
    check('31 … and Settings kept its half-done Remove (no redraw on a badge)', await I(`document.querySelector('#extList li[data-id="${ID}"] [data-control=remove]').textContent === 'Confirm remove'`));
    if (pw) {
      const before = tabs.list().tabs.length;
      await pw.webContents.executeJavaScript(`window.open(${JSON.stringify(at('/x/page?t=frompopup'))}); true`, true);
      const fromPopup = await until(() => tabs.list().tabs.find(t => t.url === at('/x/page?t=frompopup')));
      if (fromPopup) opened.add(fromPopup.id);
      check('31 a pop-up\'s window.open becomes an Epoch tab, never a bare window', !!fromPopup && tabs.list().tabs.length === before + 1
        && BrowserWindow.getAllWindows().length === wins0 + 1, { n: BrowserWindow.getAllWindows().length, wins0 });
      await pw.webContents.executeJavaScript(`location.href = ${JSON.stringify(at('/x/page?t=away'))}; true`).catch(() => {}); await sleep(600);
      check('31 a pop-up cannot navigate itself off its extension\'s pages', !pw.isDestroyed() && pw.webContents.getURL() === `chrome-extension://${ID}/popup.html`, pw.isDestroyed() || pw.webContents.getURL());
    }
    if (pop) pop.destroy();
    // Both bars belong to this profile, but only one tab has a different badge.
    let second;
    const optionsId = (await I(`epochInternal.extensions.options(${JSON.stringify(ID)})`)).id;
    try {
      await loaded(optionsId);
      if (!mainExports.newWindow(P0, () => {}).ok) throw Error('missing second extension window');
      second=mainExports.windowOf(P0); await second.shellReady;
      if (second===Wr) throw Error('missing other bar');
      const m=second.tabs, id=m.create({url:at('/x/page?t=second-window'),space:'home'});
      const wc=m.wcOf(id), read=code=>second.shellView.webContents.executeJavaScript(code);
      await until(()=>!wc.isLoading() && wc.getURL()===at('/x/page?t=second-window'));
      await W(optionsId).executeJavaScript(`chrome.action.setBadgeText({tabId:${wc.id},text:'2'}).then(()=>true)`);
      const badges = await until(async () =>
        (await read("document.querySelector('#exts .xbadge')?.textContent"))==='2' && (await bar()).exts[0]?.badge==='ok');
      const first=await shell.executeJavaScript('epoch.extensions.bar()'), next=await read('epoch.extensions.bar()');
      check('388 badge changes reach every window with its own active tab without changing the shortcut target',
        badges && first.items[0]?.badge==='ok' && next.items[0]?.badge==='2' && mainExports.windowOf(P0)===second,
        {first:first.items[0]?.badge,second:next.items[0]?.badge,rendered:!!badges,current:mainExports.windowOf(P0)===second});
    } finally {
      if (second && second!==Wr && !second.win.isDestroyed()) second.win.close();
      await until(()=>mainExports.windowOf(P0)===Wr);
      if (tabs.has(optionsId)) tabs.close(optionsId,{quiet:true});
    }
    await S(`document.querySelector('#extMenu').click(); true`);
    let menu = await until(() => ext._lastMenu());
    check('31 the extensions menu: each extension, then Manage extensions', !!menu && JSON.stringify(labels(menu)) === JSON.stringify(['Epoch test extension', '-', 'Manage extensions'])
      && JSON.stringify(labels(menu[0].submenu)) === JSON.stringify(['Open', 'Pin to bar', 'Options', '-', 'Remove…']) && menu[0].submenu[1].checked === true, menu && labels(menu));
    menu[0].submenu[1].click();
    check('31 Pin to bar unpins: the button goes', !!await until(async () => { const b = await bar(); return !b.shown && !b.menu; }));
    await S(`document.querySelector('#extMenu').click(); true`); menu = ext._lastMenu();
    menu[0].submenu[1].click();
    check('31 … and pins it again', !!await until(async () => (await bar()).shown));
    menu[2].click();
    check('31 Manage extensions opens Settings at Extensions', !!await until(() => W(SET).getURL().endsWith('#extensions')));

    // ---- Epoch's ad blocker keeps blocking next to the extension (one webRequest listener per session: Epoch's) ----
    const TR = open(atHost('ext.test', '/x/track')); // a host no earlier check excepted from blocking
    check('31 the blocker still blocks a listed tracker while the extension runs on the page', await ranIn(TR)
      && !!await until(() => (tabs.list().tabs.find(t => t.id === TR) || {}).blocked > 0) && trackHits() === th0, hits.slice(-3));

    // ---- disable, enable, remove ----
    r = await I(`epochInternal.extensions.set(${JSON.stringify(ID)}, { enabled: false })`);
    check('394 Inactive tools are absent when the extension is off', !!await until(() => I(
      "!document.querySelector('#extList .switch').checked && !document.querySelector('#extList [data-control=pin], #extList [data-control=options]') && !!document.querySelector('#extList [data-control=remove]')")));
    const T3 = open(at('/x/page?t=off'));
    check('31 off: unloaded, no content script, no button', r.ok && !ses.extensions.getExtension(ID) && await marked(T3) === null
      && !!await until(async () => { const b = await bar(); return !b.shown && !b.menu; }), await bar());
    r = await I(`epochInternal.extensions.set(${JSON.stringify(ID)}, { enabled: true })`);
    tabs.reload(T3);
    check('31 on again: it runs again', r.ok && await ranIn(T3));
    r = await I(`epochInternal.extensions.remove(${JSON.stringify(ID)})`);
    const T4 = open(at('/x/page?t=gone'));
    check('31 remove: gone from the list, the session and the bar; the unpacked folder stays', r.ok && !ses.extensions.getExtension(ID) && await marked(T4) === null
      && (await I(`epochInternal.extensions.list()`)).items.length === 0 && fs.existsSync(path.join(dir, 'manifest.json'))
      && !!await until(async () => !(await bar()).menu));

    // a manifest as Chromium reads it: a byte order mark and comments are fine
    const odd = path.join(root, 'ext-odd');
    fs.rmSync(odd, { recursive: true, force: true }); fs.mkdirSync(odd);
    fs.writeFileSync(path.join(odd, 'manifest.json'), '﻿{ // a note\n "manifest_version": 3, /* the name */ "name": "Odd manifest", "version": "2.0" }');
    pick = odd; r = await I(`epochInternal.extensions.loadUnpacked()`);
    check('31 Load unpacked reads a manifest with a byte order mark and comments', r.ok && r.name === 'Odd manifest', r);
    if (r.ok) await I(`epochInternal.extensions.remove(${JSON.stringify(r.id)})`);

    // ---- the store: Add to Epoch from a store page (a local fixture store) ----
    const sdir = path.join(root, 'ext-store-src');
    fs.rmSync(sdir, { recursive: true, force: true }); fs.cpSync(src, sdir, { recursive: true });
    const mf = JSON.parse(fs.readFileSync(path.join(sdir, 'manifest.json'), 'utf8'));
    const smf = { ...mf, name: 'Epoch store test', permissions: ['storage', 'cookies'], host_permissions: ['http://127.0.0.1/*'],
      content_scripts: [{ matches: ['http://*/*', 'https://*/*'], js: ['content.js'], run_at: 'document_end' }] };
    const writeM = m => fs.writeFileSync(path.join(sdir, 'manifest.json'), JSON.stringify(m));
    writeM(smf); fs.writeFileSync(path.join(sdir, 'content.js'), `document.documentElement.dataset.epochStore = 'ran';`);
    const v1 = crx._pack(sdir), SID = v1.id;
    writeM({ ...smf, version: '1.0.1' }); const v2 = crx._pack(sdir, v1.privateKey);
    store = { [`/store/${SID}.crx`]: v1.crx, [`/update/${SID}`]: Buffer.from('<gupdate><app appid="none"/></gupdate>') };
    ext._setStore({ crx: id => at(`/store/${id}.crx`), update: id => at(`/update/${id}`) });
    const STORE_URL = `https://chromewebstore.google.com/detail/epoch-store-test/${SID}`;
    const SE = open(STORE_URL);
    // the bar hears of the error page on the tab's next update, a moment after the tab itself records it
    check('31 no Add to Epoch over the store\'s error page', !!await until(async () => !!tabs.list().tabs.find(t => t.id === SE)?.error && (await bar()).add === null, 8000), await bar());
    tabs.close(SE); opened.delete(SE);
    // the store page itself, served by an https handler on this session (no certificate, no network)
    ses.protocol.handle('https', req => (new URL(req.url).hostname === 'chromewebstore.google.com'
      ? new Response(PAGE('Epoch store test - Chrome Web Store'), { headers: { 'content-type': 'text/html' } }) : net.fetch(req, { bypassCustomProtocolHandlers: true })));
    storePage = true;
    tabs.activate(SET);
    await I("document.getElementById('extBrowse').click();true");
    const browseId = await until(() => tabs.activeId() !== SET && W(tabs.activeId())?.getURL() === 'https://chromewebstore.google.com/' && tabs.activeId());
    check('394 The explicit Browse button opens the store in a new tab', !!browseId && tabs.has(SET));
    if (browseId) tabs.close(browseId);
    check('394 Only Settings can open the fixed store destination', (await h.invoke('extensions:browse', shell, {})).error === 'forbidden' &&
      (await h.invoke('extensions:browse', W(SET), { url: 'https://elsewhere.test' })).error === 'bad-input');
    const ST = open(STORE_URL);
    check('31 a store page shows Add to Epoch in the bar', !!await until(async () => (await bar()).add === SID), await bar());
    await S(`document.querySelector('#extAdd').click(); true`);
    let c = await until(card, 8000);
    check('31 Add to Epoch downloads and checks the package, then asks with what it can reach', !!c && c.origin === 'Epoch store test'
      && /Add to Epoch\? It can read and change everything on every site, including your sign-in cookies/.test(c.text) && c.choices.some(x => x.startsWith('add:')) && c.choices.some(x => x.startsWith('cancel:')), c);
    await answerCard('cancel');
    check('31 Cancel installs nothing and leaves no files', !!await until(async () => !await card()) && !fs.existsSync(path.join(P0.dir, 'Extensions', SID))
      && !(await I(`epochInternal.extensions.list()`)).items.length);
    await S(`document.querySelector('#extAdd').click(); true`);
    c = await until(card, 8000); await answerCard('add');
    const added = await until(async () => (await I(`epochInternal.extensions.list()`)).items.find(x => x.id === SID));
    const inst = path.join(P0.dir, 'Extensions', SID, '1.0.0_0');
    check('31 Add installs it per profile, with the store key that keeps its id', !!added && added.kind === 'store' && added.version === '1.0.0'
      && JSON.parse(fs.readFileSync(path.join(inst, 'manifest.json'), 'utf8')).key === crx.parse(v1.crx).key && !!await until(() => ses.extensions.getExtension(SID)), added);
    check('31 … the chip goes once it is installed', !!await until(async () => (await bar()).add === null));
    const T5 = open(at('/x/page?t=store'));
    check('31 … and it runs', await ranIn(T5, 'epochStore'));

    // what an extension with "cookies" and host access to 127.0.0.1 only may see
    const SO = tabs.create({ url: `chrome-extension://${SID}/options.html`, space: 'home' }); opened.add(SO);
    await until(() => W(SO) && !W(SO).isLoading() && W(SO).getURL().startsWith('chrome-extension://'), 8000);
    const SX = js => W(SO).executeJavaScript(js);
    const TX = open(atHost('other.test', '/x/page?t=other')); await loaded(TX);
    r = await SX(`chrome.tabs.query({}).then(q => q.map(t => t.url === undefined ? '(hidden)' : t.url))`);
    check('31 without "tabs", it sees the address of pages it has access to only', r.includes(at('/x/page?t=store')) && r.includes('(hidden)') && !r.some(u => String(u).includes('other.test')), r);
    r = await SX(`chrome.tabs.query({ url: '*://other.test/*' }).then(q => q.length)`);
    check('31 … and cannot find a page by an address it has no access to', r === 0, r);
    await ses.cookies.set({ url: at('/'), name: 'mine', value: '1' }); await ses.cookies.set({ url: atHost('other.test', '/'), name: 'theirs', value: '1' });
    r = await SX(`chrome.cookies.getAll({}).then(v => (v || []).map(c => c.name))`);
    check('31 with "cookies", it reads its own sites\' cookies only', r.includes('mine') && !r.includes('theirs'), r);
    r = await SX(`chrome.cookies.get({ url: ${JSON.stringify(atHost('other.test', '/'))}, name: 'theirs' }).then(v => v === undefined || v === null ? 'NONE' : v.value)`);
    check('31 … and asking for another site\'s cookie gets nothing', r === 'NONE', r);
    await SX(`window.__ev = []; chrome.cookies.onChanged.addListener(i => __ev.push('cookie:' + i.cookie.name));
      chrome.webNavigation.onCompleted.addListener(d => __ev.push('nav:' + d.url));
      chrome.tabs.onUpdated.addListener((id, info, tab) => { if (info.url || info.title) __ev.push('upd:' + (info.url || info.title)); }); true`);
    await sleep(300);
    await ses.cookies.set({ url: atHost('other.test', '/'), name: 'theirs2', value: '1' }); await ses.cookies.set({ url: at('/'), name: 'mine2', value: '1' });
    tabs.navigate(TX, atHost('other.test', '/x/page?t=other2')); await until(() => W(TX).getURL().endsWith('other2') && !W(TX).isLoading()); await sleep(500);
    r = await SX(`__ev`);
    check('31 events: cookie changes of its own sites only, no webNavigation without the permission, no other site\'s address or title',
      r.includes('cookie:mine2') && !r.includes('cookie:theirs2') && !r.some(x => x.startsWith('nav:')) && !r.some(x => /other/.test(x)), r);
    for (const [n, u] of [['mine', at('/')], ['mine2', at('/')], ['theirs', atHost('other.test', '/')], ['theirs2', atHost('other.test', '/')]]) await ses.cookies.remove(u, n);
    tabs.close(SO); opened.delete(SO);

    // an unpacked folder that carries the store key cannot take the store extension's place
    const twinDir = path.join(root, 'ext-same-key');
    fs.rmSync(twinDir, { recursive: true, force: true }); fs.cpSync(sdir, twinDir, { recursive: true });
    fs.writeFileSync(path.join(twinDir, 'manifest.json'), JSON.stringify({ ...smf, key: crx.parse(v1.crx).key }));
    pick = twinDir; r = await I(`epochInternal.extensions.loadUnpacked()`);
    check('31 an unpacked folder with an installed store extension\'s key is refused, the store one untouched', !r.ok && /from the store/.test(r.message)
      && ses.extensions.getExtension(SID)?.path === inst && (await I(`epochInternal.extensions.list()`)).items.length === 1, { r, path: ses.extensions.getExtension(SID)?.path });

    // updates
    check('31 no update offered: nothing changes', JSON.stringify(await ext.checkUpdates(P0)) === '[]' && fs.existsSync(inst));
    const offer = (version, file) => { store[`/update/${SID}`] = Buffer.from(`<?xml version="1.0"?><gupdate protocol="2.0"><app appid="${SID}" status="ok"><updatecheck codebase="${at(file)}" version="${version}" status="ok"/></app></gupdate>`); };
    store[`/store/${SID}-same.crx`] = v1.crx; offer('1.0.5', `/store/${SID}-same.crx`);
    check('31 an update whose package is not newer is refused, the loaded folder kept', JSON.stringify(await ext.checkUpdates(P0)) === '[]' && fs.existsSync(inst)
      && ses.extensions.getExtension(SID)?.version === '1.0.0');
    store[`/store/${SID}-2.crx`] = v2.crx; offer('1.0.1', `/store/${SID}-2.crx`);
    r = await ext.checkUpdates(P0);
    const inst2 = path.join(P0.dir, 'Extensions', SID, '1.0.1_0');
    check('31 an update replaces the package and reloads it everywhere', JSON.stringify(r) === JSON.stringify([{ id: SID, version: '1.0.1' }]) && !fs.existsSync(inst)
      && fs.existsSync(inst2) && !!await until(() => ses.extensions.getExtension(SID)?.version === '1.0.1'), r);
    store[`/store/${SID}-3.crx`] = crx._pack(sdir).crx; offer('1.0.2', `/store/${SID}-3.crx`); // another key: the id check refuses it
    check('31 an update signed by another key is refused', JSON.stringify(await ext.checkUpdates(P0)) === '[]' && ses.extensions.getExtension(SID)?.version === '1.0.1');
    { // §176: an update that asks for more access asks first; Not now keeps the old version and is not asked again
      writeM({ ...smf, version: '1.0.2', host_permissions: ['<all_urls>'], permissions: [...(smf.permissions || []), 'cookies'] });
      store[`/store/${SID}-wide.crx`] = crx._pack(sdir, v1.privateKey).crx; offer('1.0.2', `/store/${SID}-wide.crx`);
      const pending = ext.checkUpdates(P0); c = await until(card, 6000);
      check('176 an update that asks for more access asks first', !!c && /every site/.test(c.text) && /cookies/.test(c.text), c);
      await answerCard('cancel'); r = await pending;
      check('176 Not now keeps the old version loaded and drops the new files', JSON.stringify(r) === '[]' && ses.extensions.getExtension(SID)?.version === '1.0.1' && !fs.existsSync(path.join(P0.dir, 'Extensions', SID, '1.0.2_0')), r);
      check('176 a declined version is not asked again', JSON.stringify(await ext.checkUpdates(P0)) === '[]' && !await card());
    }
    writeM({ ...smf, version: '1.0.3', content_scripts: [{ matches: ['http://*/*'], js: ['missing.js'] }] }); // Chromium refuses to load it
    store[`/store/${SID}-4.crx`] = crx._pack(sdir, v1.privateKey).crx; offer('1.0.3', `/store/${SID}-4.crx`);
    { const pending = ext.checkUpdates(P0); if (await until(card, 3000)) await answerCard('update'); r = await pending; } // asked first when it reaches more (§176)
    check('31 an update that fails to load rolls back: the old version stays loaded, the new folder goes', JSON.stringify(r) === '[]'
      && ses.extensions.getExtension(SID)?.version === '1.0.1' && fs.existsSync(inst2) && !fs.existsSync(path.join(P0.dir, 'Extensions', SID, '1.0.3_0'))
      && (await I(`epochInternal.extensions.list()`)).items[0].version === '1.0.1', r);
    await S(`document.querySelector('#extMenu').click(); true`); menu = ext._lastMenu();
    menu.find(x => x.label === 'Epoch store test').submenu.find(x => x.label === 'Remove…').click();
    c = await until(card, 6000);
    check('31 Remove… in the menu asks first', !!c && c.origin === 'Epoch store test' && /remove from Epoch/i.test(c.text), c);
    await answerCard('remove');
    check('31 … and removes it with its files', !!await until(() => !ses.extensions.getExtension(SID)) && !fs.existsSync(path.join(P0.dir, 'Extensions', SID)));
    tabs.close(ST); opened.delete(ST);

    // left installed and pinned for the relaunch child (e2e.js): it must come back on its own
    pick = dir; r = await I(`epochInternal.extensions.loadUnpacked()`);
    await I(`epochInternal.extensions.set(${JSON.stringify(ID)}, { pinned: true })`);
    check('31 loaded again for the relaunch check', r.ok && r.id === ID && !!await until(() => ses.extensions.getExtension(ID)));
    return { extId: ID };
  } finally {
    if (storePage) { try { ses.protocol.unhandle('https'); } catch {} }
    ext._setPicker(null); ext._setStore(null);
    for (const id of opened) tabs.close(id);
    tabs.setSpace(space0);
    server.close();
  }
};
