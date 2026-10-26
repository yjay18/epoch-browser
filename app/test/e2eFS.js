// Pass FS (ARCHITECTURE.md 28): a page's full screen and macOS full screen. Every window stays hidden: macOS full screen is
// never reached in a test (main fakes the window's enter/leave-full-screen events and its windows are not fullscreenable),
// so these checks assert Dot's layout and state around Chromium's real enter/leave-html-full-screen events. A hidden window
// draws no frames, and a page waits for one to finish leaving full screen; so the main player tab is an offscreen view (as a
// surfaced ghost tab is in test modes), whose document enters and leaves full screen for real.
'use strict';
const http = require('node:http');

// a playing <video> (canvas stream, audible) in a player box with its own full-screen button
const PLAYER = `<div id=player style="width:700px;height:420px;background:#111"><video id=v autoplay playsinline width=640 height=360></video>
<button id=fsb onclick="player.requestFullscreen()">Full screen</button></div><div style="height:3000px">a long article</div><script>
window.seen = []; addEventListener('keydown', e => seen.push(e.key)); document.addEventListener('fullscreenchange', () => seen.push(document.fullscreenElement ? 'fs' : 'out'));
const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d'); let n = 0;
setInterval(() => { g.fillStyle = 'hsl(' + (n++ % 360) + ',80%,50%)'; g.fillRect(0, 0, 320, 180); }, 40);
v.srcObject = c.captureStream(25); v.play().catch(() => {});</script>`;

