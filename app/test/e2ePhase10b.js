// Hidden phase 10b (§224): two views of one drawing keep both edits, and epoch:page-policy (one blocking call per web frame)
// answers fast. A throwaway drawing and a loopback page only.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, tabs, loaded, P0 }) => {
  const docs = require('../docs'), T = require('../tabs'), ds = docs.of(P0), d = ds.drawings.add();
  const previous = tabs.activeId(), open = [], sleep = ms => new Promise(r => setTimeout(r, ms));
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Policy</title><p>ok'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    // two tabs of the same drawing, each drawing a rectangle of its own
    const url = T.normalizeInput('epoch://draw/' + d.id).url;
    for (let i = 0; i < 2; i++) { const id = tabs.create({ url, activate: true }); open.push(id); await loaded(id); tabs.wcOf(id).setBackgroundThrottling(false); await until(() => tabs.wcOf(id).executeJavaScript('window.__drawReady === true'), 8000); }
    const [A, B] = open;
    const drawIn = async (id, x0, y0, x1, y1) => {
      tabs.activate(id);
      const wc = tabs.wcOf(id), D = js => wc.executeJavaScript(js); wc.focus();
      let last = '';
      await until(async () => { const now = JSON.stringify(await D('window.EpochDraw.state().camera')); const same = now === last; last = now; await sleep(250); return same; }, 5000);
      const view = await D(`(() => { const s = window.EpochDraw.state(), r = document.querySelector('.draw-canvas').getBoundingClientRect(); return { cam: s.camera, l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
      const at = (x, y) => [Math.round(view.l + (x - view.cam.x) * view.cam.z + view.w / 2), Math.round(view.t + (y - view.cam.y) * view.cam.z + view.h / 2)];
      for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'r' });
      await sleep(30);
      const pts = [at(view.cam.x + x0, view.cam.y + y0), at(view.cam.x + (x0 + x1) / 2, view.cam.y + (y0 + y1) / 2), at(view.cam.x + x1, view.cam.y + y1)];
      wc.sendInputEvent({ type: 'mouseMove', x: pts[0][0], y: pts[0][1] }); await sleep(30);
      wc.sendInputEvent({ type: 'mouseDown', x: pts[0][0], y: pts[0][1], button: 'left', clickCount: 1 }); await sleep(30);
      for (const [x, y] of pts.slice(1)) { wc.sendInputEvent({ type: 'mouseMove', x, y, button: 'left' }); await sleep(20); }
      wc.sendInputEvent({ type: 'mouseUp', x: pts[2][0], y: pts[2][1], button: 'left', clickCount: 1 }); await sleep(80);
    };
    await drawIn(A, -220, -60, -80, 60);
    await drawIn(B, 80, -60, 220, 60);
    const els = () => ds.drawings.get(d.id)?.scene?.elements || [];
    check('224 two views of one drawing keep both edits', !!await until(async () => { await docs.flushBoards(P0, d.id); const e = els(); return e.length === 2 && e.every(x => x.type === 'rect'); }, 8000), els());
    const counts = async () => [await tabs.wcOf(A).executeJavaScript('window.EpochDraw.state().count'), await tabs.wcOf(B).executeJavaScript('window.EpochDraw.state().count')];
    check("224 each view shows the other view's edit", !!await until(async () => { const [a, b] = await counts(); return a === 2 && b === 2; }, 8000), await counts());

    // the parts of dot:page-policy (cloudflare.js), timed on a real frame
    const web = tabs.create({ url: base + '/', activate: true }); open.push(web); await loaded(web);
    const wc = tabs.wcOf(web), frame = wc.mainFrame; wc.setBackgroundThrottling(false);
    const part = fn => { try { return fn() ?? null; } catch { return null; } };
    const fns = { native: () => part(() => require('../cloudflare').forFrame(wc, frame)), scriptlets: () => part(() => require('../blocker').scriptletsForFrame(wc, frame)),
      privacy: () => part(() => require('../privacy-guard').forFrame(wc, frame)), site: () => part(() => require('../site-switches').forFrame(wc, frame)), volume: () => part(() => T.volumeOf(wc)) };
    const samples = Object.fromEntries([...Object.keys(fns), 'sum'].map(k => [k, []]));
    for (let i = 0; i < 50; i++) {
      let total = 0;
      for (const [k, fn] of Object.entries(fns)) { const t0 = process.hrtime.bigint(); fn(); const us = Number(process.hrtime.bigint() - t0) / 1000; samples[k].push(us); total += us; }
      samples.sum.push(total);
    }
    const stat = a => { const s = [...a].sort((x, y) => x - y); return { median: Math.round(s[s.length >> 1]), max: Math.round(s.at(-1)) }; };
    const timings = Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, stat(v)]));
    console.log('page-policy timing (µs)', JSON.stringify(timings));
    check('224 the page-load request answers in under 5 ms (median)', timings.sum.median < 5000, timings);
  } finally {
    for (const id of open) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
