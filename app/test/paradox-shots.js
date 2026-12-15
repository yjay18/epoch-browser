// Hidden fixed-clock captures of the Paradox design (§286): posed chapters, mid-transition frames, lyrics, palettes, mini.
// Usage: test/electron-lock.sh env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron test/paradox-shots.js /abs/dir [only | --journey [30|60|120]]
'use strict';
const { app, BrowserWindow, nativeImage, ipcMain } = require('electron');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { resolve, join, isAbsolute } = require('node:path');
const output = process.argv[2], only = process.argv[3];
if (process.type !== 'browser' || !output || !isAbsolute(output)) throw Error('Provide an absolute screenshot directory');
require('../internal-pages').register(ipcMain);
const data = mkdtempSync(join(tmpdir(), 'epoch-paradox-shots-'));
app.setPath('userData', data);
app.commandLine.appendSwitch('use-mock-keychain');
app.on('quit', () => rmSync(data, { recursive: true, force: true }));
setTimeout(() => app.exit(1), only === '--journey' ? 600000 : 300000).unref();

// name, pose, section, seconds simulated, extra: palette, lyrics fixture time, mode
const SHOTS = [
  ['01-stairs', { a: 'stairs', at: 14 }, 'calm', 4],
  ['02-triangle', { a: 'triangle', at: 2 }, 'calm', 3],
  ['03-towers-drop', { a: 'towers', at: 30 }, 'drop', 4],
  ['04-cutouts', { a: 'cutouts', at: 8 }, 'build', 3],
  ['05-cube', { a: 'cube', at: 6 }, 'calm', 3],
  ['06-islands', { a: 'islands', at: 10 }, 'calm', 4, { palette: 'ice' }],
  ['07-moire', { a: 'moire', at: 4 }, 'drop', 3],
  ['08-lattice', { a: 'lattice', at: 4 }, 'drop', 3],
  ['10-spiral', { a: 'spiral', at: 6 }, 'drop', 4, { palette: 'neon' }],
  ['12-lyrics-line', { a: 'triangle', at: 2 }, 'build', 2.6, { lyrics: true }],
  ['13-lyrics-hook-monument', { a: 'islands', at: 10 }, 'drop', 11.0, { lyrics: true }],
  ['15-mini', { a: 'stairs', at: 14 }, 'build', 3, { mode: 'mini' }],
  ['16-eclipse-monolith', { a: 'eclipse', at: 12 }, 'drop', 4],
  ['17-abyss-well', { a: 'abyss', at: 10 }, 'build', 4],
  ['18-midnight-cathedral', { a: 'cathedral', at: 8 }, 'calm', 4],
  ['19-cathedral-ice', { a: 'cathedral', at: 8 }, 'drop', 4, { palette: 'ice' }],
  ['20-fractal-cathedral', { act: 5, a: 'rose', p: 0.54 }, 'drop', 2],
  ['21-watch-to-cathedral', { handoff: '4to5', p: 0.46 }, 'calm', 2],
  ['22-cathedral-to-shadow', { handoff: '5to6', p: 0.62 }, 'calm', 2],
  ['23-shadow-city', { act: 6, a: 'city', p: 0.54 }, 'drop', 2],
  ['25-plotter-to-penrose', { handoff: '8to1', p: 0.65 }, 'calm', 2],
  ['24-room-to-book', { handoff: '6to7', p: 0.65 }, 'calm', 2],
  // morphs: one engine, twelve choreographies (m-<kind>-<progress>)
  ...[['flatten', 'stairs', 'towers'], ['align', 'triangle', 'cube'], ['fold', 'towers', 'moire'], ['flythrough', 'cathedral', 'islands'],
    ['dive', 'islands', 'abyss'], ['ribbon', 'cube', 'lattice'], ['gravity', 'lattice', 'triangle'], ['quarter', 'moire', 'stairs'],
    ['growth', 'cutouts', 'eclipse'], ['ripple', 'towers', 'eclipse'], ['lathe', 'eclipse', 'spiral'], ['tiles', 'abyss', 'towers']]
    .flatMap(([tr, a, b]) => [0.3, 0.5, 0.7].map((p) => ['m-' + tr + '-' + p * 100, { a, b, tr, p }, 'calm', 2])),
  // a build holding a morph in tension (h-<kind>-<how far through the build>)
  ...[['ribbon', 'towers', 'cathedral'], ['gravity', 'islands', 'moire'], ['flatten', 'spiral', 'cutouts'], ['lathe', 'stairs', 'eclipse']]
    .flatMap(([tr, a, b]) => [0.4, 0.9].map((p) => ['h-' + tr + '-' + p * 100, { a, b, tr, p, held: true }, 'build', 2])),
];