module.exports = async h => {
  const { S, check, until, sleep, tabs, W, loaded, P0, mainExports, visible } = h;
  const { Menu } = require('electron');
  const pip = require('../pip'), takeover = require('../takeover'), plugins = require('../plugins'), incognito = require('../incognito');
  const settings = require('../settings-store').of(P0);
  const Wr = mainExports.windowOf(P0), win = Wr.win, shell = Wr.shellView.webContents;
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0], port = server.address().port;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (p === '/fs/video') return res.end(`<!doctype html><title>Player</title>${PLAYER}`);
    if (p === '/fs/embed') return res.end(`<!doctype html><title>Embed</title><iframe src="http://embed.test:${port}/fs/video" allow="fullscreen" width=760 height=480></iframe>`);
    res.end(`<!doctype html><title>Page</title><p>${new URL(req.url, 'http://x').searchParams.get('t') || 'page'}</p>`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const at = (host, p) => `http://${host}:${server.address().port}${p}`;
  const savedLayout = JSON.parse(JSON.stringify(plugins.of(P0).data.layout || {})), savedFs = settings.get('fullscreen'), savedPip = settings.get('pip');
  const opened = new Set(), open = (url, o = {}) => { const id = tabs.create({ url, ...o }); opened.add(id); return id; };
  /** a tab on an offscreen view (it draws frames in a hidden window), adopted the way a surfaced ghost tab is */
  const openDrawn = url => {
    const { WebContentsView } = require('electron'), v = new WebContentsView({ webPreferences: { offscreen: true, session: require('../spaces').of(P0).sessionFor(tabs.currentSpace()),
      sandbox: true, contextIsolation: true, nodeIntegration: false, disableHtmlFullscreenWindowResize: true } });
    const id = tabs.create({ url, view: v }); opened.add(id); v.webContents.loadURL(url).catch(() => {}); return id;
  };
  const view = id => tabs.viewOf(id), box = v => JSON.stringify(v.getBounds()), size = () => win.getContentSize();
  const full = id => { const [w, hh] = size(), b = view(id).getBounds(); return b.x === 0 && b.y === 0 && b.width === w && b.height === hh; };
  const top = id => win.contentView.children.at(-1) === view(id);
  const fsId = () => Wr.tabs.fullscreenId(), st = id => tabs.list().tabs.find(t => t.id === id) || {};
  let seq = 0;
  /** a fresh player document in tab id (each scenario starts from a page that has never been in full screen) */
  const fresh = async (id, p = '/fs/video') => { tabs.navigate(id, at('127.0.0.1', p + '?n=' + (++seq))); await until(() => W(id).getURL().includes('n=' + seq) && !W(id).isLoading(), 10000); };
  /** the player's own button (a script with a user gesture, as a click gives) */
  const enter = async (id, wc = W(id)) => { wc.executeJavaScript(`document.getElementById('player').requestFullscreen().then(() => true, () => false)`, true).catch(() => {}); return !!await until(() => fsId() === id, 6000); };
  const esc = id => { for (const type of ['keyDown', 'keyUp']) W(id).sendInputEvent({ type, keyCode: 'Escape' }); };
  const left = () => until(() => fsId() == null, 6000);
  const settled = () => until(() => Wr.fsTarget == null, 3000); // the faked macOS transition arrived
  const menuItem = () => Menu.getApplicationMenu().items.find(i => i.label === 'View')?.submenu.items[0];
  const layout = l => { plugins.of(P0).configure({ layout: { ...savedLayout, autoHide: false, verticalTabs: false, position: 'top', compact: false, ...l } }); win.emit('resize'); };
  try {
    layout({});
    await until(() => Wr.shellView.getBounds().height === Wr.barH);
    check('FS View › Enter full screen is in the menu with macOS\'s own shortcut', menuItem()?.label === 'Enter full screen' && menuItem()?.accelerator === 'Ctrl+Cmd+F', menuItem() && menuItem().label);
    check('FS a test window can never go full screen for real', win.isFullScreenable() === false && win.isFullScreen() === false);

    // ---- 1. a page's full screen: Dot goes away and the page fills the window; Esc brings everything back ----
    const V = openDrawn(at('127.0.0.1', '/fs/video')); await loaded(V); await until(() => W(V).executeJavaScript('Array.isArray(window.seen)'));
    await W(V).executeJavaScript('scrollTo(0, 1200); true');
    const before = { shell: box(Wr.shellView), tab: box(view(V)) };
    check('FS a page in a tab gets its full screen permission and the event', await enter(V) && !!await until(() => W(V).executeJavaScript(`!!document.fullscreenElement`)));
    check('FS the page fills the whole window, above every other view', full(V) && top(V), view(V).getBounds());
    check('FS no bar at all: the shell is hidden', Wr.shellView.getVisible() === false);
    check('FS the window goes full screen for it (faked in tests)', !!await until(() => Wr.winFs && Wr.fsOwned) && menuItem()?.label === 'Exit full screen', [Wr.winFs, Wr.fsOwned]);
    esc(V);
    check('FS Esc goes to the page and ends its full screen (Dot never takes that key; Chromium does, as in Chrome)', !!await left()
      && !!await until(() => W(V).executeJavaScript(`!document.fullscreenElement && seen.join() === 'fs,out'`)), await W(V).executeJavaScript('seen'));
    check('FS …the page is where it was scrolled to', !!await until(() => W(V).executeJavaScript('scrollY === 1200')), await W(V).executeJavaScript('scrollY'));
    await settled();
    check('FS leaving restores the bar and the page where they were, and leaves the full screen Dot entered for it',
      Wr.shellView.getVisible() && box(Wr.shellView) === before.shell && box(view(V)) === before.tab && !Wr.winFs && !Wr.fsOwned && menuItem()?.label === 'Enter full screen',
      { now: [box(Wr.shellView), box(view(V))], before, winFs: Wr.winFs });

    // ---- 2. a tab that is not on screen never takes the screen; a frame's video can ----
    const B = open(at('127.0.0.1', '/fs/video?bg'), { activate: false }); await loaded(B);
    W(B).executeJavaScript(`document.getElementById('player').requestFullscreen().catch(() => {}); true`, true).catch(() => {}); await sleep(600);
    check('FS a page in a background tab never takes the screen', fsId() == null && Wr.shellView.getVisible() && tabs.activeId() === V);
    await fresh(V, '/fs/embed');
    const frame = () => W(V).mainFrame.framesInSubtree.find(f => f !== W(V).mainFrame && f.url.includes('embed.test'));
    await until(() => frame() && frame().executeJavaScript('!!document.getElementById("player")'), 8000);
    frame().executeJavaScript(`document.getElementById('player').requestFullscreen().catch(() => {}); true`, true).catch(() => {});
    check('FS a video in another site\'s frame goes full screen the same way', !!await until(() => fsId() === V, 6000) && full(V));
    tabs.activate(B);
    check('FS switching tabs during a page\'s full screen leaves it first, then switches', fsId() == null && tabs.activeId() === B && !view(V).getVisible()
      && Wr.shellView.getVisible() && !!await settled() && !Wr.winFs);
    tabs.activate(V);

    // ---- 3. macOS full screen: the bar waits at the edge, over the page; ⌘L and the pointer reveal it ----
    await fresh(V);
    await S('document.activeElement?.blur(); dot.ui.revealBar(false); true'); W(V).focus(); // the page has the keyboard, as after a click in it
    mainExports.toggleFullScreen(P0); await settled();
    check('FS View › Enter full screen puts the window in full screen', Wr.winFs && menuItem()?.label === 'Exit full screen');
    check('FS Hide bar in full screen (on by default): a 4 px edge, and the page keeps the whole screen', settings.get('fullscreen').hideBar === true
      && Wr.shellView.getBounds().height === 4 && full(V), [box(Wr.shellView), box(view(V))]);
    check('FS the hidden edge shows nothing over the page', !!await until(() => S(`document.documentElement.classList.contains('fs-hide') && document.documentElement.classList.contains('bar-hidden')
      && getComputedStyle(document.querySelector('.bar')).visibility === 'hidden'`)));
    // the pointer reaching the edge: the bar's own mouseenter / mouseleave (a hidden window has no real pointer to move there)
    const pointer = (wc, type) => wc.executeJavaScript(`document.dispatchEvent(new MouseEvent('${type}')); true`);
    await pointer(shell, 'mouseenter');
    check('FS the pointer at the top edge reveals the bar over the page (it does not move)', !!await until(() => Wr.shellView.getBounds().height === Wr.barH) && full(V)
      && !!await until(() => S(`!document.documentElement.classList.contains('bar-hidden') && getComputedStyle(document.querySelector('.bar')).visibility === 'visible'`)));
    await pointer(shell, 'mouseleave');
    check('FS the pointer leaving it (the keyboard elsewhere): back to the edge after a moment', !!await until(() => Wr.shellView.getBounds().height === 4), await S('document.hasFocus()'));
    Menu.getApplicationMenu().items.find(i => i.label === 'Tab').submenu.items.find(i => i.label === 'Open location').click();
    check('FS ⌘L reveals it', !!await until(() => Wr.shellView.getBounds().height === Wr.barH) && Wr.barRevealed && full(V), [box(Wr.shellView), Wr.barRevealed]);
    await S(`document.activeElement.blur(); dot.ui.revealBar(false); true`); await until(() => Wr.shellView.getBounds().height === 4);
    // a page's full screen inside macOS full screen: the window stays in full screen when the page leaves
    check('FS a page goes full screen inside macOS full screen too', await enter(V) && full(V) && !Wr.shellView.getVisible() && !Wr.fsOwned);
    await until(() => W(V).executeJavaScript('!!document.fullscreenElement')); // its own exit button, once it is in full screen
    W(V).executeJavaScript(`document.exitFullscreen().catch(() => {}); true`).catch(() => {});
    check('FS the page\'s own exit: back to the hidden bar, the window still in full screen', !!await left() && Wr.winFs && Wr.shellView.getVisible() && Wr.shellView.getBounds().height === 4 && full(V),
      { fs: fsId(), winFs: Wr.winFs, shell: box(Wr.shellView) });
    // the macOS gesture (green button, ⌃⌘F) while a page is in full screen: the page leaves it too
    await fresh(V); await enter(V);
    win.emit('leave-full-screen');
    check('FS leaving macOS full screen during a page\'s full screen ends that too', fsId() == null && !Wr.winFs && Wr.shellView.getVisible()
      && box(Wr.shellView) === before.shell && box(view(V)) === before.tab);
    settings.set('fullscreen', { hideBar: false });
    mainExports.toggleFullScreen(P0); await settled();
    check('FS with Hide bar in full screen off, the bar stays in full screen like Chrome', Wr.winFs && Wr.shellView.getBounds().height === Wr.barH && view(V).getBounds().y === Wr.barH);
    settings.set('fullscreen', savedFs); await until(() => Wr.shellView.getBounds().height === 4);
    // vertical tabs: their rail also waits at the left edge and reveals with the bar
    layout({ verticalTabs: true }); await until(() => Wr.tabRail && Wr.tabRail.getVisible());
    check('FS vertical tabs in full screen: the rail is a 4 px left edge, the page keeps the whole screen', !!await until(() => Wr.tabRail.getBounds().width === 4) && full(V), box(Wr.tabRail));
    await until(() => !Wr.tabRail.webContents.isLoading());
    await pointer(Wr.tabRail.webContents, 'mouseenter');
    check('FS the left edge reveals the rail and the bar over the page', !!await until(() => Wr.tabRail.getBounds().width === 184 && Wr.shellView.getBounds().height === Wr.barH) && full(V));
    await Wr.tabRail.webContents.executeJavaScript(`dot.ui.revealBar(false, 'rail')`); // (the rail keeps it while it has the keyboard)
    check('FS …and they go back to their edges', !!await until(() => Wr.tabRail.getBounds().width === 4 && Wr.shellView.getBounds().height === 4));
    // an agent working while the owner is in macOS full screen: the working line waits at the edge with the bar
    const tk = takeover.task({ profile: P0, owner: 'Dot chat', label: 'Find a lighthouse documentary', tabs: () => [tabs.pageFor(V)] });
    tk.step('Reading 127.0.0.1');
    await sleep(300);
    check('FS an agent at work in macOS full screen: the bar stays at its edge (calm: nothing pops in)', Wr.shellView.getBounds().height === 4);
    await S('dot.ui.revealBar(true)');
    check('FS …and its working line shows with the bar at the top edge', !!await until(() => Wr.shellView.getBounds().height === Wr.barH) && !!await until(() => visible('#working')));
    await S('dot.ui.revealBar(false)');
    tk.end();
    layout({});
    mainExports.toggleFullScreen(P0); await settled();
    check('FS leaving macOS full screen puts the bar and the page back', !Wr.winFs && box(Wr.shellView) === before.shell && box(view(V)) === before.tab && menuItem()?.label === 'Enter full screen');

    // ---- 4. layouts: split view, vertical tabs, bottom bar and auto-hide come back exactly ----
    await fresh(V);
    const R = open(at('127.0.0.1', '/fs/page?t=Notes')); await loaded(R);
    tabs.split(V, R, { focus: 'right' });
    const divider = () => win.contentView.children.find(v => Wr.tabs.isSplitter(v.webContents));
    await until(() => divider() && divider().getVisible());
    const split = { v: box(view(V)), r: box(view(R)), d: box(divider()), active: tabs.activeId() };
    check('FS split: the full-screen side fills the window; the other side and the divider hide', await enter(V) && full(V) && top(V)
      && !view(R).getVisible() && !divider().getVisible() && tabs.activeId() === split.active, { active: tabs.activeId() });
    esc(V); await left(); await settled();
    check('FS split: leaving brings back both sides, the divider and the focused side', box(view(V)) === split.v && box(view(R)) === split.r && view(R).getVisible()
      && divider().getVisible() && box(divider()) === split.d && tabs.activeId() === split.active && tabs.splitOf(V) !== null);
    tabs.unsplit(R); tabs.activate(V);
    layout({ position: 'bottom', verticalTabs: true, autoHide: true });
    await until(() => Wr.tabRail && Wr.tabRail.getVisible() && Wr.shellView.getBounds().height === 4);
    await fresh(V);
    const lay = { shell: box(Wr.shellView), rail: box(Wr.tabRail), tab: box(view(V)) };
    check('FS bottom bar, vertical tabs, auto-hide: the page still gets the whole window, the rail hides too', await enter(V) && full(V) && !Wr.tabRail.getVisible() && !Wr.shellView.getVisible());
    esc(V); await left(); await settled();
    check('FS …and each comes back where it was (the bar still auto-hidden)', box(Wr.shellView) === lay.shell && box(Wr.tabRail) === lay.rail && box(view(V)) === lay.tab
      && Wr.tabRail.getVisible() && Wr.shellView.getBounds().height === 4, { lay, now: [box(Wr.shellView), box(Wr.tabRail), box(view(V))] });
    layout({}); await until(() => Wr.shellView.getBounds().height === Wr.barH && !Wr.tabRail.getVisible());

    // ---- 5. cards: an urgent one ends the full screen first; any other waits behind it ----
    await fresh(V); await enter(V);
    let waiting = mainExports.promptIn(P0, { kind: 'data', origin: 'Dot', text: 'a note that can wait', choices: [{ id: 'ok', label: 'OK' }], safe: 'ok' });
    await sleep(500);
    check('FS a card that can wait stays behind the page in full screen', fsId() === V && !Wr.shellView.getVisible());
    esc(V); await left();
    check('FS …and shows once the page leaves it', !!await until(() => visible('#prompt')));
    await S(`document.querySelector('#prompt button[data-choice=ok]')?.click(); true`); await waiting;
    await fresh(V); await enter(V);
    waiting = mainExports.promptIn(P0, { kind: 'takeover', origin: 'Dot agent', text: 'needs you to sign in to example.test', choices: [{ id: 'later', label: 'later' }], safe: 'later' }, { timeoutMs: 0 });
    check('FS a takeover request ends the page\'s full screen first, then shows', fsId() == null && Wr.shellView.getVisible() && !!await until(() => visible('#prompt')));
    await sleep(600); await S(`document.querySelector('#prompt button[data-choice=later]')?.click(); true`); await waiting;
    for (const kind of ['cap', 'action']) {
      await fresh(V); await enter(V);
      waiting = mainExports.promptIn(P0, { kind, origin: 'Dot agent', text: 'paused', choices: [{ id: 'no', label: 'No' }], safe: 'no' });
      check(`FS a ${kind === 'cap' ? 'spending cap' : 'confirm'} card ends it first too`, fsId() == null && Wr.shellView.getVisible() && !!await until(() => visible('#prompt')));
      await sleep(600); await S(`document.querySelector('#prompt button[data-choice=no]')?.click(); true`); await waiting;
    }
    await settled();

    // ---- 6. picture in picture ----
    settings.set('pip', { auto: true });
    await fresh(V); await until(() => st(V).video === true, 12000);
    await pip.toggle(P0, V); await until(() => st(V).pip === true);
    check('FS the video in picture in picture comes back into the page when it goes full screen', await enter(V) && !!await until(() => st(V).pip === false, 6000)
      && !await W(V).mainFrame.executeJavaScript(`!!document.querySelector('[data-dot-pip="1"]')`), st(V));
    esc(V); await left();
    const U = open(at('127.0.0.1', '/fs/video?other')); await loaded(U); await until(() => st(U).video === true, 12000);
    await pip.toggle(P0, U); await until(() => st(U).pip === true);
    tabs.activate(V); await fresh(V); await until(() => st(V).video === true, 12000);
    await enter(V); await sleep(800);
    check('FS another tab\'s video stays in picture in picture', st(U).pip === true);
    esc(V); await left(); await pip.toggle(P0, U); await until(() => st(U).pip === false);
    for (const type of ['mouseDown', 'mouseUp']) W(V).sendInputEvent({ type, x: 4, y: 4, button: 'left', clickCount: 1 }); // the owner's own click: auto PiP may hand it a gesture
    await sleep(200); await fresh(V); await until(() => st(V).video === true, 12000);
    for (const type of ['mouseDown', 'mouseUp']) W(V).sendInputEvent({ type, x: 4, y: 4, button: 'left', clickCount: 1 });
    await enter(V);
    tabs.activate(U);
    check('FS switching tabs during full screen leaves it first; the playing video then pops out as with any switch', fsId() == null && !!await until(() => st(V).pip === true, 8000), st(V));
    tabs.activate(V); await until(() => st(V).pip === false, 6000);
    settings.set('pip', savedPip);

    // ---- 7. the front-screen agent: a page going full screen in its tab pauses it, as the owner's own input does ----
    await fresh(V);
    const tv = takeover.task({ profile: P0, owner: 'Dot chat', label: 'Play the trailer', tabs: () => [tabs.pageFor(V)] });
    tv.step('Opening 127.0.0.1');
    await enter(V);
    check('FS an agent working in the tab that goes full screen pauses (nothing drives a page you watch with no bar)',
      !!await until(() => (takeover.list(P0).find(x => x.id === tv.id) || {}).state === 'paused'), takeover.list(P0).find(x => x.id === tv.id));
    esc(V); await left();
    check('FS …and the bar shows it paused when the page leaves full screen', !!await until(() => S(`/Paused/.test(document.body.textContent)`)));
    tv.end();

    // ---- 8. incognito: the same in its own window ----
    await incognito.open(P0);
    const Pi = await until(() => incognito.childOf(P0)), IW = Pi && mainExports.windowOf(Pi);
    if (IW) {
      await IW.shellReady;
      const it = IW.tabs.activeId(); IW.tabs.navigate(it, at('127.0.0.1', '/fs/video?incognito'));
      await until(() => !IW.tabs.wcOf(it).isLoading() && IW.tabs.wcOf(it).getURL().includes('incognito'), 10000);
      IW.tabs.wcOf(it).executeJavaScript(`document.getElementById('player').requestFullscreen().catch(() => {}); true`, true).catch(() => {});
      const [iw, ih] = IW.win.getContentSize();
      check('FS incognito: a page goes full screen in its own window, the bar hidden', !!await until(() => IW.tabs.fullscreenId() === it, 6000)
        && !IW.shellView.getVisible() && JSON.stringify(IW.tabs.viewOf(it).getBounds()) === JSON.stringify({ x: 0, y: 0, width: iw, height: ih }) && !Wr.winFs);
      for (const type of ['keyDown', 'keyUp']) IW.tabs.wcOf(it).sendInputEvent({ type, keyCode: 'Escape' });
      check('FS incognito: Esc brings its bar back', !!await until(() => IW.tabs.fullscreenId() == null && IW.shellView.getVisible(), 6000));
      const gone = new Promise(r => IW.win.once('closed', r)); IW.win.close(); await gone;
    } else check('FS incognito window opened', false);

    // ---- 9. with the tab pass (27): the strip is hidden, so only what takes the page off the screen ends its full screen ----
    const tabActions = require('../tab-actions');
    const X = open(at('127.0.0.1', '/fs/page?t=Other'), { activate: false }); await loaded(X);
    tabs.activate(V); await fresh(V);
    const G = tabs.group([V], { name: 'Watch' });
    await enter(V);
    tabs.pin(X, true); tabs.move(V, 1); tabs.setMuted(V, true); await sleep(300);
    check('FS pins, moves, mute and groups leave a video in full screen alone (the strip is hidden)', fsId() === V && full(V) && top(V) && !Wr.shellView.getVisible() && W(V).isAudioMuted());
    tabs.updateGroup(G, { collapsed: true });
    check('FS collapsing its group shows another tab, so its full screen ends first', fsId() == null && tabs.activeId() !== V && Wr.shellView.getVisible() && !!await settled() && !Wr.winFs);
    tabs.activate(V); await fresh(V); await enter(V); await until(() => W(V).executeJavaScript('!!document.fullscreenElement'));
    const vwc = W(V), moved = await tabActions.act(P0, Wr.tabs, 'move-window', { id: V });
    const W2 = mainExports.windowsOf(P0)[1];
    check('FS Move to new window ends its full screen first; the new window is not in full screen and the tab stays muted',
      !!moved && moved.ok && fsId() == null && !!W2 && Wr.shellView.getVisible() && !!await settled() && !Wr.winFs && !W2.winFs && W2.fsTarget == null
      && W2.tabs.fullscreenId() == null && !!await until(() => vwc.executeJavaScript('!document.fullscreenElement')) && vwc.isAudioMuted(), { moved, fs: fsId(), winFs: Wr.winFs, w2: W2 && [W2.winFs, W2.fsTarget] });
    if (W2) {
      await W2.shellReady;
      // the owner back in the first window, then the pointer at the second one's bar edge (retried: the new window's own
      // start-up calls may still make it current once; a bar reveal never does, so with that broken this never holds)
      const was = Wr.barRevealed, held = await until(async () => { await S('dot.tabs.all()'); await W2.shellView.webContents.executeJavaScript('dot.ui.revealBar(true)');
        return mainExports.windowOf(P0) === Wr; }, 6000);
      check('FS the second window\'s bar edge reveals its own bar and never makes that window the current one', !!held && W2.barRevealed === true && Wr.barRevealed === was,
        { current: mainExports.windowOf(P0) === W2 ? 'second' : 'first', w2: W2.barRevealed, wr: [was, Wr.barRevealed] });
      const gone = new Promise(r => W2.win.once('closed', r)); W2.win.close(); await gone;
    }
    // vertical tabs in macOS full screen: a group's name field brings the rail out from its edge
    layout({ verticalTabs: true }); await until(() => Wr.tabRail && Wr.tabRail.getVisible() && !Wr.tabRail.webContents.isLoading());
    const Y = open(at('127.0.0.1', '/fs/page?t=Grouped')); await loaded(Y);
    const G2 = tabs.group([Y], { name: 'Rail' }), rj = js => Wr.tabRail.webContents.executeJavaScript(js, true);
    mainExports.toggleFullScreen(P0); await settled();
    await until(() => Wr.tabRail.getBounds().width === 4 && rj(`!!document.querySelector('.glabel[data-group="${G2}"]')`));
    await rj(`dot.groups.menu(${G2})`); (tabActions._lastMenu() || []).find(i => i.label === 'Rename…')?.click();
    check('FS a group\'s name field reveals the rail at its full-screen edge, with the keyboard there', !!await until(() => Wr.tabRail.getBounds().width === 184)
      && !!await until(() => rj(`document.activeElement === document.querySelector('.glabel[data-group="${G2}"] input')`)), box(Wr.tabRail));
    for (const type of ['keyDown', 'keyUp']) Wr.tabRail.webContents.sendInputEvent({ type, keyCode: 'Escape' });
    await until(() => rj(`!document.querySelector('.glabel input')`)); await rj(`dot.ui.revealBar(false, 'rail')`);
    check('FS …and it goes back to its edge after', !!await until(() => Wr.tabRail.getBounds().width === 4) && tabs.groupOf(G2)?.name === 'Rail');
    mainExports.toggleFullScreen(P0); await settled(); layout({});
  } finally {
    try { if (fsId() != null) esc(fsId()); } catch {}
    if (Wr.winFs) { mainExports.toggleFullScreen(P0); await settled(); }
    for (const X of mainExports.windowsOf(P0).slice(1)) { try { const c = new Promise(r => X.win.once('closed', r)); X.win.close(); await c; } catch {} }
    settings.set('fullscreen', savedFs); settings.set('pip', savedPip);
    plugins.of(P0).configure({ layout: savedLayout }); win.emit('resize');
    for (const id of opened) { try { tabs.unsplit(id); } catch {} try { if (tabs.list().tabs.some(t => t.id === id)) tabs.close(id); } catch {} }
    server.close();
  }
};
