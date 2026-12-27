// §447 in the running app: leaving pages, quitting, documents a page builds itself, pop-up addresses, app links, local
// files, menus, window places and the rail's address. Windows stay hidden, pages are loopback, files are temporary, and
// dialogs and app handlers are fakes.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');

const PAGES = {
  '/edit': `<title>Form</title><textarea>draft</textarea><script>let dirty = false; addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });</script>`,
  '/maker': `<title>Maker</title><button id="open">Open</button><script>
    const made = (body, type = 'text/html') => URL.createObjectURL(new Blob([body], { type }));
    const invoice = () => made('<!doctype html><title>Invoice 12</title><p id="paid">Paid in full</p>');</script>`,
  '/apps': `<title>Apps</title><a id="mail" href="mailto:someone@example.test">Write</a>`,
  '/parts': `<title>Parts</title><style>body { margin: 0 } x-pay, x-shut, x-more { display: block; width: 200px; height: 60px }</style><x-pay></x-pay><x-shut></x-shut><x-more></x-more><script>
    for (const [name, mode, label] of [['x-pay', 'open', 'Pay now'], ['x-shut', 'closed', 'Pay now'], ['x-more', 'open', 'Details']]) customElements.define(name, class extends HTMLElement { constructor() {
      super(); const root = this.attachShadow({ mode }); root.innerHTML = '<button style="width:200px;height:60px">' + label + '</button>'; root.firstChild.onclick = () => { document.title = name + ' pressed'; }; } });</script>`,
  '/busy': `<title>Busy</title><script>setTimeout(() => { const at = Date.now(); while (Date.now() - at < 3000); }, 400);</script>`
};
async function serve() {
  const timers = new Set(), hosts = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); hosts.push(String(req.headers.host).split(':')[0]);
    if (u.pathname === '/to') { res.writeHead(302, { location: u.searchParams.get('url') }); return res.end(); }
    if (u.pathname === '/never') return; // a page that never answers
    if (u.pathname === '/slow') { // a download that takes a minute
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="big.bin"', 'content-length': 600000 });
      const t = setInterval(() => res.write(Buffer.alloc(1000)), 100); timers.add(t); res.on('close', () => { clearInterval(t); timers.delete(t); }); return;
    }
    res.setHeader('content-type', 'text/html');
    if (u.pathname === '/frame') return res.end(`<!doctype html><title>Frame</title><iframe src="${u.searchParams.get('src').replace(/["<>]/g, '')}"></iframe>`);
    if (u.pathname === '/jump') return res.end(`<!doctype html><title>Jump</title><script>setTimeout(() => { location = 'epoch-test-app://jump'; }, 300);</script>`);
    res.end('<!doctype html>' + (PAGES[u.pathname] || '<title>Page</title><p>Page</p>'));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { hosts, port: server.address().port, close: () => new Promise(r => { for (const t of timers) clearInterval(t); server.close(r); server.closeAllConnections(); }) };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** The owner's own press on the page: what lets a page ask before it closes. */
async function use(wc) {
  const pressed = new Promise(done => { const on = (_e, i) => { if (i.type === 'mouseUp') { wc.off('input-event', on); done(); } }; wc.on('input-event', on); });
  for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 5, y: 300, button: 'left', clickCount: 1 });
  await Promise.race([pressed, sleep(3000)]);
}
/** Native questions answered from `box.answer` (1: the safe choice) and written down. */
function questions() {
  const { dialog } = require('electron'), real = dialog.showMessageBoxSync, box = { answer: 1, asked: [], restore: () => { dialog.showMessageBoxSync = real; } };
  dialog.showMessageBoxSync = (...a) => { box.asked.push(a.at(-1).message); return typeof box.answer === 'function' ? box.answer(a.at(-1).message) : box.answer; };
  return box;
}

