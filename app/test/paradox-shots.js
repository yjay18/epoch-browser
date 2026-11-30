// Hidden fixed-clock captures of the Paradox design (§286): posed chapters, mid-transition frames, lyrics, palettes, mini.
// Usage: test/electron-lock.sh env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron test/paradox-shots.js /abs/dir [only]
'use strict';
const { app, BrowserWindow, nativeImage, ipcMain } = require('electron');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { resolve, join, isAbsolute } = require('node:path');
const output = process.argv[2], only = process.argv[3];
if (process.type !== 'browser' || !output || !isAbsolute(output)) throw Error('Provide an absolute screenshot directory');
require('../internal-pages').register(ipcMain);
const data = mkdtempSync(join(tmpdir(), 'dot-paradox-shots-'));
app.setPath('userData', data);
app.commandLine.appendSwitch('use-mock-keychain');
app.on('quit', () => rmSync(data, { recursive: true, force: true }));
setTimeout(() => app.exit(1), 300000).unref();

// name, pose, section, seconds simulated, extra: palette, lyrics fixture time, mode
const SHOTS = [
  ['01-stairs', { a: 'stairs', at: 14 }, 'calm', 4],
  ['02-triangle', { a: 'triangle', at: 2 }, 'calm', 3],
  ['03-towers-drop', { a: 'towers', at: 30 }, 'drop', 4],
  ['04-cutouts-to-portal', { a: 'cutouts', at: 8, b: 'islands', tr: 'portal', p: 0.42 }, 'build', 3],
  ['05-cube-droste', { a: 'cube', at: 6, b: 'stairs', bAt: 14, tr: 'droste', p: 0.55 }, 'calm', 3],
  ['06-islands', { a: 'islands', at: 10 }, 'calm', 4, { palette: 'ice' }],
  ['07-towers-fold-into-moire', { a: 'towers', at: 30, b: 'moire', tr: 'fold', p: 0.5 }, 'build', 3],
  ['08-lattice-gravity-flip', { a: 'lattice', at: 4, b: 'triangle', tr: 'gravity', p: 0.55 }, 'drop', 3],
  ['09-stairs-flatten-to-2d', { a: 'stairs', at: 14, b: 'towers', bAt: 24, tr: 'extrude', p: 0.58 }, 'build', 3],
  ['10-spiral', { a: 'spiral', at: 6 }, 'drop', 4, { palette: 'neon' }],
  ['11-moire-tiles-to-cube', { a: 'moire', at: 4, b: 'cube', tr: 'tiles', p: 0.5 }, 'drop', 3],
  ['12-lyrics-line', { a: 'triangle', at: 2 }, 'build', 2.6, { lyrics: true }],
  ['13-lyrics-hook-monument', { a: 'islands', at: 10 }, 'drop', 11.0, { lyrics: true }],
  ['14-shatter-into-lattice', { a: 'cube', at: 6, b: 'lattice', tr: 'shatter', p: 0.45 }, 'drop', 3, { palette: 'ember' }],
  ['15-mini', { a: 'stairs', at: 14 }, 'build', 3, { mode: 'mini' }],
  ['16-eclipse-monolith', { a: 'eclipse', at: 12 }, 'drop', 4],
  ['17-abyss-well', { a: 'abyss', at: 10 }, 'build', 4],
  ['18-midnight-cathedral', { a: 'cathedral', at: 8 }, 'calm', 4],
  ['19-cathedral-ice', { a: 'cathedral', at: 8 }, 'drop', 4, { palette: 'ice' }],
  ['20-day-to-night-eclipse', { a: 'towers', at: 30, b: 'eclipse', bAt: 12, tr: 'eclipse', p: 0.44 }, 'drop', 3],
  ['21-islands-rift-to-abyss', { a: 'islands', at: 10, b: 'abyss', bAt: 10, tr: 'rift', p: 0.46 }, 'drop', 3],
  ['22-stairs-eclipse-to-cathedral', { a: 'stairs', at: 14, b: 'cathedral', bAt: 8, tr: 'eclipse', p: 0.46 }, 'build', 3, { palette: 'ember' }],
  ['x-reveal', { a: 'islands', at: 10, b: 'towers', bAt: 30, tr: 'reveal', p: 0.5 }, 'calm', 3],
  ['x-twist', { a: 'stairs', at: 14, b: 'triangle', tr: 'twist', p: 0.4 }, 'calm', 3],
  ['x-morph', { a: 'towers', at: 30, b: 'spiral', tr: 'morph', p: 0.5 }, 'build', 3],
  ['x-paperfold', { a: 'islands', at: 10, b: 'cube', tr: 'paperfold', p: 0.4 }, 'calm', 3],
  ['x-invert', { a: 'spiral', at: 6, b: 'moire', tr: 'invert', p: 0.5 }, 'drop', 3],
  ['x-mirror', { a: 'cutouts', at: 8, b: 'towers', bAt: 30, tr: 'mirror', p: 0.45 }, 'build', 3],
  ['x-paper-30', { a: 'towers', at: 30, b: 'stairs', bAt: 14, tr: 'paper', p: 0.3 }, 'calm', 3],
  ['x-paper-50', { a: 'towers', at: 30, b: 'stairs', bAt: 14, tr: 'paper', p: 0.5 }, 'calm', 3],
  ['x-paper-70', { a: 'towers', at: 30, b: 'stairs', bAt: 14, tr: 'paper', p: 0.7 }, 'calm', 3],
];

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
    for (const [name, pose, section, secs, extra = {}] of SHOTS) {
      if (only && !name.includes(only)) continue;
      const mode = extra.mode || 'full';
      win.setContentSize(mode === 'mini' ? 320 : 1280, mode === 'mini' ? 180 : 720);
      await win.loadFile(file, { query: { shots: '1', design: 'paradox', mode, ...(extra.lyrics ? { lyrics: 'fixture' } : {}) }, hash: 't=0&section=' + section });
      const png = await contents.executeJavaScript(`(async () => {
        while (document.title !== 'ready') await new Promise(requestAnimationFrame);
        DotViz.setPalette(${JSON.stringify(extra.palette || 'dot')});
        view.inst.pose(${JSON.stringify(pose)});
        const fx = ${extra.lyrics ? 'globalThis.DotVizLyricFixture' : 'null'};
        const end = Math.round(${secs} * 60);
        for (let i = 1; i <= end; i++) {
          const time = i / 60;
          if (fx) lyrics = fx.state(time);
          const audio = DotVizAudio.fixture(time, ${JSON.stringify(section)});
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
        const gl = DotVizGL.gl, out = {}, px = new Uint8Array(4);
        const fx = globalThis.DotVizLyricFixture;
        for (const pose of [{ a: 'towers', at: 30 }, { a: 'eclipse', at: 12 }, { a: 'abyss', at: 10 }, { a: 'cathedral', at: 8 }, { a: 'towers', at: 30, b: 'eclipse', bAt: 12, tr: 'eclipse', p: 0.48 }, { a: 'islands', at: 10, b: 'abyss', bAt: 10, tr: 'rift', p: 0.46 }]) {
          view.inst.pose(pose);
          const times = [];
          for (let i = 1; i <= 150; i++) {
            const time = 8 + i / 60;
            lyrics = fx.state(time);
            const audio = DotVizAudio.fixture(time, 'drop');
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
