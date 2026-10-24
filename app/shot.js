// Screenshot QA mode: `electron . --shot <dir>` (main.js calls run). Five scenes at two window sizes plus six pass-3 scenes
// at the first size (16 PNGs), each one PNG of the whole window (tab view + shell view composited). OWNER: MAIN builder. Contract: ARCHITECTURE.md 13.6.
// Drives the app only through public hooks: focusShell (ui:focus), sendInputEvent keys and the 13.8 DOM hooks.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { nativeImage } = require('electron');

const SIZES = [[1280, 800], [1440, 900]];
const SETTLE_MS = 300; // one or two frames after the DOM says ready
const TITLE = 'Account settings';
const FIXTURE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>${TITLE}</title>
<style>body{font:16px/1.55 -apple-system,system-ui,sans-serif;color:#1d1d1f;max-width:560px;margin:72px auto;padding:0 24px}
label{display:block;margin:28px 0 6px;font-size:14px;color:#555}input{font:inherit;width:100%;box-sizing:border-box;
padding:9px 12px;border:1px solid #ccc;border-radius:8px}button{font:inherit;margin-top:28px;padding:9px 16px;border:0;
border-radius:8px;background:#c9302c;color:#fff}</style>
<h1>Account settings</h1><p>A small fixture page for the dot browser screenshot run. Nothing here is real.</p>
<label for="q">Search</label><input id="q" name="q" type="search" placeholder="Search settings">
<button type="button">Delete account</button>`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(what, fn, ms = 10000) {
  for (const t0 = Date.now(); ;) {
    try { if (await fn()) return; } catch {}
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for ' + what);
    await sleep(50);
  }
}

/** Device pixels of a capture. capturePage hands back a 1x-tagged bitmap in device pixels; k covers either tagging. */
function pixels(img) {
  const buf = img.toBitmap(), { width, height } = img.getSize(), k = Math.sqrt(buf.length / 4 / (width * height));
  if (!width || !height || !buf.length) throw new Error('empty capture');
  return { buf, w: Math.round(width * k), h: Math.round(height * k) };
}

/**
 * Window-sized BGRA buffer: opaque #09090a, the tab image copied in at row y0, the shell image blended over it from row 0.
 * toBitmap() is BGRA with premultiplied alpha, so per channel out = s + d * (255 - sA) / 255.
 * @param {{buf:Buffer,w:number,h:number}} s shell  @param {{buf:Buffer,w:number,h:number}} t tab
 */
function composite(s, t, W, H, y0) {
  const out = Buffer.alloc(W * H * 4, Buffer.from([0x0a, 0x09, 0x09, 0xff]));
  const row = Math.min(t.w, W) * 4;
  for (let y = 0; y < t.h && y0 + y < H; y++) t.buf.copy(out, (y0 + y) * W * 4, y * t.w * 4, y * t.w * 4 + row);
  for (let y = 0, sw = Math.min(s.w, W); y < Math.min(s.h, H); y++) {
    for (let x = 0; x < sw; x++) {
      const i = (y * s.w + x) * 4, o = (y * W + x) * 4, k = 255 - s.buf[i + 3];
      for (let c = 0; c < 4; c++) out[o + c] = Math.min(255, s.buf[i + c] + Math.round(out[o + c] * k / 255));
    }
  }
  return out;
}

/** @returns {Promise<{scale:number, files:string[]}>} rejects on any failure */
async function run({ win, shellView, tabs, agent, layout, focusShell, stopAgent, barH, dir }) {
  fs.mkdirSync(dir, { recursive: true });
  const swc = shellView.webContents;
  // The window is never focused, so :focus styles would be missing from every shot; Puppeteer uses the same switch.
  swc.debugger.attach();
  await swc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  const S = js => swc.executeJavaScript(js);
  const visible = sel => S(`(e => !!e && !e.hidden && e.getClientRects().length > 0)(document.querySelector(${JSON.stringify(sel)}))`);
  const press = keyCode => { for (const type of ['keyDown', 'keyUp']) swc.sendInputEvent({ type, keyCode }); };
  const overlay = open => until(open ? 'the overlay' : 'the overlay to close', () => (shellView.getBounds().height > barH) === open);
  const typed = text => until('command text', () => S(`document.activeElement?.id === 'cmd' && document.activeElement.value === ${JSON.stringify(text)}`));
  const files = [];
  let scale = 1;
  const type = text => { for (const ch of text) swc.sendInputEvent({ type: 'char', keyCode: ch }); };
  const gone = sel => until(sel + ' to close', async () => !await visible(sel));

  /** Pass-3 scenes (14.10), first size only: omnibox, find, download card, permission card, space list, settings page. */
  async function pass3(p, wc) {
    focusShell('address');
    type('account');
    await until('#suggest', () => visible('#suggest'));
    await overlay(true);
    await sleep(SETTLE_MS);
    await shoot(p + '6-omnibox');
    press('Escape'); await gone('#suggest'); press('Escape');
    // the second Esc must land before find opens, or the Esc ladder closes find again (a race under load)
    await until('the address to let go', () => S(`document.activeElement !== document.querySelector('#address')`));
    await overlay(false);

    focusShell('find');
    await until('#find', () => visible('#find'));
    type('account');
    await until('#findCount', () => S(`/\\d/.test(document.querySelector('#findCount').textContent)`));
    await sleep(SETTLE_MS);
    await shoot(p + '7-find');
    press('Escape'); await gone('#find');

    wc.downloadURL(url + 'report.pdf');
    await until('the download card', () => visible('#prompt'));
    await sleep(SETTLE_MS);
    await shoot(p + '8-download');
    press('Escape'); await gone('#prompt'); // Esc = the card's safe choice: cancel

    wc.executeJavaScript('Notification.requestPermission()', true).catch(() => {});
    await until('the permission card', () => visible('#prompt'));
    await sleep(SETTLE_MS);
    await shoot(p + '9-permission');
    press('Escape'); await gone('#prompt'); // deny (a throwaway profile)

    focusShell('command', '/space');
    await typed('/space');
    press('Return');
    await until('#list', () => visible('#list'));
    await overlay(true);
    await sleep(SETTLE_MS);
    await shoot(p + '10-spaces');
    press('Escape'); await gone('#list');
    await overlay(false);

    const set = tabs.openSettings(), swv = tabs.viewOf(set).webContents;
    await until('the settings page', () => !swv.isLoading() && swv.executeJavaScript(`document.fonts.ready.then(() => !!document.querySelector('#about'))`));
    await sleep(800);
    await shoot(p + '11-settings');
    tabs.close(set);
  }

  async function shoot(name) {
    const tab = tabs.viewOf(tabs.activeId());
    if (!tab) throw new Error('no active tab');
    const [s, t] = (await Promise.all([swc.capturePage(), tab.webContents.capturePage()])).map(pixels);
    scale = s.w / shellView.getBounds().width;
    const [cw, ch] = win.getContentSize(), W = Math.round(cw * scale), H = Math.round(ch * scale);
    const out = composite(s, t, W, H, Math.round(barH * scale));
    const png = nativeImage.createFromBitmap(out, { width: W, height: H, scaleFactor: scale }).toPNG({ scaleFactor: scale });
    if (!png.length) throw new Error('empty PNG for ' + name);
    const file = path.join(dir, name + '.png');
    fs.writeFileSync(file, png);
    files.push(file);
  }

  const server = http.createServer((req, res) => {
    if (req.url === '/report.pdf') { // a download for the prompt card scene; it is always cancelled
      res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="report.pdf"', 'content-length': 2300000 });
      return res.end(Buffer.alloc(2300000));
    }
    res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(FIXTURE);
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    for (const [w, h] of SIZES) {
      const p = `${w}x${h}-`;
      win.setContentSize(w, h);
      layout();
      const [cw, ch] = win.getContentSize();
      if (cw !== w || ch !== h) process.stderr.write(`shot: asked for ${w}x${h}, the window is ${cw}x${ch}\n`);

      // 1 · home tab idle
      const home = tabs.homeTab({ create: true });
      tabs.activate(home);
      await tabs.homeState(home);
      await overlay(false);
      await S('document.fonts.ready.then(() => true)');
      await sleep(1500);
      await shoot(p + '1-home');

      // 2 · "/" menu open
      focusShell('command', '/');
      await until('#menu', () => visible('#menu'));
      await overlay(true);
      await sleep(SETTLE_MS);
      await shoot(p + '2-menu');

      // 3 · web tab
      press('Escape');
      await until('#menu to close', async () => !await visible('#menu'));
      await overlay(false);
      const web = tabs.create({ url });
      const wc = tabs.viewOf(web).webContents;
      await until('the fixture to load', () => !wc.isLoading() && wc.getURL() === url);
      await until('the shell to show the tab', () => S(`document.querySelector('#tabs .tab[aria-selected=true] .t')?.textContent === ${JSON.stringify(TITLE)}`));
      await sleep(500);
      await shoot(p + '3-web');

      // 4 · agent confirm card (fake model: one risky click, then nothing ever again)
      let calls = 0;
      agent.setProvider({
        name: 'shot', available: () => true,
        complete: () => (calls++ ? new Promise(() => {}) : Promise.resolve({ stop_reason: 'tool_use', content: [
          { type: 'text', text: 'Looking for the delete button.' },
          { type: 'tool_use', id: 'shot_1', name: 'click', input: { text: 'Delete account' } }] }))
      });
      try {
        focusShell('command', '/do delete the account');
        await typed('/do delete the account');
        press('Return');
        await until('#confirm', () => visible('#confirm'));
        await overlay(true);
        await sleep(SETTLE_MS);
        await shoot(p + '4-confirm');
      } finally {
        stopAgent();
        agent.setProvider(agent.providers.anthropic);
      }
      await until('the run to stop', async () => !await S(`!!document.querySelector('.thinking')`));

      // 5 · /key field (Esc closes the panel; a second Esc covers a confirm card the shell kept open)
      for (let i = 0; i < 3 && await visible('#agent'); i++) { press('Escape'); await sleep(150); }
      await until('#agent to close', async () => !await visible('#agent'));
      await overlay(false);
      focusShell('command', '/key');
      await typed('/key');
      press('Return');
      await until('#key', () => visible('#key'));
      await overlay(false);
      await sleep(SETTLE_MS);
      await shoot(p + '5-key');
      press('Escape');
      await until('#key to close', async () => !await visible('#key'));

      if (w === SIZES[0][0]) await pass3(p, wc);
      tabs.close(web);
    }
    return { scale, files };
  } finally { server.close(); }
}

module.exports = { run };

// `node shot.js`: assert-based check of the compositing (plain Node; capture itself needs `npm run shot`).
if (require.main === module) {
  const assert = require('node:assert');
  const px = (...p) => Buffer.from(p.flat());
  // 2x3 window, bar 1 row. Shell: half-transparent blue (premultiplied [128,0,0,128]) then fully transparent.
  const shell = { buf: px([128, 0, 0, 128], [0, 0, 0, 0]), w: 2, h: 1 };
  const tab = { buf: px([1, 2, 3, 255], [4, 5, 6, 255], [7, 8, 9, 255], [10, 11, 12, 255], [99, 99, 99, 255], [99, 99, 99, 255]), w: 2, h: 3 };
  assert.deepStrictEqual([...composite(shell, tab, 2, 3, 1)], [
    133, 4, 4, 255, 10, 9, 9, 255,     // row 0: blue over #09090a, then #09090a showing through
    1, 2, 3, 255, 4, 5, 6, 255,        // rows 1-2: the tab from its first row; its third row falls off the window
    7, 8, 9, 255, 10, 11, 12, 255]);
  // overlay case: the shell covers the tab rows too
  const cover = { buf: px([0, 0, 0, 0], [0, 0, 0, 0], [50, 50, 50, 255], [0, 0, 0, 0]), w: 2, h: 2 };
  assert.deepStrictEqual([...composite(cover, tab, 2, 2, 1)].slice(8), [50, 50, 50, 255, 4, 5, 6, 255]);
  console.log('shot composite self-check ok');
}
