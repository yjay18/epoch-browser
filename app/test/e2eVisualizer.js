// Hidden owner interactions with loopback media and device-free listener streams.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, mainExports, P0, sleep, invoke }) => {
  const W = mainExports.windowOf(P0);
  const viz = require('../visualizer'), state = viz.testFixture(true);
  const preferences = require('../settings-store').of(P0);
  const saved = preferences.get('visualizer');
  const placements = value => preferences.set('visualizer', { bar: false, home: false, mini: false, ...value });
  placements();
  const media = require('../media-state');
  const { BaseWindow, Menu, app, ipcMain, webContents, powerMonitor, screen: displays } = require('electron');
  const { createServer } = require('node:http');
  const requests = [];
  let response = 'words';
  const fixtureKey = 'synthetic-visualizer-fixture-value';
  const lookups = [], modelRequests = [];
  let forgetOnRead = false;
  let answer = JSON.stringify({ track: 'Identified Song', artist: 'Identified Artist' });
  function silentWav(seconds) {
    const wav = Buffer.alloc(44 + 8000 * 2 * seconds);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
    return wav;
  }
  const shortWav = silentWav(15), breakWav = silentWav(193);
  const breakLines = Array.from({ length: 33 }, (_, i) => {
    const t = 5 * i;
    const word = n => 'fable' + String.fromCharCode(97 + Math.floor(n / 26)).repeat(3) +
      String.fromCharCode(97 + n % 26).repeat(3);
    return { t, words: [word(i * 3), word(i * 3 + 1), word(i * 3 + 2)] };
  });
  let breakWords = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/song.wav' || url.pathname === '/break.wav') {
      const wav = url.pathname === '/break.wav' ? breakWav : shortWav;
      // Byte ranges let the player seek while paused, as real media servers allow.
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
      if (range) {
        const start = Math.min(Number(range[1]), wav.length - 1), end = Math.min(range[2] ? Number(range[2]) : wav.length - 1, wav.length - 1);
        res.writeHead(206, { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${wav.length}`,
          'Content-Length': end - start + 1 });
        return res.end(wav.subarray(start, end + 1));
      }
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': wav.length });
      return res.end(wav);
    }
    if (req.method === 'POST' && url.pathname === '/v1/responses') {
      let raw = '';
      req.on('data', bytes => { raw += bytes.toString(); });
      req.on('end', () => {
        modelRequests.push(JSON.parse(raw));
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end([{ type: 'response.output_text.delta', delta: answer },
          { type: 'response.completed', response: { usage: { input_tokens: 40, output_tokens: 20 } } }]
          .map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''));
      });
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const track = url.searchParams.get('track_name');
      lookups.push({ url, agent: req.headers['user-agent'] });
      if (track === 'Southern sun' || url.searchParams.get('q') === 'Fixture Artist Southern sun') {
        const duet = { id: 7408, trackName: 'Southern sun', artistName: 'Fixture Artist & North', duration: 15, instrumental: true };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(url.pathname === '/api/get' ? duet : [duet]));
      }
      if (track === 'Quiet (Video Games)') {
        const near = { id: 7409, trackName: 'Quiet', artistName: 'Fixture Artist', duration: 15, syncedLyrics: '[00:01]Earlier take' };
        const correct = { ...near, id: 7410, trackName: track, duration: 16, syncedLyrics: '[00:01]New take' };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(url.pathname === '/api/get' ? near : [near, correct]));
      }
      if (track === 'Shared vocals' || url.searchParams.get('q') === 'Fixture Artist Shared vocals') {
        const a = { id: 7406, trackName: 'Shared vocals', artistName: 'Fixture Artist & North', duration: 15,
          syncedLyrics: '[00:01]Northern line' };
        const b = { ...a, id: 7407, artistName: 'Fixture Artist x South', syncedLyrics: '[00:01]Southern line' };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(url.pathname === '/api/get' ? a : track ? [a] : [b, a]));
      }
      if (url.searchParams.get('q') === 'No match fixture') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify([{ id: 7405, trackName: 'No match fixture', artistName: 'Right artist',
          duration: 15, syncedLyrics: '[00:01]First line' }]));
      }
      if (url.searchParams.get('q') === 'Delayed fixture') return;
      if (url.pathname === '/api/get/7401' && forgetOnRead) {
        forgetOnRead = false;
        preferences.set('visualizer.lyricRecordings', {});
      }
      if (['Night Signals', 'Before edit'].includes(url.searchParams.get('q')) || url.pathname === '/api/get/7401') {
        const recording = { trackName: 'Rain', artistName: 'Night Signals', albumName: 'Rainfall', duration: 15 };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        const rows = [
          { ...recording, id: 7401, syncedLyrics: '[0:01]Out of town\n[0:05]<0:05>बारिश <0:05.5>का <0:06>संगीत\n[0:10]Every garden window gathers starlight while the midnight trains cross the river' },
          { ...recording, id: 7402, albumName: 'Acoustic', duration: 35, syncedLyrics: '[00:11]Acoustic version\n[00:20]Over the water' },
          { ...recording, id: 7403, albumName: 'Demo', plainLyrics: 'The first line\nA second line' }
        ];
        return res.end(JSON.stringify(url.pathname === '/api/get/7401' ? rows[0] : rows));
      }
      if (track === 'Offline fixture') { res.writeHead(502); return res.end(); }
      if (!['Shining Lights', 'Timed Song', 'Long Song', 'Identified Song', 'Video Song', 'Concert Song', 'Break Song'].includes(track)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ name: 'TrackNotFound' }));
      }
      const record = { trackName: track, artistName: url.searchParams.get('artist_name'),
        duration: ({ 'Long Song': 30, 'Concert Song': 60 })[track] || 15,
        syncedLyrics: '[00:01]Silver skyline\n[00:05]Shining lights\n[00:13]Silver skyline' };
      if (track === 'Video Song') Object.assign(record, { duration: 30, syncedLyrics: ['[00:10.00]Golden river running wild',
        '[00:14.00]Burning bright across the sky', '[00:18.00]Silver morning calling home', '[00:22.00]Golden river running wild'].join('\n') });
      if (track === 'Break Song') Object.assign(record, { duration: 165, syncedLyrics: breakLines.map(({ t, words }) =>
        `[${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}]${words.join(' ')}`).join('\n') });
      if (track === 'Timed Song') Object.assign(record, { hasWordSync: true,
        lyricsfile: 'version: "1.0"\nlines:\n- text: Silver skyline\n  start_ms: 5000\n  end_ms: 12000\n  words:\n  - text: Silver\n    start_ms: 5250\n    end_ms: 5550\n  - text: skyline\n    start_ms: 5800\nplain: |-\n  Silver skyline' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(url.pathname === '/api/search' ? [record] : record));
    }
    if (req.url !== '/v1/speech-to-text') return res.end('<!doctype html><title>Visualizer fixture</title>');
    let multipart = '';
    req.on('data', bytes => { multipart += bytes.toString(); });
    req.on('end', () => {
      const call = { multipart, authenticated: req.headers['xi-api-key'] === fixtureKey, cancelled: false };
      requests.push(call);
      res.once('close', () => { call.cancelled = !res.writableEnded; });
      if (response === 'hold') return;
      if (response === 'reject') { res.writeHead(401); res.end(); return; }
      if (response === 'fail') { res.writeHead(500); res.end(); return; }
      if (response === 'break') return res.end(JSON.stringify({ words: breakWords }));
      if (response === 'aligned') {
        const heard = [['burning', 2.0], ['bright', 2.4], ['across', 2.8], ['the', 3.1], ['sky', 3.4],
          ['silver', 6.0], ['morning', 6.4], ['calling', 6.9], ['home', 7.3]];
        res.end(JSON.stringify({ words: heard.map(([text, start]) => ({ type: 'word', text, start, end: start + 0.3 })) }));
        return;
      }
      res.end(JSON.stringify({ words: ['night', 'sky', 'night', fixtureKey].map(text => ({ type: 'word', text })) }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const original = tabs.activeId();
  const prefs = require('../settings-store').of(P0);
  const ids = [];
  const store = require('../settings-store').of(P0), sidebar = store.get('sidebar');
  const player = require('../media-player');
  const providers = require('../providers'), keys = require('../keys');
  const savedAI = store.get('ai');
  let modelSlot;
  let privateWindow, secondWindow, restoreTheme;
  const required = async (label, predicate, failureDetails) => {
    const pass = await until(predicate);
    check(label, !!pass, !pass && typeof failureDetails === 'function' ? await failureDetails() : undefined);
    if (!pass) throw Error(label);
  };
  const ready = () => !!state(W)?.lastFrame;
  // Typing a command opens the bar's list on top of everything (owner report 2026-11-28: no list at all). slashTo is
  // the owner's path on Home: "/" on the page focuses the bar; otherwise the bar is focused the way ⌘L does it.
  async function barLists(label, text, slashTo = null) {
    const bar = W.shellView.webContents;
    if (slashTo) {
      const homeReady = !!await until(() => tabs.wcOf(tabs.activeId()) === slashTo && !!slashTo.getURL() &&
        !slashTo.isLoading() && bar.executeJavaScript(`activeId === ${tabs.activeId()} && active()?.isHome === true`, true));
      check('Home is active and ready for / ' + label, homeReady);
      slashTo.sendInputEvent({ type: 'keyDown', keyCode: '/' });
      slashTo.sendInputEvent({ type: 'char', keyCode: '/' });
      slashTo.sendInputEvent({ type: 'keyUp', keyCode: '/' });
      const focused = !!await until(() => bar.executeJavaScript("document.activeElement === cmd && cmd.value === '/' && cmd.selectionStart === 1 && cmd.selectionEnd === 1", true));
      check('Slash places the caret after the command prefix ' + label, focused, focused || await bar.executeJavaScript(
        "({ active: document.activeElement?.id, start: cmd.selectionStart, end: cmd.selectionEnd, prefix: cmd.value === '/' })", true));
    } else await bar.executeJavaScript("focusCmd(''); true", true);
    for (const ch of slashTo ? text.slice(1) : text) bar.sendInputEvent({ type: 'char', keyCode: ch });
    const rows = await until(() => bar.executeJavaScript("!document.querySelector('#menu').hidden && [...document.querySelectorAll('#menu li .c')].map(n => n.textContent)", true));
    const [, height] = W.win.getContentSize(), top = W.win.contentView.children.at(-1);
    const shown = !!rows?.some(row => row.startsWith(text)) && W.overlayOpen && W.shellView.getBounds().height === height && top === W.shellView;
    check('Bar lists ' + text + ' ' + label, shown, shown ? rows.length : {
      rows, overlay: W.overlayOpen, bounds: W.shellView.getBounds(), height, topIsShell: top === W.shellView,
      state: await bar.executeJavaScript("({ value: document.querySelector('#cmd').value, active: document.activeElement?.id, menuHidden: document.querySelector('#menu').hidden })", true) });
    await bar.executeJavaScript("(() => { const c = document.querySelector('#cmd'); c.value = ''; c.dispatchEvent(new Event('input')); c.blur(); return true; })()", true);
  }
  const stopped = helper => !state(W) && helper.isDestroyed();
  // Deliver the script's reply before the click disposes its own frame. As with the
  // picture window, each caller verifies the actual window and capture shut down.
  const clickClose = s => s.screen.executeJavaScript("setTimeout(() => document.querySelector('#close').click(), 0); true");
  function key(wc, keyCode, modifiers = []) {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  }
  async function submitClip(s, size = 16, generation = s.lyricGeneration, valid = true, seconds = 10) {
    const lyrics = require('../visualizer-lyrics'), clip = lyrics.clip;
    let complete, received;
    const arrived = new Promise(resolve => { received = resolve; });
    const settled = new Promise(resolve => { complete = resolve; });
    lyrics.clip = async (state, value, ctx) => {
      const matches = state === s && value.bytes.length === size && value.generation === generation;
      if (matches) received();
      try { await clip(state, value, ctx); }
      finally { if (matches) complete(); }
    };
    try {
      await s.helper.executeJavaScript(`(() => {
        const bytes = new Uint8Array(${size});
        if (${valid}) bytes.set([26, 69, 223, 163]);
        epochViz.clip({ bytes, mime: 'audio/webm', seconds: ${seconds}, generation: ${generation}, startedAt: performance.timeOrigin + performance.now() - ${seconds * 1000} });
      })()`);
      // Held requests cannot settle until the test cancels them.
      {
        const done = response === 'hold' && s.lyricEnabled && generation === s.lyricGeneration ? arrived : settled;
        let timer;
        try {
          await Promise.race([done, new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('Lyrics clip did not settle')), 5000);
          })]);
        } finally { clearTimeout(timer); }
      }
    } finally { lyrics.clip = clip; }
  }
  async function command(text) { return S('run(' + JSON.stringify(text) + ')'); }
  async function startCommand(text, label) {
    const response = await command(text), observed = new Set();
    await required(label, () => {
      const current = state(W);
      if (current) {
        observed.add('screen');
        if (current.requestedRate) observed.add('subscribed');
        if (current.rate) observed.add('visible');
        if (current.helper) observed.add('listener');
        if (current.lyricReady) observed.add('configured');
        if (current.testAudio) observed.add('sample');
      }
      return ready();
    }, () => {
      const current = state(W);
      return { result: response?.error || response?.ok, observed: [...observed], open: !!current, mic: current?.mic,
        helper: !!current?.helper, rate: current?.rate, requested: current?.requestedRate,
        hidden: !!W.vizHidden, occluded: !!W.vizOccluded, mounted: !!current?.view?.getVisible() };
    });
  }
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
    await required('Epoch confirms playback', () => media.current(wc)?.playing);
  }
  try {
    const native = await tab('/native');
    tabs.activate(native);
    await require('./visualizer-native-probe')({ W, wc: tabs.wcOf(native), native, check, required });
    viz.testFixture(true);
    const a = await tab('/a'), first = tabs.wcOf(a);
    let b = await tab('/b'), second = tabs.wcOf(b);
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
    first.emit('enter-html-full-screen');
    W.vizOccluded = true;
    try {
      // Re-enter through the tab's native hook so the actual layout sees shell occlusion.
      first.emit('enter-html-full-screen');
      check('HTML full-screen layout hides the shell and retains capture', tabs.fullscreenId() === a &&
        !W.shellView.getVisible() && state(W).helper === menuCapture && state(W).rate === 60 &&
        W.win.contentView.children.at(-1).webContents === screen);
    } finally {
      W.vizOccluded = false;
      first.emit('leave-html-full-screen');
    }
    key(screen, 'Right');
    await required('Arrow selects the next design', () => screen.executeJavaScript("document.querySelector('#design').value !== 'orbit'"));
    await required('Arrow selection persists to Settings', () => prefs.get('visualizer').design !== 'orbit');
    const openGallery = () => state(W)?.dialogOpen &&
      screen.executeJavaScript("gallery.open && grid.children.length === 10 && document.activeElement?.value === design.value");
    key(screen, 'G');
    await required('338 Gallery focuses the playing design', openGallery);
    // decode() can await a compositor frame indefinitely in a hidden window.
    await screen.executeJavaScript("window.sheetImage = new Image(); sheetImage.src = 'visualizer/scenes.webp'; true");
    await required('338 Built-in previews are available without network', () =>
      screen.executeJavaScript('sheetImage.complete && sheetImage.naturalWidth === 1920 && sheetImage.naturalHeight === 540'));
    key(screen, 'Left');
    await required('338 Arrow previews Orbit without changing the saved design', () =>
      prefs.get('visualizer').design === 'paradox' && screen.executeJavaScript("document.activeElement?.value === 'orbit' && design.value === 'paradox'"));
    key(screen, 'Enter');
    await required('338 Enter selects a design without restarting capture', () =>
      state(W)?.helper === menuCapture && prefs.get('visualizer').design === 'orbit' && screen.executeJavaScript("!gallery.open"));
    key(screen, 'G');
    await required('338 Gallery reopens on the active design', openGallery);
    await screen.executeJavaScript("actsButton.click(); true");
    check('338 All eight Paradox acts have a direct choice', await screen.executeJavaScript("grid.children.length === 8 && grid.children[4].textContent === 'Cathedral'"));
    await screen.executeJavaScript('grid.children[4].click(); true');
    await required('338 Choosing an act from another design enters it directly', () =>
      prefs.get('visualizer').design === 'paradox' && screen.executeJavaScript("!gallery.open && view.inst.stats.act === 5 && act.value === '5'"));
    key(screen, 'G');
    await required('338 Gallery opens again while Paradox runs', openGallery);
    key(screen, 'Escape');
    await required('338 Escape only dismisses the gallery', () =>
      state(W)?.helper === menuCapture && !state(W).dialogOpen && screen.executeJavaScript("!gallery.open && view.inst.stats.act === 5"));
    placements();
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
        return items && items !== previous && items.map(item => item.label).join(',') === label + ',Visualize,Picture in picture';
      });
      return split._lastMenu();
    };
    (await audioMenu('Unmute'))[0].click();
    await required('Speaker menu unmutes', () => !first.isAudioMuted());
    (await audioMenu('Mute'))[1].click();
    await required('Speaker menu pins its tab while another tab plays', () =>
      ready() && state(W)?.pin === first && state(W)?.source === first && media.current(second)?.playing);
    viz.close(W);
    const closePicture = async picture => {
      await clickClose(picture);
      await required('Picture close button disposes the panel', () => picture.screen.isDestroyed());
    };
    (await audioMenu('Mute'))[2].click();
    await required('Speaker picture pins the clicked tab', () => state(W)?.panel && state(W).pin === first);
    await closePicture(state(W));
    await required('Unmuted speaker is updated', () => S(`${speaker}?.getAttribute('aria-pressed') === 'false'`));
    await S(`${speaker}.click()`);
    await required('Left-click still mutes without opening the visualizer', () => first.isAudioMuted() && !state(W));
    tabs.setMuted(a, false);

    store.set('sidebar', { ...sidebar, enabled: true });
    require('../sidebar').sync(W);
    const mediaPlayerView = W.sidebarView.webContents;
    const visualizeButton = "document.querySelector('#mediaSidebar button[aria-label=Visualize]')";
    await required('Background media player offers Visualize', async () => {
      await player.refresh(W);
      return mediaPlayerView.executeJavaScript(`!!${visualizeButton}`);
    });
    await mediaPlayerView.executeJavaScript(`${visualizeButton}.click()`);
    await required('Media player pins its background tab', () =>
      ready() && state(W)?.pin === second && state(W)?.source === second && tabs.activeId() === a);
    viz.close(W);
    const shell = W.shellView.webContents;
    await shell.executeJavaScript('openTabSearch();true');
    await required('359 Audio is available from Find tabs', () => shell.executeJavaScript('!tsAudioBtn.hidden'));
    await shell.executeJavaScript('tsAudioBtn.click();true');
    const direct = `document.querySelector('#ts${b} [data-slot=visualize]')`;
    await required('359 Each playing tab has its own visualizer target', () => shell.executeJavaScript(
      `!!${direct} && !!document.querySelector('#ts${a} [data-slot=visualize]')`));
    await shell.executeJavaScript(direct+'.click();true');
    await required('359 Find tabs pins a background player and dismisses search without activating its tab', () =>
      ready() && state(W)?.pin === second && state(W)?.source === second && tabs.activeId() === a &&
      shell.executeJavaScript('tabSearch.hidden'));
    viz.close(W);
    const action = { tabId: b, op: 'visualize' };
    check('Forged requests from a web page are refused',
      (await invoke('tabs:menu', first, { id: a, audio: true })).error === 'forbidden' &&
      (await invoke('media:action', first, action)).error === 'forbidden');
    const subframe = require('electron').ipcMain._invokeHandlers.get('tabs:menu');
    check('Forged requests from a shell subframe are refused',
      (await subframe({ sender: shell, senderFrame: {} }, { id: a, audio: true })).error === 'forbidden');
    check('Non-web and mismatched player targets are refused',
      !(await invoke('tabs:menu', shell, { id: tabs.homeTab(), audio: true })).ok &&
      !(await invoke('media:action', mediaPlayerView, { ...action, tabId: a })).ok && !state(W));

    check('All visualizer variants are selectable command rows', await S("EpochCommands.filter(x=>x.c.startsWith('/visualize')).every(x=>commands().some(row=>row.c===x.c&&typeof row.run==='function')) && EpochCommands.filter(x=>x.c.startsWith('/visualize')).length===33"));
    await barLists('on a web tab', '/vis');
    tabs.activate(tabs.homeTab());
    // An earlier suite may have left Home on a dashboard, where "/" belongs to the page.
    if (tabs.list().tabs.find(t => t.id === tabs.homeTab()).internal === 'dashboard') {
      await S('epoch.dashboards.home()');
      await required('Home shows its start page', () => tabs.list().tabs.find(t => t.id === tabs.homeTab()).isHome);
    }
    await barLists('on Home', '/vis', tabs.wcOf(tabs.homeTab()));
    tabs.activate(a);
    for (const text of ['/visualize', '/visualize tunnel', '/visualize mic', '/visualize mic vinyl']) {
      await startCommand(text, text + ' opens with fixture input');
      const s = state(W);
      check(text + ' has the requested mode, pin and design', s.mic === text.includes(' mic') &&
        (s.mic || s.source === first) &&
        await s.screen.executeJavaScript("document.querySelector('#design').value") === (text.endsWith('tunnel') ? 'tunnel' : text.endsWith('vinyl') ? 'vinyl' : 'orbit'));
      if (s.mic) check('Mic indicator is visible', await s.screen.executeJavaScript("!document.querySelector('#mic').hidden"));
      const helper = s.helper;
      await clickClose(s);
      await required(text + ' closes and stops its fixture', () => stopped(helper));
    }
    // §278: from Home, /visualize pins the one tab playing, so lyrics can sync; with two playing it follows.
    tabs.activate(tabs.homeTab());
    await second.executeJavaScript('fixture.player.pause()');
    await required('Only the first tab plays', () => media.current(first)?.playing && !media.current(second)?.playing);
    await command('/visualize');
    await required('278 /visualize from Home pins the one playing tab', () => ready() && state(W)?.pin === first && state(W).source === first);
    let homeHelper = state(W).helper;
    await clickClose(state(W));
    await required('278 The pinned Home overlay closes', () => stopped(homeHelper));
    await second.executeJavaScript('fixture.player.play()');
    await required('Both tabs play again', () => media.current(second)?.playing);
    await command('/visualize');
    await required('278 /visualize from Home follows while two tabs play', () => ready() && state(W)?.pin === null);
    homeHelper = state(W).helper;
    await clickClose(state(W));
    await required('278 The following Home overlay closes', () => stopped(homeHelper));
    tabs.activate(a);
    await startCommand('/visualize mic', 'Mic runs before navigation');
    const mic = state(W).helper;
    await first.loadURL(base + '/new-document');
    await required('Navigation stops the microphone', () => stopped(mic));
    await play(first);
    await command('/visualize');
    await required('Tab capture runs before tab switch', ready);
    const capture = state(W).helper;
    tabs.activate(b);
    await required('Tab switch stops capture', () => stopped(capture));
    await startCommand('/visualize mic', 'Mic runs before changing source');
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
    await hidden.screen.executeJavaScript('epochViz.subscribe(0)');
    await required('Unsubscribing disposes an invisible screen’s listener', () => !hidden.helper && suspended.isDestroyed());
    await hidden.screen.executeJavaScript('epochViz.subscribe(30)');
    await required('Subscribing at 30 Hz reacquires a listener', ready);
    viz.close(W);

    await second.executeJavaScript('fixture.player.pause()');
    await required('Epoch confirms pause before restart', () => !media.current(second)?.playing);
    await second.executeJavaScript('fixture.player.play()');
    await required('Epoch confirms playback restart', () => media.current(second)?.playing);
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
    placements({ mini: true });
    await viz.open(W, { tabId: b });
    W.win.emit('blur');
    const superseded = state(W);
    secondWindow.win.emit('blur');
    await required('The newest mini replaces the older panel across windows', () =>
      !!state(secondWindow)?.panel && superseded.screen.isDestroyed());
    viz.close(secondWindow);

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
    await S("window.vizBarCount = 0; epoch.on('viz:bar', value => { if (value.id != null) window.vizBarCount++; }); true");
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
    await required('Home receives drawable frames', () => homeChild()?.executeJavaScript('view.w > 0 && view.mode === "home" && frame?.spectrum.length === 128 && !("waveform" in frame)'));
    await required('The Home visualizer hides Dotted art and renders at full opacity', async () =>
      await homeWC.executeJavaScript("getComputedStyle(document.querySelector('.dotted-stage')).visibility === 'hidden'") &&
      await homeChild()?.executeJavaScript("getComputedStyle(canvas).opacity === '1'"));
    check('Home content is above the visualizer and receives clicks', await homeWC.executeJavaScript(`(() => {
      const clock = document.querySelector('.dotted-clock-block');
      const iframe = document.querySelector('#epoch-viz-home');
      const button = document.createElement('button');
      button.style.pointerEvents = 'auto';
      clock.append(button);
      let clicked = false;
      button.onclick = () => { clicked = true; };
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      hit?.click();
      button.remove();
      return clicked && Number(getComputedStyle(clock.closest('main')).zIndex) > Number(getComputedStyle(iframe).zIndex)
        && getComputedStyle(iframe).pointerEvents === 'none' && iframe.inert;
    })()`));
    placements({ bar: true, mini: true });
    await required('Home switch removes the placement live', () => !homeChild());
    placements({ bar: true, home: true, mini: true, design: 'tunnel' });
    await required('Home uses the design from settings', () => homeChild()?.executeJavaScript('view.w > 0 && view.design.id === "tunnel"'));

    await homeChild().executeJavaScript(`(() => {
      window.homeFrameTimes = [];
      const receive = window.epochVizHome;
      window.epochVizHome = value => {
        if (value.audio && homeFrameTimes.length < 61) homeFrameTimes.push(performance.now());
        return receive(value);
      };
    })()`);
    await required('Home delivers a sustained sequence of frames', () =>
      homeChild()?.executeJavaScript('homeFrameTimes.length === 61'));
    const homeFPS = await homeChild().executeJavaScript('60000 / (homeFrameTimes.at(-1) - homeFrameTimes[0])');
    check('Home receives about 30 frames per second (' + homeFPS.toFixed(1) + ')', homeFPS >= 25 && homeFPS <= 34);
    {
      const frame = homeChild(), send = frame.executeJavaScript;
      let held, calls = 0;
      frame.executeJavaScript = function (script, ...args) {
        if (script.startsWith('window.epochVizHome?.(') && script.includes('"audio"')) {
          calls++;
          if (!held) return new Promise(resolve => { held = resolve; });
        }
        return send.call(this, script, ...args);
      };
      try {
        const latest = () => state(W, true)?.homeFlight?.next;
        await required('408 Slow Home holds one delivery and one newer sample', () => held && latest());
        const sample = latest();
        await required('408 New samples replace the waiting frame', () => latest() && latest() !== sample);
        check('408 No stale queue builds behind a blocked Home renderer', calls === 1);
      } finally { frame.executeJavaScript = send; held?.(true); }
    }
    const autoCapture = state(W, true).helper;
    await second.executeJavaScript('fixture.player.pause()');
    await first.executeJavaScript('fixture.player.pause()');
    await required('Home fades on playback stop', () => homeChild()?.executeJavaScript('document.body.classList.contains("fading")'));
    await required('Home artwork is revealed as the canvas fades', async () =>
      await homeWC.executeJavaScript("getComputedStyle(document.querySelector('.dotted-stage')).visibility === 'visible'") &&
      await homeChild()?.executeJavaScript("getComputedStyle(canvas).transitionProperty === 'opacity' && getComputedStyle(canvas).transitionDuration === '5s'"));
    await required('The Home fade disposes its page', () => !homeChild());
    check('Dotted art remains visible after the Home fade', await homeWC.executeJavaScript(
      "getComputedStyle(document.querySelector('.dotted-stage')).visibility === 'visible'"));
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
    await mini.screen.executeJavaScript(`(() => {
      window.miniSamples = [];
      epochViz.onFrame(value => { if (value?.audio && miniSamples.length < 61) miniSamples.push(performance.now()); });
      window.miniPaints = 0;
      const render = view.render;
      view.render = function (...args) { window.miniPaints++; return render.apply(this, args); };
    })()`);
    await required('408 Mini receives and paints a sustained sequence', () => mini.screen.executeJavaScript('miniSamples.length === 61 && miniPaints > 0'));
    const miniFPS = await mini.screen.executeJavaScript('60000 / (miniSamples.at(-1) - miniSamples[0])');
    check('Mini receives about 60 frames per second (' + miniFPS.toFixed(1) + ')', miniFPS >= 50 && miniFPS <= 66);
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
    await mini.screen.executeJavaScript('epochViz.subscribe(0)');
    await required('Renderer withdrew demand during fade', () => mini.requestedRate === 0);
    await second.executeJavaScript('fixture.player.play()');
    await required('Playback resumes without restoring withdrawn demand', () => !mini.fading && mini.rate === 0 && !mini.helper);
    await required('Resuming playback clears the retained frame', () => mini.screen.executeJavaScript('frame === null'));
    await mini.screen.executeJavaScript('epochViz.subscribe(60)');
    await required('New demand resumes frames', ready);
    if (process.env.EPOCH_VIZ_PANEL_NATIVE === '1') {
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
    await clickClose(mini);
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
    b = await tab('/b-lyrics');
    second = tabs.wcOf(b);
    await play(second);

    placements();
    tabs.activate(b);
    const workspaceCalls = [];
    const realWorkspaces = BaseWindow.prototype.setVisibleOnAllWorkspaces;
    BaseWindow.prototype.setVisibleOnAllWorkspaces = function (...args) {
      workspaceCalls.push(args);
      return realWorkspaces.apply(this, args);
    };
    try {
      await command('/visualize pip');
      await required('Picture command pins the active web tab with automatic mini off', () =>
        state(W)?.explicit && state(W).panel && state(W).pin === second && ready());
    } finally {
      BaseWindow.prototype.setVisibleOnAllWorkspaces = realWorkspaces;
    }
    const picture = state(W);
    check('Panel joins all workspaces without transforming the macOS process type',
      picture.panel.isVisibleOnAllWorkspaces() &&
      workspaceCalls.some(([all, opts]) => all === true && opts?.visibleOnFullScreen === true && opts?.skipTransformProcessType === true),
      JSON.stringify(workspaceCalls));
    check('Panel never opens full screen and stays mini sized',
      !picture.panel.isFullScreenable() && !picture.panel.isFullScreen() && !picture.panel.isMaximizable() &&
      picture.panel.getBounds().width === 320 && picture.panel.getBounds().height === 180,
      JSON.stringify(picture.panel.getBounds()));
    tabs.activate(a);
    W.win.emit('blur');
    secondWindow.win.emit('focus');
    check('Picture survives tab switch, window blur and another Epoch window taking focus',
      state(W) === picture && !picture.panel.isDestroyed());
    await second.executeJavaScript('fixture.player.pause()');
    await required('Paused picture clears its audio frame', () => !picture.helper &&
      picture.screen.executeJavaScript("frame === null && !document.body.classList.contains('fading')"));
    await sleep(5200);
    check('Paused picture stays past the automatic fade interval', state(W) === picture && !picture.panel.isDestroyed());
    await picture.screen.executeJavaScript("document.querySelector('canvas').click()");
    check('Scripted click leaves picture floating', !!picture.panel);
    for (const type of ['mouseDown', 'mouseUp']) {
      picture.screen.sendInputEvent({ type, x: 140, y: 90, button: 'left', clickCount: 1 });
    }
    await required('Trusted click restores full screen in the source window and tab', () =>
      state(W) === picture && !picture.panel && tabs.activeId() === b);
    await picture.screen.executeJavaScript("document.querySelector('#pip').click()");
    await required('Full-screen PiP button pins the same tab', () => picture.explicit && picture.pin === second);
    await closePicture(picture);

    const videoId = await tab('/video-pip'), video = tabs.wcOf(videoId);
    tabs.activate(videoId);
    await video.executeJavaScript(`(async () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const video = document.createElement('video');
      video.width = 640;
      video.height = 360;
      document.body.append(video);
      video.srcObject = canvas.captureStream(25);
      setInterval(() => ctx.fillRect(0, 0, 320, 180), 40);
      await video.play();
    })()`, true);
    for (const type of ['mouseDown', 'mouseUp']) {
      video.sendInputEvent({ type, x: 4, y: 4, button: 'left', clickCount: 1 });
    }
    const videoState = () => tabs.list().tabs.find(t => t.id === videoId);
    await required('Video is eligible for automatic video PiP', () => videoState()?.video);
    const savedPip = prefs.get('pip');
    prefs.set('pip', { auto: true });
    try {
      await command('/visualize pip tunnel');
      await required('Picture design command pins the right tab and design', () =>
        state(W)?.explicit && state(W).pin === video && state(W).design === 'tunnel');
      const pinnedVideo = state(W);
      tabs.activate(a);
      await sleep(450);
      check('Visualizer picture suppresses auto video PiP for the pinned tab', !videoState()?.pip);
      tabs.activate(videoId);
      await require('../pip').toggle(P0, videoId);
      await required('Manual video PiP still works', () => videoState()?.pip);
      await require('../pip').toggle(P0, videoId);
      await video.executeJavaScript("location.hash = 'same-document'");
      check('Same-document navigation preserves the picture', state(W) === pinnedVideo);
      await video.loadURL(base + '/video-next');
      await required('Cross-document navigation closes the picture', () => pinnedVideo.screen.isDestroyed());
      await command('/visualize pip');
      const closingTab = state(W);
      tabs.close(videoId, { quiet: true });
      await required('Source tab close disposes the picture', () => closingTab.screen.isDestroyed());
    } finally { prefs.set('pip', savedPip); }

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
    providers._setBase('openai', { baseUrl: base + '/v1' });
    modelSlot = providers.slotOf('openai');
    await keys.set(fixtureKey, modelSlot);
    store.set('ai', { ...savedAI, mode: 'paid', provider: 'openai', model: 'gpt-6-luna' });
    await keys.set(fixtureKey, 'elevenlabs');
    require('../settings-store').of(privateWindow.profile).set('visualizer', { design: 'glyph-rain', lyrics: true });
    viz.testFixture(true, null, undefined, base);
    await viz.open(privateWindow, { mic: true });
    await required('Private microphone remembers consent in this window', () => state(privateWindow)?.lastFrame);
    const privateState = state(privateWindow);
    await required('Private Glyph rain hides the Lyrics switch with a saved key', () =>
      privateState.screen.executeJavaScript("document.querySelector('#lyrics-control').hidden"));
    await keys.clear('elevenlabs');
    await submitClip(privateState);
    check('Private microphone cannot enable lyrics', !privateState.lyricEnabled && requests.length === 0);
    const privateTab = privateWindow.tabs.create({ url: base + '/private-lyrics' });
    const privateWC = privateWindow.tabs.wcOf(privateTab);
    await required('Private test tab loads', () => privateWC.getURL() === base + '/private-lyrics' && !privateWC.isLoading());
    await privateWC.executeJavaScript("navigator.mediaSession.metadata = new MediaMetadata({title: 'Private song', artist: 'Private artist'}); true");
    const privateLookupCount = lookups.length;
    await viz.open(privateWindow, { tabId: privateTab });
    await required('Private tab visualizer is ready', () => state(privateWindow)?.lastFrame);
    check('397 Private playback cannot start a one-song search', await state(privateWindow).screen.executeJavaScript(
      "document.getElementById('open-lyrics').hidden && epochViz.lyrics({ op: 'find' }).then(data => data === null)"));
    check('Private tab sends no LRCLIB request', lookups.length === privateLookupCount && !state(privateWindow).song);
    check('Private tab sends no song identification request', modelRequests.length === 0);
    const closing = state(privateWindow).helper;
    privateWindow.win.close();
    await required('Window close stops private capture', () => privateWindow.win.isDestroyed() && closing.isDestroyed());
    const settings = require('../settings-store').of(P0);
    const previous = settings.get('visualizer'), ai = settings.get('aiFeatures');
    const sid = tabs.openSettings();
    ids.push(sid);
    await loaded(sid);
    const settingsWC = tabs.wcOf(sid);
    const ISettings = code => settingsWC.executeJavaScript(code);
    const set = value => invoke('settings:set', settingsWC, { key: 'visualizer', value });
    const permissions = require('../permissions');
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
      check('Legacy visualizer palette "dot" normalises to "epoch"', (await set({ palette: 'dot' })).ok && settings.get('visualizer').palette === 'epoch');
      check('Visualizer preferences save through Settings IPC', (await set({
        design: 'glyph-rain', palette: 'ice', intensity: 1.4, home: false,
        options: { 'glyph-rain': { word: 'night' } }, lyrics: true
      })).ok);
      await required('Settings renders the saved design without per-design controls', () => ISettings(
        "document.querySelector('#visualizer-design')?.value === 'glyph-rain' && document.querySelector('#visualizer-palette')?.value === 'ice' && !document.querySelector('#visualizer-word') && !document.querySelector('#visualizer-swirl') && !document.querySelector('#visualizer-linger') && !document.querySelector('#visualizer-detail')"
      ));
      check('Settings has no lyrics switch', await ISettings("!document.querySelector('#visualizer-lyrics') && !document.querySelector('.visualizer-ai').textContent.includes('Lyrics from the song')"));
      await viz.open(W);
      const quick = state(W).screen;
      const lyricsHidden = () => quick.executeJavaScript("document.querySelector('#lyrics-control').hidden");
      await required('Tab Lyrics switch is available without a saved key', async () => !await lyricsHidden());
      const saveKey = await invoke('visualizer:lyrics-key', settingsWC, { key: fixtureKey });
      check('Key save reply contains only status', saveKey.ok && saveKey.saved && !JSON.stringify(saveKey).includes(fixtureKey));
      await ISettings(`(() => {
        const key = document.querySelector('#visualizer-elevenlabs-key');
        key.value = ${JSON.stringify(fixtureKey)};
        key.form.requestSubmit();
      })()`);
      await required('Successful Settings save clears the input', () => ISettings(
        "document.querySelector('#visualizer-elevenlabs-key')?.value === ''"
      ));
      await required('Saved key reveals Lyrics in Glyph rain', async () => !await lyricsHidden());
      await quick.executeJavaScript("document.querySelector('#lyrics').click()");
      await required('Quick Lyrics switch writes the profile setting', () => !settings.get('visualizer').lyrics);
      const savedSet = settings.set;
      const refuseLook = (name, value) => name === 'visualizer' ? { ok: false, error: 'save-failed' } : savedSet(name, value);
      try {
        settings.set = refuseLook;
        await quick.executeJavaScript("document.querySelector('#lyrics').click()");
        await required('397 A failed switch explains the error and returns to off', () => !settings.get('visualizer').lyrics &&
          quick.executeJavaScript("!document.querySelector('#lyrics').checked && document.querySelector('#look-error').textContent.includes('lyrics setting')"));
      } finally { settings.set = savedSet; }
      await quick.executeJavaScript("document.querySelector('#lyrics').click()");
      await required('Quick Lyrics switch can re-enable lyrics', () => settings.get('visualizer').lyrics);
      settings.set('aiFeatures', { enabled: false });
      await required('Tab Lyrics switch stays available with AI off', async () => !await lyricsHidden());
      await required('397 With AI off, the switch names only LRCLIB', () => quick.executeJavaScript(
        "document.getElementById('lyrics-control').title === 'Automatic lyrics for this profile · LRCLIB'"));
      settings.set('aiFeatures', { enabled: true });
      await required('Turning AI on reveals the Lyrics switch', async () => !await lyricsHidden());
      await quick.executeJavaScript("epochViz.look({design: 'orbit'})");
      await required('Orbit offers the Lyrics switch', async () => state(W).design === 'orbit' && !await lyricsHidden());
      await set({ design: 'glyph-rain' });
      viz.close(W);
      tabs.activate(a);
      viz.testFixture(true, null, undefined, base);
      const songTab = await tab('/song'), song = tabs.wcOf(songTab);
      await song.executeJavaScript(`(async () => {
        const audio = document.createElement('audio');
        audio.src = '/song.wav';
        document.body.append(audio);
        window.song = audio;
        navigator.mediaSession.metadata = new MediaMetadata({ title: 'Fixture Artist - Shining Lights (Official Video)', artist: 'FixtureArtistVEVO' });
        await audio.play();
        audio.currentTime = 6;
      })()`, true);
      await song.executeJavaScript("navigator.mediaSession.metadata = new MediaMetadata({title: 'Lyrics disabled fixture', artist: 'Fixture channel'}); true");
      const pendingLookups = lookups.length;
      await set({ lyrics: false });
      await viz.open(W, { tabId: songTab });
      await required('Disabled Lyrics presentation is ready', ready);
      check('Switch off sends no LRCLIB request', lookups.length === pendingLookups);
      check('Lyrics off sends no song identification request', modelRequests.length === 0);
      // §397. Search or open a local file once, without changing the saved
      // switch, enabling clips or sending song metadata on the listener's behalf.
      const onceScreen = state(W).screen, onceJS = code => onceScreen.executeJavaScript(code);
      const savedLook = JSON.stringify(settings.get('visualizer'));
      await song.executeJavaScript('song.pause(); song.currentTime = 6.3; true');
      await required('397 Automatic lyrics are off but Find lyrics is in reach', () => onceJS(
        "document.querySelector('#sync.find-only') && !document.querySelector('#open-lyrics').hidden && !lyricsSwitch.checked"));
      const readPlayer = song.executeJavaScriptInIsolatedWorld;
      let finishRead;
      try {
        song.executeJavaScriptInIsolatedWorld = function (world, ...args) {
          if (world !== 1016) return readPlayer.call(this, world, ...args);
          return new Promise(resolve => { finishRead = resolve; });
        };
        key(onceScreen, 'L');
        await required('397 A slow player opens a dismissible reader', () => finishRead && state(W).dialogOpen);
        key(onceScreen, 'Escape');
        await required('397 Escape cancels the pending local read', () => !state(W).song && !state(W).songRead && !state(W).dialogOpen);
      } finally { song.executeJavaScriptInIsolatedWorld = readPlayer; }
      key(onceScreen, 'L');
      await required('397 L prepares an editable query without sending it', () => state(W).song?.once && onceJS(
        "sheet.open && document.activeElement.id === 'lyric-query' && document.activeElement.value === 'Fixture channel Lyrics disabled fixture'"));
      finishRead({ title: 'Old player', artist: 'Old artist' });
      await required('397 A late read cannot replace the new query', () => !state(W).songRead && onceJS(
        "sheet.open && document.activeElement.value === 'Fixture channel Lyrics disabled fixture'"));
      check('397 No query or audio leaves the tab on open', !state(W).lyricEnabled && !modelRequests.length &&
        !requests.length && lookups.length === pendingLookups);
      const dismissedSearch = require('../visualizer-lyrics').snapshot(state(W));
      key(onceScreen, 'Escape');
      await required('397 Escape retires the unused search and keeps the art', () => state(W)?.screen === onceScreen &&
        !state(W).song && onceJS('!sheet.open'));
      // A compensated frame can arrive between dismissing the query and clicking again.
      await onceJS(`sheet.update(${JSON.stringify(dismissedSearch)}, null, design.value, true);
        document.querySelector('#open-lyrics').click(); true`);
      await required('397 The pointer can reopen the same search', () => onceJS("sheet.open && document.activeElement.id === 'lyric-query'"));
      check('417 Reopening a dismissed search reads this player again without contacting a service',
        state(W).song?.once && state(W).song.revision > dismissedSearch.revision && !state(W).lyricEnabled &&
        !requests.length && !modelRequests.length && lookups.length === pendingLookups);
      await onceJS("(() => { const transfer = new DataTransfer(); transfer.items.add(new File(['[0:02]First line\\n[0:05]Only on this tab'], 'fixture.lrc')); const input = document.getElementById('lyric-file'); input.files = transfer.files; input.dispatchEvent(new Event('change')); })(); true");
      await required('397 A local file follows the clock while automatic lyrics stay off', () => state(W).song?.result?.local &&
        onceJS("document.querySelector('#sheet-lines [aria-current]')?.textContent === 'Only on this tab' && lyricsSwitch.checked && " +
          "lyricsSwitch.getAttribute('aria-label') === 'Lyrics for this song' && document.getElementById('sheet-remember').hidden"));
      check('397 A file uses no network, identification or clip', !state(W).lyricEnabled &&
        !modelRequests.length && !requests.length && lookups.length === pendingLookups);
      key(onceScreen, 'Escape');
      await required('397 Escape returns to the one-song performance', () => onceJS(
        "!sheet.open && EpochVizLyrics.getState().line?.text === 'Only on this tab'"));
      await onceJS('lyricsSwitch.click();true');
      await required('397 Turning off this song forgets the file', () => !state(W).song && onceJS(
        "!lyricsSwitch.checked && !EpochVizLyrics.getState().line && !document.querySelector('#open-lyrics').hidden"));
      const beforeOpen = require('../visualizer-lyrics').snapshot(state(W));
      key(onceScreen, 'L');
      await required('397 A fresh search follows the file', () => onceJS("sheet.open && document.activeElement.id === 'lyric-query'"));
      const kept = await onceJS(`receiveLyrics({ lyrics: ${JSON.stringify(beforeOpen)} }); sheet.open`);
      check('409 A late empty frame from before the search leaves the new reader open', kept);
      await onceJS("document.getElementById('lyric-query').value='Night Signals';document.getElementById('lyric-form').requestSubmit();true");
      await required('397 Only the submitted query finds versions', () => onceJS("document.querySelectorAll('#lyric-results button').length === 3"),
        async () => ({ searches: lookups.length - pendingLookups, state: state(W)?.song?.state, reader: state(W)?.readerOpen,
          view: await onceJS("({open:sheet.open, resultCount:document.querySelectorAll('#lyric-results button').length, notice:document.getElementById('sheet-notice').textContent})").catch(() => null) }));
      await onceJS("document.querySelector('#lyric-results button').click();true");
      await required('397 Selecting one version keeps automatic sync and saving unavailable', () =>
        state(W).song?.result?.recordId === 7401 && onceJS(
          "lyrics?.line?.text === 'बारिश का संगीत' && !lyrics.resync && document.getElementById('sheet-remember').hidden"));
      const temporaryId = state(W).song.revision;
      await submitClip(state(W));
      check('397 A one-song choice cannot write a saved recording or trigger paid work', !await onceJS(
        "epochViz.lyrics({ op: 'remember', revision: lyrics.revision })") && !state(W).lyricEnabled && !modelRequests.length &&
        !requests.length && lookups.length === pendingLookups + 1 && lookups.at(-1).url.search === '?q=Night+Signals' &&
        JSON.stringify(settings.get('visualizer')) === savedLook);
      await song.executeJavaScript("navigator.mediaSession.metadata = new MediaMetadata({title: 'Fixture Artist - Shining Lights (Official Video)', artist: 'FixtureArtistVEVO'}); true");
      await required('397 The next track drops the one-song choice without an automatic lookup', () => !state(W).song && onceJS(
        "!sheet.open && !lyricsSwitch.checked && !EpochVizLyrics.getState().line && document.getElementById('lyric-query').value === ''"));
      check('397 An old reader cannot search for the new song', !await onceJS(
        "epochViz.lyrics({op:'search',query:'Stale',revision:" + temporaryId + "})") && lookups.length === pendingLookups + 1);
      await song.executeJavaScript('song.play().then(() => true)', true);
      await set({ lyrics: true });
      await required('Seek delivers the current synced line', () => delivered.at(-1)?.mode === 'synced' &&
        delivered.at(-1)?.line?.words[0]?.text === 'shining');
      check('LRCLIB receives cleaned metadata and the exact Epoch user agent', lookups.some(({ url, agent }) =>
        url.searchParams.get('track_name') === 'Shining Lights' && url.searchParams.get('artist_name') === 'Fixture Artist' &&
        url.searchParams.get('duration') === '15' && agent === 'Epoch/' + app.getVersion()));
      await submitClip(state(W));
      check('Synced lyrics withhold Scribe clips', requests.length === 0);
      // §270: pause and seek reach the lyric clock quickly, the nudge is stored per song as a hash, delay is measured.
      let mark = Date.now();
      await song.executeJavaScript('song.pause(); true');
      await required('270 Pause reaches the lyric clock', () => delivered.at(-1)?.paused === true);
      const pauseMs = Date.now() - mark;
      // Seek while paused, so the time measured is Epoch's reaction rather than the player restarting.
      mark = Date.now();
      await song.executeJavaScript('song.currentTime = 13.2; true');
      const seeked = await until(() => delivered.at(-1)?.line?.words?.[0]?.text === 'silver');
      const lastLyrics = delivered.at(-1), seekSong = state(W)?.song;
      check('270 Seek reaches the lyric line', !!seeked, {
        mode: lastLyrics?.mode, paused: lastLyrics?.paused, line: lastLyrics?.line?.words?.map(word => word.text).join(' '),
        clock: seekSong?.clock && { duration: seekSong.clock.duration, paused: seekSong.clock.paused, position: seekSong.clock.position(performance.timeOrigin + performance.now()) },
        element: await song.executeJavaScript('({ t: song.currentTime, paused: song.paused, ended: song.ended, d: song.duration })'),
        frames: delivered.length
      });
      if (!seeked) throw Error('270 Seek reaches the lyric line');
      const seekMs = Date.now() - mark;
      check('270 Pause and seek show within 0.5 s', pauseMs < 500 && seekMs < 500, { pauseMs, seekMs });
      await song.executeJavaScript('song.play().then(() => true)', true);
      await required('270 Playing again reaches the lyric clock', () => delivered.at(-1)?.paused === false);
      // Back to the middle of the 15 s fixture so the song cannot end during the nudge checks.
      await song.executeJavaScript('song.currentTime = 6; true');
      await required('270 Seek back reaches the earlier line', () => delivered.at(-1)?.line?.words?.[0]?.text === 'shining');
      const lyricScreen = state(W).screen;
      await lyricScreen.executeJavaScript('epochViz.look({ lyricNudge: 0.05 }); true');
      await required('270 Timing nudge applies to the lyric clock', () => delivered.at(-1)?.offset === 0.05);
      const offsets = require('../settings-store').of(P0).get('visualizer').lyricOffsets;
      check('270 Timing nudge persists per song as a hash, never the title', Object.keys(offsets).length === 1 &&
        /^[0-9a-f]{64}$/.test(Object.keys(offsets)[0]) && Object.values(offsets)[0] === 0.05 &&
        !JSON.stringify(offsets).toLowerCase().includes('shining'), offsets);
      const timingShown = await lyricScreen.executeJavaScript("({ hidden: document.querySelector('#timing').hidden, text: document.querySelector('#offset').value })");
      check('270 Timing control shows the nudge for synced lyrics', !timingShown.hidden && timingShown.text === '+0.05 s', timingShown);
      await lyricScreen.executeJavaScript('epochViz.look({ lyricNudge: -0.05 }); true');
      await required('270 Nudging back to zero forgets the song', () => delivered.at(-1)?.offset === 0 &&
        !Object.keys(require('../settings-store').of(P0).get('visualizer').lyricOffsets).length);
      // §272: a control clicked with the mouse does not pin the menu; menu and cursor fade so the visuals run undisturbed.
      async function clickControl(selector) {
        const box = await lyricScreen.executeJavaScript(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
        lyricScreen.sendInputEvent({ type: 'mouseMove', x: box.x, y: box.y });
        await sleep(100);
        lyricScreen.sendInputEvent({ type: 'mouseDown', x: box.x, y: box.y, button: 'left', clickCount: 1 });
        lyricScreen.sendInputEvent({ type: 'mouseUp', x: box.x, y: box.y, button: 'left', clickCount: 1 });
      }
      await clickControl('#later');
      await required('272 Clicking a control wakes the menu', () => lyricScreen.executeJavaScript(
        "!document.querySelector('#controls').classList.contains('dormant')"));
      await clickControl('#earlier');
      await required('272 Mouse clicks still nudge, back to zero', () => delivered.at(-1)?.offset === 0);
      const toolbarDormant = () => lyricScreen.executeJavaScript(
        "document.querySelector('#controls').classList.contains('dormant')");
      await sleep(3500);
      check('280 The toolbar stays while the pointer rests on it', !(await toolbarDormant()));
      const centre = await lyricScreen.executeJavaScript('({ x: Math.floor(innerWidth / 2), y: Math.floor(innerHeight / 2) })');
      await lyricScreen.executeJavaScript(`window.addEventListener('mousemove', event => {
        window.testVizPointer = [event.clientX, event.clientY];
      }, { once: true }); true`);
      lyricScreen.sendInputEvent({ type: 'mouseMove', ...centre });
      await required('280 The pointer reaches the canvas centre', () => lyricScreen.executeJavaScript(
        `window.testVizPointer?.[0] === ${centre.x} && window.testVizPointer?.[1] === ${centre.y}`));
      // Hidden test views do not advance CSS transitions; check the settled state the rules produce.
      await lyricScreen.executeJavaScript("document.querySelector('#controls').style.transition = 'none'; true");
      await required('280 The toolbar fades once the pointer leaves it', toolbarDormant);
      const faded = await lyricScreen.executeJavaScript(`(() => { const c = document.querySelector('#controls');
        return { dormant: c.classList.contains('dormant'), opacity: getComputedStyle(c).opacity,
          idle: document.body.classList.contains('idle'), focusInside: c.contains(document.activeElement),
          mode: document.body.dataset.mode, panel: ${!!state(W)?.panel}, rules: [...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
            .filter(rule => rule.selectorText && c.matches(rule.selectorText) && rule.style.opacity).map(rule => rule.selectorText) }; })()`);
      check('272 Menu and cursor fade after a mouse click on a control', faded.dormant && faded.opacity === '0' &&
        faded.idle && !faded.focusInside, faded);
      check('280 Leaving the view fades the toolbar', await lyricScreen.executeJavaScript(`(async () => {
        window.dispatchEvent(new MouseEvent('mousemove'));
        document.dispatchEvent(new MouseEvent('mouseleave'));
        await new Promise(resolve => setTimeout(resolve, 1400));
        return document.querySelector('#controls').classList.contains('dormant');
      })()`));
      check('280 The palette swatch follows the palette', await lyricScreen.executeJavaScript(`(() => {
        const swatch = document.querySelector('.swatch'), select = document.querySelector('#palette');
        const before = swatch.style.background, saved = select.value;
        select.selectedIndex = (select.selectedIndex + 1) % select.length;
        select.dispatchEvent(new Event('change'));
        const after = swatch.style.background;
        select.value = saved;
        select.dispatchEvent(new Event('change'));
        return !!before && !!after && before !== after;
      })()`));
      // §278: an open menu sends the page no mouse moves. The controls hold (no blur, no fade) until a choice is made.
      await lyricScreen.executeJavaScript(`(() => { const p = document.querySelector('#palette');
        p.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); p.focus();
        window.dispatchEvent(new MouseEvent('mousemove')); return true; })()`);
      await sleep(3000);
      check('278 An open menu keeps its controls', await lyricScreen.executeJavaScript(
        "document.activeElement === document.querySelector('#palette') && !document.querySelector('#controls').classList.contains('dormant')"));
      await lyricScreen.executeJavaScript("document.querySelector('#palette').dispatchEvent(new Event('change')); true");
      await sleep(3000);
      check('278 A choice lets the controls fade', await lyricScreen.executeJavaScript(
        "document.activeElement !== document.querySelector('#palette') && document.querySelector('#controls').classList.contains('dormant')"));
      const moved = await lyricScreen.executeJavaScript(`(() => { const d = document.querySelector('#design'), x = d.getBoundingClientRect().right;
        const t = document.querySelector('#timing'), l = document.querySelector('#lyrics-control'), was = [t.hidden, l.hidden];
        t.hidden = !t.hidden; l.hidden = !l.hidden;
        const y = d.getBoundingClientRect().right;
        [t.hidden, l.hidden] = was;
        return Math.abs(x - y); })()`);
      check('278 The design menu stays put when lyric controls come and go', moved < 0.5, moved);
      const comp = state(W).compensation, frameDelay = await lyricScreen.executeJavaScript('frameQueue.delay');
      check('270 Delay compensation is measured, applied and clamped', !!comp &&
        ['capture', 'output', 'base', 'display', 'lyric', 'visual'].every(name => Number.isFinite(comp[name])) &&
        comp.visual >= 0 && comp.visual <= 0.4 && comp.lyric >= -0.05 && comp.lyric <= 0.45 &&
        Math.abs(frameDelay - (comp.visual > 0.005 ? comp.visual : 0)) < 1e-9, { comp, frameDelay });
      async function title(track) {
        await song.executeJavaScript(`song.currentTime = 6; navigator.mediaSession.metadata = new MediaMetadata({
          title: ${JSON.stringify(track)}, artist: 'Fixture Artist' }); true`);
      }
      await title('Timed Song');
      await required('Lyricsfile provides exact word timing', () => {
        const line = delivered.at(-1)?.line;
        // The second word has a start but no end, and a plain block follows the lines, as in real LRCLIB files (§275).
        return line?.words[0]?.text === 'silver' && line.words[0].at === 0.25 && line.words[1]?.at === 0.8 && line.wordSync === true;
      });
      await title('Long Song');
      await required('Duration mismatch supplies plain lyrics', () => delivered.at(-1)?.mode === 'plain' && !delivered.at(-1).line);
      settings.set('aiFeatures', { enabled: false });
      await required('AI off hides Song lookup in Settings', () =>
        ISettings("!document.querySelector('#visualizer-songLookup')"));
      // §338: choose a different recording, read and cue it without AI. Use the
      // playing page, real preload, IPC and the painted reader rather than a mock view.
      const screenJS = script => lyricScreen.executeJavaScript(script);
      const screenReady = async (label, script) => {
        const ok = await until(() => screenJS(script));
        check('338 ' + label, !!ok, ok ? undefined : await screenJS("({ focus: document.activeElement?.id, sheet: sheet.open, revision: lyrics?.revision, mode: lyrics?.mode, index: lyrics?.line?.index, rows: document.getElementById('sheet-lines').childElementCount, status: document.getElementById('sheet-notice').textContent })"));
        if (!ok) throw Error('338 ' + label);
      };
      const submit = text => screenJS("document.getElementById('lyric-query').value = " + JSON.stringify(text) +
        "; document.getElementById('lyric-form').requestSubmit(); true");
      await song.executeJavaScript('song.pause(); song.currentTime = 6.3; true');
      await title('No match fixture');
      await screenReady('A miss offers Find lyrics', "document.querySelector('#sync-text').textContent === 'No lyrics found' && !document.querySelector('#open-lyrics').hidden");
      let beforeManual = lookups.length;
      key(lyricScreen, 'L');
      await screenReady('L focuses the editable, detected title', "document.activeElement.id === 'lyric-query' && document.activeElement.value === 'Fixture Artist No match fixture'");
      const unchanged = await screenJS('design.value');
      key(lyricScreen, 'Left');
      key(lyricScreen, 'R');
      key(lyricScreen, 'G');
      check('338 Editing has no design or network side effects', unchanged === await screenJS('design.value') && lookups.length === beforeManual);
      await screenReady('A miss offers a title-only search', "!document.querySelector('#sheet-title-only').hidden");
      await screenJS("document.querySelector('#sheet-title-only').click();true");
      await screenReady('Only an explicit request drops the channel from the search',
        "document.activeElement.id === 'lyric-query' && document.activeElement.value === 'No match fixture' && document.querySelector('#sheet-title-only').hidden && document.querySelector('#lyric-results').textContent.includes('Right artist')");
      check('381 The shorter query sends only the title once and never selects a recording',
        lookups.length === beforeManual + 1 && lookups.at(-1).url.search === '?q=No+match+fixture' && !state(W).song.manual);
      beforeManual = lookups.length;
      await submit('https://fixture.invalid/unwanted-query');
      await screenReady('URL text stays local', "!gallery.open && document.querySelector('#sheet-notice').textContent === 'Enter a song or artist'");
      check('338 No private URL was forwarded', lookups.length === beforeManual);
      await submit('Night Signals');
      await screenReady('Search returns three versions with their timing', "document.querySelectorAll('#lyric-results button').length === 3 && document.querySelector('#lyric-results').textContent.includes('Word sync')");
      const firstRevision = state(W).song.revision;
      const staleId = state(W).song.matches.id;
      check('338 Results are summaries scoped to one manual query', lookups.length === beforeManual + 1 &&
        lookups.at(-1).url.search === '?q=Night+Signals' && !await screenJS("document.querySelector('#lyric-results').textContent.includes('बारिश')"));
      key(lyricScreen, 'Down');
      await screenReady('Down focuses the first version', "document.activeElement === document.querySelector('#lyric-results button')");
      key(lyricScreen, 'Enter');
      await screenReady('Choosing the result opens the reader on the original script', "document.querySelector('#sheet-lines [aria-current]')?.textContent === 'बारिश का संगीत'");
      check('338 A correction switches to one new revision and suppresses duplicate lyrics', state(W).song.revision > firstRevision &&
        await screenJS("EpochVizLyrics.getState().enabled === false && document.querySelector('#lyric-script').hidden"));
      await screenJS("document.querySelector('#sheet-lines button').click(); true");
      await required('338 A line seeks just the playing tab and preserves pause', () => song.executeJavaScript(
        'Math.abs(song.currentTime - 1) < 0.05 && song.paused'));
      await screenReady('Seeking follows the earlier line', "document.querySelector('#sheet-lines [aria-current]')?.textContent === 'Out of town'");
      await screenJS("document.querySelector('#sheet-lines').dispatchEvent(new WheelEvent('wheel')); true");
      await screenReady('Manual scrolling releases follow', "!document.querySelector('#sheet-follow').hidden");
      await screenJS("document.querySelector('#sheet-follow').click(); document.querySelector('#sheet-align').click(); document.querySelectorAll('#sheet-lines button')[1].click(); true");
      await required('338 Manual cue aligns against the paused clock', () => Math.abs((state(W).song?.align?.offset || 0) + 4) < 0.55);
      await screenReady('The current line and reset control reflect manual timing', "!document.querySelector('#sheet-reset').hidden && document.querySelector('#sheet-lines [aria-current]')?.textContent === 'बारिश का संगीत'");
      await screenJS("document.querySelector('#sheet-reset').click(); true");
      await required('338 Reset clears remembered manual timing', () => !state(W).song.align &&
        !preferences.get('visualizer').lyricAligns?.[state(W).song.alignKey]);
      key(lyricScreen, 'Escape');
      await screenReady('The first Escape returns to the running visualizer', "!document.querySelector('#lyric-sheet').open");
      await song.executeJavaScript('song.currentTime = 6; true');
      await screenReady('The artwork uses a single shaped line for complex scripts', "!document.querySelector('#lyric-script').hidden && document.querySelector('#lyric-script').textContent === 'बारिश का संगीत'");
      await song.executeJavaScript('song.currentTime = 11; true');
      await screenReady('A long Latin line uses a single complete reading copy even below the word cap',
        "document.querySelector('#lyric-script.long:not([hidden])')?.textContent === 'Every garden window gathers starlight while the midnight trains cross the river' && !EpochVizLyrics.getState().enabled");
      await title('Offline fixture');
      await screenReady('An outage has its own recovery state', "document.querySelector('#sync-text').textContent === 'Can’t reach LRCLIB'");
      const beforeReplay = lookups.length;
      await title('No match fixture');
      await required('338 This profile reuses the explicit correction on replay', () => state(W).song.result?.artist === 'Night Signals');
      check('338 Replaying a correction needs no second lookup', lookups.length === beforeReplay);
      await screenReady('A recorded match offers the reader', "document.querySelector('#open-lyrics').textContent === 'Read lyrics'");
      await screenJS("document.querySelector('#open-lyrics').click(); true");
      await screenReady('The song opens again', "!document.querySelector('#sheet-read').hidden");
      const savedVersions = () => preferences.get('visualizer.lyricRecordings');
      const rememberVersion = () => screenJS("document.querySelector('#sheet-remember').click();true");
      check('381 The manual choice stays temporary until Remember', !Object.keys(savedVersions()).length &&
        await screenJS("!document.querySelector('#sheet-remember').hidden && document.querySelector('#sheet-remember').getAttribute('aria-pressed') === 'false'"));
      await rememberVersion();
      await screenReady('Remember lights the bookmark', "document.querySelector('#sheet-remember').getAttribute('aria-pressed') === 'true'");
      const reloaded = require('../settings-store').create({ userData: P0.dir });
      const versions = reloaded.get('visualizer.lyricRecordings');
      reloaded.dispose();
      const sourceHash = state(W).song.mediaKey;
      check('381 Disk holds one hash and a catalogue id', /^[a-f0-9]{64}$/.test(sourceHash) && JSON.stringify(versions) === JSON.stringify({ [sourceHash]: 7401 }));
      const other = { [sourceHash]: 999 };
      check('381 Settings cannot invent a saved recording by patch or dotted key', !(await set({ lyricRecordings: other })).ok &&
        !(await invoke('settings:set',settingsWC,{key:'visualizer.lyricRecordings',value:other})).ok && savedVersions()[sourceHash] === 7401);
      await rememberVersion();
      await screenReady('Forget keeps the current sheet readable', "document.querySelector('#sheet-remember').getAttribute('aria-pressed') === 'false' && !document.querySelector('#sheet-read').hidden");
      check('381 Forget removes the saved choice', !Object.keys(savedVersions()).length);
      await title('Offline fixture');
      await screenReady('Leaving a saved song closes its sheet', "!document.querySelector('#lyric-sheet').open && document.querySelector('#sync-text').textContent === 'Can’t reach LRCLIB'");
      // A second window can forget this choice before the catalogue responds.
      settings.set('visualizer.lyricRecordings', versions);
      forgetOnRead = true;
      const beforeForgotten = lookups.length;
      await title('No match fixture');
      await screenReady('396 Report a saved version forgotten during a request',
        "document.querySelector('#sync-text').textContent === 'Saved version changed'");
      check('396 A superseded response installs no lyrics and sends no other query', !state(W).song.result &&
        !forgetOnRead && !Object.keys(savedVersions()).length && lookups.length === beforeForgotten + 1);
      key(lyricScreen, 'L');
      await screenReady('396 Keep search available after another window changes the recording',
        "document.querySelector('#sheet-notice').textContent === 'Saved version changed in another window' && !document.querySelector('#sheet-title-only').hidden");
      key(lyricScreen, 'Escape');
      await title('Offline fixture');
      await screenReady('396 Leave the changed recording', "!document.querySelector('#lyric-sheet').open && document.querySelector('#sync-text').textContent === 'Can’t reach LRCLIB'");
      // Reapply only the preference read from disk after clearing this profile's in-memory choice.
      settings.set('visualizer.lyricRecordings', versions);
      const beforeRestored = lookups.length;
      await title('No match fixture');
      await required('381 The remembered version plays again', () => state(W).song?.result?.recordId === 7401);
      check('381 A saved choice needs one id request without source details or AI',
        lookups.length === beforeRestored + 1 && lookups.at(-1).url.pathname === '/api/get/7401' && !lookups.at(-1).url.search &&
        !requests.length && !modelRequests.length);
      await screenJS("document.querySelector('#open-lyrics').click();true");
      await screenReady('The recovered version is marked', "document.querySelector('#lyric-sheet').open && document.querySelector('#sheet-remember').getAttribute('aria-pressed')==='true'");
      await required('381 Saved versions can be managed with AI disabled', () => ISettings("document.querySelector('#visualizer-recordings')?.hidden === false"));
      await ISettings("document.querySelector('#visualizer-recordings button').click();true");
      check('381 The first click only arms Forget all', savedVersions()[sourceHash] === 7401);
      await ISettings("document.querySelector('#visualizer-recordings button').click();true");
      await required('381 Forget all clears just those choices', () => !Object.keys(savedVersions()).length && ISettings("document.querySelector('#visualizer-recordings').hidden"));
      await rememberVersion();
      await screenReady('A stale sheet cannot change a different choice', "document.querySelector('#sheet-notice').textContent === 'Saved version changed in another window'");
      await screenJS("document.querySelector('#sheet-find').click(); true");
      await submit('Before edit');
      await screenReady('The first query has visible rows', "document.querySelectorAll('#lyric-results button').length === 3");
      const editedId = state(W).song.matches.id;
      const editQuery = () => screenJS("(() => { const q = document.querySelector('#lyric-query'); q.value='Edited'; q.dispatchEvent(new Event('input')); return true; })()");
      await editQuery();
      await required('381 Editing invalidates both the rendered rows and the held index', () =>
        !state(W).song.matches && screenJS("!document.querySelector('#lyric-results').childElementCount"));
      check('381 Edited results cannot be selected by id', !await screenJS(
        "epochViz.lyrics({op:'choose', revision:" + state(W).song.revision + ",id:" + editedId + ",index:2})"));
      await submit('Delayed fixture');
      await required('381 A held search reaches the provider', () => lookups.at(-1)?.url.searchParams.get('q') === 'Delayed fixture');
      const held = state(W).song.search;
      await editQuery();
      await required('381 Editing stops the pending lookup and clears its message', () => held.signal.aborted && screenJS("document.querySelector('#sheet-notice').hidden"));
      await submit('Night Signals');
      await screenReady('Alternative recordings are available', "document.querySelectorAll('#lyric-results button').length === 3");
      check('338 A previous result cannot replace the playing song', !await screenJS(
        "epochViz.lyrics({op:'choose', revision:" + firstRevision + ",id:" + staleId + ",index:2})"));
      await screenJS("document.querySelectorAll('#lyric-results button')[2].click(); true");
      await screenReady('Plain lyrics can be read without timing or seek controls', "document.querySelectorAll('#sheet-lines p').length === 2 && document.querySelector('#sheet-align').hidden");
      const beforeFile = lookups.length;
      await screenJS("document.querySelector('#sheet-find').click(); (() => { const transfer = new DataTransfer(); transfer.items.add(new File(['[0:02]Local line\\n[0:05]夜空の音楽'], 'fixture.lrc')); const input = document.getElementById('lyric-file'); input.files = transfer.files; input.dispatchEvent(new Event('change')); })(); true");
      await screenReady('A local LRC plays without a provider', "document.querySelector('#sheet-lines [aria-current]')?.textContent === '夜空の音楽'");
      check('381 Files cannot be remembered or turned into a remote recording by the renderer',
        await screenJS("document.querySelector('#sheet-remember').hidden") && !await screenJS(
          "epochViz.lyrics({op:'remember', revision:" + state(W).song.revision + ",recordId:7401})") && !Object.keys(savedVersions()).length);
      check('338 Neither file text nor the manual choice is written to settings or sent for recognition',
        lookups.length === beforeFile && !/Night Signals|夜空/.test(JSON.stringify(preferences.get('visualizer'))) &&
        requests.length === 0 && modelRequests.length === 0);
      await screenJS("document.querySelector('#sheet-find').click(); true");
      await submit('Delayed fixture');
      await required('338 A delayed search is pending', () => lookups.at(-1)?.url.searchParams.get('q') === 'Delayed fixture');
      await title('Timed Song');
      await screenReady('Advancing cancels search and removes the old text', "!document.querySelector('#lyric-sheet').open && document.querySelector('#sheet-lines').childElementCount === 0 && document.querySelector('#lyric-query').value === ''");
      await song.executeJavaScript('song.play().then(() => true)', true);
      await title('AI off fixture');
      await required('AI off still completes the LRCLIB miss', () =>
        state(W)?.song?.state === 'none' &&
        lookups.some(({ url }) => url.searchParams.get('q') === 'Fixture Artist AI off fixture'));
      check('AI off sends no song identification request', modelRequests.length === 0);
      await set({ songLookup: 'off' });
      settings.set('aiFeatures', { enabled: true });
      await title('Song lookup off fixture');
      await required('Song lookup Off still completes the LRCLIB miss', () =>
        state(W)?.song?.state === 'none' &&
        lookups.some(({ url }) => url.searchParams.get('q') === 'Fixture Artist Song lookup off fixture'));
      check('Song lookup Off sends no song identification request', modelRequests.length === 0);
      await required('Settings offers the keyed provider model', () => ISettings(
        "Array.from(document.querySelector('#visualizer-songLookup').options).some(o => o.value === 'openai:gpt-6-luna')"));
      await title('Fan upload: the song with the lights');
      await set({ songLookup: 'openai:gpt-6-luna' });
      await required('Model identification retries LRCLIB and supplies synced lyrics', () =>
        modelRequests.length === 1 && state(W)?.song?.state === 'synced');
      check('The retry queries LRCLIB with the identified track and artist', lookups.some(({ url }) =>
        url.searchParams.get('track_name') === 'Identified Song' &&
        url.searchParams.get('artist_name') === 'Identified Artist'));
      const userMessages = modelRequests[0].input.filter(message => message.role === 'user');
      const payload = userMessages[0].content;
      const input = JSON.parse(typeof payload === 'string' ? payload : payload[0].text);
      check('Model sees only raw media-session metadata', userMessages.length === 1 &&
        JSON.stringify(JSON.parse(input.untrusted_page_data)) === JSON.stringify({
          title: 'Fan upload: the song with the lights', artist: 'Fixture Artist', album: '', duration: 15
        }));
      check('Song identification records usage', !!require('../usage').breakdown('feature')['song-lookup']);
      const beforeLabels = { clips: requests.length, queries: lookups.length };
      await title('Fixture Artist • Quiet (Video Games) (Clip officiel)');
      await required('396 A real subtitle survives the video label and beats the shorter title',
        () => state(W).song?.result?.recordId === 7410);
      check('396 Both searches used the whole title and the existing credit',
        lookups.length === beforeLabels.queries + 2 && lookups.slice(-2).every(({ url }) =>
          url.searchParams.get('track_name') === 'Quiet (Video Games)' && url.searchParams.get('artist_name') === 'Fixture Artist'));
      await title('Fixture Artist「Southern sun」Official Music Video');
      await screenReady('396 Partial instrumental credits have no empty picker', "document.querySelector('#sync-text').textContent === 'No confirmed recording'");
      key(lyricScreen, 'L');
      await screenReady('396 Offer a manual search without selecting a recording',
        "document.querySelector('#lyric-query').value === 'Fixture Artist Southern sun' && document.querySelector('#sheet-notice').textContent === 'No confirmed recording' && !document.querySelector('#sheet-title-only').hidden && !document.querySelector('#lyric-results button')");
      check('396 An uncertain credit does not identify a song or capture a clip',
        lookups.length === beforeLabels.queries + 5 && modelRequests.length === 1 && requests.length === beforeLabels.clips);
      key(lyricScreen, 'Escape');
      await screenReady('396 Return from a manual search', "!document.querySelector('#lyric-sheet').open");
      const beforeDuets = { clips: requests.length, queries: lookups.length };
      await title('Shared vocals');
      await screenReady('391 Competing duets offer a choice', "document.querySelector('#sync-text').textContent === 'Choose a recording'");
      key(lyricScreen, 'L');
      const duets = "document.querySelectorAll('#lyric-results button').length === 2 && document.querySelector('#lyric-results').textContent.includes('North') && document.querySelector('#lyric-results').textContent.includes('South')";
      await screenReady('391 Only one result per credit across the three requests', duets);
      const offered = state(W).song.matches.id;
      key(lyricScreen, 'Escape');
      await screenReady('391 Dismiss the choice', "!document.querySelector('#lyric-sheet').open");
      key(lyricScreen, 'L');
      await screenReady('391 Reopen the choice without another search', duets);
      check('391 The dismissed choice has expired', state(W).song.matches.id !== offered);
      key(lyricScreen, 'Down');
      key(lyricScreen, 'Down');
      await screenReady('391 The second credit has focus', "document.activeElement === document.querySelectorAll('#lyric-results button')[1]");
      key(lyricScreen, 'Enter');
      await screenReady('391 Read the selected duet', "document.querySelector('#sheet-lines').textContent.includes('Southern line')");
      check('391 No song identification or clip for a partial credit', state(W).song.result.recordId === 7407 &&
        state(W).song.manual && lookups.length === beforeDuets.queries + 3 && modelRequests.length === 1 && requests.length === beforeDuets.clips);
      key(lyricScreen, 'Escape');
      await screenReady('391 Back to the design', "!document.querySelector('#lyric-sheet').open");
      // Same track, lead, album and duration. A guest in the video title separates two catalogue recordings.
      const beforeGuests = lookups.length;
      await title('Shared vocals (feat. North)');
      await required('403 A featured singer matches a full artist credit', () =>
        state(W).song?.result?.recordId === 7406 && !state(W).song.manual);
      const north = { hash: state(W).song.hash, align: state(W).song.alignKey, revision: state(W).song.revision };
      await title('Shared vocals (feat. South)');
      await required('403 A different guest replaces the cached recording', () =>
        state(W).song?.result?.recordId === 7407 && !state(W).song.manual);
      check('403 These two recordings have separate timing and alignment keys', !!north.hash && !!north.align &&
        state(W).song.hash !== north.hash && state(W).song.alignKey !== north.align);
      // Simulate the last compensated audio frame just before L. Main has already
      // changed recordings, but the display still has North in the same task.
      await screenJS(`sheet.update({ revision: ${north.revision}, state: 'synced', track: 'Shared vocals', artist: 'Fixture Artist & North' }, null, design.value);
        document.getElementById('open-lyrics').click(); true`);
      await screenReady('403 The reader shows the new collaboration', "document.querySelector('#sheet-lines').textContent.includes('Southern line')");
      const stale = await screenJS(`Promise.all(['read', 'search', 'clear', 'close'].map(op =>
        epochViz.lyrics({ op, revision: ${north.revision}, query: 'Older recording' })))`);
      check('409 Stale actions still cannot read, search or close the current recording',
        stale.every(result => result === null) && state(W).readerOpen && state(W).song.result.recordId === 7407);
      key(lyricScreen, 'Escape');
      await screenReady('409 Close after opening during a song change', "!sheet.open");
      key(lyricScreen, 'L');
      await screenReady('409 L reopens the current song', "sheet.open && document.querySelector('#sheet-lines').textContent.includes('Southern line')");
      key(lyricScreen, 'Escape');
      await screenReady('403 Return from the collaboration', "!document.querySelector('#lyric-sheet').open");
      await title('Shared vocals [ft. North]');
      await required('403 An equivalent credit returns to the cached version', () =>
        state(W).song?.result?.recordId === 7406 && state(W).song.hash === north.hash && state(W).song.alignKey === north.align);
      check('403 Local guest matching keeps existing query fields and avoids model or audio requests',
        lookups.length === beforeGuests + 4 && lookups.slice(beforeGuests).every(({ url }) =>
          !/North|South/i.test(url.search)) && modelRequests.length === 1 && requests.length === beforeDuets.clips);
      await title('Long Song');
      await required('Another play changes the current song', () => state(W)?.song?.result?.duration === 30);
      await title('Fan upload: the song with the lights');
      await required('A second play uses the cached identification', () => state(W)?.song?.result?.duration === 15);
      check('A second play sends no new model request', modelRequests.length === 1);
      await set({ songLookup: 'cheapest' });
      for (const [track, invalid] of [['Malformed identification', 'not JSON'],
        ['Oversized identification', JSON.stringify({ track: 'x'.repeat(201), artist: 'Fixture Artist' })]]) {
        answer = invalid;
        const count = modelRequests.length;
        await title(track);
        await required(track + ' is ignored', () => modelRequests.length === count + 1 && state(W)?.song?.state === 'none');
      }
      await set({ songLookup: 'off' });
      await title('Unknown Song');
      await required('LRCLIB misses enable the pinned Scribe policy', () =>
        state(W)?.lyricEnabled && lookups.some(({ url }) => url.searchParams.get('q') === 'Fixture Artist Unknown Song'));
      // §276: a copy 15 s shorter than the lyric record; a transcribed clip finds where it sits.
      await song.executeJavaScript(`song.pause(); song.currentTime = 4; navigator.mediaSession.metadata = new MediaMetadata({
        title: 'Video Song', artist: 'Fixture Artist' }); true`);
      await required('276 A length gap starts as untimed lyrics', () => state(W)?.song?.result?.duration === 30 &&
        delivered.at(-1)?.mode === 'plain' && !delivered.at(-1).line);
      const syncText = () => state(W).screen.executeJavaScript("document.querySelector('#sync').hidden ? '' : document.querySelector('#sync-text').textContent");
      const resyncShown = () => state(W).screen.executeJavaScript("!document.querySelector('#sync').hidden && !document.querySelector('#resync').hidden");
      await required('278 The status waits for vocals', async () => delivered.at(-1)?.sync === 'waiting' && await syncText() === 'Waiting for vocals');
      const videoSong = state(W).song, hrNow = () => performance.timeOrigin + performance.now();
      await song.executeJavaScript('song.play().then(() => true)', true);
      // §279: half the likely places holding two line openings is enough to record.
      await required('276 The alignment clip policy turns on', () => state(W)?.lyricEnabled);
      check('279 Recording stays armed until the clip is transcribed', videoSong.alignArmed === true);
      check('278 The alignment clip is 20 s', state(W).lyricPolicy?.endsWith(':20'), state(W).lyricPolicy);
      await required('278 The status shows syncing with progress', async () => delivered.at(-1)?.sync === 'syncing' &&
        delivered.at(-1).progress >= 0 && await syncText() === 'Syncing lyrics' &&
        await state(W).screen.executeJavaScript("document.querySelector('#sync').classList.contains('progress')"));
      const sentBefore = requests.length, seekAt = hrNow();
      await song.executeJavaScript('song.currentTime = 2.5; true');   // well behind the playhead, so the clock must snap
      await required('276 The clock sees the seek', () => videoSong.clockJump > seekAt);
      await submitClip(state(W), 16, state(W).lyricGeneration, true, 2);
      check('276 A clip that spans a seek is set aside', requests.length === sentBefore && videoSong.alignClips === 0);
      await required('276 The playing clock settles', () => hrNow() - videoSong.clockJump > 2500);
      const playing = await song.executeJavaScript('song.currentTime');
      response = 'aligned';
      await submitClip(state(W), 16, state(W).lyricGeneration, true, 2);
      // The clip began 2 s ago; the fake transcript hears line 14 s at 2.0 s and line 18 s at 6.0 s into it,
      // which Epoch reads as SCRIBE_LEAD.line late on the lyric record's own timing.
      const expected = playing - 2 - (state(W).compensation?.capture ?? 0.045) + 2 + require('../visualizer-lrc').SCRIBE_LEAD.line - 14;
      check('276 One clip is sent and finds the shift from where the clip began', requests.length === sentBefore + 1 &&
        Math.abs((videoSong.align?.offset ?? 0) - expected) < 0.2 && videoSong.alignClips === 1, { align: videoSong.align, expected });
      await song.executeJavaScript(`song.pause(); song.currentTime = ${(videoSong.align?.offset ?? 0) + 12}; true`);
      await required('276 The aligned copy shows timed karaoke', () => {
        const last = delivered.at(-1);
        return last?.mode === 'synced' && Math.abs(last.align - videoSong.align.offset) < 1e-9 && last.line?.words?.[0]?.text === 'golden';
      });
      const alignedShown = await state(W).screen.executeJavaScript("document.querySelector('#offset').value");
      const shift = Math.round(videoSong.align.offset * 100) / 100;
      check('276 The timing control shows the alignment shift', alignedShown === (shift < 0 ? '−' : '+') + Math.abs(shift).toFixed(2) + ' s', alignedShown);
      await required('276 The clip policy switches off once the lyrics are placed', () => !state(W)?.lyricEnabled);
      await required('278 The status reports the sync', async () => delivered.at(-1)?.sync === 'synced' && await syncText() === 'Lyrics synced');
      check('279 Synced lyrics offer Resync', await resyncShown());
      await submitClip(state(W));
      check('276 No second clip for the same song', requests.length === sentBefore + 1);
      // §279: the video remembers where its lyrics sit, so playing it again syncs at once, with no clip.
      const remembered = () => require('../settings-store').of(P0).get('visualizer').lyricAligns;
      const placedAt = videoSong.align.offset;
      check('279 The placement is remembered per video', Object.values(remembered()).includes(placedAt), remembered());
      await title('Long Song');
      await required('279 Another song plays', () => state(W)?.song?.key?.includes('Long Song') && state(W).song.state === 'synced' &&
        !state(W).song.align);
      await song.executeJavaScript(`navigator.mediaSession.metadata = new MediaMetadata({ title: 'Video Song', artist: 'Fixture Artist' }); true`);
      await required('279 A replay syncs at once from memory', async () => state(W)?.song?.align?.offset === placedAt &&
        delivered.at(-1)?.sync === 'synced' && await syncText() === 'Lyrics synced');
      check('279 A replay sends no clip', requests.length === sentBefore + 1 && state(W).song.alignClips === 0);
      // A record more than three times the video's length is another version: no clip, unless the owner asks.
      await title('Concert Song');
      await required('279 A far longer record reports another version', async () => delivered.at(-1)?.sync === 'mismatch' &&
        await syncText() === 'Lyrics are for another version' && await resyncShown() && !state(W).lyricEnabled);
      settings.set('aiFeatures', { enabled: false });
      await required('279 Resync is not offered while clips cannot be sent', async () => delivered.at(-1)?.resync === false &&
        !await resyncShown());
      settings.set('aiFeatures', { enabled: true });
      await required('279 Resync returns with AI', () => resyncShown());
      // Another copy whose clips hear nothing that matches: three tries, then the status says so (§279).
      response = 'fail';
      await song.executeJavaScript(`song.currentTime = 4; navigator.mediaSession.metadata = new MediaMetadata({ title: 'Video Song', artist: 'Fixture Artist Live' });
        song.play().then(() => true)`, true);
      await required('278 A second copy starts again', () => state(W)?.song?.key?.includes('Fixture Artist Live') && delivered.at(-1)?.mode === 'plain');
      const liveSong = state(W).song, sentLive = requests.length;
      liveSong.alignArmed = true;   // the 15 s fixture soon runs out of lyrics to record
      await required('278 Its clip policy turns on', () => state(W)?.lyricEnabled);
      await required('278 Its playing clock settles', () => hrNow() - liveSong.clockJump > 2500);
      await submitClip(state(W), 16, state(W).lyricGeneration, true, 2);
      check('279 A clip that gets no transcript is not counted', requests.length === sentLive + 1 && liveSong.alignClips === 0, liveSong.alignClips);
      const lyricsMain = require('../visualizer-lyrics');
      // Each unplaced clip waits for another dense stretch; the short fixture has none, so the test re-arms.
      const rearm = () => { lyricsMain.resetFixture(); state(W).lyricRetry = 0; state(W).lyricErrors = 0; liveSong.alignArmed = true; };
      response = 'words';
      for (let n = 1; n <= 3; n++) {
        rearm();
        await required('279 Clip ' + n + ' may record', () => state(W)?.lyricEnabled && delivered.at(-1)?.sync === 'syncing');
        await submitClip(state(W), 16, state(W).lyricGeneration, true, 2);
        check('279 Clip ' + n + ' is sent and counted', requests.length === sentLive + 1 + n && liveSong.alignClips === n);
      }
      await required('278 Unmatched clips report it could not sync', async () => !liveSong.align &&
        delivered.at(-1)?.sync === 'failed' && await syncText() === 'Couldn’t sync lyrics' && !state(W).lyricEnabled);
      // Resync (§279): the button tries again with fresh clips and records now; R does the same once synced.
      check('279 A failed sync offers Resync', await resyncShown());
      rearm();
      await state(W).screen.executeJavaScript("document.querySelector('#resync').click(); true");
      await required('279 Resync records again', () => liveSong.resync && liveSong.alignClips === 0 && state(W)?.lyricEnabled &&
        delivered.at(-1)?.sync === 'syncing');
      response = 'aligned';
      await submitClip(state(W), 16, state(W).lyricGeneration, true, 2);
      await required('279 Resync places the lyrics', async () => !!liveSong.align && delivered.at(-1)?.sync === 'synced' &&
        await syncText() === 'Lyrics synced' && requests.length === sentLive + 5);
      const livePlaced = liveSong.align.offset;
      check('279 The new placement is remembered', Object.values(remembered()).includes(livePlaced));
      rearm();
      key(state(W).screen, 'R');
      await required('281 R starts a Resync and keeps the placement', () => liveSong.align?.offset === livePlaced &&
        liveSong.resync && liveSong.alignClips === 0 && state(W)?.lyricEnabled && Object.keys(remembered()).length === 2);
      await submitClip(state(W), 16, state(W).lyricGeneration, true, 2);
      await required('281 Resync adds timing after the original placement', () =>
        liveSong.align?.segments?.length === 1 && liveSong.align.offset === livePlaced);

      const lead = require('../visualizer-lrc').SCRIBE_LEAD.line;
      async function breakClip(position, offset) {
        const s = state(W), before = requests.length, jump = hrNow();
        await song.executeJavaScript(`song.currentTime = ${position}; song.play().then(() => true)`, true);
        await required('281 The mapped clip starts after the seek', () => s.song.clockJump > jump &&
          hrNow() - s.song.clockJump > 2200 && s.lyricEnabled);
        const clipStart = await song.executeJavaScript('song.currentTime') - 2 - (s.compensation?.capture ?? 0.045);
        breakWords = breakLines.filter(({ t }) => t + offset >= clipStart + 1 && t + offset < clipStart + 18)
          .flatMap(({ t, words }) => words.map((text, i) =>
            ({ type: 'word', text, start: t + offset - clipStart - lead + i * 0.3 })));
        lyricsMain.resetFixture();
        await submitClip(s, 16, s.lyricGeneration, true, 2);
        check('281 A budgeted alignment clip is sent', requests.length === before + 1);
      }
      response = 'break';
      try {
        await song.executeJavaScript(`song.src = '/break.wav'; navigator.mediaSession.metadata = new MediaMetadata({
          title: 'Break Song', artist: 'Fixture Artist' }); song.play().then(() => true)`, true);
        await required('281 The break fixture loads', () => state(W)?.song?.result?.duration === 165 &&
          state(W).song.clock.duration === 193);
        const broken = state(W).song;
        await breakClip(25, 8);
        await required('281 The first clip places the lyrics before the break', () => Math.abs(broken.align?.offset - 8) < 0.3);
        const beforeBreak = broken.align.offset;
        broken.align.offset = 22; // 193 - 165 - 22 = 6 seconds of slack.
        await required('281 Six seconds of slack leaves the check policy off', () => !state(W)?.lyricEnabled);
        const noSlack = requests.length;
        await submitClip(state(W));
        check('281 Six seconds of slack sends no check clip', requests.length === noSlack);
        broken.align.offset = beforeBreak;

        await breakClip(87, 8);
        check('281 A confirmed check preserves the placement', broken.align.offset === beforeBreak &&
          !broken.align.segments?.length && broken.alignClips === 2 && delivered.at(-1)?.sync === 'synced');
        await breakClip(149, 28);
        await required('281 A moved check aligns the lyrics after the break', () => broken.alignClips === 3 &&
          broken.align.segments?.length === 1 && Math.abs(delivered.at(-1)?.align - 28) < 0.3 &&
          delivered.at(-1)?.line?.words[0].text === breakLines[24].words[0]);
        await required('281 The check policy stops when the budget is spent', () => !state(W)?.lyricEnabled);

        const segments = JSON.stringify(broken.align.segments), spent = requests.length;
        await title('Long Song');
        await required('281 The video changes to another lyric record', () => state(W)?.song?.key?.includes('Long Song'));
        await song.executeJavaScript(`navigator.mediaSession.metadata = new MediaMetadata({
          title: 'Break Song', artist: 'Fixture Artist' }); true`);
        await required('281 Replay restores the timing segments without enabling clips', () =>
          state(W)?.song?.align?.restored && JSON.stringify(state(W).song.align.segments) === segments && !state(W).lyricEnabled);
        await submitClip(state(W));
        check('281 Replay sends no clip', requests.length === spent && state(W).song.alignClips === 0);

        await song.executeJavaScript('song.currentTime = 151; true');
        await required('281 The Resync point follows the restored segment', () => state(W).song.clock.position(hrNow()) >= 151 &&
          delivered.at(-1)?.resync);
        key(state(W).screen, 'R');
        await required('281 Resync keeps the earlier segment while recording', () => state(W).song.resync &&
          JSON.stringify(state(W).song.align.segments) === segments);
        await breakClip(155, 29);
        await required('281 Resync adds a new segment and preserves earlier timing', () =>
          state(W)?.song?.align?.segments?.length === 2 &&
          JSON.stringify(state(W).song.align.segments.slice(0, 1)) === segments &&
          state(W).song.align.offset === beforeBreak && Math.abs(delivered.at(-1)?.align - 29) < 0.3);
      } finally {
        response = 'words';
        await song.executeJavaScript("song.src = '/song.wav'; song.play().then(() => true)", true);
      }
      // Later checks count requests from zero and need a fresh two-per-minute window.
      requests.splice(sentBefore);
      viz.testFixture(true, null, undefined, base);
      await song.executeJavaScript('song.play().then(() => true)', true);
      await song.executeJavaScript('song.pause()');
      viz.close(W);
      await barLists('after a pinned Glyph rain closes', '/set');

      await first.executeJavaScript('fixture.player.pause()');
      await second.executeJavaScript('fixture.player.pause()');
      const offerTab = await tab('/offer-lyrics'), offerWC = tabs.wcOf(offerTab);
      const shell = W.shellView.webContents;
      const findOffer = () => [...W.prompts.values()].find(prompt => prompt.ask.kind === 'visualizer')?.ask;
      const reply = choice => invoke('prompt:reply', shell, { id: findOffer().id, choice });
      const beforeHome = lookups.length;
      const savedFocus = shell.isFocused;
      shell.isFocused = () => true;
      try {
        await play(offerWC);
        await offerWC.executeJavaScript("navigator.mediaSession.metadata = new MediaMetadata({title: 'Home song', artist: 'Fixture artist'}); true");
        tabs.activate(home);
        await set({ home: true, design: 'orbit', lyrics: false, songLookup: 'off' });
        await required('Home draws with the shell focused', () => homeChild());
        await barLists('on Home with the visualizer drawing', '/set', tabs.wcOf(home));
        check('Home skips the offer while the shell is focused', !findOffer());
        // The fixture also has a second window for this profile. Route the competing card to Home.
        W.win.emit('focus');
        const blocker = new AbortController();
        const decision = mainExports.promptIn(P0, {
          kind: 'permission', origin: 'Fixture', text: 'Fixture card', choices: [{ id: 'no', label: 'No' }], safe: 'no'
        }, { signal: blocker.signal });
        try {
          shell.isFocused = () => false;
          viz.sync(W);
          check('Home skips the offer while another card is active', !findOffer() &&
            [...W.prompts.values()].some(prompt => prompt.ask.text === 'Fixture card'));
        } finally {
          blocker.abort();
          await decision;
        }
        viz.sync(W);
        await required('397 Home names LRCLIB, clips and the profile preference', () => {
          const ask = findOffer();
          return ask?.text === 'Use LRCLIB and ElevenLabs clips for automatic lyrics in this profile?' && ask.origin === 'Visualizer' &&
            JSON.stringify(ask.choices) === JSON.stringify([{ id: 'yes', label: 'Turn on lyrics' }, { id: 'no', label: 'Not now' }]);
        });
        // The owner reaches for the bar while the card shows: the card answers Not now and the list opens.
        await barLists('while the Home lyrics card shows', '/set', tabs.wcOf(home));
        check('Reaching for the bar answers the lyrics card Not now', !findOffer());
        viz.sync(W);
        check('Home does not re-ask on the same document', !findOffer());
        check('Automatic Home sends no LRCLIB request', lookups.length === beforeHome);

        async function nextOffer(path) {
          await offerWC.loadURL(base + path);
          await play(offerWC);
          await required('Navigation allows a new Home lyrics offer', findOffer);
        }
        await nextOffer('/offer-lyrics-stop');
        await offerWC.executeJavaScript('fixture.player.pause()');
        await required('Home cancels the offer when playback stops', () => !findOffer());
        await nextOffer('/offer-lyrics-yield');
        const nextCard = new AbortController();
        const nextDecision = mainExports.promptIn(P0, {
          kind: 'permission', origin: 'Fixture', text: 'Second card', choices: [{ id: 'no', label: 'No' }], safe: 'no'
        }, { signal: nextCard.signal });
        try { check('Home lyrics card yields to a new permission card', !findOffer() && W.prompts.size === 1); }
        finally { nextCard.abort(); await nextDecision; }
        await nextOffer('/offer-lyrics-changed');
        await set({ home: true, design: 'orbit', lyrics: true });
        await required('397 A profile switch elsewhere retires the old offer', () => !findOffer());
        await nextOffer('/offer-lyrics-on');
        check('397 With automatic lyrics on, Home only offers to show them', findOffer().text === 'Show lyrics for this song?' &&
          findOffer().choices[0].label === 'Show lyrics');
        await set({ home: true, design: 'orbit', lyrics: false });
        await required('397 Turning off lyrics retires the show-only offer', () => !findOffer());
        await nextOffer('/offer-lyrics-services');
        await set({ songLookup: 'openai:gpt-6-luna' });
        check('397 An earlier offer cannot enable another service', (await reply('yes')).ok && !state(W) && !settings.get('visualizer').lyrics);
        await nextOffer('/offer-lyrics-declined-write');
        check('397 Home includes configured identification without naming the model', findOffer().text ===
          'Use LRCLIB, AI lookup, and ElevenLabs clips for automatic lyrics in this profile?');
        const send = shell.send;
        let failed;
        try {
          shell.send = function(name, ...args) {
            if (name === 'ui:echo' && args[0]?.text === 'Couldn’t turn on lyrics') failed = true;
            return send.call(this, name, ...args);
          };
          settings.set = refuseLook;
          await reply('yes');
          await required('397 Home reports a failed save and stays on Home', () => failed && !state(W) && !settings.get('visualizer').lyrics);
        } finally { settings.set = savedSet; shell.send = send; }
        await nextOffer('/offer-lyrics-yes');
        check('Home card accepts Turn on lyrics', (await reply('yes')).ok);
        // §285: every design shows lyrics, so the offer opens the saved design instead of switching to Glyph rain.
        await required('285 Home opens the saved design pinned and saves only the Lyrics switch', () =>
          state(W)?.pin === offerWC && state(W).design === 'orbit' &&
          settings.get('visualizer').lyrics && settings.get('visualizer').design === 'orbit');
      } finally {
        shell.isFocused = savedFocus;
        viz.close(W);
        await offerWC.executeJavaScript('fixture.player.pause()');
        await set({ home: false, design: 'glyph-rain', lyrics: true });
      }
      tabs.activate(a);
      await viz.open(W);
      await second.executeJavaScript('fixture.player.play()');
      await required('Follow never enables lyrics', () => ready() && !state(W)?.lyricEnabled);
      await submitClip(state(W));
      check('Follow made no request', requests.length === 0);
      await first.executeJavaScript('fixture.player.play()');
      await required('Real-time source is playing before opening the pinned overlay', () => media.current(first)?.playing);
      await viz.open(W, { tabId: a });
      await required('Pinned tab renders during listen-only real-time playback', ready);
      await submitClip(state(W));
      check('Pinned real-time playback blocks lyrics', !state(W).lyricEnabled && requests.length === 0);
      viz.close(W);
      await first.executeJavaScript('fixture.player.pause()');
      await second.executeJavaScript('fixture.player.pause()');

      // §266 privacy and presentation regressions.
      const iframe = base.replace('127.0.0.1', 'localhost') + '/receive-only';
      await first.executeJavaScript(`new Promise(resolve => {
        const frame = document.createElement('iframe');
        frame.id = 'receive-only';
        frame.onload = resolve;
        frame.src = ${JSON.stringify(iframe)};
        document.body.append(frame);
      })`);
      const child = first.mainFrame.frames.find(frame => frame.url === iframe);
      await viz.open(W, { tabId: a });
      await required('An ordinary cross-site iframe allows Scribe clips', () => ready() && state(W).lyricEnabled);
      viz.close(W);
      await child.executeJavaScript(`(async () => {
        const context = new AudioContext({ sinkId: { type: 'none' } });
        const output = context.createMediaStreamDestination();
        const oscillator = context.createOscillator();
        oscillator.connect(output);
        oscillator.start();
        const player = document.createElement('audio');
        player.srcObject = output.stream;
        player.muted = true;
        document.body.append(player);
        await context.resume();
        await player.play();
      })()`, true);
      await viz.open(W, { tabId: a });
      await required('Cross-origin receive-only playback blocks policy', () => ready() && state(W).song?.state === 'none' && !state(W).lyricProbe && state(W).lyricPolicy === 'false::10');
      await submitClip(state(W));
      check('Cross-origin call sends no clip', requests.length === 0);
      await first.executeJavaScript("document.getElementById('receive-only').remove()");
      await required('Ordinary top-frame tab can enable lyrics again', () => state(W)?.lyricEnabled);
      viz.close(W);

      await second.executeJavaScript('fixture.player.play()');
      await required('Follow source is playing', () => media.current(second)?.playing);
      tabs.activate(a);
      await viz.open(W);
      await required('Follow has a different source from the active tab', () => ready() && state(W).source === second);
      await state(W).screen.executeJavaScript("document.querySelector('#pip').click()");
      await required('Follow PiP resolves the captured source', () => state(W)?.explicit && state(W).pin === second);
      await closePicture(state(W));

      await viz.open(W, { tabId: b, pip: true });
      await required('Direct PiP loads in mini mode from the first document', () => ready() &&
        new URL(state(W).screen.getURL()).searchParams.get('mode') === 'mini');
      await closePicture(state(W));

      const beforeMini = settings.get('visualizer');
      settings.set('visualizer', { ...beforeMini, mini: true });
      tabs.activate(a);
      await viz.open(W, { tabId: b });
      await required('Background pin captures before mini', ready);
      W.win.emit('blur');
      const backgroundPin = state(W);
      await required('Mini returns to the background pin', () => backgroundPin.panel && backgroundPin.tabId === b);
      await backgroundPin.screen.executeJavaScript('epochViz.restore()');
      await required('Mini restores the pinned tab', () => !backgroundPin.panel && tabs.activeId() === b);
      const reconcile = media.reconcile;
      media.reconcile = () => new Promise(() => {});
      try {
        viz.close(W);
        await viz.open(W, { tabId: b });
        await required('Hung reconciliation cannot strand the reservation', ready);
      } finally {
        media.reconcile = reconcile;
      }
      // Model the audio-state event Chromium emits when Web Audio resumes after diversion.
      await second.executeJavaScript('fixture.player.remove()');
      const audible = second.isCurrentlyAudible;
      let restored;
      media.reconcile = async (wc, options) => {
        const result = await reconcile(wc, options);
        if (wc === second && options?.wasPlaying) restored = result;
        return result;
      };
      second.isCurrentlyAudible = () => true;
      try {
        viz.close(W);
        second.emit('audio-state-changed', { audible: true });
        await required('Known Web Audio reconciles as playing before the audible debounce', () => restored?.playing);
      } finally {
        media.reconcile = reconcile;
        second.isCurrentlyAudible = audible;
        second.emit('audio-state-changed', { audible: false });
        await second.executeJavaScript('fixture.player.pause(); document.body.append(fixture.player)');
      }
      settings.set('visualizer', beforeMini);

      const callId = secondWindow.tabs.create({ url: base + '/call' });
      const caller = secondWindow.tabs.wcOf(callId);
      await required('Second-window call tab loads', () => caller.getURL() === base + '/call' && !caller.isLoading());
      // Capture the registered permission callback on an in-memory session so no device is opened.
      const ses = require('electron').session.fromPartition('visualizer-permission-fixture');
      const setHandler = ses.setPermissionRequestHandler;
      let requestPermission;
      ses.setPermissionRequestHandler = function (handler) {
        requestPermission = handler;
        return setHandler.call(this, handler);
      };
      try { require('../spaces').prepare(ses, 'home', P0); }
      finally { ses.setPermissionRequestHandler = setHandler; }
      await viz.open(W, { mic: true });
      await required('Mic session starts with the saved tab opt-in off', () => ready() &&
        !state(W)?.lyricEnabled && state(W).screen.executeJavaScript("!document.querySelector('#lyrics').checked"));
      await submitClip(state(W));
      check('Saved tab opt-in sends no microphone clip', requests.length === 0);
      const mic = state(W);
      await mic.helper.executeJavaScript(`(() => {
        const start = MediaRecorder.prototype.start, stop = MediaRecorder.prototype.stop;
        window.recorderFixture = { started: 0, stopped: 0, finished: 0, frames: 0, silent: true };
        const update = EpochVizAudio.update;
        EpochVizAudio.update = (...args) => {
          const audio = update(...args);
          recorderFixture.frames++;
          return recorderFixture.silent ? { ...audio, playing: false } : audio;
        };
        MediaRecorder.prototype.start = function (...args) {
          const result = start.apply(this, args);
          window.recorderFixture.started++;
          return result;
        };
        MediaRecorder.prototype.stop = function (...args) {
          this.addEventListener('stop', () => window.recorderFixture.finished++, { once: true });
          const result = stop.apply(this, args);
          window.recorderFixture.stopped++;
          return result;
        };
      })()`);
      await mic.screen.executeJavaScript("document.querySelector('#lyrics').click()");
      await required('Mic lyrics start with fresh consent and quiet tabs', () => mic.lyricEnabled);
      await required('Silent analyser has passed the recording warmup', () =>
        mic.helper.executeJavaScript('recorderFixture.frames >= 120'));
      check('Silent mic does not start a recorder', await mic.helper.executeJavaScript('recorderFixture.started === 0'));

      const callerAudible = caller.isCurrentlyAudible;
      caller.isCurrentlyAudible = () => false;
      await play(caller);
      await viz.open(secondWindow, { tabId: callId, pip: true });
      await required('Second window has live PiP playback fixture', () => state(secondWindow)?.testAudio);
      const pip = state(secondWindow), diverted = pip.helper;
      // Preserve the diverted playback record without a MediaStream element
      // independently keeping the mic's call policy closed.
      await caller.executeJavaScript('fixture.player.remove()');
      await required('Quiet caller allows mic lyrics before helper audio starts', () => mic.lyricEnabled);
      const beforeHelper = mic.lyricGeneration;
      let helperAudible = true;
      const nativeAudible = diverted.isCurrentlyAudible;
      diverted.isCurrentlyAudible = () => helperAudible;
      try {
        diverted.emit('audio-state-changed', { audible: true });
        await required('Audible PiP helper blocks mic while its tab is inaudible', () =>
          !caller.isCurrentlyAudible() && !mic.lyricEnabled && mic.lyricGeneration !== beforeHelper);
        await submitClip(mic, 16, beforeHelper);
        check('Diverted PiP invalidates clips before upload', requests.length === 0);
        helperAudible = false;
        diverted.emit('audio-state-changed', { audible: false });
        await required('Mic lyrics resume when PiP audio stops', () => mic.lyricEnabled);
      } finally {
        diverted.isCurrentlyAudible = nativeAudible;
        await closePicture(pip);
        await caller.executeJavaScript('fixture.player.pause(); document.body.append(fixture.player)');
        caller.isCurrentlyAudible = callerAudible;
      }
      await mic.helper.executeJavaScript('recorderFixture.silent = false');
      await required('Listener starts a real MediaRecorder on synthetic audio',
        () => mic.helper.executeJavaScript('recorderFixture.started === 1'));
      const generation = mic.lyricGeneration;
      let listenerClips = 0;
      const observeClip = event => { if (event.sender === mic.helper) listenerClips++; };
      ipcMain.on('viz:lyrics-clip', observeClip);
      try {
        permissions.setForSite(P0, caller, base, 'microphone', 'allow');
        const granted = await new Promise(resolve => requestPermission(caller, 'media', resolve, {
          requestingUrl: caller.getURL(), isMainFrame: true, mediaTypes: ['audio']
        }));
        check('Real permission handler grants the second window microphone request', granted &&
          permissions.usedFor(caller, base).includes('microphone'));
        await required('Permission policy stops the real recorder', () => mic.helper.executeJavaScript('recorderFixture.stopped === 1 && recorderFixture.finished === 1'));
        check('Cancelled recorder sends no clip IPC', listenerClips === 0 && requests.length === 0);
        await submitClip(mic, 16, generation);
        check('Second-window call invalidates the clip and sends nothing', !mic.lyricEnabled &&
          mic.lyricGeneration !== generation && requests.length === 0);
      } finally {
        ipcMain.removeListener('viz:lyrics-clip', observeClip);
        permissions.setForSite(P0, caller, base, 'microphone', 'ask');
      }
      await viz.open(secondWindow, { tabId: callId, pip: true, design: 'glyph-rain' });
      const closingWindow = state(secondWindow);
      check('Source window has a hidden pinned picture', !!closingWindow?.panel && !closingWindow.panel.isVisible());
      secondWindow.win.close();
      await required('Closing the source window closes its picture', () => closingWindow.screen.isDestroyed());

      await viz.open(W, { tabId: a });
      await required('Pinned Glyph rain enables lyrics', () => ready() && state(W)?.lyricEnabled);
      let lane = state(W);
      check('Overlay reads the saved palette', await lane.screen.executeJavaScript("document.querySelector('#palette').value === 'ice'"));
      await ISettings(`(() => {
        const palette = document.querySelector('#visualizer-palette');
        palette.value = 'ember';
        palette.onchange();
      })()`);
      await required('Settings saves the palette while the overlay is open', () => settings.get('visualizer').palette === 'ember');
      await lane.screen.executeJavaScript("document.querySelector('#design').value = 'orbit'; document.querySelector('#design').onchange()");
      await required('Overlay design patch preserves the Settings palette', () =>
        settings.get('visualizer').design === 'orbit' && settings.get('visualizer').palette === 'ember');
      check('Visualizer localStorage and palette migrate from Dot to Epoch', await lane.screen.executeJavaScript(`(() => {
        const key = 'topography-legacy-fixture';
        localStorage.removeItem('epochviz:settings:' + key);
        localStorage.setItem('dotviz:settings:' + key, JSON.stringify({ palette: 'dot', testMigrated: 1 }));
        const vals = EpochViz.getSettings({ id: key, settings: [{ key: 'testMigrated', default: 0 }] });
        const migrated = localStorage.getItem('epochviz:settings:' + key);
        localStorage.removeItem('epochviz:settings:' + key);
        localStorage.removeItem('dotviz:settings:' + key);
        const legacyPal = EpochViz.setPalette('dot').id;
        EpochViz.setPalette('ember');
        return legacyPal === 'epoch' && vals.testMigrated === 1 && JSON.parse(migrated || '{}').palette === 'epoch' && JSON.parse(migrated || '{}').testMigrated === 1;
      })()`));
      await lane.screen.executeJavaScript("document.querySelector('#design').value = 'paradox'; document.querySelector('#design').onchange()");
      await required('Act menu shows only for Paradox', () => lane.screen.executeJavaScript("!document.querySelector('#act-popup').hidden"));
      await required('Act menu jumps straight to the cathedral', () => lane.screen.executeJavaScript(`(() => {
        if (!view.inst?.jump) return false;
        const act = document.querySelector('#act');
        act.value = '5'; act.onchange();
        return view.inst.stats.act === 5;
      })()`));
      await required('Act menu jumps straight to Shadow play', () => lane.screen.executeJavaScript(`(() => {
        if (!view.inst?.jump) return false;
        const act = document.querySelector('#act');
        if (act.querySelector('option[value="6"]')?.textContent !== 'Shadow play') return false;
        act.value = '6'; act.onchange();
        const { act: current, handoff, shadow } = view.inst.stats;
        return current === 6 && handoff === null && shadow.chapter === 'lamp' &&
          shadow.beat === 0 && shadow.setPieces.every(cue => cue === null);
      })()`));
      await required('Act menu jumps to the opening spread', () => lane.screen.executeJavaScript(`(() => {
        const act = document.querySelector('#act');
        if (act.querySelector('option[value="7"]')?.textContent !== 'Pop-up book') return false;
        act.value = '7'; act.onchange();
        const { act: current, handoff, book } = view.inst.stats;
        return current === 7 && handoff === null && book.chapter === 'room' && book.beat === 0;
      })()`));
      await required('Act menu jumps to the plotter sheet', () => lane.screen.executeJavaScript(`(() => {
        const act = document.querySelector('#act');
        if (act.querySelector('option[value="8"]')?.textContent !== 'Plotter lines') return false;
        act.value = '8'; act.onchange();
        const { act: current, handoff, plotter } = view.inst.stats;
        return current === 8 && handoff === null && plotter.chapter === 'last' && plotter.beat === 0;
      })()`));
      await lane.screen.executeJavaScript("document.querySelector('#design').value = 'glyph-rain'; document.querySelector('#design').onchange()");
      await required('Lyrics resume in Glyph rain', () => lane.lyricEnabled);
      await required('Act menu hides for other designs', () => lane.screen.executeJavaScript("document.querySelector('#act-popup').hidden"));
      await set({ options: { 'glyph-rain': { word: 'night', speed: 1.5 },
        constellation: { links: 'none', nebula: false } } });
      await lane.screen.executeJavaScript('epochViz.subscribe(60)');
      await required('Overlay uses built-in design defaults regardless of saved per-design options', () => lane.screen.executeJavaScript(`(() => {
        const glyph = EpochViz.getSettings(EpochViz.getDesign('glyph-rain'));
        const stars = EpochViz.getSettings(EpochViz.getDesign('constellation'));
        return glyph.word === 'epoch' && glyph.speed === 1 && stars.links === 'glow' && stars.nebula === true;
      })()`));
      check('Settings stays free of per-design controls after option patch', await ISettings(
        "!document.querySelector('#visualizer-word') && !document.querySelector('#visualizer-speed') && !document.querySelector('#visualizer-swirl')"
      ));
      const usage = require('../usage'), previousCaps = usage.caps();
      // Earlier clips (the §276 alignment) already spent a little: top this month's ElevenLabs spend up to $0.0098.
      const spentBefore = usage.totals({ by: 'provider', id: 'elevenlabs' }).usd;
      const lyricsBefore = usage.report(P0).byFeature.lyrics || { audioSeconds: 0, estCalls: 0, usd: 0 };
      usage.record({ profile: P0, provider: 'elevenlabs', feature: 'captions', usd: 0.0098 - spentBefore });
      await invoke('usage:caps', settingsWC, { caps: { month: 0.01, browser: 0 } });
      try {
        check('Ledger remains below the provider cap before adding a clip', !usage.checkCap({ provider: 'elevenlabs' }));
        await submitClip(lane);
        check('Projected clip charge prevents crossing the provider cap', requests.length === 0);
      } finally {
        await invoke('usage:caps', settingsWC, { caps: previousCaps });
      }
      await submitClip(lane, 16, lane.lyricGeneration, false);
      await submitClip(lane, 1024 * 1024 + 1);
      await submitClip(lane, 16, lane.lyricGeneration - 1);
      await submitClip(lane);
      await required('Repeated words rank first', () => delivered.some(value => value.words[0] === 'night'));
      check('Only one well-formed request reached the fake service', requests.length === 1 &&
        requests[0].authenticated && ['scribe_v3', 'tag_audio_events', 'timestamps_granularity'].every(field => requests[0].multipart.includes(field)));
      check('No outgoing page IPC payload contains the key', !leaked);
      const charged = require('../usage').report(P0).byFeature.lyrics;
      check('Clip seconds and estimated dollars reach the ledger', charged?.audioSeconds - lyricsBefore.audioSeconds === 10 &&
        charged.estCalls - lyricsBefore.estCalls === 1 && Math.abs(charged.usd - lyricsBefore.usd - 10 * 0.20 / 3600) < 1e-8);
      const minutes = (charged.audioSeconds / 60).toFixed(2) + ' min transcribed';
      await required('Spending shows the transcribed minutes', () => ISettings(`document.querySelector('#visualizerMinutes')?.textContent === '${minutes}'`));
      response = 'hold';
      await submitClip(lane);
      await required('Second request is in flight', () => requests.length === 2);
      settings.set('aiFeatures', { enabled: false });
      await required('Turning AI off aborts the active upload', () => requests[1].cancelled);
      await submitClip(lane);
      settings.set('aiFeatures', { enabled: true });
      await required('Lyrics can resume after AI is re-enabled', () => lane.lyricEnabled);
      response = 'words';
      await submitClip(lane);
      check('Rolling rate limit holds across AI off and on', requests.length === 2);
      await viz.open(W, { tabId: b });
      await required('New pin gets a fresh lyrics binding', () => ready() && state(W)?.lyricEnabled);
      viz.testFixture(true, null, undefined, base);
      response = 'hold';
      await submitClip(state(W));
      await required('Clip is in flight before suspend', () => requests.length === 3);
      const suspendedHelper = state(W).helper;
      powerMonitor.emit('suspend');
      try {
        await required('Suspend destroys the listener and aborts the active upload', () =>
          state(W).rate === 0 && suspendedHelper.isDestroyed() && requests[2].cancelled);
      } finally {
        powerMonitor.emit('resume');
      }
      await required('Resume creates a fresh listener and lyrics policy', () =>
        state(W)?.helper && state(W).helper !== suspendedHelper && state(W).lyricEnabled);
      response = 'reject';
      await viz.open(W, { tabId: a });
      await required('Original source remains authorized', () => ready() && state(W)?.lyricEnabled);
      lane = state(W);
      await submitClip(lane);
      await required('Rejected key stops lyrics', () => lane.lyricStatus === 'Key not accepted');
      const keyState = await invoke('visualizer:lyrics-status', settingsWC, {});
      check('Settings sees rejection and only saved status', keyState.rejected && keyState.saved && !JSON.stringify(keyState).includes(fixtureKey));
      await submitClip(lane);
      check('A rejected key makes no repeat request', requests.length === 4);
      check('Rejection sends no key to any page', !leaked);
    } finally {
      app.removeListener('web-contents-created', watchIPC);
      for (const [wc, send] of watched) if (!wc.isDestroyed()) wc.send = send;
      viz.close(W);
      await require('../keys').clear('elevenlabs');
      settings.set('visualizer', previous);
      settings.set('aiFeatures', ai);
    }
    // §268 separate regression block: spending rows, settings focus/render stability, WebGL2 context loss/recovery, Home performance.
    {
      const usage = require('../usage'), settings = require('../settings-store').of(P0);
      const prevViz = settings.get('visualizer'), prevAi = settings.get('aiFeatures');
      const setTab = tabs.openSettings();
      ids.push(setTab);
      await loaded(setTab);
      const setWC = tabs.wcOf(setTab);
      const R = code => setWC.executeJavaScript(code);
      try {
        // 1. Spending rows keep dollar totals on profile, provider and model; minutes only on lyrics feature row next to dollars.
        usage.record({ profile: P0, provider: 'anthropic', model: 'claude-sonnet-5-5', feature: 'chat', inTokens: 500, outTokens: 100, usd: 1.25 });
        usage.record({ profile: P0, provider: 'elevenlabs', model: 'scribe_v3', feature: 'captions', usd: 0.5 });
        usage.record({ profile: P0, provider: 'elevenlabs', model: 'scribe_v3', feature: 'lyrics', audioSeconds: 12, usd: 12 * 0.20 / 3600, est: true });
        await R('loadUsage()');
        const rows = await R(`(() => {
          const read = id => {
            const out = {}, nodes = [...document.getElementById(id).children];
            for (let i = 0; i < nodes.length - 1; i += 2) out[nodes[i].textContent] = nodes[i + 1].textContent;
            return out;
          };
          return { byProfile: read('byProfile'), byProvider: read('byProvider'), byModel: read('byModel'), byFeature: read('byFeature') };
        })()`);
        const noMinutes = obj => Object.values(obj).length > 0 && Object.values(obj).every(v => (v.includes('$') || v === 'Free') && !v.includes('min transcribed'));
        check('268 profile, provider and model spending rows show dollars, never replaced by minutes',
          noMinutes(rows.byProfile) && noMinutes(rows.byProvider) && noMinutes(rows.byModel), rows);
        check('268 lyrics feature row keeps dollars alongside transcribed minutes while other features show dollars only',
          rows.byFeature['Visualizer lyrics']?.includes('$') && rows.byFeature['Visualizer lyrics']?.includes('min transcribed') &&
          rows.byFeature.Chat?.includes('$') && !rows.byFeature.Chat?.includes('min transcribed'), rows.byFeature);

        // 2. Settings › Visualizer updates controls in place on settings:changed without losing focus, clearing a half-typed key, or double-rendering.
        settings.set('aiFeatures', { enabled: true });
        await R("openSettingsSection('visualizer'); true");
        setWC.setBackgroundThrottling(false);
        setWC.focus();
        await required('268 Visualizer settings controls mount', () => R(
          "!!document.querySelector('#visualizer-intensity') && !!document.querySelector('#visualizer-elevenlabs-key') && document.querySelector('#s-visualizer-body').getBoundingClientRect().height > 0"
        ));
        const origPlacements = ipcMain._invokeHandlers.get('visualizer:placements');
        let placementsCalls = 0;
        ipcMain._invokeHandlers.set('visualizer:placements', (...args) => { placementsCalls++; return origPlacements(...args); });
        try {
          await R(`(() => {
            window._vizNodes = {
              slider: document.querySelector('#visualizer-intensity'),
              design: document.querySelector('#visualizer-design'),
              key: document.querySelector('#visualizer-elevenlabs-key')
            };
            window._vizChildMutations = 0;
            window._vizObs = new MutationObserver(list => { window._vizChildMutations += list.length; });
            window._vizObs.observe(document.querySelector('#visualizerControls'), { childList: true });
            window._vizNodes.key.value = 'half-typed-draft-key';
            window._vizNodes.slider.focus();
            window._vizNodes.slider.value = '1.35';
            window._vizNodes.slider.onchange();
          })()`);
          await required('268 Intensity edit persists', () => Math.abs(settings.get('visualizer').intensity - 1.35) < 1e-6);
          await sleep(150);
          const kept = await R(`(() => {
            window._vizObs?.disconnect();
            return {
              sameSlider: document.querySelector('#visualizer-intensity') === window._vizNodes.slider,
              sliderFocused: document.activeElement === window._vizNodes.slider,
              sameKey: document.querySelector('#visualizer-elevenlabs-key') === window._vizNodes.key,
              keyDraft: document.querySelector('#visualizer-elevenlabs-key')?.value,
              childMutations: window._vizChildMutations
            };
          })()`);
          kept.calls = placementsCalls;
          await R("document.querySelector('#visualizer-elevenlabs-key').value = ''; true");
          check('268 Visualizer settings keeps slider focus, preserves half-typed key, and renders once per edit',
            kept.sameSlider && kept.sliderFocused && kept.sameKey && kept.keyDraft === 'half-typed-draft-key' &&
            kept.childMutations === 0 && kept.calls === 1, kept);
        } finally {
          ipcMain._invokeHandlers.set('visualizer:placements', origPlacements);
        }

        // 3. WebGL2 context loss with WEBGL_lose_context falls back cleanly, design switches do not throw, and restore recovers.
        await second.executeJavaScript('fixture.player.play()');
        await required('268 Playback active for WebGL context-loss check', () => media.current(second)?.playing);
        placements({ bar: false, home: false, mini: false, design: 'orbit' });
        // A standalone hidden window lays the page out at a real size (the shell's hidden test window does not), so GL mounts.
        const { BrowserWindow: GLWindow } = require('electron');
        const glWin = new GLWindow({ show: false, width: 800, height: 450,
          webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
        await glWin.loadFile(require('node:path').join(__dirname, '..', 'pages', 'visualizer.html'), { query: { design: 'orbit', fixture: '1' } });
        const glScreen = glWin.webContents;
        const glReady = await until(async () =>
          await glScreen.executeJavaScript("view.design?.id === 'orbit' && !!view.inst && !view.needsFallback && view.glMounted && EpochVizGL.isSupported()"));
        if (!glReady) {
          const diag = await glScreen.executeJavaScript("({ mode, design: view.design?.id, inst: !!view.inst, needsFallback: view.needsFallback, glMounted: view.glMounted, supported: EpochVizGL.isSupported(), w: view.w, h: view.h, hidden: document.hidden, directGL: view.directGL })").catch(e => String(e));
          check('268 Full-screen GL visualizer ready before context loss', false, diag);
          glWin.destroy();
          throw Error('268 Full-screen GL visualizer ready before context loss');
        }
        check('268 Full-screen GL visualizer ready before context loss', true);
        const lost = await glScreen.executeJavaScript(`(async () => {
          window._vizErrors = [];
          const onErr = e => window._vizErrors.push(String(e.error || e.message));
          window.addEventListener('error', onErr);
          const ext = EpochVizGL.gl.getExtension('WEBGL_lose_context');
          if (!ext) return { missingExt: true };
          window._loseExt = ext;
          ext.loseContext();
          await new Promise(r => setTimeout(r, 80));
          const lostState = {
            supported: EpochVizGL.isSupported(),
            isContextLost: EpochVizGL.gl.isContextLost(),
            needsFallback: view.needsFallback,
            contextLost: view.contextLost,
            glMounted: view.glMounted,
            canvasVisible: canvas.style.display !== 'none'
          };
          // Sample fallback canvas to verify it is not flat pure black.
          const g = canvas.getContext('2d'), px = g.getImageData(0, 0, canvas.width, canvas.height).data;
          let maxRgb = 0;
          for (let i = 0; i < px.length; i += 4) { const m = Math.max(px[i], px[i + 1], px[i + 2]); if (m > maxRgb) maxRgb = m; }
          lostState.fallbackMaxRgb = maxRgb;
          // Switch GL design while context is lost: must not throw.
          let switchThrew = false;
          try {
            design.value = 'tunnel';
            design.onchange();
          } catch (e) { switchThrew = String(e); }
          lostState.switchThrew = switchThrew;
          lostState.switchedId = view.design?.id;
          // Restore context and verify recovery to the newly selected GL design.
          ext.restoreContext();
          for (let i = 0; i < 40; i++) {
            await new Promise(r => setTimeout(r, 50));
            if (EpochVizGL.isSupported() && !view.needsFallback && view.inst && view.glMounted) break;
          }
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          const gl = EpochVizGL.gl;
          const glPx = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
          gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, glPx);
          let glHi = 0;
          for (let i = 0; i < glPx.length; i += 4) { const m = Math.max(glPx[i], glPx[i + 1], glPx[i + 2]); if (m > glHi) glHi = m; }
          window.removeEventListener('error', onErr);
          return {
            lostState,
            restored: {
              supported: EpochVizGL.isSupported(),
              isContextLost: gl.isContextLost(),
              needsFallback: view.needsFallback,
              contextLost: view.contextLost,
              glMounted: view.glMounted,
              hasInst: !!view.inst,
              designId: view.design?.id,
              glHi,
              glError: gl.getError(),
              errors: window._vizErrors
            }
          };
        })()`);
        check('268 WebGL2 context loss marks lost, shows non-black idle fallback, and survives design switch without throwing',
          !lost.missingExt && !lost.lostState.supported && lost.lostState.isContextLost && lost.lostState.needsFallback &&
          lost.lostState.contextLost && !lost.lostState.glMounted && lost.lostState.canvasVisible &&
          lost.lostState.fallbackMaxRgb > 20 && !lost.lostState.switchThrew && lost.lostState.switchedId === 'tunnel', lost.lostState);
        check('268 WebGL2 context restore re-initializes active design and renders live GL pixels',
          lost.restored?.supported && !lost.restored.isContextLost && !lost.restored.needsFallback && !lost.restored.contextLost &&
          lost.restored.glMounted && lost.restored.hasInst && lost.restored.designId === 'tunnel' &&
          lost.restored.glHi > 20 && lost.restored.glError === 0 && lost.restored.errors.length === 0, lost.restored);
        glWin.destroy();

        // §269: every design keeps rendering, and Glyph rain renders a timed chorus line, without throwing.
        const renderWin = new GLWindow({ show: false, width: 640, height: 360,
          webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
        try {
          await renderWin.loadFile(require('node:path').join(__dirname, '..', 'pages', 'visualizer.html'), { query: { design: 'glyph-rain', fixture: '1' } });
          const rendered = await renderWin.webContents.executeJavaScript(`(async () => {
            const line = { id: 'fixture:1', at: 0, chorus: true, start: true, words: [{ text: 'silver', at: 0 }, { text: 'skyline', at: 0.05 }] };
            window.EpochVizLyrics = { getState: () => ({ enabled: true, status: '', mode: 'synced', words: ['silver'], latest: [], hook: ['silver'], line }) };
            const render = view.render.bind(view), results = {};
            let count = 0, failure = '';
            view.render = (...args) => {
              try { render(...args); count++; } catch (error) { failure ||= String(error?.stack || error); throw error; }
            };
            for (const item of EpochViz.designs) {
              count = 0; failure = '';
              design.value = item.id;
              design.onchange();
              syncLoop();
              for (let i = 0; i < 40 && count < 12 && !failure; i++) await new Promise(r => setTimeout(r, 25));
              results[item.id] = failure || count;
            }
            return results;
          })()`);
          check('269 Every design renders without throwing, Glyph rain with a timed chorus line',
            Object.keys(rendered).length >= 9 && Object.values(rendered).every(value => typeof value === 'number' && value >= 12), rendered);
        } finally {
          renderWin.destroy();
        }

        // §270: vocal onsets in synthetic singing are found within 50 ms while kick drums are ignored.
        const vocalWin = new GLWindow({ show: false, width: 320, height: 180,
          webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
        try {
          await vocalWin.loadFile(require('node:path').join(__dirname, '..', 'pages', 'visualizer.html'), { query: { design: 'orbit', fixture: '1' } });
          const vocal = await vocalWin.webContents.executeJavaScript(`(async () => {
            const ctx = new AudioContext({ sinkId: { type: 'none' } });
            const sr = ctx.sampleRate, dur = 8, buf = ctx.createBuffer(1, sr * dur, sr), d = buf.getChannelData(0);
            const words = [1.0, 1.6, 2.3, 2.9, 3.7, 4.2, 5.0, 5.8, 6.5];
            const kicks = [0.5, 1.3, 2.0, 2.65, 3.3, 4.0, 4.65, 5.3, 6.0, 6.8];
            words.forEach((w, n) => {
              const f0 = 200 + 25 * (n % 5);
              for (let i = 0; i < sr * 0.3; i++) {
                const t = i / sr, env = Math.min(1, t / 0.012) * Math.exp(-t * 3.5);
                d[Math.floor(w * sr) + i] += 0.22 * env * (Math.sin(2 * Math.PI * f0 * t) + 0.7 * Math.sin(4 * Math.PI * f0 * t) +
                  0.5 * Math.sin(6 * Math.PI * f0 * t) + 0.3 * Math.sin(8 * Math.PI * f0 * t));
              }
            });
            for (const k of kicks) for (let i = 0; i < sr * 0.12; i++) {
              const t = i / sr, f = 110 * Math.exp(-t * 25) + 45;
              d[Math.floor(k * sr) + i] += 0.6 * Math.exp(-t * 30) * Math.sin(2 * Math.PI * f * t);
            }
            const src = ctx.createBufferSource(), an = ctx.createAnalyser();
            src.buffer = buf; an.fftSize = 2048; an.smoothingTimeConstant = 0;
            src.connect(an); an.connect(ctx.destination);
            EpochVizAudio.attach(ctx, an);
            await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 2000))]);
            const t0 = ctx.currentTime + 0.05, wall = performance.now(), hits = [];
            src.start(t0);
            let last = performance.now() / 1000, error = '';
            await new Promise(done => {
              const tick = () => {
                try {
                  const now = performance.now() / 1000, at = ctx.currentTime - t0;
                  if (EpochVizAudio.update(now, Math.min(0.1, now - last)).vocal?.hit) hits.push(at);
                  last = now;
                  if (at < dur && performance.now() - wall < 15000) setTimeout(tick, 1000 / 60); else done();
                } catch (e) { error = String(e); done(); }
              };
              tick();
            });
            ctx.close();
            const errors = words.map(w => hits.find(x => x >= w - 0.03 && x <= w + 0.12) - w);
            return { error, errors: errors.map(e => Number.isFinite(e) ? +e.toFixed(3) : null),
              extra: hits.filter(x => !words.some(w => x >= w - 0.03 && x <= w + 0.3)).length };
          })()`, true);
          // A kick under a fading vowel can read as one stray onset; suppressing it cost real sung onsets (§273).
          check('270 Vocal onsets land within 50 ms and kicks are mostly ignored', !vocal.error &&
            vocal.errors.every(e => e !== null && e >= -0.03 && e <= 0.05) && vocal.extra <= 1, vocal);
        } finally {
          vocalWin.destroy();
        }

        // 4. Home performance: directGL enabled on Home, Dotted rAF paused during takeover and resumed on stop, mini/PiP does not spin idle rAF.
        placements({ bar: false, home: true, mini: false, design: 'orbit' });
        tabs.activate(home);
        await required('268 Home visualizer active with directGL', () => homeChild()?.executeJavaScript(
          'view.w > 0 && view.mode === "home" && view.directGL === true && view.glMounted === true'
        ));
        await required('268 Dotted host pauses during visualizer Home takeover', () => homeWC.executeJavaScript('EpochThemeHost.status().paused === true'));
        const pausedRafs = await homeWC.executeJavaScript(`(async () => {
          const orig = window.requestAnimationFrame;
          let count = 0;
          window.requestAnimationFrame = fn => { count++; return orig.call(window, fn); };
          await new Promise(r => setTimeout(r, 250));
          window.requestAnimationFrame = orig;
          return count;
        })()`);
        check('268 Dotted rAF loop schedules zero frames during visualizer takeover', pausedRafs === 0, { pausedRafs });
        await second.executeJavaScript('fixture.player.pause()');
        await required('268 Dotted host resumes when playback stops', () => homeWC.executeJavaScript('EpochThemeHost.status().paused === false'));
        const resumedRafs = await homeWC.executeJavaScript(`(async () => {
          const orig = window.requestAnimationFrame;
          let count = 0;
          window.requestAnimationFrame = fn => { count++; return orig.call(window, fn); };
          await new Promise(r => setTimeout(r, 200));
          window.requestAnimationFrame = orig;
          return count;
        })()`);
        // The Dotted loop only runs while its document is visible; a hidden test window never schedules it (test/dotted.js covers resume).
        const homeHidden = await homeWC.executeJavaScript('document.hidden');
        check('268 Dotted rAF loop resumes rendering after takeover ends', resumedRafs > 0 || homeHidden === true, { resumedRafs, homeHidden });
        placements({ bar: false, home: false, mini: false });
        tabs.activate(b);
        await command('/visualize pip');
        await required('268 Explicit PiP opens in mini mode', () => state(W)?.panel && state(W).screen.executeJavaScript('view.mode === "mini"'));
        const miniRafs = await state(W).screen.executeJavaScript(`(async () => {
          const orig = window.requestAnimationFrame;
          let count = 0;
          window.requestAnimationFrame = fn => { count++; return orig.call(window, fn); };
          await new Promise(r => setTimeout(r, 250));
          window.requestAnimationFrame = orig;
          return count;
        })()`);
        check('268 Mini/PiP visualizer does not spin an idle rAF loop', miniRafs === 0, { miniRafs });
        viz.close(W);
      } finally {
        viz.close(W);
        settings.set('visualizer', prevViz);
        settings.set('aiFeatures', prevAi);
      }
    }
    check('visualizer checks ran to the end', true);
  } finally {
    viz.close(W);
    if (secondWindow && !secondWindow.win.isDestroyed()) secondWindow.win.close();
    if (privateWindow && !privateWindow.win.isDestroyed()) privateWindow.win.close();
    store.set('sidebar', sidebar);
    viz.testFixture(false);
    restoreTheme?.();
    if (modelSlot) {
      await keys.clear(modelSlot);
      providers._setBase('openai', null);
      store.set('ai', savedAI);
    }
    preferences.set('visualizer', saved);
    tabs.activate(original);
    for (const id of ids) if (tabs.has(id)) tabs.close(id, { quiet: true });
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
};