// Play the live scheduler between real acts. Advance uneventful spans at
// 10 Hz, then bring the clock up to the requested rate through each join.
// Read the composited pixels so renderer or GPU failures cannot pass as a
// successful change of act. This measures continuity, not display speed.
async function playJourney(hz) {
  while (document.title !== 'ready') await new Promise(requestAnimationFrame);
  history.replaceState(null, '', '?journey=1');
  view.set(null);
  const design = EpochViz.getDesign('paradox');
  EpochViz.setSetting(design, 'pace', 2, false);
  view.set(design);
  const probe = document.createElement('canvas');
  probe.width = 80; probe.height = 45;
  const g = probe.getContext('2d', { willReadFrequently: true });
  const held = document.createElement('canvas'), copy = held.getContext('2d');
  const results = [], captures = {};
  let time = 0, frames = 0, previous;
  function tick(dt, sample) {
    time += dt;
    view.render(EpochVizAudio.fixture(time, 'build'), time, { fixedClock: true, skipBlit: !sample });
    frames++;
    if (!view.inst || view.needsFallback || !view.w) throw Error('Lost Paradox at ' + time);
    if (!sample) return;
    g.drawImage(canvas, 0, 0, 80, 45);
    const pixels = g.getImageData(0, 0, 80, 45).data;
    let delta = 0, brightest = 0;
    for (let i = 0; i < pixels.length; i++) {
      if (i % 4 === 3) continue;
      brightest = Math.max(brightest, pixels[i]);
      if (previous) delta += Math.abs(pixels[i] - previous[i]);
    }
    if (!brightest) throw Error('Black frame at ' + time);
    previous = pixels;
    return +(delta / (80 * 45 * 3)).toFixed(2);
  }
  tick(1 / 60, false);
  held.width = canvas.width; held.height = canvas.height;
  for (let act = 1; act <= 8; act++) {
    const next = act % 8 + 1, kind = act + 'to' + next;
    if (view.inst.stats.act !== act) throw Error('Expected act ' + act);
    for (let i = 0; i < 870; i++) {
      tick(.1, false);
      if (view.inst.stats.handoff) throw Error('Unexpected early handoff ' + kind);
      if (i % 48 === 0) await new Promise(r => requestIdleCallback(r, { timeout: 90 }));
    }
    previous = null;
    const row = { kind, enter: 0, exit: 0, worst: 0, frames: 0 };
    let progress = -1;
    for (let n = 0; n < 30 * hz; n++) {
      const change = tick(1 / hz, true), stats = view.inst.stats;
      if (stats.handoff) {
        if (stats.handoff !== kind || stats.hoP <= progress) throw Error('Invalid handoff ' + kind);
        if (!row.frames) {
          captures[kind + '-before'] = held.toDataURL();
          captures[kind + '-start'] = canvas.toDataURL();
          row.enter = change;
        }
        row.worst = Math.max(row.worst, change);
        row.frames++;
        progress = stats.hoP;
      } else if (row.frames) {
        if (stats.act !== next) throw Error('Wrong arrival ' + kind);
        captures[kind + '-last'] = held.toDataURL();
        captures[kind + '-after'] = canvas.toDataURL();
        row.exit = change;
        break;
      }
      if (!row.frames || progress > .98) copy.drawImage(canvas, 0, 0);
      if (n % 48 === 0) await new Promise(r => setTimeout(r, 0));
    }
    if (!captures[kind + '-after'] || Math.abs(row.frames - 6 * hz) > 1) throw Error('Incomplete handoff ' + kind);
    results.push(row);
  }
  view.set(null);
  return { frames, results, captures };
}

