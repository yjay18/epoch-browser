// Composited lyric screens with an invented recording, a real preload and no network.
'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { resolve, join, isAbsolute } = require('node:path');
const lrc = require('../visualizer-lrc');
const output = process.argv[2];
if (process.type !== 'browser' || !output || !isAbsolute(output)) throw Error('Provide an absolute screenshot directory');
require('../internal-pages').register(ipcMain);
const data = mkdtempSync(join(tmpdir(), 'epoch-reader-shots-'));
app.setPath('userData', data);
app.commandLine.appendSwitch('use-mock-keychain');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache'); // the profile is deleted as the GPU process exits
app.on('quit', () => rmSync(data, { recursive: true, force: true }));
setTimeout(() => app.exit(1), 90000).unref();

const lines = [
  'On the last train out of town', 'All the windows turn to gold', 'I can hear the water rising',
  'Underneath the road', 'We are sparks in the dark', 'We are glowing after the rain',
  'Hold on to the morning', 'Till the lights come on again', 'Every station has a name',
  'Every bridge a different sound', 'Now the river runs beside us', 'All the way back into town'
].map((text, i) => ({ t: 10 + i * 4, text }));
const song = { track: 'After the rain', artist: 'Night Signals', album: 'Small hours', duration: 198,
  mediaDuration: 198, revision: 1, status: 'synced', timedWords: true, lines, seekable: true,
  manual: true, canSave: true, saved: true, remembered: true };
const choices = ['Small hours', 'Live at the observatory', 'Radio edit', 'Echo sessions', 'Demo', 'Instrumental reprise']
  .map((album, i) => ({ track: song.track, album, artist: song.artist, duration: [198, 252, 180, 203, 187, 210][i],
    status: i === 4 ? 'plain' : 'synced', timedWords: i < 2 }));
ipcMain.handle('viz:lyrics', (_event, value) => value.op === 'find'
  ? { track: 'After the rain', artist: 'Night Signals', revision: 3, once: true, status: 'ready', lines: [] }
  : value.op === 'open' || value.op === 'read' ? song : value.op === 'search'
  ? { status: 'found', choices: { id: 1, items: choices } } : true);

