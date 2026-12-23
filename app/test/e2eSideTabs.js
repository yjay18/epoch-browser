// Hidden side tabs (§451): nothing stays on top of the page, and the bar takes a row only while something in it needs the owner.
// One loopback page and a fake model; the layout, the bookmarks bar and the rail's size are put back.
'use strict';
const fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path');

module.exports = async ({ check, until, sleep, tabs, agent, loaded, P0, mainExports }) => {
  const W = mainExports.windowOf(P0), win = W.win, S = js => W.shellView.webContents.executeJavaScript(js, true), R = js => W.tabRail.webContents.executeJavaScript(js, true);
  const plugins = require('../plugins').of(P0), store = require('../settings-store').of(P0), previous = tabs.activeId();
  const saved = { layout: structuredClone(plugins.data.layout), sidebar: store.get('sidebar'), bookmarks: store.get('bookmarks'), rail: store.get('tabRail') };
  const look = l => { plugins.configure({ layout: { ...saved.layout, position: 'top', verticalTabs: true, autoHide: false, compact: false, ...l } }); win.emit('resize'); };
  const [w, h] = win.getContentSize(), box = v => v ? Object.values(v.getBounds()).join() : '';
  const sidebar = require('../sidebar'), present = require('../presentation'), downloads = require('../downloads').of(P0), had = new Set(downloads.list().map(d => d.id)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-side-tabs-')), opened = [];
  const server = http.createServer((req, res) => { if (req.url === '/table') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="tide-table.txt"' }); return res.end('12:00 high'); } res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Tides</title><p>High water at noon, low water at six.'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const id = tabs.create({ url: `http://127.0.0.1:${server.address().port}/tides` }), page = tabs.viewOf(id), wc = tabs.wcOf(id), shell = W.shellView.webContents, focus = wc.focus, isFocused = shell.isFocused;
  const now = () => ({ bar: box(W.shellView), rail: box(W.tabRail), page: box(page), overlay: W.overlayOpen });
  let left = 232, focused = 0, second;
  /** the page below `top` px of bar, beside a rail with the window's whole height */
  const under = (top, rail = left) => box(page) === [left, top, w - left, h - top].join() && box(W.tabRail) === [0, 0, rail, h].join();
  const noBar = () => { const b = W.shellView.getBounds(); return !W.overlayOpen && b.y + b.height <= 0; }, rest = () => under(0) && noBar();
  const row = () => under(45) && box(W.shellView) === [0, 0, w, 45].join();
  const ask = text => mainExports.promptIn(P0, { kind: 'data', origin: 'Epoch', text, choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], safe: 'no' });
  const answer = async asked => { await sleep(600); await S(`document.querySelector('#prompt button[data-choice=no]').click(); true`); return asked; };
  try {
    await loaded(id);
    store.set('sidebar', { ...saved.sidebar, enabled: false });
    shell.isFocused = () => true; // a hidden window has no focus to give back
    wc.focus = function () { focused++; return focus.call(this); };
    present.set(W, true);
    look({});
    await until(() => W.tabRail && !W.tabRail.webContents.isLoading() && R(`document.querySelectorAll('.tab').length > 0`), 8000);
    check('451 the side bar and the page have the whole height, with nothing on top', !!await until(rest), now());
    const visible = id => R(`!!document.getElementById('${id}').offsetWidth`);
    check('451 a side bar made while presenting hides the other tabs and has End', !!await until(() => visible('presentEnd')) && await R(`document.documentElement.classList.contains('presenting')`));
    present.set(W, false); await until(async () => !(await visible('presentEnd')));
    if (process.platform === 'darwin') check('451 the window buttons sit in the side bar', JSON.stringify(win.getWindowButtonPosition()) === '{"x":14,"y":15}', win.getWindowButtonPosition());
    const buttons = ['railToggle', 'back', 'forward', 'reload', 'railAddress', 'blocked', 'space', 'spaceHome', 'ghosts', 'newtab', 'tabSearchBtn', 'sidebarToggle', 'commandButton', 'chat', 'profile'];
    const missing = () => R(`${JSON.stringify(buttons)}.filter(id => !document.getElementById(id)?.offsetWidth)`);
    check('451 every button of the top row is in the side bar', !!await until(async () => !(await missing()).length), await missing());
    const painted = () => S(`${JSON.stringify(buttons)}.filter(id => document.getElementById(id)?.offsetWidth)`);
    check('451 …and none of them is left in the bar', !(await painted()).length, await painted());
    // Electron takes a drag area's clicks whatever lies over it, so only the side bar's empty header may be one
    const drags = `[...document.querySelectorAll('*')].filter(n => getComputedStyle(n).getPropertyValue('-webkit-app-region') === 'drag').map(n => n.className || n.id)`;
    check('451 only the side bar\'s header moves the window', !(await S(drags)).length && (await R(drags)).join() === 'nav rail-head', [await S(drags), await R(drags)]);

    // ---- what needs the owner takes a row, and gives it back ----
    let asked = ask('Save this page?');
    check('451 a short question takes a row and the page moves under it', !!await until(row), now());
    focused = 0; await answer(asked);
    check('451 …answered, the row goes and the page has the keys again', !!await until(rest) && !!await until(() => focused > 0), { ...now(), focused });
    await S('enterFind(); true');
    check('451 find in page takes a row', !!await until(row) && await S(`document.activeElement === findEl`), now());
    focused = 0; await S('leaveFind(); true');
    check('451 …and gives it back', !!await until(rest) && !!await until(() => focused > 0), { ...now(), focused });

    // ---- lists, the address and short messages float over the page ----
    for (const [button, list] of [['space', '#list'], ['blocked', '#shieldMenu'], ['tabSearchBtn', '#tabSearch'], ['commandButton', '#commandPopover'], ['profile', '#profileMenu']]) {
      await R(`document.getElementById('${button}').click(); true`);
      const at = await until(async () => W.overlayOpen && S(`(n => !n.hidden && n.offsetWidth && Math.round(n.getBoundingClientRect().left))(document.querySelector('${list}'))`));
      check(`451 the side bar's ${button} button opens its list beside it, over the page`, at === 240 && under(0), { at, ...now() });
      for (const type of ['keyDown', 'keyUp']) shell.sendInputEvent({ type, keyCode: 'Escape' });
      check(`451 …and Escape leaves nothing (${button})`, !!await until(rest), now());
    }
    await S(`epoch.shortcuts.run('/new')`);
    check('451 ⌘T floats over the page without moving it', !!await until(() => S(`floating() && document.activeElement === cmd`)) && under(0), now());
    await S('dismissAddress(); true');
    check('451 …and leaves nothing', !!await until(rest), now());
    await R(`echo('copied the page address'); true`);
    check('451 a message from the side bar floats over the page', !!await until(() => under(0) && W.shellView.getBounds().width === Math.min(420, w - left) && W.shellView.getBounds().height === 64)
      && await S(`echoEl.textContent === 'Copied the page address'`), now());
    check('451 …and goes by itself', !!await until(rest, 5000), now());

    // ---- a run started from the bar: its answer never moves the page, and once that is closed its row has Stop ----
    let finish; const frames = new Set(), setFrame = tabs.setFrame;
    agent.setProvider({ name: 'fake', available: () => true, complete: () => new Promise(r => { finish = () => r({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'At noon.' }] }); }) });
    try {
      tabs.setFrame = function (f) { frames.add(f.barHeight); return setFrame.call(this, f); };
      await S(`run('/ask when is high water?'); true`);
      check('451 a question to the model opens its answer over the page', !!await until(() => finish && S(`!document.getElementById('agent').hidden && !document.getElementById('stop').hidden`), 8000) && !!await until(() => W.overlayOpen), now());
      await sleep(300);
      check('451 …without moving the page', [...frames].every(b => b === 0) && under(0), [...frames]);
      await S(`document.getElementById('agentClose').click(); true`);
      check('451 with the answer closed, the run takes the row with Stop in it', !!await until(row) && await S(`document.getElementById('stop').offsetWidth > 0`), now());
      finish();
      check('451 …until it is done', !!await until(async () => { if (W.overlayOpen) await S('closePanel(); true'); return rest(); }, 8000), now());
    } finally { finish?.(); tabs.setFrame = setFrame; agent.setProvider(agent.providers.anthropic); }

    // ---- a chat task: working in the background it leaves the page alone, in a tab of this window its row has Take over ----
    let pages = [];
    const task = require('../takeover').task({ profile: P0, owner: 'Epoch chat', label: 'Find the tide table', tabs: () => pages });
    task.step('Reading the tide table');
    check('451 a chat task in the background takes no row', !!await until(() => S(`!document.getElementById('working').hidden`)) && !!await until(rest), now());
    pages = [tabs.pageFor(id)]; task.step('Reading 127.0.0.1');
    check('451 …and in a tab of this window its row has Take over', !!await until(row) && await S(`document.getElementById('takeOver').offsetWidth > 0`), now());
    task.end();
    check('451 …until it ends', !!await until(rest), now());

    // ---- an unfinished AI setup, a local file, a download ----
    await S(`document.getElementById('resumeAI').hidden = false; true`);
    check('451 the way back to an unfinished AI setup takes the row', !!await until(row) && await S(`document.getElementById('resumeAI').offsetWidth > 0`), now());
    await S(`document.getElementById('resumeAI').hidden = true; true`); await until(rest);
    const file = path.join(dir, 'tides.html'); fs.writeFileSync(file, '<!doctype html><title>Tides</title><p>High water at noon.');
    opened.push(tabs.create({ url: require('node:url').pathToFileURL(file).href, owner: true, fileRoots: new Set([dir]) })); tabs.activate(opened[0]);
    check('451 a local file says so in the side bar', !!await until(() => visible('localFile')));
    tabs.activate(id); check('451 …and a web page does not', !!await until(async () => !(await visible('localFile'))));
    wc.downloadURL(`http://127.0.0.1:${server.address().port}/table`);
    check('451 a download asks in its row', !!await until(row) && await S(`document.getElementById('promptText').textContent.includes('tide-table.txt')`), now());
    await sleep(600); await S(`document.querySelector('#prompt [data-choice=save]').click(); true`);
    const saved1 = await until(() => downloads.list().find(d => !had.has(d.id) && d.state === 'completed'));
    check('451 …and shows on the side bar\'s button', !!saved1 && !!await until(() => R(`!!document.getElementById('dl').offsetWidth && document.getElementById('dl').title.includes('${downloads.list().length} recent')`)), await R(`document.getElementById('dl').title`));
    await until(rest, 8000);

    // ---- a web panel: beside the page with its whole height, clear of the row, and under a short message ----
    store.set('sidebar', { ...saved.sidebar, enabled: true }); sidebar.open(W, sidebar.PERFORMANCE); win.emit('resize'); left = 232 + sidebar.STRIP;
    const top = () => (W.panelBar?.getVisible() ? W.panelBar.getBounds().y : -1), over = (a, b) => win.contentView.children.indexOf(a) > win.contentView.children.indexOf(b);
    check('451 an open panel has the whole height too', !!await until(() => under(0, 232) && noBar() && top() === 0), { ...now(), top: top() });
    asked = ask('Save this page?');
    check('451 …starts below a question', !!await until(() => under(45, 232) && top() === 45 && W.sidebarView.getBounds().y === 0), { ...now(), top: top() });
    await answer(asked);
    check('451 …and goes back up', !!await until(() => under(0, 232) && noBar() && top() === 0), { ...now(), top: top() });
    await R(`echo('copied the page address'); true`);
    check('451 …and a short message lies over it', !!await until(() => W.shellView.getBounds().height === 64) && over(W.shellView, W.panelBar) && over(W.tabRail, W.shellView), now());
    sidebar.close(W); store.set('sidebar', { ...saved.sidebar, enabled: false }); win.emit('resize'); left = 232; await until(rest, 5000);

    // ---- another window of the profile: a bar that is done there does not take the owner's place back ----
    const before = new Set(mainExports.windowsOf(P0)); mainExports.newWindow(P0, m => m.create({ url: 'about:blank' }));
    second = mainExports.windowsOf(P0).find(x => !before.has(x)); await second.shellReady;
    await second.shellView.webContents.executeJavaScript(`epoch.presentation.set(false)`); // any request of the owner's there
    await S(`epoch.ui.focus('page')`);
    check('451 a bar giving the keys back leaves the current window alone', mainExports.windowOf(P0) === second);
    await S(`epoch.presentation.set(false)`);
    const closed = new Promise(r => second.win.once('closed', r)); second.win.close(); await closed; second = null;

    // ---- the bookmarks bar, auto-hide and the collapsed side bar ----
    store.set('bookmarks', { ...saved.bookmarks, bar: true }); win.emit('resize');
    check('451 the bookmarks bar keeps a thin row of its own', !!await until(() => under(28) && box(W.shellView) === [0, 0, w, 28].join()), now());
    store.set('bookmarks', saved.bookmarks || {});
    left = 4; look({ autoHide: true });
    check('451 auto-hide leaves the page a 4 px edge', !!await until(rest), now());
    if (process.platform === 'darwin') check('451 …where nothing moves the window', !(await R(drags)).length, await R(drags));
    await R('epoch.ui.revealRail(true)');
    check('451 the side bar comes out over the page', !!await until(() => under(0, 232)), now());
    await R('epoch.ui.revealRail(false)'); await until(rest);
    asked = ask('Save this page?');
    check('451 a question brings out its row and not the side bar', !!await until(row), now());
    await answer(asked); await until(rest);
    left = 72; store.set('tabRail', { collapsed: true }); look({});
    check('451 the collapsed side bar keeps its buttons', !!await until(rest) && !!await until(async () => !(await missing()).length), [now(), await missing()]);
    // a hidden window draws no frames, so its page is given its size: the lowest a window can be
    const small = W.tabRail.webContents; small.debugger.attach('1.3');
    try {
      await small.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 72, height: 480, deviceScaleFactor: 0, mobile: false });
      await R(`extsEl.hidden = false; extsEl.replaceChildren(...Array.from({ length: 14 }, () => el('button', 'icon ext'))); true`);
      const low = await R(`(() => ({ foot: Math.round(document.querySelector('.rail-foot').getBoundingClientRect().bottom), tabs: document.getElementById('tabs').clientHeight, height: innerHeight }))()`);
      check('451 many extensions leave the tabs and the buttons below them their place', low.height === 480 && low.foot <= 480 && low.tabs >= 34, low);
    } finally { small.debugger.detach(); await R('refreshExts()'); }
    if (process.platform === 'darwin') check('451 …and the window buttons line up with it', JSON.stringify(win.getWindowButtonPosition()) === '{"x":6,"y":15}', win.getWindowButtonPosition());
    left = 232; store.set('tabRail', saved.rail || { collapsed: false });
    look({ verticalTabs: false });
    check('451 tabs on top bring the whole bar back', !!await until(() => box(W.shellView) === [0, 0, w, W.barH].join() && W.barH === 81 && page.getBounds().y === 81 && !W.tabRail?.getVisible()) && await S(`['back', 'reload', 'cmd'].every(id => document.getElementById(id).offsetWidth > 0)`), now());
  } finally {
    wc.focus = focus; shell.isFocused = isFocused; present.set(W, false); if (W.panelId) sidebar.close(W);
    if (second && !second.win.isDestroyed()) second.win.close();
    for (const d of downloads.list()) if (!had.has(d.id)) { const kept = downloads.file(d.id); downloads.remove(d.id); if (kept) fs.rmSync(kept, { force: true }); }
    for (const x of opened) if (tabs.has(x)) tabs.close(x); fs.rmSync(dir, { recursive: true, force: true });
    store.set('tabRail', saved.rail || { collapsed: false }); store.set('bookmarks', saved.bookmarks || {}); store.set('sidebar', saved.sidebar);
    plugins.configure({ layout: saved.layout }); win.emit('resize');
    tabs.close(id); if (tabs.has(previous)) tabs.activate(previous);
    await new Promise(r => { server.close(r); server.closeAllConnections(); });
  }
};
