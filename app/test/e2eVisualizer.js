// Hidden owner interactions with loopback media and device-free listener streams.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, mainExports, P0, sleep, invoke }) => {
  const W = mainExports.windowOf(P0);
  const viz = require('../visualizer'), state = viz.testFixture(true);
  const media = require('../media-state');
  const { Menu, app, webContents } = require('electron');
  const { createServer } = require('node:http');
  const requests = [];
  let response = 'words';
  const fixtureKey = 'synthetic-visualizer-fixture-value';
  const server = createServer((req, res) => {
    if (req.url !== '/v1/speech-to-text') return res.end('<!doctype html><title>Visualizer fixture</title>');
    let multipart = '';
    req.on('data', bytes => { multipart += bytes.toString(); });
    req.on('end', () => {
      const call = { multipart, authenticated: req.headers['xi-api-key'] === fixtureKey, cancelled: false };
      requests.push(call);
      res.once('close', () => { call.cancelled = !res.writableEnded; });
      if (response === 'hold') return;
      if (response === 'reject') { res.writeHead(401); res.end(); return; }
      res.end(JSON.stringify({ words: ['night', 'sky', 'night', fixtureKey].map(text => ({ type: 'word', text })) }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const original = tabs.activeId();
  const prefs = require('../settings-store').of(P0);
  const originalViz = prefs.get('visualizer');
  prefs.set('visualizer', {});
  const ids = [];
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
    await required('Arrow selection persists to Settings', () => prefs.get('visualizer').design !== 'orbit');
    prefs.set('visualizer', {});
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
    require('../settings-store').of(privateWindow.profile).set('visualizer', { design: 'glyph-rain', lyrics: true });
    viz.testFixture(true, null, base);
    await viz.open(privateWindow, { mic: true });
    await required('Private microphone remembers consent in this window', () => state(privateWindow)?.lastFrame);
    const privateState = state(privateWindow);
    const closing = privateState.helper;
    await closing.executeJavaScript(`dotViz.clip({ bytes: new Uint8Array(16), mime: 'audio/webm', seconds: 10, generation: ${privateState.lyricGeneration} }); true`);
    check('Private microphone cannot enable lyrics', !privateState.lyricEnabled && requests.length === 0);
    privateWindow.win.close();
    await required('Window close stops mic capture', () => privateWindow.win.isDestroyed() && closing.isDestroyed());
    const settings = require('../settings-store').of(P0);
    const previous = settings.get('visualizer'), ai = settings.get('aiFeatures');
    const sid = tabs.openSettings();
    ids.push(sid);
    await loaded(sid);
    const settingsWC = tabs.wcOf(sid);
    const ISettings = code => settingsWC.executeJavaScript(code);
    const set = value => invoke('settings:set', settingsWC, { key: 'visualizer', value });
    const submitClip = (s, size = 16, generation = s.lyricGeneration) => s.helper.executeJavaScript(
      `dotViz.clip({ bytes: new Uint8Array(${size}), mime: 'audio/webm', seconds: 10, generation: ${generation} }); true`
    );
    const permissions = require('../permissions'), usedFor = permissions.usedFor;
    const watched = new Map(), delivered = [];
    let leaked = false;
    function watchIPC(_event, wc) {
      const originalSend = wc.send;
      watched.set(wc, originalSend);
      wc.send = function (name, ...payload) {
        const seen = new WeakSet();
        const serialized = JSON.stringify(payload, (_key, value) => {
          if (typeof value === 'bigint') return String(value);
          if (value && typeof value === 'object') {
            if (ArrayBuffer.isView(value) || seen.has(value)) return null;
            seen.add(value);
          }
          return value;
        });
        if (serialized.includes(fixtureKey)) leaked = true;
        if (name === 'viz:screen-frame' && payload[0]?.lyrics?.words.length) delivered.push(payload[0].lyrics);
        return originalSend.call(this, name, ...payload);
      };
    }
    for (const wc of webContents.getAllWebContents()) watchIPC(null, wc);
    app.on('web-contents-created', watchIPC);
    try {
      settings.set('aiFeatures', { enabled: true });
      check('Visualizer settings reject an invalid palette', !(await set({ palette: 'invalid' })).ok);
      check('Visualizer preferences save through Settings IPC', (await set({
        design: 'glyph-rain', palette: 'ice', intensity: 1.4, home: false,
        options: { 'glyph-rain': { word: 'night' } }, lyrics: true
      })).ok);
      await required('Settings renders the saved design and text option', () => ISettings(
        "document.querySelector('#visualizer-design')?.value === 'glyph-rain' && document.querySelector('#visualizer-word')?.value === 'night'"
      ));
      const saveKey = await invoke('visualizer:lyrics-key', settingsWC, { key: fixtureKey });
      check('Key save reply contains only status', saveKey.ok && saveKey.saved && !JSON.stringify(saveKey).includes(fixtureKey));
      tabs.activate(a);
      viz.testFixture(true, null, base);
      await viz.open(W);
      await required('Follow never enables lyrics', () => ready() && !state(W)?.lyricEnabled);
      await submitClip(state(W));
      check('Follow made no request', requests.length === 0);
      permissions.usedFor = (wc, origin) => wc === second ? ['microphone'] : usedFor(wc, origin);
      await viz.open(W, { mic: true });
      await required('Mic visualizer renders while a tab is in a call', ready);
      await submitClip(state(W));
      check('Mic lyrics stay paused during another tab call', !state(W).lyricEnabled && requests.length === 0);
      viz.close(W);
      settings.set('visualizer.lyrics', false);
      settings.set('visualizer.lyrics', true);
      permissions.usedFor = (wc, origin) => wc === first ? ['camera'] : usedFor(wc, origin);
      await viz.open(W, { tabId: a });
      await required('Pinned tab visualizer renders during a call', ready);
      await submitClip(state(W));
      check('Pinned tab in a call cannot submit lyrics', !state(W).lyricEnabled && requests.length === 0);
      permissions.usedFor = usedFor;
      viz.mediaGranted();
      await required('Pinned Glyph rain enables lyrics', () => ready() && state(W)?.lyricEnabled);
      let lane = state(W);
      check('Overlay reads the saved palette', await lane.screen.executeJavaScript("document.querySelector('#palette').value === 'ice'"));
      await submitClip(lane, 1024 * 1024 + 1);
      await submitClip(lane, 16, lane.lyricGeneration - 1);
      await submitClip(lane);
      await required('Repeated words rank first', () => delivered.some(value => value.words[0] === 'night'));
      check('Only one well-formed request reached the fake service', requests.length === 1 &&
        requests[0].authenticated && ['scribe_v3', 'tag_audio_events', 'timestamps_granularity'].every(field => requests[0].multipart.includes(field)));
      check('No outgoing page IPC payload contains the key', !leaked);
      check('Transcribed seconds reach the ledger', require('../usage').report(P0).byFeature.lyrics?.audioSeconds >= 10);
      await required('Spending shows the transcribed minutes', () => ISettings("document.querySelector('#visualizerMinutes')?.textContent === '0.17 min transcribed'"));
      response = 'hold';
      await submitClip(lane);
      await required('Second request is in flight', () => requests.length === 2);
      settings.set('aiFeatures', { enabled: false });
      await required('Turning AI off aborts the active upload', () => requests[1].cancelled);
      await submitClip(lane);
      settings.set('aiFeatures', { enabled: true });
      await required('Lyrics can resume after AI is re-enabled', () => lane.lyricEnabled);
      await submitClip(lane);
      await sleep(100);
      check('Rolling rate limit holds across AI off and on', requests.length === 2);
      await viz.open(W, { tabId: b });
      await required('Lyrics stay paused on the new pin', () => ready() && !state(W)?.lyricEnabled);
      await submitClip(state(W));
      viz.testFixture(true, null, base);
      response = 'reject';
      await viz.open(W, { tabId: a });
      await required('Original source remains authorized', () => ready() && state(W)?.lyricEnabled);
      lane = state(W);
      await submitClip(lane);
      await required('Rejected key stops lyrics', () => lane.lyricStatus === 'Key not accepted');
      const keyState = await invoke('visualizer:lyrics-status', settingsWC, {});
      check('Settings sees rejection and only saved status', keyState.rejected && keyState.saved && !JSON.stringify(keyState).includes(fixtureKey));
      await submitClip(lane);
      await sleep(100);
      check('A rejected key makes no repeat request', requests.length === 3);
      check('Rejection sends no key to any page', !leaked);
    } finally {
      app.removeListener('web-contents-created', watchIPC);
      for (const [wc, send] of watched) if (!wc.isDestroyed()) wc.send = send;
      permissions.usedFor = usedFor;
      viz.close(W);
      await require('../keys').clear('elevenlabs');
      settings.set('visualizer', previous);
      settings.set('aiFeatures', ai);
    }
    check('visualizer checks ran to the end', true);
  } finally {
    viz.close(W);
    if (secondWindow && !secondWindow.win.isDestroyed()) secondWindow.win.close();
    if (privateWindow && !privateWindow.win.isDestroyed()) privateWindow.win.close();
    viz.testFixture(false);
    prefs.set('visualizer', originalViz);
    tabs.activate(original);
    for (const id of ids) if (tabs.has(id)) tabs.close(id, { quiet: true });
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
};
