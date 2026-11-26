// Hidden fixed-clock calm, build and drop captures for all nine visualizer designs.
'use strict';
const { app, BrowserWindow, nativeImage, ipcMain } = require('electron');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { resolve, join, isAbsolute } = require('node:path');
const output = process.argv[2];
if (process.type !== 'browser' || !output || !isAbsolute(output)) throw Error('Provide an absolute screenshot directory');
require('../internal-pages').register(ipcMain);
const data = mkdtempSync(join(tmpdir(), 'dot-visualizer-shots-'));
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
    const designs = await contents.executeJavaScript('DotViz.designs.map(item => item.id)');
    if (designs.length !== 9) throw Error('Expected nine designs');
    for (const design of designs) {
      const seen = new Set();
      for (const [section, t] of [['calm', 6], ['build', 6], ['drop', 1]]) {
        await win.loadFile(file, { query: { shots: '1', design, take: section }, hash: 't=' + t + '&section=' + section });
        const png = await contents.executeJavaScript(`(async () => {
          while (document.title !== 'ready') await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          if (!view.inst || view.needsFallback || !view.w) throw Error('Design did not initialize');
          return canvas.toDataURL();
        })()`);
        if (seen.has(png)) throw Error('Duplicate design state: ' + design + ' ' + section);
        seen.add(png);
        const image = nativeImage.createFromDataURL(png);
        if (image.isEmpty()) throw Error('Empty capture: ' + design);
        writeFileSync(join(output, design + '-' + section + '.png'), image.toPNG());
      }
    }
    for (const [mode, width, height] of [['home', 960, 540], ['mini', 320, 180]]) {
      win.setContentSize(width, height);
      await win.loadFile(file, { query: { shots: '1', mode }, hash: 't=6&section=build' });
      // The canvas itself, as for designs: a hidden window's compositor capture can come back blank.
      const png = await contents.executeJavaScript(`(async () => {
        while (document.title !== 'ready') await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        if (view.mode !== ${JSON.stringify(mode)} || !view.w || view.needsFallback) throw Error('Placement did not initialize');
        const probe = document.createElement('canvas'), g = probe.getContext('2d');
        probe.width = 64; probe.height = 36; g.drawImage(canvas, 0, 0, 64, 36);
        const d = g.getImageData(0, 0, 64, 36).data;
        let lo = 255, hi = 0;
        for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; lo = Math.min(lo, l); hi = Math.max(hi, l); }
        if (hi - lo < 8) throw Error('Blank placement capture: ' + ${JSON.stringify(mode)});
        if (view.mode !== 'home') return canvas.toDataURL();
        const home = document.createElement('canvas');
        home.width = canvas.width;
        home.height = canvas.height;
        const ctx = home.getContext('2d');
        ctx.drawImage(canvas, 0, 0);
        ctx.scale(home.width / 960, home.height / 540);
        ctx.fillStyle = '#09090a66';
        ctx.beginPath();
        ctx.roundRect(58, 60, 186, 104, 8);
        ctx.fill();
        ctx.fillStyle = '#f4f2ee';
        ctx.font = '500 62px system-ui';
        ctx.fillText('09:41', 68, 123);
        ctx.font = '13px system-ui';
        ctx.fillText('Thursday, November 26', 70, 147);
        return home.toDataURL();
      })()`);
      const image = nativeImage.createFromDataURL(png);
      if (image.isEmpty()) throw Error('Empty placement capture: ' + mode);
      writeFileSync(join(output, mode + '.png'), image.toPNG());
    }
    if (pageErrors.length) throw Error(pageErrors.join('\n'));
    console.log('29 visualizer screenshots passed');
  } finally {
    win.destroy();
  }
}).then(() => app.quit(), error => { console.error(error); process.exitCode = 1; app.quit(); });
