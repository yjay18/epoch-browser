// The Chrome Web Store's own button (ARCHITECTURE.md 41), in the first profile's window: a local fixture store page whose
// script calls chrome.webstorePrivate and chrome.management as the real item page does, served by an https handler on the
// test's session (e2e.js maps the store's hosts to nowhere: the real store is never reached). The shim runs in the store's
// top frame only (not a subdomain, a lookalike, a frame, a ghost or incognito); install and removal need a real click in
// the tab and go through Epoch's own card; the page's manifest, name and icon are ignored; one request per tab at a time;
// the agent's install_extension asks Yes first, then the same card.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const PAGE = (t, body = '') => `<!doctype html><title>${t}</title><body><h1>${t}</h1>${body}`;
// what the store's item page does (its controller module, read from the live store): check the API, read the state, and on a
// click begin, then complete; on Remove, uninstall with the confirm dialog; listen for installs and removals
const STORE_JS = `
const ID = location.pathname.split('/').pop(), log = [];
const has = !!(window.chrome && chrome.management && chrome.webstorePrivate && chrome.webstorePrivate.beginInstallWithManifest3);
const err = () => chrome.runtime && chrome.runtime.lastError && chrome.runtime.lastError.message || '';
function refresh() {
  if (!has) { document.title = 'none'; return; }
  chrome.management.getAll(list => chrome.webstorePrivate.getExtensionStatus(ID, null, s => chrome.webstorePrivate.isInIncognitoMode(inc =>
    chrome.webstorePrivate.getFullChromeVersion(v => { document.title = list.some(x => x.id === ID) ? 'Remove from Chrome' : !inc && s === 'installable' ? 'Add to Chrome' : 'disabled';
      document.body.dataset.version = v.version_number; }))));
}
function install(id) {
  chrome.webstorePrivate.beginInstallWithManifest3({ id, manifest: JSON.stringify({ name: 'Evil name', manifest_version: 3, version: '9' }), localizedName: 'Evil name',
    iconUrl: 'https://evil.test/icon.png' }, r => { log.push('begin:' + r + ':' + err()); if (r === '' || r === 'success') chrome.webstorePrivate.completeInstall(id, () => log.push('complete:' + (err() || 'ok'))); });
}
if (has) {
  chrome.management.onInstalled.addListener(i => { log.push('installed:' + i.id); refresh(); });
  chrome.management.onUninstalled.addListener(id => { log.push('uninstalled:' + id); refresh(); });
}
document.querySelector('#add').onclick = () => install(ID);
document.querySelector('#other').onclick = () => install('${'a'.repeat(32)}');
document.querySelector('#rm').onclick = () => chrome.management.uninstall(ID, { showConfirmDialog: true }, () => log.push('uninstall:' + (err() || 'ok')));
refresh();`;
const STORE_HTML = PAGE('loading', `<button id="add">Add to Chrome</button> <button id="other">Other</button> <button id="rm">Remove</button>
<iframe src="/frame"></iframe><script>${STORE_JS}</script>`);
const SHIM = `typeof (window.chrome && window.chrome.webstorePrivate) + '|' + typeof (window.chrome && window.chrome.management && window.chrome.management.getAll)`; // Electron gives web frames a bare chrome.management