module.exports = async ({ S, check, until, tabs, P0, mainExports, invoke, shell, child, app }) => {
  const settings = require('../settings-store').of(P0), box = questions(), site = await serve(), { port } = site;
  const base = 'http://127.0.0.1:' + port, host = '127.0.0.1:' + port, previous = tabs.activeId(), made = new Set();
  const W0 = mainExports.windowOf(P0), W = id => tabs.wcOf(id), st = id => tabs.list().tabs.find(t => t.id === id), ids = () => new Set(tabs.list().tabs.map(t => t.id));
  const run = (id, js) => Promise.race([W(id).executeJavaScript(js, true), sleep(3000)]); // a page on its way out never answers
  const open = async (route, at = base) => { const id = tabs.create({ url: at + route }); made.add(id); await until(() => W(id).getURL().startsWith(at) && !W(id).isLoading(), 10000); return id; };
  const frameOf = (id, name) => until(() => W(id).mainFrame.framesInSubtree.find(f => { try { return new URL(f.url).hostname === name; } catch { return false; } }));
  const press = async id => { await use(W(id)); };
  const only = process.env.EPOCH_EVERYDAY_PART; // one part's name, for a quick run
  const part = async (name, fn) => { if (only && only !== name) return; try { await fn(); } catch (e) { check(`Everyday: ${name} ran to the end`, false, e.stack); } box.answer = 1; box.asked.length = 0; };
  try {
    await part('closing', async () => {
      const idle = await open('/edit'); await run(idle, 'dirty = true');
      tabs.close(idle); check('a page nobody used closes at once', !tabs.has(idle) && !box.asked.length, box.asked);
      const read = await open('/edit'); await press(read); const at = Date.now(); tabs.close(read);
      const gone = await until(() => !tabs.has(read)); check('a used page with nothing to lose closes without a question', !!gone && !box.asked.length && Date.now() - at < 450, { ms: Date.now() - at, asked: box.asked });
      const form = await open('/edit'); await press(form); await run(form, 'dirty = true');
      tabs.close(form); await until(() => box.asked.length); await sleep(100);
      check('a half-filled form asks before its tab closes, and Stay keeps it', tabs.has(form) && box.asked.join() === `Leave ${host}?` && await run(form, 'dirty'), box.asked);
      box.answer = 0; tabs.close(form); check('Leave closes it', !!await until(() => !tabs.has(form)));
      { // §457: the same question before several tabs close at once and before a tab is snoozed
        const actions = require('../tab-actions'), nav = require('../nav-extras'), snooze = require('../snooze'), a = await open('/edit'), b = await open('/edit'), front = await open('/edit');
        await press(front); tabs.activate(a); await press(a); await run(a, 'dirty = true'); tabs.activate(front); box.answer = 1; box.asked.length = 0;
        check('closing several tabs asks for a half-filled form behind, and Stay keeps them all', await actions.closeMany(P0, tabs, [a, b]) === 0 && tabs.has(a) && tabs.has(b) && box.asked.join() === `Leave ${host}?` && tabs.activeId() === a && await run(a, 'dirty'), box.asked);
        const items = snooze.of(P0).list().length, kept = await snooze.snooze(P0, tabs, a, Date.now() + 3600e3);
        check('Snooze asks too, and Stay leaves nothing waiting', !kept.ok && tabs.has(a) && snooze.of(P0).list().length === items && box.asked.length === 2, { kept, asked: box.asked });
        tabs.activate(front); box.answer = 0;
        const closed = await actions.closeMany(P0, tabs, [a, b]);
        check('Leave closes them as one entry and returns to the page before', closed === 2 && !tabs.has(a) && !tabs.has(b) && tabs.activeId() === front && box.asked.length === 3, { closed, asked: box.asked, active: tabs.activeId(), front });
        const back = nav.reopen(P0); check('one reopen brings both back', back != null && tabs.list().tabs.filter(t => t.url === base + '/edit').length >= 3);
        for (const t of tabs.list().tabs.filter(t => t.url === base + '/edit')) made.add(t.id);
      }
      box.answer = 1; box.asked.length = 0;
      const outer = await open('/frame?src=' + encodeURIComponent(`http://frame.test:${port}/edit`));
      const inner = await frameOf(outer, 'frame.test');
      await until(() => inner.executeJavaScript("document.readyState === 'complete'")); await inner.executeJavaScript('dirty = true');
      await press(outer); tabs.close(outer); await until(() => box.asked.length);
      check('a form in another site\'s frame counts', tabs.has(outer) && box.asked.length === 1, box.asked);
      tabs.close(outer, { quiet: true }); check('Epoch\'s own closing never asks', !tabs.has(outer) && box.asked.length === 1);
    });

    await part('windows', async () => {
      const area = require('electron').screen.getPrimaryDisplay().workArea, was = W0.win.getBounds();
      const before = new Set(mainExports.windowsOf(P0)), openW = async () => {
        mainExports.newWindow(P0, m => m.create({ url: base + '/edit' })); const X = mainExports.windowsOf(P0).find(x => !before.has(x));
        await X.shellReady; const wc = X.tabs.wcOf(X.tabs.activeId()); await until(() => !wc.isLoading() && wc.getURL().startsWith(base)); return { X, wc };
      };
      try {
        const place = { x: area.x + 40, y: area.y + 40, width: 900, height: 600 }; W0.win.setBounds(place);
        const { X, wc } = await openW(), b = X.win.getBounds();
        check('a further window opens just beside the front one, at its size', b.x === place.x + 28 && b.y === place.y + 28 && b.width === 900 && b.height === 600, b);
        await use(wc); await wc.executeJavaScript('dirty = true');
        X.win.close(); await until(() => box.asked.length); await sleep(100);
        check('closing a window asks for a half-filled form, and Stay keeps the window', !X.win.isDestroyed() && box.asked.join() === `Leave ${host}?`, box.asked);
        X.win.setBounds({ x: area.x + 60, y: area.y + 70, width: 880, height: 580 });
        box.answer = 0; X.win.close(); check('Leave closes the window', !!await until(() => X.win.isDestroyed()));
        const saved = require('../store').readJson(path.join(P0.dir, 'window.json'), 4096);
        check('a closing window leaves its place behind', saved?.x === area.x + 60 && saved.y === area.y + 70 && saved.width === 880 && saved.height === 580 && saved.maximized === false, saved);
      } finally { W0.win.setBounds(was); }
    });

    await part('app windows', async () => {
      const apps = require('../site-apps'), list = settings.get('siteApps'), a = { id: 'e'.repeat(32), name: 'Everyday app', url: base + '/edit', icon: { kind: 'glyph', value: 'globe' } };
      try {
        const set = settings.set('siteApps', [...list, a]), opened = apps.open(P0, a.id), rec = apps.live.get(P0.id + ':' + a.id);
        check('the app window opens for the test', set.ok && opened.ok && !!rec, { set, opened }); if (!rec) return;
        const wc = rec.view.webContents; await until(() => !wc.isLoading() && wc.getURL().startsWith(base));
        await use(wc); await wc.executeJavaScript('dirty = true');
        rec.win.close(); await until(() => box.asked.length); await sleep(100);
        check('an app window asks too, and Stay keeps it', !rec.win.isDestroyed() && box.asked.join() === `Leave ${host}?` && !rec.win.isVisible(), box.asked);
        check('quitting would ask it as well', await apps.mayLeave() === false && box.asked.length === 2, box.asked);
        box.answer = 0; rec.win.close(); check('Leave closes the app window', !!await until(() => rec.win.isDestroyed()));
      } finally { apps.live.get(P0.id + ':' + a.id)?.win.destroy(); settings.set('siteApps', list); }
    });

    await part('the last private window', async () => {
      const incognito = require('../incognito'); await incognito.open(P0);
      const Pi = incognito.childOf(P0), I = mainExports.windowOf(Pi), RS = js => I.shellView.webContents.executeJavaScript(js, true); await I.shellReady;
      const id = I.tabs.create({ url: base + '/maker' }), wc = I.tabs.wcOf(id); await until(() => !wc.isLoading() && wc.getURL().startsWith(base));
      wc.downloadURL(base + '/slow');
      await until(() => RS("!document.getElementById('prompt').hidden && document.getElementById('promptText').textContent.includes('big.bin')")); await sleep(600);
      await RS("document.querySelector('#prompt [data-choice=save]').click(); true");
      check('the private download runs', !!await until(() => require('../downloads').of(Pi).running() === 1));
      I.win.close(); await sleep(200);
      check('closing the last private window asks before it loses a download', !I.win.isDestroyed() && box.asked.join() === 'Close and cancel 1 download?', box.asked);
      const form = I.tabs.create({ url: base + '/edit' }), fw = I.tabs.wcOf(form); await until(() => !fw.isLoading() && fw.getURL() === base + '/edit');
      await use(fw); await fw.executeJavaScript('dirty = true', true); const both = ['Close and cancel 1 download?', `Leave ${host}?`];
      box.asked.length = 0; box.answer = m => (m === both[0] ? 0 : 1);
      for (const n of [2, 4]) { I.win.close(); await until(() => box.asked.length === n); await sleep(100); }
      check('Stay keeps the window and its download, and the next close asks about both again', !I.win.isDestroyed() && require('../downloads').of(Pi).running() === 1 && box.asked.join() === [...both, ...both].join(), box.asked);
      box.asked.length = 0; box.answer = 1; await Promise.race([incognito.closeFor(P0), sleep(3000)]);
      check('a locked or deleted profile takes its private window along without asking', I.win.isDestroyed() && !box.asked.length, box.asked);
    });

    await part('documents a page builds', async () => {
      const a = await open('/maker'), frames = () => W(a).mainFrame.framesInSubtree.map(f => f.url), pdf = require('./e2eD1').makePdf('Invoice 12');
      await run(a, `for (const [id, src] of [['page', invoice()], ['data', 'data:text/html,<p>Preview</p>'], ['pdf', made(new Uint8Array(${JSON.stringify([...pdf])}), 'application/pdf')]]) {
        const f = document.createElement('iframe'); f.id = id; f.src = src; document.body.append(f); } true`);
      check('an invoice a page builds shows inside it', !!await until(() => run(a, `document.getElementById('page').contentDocument?.getElementById('paid')?.textContent === 'Paid in full'`)), frames());
      check('so does a data: preview', !!await until(() => frames().some(u => u.startsWith('data:text/html'))), frames());
      check('and an embedded PDF opens in the viewer', !!await until(() => frames().some(u => u.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai')), 10000), frames());
      await press(a); await run(a, 'location = invoice(); true');
      check('a page can show its invoice in the tab', !!await until(() => st(a).title === 'Invoice 12' && st(a).url.startsWith('blob:' + base)), st(a));
      check('the bar names the page\'s own site for it', !!await until(() => S(`document.querySelector('#cmd').value.includes(${JSON.stringify(host)})`)), await S(`document.querySelector('#cmd').value`));
      const snap = Object.values(tabs.sessionSnapshot().spaces).flatMap(s => s.tabs).find(t => t.id === a), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-everyday-'));
      try { require('../session').save(dir, { tabs: [snap], activeId: a }); const back = require('../session').load(dir);
        check('after a restart the tab comes back to the page that built it', back.length === 1 && back[0].url === base + '/maker', back);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      tabs.back(a); check('Back returns to the page', !!await until(() => st(a).title === 'Maker' && !st(a).loading), st(a));
      const shut = await open('/maker'); await press(shut); await run(shut, 'location = invoice(); true'); await until(() => st(shut).title === 'Invoice 12');
      tabs.close(shut); await until(() => !tabs.has(shut)); const again = require('../nav-extras').reopen(P0); if (again) made.add(again);
      check('reopening the closed tab does too', !!again && !!await until(() => st(again)?.url === base + '/maker' && st(again).title === 'Maker' && !st(again).loading), again && st(again));
      tabs.activate(a);
      const opened = async (js, title) => { const old = ids(); await press(a); await run(a, `(() => { ${js}; return true; })()`); const t = await until(() => tabs.list().tabs.find(t => !old.has(t.id) && t.title === title)); if (t) made.add(t.id); return t; };
      for (const [how, js] of [['at once', 'window.open(invoice())'], ['through a blank one', "const w = window.open(); setTimeout(() => { w.location = invoice(); }, 200)"], ['through a named blank one', "const w = window.open('about:blank', 'bill'); w.location.href = invoice()"]]) {
        const t = await opened(js, 'Invoice 12'); check(`a page opens its invoice in a new tab ${how}`, !!t && t.url.startsWith('blob:' + base), t || tabs.list().tabs.map(t => [t.title, t.url]));
        if (t) { tabs.close(t.id); await until(() => !tabs.has(t.id)); const back = require('../nav-extras').reopen(P0); if (back) made.add(back);
          check(`and closed and reopened it is the page that built it (${how})`, !!back && !!await until(() => st(back)?.url === base + '/maker' && !st(back).loading), back && st(back));
          if (back) tabs.close(back, { quiet: true }); }
        tabs.activate(a);
      }
      // §447 (C1): the opener stops the pop-up's own load and writes a page into it
      const fake = await opened(`const w = window.open('http://bank.test:${port}/never'); w.stop(); w.document.write('<title>Your bank</title><p>Sign in</p>'); w.document.close()`, 'Your bank');
      check('a pop-up its opener wrote into never shows the address it asked for', !!fake && !JSON.stringify(st(fake.id)).includes('bank.test') && !(await S(`document.querySelector('#cmd').value`)).includes('bank.test'),
        { tab: fake && st(fake.id), bar: await S(`document.querySelector('#cmd').value`) });
      if (fake) tabs.close(fake.id, { quiet: true });
      const other = await open('/maker', `http://other.test:${port}`), foreign = await run(a, 'invoice()'), old = ids();
      await press(other); await run(other, `location = ${JSON.stringify(foreign)}; true`); await sleep(400);
      check('another site cannot show that document in its tab', W(other).getURL() === `http://other.test:${port}/maker`, W(other).getURL());
      await press(other); await run(other, `window.open(${JSON.stringify(foreign)}); true`); await sleep(400);
      check('nor open it in a new one', tabs.list().tabs.every(t => old.has(t.id)));
      await press(other); await run(other, "location = 'data:text/html,<title>Fake</title>'; true"); await sleep(400);
      check('a data: page never fills a tab', W(other).getURL() === `http://other.test:${port}/maker`, W(other).getURL());
    });

    await part('app links', async () => {
      const apps = require('../external-apps'), file = path.join(P0.dir, 'external-apps.json'), prior = fs.existsSync(file) ? fs.readFileSync(file) : null, opens = [];
      const mode = () => apps.state(W0).mode, reply = open => invoke('external-apps:reply', shell, { token: apps.state(W0).token, open, remember: false });
      const mail = async id => { await sleep(30); await press(id); await run(id, "document.getElementById('mail').click(); true"); };
      try {
        apps._setDeps({ name: () => 'Test app', open: async url => opens.push(url) }); if (prior) fs.rmSync(file); apps._drop(P0);
        const a = await open('/apps');
        await mail(a); check('a mail link asks', !!await until(() => mode() === 'sheet')); await reply(false);
        await mail(a); check('a second click on it asks again after Cancel', !!await until(() => mode() === 'sheet')); await reply(true);
        check('Open opens it', !!await until(() => opens.length === 1), opens);
        await mail(a); check('and a later click asks again after Open', !!await until(() => mode() === 'sheet'), { state: apps.state(W0), opens }); await reply(false);
        await run(a, "document.getElementById('mail').click(); document.getElementById('mail').click(); true"); await sleep(300);
        check('a page clicking its own link does not ask again', apps.state(W0).closed === true, apps.state(W0));
        require('../store').writePrivate(file, JSON.stringify({ v: 1, allows: [{ origin: base, scheme: 'epoch-test-app', name: 'Test app' }] })); apps._drop(P0); opens.length = 0;
        const own = await open('/jump'); check('a site the owner always allows opens its app by itself', !!await until(() => opens.length === 1), { opens, state: apps.state(W0) });
        for (const who of ['self', 'top']) {
          const f = await open('/frame?src=' + encodeURIComponent(`http://frame.test:${port}/${who === 'self' ? 'jump' : 'apps'}`));
          if (who === 'top') await (await frameOf(f, 'frame.test')).executeJavaScript("top.location = 'epoch-test-app://jump'; true", true); // as after a click in it
          check(`another site's frame inside it has to ask (${who})`, !!await until(() => mode() === 'chip' || mode() === 'sheet') && opens.length === 1, { opens, state: apps.state(W0) });
          if (apps.state(W0).token) await reply(false); tabs.close(f, { quiet: true });
        }
        const same = await open('/frame?src=' + encodeURIComponent(base + '/jump')); check('its own frame does not', !!await until(() => opens.length === 2), { opens, state: apps.state(W0) });
        for (const id of [own, same]) tabs.close(id, { quiet: true });
      } finally {
        if (apps.state(W0).token) await reply(false);
        if (prior) require('../store').writePrivate(file, prior); else fs.rmSync(file, { force: true });
        apps._drop(P0); apps._setDeps({ name: () => '', open: async () => {} });
      }
    });

    await part('outside agents', async () => {
      const ghosts = require('../ghost').of(P0), was = settings.get('agentSites'), opened = [];
      const ghost = async (url, sites = new Set()) => { const g = ghosts.open({ owner: 'Everyday fixture', ownerKind: 'mcp', sites }); opened.push(g); const r = await g.navigate(url); return { g, r }; };
      try {
        const { g } = await ghost(base + '/parts'); await until(() => g.title() === 'Parts');
        const press = (y, real) => g.click(undefined, undefined, { x: 100, y }, real), pay = [await press(30), await press(30, true)], shut = await press(90, true); await sleep(200);
        check('an agent cannot press Pay inside a component by its place', pay.every(r => r.ok === false) && g.title() === 'Parts', { pay, title: g.title() });
        check('nor a component closed to Epoch that has no name', shut.ok === false && g.title() === 'Parts', { shut, title: g.title() });
        const more = await press(150, true); check('an ordinary button inside one still works', more.ok === true && !!await until(() => g.title() === 'x-more pressed'), { more, title: g.title() });
        settings.set('agentSites', { ...was, alwaysAsk: ['ask.test'] }); site.hosts.length = 0;
        const ask = `http://ask.test:${port}/maker`, away = base + '/to?url=' + encodeURIComponent(ask), held = await ghost(away);
        check('a redirect to an Always ask site waits for the owner', !held.g.url().includes('ask.test') && held.g.held() === ask && !site.hosts.includes('ask.test'), { url: held.g.url(), result: held.r, hosts: site.hosts });
        const allowed = await ghost(away, new Set(['ask.test'])); check('and goes through once they allowed it', allowed.g.url() === ask, { url: allowed.g.url(), result: allowed.r });
      } finally { settings.set('agentSites', was); for (const g of opened) { try { g.close(); } catch {} } }
    });

    await part('menus', async () => {
      const { Menu } = require('electron'), mac = process.platform === 'darwin';
      const item = (label, key) => Menu.getApplicationMenu().items.flatMap(i => i.submenu?.items || []).find(i => i.label === label && (!key || i.accelerator === key));
      const click = i => i.click(i, W0.win), a = await open('/maker'), b = await open('/apps');
      const strip = tabs.list().tabs.filter(t => !t.homeItem), n = strip.findIndex(t => t.id === a) + 1;
      if (n < 9) { click(item('Tab ' + n, 'CmdOrCtrl+' + n)); check('the number keys go to a tab by its place', tabs.activeId() === a, { n, active: tabs.activeId(), a }); }
      click(item('Last tab', 'CmdOrCtrl+9')); check('and 9 to the last one', tabs.activeId() === strip.at(-1).id && strip.at(-1).id === b, tabs.activeId());
      tabs.activate(a); await run(a, `location = ${JSON.stringify(base + '/apps')}; true`); await until(() => st(a).title === 'Apps' && !st(a).loading);
      click(item('Back', mac ? 'Cmd+[' : 'Alt+Left') || item('Back')); check('the menu\'s Back goes back', !!await until(() => st(a).title === 'Maker'), [st(a), item('Back')?.accelerator]);
      click(item('Forward')); check('and Forward forward', !!await until(() => st(a).title === 'Apps'), [st(a), item('Forward')?.accelerator]);
      check('Settings has its usual key', item('Settings')?.accelerator === 'CmdOrCtrl+,', item('Settings')?.accelerator);
      const split = require('../split'), busy = await open('/busy'); let shown = 0, at = 0;
      try {
        await sleep(500); split._setPopup(() => { shown = Date.now(); }); at = Date.now(); await invoke('tabs:menu', shell, { id: busy });
        check('a busy page does not hold up its tab\'s menu', !!await until(() => shown) && shown - at < 1000, { ms: shown - at });
      } finally { split._setPopup(null); }
      await until(() => run(busy, 'true'), 8000);
    });

    await part('local files', async () => {
      const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-everyday-'))), at = n => path.join(dir, n);
      const go = async n => { const r = await S(`epoch.tabs.new(${JSON.stringify(at(n))})`); if (r.ok) made.add(r.id); return r.id; };
      const says = (id, t) => until(async () => await run(id, 'document.title') === t);
      try {
        fs.writeFileSync(at('prices.csv'), 'name,price\nTea,3\n'); fs.writeFileSync(at('odd.xyz'), Buffer.from([0, 1, 2, 3])); fs.writeFileSync(at('clip.mov'), Buffer.alloc(64));
        fs.writeFileSync(at('note.xhtml'), '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>A note</title></head><body><p>Hello</p></body></html>');
        fs.writeFileSync(at('list.html'), '<!doctype html><title>List</title><a id="gone" href="gone file.html">Gone</a>');
        const csv = await go('prices.csv'); check('a .csv file shows as text', !!await until(() => run(csv, "document.body?.innerText.includes('Tea,3')")), st(csv));
        const note = await go('note.xhtml'); check('an .xhtml file shows as a page', !!await until(() => run(note, "document.querySelector('p')?.textContent === 'Hello'")), st(note));
        const clip = await go('clip.mov'); check('a .mov file opens a player', !!await until(() => run(clip, "!!document.querySelector('video')")), st(clip));
        const odd = await go('odd.xyz'); check('a type no page shows says so', !!await says(odd, 'Cannot open odd.xyz'), [st(odd), W(odd).getURL()]);
        const list = await go('list.html'); await until(() => st(list).title === 'List'); await press(list); await run(list, "document.getElementById('gone').click(); true");
        check('a missing file says so', !!await says(list, 'Cannot find gone file.html'), [st(list), W(list).getURL()]);
        tabs.back(list); check('Back from it returns to the page', !!await until(() => st(list).title === 'List' && run(list, "!!document.getElementById('gone')")), [st(list), W(list).getURL()]);
        const lost = await go('later.html'); check('a file that is not there yet says so', !!await says(lost, 'Cannot find later.html'), [st(lost), W(lost).getURL()]);
        fs.writeFileSync(at('later.html'), '<!doctype html><title>Here now</title>'); tabs.activate(lost); await S('epoch.nav.reload()');
        check('reloading shows it once it is back', !!await until(() => st(lost).title === 'Here now'), [st(lost), W(lost).getURL()]);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });

    await part('the rail\'s address', async () => {
      const plugins = require('../plugins').of(P0), saved = plugins.data.layout, long = `http://a-shop-with-a-very-long-name-that-cannot-fit.in-the-rail.payments.test:${port}`;
      try {
        plugins.configure({ layout: { ...saved, position: 'top', verticalTabs: true, autoHide: false, compact: false } }); W0.win.emit('resize');
        const rail = await until(() => W0.tabRail && !W0.tabRail.webContents.isLoading() && W0.tabRail, 8000), R = js => rail.webContents.executeJavaScript(js, true);
        await open('/maker', long); await until(() => R("railAddress.textContent.includes('payments.test')"));
        const m = await R(`(() => { const s = railAddress.querySelector('span'), t = s.querySelector('bdi').firstChild, box = s.getBoundingClientRect(), part = (a, b) => { const r = document.createRange(); r.setStart(t, a); r.setEnd(t, b); const c = r.getBoundingClientRect(); return [c.left, c.right]; };
          return { box: [box.left, box.right], start: part(0, 3), end: part(t.length - 5, t.length), text: t.data }; })()`);
        check('a long host in the rail keeps its end in view', m.end[0] >= m.box[0] - 1 && m.end[1] <= m.box[1] + 1 && m.start[1] <= m.box[0] + 1, m);
        await open('/maker', `http://a.test:${port}`); await until(() => R(`railAddress.textContent.includes('a.test')`));
        const s = await R(`(() => { const s = railAddress.querySelector('span'), b = s.querySelector('bdi').getBoundingClientRect(), box = s.getBoundingClientRect(); return { box: [box.left, box.right], text: [b.left, b.right] }; })()`);
        check('a short one starts at the left', Math.abs(s.text[0] - s.box[0]) < 2, s);
      } finally { plugins.configure({ layout: saved }); W0.win.emit('resize'); await until(() => S('!document.documentElement.classList.contains("vertical")')).catch(() => {}); }
    });

    await part('quitting', async () => { // a child run: every window closed, and real quits
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-e2e-everyday-'));
      try {
        const q = await child(['e2e.js', '--everyday-quit-probe'], { EPOCH_TEST_USER_DATA: dir, EPOCH_EVERYDAY_BASE: base }, 120000);
        let rows = null; try { rows = JSON.parse(fs.readFileSync(path.join(dir, 'everyday-quit.json'), 'utf8')); } catch {}
        check('the quitting run finished with a real quit', q.code === 0 && Array.isArray(rows), { code: q.code, out: q.out.slice(-600), err: q.err.split('\n').filter(l => !/^\s*$/.test(l)).slice(-12) });
        for (const [name, ok, info] of rows || []) check(name, ok, info);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });
  } finally {
    for (const id of made) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    box.restore(); await site.close();
  }
};

/** Child run (e2e.js --everyday-quit-probe): Stay, every window closed, then a real quit. Its rows go to everyday-quit.json. */
module.exports.quitProbe = async ({ mainExports, until, base }) => {
  const { app, dialog, Menu } = require('electron'), routines = require('../routines'), box = questions(), rows = [], told = [];
  const check = (name, ok, info) => { rows.push([name, !!ok, ok ? undefined : info]); fs.writeFileSync(path.join(app.getPath('userData'), 'everyday-quit.json'), JSON.stringify(rows)); };
  const host = new URL(base).host, P = mainExports.firstWindow().profile, downloads = require('../downloads');
  const now = () => mainExports.windowsOf(P).filter(x => !x.win.isDestroyed()).at(-1), menu = (group, label) => { const i = Menu.getApplicationMenu().items.find(i => i.label === group).submenu.items.find(i => i.label === label); i.click(i, undefined); };
  const page = async (X, route) => { const id = X.tabs.create({ url: base + route }), wc = X.tabs.wcOf(id); await until(() => !wc.isLoading() && wc.getURL().startsWith(base), 10000); return wc; };
  const half = async X => { const wc = await page(X, '/edit'); await use(wc); await wc.executeJavaScript('dirty = true'); return wc; };
  const area = require('electron').screen.getPrimaryDisplay().workArea, place = { x: area.x + 50, y: area.y + 60, width: 940, height: 640 };
  let W1 = mainExports.firstWindow(); await W1.shellReady; W1.win.setBounds(place);
  require('../launch-guard').onQuit(app, () => told.push('quit'), () => told.push('stayed'));

  const form = await half(W1); app.quit(); await until(() => told.length);
  check('quitting asks for a half-filled form; Stay keeps everything open and calls off what waited for the quit', told.join() === 'stayed' && !W1.win.isDestroyed() && !form.isDestroyed() && box.asked.join() === `Leave ${host}?`, { told, asked: box.asked });
  box.asked.length = 0; await form.executeJavaScript('dirty = false');

  form.downloadURL(base + '/slow'); const S = js => W1.shellView.webContents.executeJavaScript(js, true);
  await until(() => S("!document.getElementById('prompt').hidden && document.getElementById('promptText').textContent.includes('big.bin')")); await sleep(600);
  await S("document.querySelector('#prompt [data-choice=save]').click(); true"); await until(() => downloads.running() === 1);
  app.quit(); await until(() => box.asked.length); await sleep(300);
  check('quitting asks before it cancels a download, and Keep downloading keeps it', !W1.win.isDestroyed() && downloads.running() === 1 && box.asked.join() === 'Quit and cancel 1 download?', { asked: box.asked, running: downloads.running() });
  for (const d of downloads.of(P).list()) if (d.state === 'progressing') downloads.of(P).cancel?.(d.id);
  await until(() => downloads.running() === 0); box.asked.length = 0;

  // a schedule keeps Epoch running with every window closed
  const alive = routines.keepAlive; routines.keepAlive = () => true;
  const closeAll = async () => { for (const X of mainExports.windowsOf(P)) X.win.close(); return until(() => !mainExports.windowsOf(P).length); };
  const next = async () => { const X = await until(now, 15000); if (X) await X.shellReady; return X; };
  check('every window can close while a schedule keeps Epoch running', !!await closeAll(), mainExports.windowsOf(P).length);
  menu('File', 'New window'); let X = await next();
  check('New window works then, where the last one was', !!X && JSON.stringify(X.win.getBounds()) === JSON.stringify(place), X && X.win.getBounds());
  await closeAll(); menu('Tab', 'New tab'); X = await next(); check('so does New tab', !!X && X.tabs.list().tabs.length > 0, X && X.tabs.list().tabs.map(t => t.url));
  const file = path.join(fs.realpathSync.native(app.getPath('userData')), 'opened.html'); fs.writeFileSync(file, '<!doctype html><title>Opened</title>');
  const showOpen = dialog.showOpenDialog; dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  await closeAll(); menu('File', 'Open file…'); X = await next();
  check('and Open file', !!X && !!await until(() => X.tabs.list().tabs.some(t => t.title === 'Opened')), X && X.tabs.list().tabs.map(t => [t.title, t.url]));
  dialog.showOpenDialog = showOpen; await closeAll(); app.emit('open-file', { preventDefault() {} }, file); X = await next();
  check('a double-clicked page opens a window too', !!X && !!await until(() => X.tabs.list().tabs.some(t => t.title === 'Opened')), X && X.tabs.list().tabs.map(t => [t.title, t.url]));
  routines.keepAlive = alive;

  await half(X); told.length = 0; box.asked.length = 0; box.answer = 0; require('../launch-guard').onQuit(app, () => told.push('quit'), () => told.push('stayed'));
  app.once('will-quit', () => check('Leave quits, and what waited for the quit runs', told.join() === 'quit' && box.asked.join() === `Leave ${host}?`, { told, asked: box.asked }));
};
