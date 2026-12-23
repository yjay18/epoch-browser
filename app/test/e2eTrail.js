// Hidden trail map (§182, §456), with real presses on Back and Forward: held, greyed, slid off, let go over a page. The tabs:
// one that went back and took another way, apps that change their address in place, one from the last session, one that
// also showed Home and a file, one with unsaved changes. Then the side bar, whose buttons are in a view of their own.
'use strict';
const fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path'), { pathToFileURL } = require('node:url');
module.exports = async ({ check, until, sleep, tabs, loaded, S, shell, mainExports, P0 }) => {
  const W = mainExports.windowOf(P0), themes = require('../home-themes'), theme0 = themes.of(P0).state.theme, plugins = require('../plugins').of(P0), layout = structuredClone(plugins.data.layout), previous = tabs.activeId(), opened = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-trail-')), file = path.join(dir, 'notes.html');
  fs.writeFileSync(file, '<!doctype html><title>Field notes</title><p>Low water at six.');
  const server = http.createServer(async (req, res) => { if (req.url === '/slow') await sleep(600); res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!doctype html><title>${req.url.startsWith('/shop') ? 'Shop' : 'Page ' + req.url.slice(1)}</title><p>${req.url}</p>`); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const at = p => `http://127.0.0.1:${server.address().port}/${p}`, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const rows = () => S("window.epochTrail.isOpen() && [...document.querySelectorAll('#trailPopover .trail-row')].map(b => [...b.children].map(n => n.textContent).join(' ') + (b.getAttribute('aria-current') ? '*' : ''))");
  const rowAt = title => S(`(b => { const r = b.getBoundingClientRect(); return { x: Math.round(r.left + 90), y: Math.round(r.top + 14) }; })([...document.querySelectorAll('#trailPopover .trail-row')].find(b => b.textContent.startsWith(${JSON.stringify(title)})))`);
  const mouse = (type, p, wc = shell, button = 'left') => wc.sendInputEvent({ type, ...p, button, clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) });
  const down = async (id, wc = shell) => {
    const p = await wc.executeJavaScript(`(r => ({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }))(document.getElementById('${id}').getBoundingClientRect())`, true);
    wc.sendInputEvent({ type: 'mouseMove', ...p }); await sleep(60); mouse('mouseDown', p, wc); return p;
  };
  /** Press until the map shows (a hidden window's timers are slow) and let go on the button: { map, after }. */
  const hold = async (id = 'back', wc = shell) => { const p = await down(id, wc), map = await until(rows, 4000); mouse('mouseUp', p, wc); await sleep(300); return { map, after: await rows() }; };
  const slide = async (a, b, wc) => {
    for (const k of [.3, .6, .9, 1]) { mouse('mouseMove', { x: Math.round(a.x + (b.x - a.x) * k), y: Math.round(a.y + (b.y - a.y) * k) }, wc); await sleep(30); }
    for (const type of ['keyDown', 'keyUp']) shell.sendInputEvent({ type, keyCode: 'Shift' }); await sleep(80); // moves wait for a frame, which a hidden window never draws, or for the next key
  };
  const click = async p => { mouse('mouseDown', p); await sleep(40); mouse('mouseUp', p); await sleep(150); };
  const shut = async () => { await S('window.epochTrail.close(); true'); await sleep(150); };
  const open = async (o = {}) => { const id = tabs.create(o); opened.push(id); tabs.activate(id); await loaded(id); return id; };
  const url = id => tabs.wcOf(id).getURL(), on = (id, u) => until(() => url(id) === u && !tabs.wcOf(id).isLoading());
  const go = async (id, p) => { await tabs.wcOf(id).loadURL(at(p)); await on(id, at(p)); };
  const page = (id, js) => tabs.wcOf(id).executeJavaScript(js, true), OBJECT = 'onbeforeunload = e => e.preventDefault(); true';
  const { dialog } = require('electron'), sheet = dialog.showMessageBoxSync, focus = require('../focus').of(P0), asked = []; let stay = false; // "Leave site?"
  dialog.showMessageBoxSync = (...a) => { asked.push(a.at(-1).message); return stay ? 1 : 0; };
  try {
    // ---- a → b → c, back to b, on to x: the way left stays ----
    const tab = await open({ url: at('a') });
    await go(tab, 'b'); await go(tab, 'c'); tabs.back(tab); await on(tab, at('b')); await go(tab, 'x'); await sleep(200);
    let r = await hold();
    check('182 holding Back shows the trail with the old way on kept', same(r.map, ['Page a', 'Page b', 'Page c', 'Page x*']), r);
    check('456 …and it stays when the button is let go, on the same page', same(r.after, r.map) && url(tab) === at('x'), { ...r, at: url(tab) });
    check('182 the branch is drawn in its own column', same(await S("[...document.querySelectorAll('#trailPopover .trail-lines circle')].map(c => +c.getAttribute('cx'))"), [12, 12, 26, 12]));
    await click(await rowAt('Page c'));
    check('182 picking a page on another branch opens it in the tab', !!await on(tab, at('c')) && !await rows());
    await hold(); await click(await rowAt('Page a'));
    check('182 picking a page behind on the same line goes Back to it', !!await on(tab, at('a')) && tabs.wcOf(tab).navigationHistory.canGoForward());

    // ---- the button: greyed, Forward, a slide, a short press, the open map ----
    await until(() => S('document.getElementById("back").disabled')); r = await hold();
    check('456 a greyed Back shows the map too', same(r.map, ['Page a*', 'Page b', 'Page c', 'Page x', 'Page c']), r);
    let p = await down('back'); mouse('mouseUp', p); await sleep(300);
    check('456 a press on the button of an open map only closes it', !await rows() && url(tab) === at('a'), { at: url(tab) });
    r = await hold('forward'); check('456 Forward shows the same map', r.after?.[0] === 'Page a*' && url(tab) === at('a'), r); await shut();
    tabs.forward(tab); await on(tab, at('b')); await sleep(200);
    p = await down('back'); await slide(p, { x: p.x + 2, y: p.y + 40 }); r = await until(rows, 4000);
    const under = await S(`!!document.elementFromPoint(${p.x + 2}, ${p.y + 40})?.closest('.trail-row')`); mouse('mouseUp', { x: p.x + 2, y: p.y + 40 }); await sleep(200);
    check('456 a hand that drifts while it holds gets the map, and picks nothing it did not go to', !!r && under && same(await rows(), r) && url(tab) === at('b'), { r, under, at: url(tab) }); await shut();
    for (const type of ['mouseDown', 'mouseUp']) mouse(type, p, shell, 'right');
    check('456 a right click shows it', !!await until(rows)); await shut();
    p = await down('back'); await sleep(60); mouse('mouseUp', p);
    check('456 a short press is Back', !!await on(tab, at('a')) && !await rows(), { at: url(tab) });

    // ---- press, slide to a page, let go: opens it, as a menu does ----
    await go(tab, 'd'); await go(tab, 'e'); await sleep(200);
    p = await down('back'); await until(rows, 4000);
    const over = await rowAt('Page d'); await slide(p, over); const lit = await S('document.activeElement.textContent');
    mouse('mouseUp', over);
    check('456 letting go over a page opens it', !!await on(tab, at('d')) && !await rows(), { at: url(tab) });
    check('456 …which is marked under the pointer', lit === 'Page d', lit);

    // ---- apps that change their address without a load ----
    const app = await open({ url: at('mail#inbox') });
    for (const h of ['sent', 'drafts']) { await page(app, `location.hash = '${h}'`); await until(() => url(app).endsWith(h)); }
    r = await hold();
    check('456 an app that only changes its # has a map, each page with its address', same(r.map, ['#inbox', '#sent', '#drafts*'].map(h => 'Page mail /mail' + h)), r);
    await click(await rowAt('Page mail/mail#inbox')); check('456 …and goes to the page picked', !!await until(() => url(app).endsWith('#inbox')), url(app));
    const shop = await open({ url: at('shop') });
    await page(shop, "history.pushState({}, '', '/shop/item1'); history.replaceState({}, '', '/shop/item1?colour=red')"); await sleep(200); await go(shop, 'pay');
    r = await hold();
    check('456 an address replaced in place is the same page', same(r.map, ['Shop /shop', 'Shop /shop/item1?colour=red', 'Page pay*']), r);
    await click(await rowAt('Shop/shop/item1')); check('456 …and picking it lands on it', !!await until(() => url(shop) === at('shop/item1?colour=red')), url(shop));
    await sleep(200); await page(shop, "history.replaceState({}, '', '/shop')"); await until(() => url(shop) === at('shop')); await sleep(200); r = await hold();
    check('456 …also when it becomes that of the page before it', same(r.map, ['Shop*', 'Page pay']), r); await shut();
    const twice = await open({ url: at('one') }); await page(twice, "history.pushState({}, '', location.href)"); await until(() => S('!document.getElementById("back").disabled'));
    p = await down('back'); await sleep(1800); r = await rows(); mouse('mouseUp', p);
    check('456 with one page there is no map, and the press is still Back', !r && !!await until(() => tabs.wcOf(twice).navigationHistory.getActiveIndex() === 0), r);

    // ---- a tab from the last session, a duplicate, Home and a file in one tab ----
    const entries = ['s1', 's2', 's3'].map(s => ({ url: at(s), title: 'Page ' + s }));
    const kept = await open({ url: at('s2'), history: { entries, index: 1 }, lazy: true, activate: false }); await on(kept, at('s2')); await sleep(200);
    r = await hold(); check('456 a tab from the last session has its whole trail', same(r.map, ['Page s1', 'Page s2*', 'Page s3']), r);
    await click(await rowAt('Page s3')); check('456 …and goes to a page of it', !!await on(kept, at('s3')), url(kept));
    for (const theme of ['dotted', 'city']) { // a Dotted Home has a view of its own, a plain one shares the list of the pages after it
      themes.configure(P0, { theme });
      const mixed = await open({ regular: true }); tabs.navigate(mixed, at('m1')); await on(mixed, at('m1')); await go(mixed, 'm2');
      tabs.navigate(mixed, pathToFileURL(file).href); await on(mixed, pathToFileURL(file).href); await sleep(300);
      r = await hold(); check(`456 ${theme}: Home and a file are on the trail`, same(r.map, ['Home', 'Page m1', 'Page m2', 'Field notes*']), r);
      await click(await rowAt('Page m1')); check(`456 ${theme}: …a page before the file opens in one step`, !!await on(mixed, at('m1')), url(mixed)); await sleep(300);
      r = await hold('forward'); check(`456 ${theme}: …which leaves the rest ahead`, same(r.map, ['Home', 'Page m1*', 'Page m2', 'Field notes']), r);
      await click(await rowAt('Field notes')); check(`456 ${theme}: …the file too`, !!await on(mixed, pathToFileURL(file).href), url(mixed)); await sleep(300);
      tabs.back(mixed); check(`456 ${theme}: …and Back then goes to the page before it, not to where the jump began`, !!await on(mixed, at('m2')), url(mixed));
      stay = true; asked.length = 0; await page(mixed, OBJECT); tabs.navigate(mixed, at('new')); await until(() => asked.length); await sleep(200);
      check(`456 ${theme}: a page kept by Stay keeps what is ahead`, asked.length === 1 && url(mixed) === at('m2') && !!await until(() => tabs.list().tabs.find(t => t.id === mixed)?.canGoForward), { asked, at: url(mixed) });
      stay = false; await page(mixed, 'onbeforeunload = null; true');
      tabs.forward(mixed); await on(mixed, pathToFileURL(file).href); await sleep(300);
      await hold(); await click(await rowAt('Home'));
      check(`456 ${theme}: …and Home`, !!await until(() => tabs.list().tabs.find(t => t.id === mixed)?.isHome), tabs.list().tabs.find(t => t.id === mixed));
      await until(() => S('!document.getElementById("forward").disabled')); r = await hold('forward');
      check(`456 ${theme}: …with everything after it still ahead`, same(r.map, ['Home*', 'Page m1', 'Page m2', 'Field notes']), r); tabs.activate(tab);
      check(`456 ${theme}: another tab closes the map`, !!await until(async () => !await rows()));
      tabs.forward(mixed); check(`456 ${theme}: Forward goes to the next page on the map`, !!await on(mixed, at('m1')), url(mixed));
      tabs.activate(mixed); tabs.back(mixed); await until(() => tabs.list().tabs.find(t => t.id === mixed)?.isHome); await sleep(300); r = await hold('forward');
      check(`456 ${theme}: …and Back to Home leaves it ahead`, same(r.map, ['Home*', 'Page m1', 'Page m2', 'Field notes']), r); await shut(); tabs.activate(tab);
    }

    // ---- after Back from a file: what is ahead goes with the page that comes, not when it is asked for ----
    const quick = await open({ url: at('q1') }), ahead = () => !!tabs.list().tabs.find(t => t.id === quick)?.canGoForward, both = () => { for (const p of ['slow', 'q2']) tabs.navigate(quick, at(p)); };
    tabs.navigate(quick, pathToFileURL(file).href); await on(quick, pathToFileURL(file).href); await sleep(300); tabs.back(quick); await on(quick, at('q1')); await sleep(300);
    stay = true; asked.length = 0; await page(quick, OBJECT); both(); await until(() => asked.length); await sleep(400);
    check('456 two addresses in a row, and the page stays: so does what is ahead', url(quick) === at('q1') && ahead(), { at: url(quick), asked, ahead: ahead() });
    stay = false; await page(quick, 'onbeforeunload = null; true'); both(); const waiting = ahead(); await on(quick, at('q2')); await sleep(300);
    check('456 …and once a page comes it is gone', waiting && !ahead(), { waiting, after: ahead() });

    // ---- a page with unsaved changes, and a site a Focus session holds back ----
    const held = at('held').replace('127.0.0.1', 'localhost'), form = await open({ url: held }), session = () => url(form).startsWith(require('../focus').PAGE);
    const fill = async p => { await go(form, p); await page(form, OBJECT); await sleep(200); focus.start({ minutes: 25, domains: ['localhost'] }); };
    await fill('form'); stay = true; asked.length = 0; r = await hold(); await click(await rowAt('Page held')); await until(() => asked.length); await sleep(300);
    check('456 a page with unsaved changes may keep the tab', same(r.map, ['Page held', 'Page form*']) && asked.length === 1 && url(form) === at('form'), { r, asked, at: url(form) });
    stay = false; asked.length = 0; await page(form, `location.href = ${JSON.stringify(held)}; true`);
    check('456 …a link to that site asks once', !!await until(session) && asked.length === 1, { asked, at: url(form) });
    focus.end(); await on(form, held); await fill('again'); asked.length = 0; await hold(); await click(await rowAt('Page held'));
    check('456 …and so does the map', !!await until(session) && asked.length === 1, { asked, at: url(form) });
    focus.end(); check('456 …the site itself comes when the session ends', !!await on(form, held), url(form)); tabs.activate(tab); await sleep(200);

    // ---- the side bar (macOS): Back is in its own view, the map opens beside it ----
    if (process.platform === 'darwin') {
      plugins.configure({ layout: { ...layout, position: 'top', verticalTabs: true, autoHide: false, compact: false } }); W.win.emit('resize');
      const rail = () => W.tabRail.webContents;
      await until(() => W.tabRail && !rail().isLoading() && rail().executeJavaScript("!!document.getElementById('back')?.offsetWidth && !document.getElementById('back').disabled"), 8000); await sleep(300);
      r = await hold('back', rail());
      check('456 Back held in the side bar shows the map beside it, and it stays', r.map?.includes('Page d*') && same(r.after, r.map) && url(tab) === at('d')
        && await S("document.getElementById('trailPopover').getBoundingClientRect().left") === 240, r);
      await shut(); await sleep(300);
      p = await down('back', rail()); await until(rows, 4000); await sleep(200);
      const a = W.shellView.getBounds(), b = W.tabRail.getBounds(), row = await rowAt('Page a'), there = { x: row.x + a.x - b.x, y: row.y + a.y - b.y };
      await slide(p, there, rail()); mouse('mouseUp', there, rail());
      check('456 letting go over a page opens it from there too', !!await on(tab, at('a')) && !await rows(), { at: url(tab), rows: await rows() });
      check('456 …and the side bar passes nothing on after that', W.railPress === '', W.railPress);
      await rail().executeJavaScript("epoch.ui.focus('trail', 'hold')");
      check('456 …nor for a press that is over by the time its map opens', !!await until(rows) && W.railPress === '', W.railPress);
    }
  } finally {
    dialog.showMessageBoxSync = sheet; if (focus.session) focus.end();
    await S('window.epochTrail.close(); true').catch(() => {});
    themes.configure(P0, { theme: theme0 }); plugins.configure({ layout }); W.win.emit('resize');
    for (const id of opened) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r)); fs.rmSync(dir, { recursive: true, force: true });
  }
};