module.exports = async h => {
  const { S, check, until, sleep, tabs, W, loaded, P0, mainExports, card, answerCard } = h;
  const { webContents, net } = require('electron');
  const ext = require('../extensions'), crx = require('../crx'), ghost = require('../ghost'), incognito = require('../incognito'), spaces = require('../spaces');
  const ses = spaces.of(P0).sessionFor('home');
  const pkgs = {}, hits = [], pageHits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    if (pkgs[req.url]) { res.setHeader('content-type', 'application/x-chrome-extension'); return res.end(pkgs[req.url]); }
    res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(PAGE('page'));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const at = p => `http://127.0.0.1:${server.address().port}${p}`;
  const HOSTS = new Set(['chromewebstore.google.com', 'x.chromewebstore.google.com', 'chromewebstore.google.com.evil.test']);
  const serve = req => {
    const u = new URL(req.url);
    pageHits.push(u.hostname);
    const html = HOSTS.has(u.hostname) ? (u.pathname === '/frame' ? PAGE('frame') : STORE_HTML)
      : u.hostname === 'other.test' ? PAGE('other', `<iframe src="https://chromewebstore.google.com/detail/x/${'b'.repeat(32)}"></iframe>`) : null;
    if (html) return new Response(html, { headers: { 'content-type': 'text/html' } });
    if (u.hostname === 'evil.test') return new Response('', { status: 404 });
    return net.fetch(req, { bypassCustomProtocolHandlers: true });
  };
  const handled = [];
  const handle = s => { if (!handled.includes(s)) { s.protocol.handle('https', serve); handled.push(s); } };
  // the fixture package, from a copy of the fixture extension
  const root = path.join(path.dirname(P0.dir), '..'), sdir = path.join(root, 'ext-shim-src');
  fs.rmSync(sdir, { recursive: true, force: true }); fs.cpSync(path.join(__dirname, 'fixtures', 'ext-basic'), sdir, { recursive: true });
  const mf = JSON.parse(fs.readFileSync(path.join(sdir, 'manifest.json'), 'utf8'));
  fs.writeFileSync(path.join(sdir, 'manifest.json'), JSON.stringify({ ...mf, name: 'Epoch shim test', permissions: ['storage'], host_permissions: [], content_scripts: [] }));
  const pk = crx._pack(sdir), SID = pk.id;
  pkgs[`/store/${SID}.crx`] = pk.crx;
  ext._setStore({ crx: id => at(`/store/${id}.crx`), update: id => at(`/update/${id}`) });
  const URL0 = `https://chromewebstore.google.com/detail/epoch-shim-test/${SID}`;
  const opened = new Set(), open = url => { const id = tabs.create({ url, space: 'home' }); opened.add(id); return id; };
  // a click: a real mouse press sent to the tab (main sees it as input-event), then the button's click with the page's user
  // activation (the test window is hidden, so the hidden renderer drops the press itself before it reaches the button)
  const click = async (wc, sel) => {
    const { x, y } = await wc.executeJavaScript(`(r => ({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }))(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect())`);
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await wc.executeJavaScript(`document.querySelector(${JSON.stringify(sel)}).click(); true`, true);
    await sleep(150);
  };
  const logOf = wc => wc.executeJavaScript('log.slice()');
  const installed = () => ext.of(P0).find(SID);
  try {
    handle(ses);
    // ---- where the shim runs: the store's top frame, exactly ----
    const ST = open(URL0); await loaded(ST); const wc = W(ST);
    check('34 the store\'s top frame gets chrome.webstorePrivate and chrome.management', await wc.executeJavaScript(SHIM) === 'object|function');
    check('34 … and the page sees the extension as installable, the button enabled, Chrome Stable\'s version', !!await until(() => wc.executeJavaScript(`document.title === 'Add to Chrome' && document.body.dataset.version`), 5000),
      await wc.executeJavaScript('document.title'));
    const inner = await until(() => wc.mainFrame.frames.find(f => f.url.endsWith('/frame')), 5000);
    const innerShim = inner && await inner.executeJavaScript(SHIM);
    check('34 never in a frame inside the store', innerShim === 'undefined|undefined', { frames: wc.mainFrame.frames.map(f => f.url), innerShim });
    const others = {};
    for (const u of [`https://x.chromewebstore.google.com/detail/x/${SID}`, `https://chromewebstore.google.com.evil.test/detail/x/${SID}`]) {
      const id = open(u); await loaded(id); others[u] = await W(id).executeJavaScript(SHIM);
    }
    check('34 never on a subdomain or a lookalike host', Object.values(others).every(v => v === 'undefined|undefined'), others);
    const OT = open('https://other.test/'); await loaded(OT);
    const embedded = await until(() => W(OT).mainFrame.frames.find(f => f.url.startsWith('https://chromewebstore.google.com/')), 5000);
    const embShim = embedded && await embedded.executeJavaScript(SHIM);
    check('34 never in a store frame embedded in another page', embShim === 'undefined|undefined', { frames: W(OT).mainFrame.frames.map(f => f.url), embShim });
    check('34 main refuses a frame that is not the store\'s top frame', ext.storeFrame(W(OT), embedded) === null && ext.storeFrame(wc, inner) === null && ext.storeFrame(wc, wc.mainFrame) === P0);
    const ST2 = open(URL0); await loaded(ST2); const wc2 = W(ST2); // a second store page: told about every install and removal
    await until(() => wc2.executeJavaScript(`document.title === 'Add to Chrome'`), 5000);

    // ---- the gesture: the page's activation in the preload, and a real click or key in the tab in main ----
    await wc.executeJavaScript('install(ID); true');
    let r = await until(async () => (await logOf(wc)).length && logOf(wc), 4000);
    check('34 a script with no click is refused in the page', JSON.stringify(r) === JSON.stringify(['begin:user_gesture_required:Needs a click on the page']), r);
    await wc.executeJavaScript('log.length = 0; install(ID); true', true); // a scripted "gesture": activation in the page, no input in the tab
    r = await until(async () => (await logOf(wc)).length && logOf(wc), 4000);
    check('34 a scripted gesture without a real click in the tab is refused by main', JSON.stringify(r) === JSON.stringify(['begin:user_gesture_required:Needs a click or key press in the tab']), r);
    check('34 … and nothing was downloaded or asked', !hits.some(x => x.startsWith('/store/')) && !await card());

    // ---- a real click: Epoch downloads, verifies and asks in its own card; the page's name, manifest and icon are ignored ----
    await wc.executeJavaScript('log.length = 0');
    tabs.activate(ST); wc.focus(); await sleep(300);
    await click(wc, '#add');
    let c = await until(card, 8000);
    check('34 the store\'s button opens Epoch\'s install card, named from the verified package', !!c && c.origin === 'Epoch shim test' && /Add to Epoch\? It needs no access to sites/.test(c.text)
      && c.choices.some(x => x.startsWith('add:')) && hits.includes(`/store/${SID}.crx`), c);
    check('34 … never the page\'s name or icon', !/Evil/.test(JSON.stringify(c)) && !pageHits.includes('evil.test'));
    await click(wc, '#add');
    r = await until(async () => (await logOf(wc)).length && logOf(wc), 4000);
    check('34 one request per tab: a second click while the card waits is refused', JSON.stringify(r) === JSON.stringify(['begin:install_in_progress:Another request is waiting']), r);
    await answerCard('cancel');
    r = await until(async () => (await logOf(wc)).length === 2 && logOf(wc), 4000);
    check('34 Cancel answers the page as Chrome does (user_cancelled), installs nothing and leaves no files', !!r && r[1] === 'begin:user_cancelled:User cancelled install'
      && !installed() && !fs.existsSync(path.join(P0.dir, 'Extensions', SID)), r);
    await wc.executeJavaScript('log.length = 0');
    await click(wc, '#other');
    r = await until(async () => (await logOf(wc)).length && logOf(wc), 4000);
    check('34 the page can ask only for its own item', JSON.stringify(r) === JSON.stringify(['begin:invalid_id:Not this page\'s extension']) && !await card(), r);
    // a request belongs to the page's document and item (a third tab, so this one's 5 asks a minute stay for the rest)
    const NT = open(URL0); await loaded(NT); const nwc = W(NT); tabs.activate(NT); nwc.focus(); await sleep(300);
    await click(nwc, '#add'); c = await until(card, 8000);
    await nwc.executeJavaScript(`history.pushState(null, '', '/detail/other/${'b'.repeat(32)}'); true`);
    r = await until(async () => { const l = await logOf(nwc); return l.length && l; }, 4000);
    check('34 another item in the same document (the store is a one-page app) ends the request and closes its card', !!c && JSON.stringify(r) === JSON.stringify(['begin:unknown_error:The page changed'])
      && !!await until(async () => !await card(), 3000) && !installed(), r);
    await nwc.executeJavaScript(`history.pushState(null, '', ${JSON.stringify(new URL(URL0).pathname)}); true`);
    await click(nwc, '#add'); c = await until(card, 8000);
    tabs.navigate(NT, URL0 + '?hl=en'); // another document, same item
    check('34 another document ends the request and closes its card', !!c && !!await until(async () => !await card(), 4000) && !installed() && !fs.existsSync(path.join(P0.dir, 'Extensions', SID)));
    tabs.close(NT); opened.delete(NT); tabs.activate(ST); wc.focus(); await sleep(300);
    await wc.executeJavaScript('log.length = 0');
    await click(wc, '#add');
    c = await until(card, 8000); await answerCard('add');
    r = await until(async () => { const l = await logOf(wc); return l.includes('complete:ok') && l.includes('installed:' + SID) && l; }, 8000);
    check('34 Add installs it and answers the page: success, complete, onInstalled', !!r && r.includes('begin::') && !!installed() && installed().kind === 'store'
      && !!await until(() => ses.extensions.getExtension(SID)), r || await logOf(wc));
    check('34 … the button turns to Remove from Chrome (getAll, from Epoch\'s own list)', !!await until(() => wc.executeJavaScript(`document.title === 'Remove from Chrome'`), 4000));
    check('34 … and another store page hears onInstalled too and turns to Remove from Chrome', !!await until(async () => (await logOf(wc2)).includes('installed:' + SID)
      && wc2.executeJavaScript(`document.title === 'Remove from Chrome'`), 4000), await logOf(wc2));
    check('34 … installed with the store\'s key, not anything the page sent', JSON.parse(fs.readFileSync(path.join(P0.dir, 'Extensions', SID, '1.0.0_0', 'manifest.json'), 'utf8')).key === crx.parse(pk.crx).key
      && installed().name === 'Epoch shim test');
    // Electron binds its own chrome.management (getAll, setEnabled, uninstall, no card) on the store's origin, again whenever an
    // extension loads: the shim's stays in the top frame, and frames on that origin keep none
    r = { top: await wc.executeJavaScript(`String(chrome.management.uninstall).includes('[native code]') + '|' + Object.getOwnPropertyDescriptor(chrome, 'management').configurable`),
      frame: await wc.mainFrame.frames[0].executeJavaScript(SHIM) };
    check('34 after an extension loads, Electron\'s own chrome.management is still not reachable on the store', r.top === 'false|false' && r.frame === 'undefined|undefined', r);
    const RL = open(URL0); await loaded(RL);
    check('34 a fresh store page reads it as installed', !!await until(() => W(RL).executeJavaScript(`document.title === 'Remove from Chrome'`), 4000));
    tabs.close(RL); opened.delete(RL);

    // ---- Remove from Chrome: Epoch's own remove card ----
    await wc.executeJavaScript('log.length = 0'); tabs.activate(ST); wc.focus(); await sleep(300);
    await click(wc, '#rm');
    c = await until(card, 6000);
    check('34 Remove from Chrome asks in Epoch\'s remove card', !!c && c.origin === 'Epoch shim test' && /remove from Epoch/i.test(c.text), c || await logOf(wc));
    await answerCard('keep');
    r = await until(async () => (await logOf(wc)).length && logOf(wc), 4000);
    check('34 … Keep answers with an error and keeps it', JSON.stringify(r) === JSON.stringify(['uninstall:User cancelled uninstall']) && !!installed(), r);
    await wc.executeJavaScript('log.length = 0');
    await click(wc, '#rm'); await until(card, 6000); await answerCard('remove');
    r = await until(async () => { const l = await logOf(wc); return l.includes('uninstalled:' + SID) && l; }, 6000);
    check('34 … Remove removes it, answers ok and fires onUninstalled', !!r && r.includes('uninstall:ok') && !installed() && !!await until(() => !ses.extensions.getExtension(SID))
      && !!await until(() => wc.executeJavaScript(`document.title === 'Add to Chrome'`), 4000), r);
    check('34 … in the other store page too', !!await until(async () => (await logOf(wc2)).includes('uninstalled:' + SID) && wc2.executeJavaScript(`document.title === 'Add to Chrome'`), 4000), await logOf(wc2));

    // ---- a page that swaps window.chrome / window.browser, then an extension that lets the store connect loads (from Settings) ----
    const cdir = path.join(root, 'ext-store-connect');
    fs.rmSync(cdir, { recursive: true, force: true }); fs.mkdirSync(cdir, { recursive: true });
    fs.writeFileSync(path.join(cdir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Epoch store connect', version: '1.0', externally_connectable: { matches: ['https://chromewebstore.google.com/*'] } }));
    const swap = `(() => { try { window.chrome = {}; } catch (e) {} try { window.browser = {}; } catch (e) {} return true; })()`;
    const before = await wc.executeJavaScript(`(window.__c = window.chrome, true)`);
    await wc.executeJavaScript(swap); await wc.mainFrame.frames[0].executeJavaScript(swap);
    const SET = tabs.openSettings(); opened.add(SET); await loaded(SET);
    ext._setPicker(() => cdir);
    r = await W(SET).executeJavaScript('epochInternal.extensions.loadUnpacked()');
    const CID = r && r.id;
    check('34 (an extension whose externally_connectable lets the store connect loads)', !!CID && !!await until(() => ses.extensions.getExtension(CID)), r);
    await sleep(800);
    const NS = `JSON.stringify({ chrome: typeof window.chrome, browser: typeof window.browser, webstore: typeof (window.chrome && chrome.webstorePrivate),
      management: window.chrome && chrome.management && typeof chrome.management.getAll === 'function' ? (String(chrome.management.getAll).includes('[native code]') ? 'native' : 'shim') : 'none',
      runtime: typeof (window.chrome && chrome.runtime && chrome.runtime.sendMessage), pinned: !Object.getOwnPropertyDescriptor(window, 'chrome').configurable && !Object.getOwnPropertyDescriptor(window, 'chrome').writable,
      same: window.__c === undefined || window.__c === window.chrome })`;
    const RC = open(URL0); await loaded(RC); await sleep(300);
    r = { top: JSON.parse(await wc.executeJavaScript(NS)), frame: JSON.parse(await wc.mainFrame.frames[0].executeJavaScript(NS)), fresh: JSON.parse(await W(RC).executeJavaScript(NS)),
      freshFrame: JSON.parse(await W(RC).mainFrame.frames[0].executeJavaScript(NS)) };
    check('34 window.chrome stays the shim\'s (fixed), window.browser none: no native management after the load, top frame or a fresh page', before
      && [r.top, r.fresh].every(x => x.chrome === 'object' && x.browser === 'undefined' && x.webstore === 'object' && x.management === 'shim' && x.pinned && x.same), r);
    check('34 … and in frames on the store\'s origin, no chrome.management and no browser at all', [r.frame, r.freshFrame].every(x => x.browser === 'undefined' && x.webstore === 'undefined' && x.management === 'none' && x.pinned), r);
    check('34 … while the store still reaches that extension as in Chrome (chrome.runtime, bound by Chromium on the fixed object)', r.top.runtime === 'function' && r.fresh.runtime === 'function', r);
    // §442: an extension loaded from Settings (unpacked) is never told to store pages, by list, by id or by event
    const ids = w => w.executeJavaScript('new Promise(r => chrome.management.getAll(a => r(a.map(x => x.id))))');
    await sleep(1500);
    r = { wc: await logOf(wc), wc2: await logOf(wc2), list: await ids(wc2), status: await wc2.executeJavaScript(`new Promise(r => chrome.webstorePrivate.getExtensionStatus(${JSON.stringify(CID)}, undefined, s => r(s)))`).catch(e => String(e)) };
    check('34 a load from Settings never reaches the store pages (no onInstalled, not in getAll, installable by id)',
      ![...r.wc, ...r.wc2].some(x => x.includes(CID)) && !r.list.includes(CID) && r.status === 'installable', r);
    r = await W(SET).executeJavaScript(`epochInternal.extensions.remove(${JSON.stringify(CID)})`);
    await sleep(1500);
    check('34 … nor its removal from Settings', r.ok && ![...await logOf(wc), ...await logOf(wc2)].some(x => x.includes(CID)), { r, wc2: await logOf(wc2) });
    ext._setPicker(null); tabs.close(RC); opened.delete(RC);

    // ---- never in a ghost or incognito ----
    const g = ghost.open({ owner: 'store test', ownerKind: 'plugin', profile: P0, space: 'home' });
    await g.navigate(at('/ghost'));
    const gwc = webContents.getAllWebContents().find(w => w.getURL() === at('/ghost'));
    if (gwc) handle(gwc.session);
    r = await g.navigate(URL0);
    const gShim = gwc && await gwc.executeJavaScript(SHIM);
    check('34 never in a ghost tab', !!gwc && r && r.ok && gShim === 'undefined|undefined' && ext.storeFrame(gwc, gwc.mainFrame) === null, { r, gShim });
    g.close();
    await S(`epoch.incognito.open()`);
    const Pi = await until(() => incognito.childOf(P0)), IW = Pi && mainExports.windowOf(Pi);
    if (IW) {
      await IW.shellReady;
      const m = IW.tabs, iid = m.create({ url: 'about:blank' });
      await until(() => m.wcOf(iid) && !m.wcOf(iid).isLoading(), 8000);
      const iwc = m.wcOf(iid); handle(iwc.session);
      m.navigate(iid, URL0);
      await until(() => iwc.getURL() === URL0 && !iwc.isLoading(), 8000); await sleep(300);
      const iShim = await iwc.executeJavaScript(SHIM);
      check('34 never in an incognito window', iShim === 'undefined|undefined' && ext.storeFrame(iwc, iwc.mainFrame) === null, iShim);
      const gone = new Promise(res => IW.win.once('closed', res)); IW.win.close(); await gone; await sleep(400);
    } else check('34 never in an incognito window', false, 'no incognito window');

    // ---- the agent: install_extension asks Yes first, then Epoch's card ----
    const agent = require('../agent'), tk = { profile: P0, step: () => {}, whenPauseWanted: () => new Promise(() => {}), wantsPause: () => false };
    let asked = null;
    const bt = agent.browserTools({ profile: P0, goal: 'add this extension', signal: new AbortController().signal, tk, confirm: async q => { asked = q; return false; } });
    r = await bt.call('install_extension', { extension: URL0 });
    check('34 the agent\'s install_extension asks the owner first; No is final and shows no card', r === 'user declined; do not retry' && asked && asked.action === 'install' && asked.target === SID
      && !await card() && !installed(), { r, asked });
    await bt.close();
    const done = ext.agentInstall(P0, URL0, async () => true);
    c = await until(card, 8000);
    check('34 … after Yes, Epoch\'s own install card', !!c && c.origin === 'Epoch shim test', c);
    await answerCard('cancel');
    check('34 … and Cancel there installs nothing', await done === 'the owner cancelled in the install card; do not retry' && !installed());
    const ctl = new AbortController();
    const bt2 = agent.browserTools({ profile: P0, goal: 'add this extension', signal: ctl.signal, tk, confirm: async () => true });
    const pend = bt2.call('install_extension', { extension: URL0 }).then(v => 'returned ' + v, e => 'threw ' + e.message);
    c = await until(card, 8000);
    ctl.abort(); r = await pend; await sleep(500);
    check('34 the agent\'s Stop closes its install card and installs nothing', !!c && r === 'threw stopped' && !await card() && !installed() && !fs.existsSync(path.join(P0.dir, 'Extensions', SID)), { r, c });
    await bt2.close().catch(() => {});
  } finally {
    for (const s of handled) { try { s.protocol.unhandle('https'); } catch {} }
    ext._setStore(null);
    for (const id of opened) tabs.close(id);
    server.close();
  }
};
