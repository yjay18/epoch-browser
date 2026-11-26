// Hidden owner interactions with loopback media and device-free listener streams.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, mainExports, P0, sleep }) => {
  const W = mainExports.windowOf(P0);
  const viz = require('../visualizer'), state = viz.testFixture(true);
  const preferences = require('../settings-store').of(P0);
  const saved = preferences.get('visualizer');
  const placements = value => preferences.set('visualizer', { bar: false, home: false, mini: false, ...value });
  placements();
  const media = require('../media-state');
  const { Menu, powerMonitor, screen: displays } = require('electron');
  const { createServer } = require('node:http');
  const server = createServer((_req, res) => res.end('<!doctype html><title>Visualizer fixture</title>'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const original = tabs.activeId();
  const ids = [];
  let privateWindow, secondWindow, restoreTheme;
  const required = async (label, predicate) => {
    const pass = await until(predicate);
    check(label, !!pass);
    if (!pass) throw Error(label);
  };
  const ready = () => !!state(W)?.lastFrame;
  const stopped = helper => !state(W) && helper.isDestroyed();
  function key(wc, keyCode, modifiers = []) {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  }
  async function command(text) { return S('run(' + JSON.stringify(text) + ')'); }
  async function tab(path) {
    const id = tabs.create({ url: base + path });
    ids.push(id);
    await loaded(id);
    return id;
  }
  async function play(wc) {
    await wc.executeJavaScript(`(async () => {
      const context = new AudioContext({ sinkId: { type: 'none' } });
      const stream = context.createMediaStreamDestination();
      const oscillator = context.createOscillator();
      oscillator.connect(stream); oscillator.start();
      const player = document.createElement('audio');
      player.srcObject = stream.stream; player.muted = true;
      document.body.append(player);
      window.fixture = { context, player };
      await context.resume(); await player.play();
    })()`, true);
    await required('Dot confirms playback', () => media.current(wc)?.playing);
  }
  try {
    const native = await tab('/native');
    tabs.activate(native);
    await require('./visualizer-native-probe')({ W, wc: tabs.wcOf(native), native, check, required });
    viz.testFixture(true);
    const a = await tab('/a'), b = await tab('/b'), first = tabs.wcOf(a), second = tabs.wcOf(b);
    tabs.activate(a);
    await play(first);
    const menu = Menu.getApplicationMenu().items.find(item => item.label === 'View').submenu.items.find(item => item.label === 'Visualizer');
    check('View menu has the shortcut', menu.accelerator === 'CmdOrCtrl+Alt+V');
    menu.click();
    await required('View menu opens and follows a playing fixture', ready);
    await play(second);
    await required('Follow selects the last playback start', () => ready() && state(W)?.source === second);
    const menuCapture = state(W).helper;
    const screen = state(W).screen;
    tabs.setFullscreen(a);
    viz.raise(W);
    check('Overlay is above the HTML full-screen tab view', tabs.fullscreenId() === a &&
      W.win.contentView.children.at(-1).webContents === screen);
    tabs.setFullscreen(null);
    key(screen, 'Right');
    await required('Arrow selects the next design', () => screen.executeJavaScript("document.querySelector('#design').value !== 'orbit'"));
    key(screen, 'Escape');
    await required('Escape disposes the overlay and its capture', () => stopped(menuCapture));
    first.setBackgroundThrottling(false);
    await required('Focus returns to the tab', () => first.executeJavaScript('document.hasFocus()'));
    key(first, 'V', ['alt', 'meta']);
    await required('Shortcut opens the visualizer', ready);
    const shortcutCapture = state(W).helper;
    key(state(W).screen, 'V', ['alt', 'meta']);
    await required('Shortcut stops capture', () => stopped(shortcutCapture));

    check('All visualizer variants are selectable command rows', await S("DotCommands.filter(x=>x.c.startsWith('/visualize')).every(x=>commands().some(row=>row.c===x.c&&typeof row.run==='function')) && DotCommands.filter(x=>x.c.startsWith('/visualize')).length===20"));
    for (const text of ['/visualize', '/visualize tunnel', '/visualize mic', '/visualize mic vinyl']) {
      await command(text);
      await required(text + ' opens with fixture input', ready);
      const s = state(W);
      check(text + ' has the requested mode, pin and design', s.mic === text.includes(' mic') &&
        (s.mic || s.source === first) &&
        await s.screen.executeJavaScript("document.querySelector('#design').value") === (text.endsWith('tunnel') ? 'tunnel' : text.endsWith('vinyl') ? 'vinyl' : 'orbit'));
      if (s.mic) check('Mic indicator is visible', await s.screen.executeJavaScript("!document.querySelector('#mic').hidden"));
      const helper = s.helper;
      await s.screen.executeJavaScript("document.querySelector('#close').click()");
      await required(text + ' closes and stops its fixture', () => stopped(helper));
    }
    await command('/visualize mic');
    await required('Mic runs before navigation', ready);
    const mic = state(W).helper;
    await first.loadURL(base + '/new-document');
    await required('Navigation stops the microphone', () => stopped(mic));
    await play(first);
    await command('/visualize');
    await required('Tab capture runs before tab switch', ready);
    const capture = state(W).helper;
    tabs.activate(b);
    await required('Tab switch stops capture', () => stopped(capture));
    await command('/visualize mic');
    await required('Mic runs before changing source', ready);
    const oldMic = state(W).helper;
    await command('/visualize');
    await required('Switching sources disposes the old microphone', () => ready() && oldMic.isDestroyed() && state(W)?.source === second);
    const pending = viz.open(W, { mic: true });
    viz.close(W);
    await pending;
    check('Closing cancels a pending microphone open', !state(W));
    await command('/visualize');
    await required('Capture is live before unsubscribe', ready);
    const hidden = state(W), suspended = hidden.helper;
    await hidden.screen.executeJavaScript('dotViz.subscribe(0)');
    await required('Unsubscribing disposes an invisible screen’s listener', () => !hidden.helper && suspended.isDestroyed());
    await hidden.screen.executeJavaScript('dotViz.subscribe(30)');
    await required('Subscribing at 30 Hz reacquires a listener', ready);
    viz.close(W);

    await second.executeJavaScript('fixture.player.pause()');
    await required('Dot confirms pause before restart', () => !media.current(second)?.playing);
    await second.executeJavaScript('fixture.player.play()');
    await required('Dot confirms playback restart', () => media.current(second)?.playing);
    await command('/visualize');
    await required('First window has a tab listener before sharing', ready);
    const shared = state(W).helper;
    check('A second same-profile window opens', mainExports.newWindow(P0, () => {}).ok);
    secondWindow = mainExports.windowOf(P0);
    await secondWindow.shellReady;
    await viz.open(secondWindow);
    try {
      await required('Same-profile overlays share a single capture', () => state(secondWindow)?.lastFrame &&
        state(secondWindow).source === second && !state(secondWindow).helper && state(W)?.helper === shared);
    } catch (error) {
      const inspect = w => ({ rate: state(w)?.rate, source: state(w)?.source?.id, active: w.tabs.activeId(),
        helper: state(w)?.helper?.id, frame: !!state(w)?.lastFrame });
      throw Error(JSON.stringify({ first: inspect(W), second: inspect(secondWindow), expected: second.id, sameWindow: W === secondWindow }), { cause: error });
    }
    viz.close(W);
    check('Replacement waits for the outgoing helper to be destroyed', shared.isDestroyed() || !state(secondWindow)?.helper);
    await required('Remaining overlay keeps following after the first closes', () =>
      shared.isDestroyed() && state(secondWindow)?.helper && state(secondWindow).lastFrame);
    placements({ mini: true });
    await viz.open(W, { tabId: b });
    W.win.emit('blur');
    const superseded = state(W);
    secondWindow.win.emit('blur');
    await required('The newest mini replaces the older panel across windows', () =>
      !!state(secondWindow)?.panel && superseded.screen.isDestroyed());
    secondWindow.win.close();

    // The native panel is constructed hidden. Emit the same blur the OS would send.
    await second.executeJavaScript('fixture.player.play()');
    await required('Playback is ready for placement tests', () => media.current(second)?.playing);
    tabs.activate(b);
    viz.testFixture(true, undefined, true);
    placements({ bar: null, home: null, mini: null });
    const glow = id => S(`document.querySelector('.tab[data-id="${id}"]')?.style.getPropertyValue('--viz-glow') || ''`);
    await required('Reduce motion defaults keep the bar off', async () => !await glow(b));
    placements({ bar: true });
    await required('Bar pulses only on the followed playing tab', async () => !!await glow(b) && !await glow(a));
    check('The standalone bar uses level and beat only', Object.keys(state(W, true).testAudio).sort().join(',') === 'beat,level');
    await S("window.vizBarCount = 0; dot.on('viz:bar', value => { if (value.id != null) window.vizBarCount++; }); true");
    await sleep(1000);
    const barCount = await S('window.vizBarCount');
    check('Bar receives about 20 frames per second (' + barCount + ')', barCount >= 16 && barCount <= 23);
    placements({ home: true, mini: true });
    viz.testFixture(true, undefined, false);
    const themes = require('../home-themes');
    const originalTheme = themes.of(P0).state;
    themes.configure(P0, { theme: 'dotted' });
    restoreTheme = () => themes.configure(P0, originalTheme);
    const home = tabs.homeTab({ create: true, startPage: true });
    await loaded(home);
    const homeWC = tabs.wcOf(home);
    const homeChild = () => homeWC.mainFrame.frames.find(frame => frame.url.includes('visualizer.html?mode=home'));
    await required('Home loads the visualizer while playing', () => homeChild());
    await required('Home receives drawable frames', () => homeChild()?.executeJavaScript('view.w > 0 && view.mode === "home" && frame?.waveform.length === 2048'));
    placements({ bar: true, mini: true });
    await required('Home switch removes the placement live', () => !homeChild());
    placements({ bar: true, home: true, mini: true, design: 'tunnel' });
    await required('Home uses the design from settings', () => homeChild()?.executeJavaScript('view.w > 0 && view.design.id === "tunnel"'));

    await homeChild().executeJavaScript('window.frameCount = 0; const receiveHome = window.dotVizHome; window.dotVizHome = value => { if (value.audio) window.frameCount++; return receiveHome(value); }; true');
    await sleep(1000);
    const homeCount = await homeChild().executeJavaScript('window.frameCount');
    check('Home receives about 30 frames per second (' + homeCount + ')', homeCount >= 25 && homeCount <= 34);
    const autoCapture = state(W, true).helper;
    await second.executeJavaScript('fixture.player.pause()');
    await first.executeJavaScript('fixture.player.pause()');
    await required('Home fades on playback stop', () => homeChild()?.executeJavaScript('document.body.classList.contains("fading")'));
    await required('The Home fade disposes its page', () => !homeChild());
    await required('No automatic capture remains after playback stops', () => !state(W, true).helper && autoCapture.isDestroyed());
    await second.executeJavaScript('fixture.player.play()');
    await required('Home restarts after playback resumes', () => homeChild());
    tabs.activate(b);
    await required('Home is disposed when another tab appears', () => !homeChild());
    placements({ mini: true });

    await viz.open(W, { tabId: b });
    await required('Full screen is ready before switching tabs', ready);
    const mini = state(W);
    tabs.activate(a);
    await required('Tab switch creates a hidden non-focusable panel', () => mini.panel && !mini.panel.isVisible() && !mini.panel.isFocusable());
    await required('The panel uses mini mode', () => mini.screen.executeJavaScript('view.mode === "mini"'));
    await mini.screen.executeJavaScript('window.frameCount = 0; dotViz.onFrame(value => { if (value?.audio) window.frameCount++; }); true');
    await sleep(1000);
    const miniCount = await mini.screen.executeJavaScript('window.frameCount');
    check('Mini receives about 60 frames per second (' + miniCount + ')', miniCount >= 50 && miniCount <= 66);
    const area = displays.getDisplayMatching(W.win.getBounds()).workArea;
    const bounds = mini.panel.getBounds();
    check('Mini is anchored to the owner work area', bounds.x === area.x + area.width - 336 &&
      bounds.y === area.y + area.height - 196);
    displays.emit('display-metrics-changed');
    check('Display changes preserve the corner', mini.panel.getBounds().x === bounds.x);
    await first.executeJavaScript("window.sawEscape = false; addEventListener('keydown', e => { if (e.key === 'Escape') window.sawEscape = true; })");
    key(first, 'Escape');
    await required('Escape reaches the tab and leaves the mini open', async () =>
      state(W) === mini && await first.executeJavaScript('window.sawEscape'));
    for (const [stop, resume] of [['suspend', 'resume'], ['lock-screen', 'unlock-screen']]) {
      const helper = mini.helper;
      powerMonitor.emit(stop);
      await required(stop + ' releases capture', () => mini.rate === 0 && !mini.helper && helper.isDestroyed());
      powerMonitor.emit(resume);
      await required(resume + ' reevaluates capture', ready);
    }
    await second.executeJavaScript('fixture.player.pause()');
    await required('Mini retains its last frame during the fade', () =>
      mini.fading && !mini.helper && mini.screen.executeJavaScript('frame !== null'));
    await mini.screen.executeJavaScript('dotViz.subscribe(0)');
    await required('Renderer withdrew demand during fade', () => mini.requestedRate === 0);
    await second.executeJavaScript('fixture.player.play()');
    await required('Playback resumes without restoring withdrawn demand', () => !mini.fading && mini.rate === 0 && !mini.helper);
    await required('Resuming playback clears the retained frame', () => mini.screen.executeJavaScript('frame === null'));
    await mini.screen.executeJavaScript('dotViz.subscribe(60)');
    await required('New demand resumes frames', ready);
    if (process.env.DOT_VIZ_PANEL_NATIVE === '1') {
      await require('./visualizer-native-probe').panel({ mini, viz, W, check, required });
    }
    await mini.screen.executeJavaScript('document.querySelector("canvas").click()');
    check('Programmatic clicks leave the mini open', state(W) === mini && !!mini.panel);
    for (const type of ['mouseDown', 'mouseUp']) {
      mini.screen.sendInputEvent({ type, x: 140, y: 90, button: 'left', clickCount: 1 });
    }
    await required('Mini click restores the same window and tab', () => !mini.panel && tabs.activeId() === b && ready());
    viz.testFixture(true, undefined, true);
    await required('Reduce motion refreshes the open full overlay', () => mini.screen.executeJavaScript('calm'));
    viz.testFixture(true, undefined, false);
    await required('Turning off Reduce motion refreshes the open full overlay', () => mini.screen.executeJavaScript('!calm'));
    W.win.emit('blur');
    await required('Blur creates a non-focusable mini panel', () => mini.panel && !mini.panel.isFocusable());
    await mini.screen.executeJavaScript('document.querySelector("#close").click()');
    await required('Mini close disposes the visualizer page and capture', () => mini.screen.isDestroyed() && !state(W));
    placements({ mini: true });
    await viz.open(W, { tabId: b });
    await required('Full screen can reopen explicitly', ready);
    W.win.emit('blur');
    await required('Mini appears before the switch is turned off', () => state(W)?.panel);
    const switched = state(W);
    placements();
    await required('Mini switch closes its page live', () => !state(W) && switched.screen.isDestroyed());

    placements({ mini: true });
    await viz.open(W, { tabId: b });
    await required('Return tab visualizer starts with capture', ready);
    const full = state(W), fullHelper = full.helper;
    full.view.setVisible(false);
    viz.sync(W);
    await required('Native overlay visibility gates a positive renderer request', () =>
      full.requestedRate === 60 && full.rate === 0 && fullHelper.isDestroyed());
    full.view.setVisible(true);
    viz.sync(W);
    await required('Showing the overlay restores capture demand', ready);
    tabs.activate(a);
    const orphan = state(W);
    check('Return tab close setup has a mini', !!orphan?.panel);
    tabs.close(b, { quiet: true });
    await required('Removing the return tab closes its mini', () => !state(W) && orphan.screen.isDestroyed());

    const incognito = require('../incognito');
    await incognito.open(P0);
    privateWindow = mainExports.windowOf(incognito.childOf(P0));
    await privateWindow.shellReady;
    const I = js => privateWindow.shellView.webContents.executeJavaScript(js);
    const privatePrompt = () => I("document.querySelector('#promptText').textContent.includes('Use the microphone') && !document.querySelector('#prompt').hidden");
    await viz.open(privateWindow);
    await required('Unpinned private overlay cannot follow a normal window', () => state(privateWindow)?.rate === 60 && !state(privateWindow)?.source);
    viz.close(privateWindow);
    const denied = viz.open(privateWindow, { mic: true });
    await required('Private microphone asks for consent', privatePrompt);
    key(privateWindow.shellView.webContents, 'Escape');
    await denied;
    await required('Escape cancels pending private mic consent', async () => !state(privateWindow) && !await privatePrompt());
    const accepted = viz.open(privateWindow, { mic: true });
    await required('Cancelled private consent is requested again', privatePrompt);
    await sleep(550);
    await I("document.querySelector('#prompt button[data-choice=yes]').click()");
    await accepted;
    await required('Private microphone starts after consent', () => state(privateWindow)?.lastFrame);
    const privateMic = state(privateWindow).helper;
    key(state(privateWindow).screen, 'Escape');
    await required('Escape stops private mic', () => !state(privateWindow) && privateMic.isDestroyed());
    await viz.open(privateWindow, { mic: true });
    await required('Private microphone remembers consent in this window', () => state(privateWindow)?.lastFrame);
    const closing = state(privateWindow).helper;
    privateWindow.win.close();
    await required('Window close stops mic capture', () => privateWindow.win.isDestroyed() && closing.isDestroyed());
    check('visualizer checks ran to the end', true);
  } finally {
    viz.close(W);
    if (secondWindow && !secondWindow.win.isDestroyed()) secondWindow.win.close();
    if (privateWindow && !privateWindow.win.isDestroyed()) privateWindow.win.close();
    viz.testFixture(false);
    restoreTheme?.();
    if (saved) preferences.set('visualizer', saved);
    tabs.activate(original);
    for (const id of ids) if (tabs.has(id)) tabs.close(id, { quiet: true });
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
};
