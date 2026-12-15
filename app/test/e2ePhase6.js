// Hidden phase 6 (§190–): picked tabs and their menu; the auto-hidden tab rail. Loopback pages only; settings put back.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, tabs, loaded, P0, mainExports }) => {
  const W = mainExports.windowOf(P0), shell = W.shellView.webContents, S = js => shell.executeJavaScript(js), nav = require('../nav-extras');
  const plugins = require('../plugins'), savedLayout = { ...plugins.of(P0).data.layout };
  const wav = (() => { const n = 8000, b = Buffer.alloc(44 + n); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44); return b; })();
  const long = '<!doctype html><title>Long read</title><body style="font:16px sans-serif"><h1>Intro</h1><div style="height:1800px"></div><h2>Middle part</h2><div style="height:1800px"></div><h2>The end</h2><div style="height:1800px"></div>';
  const server = http.createServer((req, res) => {
    if (req.url === '/tone.wav') { res.writeHead(200, { 'content-type': 'audio/wav' }); return res.end(wav); }
    res.writeHead(200, { 'content-type': 'text/html' });
    if (req.url === '/long') return res.end(long);
    if (req.url === '/type') return res.end('<!doctype html><title>Type</title><body style="margin:0"><p id="t" style="margin:0;font:600 18px/26px Georgia, serif">Harbour notes</p></body>');
    if (req.url === '/login') return res.end('<!doctype html><title>Sign in</title><form><input name="u"><input type="password" name="p"></form>');
    if (/^\/article\d$/.test(req.url)) return res.end('<!doctype html><title>Article ' + req.url.slice(-1) + '</title><article><h1>Article ' + req.url.slice(-1) + '</h1><p>The harbour was quiet at dawn and the boats waited for the tide to turn.</p><p>Later the wind rose and the gulls came back over the stones.</p></article>');
    if (req.url === '/sound') return res.end('<!doctype html><title>Sound</title><audio id="a" src="/tone.wav" autoplay loop></audio>');
    res.end('<!doctype html><title>Page ' + req.url.slice(1) + '</title><p>x');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port, previous = tabs.activeId(), open = [];
  try {
    // §190: ⌘-click picks tabs; the right-click menu acts on all of them
    for (const n of ['a', 'b', 'c']) { const id = tabs.create({ url: base + '/' + n, activate: false }); open.push(id); await loaded(id); }
    tabs.activate(open[0]);
    await until(() => S(`document.querySelectorAll('.tab[data-id="${open[2]}"]').length === 1`), 3000);
    const click = (id, mods) => S(`document.querySelector('.tab[data-id="${id}"] .t').dispatchEvent(new MouseEvent('click', { bubbles: true, ${mods} })); true`);
    await click(open[1], 'metaKey: true');
    check('190 ⌘-click picks a tab with the active one', !!await until(() => S(`[...document.querySelectorAll('.tab.picked')].map(n => +n.dataset.id).sort().join() === '${[open[0], open[1]].sort().join()}'`), 2000) && tabs.activeId() === open[0]);
    await click(open[2], 'shiftKey: true');
    check('190 Shift-click picks the run from the active tab', !!await until(() => S(`document.querySelectorAll('.tab.picked').length === 3`), 2000));
    const split = require('../split'); let menu = null; split._setPopup(t => { menu = t; });
    try {
      await S(`document.querySelector('.tab[data-id="${open[1]}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); true`);
      await until(() => menu, 3000);
      const labels = (menu || []).map(i => i.label || '-');
      check('190 a right-click on a picked tab shows the menu for all of them', labels.includes('Add 3 tabs to new group') && labels.includes('Bookmark 3 tabs') && labels.includes('Close 3 tabs'), labels);
      menu.find(i => i.label === 'Add 3 tabs to new group').click();
      const g = tabs.list().tabs.find(t => t.id === open[0])?.group;
      check('190 Add to new group groups all three', g != null && open.every(id => tabs.list().tabs.find(t => t.id === id)?.group === g));
      await click(tabs.activeId(), ''); // a plain click lets the pick go
      check('190 a plain click lets the picked tabs go', !!await until(() => S(`document.querySelectorAll('.tab.picked').length === 0`), 2000));
      await click(open[1], 'metaKey: true'); menu = null;
      await until(() => S(`document.querySelectorAll('.tab.picked').length === 2`), 2000);
      await S(`document.querySelector('.tab[data-id="${open[1]}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); true`);
      await until(() => menu, 3000);
      menu?.find(i => i.label === 'Close 2 tabs')?.click();
      check('190 Close closes the picked tabs only', !!await until(() => !tabs.has(open[0]) && !tabs.has(open[1]) && tabs.has(open[2]), 3000), { left: open.filter(id => tabs.has(id)), labels: (menu || []).map(i => i.label) });
    } finally { split._setPopup(null); }

    // §192: a link rule that moves a link to another space says so in the bar, with Undo
    const settings = require('../settings-store').of(P0), savedLinks = settings.get('links'), sp = require('../spaces').of(P0), here = tabs.currentSpace();
    const other = sp.ids().find(x => x !== here) || sp.create('Phase six');
    settings.set('links', { rules: [{ domain: 'route.localhost', profile: '', space: other, target: 'tab' }] });
    try {
      const link = 'http://route.localhost:' + server.address().port + '/routed';
      const r = await require('../navigation').openLink(W.tabs, link, { space: here, activate: false }); // the window's manager, as the page menu and pop-ups pass it
      open.push(r.id);
      check('192 the rule opens the link in the other space', r.ok && tabs.spaceOf(r.id) === other, r);
      check('192 the bar says where, with Undo', !!await until(() => S(`!document.getElementById('routedChip').hidden && document.getElementById('routedText').textContent === ${JSON.stringify('Opened in ' + sp.labelOf(other) + ' ·')}`), 3000),
        await S(`[document.getElementById('routedChip').hidden, document.getElementById('routedText').textContent]`));
      const count = tabs.list().tabs.length;
      await S(`document.getElementById('routedUndo').click(); true`);
      check('192 Undo closes it there and opens the link here', !!await until(() => !tabs.has(r.id) && tabs.spaceOf(tabs.activeId()) === here && /\/routed$/.test(tabs.wcOf(tabs.activeId())?.getURL() || ''), 5000), { count, active: tabs.wcOf(tabs.activeId())?.getURL() });
      open.push(tabs.activeId());
    } finally { settings.set('links', savedLinks); }

    // §193: snooze closes a tab now and brings it back, in the background, when it is due
    const snooze = require('../snooze'), z = tabs.create({ url: base + '/later', activate: false }); open.push(z); await loaded(z);
    const zm = require('../tab-actions').menuItems(tabs, z, P0).find(i => i.label === 'Snooze');
    check('193 the tab menu offers Snooze with its times', !!zm && zm.submenu.map(i => i.label).includes('Tomorrow'), zm?.submenu?.map(i => i.label));
    check('193 Snooze closes the tab and keeps it for later', snooze.snooze(P0, tabs, z, Date.now() + 60000).ok && !tabs.has(z) && snooze.of(P0).list().some(x => x.url === base + '/later'));
    const n0 = tabs.list().tabs.length;
    check('193 when due it comes back in the background', snooze.wake(P0, tabs, Date.now() + 120000) === 1 && tabs.list().tabs.length === n0 + 1 && tabs.list().tabs.some(t => t.url === base + '/later' && t.id !== tabs.activeId()));
    for (const t of tabs.list().tabs) if (t.url === base + '/later') open.push(t.id);

    // §194: the outline lists the headings and marks where the owner left the page last time
    const outline = require('../page-outline'), lt = tabs.create({ url: base + '/long' }); open.push(lt); await loaded(lt); tabs.activate(lt);
    const lw = tabs.wcOf(lt); lw.setBackgroundThrottling(false);
    await lw.executeJavaScript('scrollTo(0, 2200); true');
    lw.loadURL(base + '/a').catch(() => {}); await until(() => !lw.isLoading() && lw.getURL().endsWith('/a'), 5000);
    check('194 leaving a long page keeps where the owner stopped', !!await until(() => outline.stoppedAt(P0, base + '/long') > 0.3, 3000), outline.stoppedAt(P0, base + '/long'));
    lw.loadURL(base + '/long').catch(() => {}); await until(() => !lw.isLoading() && lw.getURL().endsWith('/long'), 5000);
    const or = await outline.outline(W), ol = (outline._lastMenu() || []).map(i => i.label || '-');
    check('194 /outline shows the headings with the mark', or.ok && ol[0] === 'Where you stopped' && ol.includes('Intro') && ol.includes('    Middle part · you stopped here') && ol.includes('    The end'), { or, ol });
    outline._lastMenu().find(i => i.label === '    The end').click();
    check('194 a heading scrolls the page there', !!await until(async () => await lw.executeJavaScript('scrollY') > 3000, 3000), await lw.executeJavaScript('scrollY'));

    // §195: the tab's volume reaches its audio now and on the next page load
    const st = tabs.create({ url: base + '/sound' }); open.push(st); await loaded(st);
    const sw = tabs.wcOf(st); sw.setBackgroundThrottling(false);
    const vol = () => sw.executeJavaScript('document.getElementById("a").volume');
    check('195 setting the tab volume changes its audio at once', W.tabs.setVolume(st, 0.3) && !!await until(async () => Math.abs(await vol() - 0.3) < 0.01, 3000) && tabs.list().tabs.find(t => t.id === st)?.volume === 30, await vol());
    sw.reload(); await until(() => !sw.isLoading(), 5000);
    check('195 ... and on the next load as it plays', !!await until(async () => Math.abs(await vol() - 0.3) < 0.01, 4000), await vol());
    check('195 back to full, the tab is untouched again', W.tabs.setVolume(st, 1) && !!await until(async () => await vol() === 1, 3000) && tabs.list().tabs.find(t => t.id === st)?.volume === undefined);

    // §197: /listen plays the unread reading list one article after another in one tab, marking each read
    const rl = require('../reading-list').of(P0), lq = require('../listen-queue'), added = [];
    for (const n of [1, 2]) { const r = rl.add({ url: base + '/article' + n, title: 'Article ' + n, text: 'The harbour was quiet at dawn.' }); if (r.ok) added.push(r.id); }
    const unreadBefore = rl.list().filter(x => !x.read).map(x => x.id).filter(id => !added.includes(id));
    for (const id of unreadBefore) rl.update(id, { read: true }); // only this test's two are unread
    try {
      const b = await lq.begin(W), q = lq._queue(W);
      check('197 /listen opens the oldest unread article and reads it aloud', b.ok && !!q && /\/article1$/.test(tabs.wcOf(q.tab)?.getURL() || '') && !!W.readAloudView, b);
      if (q) open.push(q.tab);
      const f1 = await lq.finished(W);
      check('197 when it finishes it is marked read and the next one plays in the same tab', f1.ok && f1.done === false && rl.get(added[0])?.read === true && /\/article2$/.test(tabs.wcOf(q.tab)?.getURL() || '') && !!W.readAloudView, f1);
      const f2 = await lq.finished(W);
      check('197 after the last one the queue ends', f2.ok && f2.done === true && rl.get(added[1])?.read === true && !lq._queue(W));
    } finally {
      lq.end(W); for (const id of added) rl.remove(id); for (const id of unreadBefore) rl.update(id, { read: false });
      require('../read-aloud').dispose?.(W);
    }

    // §198: /tile pins a box of the page as a small window showing that part of the real page, scrolled as it was
    const tile = require('../live-tile'), tt = tabs.create({ url: base + '/long' }); open.push(tt); await loaded(tt); tabs.activate(tt);
    const tw = tabs.wcOf(tt); tw.setBackgroundThrottling(false); await tw.executeJavaScript('scrollTo(0, 600); true');
    await until(() => tw.executeJavaScript('scrollY').then(y => y === 600), 2000);
    const tb = await tile.begin(W), ts = tile.pending.get(W);
    check('198 /tile shows the picker over the page', tb.ok && !!ts && ts.scroll[1] === 600, ts?.scroll);
    const pinned = ts ? tile.done(ts, { rect: { x: 10, y: 20, width: 300, height: 200 } }) : null, made = [...tile.tiles].at(-1);
    check('198 Pin opens the tile at the box\'s size, never on screen in a test', pinned?.ok && !!made && !made.win.isVisible() && made.win.getContentSize().join() === '300,200' && !tile.pending.has(W), made && made.win.getContentSize());
    const vb = made?.view.getBounds(), tabBox = tabs.viewOf(tt).getBounds();
    check('198 the page inside keeps the tab\'s size, moved so only the box shows', !!vb && vb.x === -10 && vb.y === -20 && vb.width === tabBox.width && vb.height === tabBox.height, { vb, tabBox });
    check('198 ... scrolled to where the page was', !!made && !!await until(() => made.view.webContents.executeJavaScript('scrollY').then(y => y === 600).catch(() => false), 6000));
    if (made) { // a page script or a redirect in the tile opens nothing; the owner's own click does
      const twc = made.view.webContents, count = () => tabs.list().tabs.length, n0 = count();
      await twc.executeJavaScript(`window.open(${JSON.stringify(base + '/long?tile=script')}); location.href = ${JSON.stringify(base + '/long?tile=redirect')}; true`).catch(() => {});
      await new Promise(r => setTimeout(r, 500));
      check('336 a pinned tile\'s own script opens no tab and the tile keeps its page', count() === n0 && !/tile=/.test(twc.getURL()), { added: count() - n0, url: twc.getURL() });
      twc.sendInputEvent({ type: 'mouseDown', x: 20, y: 30, button: 'left', clickCount: 1 }); twc.sendInputEvent({ type: 'mouseUp', x: 20, y: 30, button: 'left', clickCount: 1 });
      await new Promise(r => setTimeout(r, 150));
      await twc.executeJavaScript(`window.open(${JSON.stringify(base + '/long?tile=click')}); true`).catch(() => {});
      const clicked = await until(() => tabs.list().tabs.find(t => /tile=click/.test(t.url)), 3000);
      check('336 the owner\'s click in a tile opens its link as a tab', !!clicked); if (clicked) open.push(clicked.id);
    }
    made?.win.close();
    check('198 closing the window ends the tile', !!await until(() => !tile.tiles.has(made), 3000));

    // §200: the designer's inspector (the tests never write to the clipboard)
    const insp = require('../inspector'), ft = tabs.create({ url: base + '/type' }); open.push(ft); await loaded(ft); tabs.activate(ft);
    const fwc = tabs.wcOf(ft); fwc.setBackgroundThrottling(false); const font = await insp.identify(fwc, 20, 12);
    check('200 Identify font names the font, size, weight and line height', font?.text === 'Georgia · 18px · 600 · line 26px' && font.css === 'font: 600 18px/26px Georgia;', font);
    const fl = nav.contextMenuItems(ft, { x: 20, y: 12, editFlags: {} }, P0).map(i => i.label).filter(Boolean);
    check('200 the page menu has Identify font beside Inspect element', fl.indexOf('Identify font') === fl.indexOf('Inspect element') - 1, fl);
    for (let i = 0; i < 15 && !tile.pending.get(W); i++) { if (!await tile.begin(W, 'ruler').catch(() => null)) await new Promise(r => setTimeout(r, 200)); } // a tab just shown paints first
    const rs = tile.pending.get(W), before = tile.tiles.size;
    check('200 /ruler shows the picker and pins nothing', rs?.mode === 'ruler' && tile.done(rs, { rect: { x: 0, y: 0, width: 100, height: 50 } }).ok && tile.tiles.size === before && !tile.pending.has(W));
    const shot = await fwc.capturePage(), framed = require('electron').nativeImage.createFromBuffer(insp.frame(shot.toPNG()));
    check('200 Frame wraps a screenshot in a window frame', framed.getSize().width === shot.getSize().width && framed.getSize().height === shot.getSize().height + (shot.getSize().width >= 2000 ? 60 : 30), [shot.getSize(), framed.getSize()]);
    check('200 the screenshot card offers Frame', await S(`!!document.querySelector('#imageActions button[data-action="frame"]')`));
    check('200 the eyedropper is there for /eyedropper', await S(`typeof window.EyeDropper === 'function'`));

    // §199: presentation mode hides the other tabs' titles, holds notifications, blurs a page with a password field
    const pres = require('../presentation'), lg = tabs.create({ url: base + '/login', activate: false }); open.push(lg); await loaded(lg);
    const plain = tabs.create({ url: base + '/a' }); open.push(plain); await loaded(plain); tabs.activate(plain);
    const blurOf = id => tabs.wcOf(id).executeJavaScript('getComputedStyle(document.documentElement).filter');
    W.shellView.webContents.executeJavaScript('true'); // the bar is up
    await S(`epoch.presentation.set(true)`);
    check('199 /present: the bar says Presenting and only the shown tab keeps its title', !!await until(() => S(`document.documentElement.classList.contains('presenting') && !document.getElementById('presentChip').hidden && getComputedStyle(document.querySelector('.tab[data-id="${lg}"] .t')).visibility === 'hidden' && getComputedStyle(document.querySelector('.tab[data-id="${plain}"] .t')).visibility === 'visible'`), 3000));
    check('199 a page with a password field is blurred, an ordinary one is not', !!await until(async () => /blur/.test(await blurOf(lg)), 3000) && await blurOf(plain) === 'none', [await blurOf(lg), await blurOf(plain)]);
    check('199 notifications wait while presenting', pres.anyOn() && pres.onFor(P0));
    await S(`document.getElementById('presentEnd').click(); true`);
    check('199 End brings everything back', !!await until(async () => !pres.anyOn() && await blurOf(lg) === 'none' && await S(`!document.documentElement.classList.contains('presenting') && document.getElementById('presentChip').hidden`), 3000));
    pres.sharing(tabs.wcOf(plain));
    check('199 a page here sharing the screen turns it on by itself', pres.on(W));
    tabs.wcOf(plain).loadURL(base + '/b').catch(() => {});
    check('199 ... and off when that tab leaves the page', !!await until(() => !pres.on(W), 3000));

    // §191: under auto-hide the vertical tab rail is a 4 px edge until the pointer reaches it
    plugins.of(P0).configure({ layout: { position: 'top', verticalTabs: true, autoHide: true, compact: false } });
    check('191 auto-hide narrows the tab rail to its edge', !!await until(() => W.tabRail?.getVisible() && W.tabRail.getBounds().width === 4, 5000), W.tabRail?.getBounds());
    const page = tabs.viewOf(tabs.activeId()).getBounds().x;
    await until(() => W.tabRail.webContents.executeJavaScript('!!window.epoch').catch(() => false), 5000);
    await W.tabRail.webContents.executeJavaScript('epoch.ui.revealRail(true)');
    check('191 revealed, it lies over the page without moving it', !!await until(() => W.tabRail.getBounds().width === 184, 3000) && tabs.viewOf(tabs.activeId()).getBounds().x === page, { rail: W.tabRail.getBounds(), page });
    await W.tabRail.webContents.executeJavaScript('epoch.ui.revealRail(false)');
    check('191 and goes back to its edge', !!await until(() => W.tabRail.getBounds().width === 4, 3000));
  } finally {
    plugins.of(P0).configure({ layout: savedLayout });
    for (const id of open) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
