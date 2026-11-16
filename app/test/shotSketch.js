// One capture of Sketch to change (§184): the page's masked picture with the owner's marks and the note bar.
'use strict';
const http = require('node:http');
module.exports = async ({ p, tabs, loaded, until, shoot, sleep, settle, W }) => {
  const sketch = require('../sketch-page'), previous = tabs.activeId();
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>Harbour shop</title><body style="margin:0;font:18px sans-serif;background:#fff;color:#222"><header style="padding:18px 32px;border-bottom:1px solid #ddd;font-weight:600">Harbour shop</header><div style="display:flex"><aside style="width:260px;min-height:640px;background:#f2e6d0;padding:24px;box-sizing:border-box">Sponsored<br><br>Deals of the day<br><br>Newsletter</aside><main style="padding:32px;flex:1"><h1 style="margin-top:0">Rain jackets</h1><p>Light, packable, and warm enough for the coast.</p></main></div>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  let tab, run;
  try {
    tab = tabs.create({ url: 'http://127.0.0.1:' + server.address().port + '/' }); await loaded(tab); tabs.activate(tab); await sleep(400);
    run = sketch.begin(W); await until('sketch open', () => sketch.pending.has(W));
    const ov = sketch.pending.get(W).overlay.webContents; await until('sketch picture', () => !ov.isLoading() && ov.executeJavaScript("document.getElementById('page').complete && document.getElementById('page').naturalWidth > 0"));
    const loop = []; for (let i = 0; i <= 24; i++) { const a = i / 24 * Math.PI * 2; loop.push([150 + Math.cos(a) * 125, 330 + Math.sin(a) * 250]); }
    ov.sendInputEvent({ type: 'mouseDown', x: Math.round(loop[0][0]), y: Math.round(loop[0][1]), button: 'left', clickCount: 1 }); await sleep(30);
    for (const [x, y] of loop) { ov.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y), button: 'left' }); await sleep(8); }
    ov.sendInputEvent({ type: 'mouseUp', x: loop.at(-1)[0], y: loop.at(-1)[1], button: 'left', clickCount: 1 });
    await until('sketch stroke', () => ov.executeJavaScript('window.__sketch.strokes.length === 1'));
    await ov.executeJavaScript("document.getElementById('note').value = 'Hide this sidebar and widen the products'; true");
    await sleep(settle); await shoot(p + 'sketch-change', [sketch.pending.get(W).overlay]);
  } finally {
    sketch.closeWindow(W); if (run) await run.catch(() => {});
    if (tab && tabs.has(tab)) tabs.close(tab, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
