// Hidden fixed-clock calm, build and drop captures for all ten visualizer designs.
'use strict';
const { app, BrowserWindow, nativeImage, ipcMain } = require('electron');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { resolve, join, isAbsolute } = require('node:path');
const output = process.argv[2];
if (process.type !== 'browser' || !output || !isAbsolute(output)) throw Error('Provide an absolute screenshot directory');
require('../internal-pages').register(ipcMain);
const data = mkdtempSync(join(tmpdir(), 'epoch-visualizer-shots-'));
app.setPath('userData', data);
app.commandLine.appendSwitch('use-mock-keychain');
app.on('quit', () => rmSync(data, { recursive: true, force: true }));
setTimeout(() => app.exit(1), 90000).unref();
app.whenReady().then(async () => {
  app.dock?.hide();
  mkdirSync(output, { recursive: true });
  const win = new BrowserWindow({
    show: false, width: 960, height: 540, webPreferences: {
      sandbox: true, contextIsolation: true, backgroundThrottling: false,
      preload: resolve(__dirname, '../pages/preload-visualizer.js')
    }
  });
  try {
    const file = resolve(__dirname, '../pages/visualizer.html');
    const contents = win.webContents;
    const pageErrors = [];
    contents.on('console-message', e => { if (e.level === 'error') pageErrors.push(e.message); });
    await win.loadFile(file, { query: { shots: '1' }, hash: 't=12&section=calm' });
    const designs = await contents.executeJavaScript('EpochViz.designs.map(item => item.id)');
    if (designs.length !== 10) throw Error('Expected ten designs');
    let captures = 0;
    for (const design of designs) {
      const seen = new Set();
      // Each design's own lyrics (§285): a verse word mid-line and the chorus hook word, on the invented fixture song.
      for (const [section, t, lyrics] of [['calm', 6], ['build', 6], ['drop', 1], ['build', 2.6, 'verse'], ['drop', 10.5, 'chorus']]) {
        await win.loadFile(file, { query: { shots: '1', design, take: lyrics || section, ...(lyrics ? { lyrics: 'fixture' } : {}) },
          hash: 't=' + t + '&section=' + section });
        const png = await contents.executeJavaScript(`(async () => {
          while (document.title !== 'ready') await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          if (!view.inst || view.needsFallback || !view.w) throw Error('Design did not initialize');
          return canvas.toDataURL();
        })()`);
        if (seen.has(png)) throw Error('Duplicate design state: ' + design + ' ' + section);
        seen.add(png);
        captures++;
        const image = nativeImage.createFromDataURL(png);
        if (image.isEmpty()) throw Error('Empty capture: ' + design);
        writeFileSync(join(output, design + '-' + (lyrics ? 'lyrics-' + lyrics : section) + '.png'), image.toPNG());
      }
    }
    win.setContentSize(320, 180);
    await win.loadFile(file, { query: { shots: '1', mode: 'mini' }, hash: 't=6&section=build' });
    // The canvas itself, as for designs: a hidden window's compositor capture can come back blank.
    const miniPng = await contents.executeJavaScript(`(async () => {
      while (document.title !== 'ready') await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      if (view.mode !== 'mini' || !view.w || view.needsFallback) throw Error('Placement did not initialize');
      const probe = document.createElement('canvas'), g = probe.getContext('2d');
      probe.width = 64; probe.height = 36; g.drawImage(canvas, 0, 0, 64, 36);
      const d = g.getImageData(0, 0, 64, 36).data;
      let lo = 255, hi = 0;
      for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; lo = Math.min(lo, l); hi = Math.max(hi, l); }
      if (hi - lo < 8) throw Error('Blank placement capture: mini');
      return canvas.toDataURL();
    })()`);
    const miniImage = nativeImage.createFromDataURL(miniPng);
    if (miniImage.isEmpty()) throw Error('Empty placement capture: mini');
    writeFileSync(join(output, 'mini.png'), miniImage.toPNG());

    // Capture the real Home page (start.html with start.css and themes/theme.css) over the live visualizer iframe.
    const homeWin = new BrowserWindow({
      show: false, width: 960, height: 540, webPreferences: {
        sandbox: true, contextIsolation: true, backgroundThrottling: false
      }
    });
    try {
      const homeWC = homeWin.webContents;
      homeWC.on('console-message', e => { if (e.level === 'error') pageErrors.push(e.message); });
      await homeWin.loadFile(resolve(__dirname, '../pages/start.html'));
      homeWC.debugger.attach();
      await homeWC.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: 960, height: 540, deviceScaleFactor: 1, mobile: false
      });
      await homeWC.executeJavaScript(`(async () => {
        while (!window.EpochThemeHost || !document.querySelector('.dotted-clock')) await new Promise(requestAnimationFrame);
        await document.fonts.ready;
        EpochThemeHost.configure({ theme: 'dotted', current: 'weather', look: 'dark', visible: true, testing: true });
        if (!EpochThemeHost.freeze({ design: 'weather', look: 'dark', moment: 'launch', t: 1, shape: 1, state: 'start',
          time: ${Date.UTC(2026, 10, 5, 14, 22)}, weather: { temp: 12, condition: 'Light rain', icon: 'rain' } })) {
          throw Error('Dotted Home freeze failed');
        }
        const frame = document.createElement('iframe');
        frame.id = 'epoch-viz-home';
        frame.src = 'visualizer.html?shots=1&mode=home#t=6&section=build';
        frame.setAttribute('aria-hidden', 'true');
        frame.tabIndex = -1;
        frame.inert = true;
        Object.assign(frame.style, {
          position: 'fixed', inset: '0', width: '100%', height: '100%',
          border: '0', pointerEvents: 'none', zIndex: '40'
        });
        document.body.append(frame);
        await new Promise((resolve, reject) => {
          frame.onload = resolve;
          frame.onerror = () => reject(Error('Home visualizer iframe failed to load'));
        });
      })()`);
      const child = homeWC.mainFrame.frames.find(f => f.url.includes('visualizer.html?shots=1&mode=home'));
      if (!child) throw Error('Home visualizer subframe missing');
      await child.executeJavaScript(`(async () => {
        while (document.title !== 'ready') await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        // Home captures the composited iframe. Its fixed canvas can be ready
        // while the page-entry animation is still changing opacity and position.
        await Promise.all(document.body.getAnimations()
          .filter(animation => animation.animationName === 'page-entry')
          .map(animation => animation.finished));
        if (view.mode !== 'home' || !view.w || view.needsFallback) throw Error('Home visualizer did not initialize');
      })()`);
      const homeCheck = await homeWC.executeJavaScript(`(async () => {
        const frame = document.getElementById('epoch-viz-home');
        frame.classList.add('ready', 'playing');
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const stage = document.querySelector('.dotted-stage');
        const main = document.querySelector('.dotted-home');
        const clockBlock = document.querySelector('.dotted-clock-block');
        const clock = document.querySelector('.dotted-clock');
        const weather = document.querySelector('.dotted-weather');
        // The weather text inherits its new foreground once the iframe is ready.
        await Promise.all(main.getAnimations({ subtree: true })
          .filter(animation => animation.transitionProperty === 'color')
          .map(animation => animation.finished));
        return {
          stageVis: getComputedStyle(stage).visibility,
          frameOpacity: getComputedStyle(frame).opacity,
          mainZ: Number(getComputedStyle(main).zIndex),
          frameZ: Number(getComputedStyle(frame).zIndex),
          scrimBg: getComputedStyle(clockBlock).backgroundColor,
          clockColor: getComputedStyle(clock).color,
          clockText: clock.textContent.trim(),
          weatherHidden: weather.hidden
        };
      })()`);
      if (homeCheck.stageVis !== 'hidden' || homeCheck.frameOpacity !== '1' || !(homeCheck.mainZ > homeCheck.frameZ) ||
          homeCheck.scrimBg === 'rgba(0, 0, 0, 0)' || homeCheck.clockColor !== 'rgb(244, 242, 238)' || !homeCheck.clockText || homeCheck.weatherHidden) {
        throw Error('Real Home layout/start.css did not apply: ' + JSON.stringify(homeCheck));
      }
      const shot = await homeWC.debugger.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const homeBuf = Buffer.from(shot.data, 'base64');
      const homeImage = nativeImage.createFromBuffer(homeBuf);
      if (homeImage.isEmpty()) throw Error('Empty placement capture: home');
      const { width, height } = homeImage.getSize();
      const bmp = homeImage.toBitmap();
      let lo = 255, hi = 0;
      for (let i = 0; i < bmp.length; i += 4) {
        const l = (bmp[i] + bmp[i + 1] + bmp[i + 2]) / 3;
        if (l < lo) lo = l;
        if (l > hi) hi = l;
      }
      if (hi - lo < 24 || width !== 960 || height !== 540) {
        throw Error('Blank or mis-sized Home capture: ' + JSON.stringify({ width, height, lo, hi }));
      }
      writeFileSync(join(output, 'home.png'), homeBuf);
    } finally {
      if (!homeWin.isDestroyed()) {
        try { if (homeWin.webContents.debugger.isAttached()) homeWin.webContents.debugger.detach(); } catch {}
        homeWin.destroy();
      }
    }
    if (pageErrors.length) throw Error(pageErrors.join('\n'));
    console.log((captures + 2) + ' visualizer screenshots passed');
  } finally {
    win.destroy();
  }
}).then(() => app.quit(), error => { console.error(error); process.exitCode = 1; app.quit(); });