// --tiles samples Epoch's own renderers into one small static image. No audio,
// artwork or lyrics from a user's session, and no extra GL contexts at runtime.
async function renderTiles() {
  while (document.title !== 'ready') await new Promise(requestAnimationFrame);
  const tiles = document.createElement('canvas');
  tiles.width = 6 * 320;
  tiles.height = 3 * 180;
  const context = tiles.getContext('2d', { alpha: false });
  context.imageSmoothingQuality = 'high';
  const looks = {
    constellation: ['ice', 'build'], 'glyph-rain': ['neon', 'build'], ink: ['epoch', 'drop'],
    kaleidoscope: ['neon', 'drop'], 'liquid-metal': ['ice', 'build'], orbit: ['epoch', 'build'],
    paradox: ['epoch', 'calm', { act: 1, a: 'triangle', at: 9 }], topography: ['ember', 'build'],
    tunnel: ['neon', 'drop'], vinyl: ['epoch', 'build']
  };
  const poses = [
    { a: 'stairs', at: 13, shadow: true }, { a: 'knot', k: 0, f: .35 },
    { a: 'gears', at: 12, lift: .2 }, { a: 'orrery', at: 9 },
    { a: 'rose', p: .54 }, { a: 'colour', p: .54 }, { a: 'city', p: .66 }, { a: 'relief', p: .58 }
  ];
  const list = [...EpochViz.designs.map(d => [d.id, ...looks[d.id]]),
    ...poses.map((pose, i) => ['paradox', 'epoch', 'calm', { act: i + 1, ...pose }])];
  if (list.length !== 18 || poses.length !== act.length) throw Error('Update the gallery for the new designs');
  for (const [index, [id, paletteId, section, pose]] of list.entries()) {
    EpochViz.setPalette(paletteId);
    view.set(EpochViz.getDesign(id));
    if (pose) view.inst.pose(pose);
    const end = pose ? 120 : id === 'constellation' ? 510 : id === 'ink' ? 264 : 372;
    for (let i = 0; i <= end; i += 3) {
      view.render(EpochVizAudio.fixture(i / 60, section), i / 60, { fixedClock: true, skipBlit: i !== end });
    }
    if (!view.inst || view.needsFallback || !view.w) throw Error('Failed to render ' + id);
    context.drawImage(canvas, index % 6 * 320, Math.floor(index / 6) * 180, 320, 180);
    await new Promise(requestAnimationFrame);
  }
  return tiles.toDataURL('image/webp', .92);
}
app.whenReady().then(async () => {
  app.dock?.hide();
  mkdirSync(output, { recursive: true });
  const win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: {
    sandbox: true, contextIsolation: true, backgroundThrottling: false, preload: resolve(__dirname, '../pages/preload-visualizer.js')
  } });
  const contents = win.webContents, errors = [];
  contents.on('console-message', e => {
    if (e.level === 'error') { errors.push(e.message); console.error(e.message, e.lineNumber); }
  });
  const run = script => contents.executeJavaScript(script);
  try {
    if (process.argv.includes('--tiles')) {
      win.setContentSize(640, 360);
      await win.loadFile(resolve(__dirname, '../pages/visualizer.html'), { query: { shots: '1' }, hash: 't=0' });
      const source = await run('(' + renderTiles.toString() + ')()');
      if (errors.length || !source.startsWith('data:image/webp;base64,')) throw Error('Gallery failed ' + errors.join('\n'));
      writeFileSync(join(output, 'scenes.webp'), Buffer.from(source.split(',')[1], 'base64'));
      console.log('Rendered visualizer gallery');
      return;
    }
    let take = 0;
    async function scene(design, palette, width, height, text = lines[5].text) {
      console.log('Scene', design, width, height);
      await win.loadFile(resolve(__dirname, '../pages/visualizer.html'), { query: { shots: '1', design, take: String(++take) }, hash: 't=6&section=build' });
      if (!contents.debugger.isAttached()) contents.debugger.attach();
      await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      const line = lrc.analyse([{ t: 30, end: 34, text }]).lines[0];
      const lyrics = { enabled: true, mode: 'synced', sync: 'synced', state: 'synced', elapsed: 32.2, mediaDuration: 198,
        track: song.track, artist: song.artist, revision: 1, words: ['glowing', 'rain'], hook: ['rain'],
        line: { ...line, at: 2.2, id: '1:6', index: 5 } };
      if (song.status === 'none') Object.assign(lyrics, { state: 'none', mode: 'none', line: null, words: [], hook: [] });
      await run('(async () => { const limit = performance.now() + 10000; while (document.title !== "ready") {' +
        'if (performance.now() > limit) throw Error("Art did not initialize"); await new Promise(requestAnimationFrame); }' +
        'configure(' + JSON.stringify({ mode: 'full', quality: 'full', lyricsAvailable: true, pipAvailable: true,
          settings: { palette, design, intensity: 1, lyrics: true } }) + ');' +
        'controls.style.visibility = ""; showControls(); window.packet = { audio: EpochVizAudio.fixture(6.2, "build"), lyrics: ' +
        JSON.stringify(lyrics) + ' }; receive(packet); return true; })()');
    }
    async function capture(name) {
      console.log('Capturing', name);
      // Allow the observer to deliver a changed grid or viewport before freezing the artwork.
      await run('(async () => { await document.fonts.ready; receive(packet);' +
        'await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);' +
        'for(let i = 0; i < 10; i++) view.render(packet.audio, 6.2 + i / 30, { fixedClock: true });' +
        'await new Promise(r => setTimeout(r, 420)); return true; })()');
      const invalid = await run('Array.from(document.querySelectorAll("button, #controls, #lyric-sheet, #lyric-script"))' +
        '.filter(el => { const r = el.getBoundingClientRect(); return r.width && (r.left < -1 || r.right > innerWidth + 1); }).map(el => el.id)');
      if (invalid.length) throw Error(name + ' outside viewport: ' + invalid.join(','));
      const ratio = await run('[canvas.width,canvas.height,canvas.clientWidth,canvas.clientHeight]');
      if (Math.abs(ratio[0] / ratio[1] - ratio[2] / ratio[3]) > 0.01) throw Error(name + ' stretched artwork ' + ratio);
      const input = await run('(() => { const q = document.getElementById("lyric-query");' +
        'return q.clientWidth ? [q.clientWidth, q.scrollWidth, q.scrollLeft] : null; })()');
      if (input && (input[0] + 1 < input[1] || input[2] > 1)) throw Error(name + ' example query clipped ' + input.join(','));
      const { data } = await contents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true });
      writeFileSync(join(output, name + '.png'), Buffer.from(data, 'base64'));
    }
    await scene('orbit', 'epoch', 1280, 800);
    await capture('song');
    await run('browse.click()');
    await capture('designs');
    await run('actsButton.click()');
    await capture('acts');
    await run('gallery.close()');
    await run('sheet.launch()');
    await capture('reader');
    await run('document.querySelector("#sheet-find").click(); document.querySelector("#lyric-form").requestSubmit(); true');
    await capture('recordings');
    await scene('glyph-rain', 'ice', 1024, 640, 'बारिश का संगीत');
    await capture('lyrics-hi');
    await scene('paradox', 'ember', 640, 480, 'ضوء في آخر الليل');
    await capture('lyrics-ar');
    await scene('paradox', 'ice', 320, 560);
    await capture('controls-compact');
    const toolbar = await run(`(() => {
      const close = document.querySelector('#close').getBoundingClientRect();
      const timing = document.querySelector('#timing').getBoundingClientRect();
      const act = document.querySelector('#act-popup').getBoundingClientRect();
      return close.bottom < timing.top && timing.right < act.left &&
        Array.from(document.querySelectorAll('#controls button, #controls select, #lyrics-control')).every(item => {
          const r = item.getBoundingClientRect();
          return !r.width || item.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        });
    })()`);
    if (!toolbar) throw Error('A compact control overlaps or cannot be clicked');
    await scene('vinyl', 'epoch', 360, 760, 'We chase the echo of a distant light');
    await capture('record');
    await scene('vinyl', 'epoch', 360, 520, 'Every garden window gathers starlight while the midnight trains cross the river');
    await capture('lyrics-long');
    const onScreen = await run(`(() => {
      const row = document.querySelector('#lyric-script.long:not([hidden])');
      const word = row?.querySelector('.singing')?.getBoundingClientRect();
      return !!word && !EpochVizLyrics.getState().enabled && row.textContent === packet.lyrics.line.text &&
        word.top >= row.getBoundingClientRect().top - 1 && word.bottom <= row.getBoundingClientRect().bottom + 1;
    })()`);
    if (!onScreen) throw Error('Long lyric is missing or its current word is outside the visible line');
    await scene('constellation', 'neon', 390, 590);
    await run('browse.click()');
    await capture('designs-small');
    await run('gallery.close()');
    await run('sheet.launch()');
    await capture('reader-small');
    await run('document.querySelector("#sheet-find").click(); document.querySelector("#lyric-form").requestSubmit(); true');
    await capture('recordings-small');
    await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 320, height: 480, deviceScaleFactor: 1, mobile: false });
    await capture('recordings-compact');
    const compared = await run('Array.from(document.querySelectorAll("#lyric-results button"), b => b.innerText)');
    if (!compared[0]?.includes('Same length') || !compared[1]?.includes('Live at the observatory') ||
        !compared[1]?.includes('0:54 longer') || !compared[2]?.includes('0:18 shorter')) throw Error('Missing recording comparison');
    await run('sheet.close(); true');
    Object.assign(song, { revision: 2, status: 'none', lines: [], manual: false, remembered: false, saved: false, canSave: false,
      artist: 'Video channel', album: '' });
    await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 590, deviceScaleFactor: 1, mobile: false });
    // Switch recordings without a navigation or an intervening empty frame.
    // While looking for another recording, no letters from the old version
    // should float behind the search box.
    const changed = await run(`(() => {
      receive(packet); view.render(packet.audio, 6.6, { fixedClock: true });
      const before = view.lyricSource;
      packet.lyrics = { ...packet.lyrics, artist: 'Video channel', revision: 2, state: 'none',
        mode: 'none', line: null, words: [], hook: [] };
      receive(packet); view.render(packet.audio, 6.63, { fixedClock: true });
      const switched = view.lyricsChanged && view.lyricSource === 2;
      view.render(packet.audio, 6.66, { fixedClock: true });
      return before === 1 && switched && !view.lyricsChanged;
    })()`);
    if (!changed) throw Error('Lyric version did not change exactly once');
    await run('sheet.launch()');
    await capture('search-title');
    const lookup = await run('({ open: sheet.open, status: lyrics?.state, header: document.getElementById("sheet-title").textContent, ' +
      'visible: document.getElementById("sheet-title-only").getBoundingClientRect().width > 0 })');
    if (!lookup.open || !lookup.visible) throw Error('Title-only search missing ' + JSON.stringify(lookup));
    for (const width of [1280, 360]) {
      await scene('orbit', 'epoch', width, width > 400 ? 800 : 700);
      await run('configure({mode:"full",quality:"full",lyricsAvailable:true,canFind:true,pipAvailable:true,' +
        'settings:{palette:"epoch",design:"orbit",intensity:1,lyrics:false}}); packet.lyrics=null; showControls(); receive(packet);true');
      await capture('find-' + width);
      await run('sheet.launch().then(() => { packet.lyrics={revision:3,once:true,state:"ready",track:"After the rain",artist:"Night Signals"}; return true; })');
      await capture('once-' + width);
      if (!await run('sheet.open && document.activeElement.id === "lyric-query" && !lyricsSwitch.checked')) throw Error('No one-song search');
      if (!await run('document.querySelector("#stage").clientWidth === innerWidth')) throw Error('An empty search displaced the scene');
    }
    if (errors.length) throw Error(errors.join('\n'));
    console.log('Visualizer reader screenshots passed');
  } finally {
    if (contents.debugger.isAttached()) contents.debugger.detach();
    win.destroy();
  }
}).then(() => app.quit(), error => { console.error(error); app.exit(1); });
