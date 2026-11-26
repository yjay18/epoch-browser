// Hidden owner interactions with loopback media and device-free listener streams.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, mainExports, P0, sleep, invoke }) => {
  const W = mainExports.windowOf(P0);
  const viz = require('../visualizer'), state = viz.testFixture(true);
  const media = require('../media-state');
  const { Menu } = require('electron');
  const { createServer } = require('node:http');
  const server = createServer((_req, res) => res.end('<!doctype html><title>Visualizer fixture</title>'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const original = tabs.activeId();
  const ids = [];
  const store = require('../settings-store').of(P0), sidebar = store.get('sidebar');
  const player = require('../media-player');
  let privateWindow, secondWindow;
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

    const split = require('../split');
    const speaker = `document.querySelector('.tab[data-id="${a}"] .aud')`;
    tabs.setMuted(a, true);
    await required('Muted speaker is visible in the tab strip', () => S(`${speaker}?.getAttribute('aria-pressed') === 'true'`));
    const audioMenu = async label => {
      const previous = split._lastMenu();
      await S(`${speaker}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2 }))`);
      await required('Speaker menu offers ' + label + ' and Visualize', () => {
        const items = split._lastMenu();
        return items && items !== previous && items.map(item => item.label).join(',') === label + ',Visualize';
      });
      return split._lastMenu();
    };
    (await audioMenu('Unmute'))[0].click();
    await required('Speaker menu unmutes', () => !first.isAudioMuted());
    (await audioMenu('Mute'))[1].click();
    await required('Speaker menu pins its tab while another tab plays', () =>
      ready() && state(W)?.pin === first && state(W)?.source === first && media.current(second)?.playing);
    viz.close(W);
    await required('Unmuted speaker is updated', () => S(`${speaker}?.getAttribute('aria-pressed') === 'false'`));
    await S(`${speaker}.click()`);
    await required('Left-click still mutes without opening the visualizer', () => first.isAudioMuted() && !state(W));
    tabs.setMuted(a, false);

    store.set('sidebar', { ...sidebar, enabled: true });
    require('../sidebar').sync(W);
    const mini = W.sidebarView.webContents;
    const visualizeButton = "document.querySelector('#mediaSidebar button[aria-label=Visualize]')";
    await required('Background media player offers Visualize', async () => {
      await player.refresh(W);
      return mini.executeJavaScript(`!!${visualizeButton}`);
    });
    await mini.executeJavaScript(`${visualizeButton}.click()`);
    await required('Media player pins its background tab', () =>
      ready() && state(W)?.pin === second && state(W)?.source === second && tabs.activeId() === a);
    viz.close(W);
    const shell = W.shellView.webContents;
    const action = { tabId: b, op: 'visualize' };
    check('Forged requests from a web page are refused',
      (await invoke('tabs:menu', first, { id: a, audio: true })).error === 'forbidden' &&
      (await invoke('media:action', first, action)).error === 'forbidden');
    const subframe = require('electron').ipcMain._invokeHandlers.get('tabs:menu');
    check('Forged requests from a shell subframe are refused',
      (await subframe({ sender: shell, senderFrame: {} }, { id: a, audio: true })).error === 'forbidden');
    check('Non-web and mismatched player targets are refused',
      !(await invoke('tabs:menu', shell, { id: tabs.homeTab(), audio: true })).ok &&
      !(await invoke('media:action', mini, { ...action, tabId: a })).ok && !state(W));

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
    const otherShell = secondWindow.shellView.webContents;
    check('A shell cannot target another window’s tab',
      !(await invoke('tabs:menu', otherShell, { id: b, audio: true })).ok &&
      !(await invoke('media:action', otherShell, { tabId: b, op: 'visualize' })).ok);
    await invoke('media:state', W.shellView.webContents);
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
    secondWindow.win.close();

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
    store.set('sidebar', sidebar);
    viz.testFixture(false);
    tabs.activate(original);
    for (const id of ids) if (tabs.has(id)) tabs.close(id, { quiet: true });
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
};