app.whenReady().then(async () => {
  app.dock?.hide();
  mkdirSync(output, { recursive: true });
  const win = new BrowserWindow({ show: false, width: 1280, height: 720, webPreferences: {
    sandbox: true, contextIsolation: true, backgroundThrottling: false, preload: resolve(__dirname, '../pages/preload-visualizer.js') } });
  const file = resolve(__dirname, '../pages/visualizer.html');
  const contents = win.webContents;
  const errors = [];
  contents.on('console-message', e => { if (e.level === 'error') errors.push(e.message); });
  try {
    if (only === '--journey') {
      const hz = Number(process.argv[4] || 30);
      if (![30, 60, 120].includes(hz)) throw Error('Use 30, 60 or 120 Hz');
      win.setContentSize(640, 360);
      await win.loadFile(file, { query: { shots: '1', design: 'paradox' }, hash: 't=0&section=calm' });
      const { frames, results, captures } = await contents.executeJavaScript('(' + playJourney + ')(' + hz + ')');
      for (const [k, uri] of Object.entries(captures)) writeFileSync(join(output, k + '.png'), nativeImage.createFromDataURL(uri).toPNG());
      console.log('Paradox journey', JSON.stringify({ hz, frames, results }));
      if (errors.length) throw Error(errors.join('\n'));
      // These three adjacent pairs should hold the same scene and exposure.
      // Other joins can straddle hard percussion hits and fast-moving objects.
      for (const row of results) {
        if ((row.kind === '7to8' && row.enter > 12) ||
            (['4to5', '7to8', '8to1'].includes(row.kind) && row.exit > 12)) {
          throw Error('Visible jump at ' + row.kind);
        }
      }
      return;
    }
    for (const [name, pose, section, secs, extra = {}] of SHOTS) {
      if (only && !name.includes(only)) continue;
      const mode = extra.mode || 'full';
      win.setContentSize(mode === 'mini' ? 320 : 1280, mode === 'mini' ? 180 : 720);
      await win.loadFile(file, { query: { shots: '1', design: 'paradox', mode, ...(extra.lyrics ? { lyrics: 'fixture' } : {}) }, hash: 't=0&section=' + section });
      const png = await contents.executeJavaScript(`(async () => {
        while (document.title !== 'ready') await new Promise(requestAnimationFrame);
        EpochViz.setPalette(${JSON.stringify(extra.palette || 'epoch')});
        view.inst.pose(${JSON.stringify(pose)});
        const fx = ${extra.lyrics ? 'globalThis.EpochVizLyricFixture' : 'null'};
        const end = Math.round(${secs} * 60);
        for (let i = 1; i <= end; i++) {
          const time = i / 60;
          if (fx) lyrics = fx.state(time);
          const audio = EpochVizAudio.fixture(time, ${JSON.stringify(section)});
          if (i % 3 === 0 || i === end) view.render(audio, time, { fixedClock: true, skipBlit: i !== end });
        }
        if (!view.inst || view.needsFallback || !view.w) throw Error('Design did not initialize');
        return canvas.toDataURL();
      })()`);
      const image = nativeImage.createFromDataURL(png);
      if (image.isEmpty()) throw Error('Empty capture ' + name);
      writeFileSync(join(output, name + '.png'), image.toPNG());
      console.log('shot', name);
    }
    // Frame time: full 1920x1080 and mini, GPU finished every frame.
    for (const [mode, w, h] of [['full', 1920, 1080], ['mini', 320, 180]]) {
      if (only) break;
      win.setContentSize(w, h);
      await win.loadFile(file, { query: { shots: '1', design: 'paradox', mode, lyrics: 'fixture' }, hash: 't=0&section=drop' });
      const res = await contents.executeJavaScript(`(async () => {
        while (document.title !== 'ready') await new Promise(requestAnimationFrame);
        const gl = EpochVizGL.gl, out = {}, px = new Uint8Array(4);
        const fx = globalThis.EpochVizLyricFixture;
        for (const pose of [{ a: 'towers', at: 30 }, { a: 'eclipse', at: 12 }, { a: 'abyss', at: 10 }, { a: 'cathedral', at: 8 }, { a: 'towers', at: 30, b: 'eclipse', tr: 'ribbon', p: 0.5 }, { a: 'islands', at: 10, b: 'abyss', tr: 'dive', p: 0.5 }, { a: 'cathedral', at: 8, b: 'towers', tr: 'flatten', p: 0.5 }]) {
          view.inst.pose(pose);
          const times = [];
          for (let i = 1; i <= 150; i++) {
            const time = 8 + i / 60;
            lyrics = fx.state(time);
            const audio = EpochVizAudio.fixture(time, 'drop');
            const t0 = performance.now();
            view.render(audio, time, { fixedClock: true, skipBlit: true });
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
            if (i > 30) times.push(performance.now() - t0);
          }
          times.sort((a, b) => a - b);
          out[pose.a + (pose.tr ? '>' + pose.tr : '')] = { median: +times[times.length >> 1].toFixed(2), p95: +times[Math.floor(times.length * 0.95)].toFixed(2), px: view.w + 'x' + view.h };
        }
        return out;
      })()`);
      console.log('frame', mode, JSON.stringify(res));
    }
    if (errors.length) throw Error(errors.join('\n'));
  } finally { win.destroy(); }
}).then(() => app.quit(), error => { console.error(error); process.exitCode = 1; app.quit(); });
