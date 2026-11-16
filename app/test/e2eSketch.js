// Hidden Sketch to change (§184): /sketch shows the masked page; marks and a note go to chat's /restyle with the picture.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, tabs, loaded, P0, mainExports }) => {
  const sketch = require('../sketch-page'), W = mainExports.windowOf(P0), chat = require('../chat-store').of(P0), previous = tabs.activeId();
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>Shop</title><body style="font:20px sans-serif"><aside style="float:left;width:200px;height:400px;background:#cde">Ads</aside><main>Products</main><label>Password <input type="password" value="hunter2"></label>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  let tab, sent = null; const realBar = chat.barSend;
  try {
    tab = tabs.create({ url: 'http://127.0.0.1:' + server.address().port + '/shop' }); await loaded(tab); tabs.wcOf(tab).setBackgroundThrottling(false); tabs.activate(tab);
    chat.barSend = async (text, pageTabs, extra) => { sent = { text, extra }; return { ok: true }; };
    const run = sketch.begin(W); await until(() => sketch.pending.has(W));
    const s = sketch.pending.get(W), ov = s.overlay.webContents; await until(() => !ov.isLoading() && ov.executeJavaScript("document.getElementById('page').complete && document.getElementById('page').naturalWidth > 0"));
    check('184 /sketch lays the page picture over the tab', JSON.stringify(s.overlay.getBounds()) === JSON.stringify(tabs.viewOf(tab).getBounds()));
    for (const [type, x, y] of [['mouseDown', 40, 60], ['mouseMove', 120, 160], ['mouseMove', 180, 260], ['mouseUp', 180, 260]]) ov.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
    await until(() => ov.executeJavaScript('window.__sketch.strokes.length === 1'));
    await ov.executeJavaScript("document.getElementById('note').value = 'hide the ads column'; document.getElementById('bar').requestSubmit(); true");
    await run; await until(() => sent, 10000);
    const a = sent && require('../page-selection').get(sent.extra.selectionId, P0, W.tabs);
    check('184 Restyle sends the sketch to chat as /restyle with the picture attached', !!sent && /^\/restyle Change this page to match my sketch: hide the ads column$/.test(sent.text) && !!a?.image?.data && W.dockOpen, sent);
    check('184 the overlay is gone and the page untouched', !sketch.pending.has(W) && await tabs.wcOf(tab).executeJavaScript("document.querySelector('aside').textContent === 'Ads'"));
    const again = sketch.begin(W); await until(() => sketch.pending.has(W)); const ov2 = sketch.pending.get(W).overlay.webContents; await until(() => !ov2.isLoading());
    for (const type of ['keyDown', 'keyUp']) ov2.sendInputEvent({ type, keyCode: 'Escape' });
    check('184 Escape cancels and sends nothing', (await again).error === 'cancelled' && !sketch.pending.has(W));
  } finally {
    chat.barSend = realBar; sketch.closeWindow(W);
    if (tab && tabs.has(tab)) tabs.close(tab, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
