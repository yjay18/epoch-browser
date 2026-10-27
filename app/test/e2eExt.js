// Chrome extensions (ARCHITECTURE.md 31), in the first profile's window: Load unpacked (a fixture MV3 extension copied
// into the throwaway profile), its content script in a normal tab and never in a ghost tab, an incognito window or Dot's
// own pages, the action button with its badge and pop-up (never shown: test mode), the overflow menu (recorded, never
// shown), disable and remove, Dot's ad blocker next to it, and a store install, cancel, update and remove served from a
// local fixture store (the real Chrome Web Store is never reached: e2e.js maps its host to nowhere). The fixture is left
// installed and pinned: the relaunch child at the end of e2e.js checks it comes back.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const labels = items => items.map(i => (i.type === 'separator' ? '-' : i.label));
const PAGE = (t, body = '') => `<!doctype html><title>${t}</title><body><h1>${t}</h1>${body}`;

module.exports = async h => {
  const { S, check, until, sleep, tabs, W, loaded, P0, mainExports, card, answerCard } = h;
  const { session } = require('electron');
  const ext = require('../extensions'), crx = require('../crx'), ghost = require('../ghost'), incognito = require('../incognito'), spaces = require('../spaces');
  const Wr = mainExports.windowOf(P0), shell = Wr.shellView.webContents;
  const ses = spaces.of(P0).sessionFor('home');
  const hits = [];
  let store = {}; // path -> Buffer (the fixture store's packages and update replies)
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    hits.push({ host: req.headers.host || '', url: req.url, cookie: req.headers.cookie || '' });
    if (store[u.pathname]) { res.setHeader('content-type', u.pathname.endsWith('.crx') ? 'application/x-chrome-extension' : 'text/xml'); return res.end(store[u.pathname]); }
    if (u.pathname.endsWith('.js')) { res.setHeader('content-type', 'text/javascript'); return res.end('/* tracker */'); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (u.pathname === '/x/cookie') return res.end(PAGE('cookie ' + (req.headers.cookie || 'none')));
    if (u.pathname === '/x/set') { res.setHeader('set-cookie', 'back=from-ghost; Path=/'); return res.end(PAGE('set')); }
    if (u.pathname === '/x/track') return res.end(PAGE('track', `<script src="http://www.quantserve.com:${server.address().port}/collect.js"></script>`));
    res.end(PAGE(u.searchParams.get('t') || 'page'));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const at = p => `http://127.0.0.1:${server.address().port}${p}`;
  const opened = new Set(), open = url => { const id = tabs.create({ url }); opened.add(id); return id; };
  const marked = async (id, key = 'dotExt') => { await loaded(id); return W(id).executeJavaScript(`document.documentElement.dataset.${key} || null`); };
  const ranIn = async (id, key) => !!await until(() => marked(id, key).then(v => v === 'ran'), 5000);
  // the fixture, copied into the throwaway profile (Load unpacked keeps a folder where it is)
  const dir = path.join(path.dirname(P0.dir), '..', 'ext-fixture'), src = path.join(__dirname, 'fixtures', 'ext-basic');
  fs.rmSync(dir, { recursive: true, force: true }); fs.cpSync(src, dir, { recursive: true });
  ext._setPicker(() => dir);
  const SET = tabs.openSettings(); opened.add(SET); await loaded(SET);
  const I = js => W(SET).executeJavaScript(js);
  const bar = () => S(`({ exts: [...document.querySelectorAll('#exts .ext')].map(b => ({ id: b.dataset.id, title: b.title, img: (b.querySelector('img').src || '').slice(0, 22),
    badge: b.querySelector('.xbadge')?.textContent || '' })), shown: !document.querySelector('#exts').hidden, menu: !document.querySelector('#extMenu').hidden,
    add: document.querySelector('#extAdd').hidden ? null : document.querySelector('#extAdd').dataset.id })`);
  try {
    check('31 Settings has an Extensions section, empty at first', await I(`!!document.querySelector('#s-extensions #extLoad') && document.querySelector('#s-extensions .n').textContent === '21'
      && !document.querySelector('#noExts').hidden && document.querySelector('#s-about .n').textContent === '22'`));
    check('31 no extension: no extension buttons and no menu in the bar', JSON.stringify(await bar()) === JSON.stringify({ exts: [], shown: false, menu: false, add: null }));

    // ---- Load unpacked ----
    let r = await I(`dotInternal.extensions.loadUnpacked()`);
    const ID = r && r.id;
    check('31 Load unpacked loads the folder into the profile', r.ok && crx.ID_RE.test(ID) && r.name === 'Dot test extension', r);
    r = await I(`dotInternal.extensions.list()`);
    const row = r.ok && r.items[0];
    check('31 the list: name, version, unpacked, on, not pinned, its icon, an options page', r.items.length === 1 && row.id === ID && row.version === '1.0.0' && row.kind === 'unpacked'
      && row.enabled && !row.pinned && row.icon.startsWith('data:image/png;base64,') && row.options && !row.error, row);
    check('31 its row shows in Settings', !!await until(() => I(`document.querySelector('#extList li[data-id="${ID}"] .label')?.textContent === 'Dot test extension' && document.querySelector('#noExts').hidden`)));
    const saved = JSON.parse(fs.readFileSync(path.join(P0.dir, 'extensions.json'), 'utf8'));
    check('31 the list is saved in the profile, owner-only', saved.v === 1 && saved.items[0].id === ID && saved.items[0].path === dir
      && (fs.statSync(path.join(P0.dir, 'extensions.json')).mode & 0o777) === 0o600, saved);
    check('31 it is loaded into the space session, without file access', !!await until(() => ses.extensions.getExtension(ID)));

    // ---- where it runs ----
    const T1 = open(at('/x/page?t=one'));
    check('31 its content script runs in a normal tab', await ranIn(T1));
    // never in Dot's own pages: settings lives in the default session, and file:// pages are outside every extension
    check('31 never in Dot\'s settings page', await I(`document.documentElement.dataset.dotExt || null`) === null && W(SET).session !== ses);
    const OPT = (await I(`dotInternal.extensions.options(${JSON.stringify(ID)})`)).id; opened.add(OPT);
    check('31 Options opens the extension\'s page in a tab', !!OPT && !!await until(() => W(OPT) && W(OPT).getURL() === `chrome-extension://${ID}/options.html` && !W(OPT).isLoading()));
    const E = js => W(OPT).executeJavaScript(js);
    r = await E(`(async () => { const q = await chrome.tabs.query({}); return q.map(t => t.url); })()`);
    check('31 chrome.tabs sees Dot\'s web tabs, never a Dot page or a file', Array.isArray(r) && r.includes(at('/x/page?t=one')) && !r.some(u => /^file:|dot:/.test(u)), r);
    r = await E(`chrome.scripting.executeScript({ target: { tabId: ${W(T1).id} }, func: () => document.title }).then(x => x[0].result, e => 'ERR ' + e.message)`);
    check('31 chrome.scripting reaches a web tab it may access', r === 'one', r);
    r = await E(`chrome.scripting.executeScript({ target: { tabId: ${W(SET).id} }, func: () => document.title }).then(x => 'RAN ' + JSON.stringify(x), e => 'ERR ' + e.message)`);
    check('31 chrome.scripting never reaches the settings page', String(r).startsWith('ERR'), r);
    r = await E(`chrome.scripting.executeScript({ target: { tabId: ${shell.id} }, func: () => document.title }).then(x => 'RAN ' + JSON.stringify(x), e => 'ERR ' + e.message)`);
    check('31 … nor the bar', String(r).startsWith('ERR'), r);
    // native messaging would start a program Chrome registered on this Mac: Dot's handlers refuse before any lookup
    const router = ext._sessions().get(ses).ext.ctx.router, nm = n => Promise.resolve().then(() => router.getHandler(n).callback({ extension: ses.extensions.getExtension(ID) }, 'x', 'com.example.host', {}));
    r = await Promise.all(['runtime.sendNativeMessage', 'runtime.connectNative'].map(n => nm(n).then(() => 'RAN', e => e.message)));
    check('31 native messaging is refused', r.every(x => /not available in Dot/.test(x)), r);
    tabs.close(OPT); opened.delete(OPT);

    // a ghost tab on this space: a twin session with the space's cookies, and no extension
    await ses.cookies.set({ url: at('/'), name: 'owner', value: 'signed-in' });
    const g = ghost.open({ owner: 'extension test', ownerKind: 'plugin', profile: P0, space: 'home' });
    r = await g.navigate(at('/x/cookie'));
    const gTitle = await g.exec('document.title'), gMark = await g.exec('document.documentElement.dataset.dotExt || null');
    check('31 never in a ghost tab: its page is unmarked', r.ok && gMark === null, { r, gMark });
    check('31 … and the ghost still carries the space\'s sign-in cookies', /owner=signed-in/.test(gTitle), gTitle);
    await g.navigate(at('/x/set'));
    check('31 … and a cookie the ghost gets goes back to the space', !!await until(async () => (await ses.cookies.get({ name: 'back' })).some(c => c.value === 'from-ghost')));
    const gses = [...require('electron').webContents.getAllWebContents()].find(w => w.getURL() === at('/x/set'))?.session;
    check('31 … because the ghost\'s session is not the space\'s and has no extension', !!gses && gses !== ses && !ext.inSession(gses) && gses.extensions.getAllExtensions().length === 0);
    g.close();
    await ses.cookies.remove(at('/'), 'owner'); await ses.cookies.remove(at('/'), 'back');

    // incognito: off (Electron cannot load an extension into an in-memory session; Dot never tries)
    r = await S(`dot.incognito.open()`);
    const Pi = await until(() => incognito.childOf(P0)), IW = Pi && mainExports.windowOf(Pi);
    if (IW) {
      await IW.shellReady;
      const m = IW.tabs, iid = m.create({ url: at('/x/page?t=incog') });
      await until(() => m.wcOf(iid) && !m.wcOf(iid).isLoading(), 8000); await sleep(400);
      const mark = await m.wcOf(iid).executeJavaScript(`document.documentElement.dataset.dotExt || null`);
      check('31 never in an incognito window', mark === null && m.wcOf(iid).session.extensions.getAllExtensions().length === 0, mark);
      r = await IW.shellView.webContents.executeJavaScript(`dot.extensions.bar()`);
      check('31 an incognito bar shows no extensions (the channel is refused there)', !r.ok && r.error === 'incognito'
        && await IW.shellView.webContents.executeJavaScript(`document.querySelector('#exts').hidden && document.querySelector('#extMenu').hidden`), r);
      const gone = new Promise(res => IW.win.once('closed', res)); IW.win.close(); await gone; await sleep(600);
    } else check('31 incognito window opened', false, r);

    // ---- the bar: badge, pin, pop-up, the menu ----
    check('31 the menu button shows; an unpinned extension has no button', !!await until(async () => { const b = await bar(); return b.menu && !b.shown; }), await bar());
    r = await I(`dotInternal.extensions.set(${JSON.stringify(ID)}, { pinned: true })`);
    const pinned = await until(async () => { const b = await bar(); return b.shown && b.exts.length === 1 && b.exts[0].badge === '7' && b; });
    check('31 pinned: its action button, icon and the badge its service worker set', r.ok && !!pinned && pinned.exts[0].id === ID && pinned.exts[0].title === 'Dot test'
      && pinned.exts[0].img === 'data:image/png;base64,', pinned || await bar());
    const btn = await S(`(r => ({ x: r.x, y: r.y, w: r.width, h: r.height }))(document.querySelector('#exts .ext').getBoundingClientRect())`);
    await S(`document.querySelector('#exts .ext').click(); true`);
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
    if (pop) pop.destroy();
    await S(`document.querySelector('#extMenu').click(); true`);
    let menu = await until(() => ext._lastMenu());
    check('31 the extensions menu: each extension, then Manage extensions', !!menu && JSON.stringify(labels(menu)) === JSON.stringify(['Dot test extension', '-', 'Manage extensions'])
      && JSON.stringify(labels(menu[0].submenu)) === JSON.stringify(['Open', 'Pin to bar', 'Options', '-', 'Remove…']) && menu[0].submenu[1].checked === true, menu && labels(menu));
    menu[0].submenu[1].click();
    check('31 Pin to bar unpins: the button goes, the menu stays', !!await until(async () => { const b = await bar(); return !b.shown && b.menu; }));
    await S(`document.querySelector('#extMenu').click(); true`); menu = ext._lastMenu();
    menu[0].submenu[1].click();
    check('31 … and pins it again', !!await until(async () => (await bar()).shown));
    menu[2].click();
    check('31 Manage extensions opens Settings at Extensions', !!await until(() => W(SET).getURL().endsWith('#extensions')));

    // ---- Dot's ad blocker keeps blocking next to the extension (one webRequest listener per session: Dot's) ----
    const TR = open(`http://ext.test:${server.address().port}/x/track`); // a host no earlier check excepted from blocking
    check('31 the blocker still blocks a listed tracker while the extension runs on the page', await ranIn(TR)
      && !!await until(() => (tabs.list().tabs.find(t => t.id === TR) || {}).blocked > 0) && !hits.some(x => x.host.startsWith('www.quantserve.com')), hits.slice(-3));

    // ---- disable, enable, remove ----
    r = await I(`dotInternal.extensions.set(${JSON.stringify(ID)}, { enabled: false })`);
    const T2 = open(at('/x/page?t=off'));
    check('31 off: unloaded, no content script, no button', r.ok && !ses.extensions.getExtension(ID) && await marked(T2) === null
      && !!await until(async () => { const b = await bar(); return !b.shown && !b.menu; }), await bar());
    r = await I(`dotInternal.extensions.set(${JSON.stringify(ID)}, { enabled: true })`);
    tabs.reload(T2);
    check('31 on again: it runs again', r.ok && await ranIn(T2));
    r = await I(`dotInternal.extensions.remove(${JSON.stringify(ID)})`);
    const T3 = open(at('/x/page?t=gone'));
    check('31 remove: gone from the list, the session and the bar; the unpacked folder stays', r.ok && !ses.extensions.getExtension(ID) && await marked(T3) === null
      && (await I(`dotInternal.extensions.list()`)).items.length === 0 && fs.existsSync(path.join(dir, 'manifest.json'))
      && !!await until(async () => !(await bar()).menu));

    // ---- the store: Add to Dot from a store page (a local fixture store; the real store's host never resolves here) ----
    const sdir = path.join(path.dirname(dir), 'ext-store-src');
    fs.rmSync(sdir, { recursive: true, force: true }); fs.cpSync(src, sdir, { recursive: true });
    const mf = JSON.parse(fs.readFileSync(path.join(sdir, 'manifest.json'), 'utf8'));
    fs.writeFileSync(path.join(sdir, 'manifest.json'), JSON.stringify({ ...mf, name: 'Dot store test' }));
    fs.writeFileSync(path.join(sdir, 'content.js'), `document.documentElement.dataset.dotStore = 'ran';`);
    const v1 = crx._pack(sdir), SID = v1.id;
    fs.writeFileSync(path.join(sdir, 'manifest.json'), JSON.stringify({ ...mf, name: 'Dot store test', version: '1.0.1' }));
    const v2 = crx._pack(sdir, v1.privateKey);
    store = { [`/store/${SID}.crx`]: v1.crx, [`/update/${SID}`]: Buffer.from('<gupdate><app appid="none"/></gupdate>') };
    ext._setStore({ crx: id => at(`/store/${id}.crx`), update: id => at(`/update/${id}`) });
    const ST = open(`https://chromewebstore.google.com/detail/dot-store-test/${SID}`);
    check('31 a store page shows Add to Dot in the bar', !!await until(async () => (await bar()).add === SID), await bar());
    await S(`document.querySelector('#extAdd').click(); true`);
    let c = await until(card, 8000);
    check('31 Add to Dot downloads and checks the package, then asks with what it can reach', !!c && c.origin === 'Dot store test'
      && /Add to Dot\? it can read and change everything on every site/i.test(c.text) && c.choices.some(x => x.startsWith('add:')) && c.choices.some(x => x.startsWith('cancel:')), c);
    await answerCard('cancel');
    check('31 Cancel installs nothing and leaves no files', !!await until(async () => !await card()) && !fs.existsSync(path.join(P0.dir, 'Extensions', SID))
      && !(await I(`dotInternal.extensions.list()`)).items.length);
    await S(`document.querySelector('#extAdd').click(); true`);
    c = await until(card, 8000); await answerCard('add');
    const added = await until(async () => (await I(`dotInternal.extensions.list()`)).items.find(x => x.id === SID));
    const inst = path.join(P0.dir, 'Extensions', SID, '1.0.0_0');
    check('31 Add installs it per profile, with the store key that keeps its id', !!added && added.kind === 'store' && added.version === '1.0.0'
      && JSON.parse(fs.readFileSync(path.join(inst, 'manifest.json'), 'utf8')).key === crx.parse(v1.crx).key && !!await until(() => ses.extensions.getExtension(SID)), added);
    check('31 … the chip goes once it is installed', !!await until(async () => (await bar()).add === null));
    const T4 = open(at('/x/page?t=store'));
    check('31 … and it runs', await ranIn(T4, 'dotStore'));
    check('31 no update offered: nothing changes', JSON.stringify(await ext.checkUpdates(P0)) === '[]' && fs.existsSync(inst));
    store[`/store/${SID}-2.crx`] = v2.crx;
    store[`/update/${SID}`] = Buffer.from(`<?xml version="1.0"?><gupdate protocol="2.0"><app appid="${SID}" status="ok"><updatecheck codebase="${at(`/store/${SID}-2.crx`)}" version="1.0.1" status="ok"/></app></gupdate>`);
    r = await ext.checkUpdates(P0);
    check('31 an update replaces the package and reloads it everywhere', JSON.stringify(r) === JSON.stringify([{ id: SID, version: '1.0.1' }]) && !fs.existsSync(inst)
      && fs.existsSync(path.join(P0.dir, 'Extensions', SID, '1.0.1_0')) && !!await until(() => ses.extensions.getExtension(SID)?.version === '1.0.1'), r);
    store[`/store/${SID}-2.crx`] = crx._pack(sdir).crx; // another key: the store's id check refuses it
    store[`/update/${SID}`] = Buffer.from(String(store[`/update/${SID}`]).replace('1.0.1', '1.0.2'));
    check('31 an update signed by another key is refused', JSON.stringify(await ext.checkUpdates(P0)) === '[]' && ses.extensions.getExtension(SID)?.version === '1.0.1');
    await S(`document.querySelector('#extMenu').click(); true`); menu = ext._lastMenu();
    menu.find(x => x.label === 'Dot store test').submenu.find(x => x.label === 'Remove…').click();
    c = await until(card, 6000);
    check('31 Remove… in the menu asks first', !!c && c.origin === 'Dot store test' && /remove from Dot/i.test(c.text), c);
    await answerCard('remove');
    check('31 … and removes it with its files', !!await until(() => !ses.extensions.getExtension(SID)) && !fs.existsSync(path.join(P0.dir, 'Extensions', SID)));
    ext._setStore(null);

    // left installed and pinned for the relaunch child (e2e.js): it must come back on its own
    r = await I(`dotInternal.extensions.loadUnpacked()`);
    await I(`dotInternal.extensions.set(${JSON.stringify(ID)}, { pinned: true })`);
    check('31 loaded again for the relaunch check', r.ok && r.id === ID && !!await until(() => ses.extensions.getExtension(ID)));
    return { extId: ID };
  } finally {
    ext._setPicker(null); ext._setStore(null);
    for (const id of opened) tabs.close(id);
    server.close();
  }
};
