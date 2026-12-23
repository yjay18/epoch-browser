// Screenshot QA mode: electron . --shot <dir>. Each PNG composites the tab, panels
// and shell. The default run repeats the five basic scenes at a second size.
// Named passes and --motion have separate coverage. See docs/areas/tests.md.
// Pass-4 scenes use only local fakes (a tiny streaming chat server, a fixture import profile, a fake key in the
// throwaway profile's mock keychain); nothing real is called.
// Drives the app only through public hooks: focusShell (ui:focus), sendInputEvent keys and the 13.8 DOM hooks.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { nativeImage } = require('electron');
const { homeReady, withCity } = require('./test/home-harness');

const SIZES = [[1280, 800], [1440, 900]];
const MOTION = process.argv.includes('--motion'); // slow-motion frames (§76) only on request: they outlast the normal run's deadline
const W3_ANSWERS = { rewrite: 'Hello world. Thanks for the quick note, see you on Friday.', space: 'The Fresnel lens guided ships past the reef at night [1], and keepers read the tide from a brass gauge [1].', video: '[0:01] A welcome at the harbour\n[0:20] The tide turns at the lighthouse\n[0:41] A short goodbye' };
const EXPECTED_PNGS = 538;
const DEFAULT_SHOT_CHUNKS = 4;
// All 68 full-sweep 1280x800 passes in serial order with recounted approximate scene weights.
const FULL_PASS_SPECS = [
  ['pass3', 8], ['pass4', 8], ['pass45', 7, true], ['pass46', 5], ['pass5a', 6, true], ['pass5b', 13],
  ['pass5c', 7], ['pass5d', 6], ['pass5e', 1], ['pass5f', 6, true], ['passD1', 7], ['pass6', 7],
  ['passTabs', 9], ['passFS', 3], ['passExt', 3], ['passFill', 2],
  ['passA', 13], ['passB', 4], ['passC', 7], ['passD', 7], ['passE', 5], ['passF', 9], ['passR4', 10],
  ['passRestyle', 4], ['passWave2Nav', 6], ['passWave2Keys', 8], ['passWave2Apps', 7],
  ['passWave3Guard', 4], ['passWave3Ai', 6], ['passWave3Import', 4], ['passWave4Layout', 9],
  ['passWave4Sources', 5], ['passWave4Local', 9], ['passWave5Base', 2], ['passWave5Listen', 7],
  ['passWave5Image', 7], ['passWave5Voice', 7],
  ['passW6Tabs', 9], ['passW6Ui', 4], ['passW6Spaces', 2], ['passW6Downloads', 6], ['passW6Browse', 4],
  ['passW6ChatUi', 4], ['passW6Widget', 1], ['passW6Mem', 3], ['passW6Aiset', 3], ['passW6Reasoning', 1],
  ['passW6Sched', 2], ['passW6SchedPanel', 10], ['passW7Wview', 4], ['passW7Wcar', 4], ['passW7LabClean', 1],
  ['passW7YesCards', 5], ['passW7Restyle', 2], ['passW8Restyle', 1], ['passW8Mention', 1], ['passW8Google', 2],
  ['passW8Widgets', 6], ['passW28Designs', 15], ['passW8ChatView', 2], ['passW8Tabs2', 1],
  ['passW9Docs', 55], ['passW26Settings', 40], ['passW75Menus', 9], ['passW76DrawText', 4],
  ['passMaterials', 74], ['passAiOff', 11], ['passFeedback', 1]
];
function parseChunk(spec) {
  if (!spec) return null;
  const m = /^(\d+)\/(\d+)$/.exec(String(spec).trim());
  if (!m) throw new Error('Invalid EPOCH_SHOT_CHUNK: ' + spec);
  const index = Number(m[1]), total = Number(m[2]);
  if (!Number.isInteger(index) || !Number.isInteger(total) || total < 1 || index < 1 || index > total)
    throw new Error('Invalid EPOCH_SHOT_CHUNK: ' + spec);
  return { index: index - 1, total };
}
function shotChunks(total = DEFAULT_SHOT_CHUNKS, specs = FULL_PASS_SPECS) {
  if (!Number.isInteger(total) || total < 1 || total > specs.length)
    throw new Error('Invalid shot chunk count: ' + total);
  const totalWeight = specs.reduce((s, x) => s + x[1], 0);
  const out = [];
  let start = 0, doneWeight = 0;
  for (let c = 0; c < total; c++) {
    const remaining = total - c;
    const maxEnd = specs.length - (remaining - 1);
    if (c === total - 1) {
      const items = specs.slice(start);
      out.push({ index: c, total, passes: items.map(x => x[0]), weight: totalWeight - doneWeight });
      break;
    }
    const target = (totalWeight - doneWeight) / remaining;
    let w = 0, end = start;
    while (end < maxEnd) {
      const nextW = w + specs[end][1];
      if (end > start && Math.abs(nextW - target) > Math.abs(w - target)) break;
      w = nextW; end++;
      if (w >= target) break;
    }
    out.push({ index: c, total, passes: specs.slice(start, end).map(x => x[0]), weight: w });
    doneWeight += w; start = end;
  }
  return out;
}
function checkInventory(files) {
  const names = new Set(files.map(file => path.basename(file)));
  if (files.length !== EXPECTED_PNGS || names.size !== files.length)
    throw new Error(`Expected ${EXPECTED_PNGS} PNGs, captured ${files.length} with ${names.size} distinct names`);
  for (const [index, [w, h]] of SIZES.entries()) {
    const prefix = w + 'x' + h + '-';
    const expected = index ? 5 : EXPECTED_PNGS - 5;
    const count = [...names].filter(name => name.startsWith(prefix)).length;
    if (count !== expected) throw new Error(`Expected ${expected} scenes at ${w}x${h}, captured ${count}`);
  }
}
const ONLY = process.env.EPOCH_SHOT_PASSES ? process.env.EPOCH_SHOT_PASSES.split(',').filter(Boolean) : null;
const CHUNK = parseChunk(process.env.EPOCH_SHOT_CHUNK);
const SETTLE_MS = 600; // a few frames after the DOM says ready; 300 ms caught stale frames on a loaded machine
const TITLE = 'Account settings';
const FIXTURE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>${TITLE}</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23ff6a2b'/%3E%3Cpath d='M9 9h9a7 7 0 0 1 0 14H9z' fill='white'/%3E%3C/svg%3E">
<style>body{font:16px/1.55 -apple-system,system-ui,sans-serif;color:#1d1d1f;max-width:560px;margin:72px auto;padding:0 24px}
label{display:block;margin:28px 0 6px;font-size:14px;color:#555}input{font:inherit;width:100%;box-sizing:border-box;
padding:9px 12px;border:1px solid #ccc;border-radius:8px}button{font:inherit;margin-top:28px;padding:9px 16px;border:0;
border-radius:8px;background:#c9302c;color:#fff}</style>
<h1>Account settings</h1><p>A small fixture page for the Epoch Browser screenshot run. Nothing here is real.</p>
<label for="q">Search</label><input id="q" name="q" type="search" placeholder="Search settings">
<button type="button">Delete account</button>`;

// pass D1 fixtures: a playing canvas-stream video, a reading page, a form with misspellings and a one-page PDF
const D1_PAGES = {
  '/d1/video': `<!doctype html><meta charset="utf-8"><title>Morning ride</title><style>body{margin:0;background:#0d0d0f;color:#ddd;font:15px system-ui;display:grid;place-items:center;height:100vh}video{width:min(80vw,960px);border-radius:10px;background:#000}</style>
<video id=v muted autoplay playsinline width=960 height=540></video><script>const c=document.createElement('canvas');c.width=960;c.height=540;const g=c.getContext('2d');let n=0;
setInterval(()=>{const t=n++/25;const s=g.createLinearGradient(0,0,960,540);s.addColorStop(0,'#1b2a4a');s.addColorStop(1,'#ff6a2b');g.fillStyle=s;g.fillRect(0,0,960,540);g.fillStyle='rgba(255,255,255,.85)';g.beginPath();g.arc(480+260*Math.cos(t),270+120*Math.sin(t),46,0,7);g.fill();},40);
v.srcObject=c.captureStream(25);v.play().catch(()=>{});</script>`,
  '/d1/read': `<!doctype html><meta charset="utf-8"><title>Reading list</title><style>body{margin:0;background:#f6f4ef;color:#222;font:16px/1.6 Georgia,serif}main{max-width:620px;margin:48px auto;padding:0 28px}h1{font:600 30px/1.2 system-ui;margin:0 0 6px}.by{color:#777;font:13px system-ui;margin-bottom:28px}</style>
<main><h1>In defence of dense desktops</h1><p class="by">6 min read · Saved for later</p><p>Two windows side by side are the oldest trick on a desktop: the source on one side, the notes on the other.</p><p>A browser that splits a window keeps both in one place, with one bar that follows the side you are working in.</p><p>Close one side and the other takes the room back.</p></main>`,
  '/d1/spell': `<!doctype html><meta charset="utf-8"><title>Feedback</title><style>body{margin:0;background:#fff;color:#222;font:15px system-ui}main{max-width:620px;margin:48px auto;padding:0 28px}label{display:block;font-weight:600;margin-bottom:8px}textarea{width:100%;height:160px;font:16px/1.5 system-ui;padding:12px;border:1px solid #ccc;border-radius:8px}</style>
<main><h1>Send feedback</h1><label for=t>Your message</label><textarea id=t spellcheck=true>Teh new split view is grate, and the PDF viewr works nicely.</textarea></main>`
};
// autofill (42): a checkout with a card section and a shipping address
const FILL_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Checkout</title>
<style>body{margin:0;background:#f5f5f7;color:#1d1d1f;font:15px/1.5 -apple-system,system-ui,sans-serif}main{max-width:520px;margin:40px auto;padding:0 24px}
h1{font-size:26px;margin:0 0 4px}p{color:#666;margin:0 0 20px}section{background:#fff;border-radius:12px;padding:4px 20px 20px;margin:0 0 18px;box-shadow:0 1px 2px rgba(0,0,0,.08)}
h2{font-size:15px;margin:16px 0 0}label{display:block;margin:12px 0 4px;font-size:13px;color:#555}.row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
input{font:inherit;width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid #ccc;border-radius:8px;background:#fff}input:focus{outline:2px solid #0a66d8;outline-offset:-1px}</style>
<main><h1>Checkout</h1><p>A fixture page for the screenshot run. Nothing here is real.</p><form>
<section><h2>Payment</h2><label for=n>Card number</label><input id=n name=ccnumber autocomplete=cc-number inputmode=numeric>
<div class=row><div><label for=e>Expiry</label><input id=e name=ccexp autocomplete=cc-exp placeholder="MM / YY"></div><div><label for=c>CVC</label><input id=c name=cccsc autocomplete=cc-csc></div></div>
<label for=h>Name on card</label><input id=h name=ccname autocomplete=cc-name></section>
<section><h2>Shipping</h2><label for=f>Full name</label><input id=f name=name autocomplete="shipping name">
<label for=a>Address</label><input id=a name=line1 autocomplete="shipping address-line1">
<div class=row><div><label for=t>City</label><input id=t name=city autocomplete="shipping address-level2"></div><div><label for=z>Postcode</label><input id=z name=zip autocomplete="shipping postal-code"></div></div></section>
</form></main>`;
// Local messages stand-in: never capture an owner's conversations or load a real provider for a shot.
const PANEL_PAGE = `<!doctype html><title>Messages</title><style>
body{margin:0;background:#101817;color:#e3e9e7;font:16px system-ui}main{display:flex;height:100vh}.chats{width:300px;flex:none;border-right:1px solid #2d3734}h2{font-size:20px;padding:20px;margin:0}.chat{padding:20px;border-top:1px solid #25302d}.chat small{display:block;color:#869690;margin-top:8px}article{flex:1;display:flex;flex-direction:column;background:#0b1310}header,footer{padding:20px;background:#1b2923}footer{margin-top:auto;color:#9aaca1}.thread{padding:30px 20px}.message{max-width:70%;padding:14px;background:#24372e;border-radius:12px;margin:16px 0}.sent{margin-left:auto;background:#185b43}@media(max-width:899px){article{display:none}.chats{width:100%}}</style><main><section class="chats"><h2>Messages</h2><div class="chat">Studio team<small>The next design review is ready.</small></div><div class="chat">Weekend plans<small>See you on Saturday</small></div><div class="chat">Notes<small>Saved links and ideas</small></div></section><article><header>Studio team</header><div class="thread"><div class="message">The next design review is ready.</div><div class="message sent">I’ll take a look this afternoon.</div><div class="message">Thanks. The updated layouts are in the shared folder.</div></div><footer>Type a message</footer></article></main>`;
// the tab pass: the strip's pages (path -> title, favicon colour, favicon letters), each the reading page under its title
const TAB_PAGES = { mail: ['Inbox', 'e06c75', 'M'], cal: ['Calendar', '5aa9e6', '31'], keepers: ['Lighthouse keepers of the north coast', '2f6f9f', 'L'],
  tides: ['Tide tables', '3a9d8f', 'T'], map: ['Harbour map', '7bc47f', 'H'], ferry: ['Ferry times', 'e6c35a', 'F'], knots: ['Knots and splices', 'c792ea', 'K'],
  radio: ['Harbour radio', 'ff6a2b', 'R'], shanty: ['Sea shanties', '8a6d3b', 'S'] };
function TAB_PAGE(slug) {
  const [t, c, l] = TAB_PAGES[slug] || ['Page', '888888', ''];
  const icon = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#${c}"/><text x="16" y="22" font-family="Helvetica,Arial" font-size="${l.length > 1 ? 14 : 18}" font-weight="700" fill="#fff" text-anchor="middle">${l}</text></svg>`);
  return D1_PAGES['/d1/read'].replace('<title>Reading list</title>', `<title>${t}</title><link rel="icon" href="${icon}">`);
}
function D1_PDF() {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>'];
  const stream = 'BT /F1 28 Tf 72 700 Td (Quarterly report) Tj 0 -40 Td /F1 14 Tf (A fixture PDF shown in the tab by the built-in viewer.) Tj ET';
  objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let s = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(s + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`, 'latin1');
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(what, fn, ms = 30000) {
  let timer, finished = false;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out waiting for ' + what)), ms); });
  try {
    await Promise.race([timeout, (async () => {
      while (!finished) {
        try { if (await fn()) return; } catch {}
        if (!finished) await sleep(50);
      }
    })()]);
  } finally { finished = true; clearTimeout(timer); }
}
// A new WebContents can report idle at about:blank before its requested navigation starts.
async function tabReady(wc, url) {
  return !wc.isDestroyed() && !wc.isLoading() && wc.getURL() === url && wc.executeJavaScript(`document.readyState === 'complete'`);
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
function composite(s, t, W, H, y0, layers = [], shellOffset = { x0: 0, y0: 0 }, tabX = 0, aboveShell = []) {
  const out = Buffer.alloc(W * H * 4, Buffer.from([0x0a, 0x09, 0x09, 0xff]));
  // the tab at (0, y0), then opaque layers on top (the chat side panel, a peeked ghost) at their own (x0, y0)
  for (const { px: l, x0, y0: ly } of [{ px: t, x0: tabX, y0 }, ...layers]) {
    for (let y = 0; y < l.h && ly + y < H; y++) for(let x=0;x<l.w&&x0+x<W;x++) {
      const i=(y*l.w+x)*4,o=((ly+y)*W+x0+x)*4,k=255-l.buf[i+3];
      for(let c=0;c<4;c++)out[o+c]=Math.min(255,l.buf[i+c]+Math.round(out[o+c]*k/255));
    }
  }
  for (let y = 0, sw = Math.min(s.w, W); y < Math.min(s.h, H - shellOffset.y0); y++) {
    for (let x = 0; x < sw; x++) {
      const i = (y * s.w + x) * 4, o = ((y + shellOffset.y0) * W + x + shellOffset.x0) * 4, k = 255 - s.buf[i + 3];
      for (let c = 0; c < 4; c++) out[o + c] = Math.min(255, s.buf[i + c] + Math.round(out[o + c] * k / 255));
    }
  }
  for (const { px: l, x0, y0: ly } of aboveShell) {
    for (let y = 0; y < l.h && ly + y < H; y++) for (let x = 0; x < l.w && x0 + x < W; x++) {
      const i = (y * l.w + x) * 4, o = ((ly + y) * W + x0 + x) * 4, k = 255 - l.buf[i + 3];
      for (let c = 0; c < 4; c++) out[o + c] = Math.min(255, l.buf[i + c] + Math.round(out[o + c] * k / 255));
    }
  }
  return out;
}

/** @returns {Promise<{scale:number, files:string[]}>} rejects on any failure */
async function run({ win, shellView, tabs, agent, layout, focusShell, stopAgent, barH, dir, prompt, setDock, dockView, profile, importKeys, toggleFullScreen, setGhosts, ghostView }) {
  fs.mkdirSync(dir, { recursive: true });
  const swc = shellView.webContents;
  // The window is never focused, so :focus styles would be missing from every shot; Puppeteer uses the same switch.
  swc.debugger.attach();
  await swc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  const S = js => swc.executeJavaScript(js);
  const clickShell = async selector => {
    const r = await S(`(() => { const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    for (const type of ['mouseDown','mouseUp']) swc.sendInputEvent({type,x:Math.round(r.x),y:Math.round(r.y),button:'left',clickCount:1});
  };
  const visible = sel => S(`(e => !!e && !e.hidden && e.getClientRects().length > 0)(document.querySelector(${JSON.stringify(sel)}))`);
  const press = keyCode => { for (const type of ['keyDown', 'keyUp']) swc.sendInputEvent({ type, keyCode }); };
  const overlay = open => until(open ? 'the overlay' : 'the overlay to close', () => (shellView.getBounds().height > barH) === open);
  const typed = text => until('command text', () => S(`document.activeElement?.id === 'cmd' && document.activeElement.value === ${JSON.stringify(text)}`));
  const address = async () => {
    focusShell('address');
    await until('the address selected', () => S(`(c => document.activeElement === c && c.selectionStart === 0 && c.selectionEnd === c.value.length)(document.getElementById('cmd'))`));
  };
  // No url: an internal page (settings, resume, chat) ready at whatever address it lands on, past the first about:blank.
  const loaded = (id, url) => until('tab ' + id + ' to load ' + (url || 'its page'), () => { const wc = tabs.wcOf(id); return tabReady(wc, url || (/^about:/.test(wc.getURL()) ? null : wc.getURL())); });
  const files = [];
  let scale = 1;
  const type = text => { for (const ch of text) swc.sendInputEvent({ type: 'char', keyCode: ch }); };
  const gone = sel => until(sel + ' to close', async () => !await visible(sel));
  // Settings keeps its section in the #hash, so loading the same URL is a same-document jump, not a reload
  const reloadPage = wc => new Promise(r => { wc.once('did-finish-load', r); wc.reload(); });

  /** Pass-3 scenes (14.10), first size only: omnibox, find, download card, permission card, space list, settings page. */
  async function pass3(p, wc) {
    await address();
    type('account');
    await typed('account');
    await until('#suggest for account', async () => await visible('#suggest') && await S(`document.querySelectorAll('#suggest li').length > 0`));
    await overlay(true);
    await sleep(SETTLE_MS);
    await shoot(p + '6-omnibox');
    press('Escape'); await gone('#suggest'); press('Escape');
    // the second Esc must land before find opens, or the Esc ladder closes find again (a race under load)
    await until('the bar to let go', () => S(`document.activeElement !== document.querySelector('#cmd')`));
    await overlay(false);

    focusShell('find');
    await until('#find focused', async () => await visible('#find') && await S(`document.activeElement === document.getElementById('find')`));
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
    await swv.executeJavaScript(`openSettingsSection('profiles'); scrollTo(0, 0); true`);
    await sleep(800);
    await shoot(p + '11-settings');
    await swv.executeJavaScript(`document.getElementById('settingsSearch').value='replay'; document.getElementById('settingsSearch').dispatchEvent(new Event('input')); scrollTo(0,0); true`);
    await until('matching settings controls', () => swv.executeJavaScript(`!document.getElementById('s-ghost').hidden && document.getElementById('replayRetention').checkVisibility()`));
    await sleep(800); // let the filtered page paint before the capture, as 11-settings does
    await shoot(p + '11a-settings-search');
    tabs.close(set);
  }

  /** extra: views drawn over the tab at their own bounds (the chat side panel, a peeked ghost, a split's other pane).
   *  on: another window's record (pass D1: the incognito window); default the first window. */
  async function shoot(name, extra = [], { fullPage = false, on = null } = {}) {
    const PR = on ? on.profile : profile, TB = on ? on.tabs : tabs, SV = on ? on.shellView : shellView, WIN = on ? on.win : win;
    const windowRecord = require('./profiles').windowOf(PR), tr = require('./plugin-host').transitions.get(PR.id);
    if (!name.includes('w2-hover')) require('./navigation').hideHover(windowRecord);
    extra = [...new Set([...extra, ...[windowRecord.sidebarView, windowRecord.tabRail, windowRecord.panelFrame, ...windowRecord.panels?.values() || [], windowRecord.navigationView, require('./navigation').state(windowRecord).peek?.view, windowRecord.performanceView, windowRecord.schedulesView, windowRecord.notesView, windowRecord.panelBar, windowRecord.panelDivider].filter(v => v?.webContents && !v.webContents.isDestroyed() && v.getVisible()), ...(tr ? [tr.view] : [])])];
    extra = extra.filter(v => v?.webContents && !v.webContents.isDestroyed());   // a closing peek or transition may leave a view without a page
    const top = new Set([windowRecord.navigationView, require('./navigation').state(windowRecord).peek?.view]);
    const tab = TB.viewOf(TB.activeId());
    if (!tab) throw new Error('no active tab');
    // a view shown a moment ago may have no frame yet (UnknownVizError), more often under load: retry as page-capture.js does
    const cap = async v => { if (!v?.webContents) throw new Error('capture of a view without a page: ' + (v === SV ? 'shell' : v === tab ? 'active tab' : 'extra')); for (let i = 0; ; i++) { try { return await v.webContents.capturePage(); } catch (e) { if (i >= 10 || !/UnknownVizError/.test(e.message)) throw e; await sleep(200); } } };
    let [si, ti, ...xi] = await Promise.all([cap(SV), cap(tab), ...extra.map(cap)]);
    if(fullPage){
      const wc=tab.webContents, metrics=await wc.debugger.sendCommand('Page.getLayoutMetrics');
      const size=metrics.cssContentSize, capture=await wc.debugger.sendCommand('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,fromSurface:true,clip:{x:0,y:0,width:Math.ceil(size.width),height:Math.ceil(size.height),scale:1}});
      ti=nativeImage.createFromBuffer(Buffer.from(capture.data,'base64'));
    }
    const s = pixels(si);
    if (!SV.getVisible()) s.buf.fill(0); // pass FS: a page in full screen hides the bar
    scale = s.w / SV.getBounds().width;
    // a surfaced ghost (pass 4.5) renders at 1x in test modes: bring the tab image to the window's device pixels
    const tb = tab.getBounds(), want = Math.round(tb.width * scale);
    let t = pixels(ti);
    if (Math.abs(t.w - want) > 2) t = pixels(ti.resize({ width: want, height: fullPage ? Math.round(t.h*want/t.w) : Math.round(tb.height * scale) }));
    const bg=require('./dashboards').backgrounds.get(PR.id);
    if(bg?.view.getVisible()&&TB.list().tabs.find(x=>x.id===TB.activeId())?.internal==='dashboard'){
      const bp=pixels((await cap(bg.view)).resize({width:t.w,height:t.h}));
      if(bp.w===t.w&&bp.h===t.h)for(let i=0;i<t.buf.length;i+=4){const k=255-t.buf[i+3];for(let c=0;c<4;c++)t.buf[i+c]=Math.min(255,t.buf[i+c]+Math.round(bp.buf[i+c]*k/255));}
    }
    const [cw, ch] = WIN.getContentSize(), W = Math.round(cw * scale), H = fullPage ? Math.max(Math.round(ch*scale),Math.round(tb.y*scale)+t.h) : Math.round(ch * scale);
    // a fitted layer captures at its own size (a ghost renders at 1x in test modes): bring it to the window's device pixels
    const xs = xi.map((img, i) => { const b = extra[i].getBounds(); return pixels(img.resize({ width: Math.round(b.width * scale), height: Math.round(b.height * scale) })); });
    const at = v => ({ x0: Math.round(v.getBounds().x * scale), y0: Math.round(v.getBounds().y * scale) });
    const out = composite(s, t, W, H, Math.round(tab.getBounds().y * scale), xs.flatMap((px, i) => top.has(extra[i]) ? [] : [{ px, ...at(extra[i]) }]), at(SV), Math.round(tab.getBounds().x * scale), xs.flatMap((px, i) => top.has(extra[i]) ? [{ px, ...at(extra[i]) }] : []));
    const png = nativeImage.createFromBitmap(out, { width: W, height: H, scaleFactor: scale }).toPNG({ scaleFactor: scale });
    if (!png.length) throw new Error('empty PNG for ' + name);
    const file = path.join(dir, name + '.png');
    fs.writeFileSync(file, png);
    files.push(file);
  }

  /** --shot only: lay a page out at its view's real size (offscreen frames are always window-sized). */
  async function fit(w, b) {
    if (!w.debugger.isAttached()) w.debugger.attach();
    await w.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: b.width, height: b.height, deviceScaleFactor: 0, mobile: false });
    await sleep(SETTLE_MS);
  }
  async function unfit(w) { await w.debugger.sendCommand('Emulation.clearDeviceMetricsOverride'); w.debugger.detach(); }

  /** Pass-4 scenes (16.10), first size only: chat panel, chat tab, ghost panel, peek, cap card, save-login card, import, bookmarks bar. */
  async function pass4(p, web, wc) {
    const providers = require('./providers'), keys = require('./keys'), ghost = require('./ghost'), settings = require('./settings-store');
    // chat: a preset pointed at the local fake, a fake key in the throwaway profile; the model list comes from the fake's /models
    providers._setBase('openrouter', { baseUrl: url + 'v1' });
    providers.setMode('paid');
    await keys.ready;
    await keys.set('sk-or-v1-shot-' + 'x'.repeat(30), providers.slotOf('openrouter'));
    await until('the fake model list', () => ((providers.cache().openrouter || {}).models || []).length > 0);
    tabs.activate(web);
    setDock(true);
    const dwc = dockView().webContents, D = js => dwc.executeJavaScript(js, true);
    await until('the chat panel', () => !dwc.isLoading() && D(`typeof epochChat === 'object' && typeof loadModels === 'function'`));
    // Offscreen views (--shot only) always render at the window's size, whatever their bounds: emulate the real sizes
    await fit(dwc, dockView().getBounds()); await fit(wc, tabs.viewOf(web).getBounds());
    if (await D('innerWidth') !== dockView().getBounds().width) throw new Error('the chat panel did not take its 400 px width');
    await D(`(async () => { await epochChat.ai.setModel('openrouter', 'epoch-demo'); S.provider = ''; await loadModels(); return true; })()`);
    for (const q of ['@page what is this page for?', 'how would I script the search box?']) {
      await D(`(t => { t.value = ${JSON.stringify(q)}; t.dispatchEvent(new Event('input')); document.querySelector('#composer').requestSubmit(); return true; })(document.querySelector('#input'))`);
      await until('the reply', () => D(`!S.busy && !S.live && document.querySelectorAll('.msg.ai .md').length > 0`));
      await sleep(200);
    }
    await D(`document.fonts.ready.then(() => true)`);
    await sleep(SETTLE_MS);
    await shoot(p + '12-chat-panel', [dockView()]);
    await unfit(wc);
    await D(`epochChat.expand()`);
    await until('the chat tab', () => tabs.list().tabs.some(t => t.id === tabs.activeId() && t.internal === 'chat'));
    const chatTab = tabs.activeId(), cwc = tabs.viewOf(chatTab).webContents;
    await until('the chat tab page', () => !cwc.isLoading() && cwc.executeJavaScript(`document.querySelectorAll('#chats .item').length > 0`));
    await cwc.executeJavaScript(`openChat(document.querySelector('#chats .item') && S.chats[0] ? S.chats[0].id : null).then(() => true)`).catch(() => {});
    await fit(cwc, tabs.viewOf(chatTab).getBounds()); // its real size, so the composer sits at the bottom of the tab
    await sleep(600);
    await shoot(p + '13-chat-tab');
    await unfit(cwc);
    tabs.close(chatTab);

    // ghost panel: Epoch's agent and an outside agent, each in its own ghost on the fixture page
    tabs.activate(web);
    const g1 = ghost.open({ owner: 'Epoch agent', ownerKind: 'agent', taskCount: 0 }), g2 = ghost.open({ owner: 'claude-code', ownerKind: 'mcp', isolated: true });
    await Promise.all([g1.navigate(url), g2.navigate(url + '?account')]);
    g1.report('Looking for the delete button.'); g1.setCost(0.0123);
    g2.report('read_page'); g2.setCost(0);
    setGhosts(true); const gv = ghostView(), gwc = gv.webContents;
    await until('ghost thumbnails', () => !gwc.isLoading() && gwc.executeJavaScript(`document.querySelectorAll('#list li.has-thumb').length === 2`), 15000);
    await until('the ghost signal', () => S(`document.querySelector('#ghosts').classList.contains('lit') && document.querySelector('#ghosts .ghost-count').textContent === '2'`));
    await sleep(SETTLE_MS);
    await shoot(p + '14-ghosts', [gv]);
    ghost.peek(g1.id, true);
    const peeked0 = win.contentView.children.find(v => v !== shellView && v.getVisible && v.getVisible() && v.getBounds().y > gv.getBounds().y);
    if (peeked0) await fit(peeked0.webContents, peeked0.getBounds());
    const peeked = win.contentView.children.find(v => v !== shellView && v.getVisible && v.getVisible() && v.getBounds().y > gv.getBounds().y);
    await until('the peek bar', () => gwc.executeJavaScript(`!document.querySelector('#peekbar').hidden`));
    await sleep(SETTLE_MS);
    await shoot(p + '15-peek', [gv, ...(peeked ? [peeked] : [])]);
    ghost.peek(null, false); g1.close(); g2.close(); setGhosts(false); // a closed ghost takes its emulation with it

    // the pass-4 cards: spend cap, save login (the shell labels them; Esc picks the safe choice)
    tabs.activate(web);
    for (const [name, req] of [
      ['16-cap-card', { kind: 'cap', origin: 'Anthropic', text: 'paused · this task reached its $0.25 spending cap · $0.25 spent',
        choices: [{ id: 'continue', label: 'continue (raise cap)' }, { id: 'takeover', label: 'take over' }, { id: 'stop', label: 'stop' }], safe: 'stop' }],
      ['17-login-card', { kind: 'login', origin: '127.0.0.1', text: 'save the password for ann@example.com in Epoch?',
        choices: [{ id: 'save', label: 'save' }, { id: 'not-now', label: 'not now' }], safe: 'not-now' }]]) {
      const done = prompt(req);
      await until(name, () => visible('#prompt'));
      await sleep(SETTLE_MS);
      await shoot(p + name);
      press('Escape'); await done; await gone('#prompt');
    }

    // import: a FIXTURE Brave profile (fake Safe Storage key), previewed
    const fx = require('./importers/fixture.js').fixture();
    require('./importers')._setOverrides({ appSupport: fx.appSupport, secretProvider: () => fx.secret });
    try {
      const ip = tabs.openImport(), iwc = tabs.viewOf(ip).webContents;
      await until('the import page', () => !iwc.isLoading() && S(`!!window.epochWave3Import?.query('#browsers .row button')`));
      await S(`epochWave3Import.query('#browsers .row button').click(); true`);
      await until('the import preview', () => S(`!epochWave3Import.query('#preview').hidden && epochWave3Import.query('#pCats').children.length === 8`));
      await sleep(SETTLE_MS);
      await shoot(p + '18-import');
      tabs.close(ip);
    } finally { require('./importers')._setOverrides({}); fx.cleanup(); }

    // the optional bookmarks bar (row 3), with the setting on
    const bm = require('./bookmarks');
    for (const [u, t] of [[url, TITLE], ['https://example.com/', 'Example'], ['https://epoch.test/notes', 'Epoch notes']]) bm.add({ url: u, title: t, space: tabs.currentSpace() });
    settings.set('bookmarks', { bar: true });
    tabs.activate(web);
    await until('the bookmarks bar', () => S(`!document.querySelector('#bookmarks').hidden && document.querySelectorAll('#bookmarks a, #bookmarks button').length >= 3`));
    await until('the page below it', () => tabs.viewOf(web).getBounds().y === barH + 28);
    await sleep(SETTLE_MS);
    await shoot(p + '19-bookmarks-bar');
    settings.set('bookmarks', { bar: false });
    await until('the bar back to its height', () => tabs.viewOf(web).getBounds().y === barH);
    providers._setBase('openrouter', null);
    providers.setMode('free');
    void wc;
  }

  /** Pass-4.6 scenes (section 18), first size only: the step-cap and check-in cards, a provider's model list (free and
   * estimated rows), the spending section with the step settings, plans & usage with a plan-covered spend. */
  async function pass46(p, web) {
    const providers = require('./providers'), usage = require('./usage'), keys = require('./keys');
    tabs.activate(web);
    for (const [name, req] of [
      ['27-step-card', { kind: 'steps', origin: 'Epoch agent', text: 'paused · this task reached its 100-step cap · $0.42 so far',
        choices: [{ id: 'continue', label: 'continue (+50 steps)' }, { id: 'takeover', label: 'take over' }, { id: 'stop', label: 'stop' }], safe: 'later' }],
      ['28-checkin-card', { kind: 'checkin', origin: 'Epoch agent', text: 'has taken 30 steps on “compare the three kettles” · $0.011 · plan so far · still working',
        choices: [{ id: 'continue', label: 'continue' }, { id: 'takeover', label: 'take over' }, { id: 'stop', label: 'stop' }], safe: 'continue' }]]) {
      const done = prompt(req);
      await until(name, () => visible('#prompt'));
      await sleep(SETTLE_MS);
      await shoot(p + name);
      press('Escape'); await done; await gone('#prompt');
    }
    // the settings page: a provider's models (priced, free, estimated), the step settings, plans & usage
    providers._setBase('openrouter', { baseUrl: url + 'v1' });
    providers.setMode('paid');
    await keys.ready;
    if (!keys.get(providers.slotOf('openrouter'))) await keys.set('sk-or-v1-shot-' + 'x'.repeat(30), providers.slotOf('openrouter'));
    await providers.refresh('openrouter');
    const now = Date.now();
    usage.record({ at: now, provider: 'opencode', model: 'deepseek-v4-flash', feature: 'agent', inTokens: 182000, outTokens: 9100, usd: 0.0112,
      charged: 0, list: 0.0112, allowance: 0.0084, billing: 'go', plan: true, profile: profile.id });
    usage.record({ at: now, provider: 'commandcode', model: 'reflection/beam:free', feature: 'chat', inTokens: 2400, outTokens: 300, usd: 0, free: true, profile: profile.id });
    usage.record({ at: now, provider: 'anthropic', model: 'claude-haiku-5-5', feature: 'chat', inTokens: 4200, outTokens: 600, usd: 0.0007, profile: profile.id });
    const set = tabs.openSettings(), swv = tabs.viewOf(set).webContents;
    await until('the settings page', () => !swv.isLoading() && swv.executeJavaScript(`document.fonts.ready.then(() => !!document.querySelector('.ai-models[data-provider=openrouter]'))`));
    await swv.executeJavaScript(`openSettingsSection('ai'); (d => { d.open = true; return true; })(document.querySelector('.ai-models[data-provider=openrouter]'))`);
    await until('the OpenRouter models', () => swv.executeJavaScript(`[...document.querySelectorAll('#provList .model .mid')].some(n => n.textContent === 'reflection/beam:free')`));
    await swv.executeJavaScript(`document.querySelector('.ai-models[data-provider=openrouter]').scrollIntoView(); scrollBy(0, -12); true`);
    await sleep(900);
    await shoot(p + '29-settings-models');
    for (const [name, hash] of [['30-settings-spending', 's-spending'], ['31-settings-usage', 's-usage']]) {
      await swv.executeJavaScript(`loadUsage && loadUsage(); loadPlans && loadPlans(); openSettingsSection('${hash}'); true`);
      await sleep(900);
      await shoot(p + name);
    }
    tabs.close(set);
    providers._setBase('openrouter', null);
    providers.setMode('free');
  }

  /** Pass-4.5 scenes (17.14), first size only: profile menu, settings › profiles and start page, the start-page panel,
   * the paused strip (See), the takeover-request card, the ghost panel while paused. */
  async function pass45(p, web) {
    const profiles = require('./profiles'), takeover = require('./takeover');
    // a second profile (no window): the badge's menu lists both
    await profiles.create({ name: 'Work', color: '#5aa9e6' });
    tabs.activate(web);
    await S(`document.querySelector('#profile').click(); true`);
    await until('#profileMenu', () => S(`!document.querySelector('#profileMenu').hidden && document.querySelectorAll('#profileMenu li[data-id]').length === 2`));
    await overlay(true);
    await until('Settings in the profile menu', () => S(`document.querySelector('#profileMenu li:last-child[data-act="settings"] button')?.textContent === 'Settings'`));
    await until('only the profile name and This window', () => S(`(b => b.children.length === 3 && b.children[1].textContent === ${JSON.stringify(profile.name)} && b.children[2].textContent === 'This window')(document.querySelector('#profileMenu li.current button'))`));
    press('Up');
    await until('keyboard focus on Settings', () => S(`document.activeElement.closest('#profileMenu li')?.dataset.act === 'settings'`));
    await sleep(SETTLE_MS);
    await shoot(p + '20-profile-menu');
    press('Escape'); await gone('#profileMenu'); await overlay(false);
    await S(`document.activeElement?.blur(); true`); // Esc rightly returns a keyboard ring to the button; later scenes start from the page

    // settings › profiles and › start page (the page scrolls to its #hash)
    for (const [name, hash] of [['21-settings-profiles', 'profiles'], ['22-settings-startpage', 'startpage']]) {
      const set = tabs.openSettings(), swv = tabs.viewOf(set).webContents;
      await until('the settings page', () => !swv.isLoading() && swv.executeJavaScript(`document.fonts.ready.then(() => !!document.querySelector('#s-${hash}'))`));
      await swv.executeJavaScript(`location.hash = '#${hash}'; openSettingsSection('${hash}'); true`);
      await sleep(900);
      await shoot(p + name);
      tabs.close(set);
    }

    // the start-page panel, on the home tab
    const home = tabs.homeTab({ create: true });
    tabs.activate(home);
    await until('the City home', () => homeReady(tabs.wcOf(home), profile));
    await tabs.homeState(home);
    const homeWC = tabs.wcOf(home);
    await fit(homeWC, tabs.viewOf(home).getBounds());
    await until('/start', () => S(`typeof openStartPanel === 'function'`));
    await S(`run('/start'); true`);
    await until('the start-page panel', () => S(`!document.querySelector('#startPanel').hidden && document.querySelectorAll('#startBody .sp-row').length >= 9`));
    await overlay(true);
    await sleep(SETTLE_MS);
    await shoot(p + '23-startpage-panel');
    press('Escape'); await gone('#startPanel'); await overlay(false);
    await unfit(homeWC);

    // a paused /do in See mode: the ghost shows as a tab, the strip holds row 2
    tabs.activate(web);
    let open = () => {};
    const gate = new Promise(r => { open = r; });
    let n = 0;
    agent.setProvider({ name: 'shot', available: () => true, complete: () => (n++ === 0
      ? gate.then(() => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'p1', name: 'read_page', input: {} }] })) : new Promise(() => {})) });
    agent.setGhost(null);
    const run = S(`epoch.agent.do('check the account page', false, true)`); // Background on: the ghost path
    try {
      await until('the run', () => require('./ghost').list().length === 1 && n === 1);
      await S(`epoch.takeover.pause('see')`);
      open();
      await until('paused', () => takeover.list(profile).some(t => t.state === 'paused' && t.tabs.length));
      await until('the strip', () => visible('#takeover'));
      for (let i = 0; i < 3 && await visible('#agent'); i++) { press('Escape'); await sleep(120); }
      await sleep(600);
      await shoot(p + '24-paused-strip');
      // the takeover-request card (the agent's own request_takeover)
      const done = prompt({ kind: 'takeover', origin: 'Epoch agent', text: 'needs you to sign in to example.com (no saved login)',
        choices: [{ id: 'takeover', label: 'take over' }, { id: 'later', label: 'later' }], safe: 'later' }, { timeoutMs: 0 });
      await until('the request card', () => visible('#prompt'));
      await sleep(SETTLE_MS);
      await shoot(p + '25-takeover-card');
      press('Escape'); await done; await gone('#prompt');
      // the ghost panel while paused: "hand back" with a note field
      setGhosts(true); const gv = ghostView(), gwc = gv.webContents;
      await until('the ghost panel', () => !gwc.isLoading() && gwc.executeJavaScript(`document.querySelectorAll('#list li').length === 1 && /paused|watching/i.test(document.querySelector('#list li .step')?.textContent || '')`), 15000);
      await sleep(700);
      await shoot(p + '26-ghost-paused', [gv]);
      setGhosts(false);
    } finally {
      for (const t of takeover.list(profile)) takeover.stop(profile, t.id);
      stopAgent();
      await run.catch(() => {});
      agent.setProvider(agent.providers.anthropic);
      agent.setGhost(false);
    }
  }

  async function pass5a(p, web) {
    const plugins=require('./plugins'),host=require('./plugin-host'),store=plugins.of(profile),saved=JSON.parse(JSON.stringify(store.data));
    const set=tabs.openSettings(),wc=tabs.wcOf(set);
    await until('plugin settings',()=>!wc.isLoading()&&wc.executeJavaScript(`document.querySelectorAll('#pluginLibrary details').length>0`));
    try {
      for(const [name,id] of [['32-settings-looks','s-looks'],['33-settings-plugins','s-plugins']]) {
        await wc.executeJavaScript(`openSettingsSection('${id}'); true`);await sleep(SETTLE_MS);await shoot(p+name);
      }
      tabs.activate(tabs.homeTab({create:true}));
      await until('the City home', () => homeReady(tabs.wcOf(tabs.activeId()), profile));
      store.configure({layout:{position:'top',verticalTabs:true,autoHide:false,compact:false}});layout();
      const rail=require('./profiles').windowOf(profile).tabRail;
      await until('vertical rail',()=>rail&&!rail.webContents.isLoading()&&rail.webContents.executeJavaScript(`document.querySelectorAll('.tab').length>0`));
      await fit(rail.webContents,rail.getBounds());await fit(tabs.wcOf(tabs.activeId()),tabs.viewOf(tabs.activeId()).getBounds());
      await sleep(SETTLE_MS);await shoot(p+'34-vertical-tabs');await unfit(rail.webContents);await unfit(tabs.wcOf(tabs.activeId()));
      store.configure({layout:{position:'bottom',verticalTabs:false,autoHide:false,compact:false}});layout();
      await fit(swc,shellView.getBounds());await fit(tabs.wcOf(tabs.activeId()),tabs.viewOf(tabs.activeId()).getBounds());
      await sleep(SETTLE_MS);await shoot(p+'35-bottom-bar');await swc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');await unfit(tabs.wcOf(tabs.activeId()));
      store.configure({layout:saved.layout,theme:'dot-light'});layout();tabs.activate(set);
      await until('light theme',()=>wc.executeJavaScript(`document.documentElement.dataset.epochTheme==='dot-light'`));
      await wc.executeJavaScript(`openSettingsSection('looks'); true`);await until('the Looks section',()=>wc.executeJavaScript(`!document.getElementById('s-looks').hidden`));await sleep(800);await shoot(p+'36-light-theme');
      store.configure({theme:'dot-dark',transitions:{default:'dot-dissolve',random:[],pairs:{}}});store.set('dot-dissolve',{settings:{duration:3}});
      tabs.activate(tabs.homeTab({create:true}));await until('the City home',()=>homeReady(tabs.wcOf(tabs.activeId()),profile));
      const tr=host.startTransition(profile,'home','work');await until('transition frame',()=>tr&&!tr.view.webContents.isLoading());await sleep(350);await shoot(p+'37-transition');host.endTransition(profile);
    } finally { host.endTransition(profile);Object.assign(store.data,saved);store.save();require('./looks').refresh(profile);layout();tabs.close(set);tabs.activate(web); }
  }

  async function pass5b(p,web) {
    const D=require('./dashboards'),K=require('./widget-kit'),WS=require('./widget-service'),host=require('./plugin-host'),store=D.of(profile),looks=require('./plugins').of(profile),saved=structuredClone(looks.data);
    const d=store.create('Daily rhythm'),now=Date.now();store.save(d.id,{...d,background:null},store.state.revision);
    for(const [i,type]of K.TYPES.entries()){
      let data=K.defaults(type);const extras={};
      if(['clock','timer','countdown','weather','time-until'].includes(type))extras.source={kind:'live',data:type};
      else if(['note','checklist','habit','capture'].includes(type))extras.source={kind:'owner'};
      else if(type==='focus')extras.source={kind:'focus'};
      else if(type!=='watch'){extras.recipe={urls:[url],instructions:'Read screenshot fixture '+type,shape:'Kit '+type+' data'};extras.schedule=0;extras.runtime={hasValue:true,status:'idle',checkedAt:now};}
      if(type==='stat')data={value:128,label:'Saved ideas',previous:116};
      if(type==='chart')data={style:'bar',values:[4,7,5,8,6,10,9],labels:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],xLabel:'Day',unit:'Ideas'};
      if(type==='table')data={columns:['Project','State'],rows:[['Epoch','Building'],['Studio','Ready']]};
      if(['list','feed','links'].includes(type))data={items:[{title:'The morning read',url:url,meta:'Reading list'},{title:'Studio notes',url:url,meta:'Updated today'}]};
      if(type==='note')data={text:'**Sprint notes**\nReview layouts.\nFinish export.'};
      if(type==='ai'){data={text:'Three launch tasks.\nReview copy. Check layout. Export.'};extras.recipe={urls:[url],instructions:'Summarize ideas',shape:'{text:string}'};extras.schedule=120;extras.runtime={costs:[.0012],checkedAt:now,status:'idle'};}
      if(type==='clock')data={zones:['Europe/Lisbon','America/New_York']};
      if(type==='image')data={url:url+'widget-art.svg',alt:'A field of dots'};
      if(type==='checklist')data={items:[{text:'Review layouts',done:true},{text:'Finish export',done:false}]};
      if(type==='watch'){data={value:'€42'};extras.watch={url,space:tabs.currentSpace(),locator:{css:'#price',tag:'span',attrs:{id:'price'},anchor:'Price',pattern:{kind:'number',prefix:'€',suffix:''}},interval:30,status:'ok',checkedAt:now,changedAt:now-3600000,alert:{kind:'change'},history:[{at:now-7200000,value:'€48',number:48},{at:now-3600000,value:'€45',number:45},{at:now,value:'€42',number:42}]};}
      store.add(d.id,{type,title:type==='watch'?'On your radar':type==='ai'?'A small daily brief':type,data,grid:{x:i%4*3,y:Math.floor(i/4)*3,w:3,h:3},...extras});
    }
    let tab;
    try{
      const r=D.open(profile,d.id);tab=r.tabId;const wc=tabs.wcOf(tab),B=js=>wc.executeJavaScript(js);await until('dashboard kit',()=>!wc.isLoading()&&B(`document.querySelectorAll('.widget-card').length===${K.TYPES.length}`));host.endTransition(profile);
      await fit(wc,tabs.viewOf(tab).getBounds());
      for(const [theme,name]of [['dot-dark','38-dashboard-dark'],['dot-light','39-dashboard-light']]){looks.configure({theme});await until('dashboard theme',()=>B(`document.documentElement.dataset.epochTheme===${JSON.stringify(theme)}`));await sleep(SETTLE_MS);await shoot(p+name,[],{fullPage:true});}
      looks.configure({theme:'dot-dark'});await B(`document.getElementById('changeChat').click();true`);
      await until('dashboard chat attachment',()=>dockView()?.getVisible()&&dockView().webContents.executeJavaScript(`document.getElementById('dashboardContext').textContent==='Dashboard · Daily rhythm'`));
      await fit(dockView().webContents,dockView().getBounds());await fit(wc,tabs.viewOf(tab).getBounds());await sleep(SETTLE_MS);await shoot(p+'40-dashboard-chat',[dockView()]);await unfit(dockView().webContents);setDock(false);await fit(wc,tabs.viewOf(tab).getBounds());
      const watched=store.get(d.id).widgets.find(w=>w.watch);store.update(watched.id,w=>{w.watch.status='lost';w.grid.h=4;});await B(`load()`);await B(`document.querySelector('[data-type="watch"]').scrollIntoView({block:'center'});true`);await sleep(SETTLE_MS);await shoot(p+'42-watch-lost');
      // 64: chat looks apply dot titles/numbers; the draft banner explains the green changed-card outlines.
      const stat=store.get(d.id).widgets.find(w=>w.type==='stat'),draft={urls:[],tainted:false};
      store.edit(d.id,{style:{font:'dot'}},store.state.revision,{draft});store.edit(d.id,{widgetId:stat.id,style:{accent:'#6dff8b',color:'#6dff8b',border:'#6dff8b',size:'large'}},store.state.revision,{draft});store.ready();
      await until('the draft bar',()=>B(`!document.getElementById('draftBar').hidden&&!!document.querySelector('.widget-card[data-font="dot"]')`));await B(`scrollTo(0,0);true`);await sleep(SETTLE_MS);await shoot(p+'90-dashboard-dotart');
      store.discard(d.id);await B(`load()`);
      await B(`document.querySelector('[data-type="note"]').scrollIntoView({block:'center'});const c=document.querySelector('[data-type="note"]'),r=c.getBoundingClientRect();c.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:r.left+24,clientY:r.top+24}));true`);await sleep(SETTLE_MS);await shoot(p+'w1-widget-menu');
      await B(`document.querySelector('#widgetMenu button').click();true`);await until('widget direct editor',()=>B(`document.getElementById('widgetDialog').open`));await sleep(SETTLE_MS);await shoot(p+'w1-widget-edit');await B(`document.getElementById('widgetCancel').click();true`);
      const clock=store.get(d.id).widgets.find(w=>w.type==='clock'),untilWidget=store.get(d.id).widgets.find(w=>w.type==='time-until');
      store.ownerEdit(clock.id,{data:{zones:['Europe/Lisbon','America/New_York','Asia/Kolkata','Asia/Tokyo','Australia/Sydney','America/Los_Angeles','Europe/Paris','Pacific/Auckland']},style:{font:'dot',size:'huge'}},store.state.revision);
      store.ownerEdit(untilWidget.id,{data:{label:'Time until the afternoon design review and final export'},style:{font:'dot',size:'huge'}},store.state.revision);
      await B(`load();true`);await until('eight wrapped clocks',()=>B(`document.querySelectorAll('[data-type="clock"] .widget-clock-row').length===8`));await B(`document.querySelector('[data-type="time-until"]').scrollIntoView({block:'start'});true`);await sleep(SETTLE_MS);await shoot(p+'w1-dashboard-wrap');await unfit(wc);
      tabs.activate(web);const webWC=tabs.wcOf(web);await WS.pick(profile,'Keep an eye on this');await fit(webWC,tabs.viewOf(web).getBounds());const at=await webWC.executeJavaScript(`(()=>{const r=document.querySelector('h1').getBoundingClientRect();return{x:Math.round(r.x+20),y:Math.round(r.y+10)}})()`);webWC.sendInputEvent({type:'mouseMove',...at});await sleep(SETTLE_MS);await shoot(p+'41-watch-picker');WS.close(profile);await unfit(webWC);
      const editable=store.create('Today’s to-do'),todo=store.add(editable.id,{type:'checklist',title:'To-do',source:{kind:'owner'},data:{items:[]},style:{font:'dot'},grid:{x:0,y:0,w:6,h:5}});
      store.add(editable.id,{type:'note',title:'Notes',source:{kind:'owner'},data:{text:'**Ideas for the afternoon**\n- Review the export\n- Plan tomorrow'},style:{font:'mono'},grid:{x:6,y:0,w:6,h:5}});
      const todoTab=D.open(profile,editable.id).tabId,todoWC=tabs.wcOf(todoTab),E=js=>todoWC.executeJavaScript(js);host.endTransition(profile);
      await until('empty to-do',()=>!todoWC.isLoading()&&E(`!!document.querySelector('.widget-add')`));await fit(todoWC,tabs.viewOf(todoTab).getBounds());await sleep(SETTLE_MS);await shoot(p+'150-empty-todo');
      for(const text of ['Review layouts','Export the clip','Share with the team'])store.interact(todo.id,'add',text);store.interact(todo.id,'check',{index:0,done:true});
      await E(`load()`);await E(`document.querySelectorAll('.widget-check span')[1].dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));const input=document.activeElement;input.value='Export the final clip';input.dispatchEvent(new Event('input',{bubbles:true}));true`);
      await sleep(SETTLE_MS);await shoot(p+'151-todo-edit');await E(`document.activeElement.blur();true`);await unfit(todoWC);tabs.close(todoTab);
      const set=tabs.openSettings(),setWC=tabs.wcOf(set);await until('widget settings',()=>!setWC.isLoading()&&setWC.executeJavaScript(`document.getElementById('scheduledWidgets').children.length>0`));await setWC.executeJavaScript(`openSettingsSection('widgets');true`);await sleep(SETTLE_MS);await shoot(p+'44-widget-settings');
      const types=require('./widget-types').of(profile);await types.add({id:'studio-total',name:'Studio total',schema:{finished:{type:'number',default:0},planned:{type:'number',default:8}},render:'stat',style:{font:'dot',accent:'#6dff8b'},layer:'javascript',code:'return {value:input.finished + " / " + input.planned,label:"Clips finished"};',schedule:0},{prompt:async()=> 'yes'});
      await until('saved widget type',()=>setWC.executeJavaScript(`document.getElementById('widgetTypes').textContent.includes('Studio total')`));await setWC.executeJavaScript(`document.getElementById('widgetTypes').scrollIntoView({block:'center'});true`);await sleep(SETTLE_MS);await shoot(p+'152-saved-widget-type');types.remove('studio-total');tabs.close(set);
    }finally{WS.close(profile);host.endTransition(profile);Object.assign(looks.data,saved);looks.save();require('./looks').refresh(profile);if(tab)tabs.close(tab);tabs.activate(web);}
  }

  /** Pass-5d scenes: the one bar idle, focused and in Ask; the chat model menu; the key-import card. Fakes and fixtures only. */
  async function pass5d(p, web) {
    const providers = require('./providers'), keys = require('./keys'), os = require('node:os');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-shot-keys-'));
    try {
      tabs.activate(web);
      await until('the idle address', () => S(`document.getElementById('term').classList.contains('url-idle') && document.getElementById('cmd').value === ${JSON.stringify(url)}`));
      await sleep(SETTLE_MS);
      await shoot(p + '52-bar-idle');
      await S('showUsage()'); await until('usage popover', () => visible('#list'));
      await shoot(p + 'w1-usage-popover'); await S('closeList(); true');
      await address();
      await sleep(SETTLE_MS);
      await shoot(p + '53-bar-focused');
      press('Escape');
      await until('the bar to let go', () => S(`document.activeElement !== document.getElementById('cmd')`));
      await S(`setAskMode(true); true`); // idle in Ask: the address stays, the icon is the accent colour
      await sleep(SETTLE_MS);
      await shoot(p + '54-bar-ask');
      await S(`setAskMode(false); true`);
      // the chat panel's model button and its menu, over the local fake's models
      providers._setBase('openrouter', { baseUrl: url + 'v1' });
      providers.setMode(profile, 'paid');
      await keys.set('sk-or-v1-shot-' + 'x'.repeat(30), providers.slotOf('openrouter'));
      await providers.refresh('openrouter');
      setDock(true);
      const dock = dockView(), D = js => dock.webContents.executeJavaScript(js, true);
      await fit(dock.webContents, dock.getBounds());
      const webWC = tabs.wcOf(web);
      await fit(webWC, tabs.viewOf(web).getBounds());
      await until('the chat panel', () => !dock.webContents.isLoading() && D(`typeof openMenu === 'function'`));
      await D(`(async () => { await epochChat.ai.setModel('openrouter', 'epoch-demo'); S.provider = ''; newChat(); await loadModels(); document.getElementById('input').value = ''; status(''); openMenu(); showProvider('openrouter'); return true; })()`);
      await until('the model menu', () => D(`!document.getElementById('modelMenu').hidden && document.querySelectorAll('#modelPane li[data-k=m]').length > 0`));
      await sleep(SETTLE_MS);
      await shoot(p + '55-model-picker', [dock]);
      await D(`closeMenu(); true`);
      await unfit(webWC);
      await unfit(dock.webContents);
      setDock(false);
      providers._setBase('openrouter', null);
      // Settings › AI's import button, and the card the import asks with (a fixture file of fake keys; Esc cancels it)
      const set = tabs.openSettings(), swv = tabs.viewOf(set).webContents;
      await until('the settings page', () => !swv.isLoading() && swv.executeJavaScript(`document.fonts.ready.then(() => !!document.getElementById('importKeys'))`));
      await swv.executeJavaScript(`openSettingsSection('ai'); document.getElementById('importKeys').scrollIntoView({ block: 'center' }); true`);
      const env = path.join(tmp, 'test-keys.env');
      fs.writeFileSync(env, `ANTHROPIC_API_KEY=sk-ant-shot-${'a'.repeat(30)}\nOPENCODE_API_KEY=oc-shot-${'o'.repeat(30)}\nCOMMANDCODE_API_KEY=cc-shot-${'c'.repeat(30)}\n`);
      const asked = importKeys(env);
      await until('the import card', () => visible('#prompt'));
      await sleep(SETTLE_MS);
      await shoot(p + '56-key-import');
      press('Escape'); // the card's safe choice: Cancel
      await asked;
      await until('the card to go', async () => !await visible('#prompt'));
      tabs.close(set);
      tabs.activate(web);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  /** Pass-5e scene: the bar's suggestions with an inline completion, over a few seeded visits in the throwaway profile. */
  async function pass5e(p, web) {
    const H = require('./history').of(profile), B = require('./bookmarks').of(profile), space = tabs.list().space, now = Date.now(), DAY = 86400000;
    H.importMany([
      { url: 'https://design.epoch.test/', title: 'Design notes', count: 14, last: now - 3600e3 },
      { url: 'https://design.epoch.test/tokens', title: 'Colour and type tokens', count: 6, last: now - DAY },
      { url: 'https://design.epoch.test/motion', title: 'Motion guidelines', count: 3, last: now - 4 * DAY },
      { url: 'https://developer.dot.test/guide/plugins', title: 'Writing an Epoch plugin', count: 4, last: now - 2 * DAY },
      { url: 'https://news.dot.test/2026/10/dense-desktops', title: 'In defence of dense desktops', count: 1, last: now - 6 * DAY }
    ], space);
    const mark = B.add({ url: 'https://design.epoch.test/grid', title: 'Grid system', space });
    try {
      tabs.activate(web);
      await address();
      type('de');
      await until('the inline completion', () => S(`(c => c.value === 'design.epoch.test' && c.selectionStart === 2 && c.selectionEnd === c.value.length)(document.getElementById('cmd'))`));
      await until('#suggest', () => visible('#suggest'));
      await overlay(true);
      await sleep(SETTLE_MS);
      await shoot(p + '57-bar-suggest');
      press('Escape');
      await gone('#suggest');
      await until('the bar to let go', () => S(`document.activeElement !== document.getElementById('cmd')`));
      await overlay(false);
    } finally { if (mark.ok) B.remove(mark.bookmark.id); }
  }

  /** Pass 5f (24): the Hong Kong street start page, a hovered sign, the flight, the door step, the hand-off, Settings › Start page. */
  async function pass5f(p, web) {
    const plugins = require('./plugins'), host = require('./plugin-host'), SI = require('./scene-info'), D = require('./dashboards'), settings = require('./settings-store').of(profile);
    const store = plugins.of(profile), saved = JSON.parse(JSON.stringify(store.data)), savedW = settings.get('weather');
    let set = null;
    SI._setBase(url.replace(/\/$/, '')); // the local server below stands in for Open-Meteo
    try {
      settings.set('weather', { show: true, city: 'Lisbon', lat: 38.7223, lon: -9.1393, units: 'c' });
      store.configure({ background: 'hk-street', transitions: { default: 'hk-street', random: [], pairs: {} } });
      await SI.refresh(profile);
      const work = D.of(profile).get('work');
      if (!work.widgets.length) for (const w of [{ type: 'note', source:{kind:'owner'}, title: 'This week', data: { text: '**Ship the street.** Start page, transition, weather.\n\n- Review frames\n- Write section 24' }, grid: { x: 0, y: 0, w: 6, h: 4 } },
        { type: 'checklist', source:{kind:'owner'}, title: 'Today', data: { items: [{ text: 'Morning pages', done: true }, { text: 'Design review', done: false }] }, grid: { x: 6, y: 0, w: 3, h: 4 } },
        { type: 'clock', source:{kind:'live',data:'clock'}, title: 'Clocks', data: { zones: ['Europe/Lisbon', 'Asia/Hong_Kong'] }, grid: { x: 9, y: 0, w: 3, h: 4 } }]) D.of(profile).add(work.id, w);
      const home = tabs.homeTab({ create: true }); tabs.activate(home);
      const hwc = () => tabs.wcOf(home), H = js => hwc().executeJavaScript(js);
      await until('the street', async () => hwc().getURL().startsWith('dot-plugin://hk-street/') && await H('!!(window.hkStreet && hkStreet.ready) && hkStreet.state().signs["info:weather"] !== "—"'), 20000);
      await fit(hwc(), tabs.viewOf(home).getBounds()); await sleep(600);
      const C = Date.now() / 1000; await H(`hkStreet.hold({ clock: ${C} })`); await sleep(SETTLE_MS);
      await shoot(p + '58-start-page');
      const sign = (await H('hkStreet.signRects()')).find(r => r.slug === 'work');
      hwc().sendInputEvent({ type: 'mouseMove', x: Math.round(sign.x + sign.w / 2), y: Math.round(sign.y + sign.h / 2) });
      await until('the hovered sign', () => H(`hkStreet.state().gains[${JSON.stringify(sign.key)}] > 1.5`)); await sleep(SETTLE_MS);
      await shoot(p + '59-start-page-hover');
      hwc().sendInputEvent({ type: 'mouseMove', x: 4, y: 4 });
      await S(`epoch.dashboards.open('work')`);
      const tr = host.transitions.get(profile.id), stop = tr.stop; tr.stop = reason => (reason === 'timeout' ? null : stop(reason)); // held frames outlast the 10 s limit
      const twc = tr.view.webContents, T = js => twc.executeJavaScript(js);
      await until('the flight', () => T('!!(window.hkStreet && hkStreet.ready)'));
      await fit(twc, tr.view.getBounds());
      for (const [t, name] of [[1.0, '60-transition-fly'], [1.95, '61-transition-door']]) { await T(`hkStreet.hold({ t: ${t}, clock: ${C} + ${t} })`); await sleep(SETTLE_MS); await shoot(p + name); }
      await T('hkStreet.hold({ t: hkStreet.END })'); await until('the hand-off', () => !host.transitions.has(profile.id));
      const dash = tabs.activeId(), dwc = tabs.wcOf(dash);
      await until('the Work dashboard', () => dwc.executeJavaScript(`document.querySelectorAll('.widget-card').length >= 3`)); await fit(dwc, tabs.viewOf(dash).getBounds()); await sleep(SETTLE_MS);
      await shoot(p + '62-dashboard-handoff'); await unfit(dwc);
      set = tabs.openSettings(); const swc = tabs.wcOf(set);
      await until('Settings › Start page', () => !swc.isLoading() && swc.executeJavaScript(`document.getElementById('wxNow').textContent.startsWith('Lisbon · ')`));
      await swc.executeJavaScript(`openSettingsSection('startpage'); true`); await sleep(SETTLE_MS);
      await shoot(p + '63-settings-startpage');
      await unfit(hwc());
    } finally {
      host.endTransition(profile); SI._setBase(null); settings.set('weather', savedW);
      store.configure({ background: saved.background, transitions: saved.transitions });
      if (set) tabs.close(set); tabs.activate(web);
    }
  }

  /** Pass D1 (25): picture in picture, the shield menu, a split with its focus mark, a PDF in a tab, a misspelling in a
   *  form, the incognito window and Settings › Browsing. Fakes only: no floating PiP window, no network, no real dictionary. */
  async function passD1(p, web) {
    const pip = require('./pip'), tabsMod = require('./tabs'), incognito = require('./incognito'), main = require('./profiles');
    const opened = [], urls = new Map(), add = u => { const target = url + u, id = tabs.create({ url: target }); opened.push(id); urls.set(id, target); return id; };
    const ready = id => loaded(id, urls.get(id));
    const fitted = new Set(), fitTo = async id => { const w = tabs.wcOf(id); await fit(w, tabs.viewOf(id).getBounds()); fitted.add(w); };
    let Pi = null;
    try {
      // picture in picture: the bar's button pressed, the strip's glyph (the floating window is Chromium's own, never opened here)
      const V = add('d1/video'); await ready(V);
      await until('a playing video', () => tabs.list().tabs.find(t => t.id === V)?.video === true, 15000);
      await pip.toggle(profile, V);
      await until('the PiP button pressed', () => S(`document.getElementById('pip').getAttribute('aria-pressed') === 'true'`));
      await fitTo(V); await sleep(SETTLE_MS);
      await shoot(p + '64-pip');
      await pip.toggle(profile, V);

      // the shield's menu over a page (the count is set as the blocker sets it: no tracker request leaves the machine)
      tabs.activate(web);
      for (let i = 0; i < 7; i++) tabsMod.noteBlocked(tabs.wcOf(web).id);
      await until('the shield count', () => S(`document.getElementById('blockedCount').textContent === '7'`));
      await clickShell('#blocked');
      await until('#shieldMenu', () => visible('#shieldMenu')); await overlay(true); await sleep(SETTLE_MS);
      await shoot(p + '65-shield-menu');
      press('Escape'); await gone('#shieldMenu'); await overlay(false);
      await S(`document.activeElement?.blur(); true`); // Esc hands focus back to the shield; the next scenes show the bar at rest

      // split view: the fixture beside a reading page, focus on the right (the bar's accent segment sits over it)
      const R = add('d1/read'); await ready(R);
      tabs.split(web, R, { focus: 'right' });
      const divider = () => win.contentView.children.find(v => { try { return v.webContents.getURL().includes('index.html?split=1'); } catch { return false; } });
      await until('the divider', () => !!divider() && !divider().webContents.isLoading() && divider().getBounds().width === 6);
      const sv = divider();
      await fitTo(web); await fitTo(R); await fit(sv.webContents, sv.getBounds()); fitted.add(sv.webContents);
      await until('the focus mark', () => S(`!document.getElementById('splitMark').hidden`)); await sleep(SETTLE_MS);
      await shoot(p + '66-split', [tabs.viewOf(web), sv]);
      tabs.unsplit(web); tabs.activate(web);

      // a PDF in Chromium's viewer inside the tab
      const X = add('d1/doc.pdf'); await ready(X);
      await until('the PDF viewer', () => tabs.wcOf(X).mainFrame.framesInSubtree.some(f => f.url.startsWith('chrome-extension://')), 15000);
      await fitTo(X); await sleep(2000);
      await shoot(p + '67-pdf');

      // a misspelling in a web form: the system spellchecker underlines it (its suggestions are the native right-click menu)
      const Z = add('d1/spell'); await ready(Z); await fitTo(Z);
      await tabs.wcOf(Z).executeJavaScript(`(t => { t.focus(); t.setSelectionRange(t.value.length, t.value.length); return true; })(document.getElementById('t'))`, true);
      tabs.wcOf(Z).focus(); for (const ch of ' ') tabs.wcOf(Z).sendInputEvent({ type: 'char', keyCode: ch });
      await sleep(1500);
      await shoot(p + '68-spellcheck');

      // the incognito window: its tinted bar and the incognito badge, on a page
      await incognito.open(profile);
      Pi = incognito.childOf(profile);
      const IW = main.windowOf(Pi);
      await IW.shellReady;
      const [cw, ch] = win.getContentSize(); IW.win.setContentSize(cw, ch); IW.win.emit('resize');
      IW.tabs.navigate(IW.tabs.activeId(), url + 'd1/read'); const iid = IW.tabs.activeId(); // Home opens the page in a new active tab (§153)
      await until('the incognito page', () => !IW.tabs.wcOf(iid).isLoading() && IW.tabs.wcOf(iid).getURL().endsWith('/d1/read'));
      await until('the incognito bar', () => IW.shellView.webContents.executeJavaScript(`document.documentElement.classList.contains('incognito') && document.fonts.ready.then(() => true)`));
      await fit(IW.tabs.wcOf(iid), IW.tabs.viewOf(iid).getBounds()); await sleep(800);
      await shoot(p + '69-incognito', [], { on: IW });

      // Settings › Browsing and the filter lists
      const set = tabs.openSettings(); opened.push(set); const swc = tabs.wcOf(set);
      await until('Settings › Browsing', () => !swc.isLoading() && swc.executeJavaScript(`!!document.getElementById('s-browsing') && document.querySelectorAll('#filterLists li').length > 0`), 30000);
      await swc.executeJavaScript(`openSettingsSection('browsing'); true`); await sleep(800);
      await shoot(p + '70-settings-browsing');
    } finally {
      for (const w of fitted) await unfit(w).catch(() => {});
      if (Pi) { const IW = main.windowOf(Pi); if (IW) { const gone2 = new Promise(r => IW.win.once('closed', r)); IW.win.close(); await gone2; } }
      try { tabs.unsplit(web); } catch {}
      for (const id of opened) { try { tabs.close(id); } catch {} }
      tabs.activate(web);
    }
  }

  /** Pass-FS scenes (28), first size only: a video in a page's full screen (no bar at all), then macOS full screen (faked:
   *  a test window never goes full screen) with a visible bar and horizontal then vertical tabs. */
  async function passFS(p, web) {
    const W = require('./profiles').windowOf(profile), settled = what => until(what, () => W.fsTarget == null);
    const store = require('./plugins').of(profile), savedLayout = JSON.parse(JSON.stringify(store.data.layout));
    const fitted = new Set();
    let V = null;
    try {
      V = tabs.create({ url: url + 'd1/video' });
      await until('a playing video', () => tabs.list().tabs.find(t => t.id === V)?.video === true, 15000);
      tabs.wcOf(V).executeJavaScript(`document.getElementById('v').requestFullscreen()`, true).catch(() => {});
      await until('the page in full screen', async () => tabs.fullscreenId() === V && !shellView.getVisible() && await tabs.wcOf(V).executeJavaScript('!!document.fullscreenElement'));
      await settled('the window in full screen'); await sleep(800);
      await shoot(p + '83-page-fullscreen');
      tabs.wcOf(V).executeJavaScript('document.exitFullscreen()').catch(() => {});
      await until('the page out of full screen', () => tabs.fullscreenId() == null && shellView.getVisible()); await settled('the window back');
      tabs.close(V); V = tabs.create({ url: url + 'd1/read' });
      await loaded(V, url + 'd1/read');
      await S('document.activeElement?.blur(); epoch.ui.revealBar(false); true'); // the earlier scenes focused the bar (focus is emulated here)
      toggleFullScreen(); await settled('macOS full screen');
      store.configure({ layout: { position: 'top', verticalTabs: false, autoHide: false, compact: false } }); layout();
      await until('the visible bar above the page', () => shellView.getBounds().height === barH && tabs.viewOf(V).getBounds().y === barH
        && S(`document.documentElement.classList.contains('win-fs') && !document.documentElement.classList.contains('bar-hidden')`));
      fitted.add(tabs.wcOf(V)); await fit(tabs.wcOf(V), tabs.viewOf(V).getBounds());
      await sleep(SETTLE_MS);
      await shoot(p + '84-window-fullscreen');
      store.configure({ layout: { position: 'top', verticalTabs: true, autoHide: false, compact: false } }); layout();
      await until('the visible vertical tabs beside the page', () => W.tabRail?.getVisible() && W.tabRail.getBounds().width === 232
        && tabs.viewOf(V).getBounds().x === 232 && tabs.viewOf(V).getBounds().y === 0 // §451: nothing on top
        && !W.tabRail.webContents.isLoading() && W.tabRail.webContents.executeJavaScript(`document.querySelectorAll('.tab').length > 0`));
      fitted.add(W.tabRail.webContents); await fit(W.tabRail.webContents, W.tabRail.getBounds());
      await fit(tabs.wcOf(V), tabs.viewOf(V).getBounds());
      await sleep(SETTLE_MS);
      await shoot(p + '85-window-fullscreen-tabs');
    } finally {
      for (const wc of fitted) { try { await unfit(wc); } catch {} }
      if (W.winFs || W.fsTarget) { toggleFullScreen(); await settled('macOS full screen to end').catch(() => {}); }
      store.configure({ layout: savedLayout }); layout();
      if (V != null) { try { tabs.close(V); } catch {} }
      tabs.activate(web);
    }
  }

  /** Extension scenes (31), first size only: the fixture extension pinned in the bar with its badge on a page, and
   *  Settings › Extensions. The fixture is copied into the throwaway profile and loaded unpacked (no store, no network). */
  async function passExt(p, web) {
    const ext = require('./extensions'), dir = path.join(require('electron').app.getPath('userData'), 'ext-shot');
    fs.cpSync(path.join(__dirname, 'test', 'fixtures', 'ext-basic'), dir, { recursive: true });
    ext._setPicker(() => dir);
    let set = null, V = null;
    try {
      set = tabs.openSettings(); const swc = tabs.wcOf(set);
      await until('the settings page', () => !swc.isLoading() && swc.executeJavaScript(`!!document.getElementById('s-extensions')`));
      const r = await swc.executeJavaScript(`epochInternal.extensions.loadUnpacked()`);
      await swc.executeJavaScript(`epochInternal.extensions.set(${JSON.stringify(r.id)}, { pinned: true })`);
      V = tabs.create({ url: url + 'd1/read' });
      await until('the page and the extension\'s badge', async () => !tabs.wcOf(V).isLoading() && await S(`document.querySelector('#exts .ext .xbadge')?.textContent === '7'`), 15000);
      await fit(tabs.wcOf(V), tabs.viewOf(V).getBounds()); await sleep(SETTLE_MS);
      await shoot(p + '86-extension-bar');
      await unfit(tabs.wcOf(V)).catch(() => {});
      tabs.activate(set);
      await until('Settings › Extensions', () => swc.executeJavaScript(`document.querySelectorAll('#extList li').length === 1 && document.fonts.ready.then(() => true)`));
      await swc.executeJavaScript(`openSettingsSection('extensions'); true`); await sleep(800);
      await shoot(p + '87-settings-extensions');
      if (ONLY) {
        const looks = require('./plugins').of(profile), saved = { theme: looks.data.theme, auto: structuredClone(looks.data.auto) };
        const size = win.getContentSize(), min = win.getMinimumSize();
        const snap = async name => {
          await sleep(SETTLE_MS + 130);
          if (await swc.executeJavaScript(`document.documentElement.scrollWidth > innerWidth ||
              [...document.querySelectorAll('#s-extensions :is(button,input,summary,dd,.label)')].some(node => {
                const b = node.getBoundingClientRect();return b.width && (b.left < 0 || b.right > innerWidth + 1);
              })`)) throw Error('Extension controls clipped');
          await shoot(p + 'control-extensions-' + name);
        };
        try {
          looks.configure({ theme: 'dot-dark', auto: { ...saved.auto, mode: 'off' } });
          await fit(swc, tabs.viewOf(set).getBounds());
          await swc.executeJavaScript("document.querySelector('#extList summary').click();true");
          await snap('access');
          await unfit(swc);
          looks.configure({ theme: 'dot-light' });
          win.setMinimumSize(360, 480); win.setContentSize(410, 780); win.emit('resize');
          await until('Compact extension controls', () => shellView.getBounds().width === 410);
          await fit(shellView.webContents, shellView.getBounds()); await fit(swc, tabs.viewOf(set).getBounds());
          await snap('narrow');
          await until('Compact Settings tab remains on screen', () => S(`(() => {
            const tab = document.querySelector('#tabs .tab[aria-selected="true"]');
            const bounds = tab.getBoundingClientRect();
            return document.elementFromPoint(bounds.left + bounds.width/2, bounds.top + bounds.height/2)?.closest('.tab') === tab;
          })()`));
          await swc.executeJavaScript("document.querySelector('#extList summary').click(); document.querySelector('#extDeveloper summary').click(); true");
          await snap('developer');
        } finally {
          for (const w of [swc, shellView.webContents]) if (!w.isDestroyed() && w.debugger.isAttached()) await unfit(w);
          win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize'); looks.configure(saved);
        }
      }
    } finally {
      ext._setPicker(null);
      for (const id of [V, set]) if (id != null) { try { tabs.close(id); } catch {} }
      tabs.activate(web);
    }
  }

  /** Autofill scenes (42), first size only: the suggestion list under a checkout's card number (one saved card), then
   *  under its address field (one saved address). Fixture entries in the throwaway profile's store, removed afterwards;
   *  the list opens as for the owner: the field has focus and a real press and release lands inside it. */
  async function passFill(p, web) {
    const store = require('./wallet').of(profile), ownerFill = require('./owner-fill');
    await store.ready;
    const saved = [await store.saveCard({ number: '4242 4242 4242 4242', expMonth: 4, expYear: 2030, name: 'Ann Lee', nickname: 'Work' }),
      await store.saveAddress({ label: 'Home', name: 'Ann Lee', street: ['1 High St', 'Flat 2'], city: 'Leeds', postcode: 'LS1 1AA', country: 'GB' })];
    let V = null;
    try {
      V = tabs.create({ url: url + 'fill/checkout' });
      await loaded(V, url + 'fill/checkout');
      const vwc = tabs.wcOf(V);
      await fit(vwc, tabs.viewOf(V).getBounds());
      await vwc.executeJavaScript('document.fonts.ready.then(() => true)');
      for (const [name, sel] of [['88-fill-card', '#n'], ['89-fill-address', '#a']]) {
        const r = await vwc.executeJavaScript(`(e => { e.focus(); const b = e.getBoundingClientRect(); return { x: Math.round(b.left + 24), y: Math.round(b.top + b.height / 2) }; })(document.querySelector('${sel}'))`);
        for (const type of ['mouseDown', 'mouseUp']) vwc.sendInputEvent({ type, ...r, button: 'left', clickCount: 1 });
        await until('the autofill list', () => { const o = ownerFill._popup(win); return !!(o && o.open && o.view.getVisible()); }, 8000);
        const pv = ownerFill._popup(win).view;
        await until('its row', () => pv.webContents.executeJavaScript(`document.querySelectorAll('#list li').length === 1 && document.fonts.ready.then(() => true)`));
        await fit(pv.webContents, pv.getBounds()); // an offscreen view keeps the size it first rendered at
        await shoot(p + name, [pv]);
        await unfit(pv.webContents).catch(() => {});
        ownerFill.close(win);
      }
      await unfit(vwc).catch(() => {});
    } finally {
      for (const x of saved) await store.remove(x.id).catch(() => {});
      if (V != null) { try { tabs.close(V); } catch {} }
      tabs.activate(web);
    }
  }

  /** Phase C: owner grant, Settings/2FA, both Needs you views, shield, and the shared passkey/QR choices. */
  async function passC(p, home) {
    const vault = require('./vault'), v = vault.of(profile), takeover = require('./takeover');
    const host = new URL(url).host, entries = [];
    let tk, g, set, web = null;
    vault._setTouchId(async () => true);
    const card = async (name, req) => {
      const done = prompt(req);
      await until(name, () => visible('#prompt')); await sleep(SETTLE_MS);
      await shoot(p + name); press('Escape'); await done; await gone('#prompt');
    };
    try {
      web = tabs.create({ url }); await loaded(web, url); // its own fixture tab: earlier scenes leave theirs elsewhere
      await card('96-agent-signin-grant', { kind: 'signin', origin: host, text: `Let the agent sign in to ${host} for you?`,
        choices: [{ id: 'allow', label: 'Allow' }, { id: 'not-now', label: 'Not now' }], safe: 'not-now' });
      entries.push(await v.save({ origin: url, username: 'ann@example.com', password: 'shot-only-password' }));
      await v.allowAgent(host); await v.setTotp(entries[0].id, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
      set = tabs.openSettings(); const sw = tabs.wcOf(set);
      await until('Phase C Passwords', () => !sw.isLoading() && sw.executeJavaScript(`document.querySelector('#agentGrants')?.textContent.includes(${JSON.stringify(host)})`));
      await fit(sw, tabs.viewOf(set).getBounds());
      await sw.executeJavaScript(`openSettingsSection('vault');true`); await sleep(SETTLE_MS);
      await shoot(p + '97-agent-signin-settings');
      await sw.executeJavaScript(`[...document.querySelectorAll('#logins button')].find(b=>b.textContent==='Change 2FA').click();[...document.querySelectorAll('#logins button')].find(b=>b.textContent==='Show code').click();true`);
      await until('the owner code', () => sw.executeJavaScript(`!![...document.querySelectorAll('#logins code')].find(e=>!e.hidden&&/^\\d{6}$/.test(e.textContent))`));
      await sleep(SETTLE_MS); await shoot(p + '98-owner-totp');
      await unfit(sw); tabs.close(set); set = null; tabs.activate(web);
      await S(`openShield();true`);
      await until('the shield grant', () => S(`!document.getElementById('shieldGrant').hidden`));
      await sleep(SETTLE_MS); await shoot(p + '99-shield-signin'); await S('closeShield();true');
      g = require('./ghost').of(profile).open({ owner: 'Epoch agent', ownerKind: 'agent', taskCount: 0 });
      await g.navigate(url); tk = takeover.task({ profile, owner: 'Epoch agent', label: 'Sign in to your account', tabs: () => [g] });
      const waiting = tk.handoff(g, 'one-time code', async () => ({ kind: 'one-time code', submittable: true }));
      await until('Needs you bar', () => S(`document.getElementById('takeoverText').textContent.includes('Needs you')`).catch(() => S(`document.getElementById('takeover').textContent.includes('Needs you')`)));
      await sleep(SETTLE_MS); await shoot(p + '100-needs-you-bar');
      setGhosts(true); const gv = ghostView();
      await until('Needs you ghost', () => !gv.webContents.isLoading() && gv.webContents.executeJavaScript(`document.querySelector('#list')?.textContent.includes('Needs you')`));
      await fit(gv.webContents, gv.getBounds()); await sleep(SETTLE_MS); await shoot(p + '101-needs-you-ghost', [gv]);
      await unfit(gv.webContents); setGhosts(false); await takeover.handBack(profile, { taskId: tk.id }); await waiting; tk.end(); tk = null; g.close(); g = null;
      await card('102-passkey-account', { kind: 'passkey', origin: host, text: 'Choose a passkey', choices: [{ id: '0', label: 'ann@example.com' }, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' });
      await card('103-add-qr-code', { kind: 'twofactor', origin: host, text: 'Add this 2FA code to a login', choices: [{ id: 'ann', label: 'ann@example.com' }, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' });
      const wc = tabs.wcOf(web);
      await wc.executeJavaScript(`(() => { const note=document.createElement('div');note.id='shot-passkey-failure';note.setAttribute('role','status');note.textContent='Passkey unavailable. Use a password or a security key.';Object.assign(note.style,{position:'fixed',bottom:'20px',left:'20px',padding:'12px 16px',background:'#18181b',color:'#fafafa',font:'14px system-ui',zIndex:'2147483647',borderRadius:'8px'});document.documentElement.append(note);return true; })()`);
      await fit(wc, tabs.viewOf(web).getBounds()); await sleep(SETTLE_MS); await shoot(p + '104-passkey-fallback'); await unfit(wc).catch(() => {});
      await wc.executeJavaScript(`document.getElementById('shot-passkey-failure').remove();true`);
    } finally {
      tk?.end(); g?.close(); setGhosts(false); if (set) tabs.close(set);
      for (const l of entries) await v.remove(l.id); vault._setTouchId(null);
      if (web != null) { try { tabs.close(web); } catch {} }
      try { tabs.activate(home); } catch {}
    }
  }

  async function passE(p, web) {
    const routines = require('./routines'), teach = require('./teach'), prefs = require('./settings-store').of(profile);
    const savedTeach = prefs.get('teaching'), savedSchedules = prefs.get('schedules');
    const store = routines.of(profile), at = Date.now(); let routine, sid, recording;
    const value = { name: 'Morning orders', goal: 'Review new orders and report what needs attention', steps: ['Open the orders page', 'Filter orders by {{status}}', 'Read the table and summarize changes'], parameters: [{ name: 'status', default: 'New' }], sites: ['https://orders.example.com'], checks: ['A table is visible'], budgets: { steps: 40, minutes: 10, spend: 0.5, daily: 2 }, triggers: [{ kind: 'weekday', time: '09:00', zone: 'Europe/Lisbon' }, { kind: 'open' }] };
    try {
      routine = store.save(value); routine = store.save({ ...value, steps: [...value.steps, 'Check the order count'] }, routine.id, routine.version);
      sid = tabs.openSettings(); await loaded(sid); let wc = tabs.wcOf(sid); await reloadPage(wc); await loaded(sid);
      await until('routine list', () => wc.executeJavaScript(`document.querySelector('#routineList').textContent.includes('Morning orders')`));
      await fit(wc, tabs.viewOf(sid).getBounds()); await wc.executeJavaScript(`openSettingsSection('routines');true`); await sleep(SETTLE_MS); await shoot(p + '100-routines'); await unfit(wc);
      teach.drafts.set(profile.id, { value, P: profile }); await reloadPage(wc); await loaded(sid);
      await until('routine draft', () => wc.executeJavaScript(`!document.querySelector('#routineEditor').hidden`)); await fit(wc, tabs.viewOf(sid).getBounds());
      await wc.executeJavaScript(`document.getElementById('routineHeading').scrollIntoView();true`); await sleep(SETTLE_MS); await shoot(p + '101-routine-draft'); await unfit(wc); teach.discard(profile);
      tabs.activate(web); const page = tabs.wcOf(web); if (page.getURL() !== url) { await page.loadURL(url); await loaded(web, url); }
      prefs.set('teaching', { recording: true }); await S('window.epochRoutines.refresh()'); recording = await teach.start(profile);
      await until('recording strip', () => S(`document.querySelector('#teachRecord').getAttribute('aria-pressed')==='true'`)); await sleep(SETTLE_MS); await shoot(p + '102-teach-recording'); teach.discard(profile);
      const replay = (await require('./replays').of(profile).list())[0];
      store.state.runs.push({ id: 'phase-e-shot', routine: routine.id, version: routine.version, name: routine.name, at, ended: at + 45000, status: 'done', late: true, cost: 0.042, summary: '12 new orders · 2 need your attention', replays: replay ? [replay.id] : [] }); store.flush();
      setGhosts(true); const gv = ghostView(); await until('routine runs view', () => !gv.webContents.isLoading()); await gv.webContents.executeJavaScript('refreshRoutineRuns()');
      await until('routine run card', () => gv.webContents.executeJavaScript(`document.querySelector('#routineRunList').textContent.includes('Morning orders')`)); await fit(gv.webContents, gv.getBounds()); await gv.webContents.executeJavaScript(`document.getElementById('routineRuns').scrollIntoView();true`); await sleep(SETTLE_MS); await shoot(p + '103-routine-runs', [gv]); await unfit(gv.webContents); setGhosts(false);
      prefs.set('schedules', { ...savedSchedules, paused: true }); await S('window.epochPhaseA.openQuick()'); await until('schedule pause', () => S(`document.querySelector('#quickSchedules').checked`)); await sleep(SETTLE_MS); await shoot(p + '104-schedules-paused'); await S('window.epochPhaseA.closeQuick()');
    } finally {
      teach.discard(profile); if (routine) store.remove(routine.id); store.state.runs = store.state.runs.filter(r => r.id !== 'phase-e-shot'); store.flush();
      prefs.set('teaching', savedTeach); prefs.set('schedules', savedSchedules); if (ghostView()) setGhosts(false); tabs.activate(web);
    }
  }

  /** R4 surfaces; native voice is a labelled text-only fixture, never a microphone in test mode. */
  async function passR4(p, web) {
    const sp = require('./spaces').of(profile), store = require('./settings-store').of(profile);
    const original = tabs.activeId(); let spaceId, stage;
    setDock(false);
    const cid = tabs.openChat(); await loaded(cid); const cw = tabs.wcOf(cid);
    await fit(cw, tabs.viewOf(cid).getBounds());
    await until('R4 chat', () => cw.executeJavaScript('typeof voice === "object"'));
    await cw.executeJavaScript(`newChat(); $('input').value='What should I explore next?'; autosize(); true`);
    await sleep(SETTLE_MS); await shoot(p + 'r4-composer-full');
    const previousPick = await cw.executeJavaScript(`({provider:S.provider,model:S.model,cat:S.cat})`);
    await cw.executeJavaScript(`S.cat={providers:[]}; S.provider='';S.model='';renderPick(); true`);
    await shoot(p + 'w1-composer-no-key');
    await cw.executeJavaScript(`Object.assign(S,${JSON.stringify(previousPick)});renderPick();true`);
    await cw.executeJavaScript(`$('addAttachment').click(); true`);
    await sleep(SETTLE_MS); await shoot(p + 'r4-plus-menu');
    await cw.executeJavaScript(`$('attachmentMenu').hidden=true; $('addAttachment').setAttribute('aria-expanded','false'); $('input').value=''; autosize(); window.r4VoiceFixture=EpochVoice.create({input:()=>'',listen:async()=>true,stopListening(){},send:async()=>'',speak:async()=>true,cancelSpeech(){},state:on=>{$('voiceState').hidden=!on;}}); r4VoiceFixture.start(); true`);
    await sleep(SETTLE_MS); await shoot(p + 'r4-voice-state');
    await cw.executeJavaScript(`r4VoiceFixture.stop(); newChat(); true`);
    const providers = require('./providers'), savedMode = store.get('ai.mode');
    providers._setBase('openrouter', { baseUrl: url + 'v1' });
    providers.setMode(profile, 'paid');
    try {
      await require('./keys').set('sk-or-v1-shot-' + 'x'.repeat(30), providers.slotOf('openrouter'));
      await cw.executeJavaScript(`epochChat.send('Help me plan a small project',{provider:'openrouter',model:'epoch-demo',nonce:S.nonce='title-shot'})`);
      await until('model-written chat title', () => cw.executeJavaScript(`$('title').textContent==='A small project plan' && S.chats.some(c=>c.id===S.chatId&&c.title==='A small project plan') && !S.live`));
      await sleep(SETTLE_MS); await shoot(p + 'r4-chat-title');
    } finally { providers._setBase('openrouter', null); store.set('ai.mode', savedMode); }
    await unfit(cw);
    tabs.activate(web); setDock(true);
    const dw = dockView().webContents;
    await until('R4 dock', () => !dw.isLoading() && dw.executeJavaScript('typeof renderAction === "function"'));
    await fit(dw, dockView().getBounds());
    await dw.executeJavaScript(`newChat(); $('input').value='Explain this page'; autosize(); true`);
    await sleep(SETTLE_MS); await shoot(p + 'r4-composer-dock', [dockView()]); await unfit(dw); setDock(false);
    await clickShell('#commandButton');
    await until('R4 command groups', () => S(`document.querySelectorAll('#commandGroups details').length>3`));
    await sleep(SETTLE_MS); await shoot(p + 'r4-command-menu'); await S('closeCommands(); true');
    spaceId = sp.create('Research'); tabs.create({ url: url + '?r4-space', space: spaceId, activate: false, lazy: true }); tabs.refresh();
    await S(`void epoch.spaces.delete(${JSON.stringify(spaceId)}); true`);
    await until('R4 delete card', () => S(`document.getElementById('prompt').dataset.kind==='space-delete' && !document.getElementById('prompt').hidden`));
    await sleep(SETTLE_MS); await shoot(p + 'r4-space-delete'); press('Escape'); await gone('#prompt');
    await require('./spaces').removeSpace(profile, spaceId, { prompt: async () => 'close' }, {}); spaceId = null;
    stage = tabs.create({ url: url + 'reading-b' }); await loaded(stage, url + 'reading-b');
    const page = tabs.wcOf(stage); await fit(page, tabs.viewOf(stage).getBounds());
    await page.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    // Freeze only this isolated world's animation clock at the dissolve's middle for a deterministic still.
    const source = require('./reading-page').readingPage;
    await page.executeJavaScriptInIsolatedWorld(1009, [{ code: `window.__r4Shot={raf:requestAnimationFrame,later:setTimeout,frames:[],timers:[]}; window.requestAnimationFrame=fn=>__r4Shot.frames.push(fn); window.setTimeout=fn=>__r4Shot.timers.push(fn); (${source})('start'); const rows=(${source})('batch'), row=rows.find(r=>r.text==='Une lecture calme')||rows.find(r=>r.text.length<200); (${source})('apply',[{id:row.id,text:'A quieter place to read'}]); for(const fn of __r4Shot.frames.splice(0))fn(performance.now()+240); if(!document.querySelector('[data-epoch-dissolve]'))throw Error('dissolve overlay missing'); true` }]);
    await sleep(SETTLE_MS); await shoot(p + 'r4-translation-dissolve');
    await page.executeJavaScriptInIsolatedWorld(1009, [{ code: `for(const fn of __r4Shot.timers)fn(); window.requestAnimationFrame=__r4Shot.raf; window.setTimeout=__r4Shot.later; true` }]);
    await unfit(page); tabs.close(stage, { quiet: true });
    const sid = tabs.openSettings(); await loaded(sid); const sw = tabs.wcOf(sid);
    await reloadPage(sw); await loaded(sid); await fit(sw, tabs.viewOf(sid).getBounds());
    await sw.executeJavaScript(`openSettingsSection('ai'); document.getElementById('aiDefaults').scrollIntoView({block:'center'}); true`);
    await sleep(SETTLE_MS); await shoot(p + 'r4-ai-defaults'); await unfit(sw);
    if (tabs.has(original)) tabs.activate(original); else tabs.activate(web);
  }

  async function passF(p, web) {
    const memory = require('./memories').of(profile); await memory.ready;
    const item = await memory.save('Home city: Lisbon');
    const settings = tabs.openSettings(); await loaded(settings);
    const wc = tabs.wcOf(settings); await reloadPage(wc); await loaded(settings); // an earlier scene's Settings tab predates the memory
    await fit(wc, tabs.viewOf(settings).getBounds());
    await until('phase F settings', () => wc.executeJavaScript('!!document.getElementById("memoryItems")?.children.length'));
    for (const [section, name] of [['memory', '90-memory'], ['backup', '91-backup'], ['about', '92-updates']]) {
      await wc.executeJavaScript(`openSettingsSection('${section}'); document.fonts.ready.then(() => true)`);
      if (section === 'about') await wc.executeJavaScript(`(() => {
        document.getElementById('updateEarlyRow').hidden = false;
        document.getElementById('updateCheck').disabled = false;
        document.getElementById('updateInstall').hidden = false;
        document.getElementById('updateStatus').textContent = 'Version 0.2.0 is ready';
        const n = document.getElementById('updateNotes'); n.textContent = 'Faster tab switching, signed updates and early builds.'; n.hidden = false;
        const h = document.getElementById('updateHistory'); h.replaceChildren();
        for (const [res, early, when] of [['ready 0.2.0', true, 'Nov 25, 10:15'], ['current', false, 'Nov 24, 09:00']]) {
          const li = document.createElement('li');
          const r = document.createElement('span'); r.className = 'uh-result'; r.textContent = res; li.append(r);
          if (early) { const b = document.createElement('span'); b.className = 'badge'; b.textContent = 'Early'; li.append(b); }
          const t = document.createElement('span'); t.className = 'uh-time'; t.textContent = when; li.append(t);
          h.append(li);
        }
        h.hidden = false;
        return true;
      })()`);
      await sleep(SETTLE_MS); await shoot(p + name);
    }
    const dialog = require('electron').dialog, originalPick = dialog.showOpenDialog;
    const archive = path.join(profile.dir, 'restore-fixture.epochbackup');
    fs.writeFileSync(archive, await require('./backup').encrypt({ v: 1, files: [{ name: 'Profiles/' + profile.id + '/settings.json', data: Buffer.from('{"v":1}').toString('base64'), sealed: false }] }, 'fixture backup password'));
    try {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [archive] });
      await wc.executeJavaScript(`openSettingsSection('backup'); document.getElementById('backupPassword').value='fixture backup password'; document.getElementById('backupPreview').click(); true`);
      await until('restore preview', () => wc.executeJavaScript('!document.getElementById("backupChanges").hidden'));
      await sleep(SETTLE_MS); await shoot(p + '98-restore-preview');
    } finally { dialog.showOpenDialog = originalPick; fs.rmSync(archive, { force: true }); }
    await unfit(wc); tabs.activate(web);
    require('./resume').of(profile).capture(tabs.sessionSnapshot());
    const rid = tabs.openInternal('resume'); await loaded(rid);
    const rwc = tabs.wcOf(rid); await fit(rwc, tabs.viewOf(rid).getBounds());
    await until('resume rows', () => rwc.executeJavaScript('document.getElementById("states").children.length > 0'));
    await sleep(SETTLE_MS); await shoot(p + '93-resume'); await unfit(rwc); tabs.close(rid);
    const error = tabs.create({ url: require('./tabs').errorPageUrl({ kind: 'crash', code: 1, url: 'https://example.test/' }) });
    await loaded(error); const ewc = tabs.wcOf(error); await fit(ewc, tabs.viewOf(error).getBounds()); await sleep(SETTLE_MS); await shoot(p + '94-crash'); await unfit(ewc); tabs.close(error);
    const chat = require('./chat-store').of(profile); await chat.ready;
    const id = 'f'.repeat(16), reply = { id: 'mf-fixture', role: 'assistant', text: 'I’ll keep that in mind.', at: Date.now(), memories: [item.id] };
    chat._chats().unshift({ id, title: 'Home city', at: Date.now(), createdAt: Date.now(), provider: '', model: '', messages: [{ id: 'mf-owner', role: 'user', text: 'Remember Home city: Lisbon', at: Date.now() }, reply] });
    const cid = tabs.openChat(); await loaded(cid); const cwc = tabs.wcOf(cid); await fit(cwc, tabs.viewOf(cid).getBounds());
    await until('chat opens', () => cwc.executeJavaScript('typeof openChat === "function"')); await cwc.executeJavaScript(`openChat('${id}')`);
    await until('saved memory line', () => cwc.executeJavaScript('document.getElementById("log").textContent.includes("Saved to memory")')); await sleep(SETTLE_MS); await shoot(p + '95-memory-undo'); await unfit(cwc);
    await chat.remove(id); await memory.remove(item.id); tabs.activate(web);
    for (const [name, req] of [
      ['96-recovery', { kind: 'recovery', origin: 'Epoch', text: 'Epoch quit unexpectedly', choices: [{ id: 'restore', label: 'Restore tabs' }, { id: 'skip', label: 'Not now' }], safe: 'skip' }],
      ['99-update-ready', { kind: 'update', origin: 'Epoch', text: 'Version 0.2.0 is ready · Faster tab switching and signed updates', choices: [{ id: 'later', label: 'Later' }, { id: 'install', label: 'Install and restart' }], safe: 'later' }],
      ['97-hung', { kind: 'hung', origin: 'Epoch', text: 'This tab is not responding', choices: [{ id: 'wait', label: 'Wait' }, { id: 'reload', label: 'Reload' }], safe: 'wait' }]
    ]) {
      const done = prompt(req); await until('phase F prompt', () => visible('#prompt')); await sleep(SETTLE_MS); await shoot(p + name); press('Escape'); await done; await gone('#prompt');
    }
    tabs.activate(web);
  }

  /** Pass-6 scenes (front screen first), first size only: the chat's live step line with the bar's working line, the
   * owner taking the wheel by using the tab (Paused · you're driving, Hand back in chat and bar), the Take over menu, a
   * background task with Watch and its ghost card's live thumbnail, the agent asking "Work in background tabs?", and the
   * agent at work beside pass D1's split view and picture-in-picture button. */
  async function pass6(p, web) {
    const takeover = require('./takeover'), ghost = require('./ghost');
    tabs.activate(web);
    setDock(true);
    const dwc = dockView().webContents, D = js => dwc.executeJavaScript(js, true);
    await until('the chat panel', () => !dwc.isLoading() && D(`typeof epochChat === 'object' && typeof paintLive === 'function'`));
    await fit(dwc, dockView().getBounds()); await fit(tabs.wcOf(web), tabs.viewOf(web).getBounds());
    const page = tabs.pageFor(web);
    let tk = takeover.task({ profile, owner: 'Epoch chat', label: 'Find three niche documentaries about lighthouses', tabs: () => [page] });
    const stage = (text, step) => { if (step) tk.step(step); return D(`(() => { newChat();
      S.messages = [{ id: 'u6', role: 'user', text: 'Find three niche documentaries about lighthouses', at: Date.now() },
        { id: 'r6', role: 'assistant', text: ${JSON.stringify(text)}, at: Date.now(), model: 'epoch-demo', streaming: true, taskId: ${JSON.stringify(tk.id)},
          ...${JSON.stringify(step ? { toolSteps: [{ kind: 'read', title: 'Lighthouse documentaries', host: '127.0.0.1', state: 'running' }], stepSymbols: require('./data/chat-steps-symbols.json') } : {})} }];
      S.live = { chatId: 'shot', messageId: 'r6' }; S.tasks = ${JSON.stringify(takeover.list(profile))}; setBusy(true); renderLog(); return true; })()`); };
    const tasksIn = () => D(`(S.tasks = ${JSON.stringify(takeover.list(profile))}, paintLive(), true)`);
    let V = null;
    try {
      await stage(''); // the app sets no task step for the wait: the reply's own note is the only one
      await D(`S.chatId = 'shot'; true`);
      dwc.send('chat:update', { kind: 'wait', chatId: 'shot', messageId: 'r6', text: 'Waiting for Anthropic…' });
      await until('first-answer wait with Stop', () => D(`document.querySelector('.msg.ai .wait')?.textContent === 'Waiting for Anthropic…' && !document.getElementById('stop').hidden`));
      await sleep(SETTLE_MS); await shoot(p + '71a-chat-wait', [dockView()]);
      await stage('Looking through a few lists of documentaries.', 'Reading 127.0.0.1');
      await until('the live step', () => D(`document.querySelector('.msg.ai .tool-step-current')?.textContent === 'Read Lighthouse documentaries · 127.0.0.1'`));
      await until('the working line', () => visible('#working'));
      await sleep(SETTLE_MS);
      await shoot(p + '71-chat-steps', [dockView()]);
      takeover.onOwnerInput(web, { type: 'mouseDown', trusted: true, visible: true }, profile); // the owner clicks the page the agent works in
      await until('paused', () => takeover.list(profile).some(t => t.id === tk.id && t.state === 'paused'));
      await tasksIn();
      await until('the strips', async () => await visible('#takeover') && await D(`!!document.querySelector('.msg.ai .held button')`));
      await sleep(400);
      await shoot(p + '72-chat-paused', [dockView()]);
      await takeover.handBack(profile, { taskId: tk.id });
      await until('running again', () => takeover.list(profile).some(t => t.id === tk.id && t.state === 'running'));
      await S(`document.querySelector('#takeOver').click(); true`);
      await until('the Take over menu', () => visible('#takeOverMenu'));
      await overlay(true);
      await sleep(SETTLE_MS);
      await shoot(p + '73-takeover-menu', [dockView()]);
      press('Escape'); await gone('#takeOverMenu'); await overlay(false);
      tk.end();
      // a task with Background on: the bar's Watch, and the ghost panel's card with its live thumbnail
      const g = ghost.open({ owner: 'Epoch chat', ownerKind: 'agent', taskCount: 0 });
      await g.navigate(url + '?documentaries');
      tk = takeover.task({ profile, owner: 'Epoch chat', label: 'Compare five lighthouse documentaries', tabs: () => [g] });
      tk.step('Opening 127.0.0.1 in a background tab'); g.report('Opening 127.0.0.1 in a background tab'); g.setCost(0.0042);
      setDock(false);
      setGhosts(true); const gv = ghostView(), gwc = gv.webContents;
      await until('the live thumbnail', () => !gwc.isLoading() && gwc.executeJavaScript(`document.querySelectorAll('#list li.has-thumb').length === 1`), 15000);
      await until('Watch', () => visible('#watch'));
      await fit(gwc, gv.getBounds());
      await sleep(SETTLE_MS);
      await shoot(p + '74-background-watch', [gv]);
      await unfit(gwc);
      setGhosts(false); tk.end(); g.close();
      // the agent asks first: "Work in background tabs?" in the bar and in the chat
      tabs.activate(web); setDock(true);
      await until('the chat panel again', () => D(`typeof paintLive === 'function'`));
      tk = takeover.task({ profile, owner: 'Epoch chat', label: 'Compare five lighthouse documentaries', tabs: () => [page] });
      await stage('Five lists to compare. I can open them side by side.', 'Asking to work in background tabs');
      const done = prompt({ kind: 'background', origin: 'Epoch chat', text: 'Work in background tabs? Comparing five documentary lists at once',
        choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], safe: 'no' });
      await until('the card', async () => await visible('#prompt') && await D(`!!document.querySelector('.prompt-card')`));
      await sleep(SETTLE_MS);
      await shoot(p + '75-background-ask', [dockView()]);
      press('Escape'); await done; await gone('#prompt');
      // with pass D1: the agent at work in the focused side of a split, on a playing video: the picture-in-picture button,
      // the shield, the working line and Take over (its menu open) share the bar; the focus mark sits over that side
      tk.end(); setDock(false); await unfit(dwc).catch(() => {});
      V = tabs.create({ url: url + 'd1/video' });
      await until('a playing video', () => tabs.list().tabs.find(t => t.id === V)?.video === true, 15000);
      tabs.split(web, V, { focus: 'right' });
      tk = takeover.task({ profile, owner: 'Epoch chat', label: 'Find the trailer of a lighthouse documentary', tabs: () => [tabs.pageFor(V)] });
      tk.step('Reading 127.0.0.1');
      const sv = () => win.contentView.children.find(v => { try { return v.webContents.getURL().includes('index.html?split=1'); } catch { return false; } });
      await until('the divider', () => !!sv() && !sv().webContents.isLoading() && sv().getBounds().width === 6);
      await fit(tabs.wcOf(web), tabs.viewOf(web).getBounds()); await fit(tabs.wcOf(V), tabs.viewOf(V).getBounds()); await fit(sv().webContents, sv().getBounds());
      await until('the bar at work', async () => await visible('#pip') && await visible('#working') && await visible('#takeOver') && await S(`!document.getElementById('splitMark').hidden`));
      await S(`document.querySelector('#takeOver').click(); true`);
      await until('the Take over menu', () => visible('#takeOverMenu'));
      await overlay(true); await sleep(SETTLE_MS);
      await shoot(p + '76-agent-split-pip', [tabs.viewOf(web), sv()]);
      press('Escape'); await gone('#takeOverMenu'); await overlay(false);
      await unfit(sv().webContents).catch(() => {}); await unfit(tabs.wcOf(V)).catch(() => {});
    } finally {
      for (const t of takeover.list(profile)) takeover.stop(profile, t.id);
      await D(`newChat(); true`).catch(() => {});
      await unfit(dwc).catch(() => {}); await unfit(tabs.wcOf(web)).catch(() => {});
      try { tabs.unsplit(web); } catch {}
      if (V != null) { try { tabs.close(V); } catch {} }
      setDock(false); tabs.activate(web);
    }
  }

  /** The tab pass (27): the strip with pinned tabs, a named and a collapsed group and the speaker on a playing and a muted
   *  tab; a group's name field; a drag under way; tab search; the rail with groups; a tab dragged over a split's pane.
   *  No sound: the audio state is Chromium's own event, emitted here, never a page playing. */
  async function passTabs(p, web) {
    const ta = require('./tab-actions'), store = require('./plugins').of(profile), savedLayout = JSON.parse(JSON.stringify(store.data.layout));
    const opened = [], urls = new Map(), add = slug => { const target = `${url}tp/${slug}`, id = tabs.create({ url: target, activate: false }); opened.push(id); urls.set(id, target); return id; };
    const ready = id => loaded(id, urls.get(id));
    const fitted = new Set(), fitTo = async id => { const w = tabs.wcOf(id); await fit(w, tabs.viewOf(id).getBounds()); fitted.add(w); };
    const rectOf = sel => S(`(r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width }))(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect())`);
    const mouse = (type, at) => swc.sendInputEvent({ type, x: Math.round(at.x), y: Math.round(at.y), button: 'left', ...(type === 'mouseMove' ? { modifiers: ['leftbuttondown'] } : { clickCount: 1 }) });
    // a key flushes moves an unshown view holds back; only when needed, since a key press also shows the focus ring
    const dragTo = async (from, to, ready) => { mouse('mouseDown', from); await sleep(40); for (let k = 1; k <= 10; k++) { mouse('mouseMove', { x: from.x + (to.x - from.x) * k / 10, y: from.y + (to.y - from.y) * k / 10 }); await sleep(30); }
      if (!await until('the drag', ready, 1500).then(() => true, () => false)) press('Shift'); };
    const letGo = async at => { press('Escape'); mouse('mouseUp', at); await until('the drag to end', async () => !await S(`!!document.querySelector('.tab.dragging')`)); };
    try {
      // the earlier scenes' tabs make way, the fixture page too (only pass FS's own tabs follow at this size; the loop closes it after)
      for (const t of tabs.list().tabs) if (!t.isHome) tabs.close(t.id);
      const [mail, cal, r1, r2, l1, l2, l3, radio, shanty] = Object.keys(TAB_PAGES).map(add);
      for (const id of opened) await ready(id);
      tabs.pin(mail, true); tabs.pin(cal, true);
      const research = tabs.group([r1, r2], { name: 'Research', color: '#5aa9e6' });
      tabs.group([l1, l2, l3], { name: 'Later', color: '#7bc47f', collapsed: true });
      tabs.wcOf(radio).emit('audio-state-changed', { audible: true });
      tabs.setMuted(shanty, true); tabs.wcOf(shanty).emit('audio-state-changed', { audible: true });
      tabs.activate(r1);
      await until('the strip', () => S(`document.querySelectorAll('#tabs .glabel').length === 2 && document.querySelectorAll('#tabs .tab .aud:not([hidden])').length === 2 && document.querySelectorAll('#tabs .tab.pinned').length === 3`));
      await until('the favicons', () => tabs.list().tabs.filter(t => t.favicon).length >= 6);
      await fitTo(r1); await sleep(SETTLE_MS);
      await shoot(p + '77-tabs-strip');

      // Rename… from the group's menu: the label becomes its name field
      ta.groupMenuItems(tabs, research, profile).find(i => i.label === 'Rename…').click();
      await until('the name field', () => S(`document.activeElement === document.querySelector('.glabel input')`));
      await sleep(SETTLE_MS);
      await shoot(p + '78-group-rename');
      press('Escape'); await until('the name field to close', async () => !await S(`!!document.querySelector('.glabel input')`));

      // a drag under way: Harbour radio on its way into Research (Esc cancels it)
      const from = await rectOf(`.tab[data-id="${radio}"]`), into = await rectOf(`.tab[data-id="${r2}"]`);
      await dragTo({ x: from.x - from.w / 4, y: from.y }, { x: into.x - into.w / 2, y: from.y }, () => S(`!!document.querySelector('.tab.dragging')`)); // grab by the title, clear of the speaker button
      await until('the drag', () => S(`!!document.querySelector('.tab.dragging')`)); await sleep(SETTLE_MS);
      await shoot(p + '79-tab-drag');
      await letGo({ x: into.x, y: from.y });

      // tab search: every tab of this window, with its group, pin and sound marks
      await S(`run('/tabs'); true`);
      await until('#tabSearch', async () => await visible('#tabSearch') && await S(`document.querySelectorAll('#tabResults li[data-id]').length > 8`));
      await overlay(true); await sleep(SETTLE_MS);
      await shoot(p + '80-tab-search');
      press('Escape'); await gone('#tabSearch'); await overlay(false);

      // vertical tabs: pinned icons on top, the groups' labels and bands down the rail
      store.configure({ layout: { position: 'top', verticalTabs: true, autoHide: false, compact: false } }); layout();
      const rail = require('./profiles').windowOf(profile).tabRail;
      await until('the rail with groups', () => rail && !rail.webContents.isLoading() && rail.webContents.executeJavaScript(`document.querySelectorAll('.glabel').length === 2`));
      await fit(rail.webContents, rail.getBounds()); fitted.add(rail.webContents); await fitTo(r1); await sleep(SETTLE_MS);
      await shoot(p + '81-tabs-rail');
      // §451: ⌘T floats over the page; a question takes a row on top until it is answered; collapsed to icons
      const settle = async () => { await fit(rail.webContents, rail.getBounds()); await fitTo(r1); await sleep(SETTLE_MS); };
      focusShell('new-tab'); await until('the floating address', () => S(`document.getElementById('cmd').offsetWidth > 0`)); await overlay(true); await settle();
      await shoot(p + '81a-side-tabs-new-tab');
      press('Escape'); await overlay(false);
      const asked = prompt({ kind: 'login', origin: '127.0.0.1', text: 'save the password for ann@example.com in Epoch?', choices: [{ id: 'save', label: 'save' }, { id: 'not-now', label: 'not now' }], safe: 'not-now' });
      await until('the question', () => visible('#prompt')); await until('its row', () => tabs.viewOf(r1).getBounds().y === shellView.getBounds().height); await settle();
      await shoot(p + '81b-side-tabs-question');
      press('Escape'); await asked; await gone('#prompt');
      await rail.webContents.executeJavaScript(`document.getElementById('railToggle').click(); true`);
      await until('the collapsed rail', () => rail.getBounds().width === 72 && tabs.viewOf(r1).getBounds().y === 0); await settle();
      await shoot(p + '81c-side-tabs-collapsed');
      await rail.webContents.executeJavaScript(`document.getElementById('railToggle').click(); true`);
      await until('the open rail', () => rail.getBounds().width === 232);
      await unfit(rail.webContents); fitted.delete(rail.webContents);
      store.configure({ layout: savedLayout }); layout(); await sleep(SETTLE_MS);

      // a split on screen and a tab dragged below the bar: the pane under the pointer is outlined
      tabs.split(r1, r2); tabs.activate(r1);
      const divider = () => win.contentView.children.find(v => { try { return v.webContents.getURL().includes('index.html?split=1'); } catch { return false; } });
      await until('the divider', () => !!divider() && !divider().webContents.isLoading() && divider().getBounds().width === 6);
      const sv = divider(); await fitTo(r1); await fitTo(r2); await fit(sv.webContents, sv.getBounds()); fitted.add(sv.webContents);
      const rb = tabs.viewOf(r2).getBounds(), start = await rectOf(`.tab[data-id="${radio}"]`), over = { x: rb.x + rb.width / 2, y: rb.y + rb.height / 3 };
      await dragTo({ x: start.x - start.w / 4, y: start.y }, over, () => S(`!document.getElementById('splitDrop').hidden`));
      await until('the pane outline', () => S(`!document.getElementById('splitDrop').hidden`)); await overlay(true); await sleep(SETTLE_MS);
      await shoot(p + '82-split-drop', [tabs.viewOf(r2), sv]);
      await letGo(over); await overlay(false);
    } finally {
      for (const w of fitted) await unfit(w).catch(() => {});
      try { store.configure({ layout: savedLayout }); layout(); } catch {}
      for (const id of opened) { try { tabs.close(id); } catch {} }
      if (tabs.list().tabs.some(t => t.id === web)) tabs.activate(web);
    }
  }

  async function pass5c(p, web) {
    const lab = require('./lab'),
      LW = require('./lab-workspace'),
      D = require('./dashboards'),
      host = require('./plugin-host'),
      settings = require('./settings-store').of(profile),
      providers = require('./providers'),
      savedAI = settings.get('ai');
    let tab, set;
    try {
      setDock(true);
      const dock = dockView();
      await fit(dock.webContents, dock.getBounds());
      const webWC = tabs.wcOf(web);
      await fit(webWC, tabs.viewOf(web).getBounds());
      await until(
        'chat lab',
        () =>
          dock &&
          !dock.webContents.isLoading() &&
          dock.webContents.executeJavaScript(`!!document.getElementById('lab')`)
      );
      await dock.webContents.executeJavaScript(
        `document.getElementById('lab').checked=true;document.body.classList.add('lab-on');document.getElementById('input').value='Analyze the weekly totals';true`
      );
      await sleep(SETTLE_MS);
      await shoot(p + '45-chat-lab', [dock]);
      await unfit(webWC);
      setDock(false);
      const workspace = LW.folder(profile, 'weekly');
      LW.write(
        workspace,
        'report.csv',
        'Week,Orders\nMonday,12\nTuesday,18\nWednesday,23\nThursday,17\nFriday,24'
      );
      LW.write(
        workspace,
        'total.js',
        'const rows=(await workspace.read("report.csv")).split("\\n").slice(1);return {value:rows.reduce((sum,row)=>sum+Number(row.split(",")[1]),0),label:"Orders this week"};'
      );
      await lab.run(
        profile,
        {
          workspace: 'weekly',
          layer: 'javascript',
          code: 'console.log("Five rows analyzed");return {value:94,label:"Orders this week"};'
        },
        { lab: true }
      );
      tab = tabs.openInternal('lab');
      const wc = tabs.wcOf(tab),
        L = js => wc.executeJavaScript(js);
      await until('lab panel', () => !wc.isLoading() && L(`document.getElementById('jobs').children.length>0`));
      await L(`document.getElementById('workspace').value='weekly';true`);
      const running = lab.run(
        profile,
        {
          workspace: 'weekly',
          layer: 'javascript',
          code: 'await new Promise(resolve=>setTimeout(resolve,4000));return {value:94};'
        },
        { lab: true }
      );
      await until('running lab job', () =>
        L(`document.getElementById('jobs').textContent.includes('running')`)
      );
      await sleep(SETTLE_MS);
      await shoot(p + '46-lab-panel');
      lab.stop(profile);
      await running;
      await L(`document.getElementById('filesTab').click();true`);
      await until('lab files', () => L(`document.getElementById('files').textContent.includes('report.csv')`));
      await L(`open('report.csv')`);
      await sleep(SETTLE_MS);
      await shoot(p + '47-lab-files');
      tabs.activate(web);
      setDock(true);
      await fit(dock.webContents, dock.getBounds());
      await fit(webWC, tabs.viewOf(web).getBounds());
      await dock.webContents.executeJavaScript(
        `newChat();document.getElementById('input').value='Analyze report.csv';true`
      );
      const consent = prompt(
        {
          kind: 'lab',
          origin: 'Lab',
          text: 'Use the lab for this?',
          choices: [
            { id: 'yes', label: 'Yes' },
            { id: 'no', label: 'No' }
          ],
          safe: 'no'
        },
        { timeoutMs: 0 }
      );
      await until('lab card', () =>
        dock.webContents.executeJavaScript(
          `document.getElementById('log').textContent.includes('Use the lab for this?')`
        )
      );
      await sleep(SETTLE_MS);
      await shoot(p + '48-use-lab', [dock]);
      for (const q of require('./profiles').windowOf(profile).prompts.values())
        if (q.ask.kind === 'lab') q.finish('no');
      await consent;
      await unfit(webWC);
      setDock(false);
      const d = D.of(profile).create('Workspace totals');
      D.open(profile, d.id);
      host.endTransition(profile);
      const widget = await lab.computed(
        profile,
        {
          workspace: 'weekly',
          script: 'total.js',
          layer: 'javascript',
          type: 'stat',
          title: 'Weekly orders',
          schedule: 0
        },
        { lab: true, prompt: async () => 'yes' }
      );
      const refreshWidget = () => require('./widget-service').refresh(profile, widget.widget.id);
      let refreshed = await refreshWidget();
      // shortcut: one retry when the lab runner's 30 s clock ran out, which so far happens only inside a loaded full e2e run
      // (two standalone runs, one under CPU stress, pass first time); a second timeout still fails the run.
      if (!refreshed.ok && refreshed.error === 'timeout') refreshed = await refreshWidget();
      if (!refreshed.ok) throw new Error('computed widget refresh: ' + (refreshed.message || refreshed.error)); // say why, not only that the card never showed 94
      const db = tabs.wcOf(tabs.activeId());
      await until(
        'computed widget',
        () =>
          !db.isLoading() &&
          db.executeJavaScript(`document.querySelector('.widget-card')?.textContent.includes('94')`)
      );
      await sleep(SETTLE_MS);
      await shoot(p + '49-computed-widget');
      set = tabs.openSettings();
      const sw = tabs.wcOf(set);
      await until(
        'skills settings',
        () => !sw.isLoading() && sw.executeJavaScript(`document.getElementById('skillList').children.length>=8`)
      );
      await sw.executeJavaScript(`openSettingsSection('skills');true`);
      await sleep(SETTLE_MS);
      await shoot(p + '50-skills-settings');
      tabs.activate(web);
      setDock(true);
      await fit(dock.webContents, dock.getBounds());
      await fit(webWC, tabs.viewOf(web).getBounds());
      // Use the local fake's existing model list/key; no stale consent draft or unconfigured picker in this scene.
      providers._setBase('openrouter', { baseUrl: url + 'v1' });
      providers.setMode(profile, 'paid');
      if (!((providers.cache().openrouter || {}).models || []).length) {
        const keys = require('./keys');
        await keys.ready;
        if (!keys.get(providers.slotOf('openrouter'))) await keys.set('sk-or-v1-shot-' + 'x'.repeat(30), providers.slotOf('openrouter'));
        await providers.refresh('openrouter');
      }
      await dock.webContents.executeJavaScript(
        `(async()=>{await epochChat.ai.setModel('openrouter','epoch-demo');S.provider='';newChat();await loadModels();document.getElementById('input').value='';autosize();status('');return true;})()`
      );
      await until('Ask scene model', () =>
        dock.webContents.executeJavaScript(
          `S.provider==='openrouter'&&S.model==='epoch-demo'&&!S.busy&&document.getElementById('input').value===''&&!document.getElementById('status').textContent`
        )
      );
      await swc.executeJavaScript(`setAskMode(true);document.getElementById('cmd').focus();true`); // focused in Ask: the empty prompt
      await until('Ask mode placeholder', () =>
        S(`askMode&&document.getElementById('cmd').placeholder==='Ask Epoch…'`)
      );
      await sleep(SETTLE_MS);
      await shoot(p + '51-ask-bar', [dock]);
      await swc.executeJavaScript(`setAskMode(false);document.getElementById('cmd').blur();true`);
      await unfit(webWC);
      await unfit(dock.webContents);
    } finally {
      lab.close(profile);
      providers._setBase('openrouter', null);
      settings.set('ai', savedAI);
      host.endTransition(profile);
      if (tab) tabs.close(tab);
      if (set) tabs.close(set);
      setDock(false);
      tabs.activate(web);
    }
  }

  /** Phase A: every new owner surface, plus sleeping tabs and the sidebar beside a rail and split. */
  async function passA(p, web) {
    const store = require('./settings-store').of(profile), saved = store.get('sidebar');
    const look = require('./plugins').of(profile), oldLayout = { ...look.data.layout }, wr = require('./profiles').windowOf(profile), savedDock = wr.dockOpen;
    const fitted = new Set(), made = [];
    if (!tabs.has(web)) made.push(web = tabs.create({ url })); // passTabs closed the earlier scenes' tabs, this fixture page included
    const fitView = async view => { if (!view || view.webContents.isDestroyed()) return; const wc = view.webContents; if (fitted.has(wc)) await unfit(wc); await fit(wc, view.getBounds()); fitted.add(wc); };
    try {
      tabs.activate(web); tabs.navigate(web, url); await loaded(web, url); await S(`document.activeElement?.blur(); closePanel(); closeShield(); true`);
      await clickShell('#blocked');
      await until('site settings', () => S(`document.querySelectorAll('#sitePermissions select').length === 0 && !!document.querySelector('#shieldDomain').textContent && !!document.querySelector('#siteSafe').textContent`));
      await fitView(tabs.viewOf(web)); await sleep(SETTLE_MS); await shoot(p + '91-site-settings');
      await S(`document.querySelector('#siteAccessTab').click(); document.querySelector('#siteClear').click(); true`); await sleep(SETTLE_MS); await shoot(p + '92-site-clear');
      await S(`closeShield(); document.activeElement?.blur(); true`);
      store.set('sidebar', { enabled: true, width: 640, panels: [{ id: 'shotmessages', name: 'WhatsApp', url: url + 'panel-a', zoom: .8 }, ...require('./pages/panel-presets').presets.map(p => ({ id: 'shot' + p.id, name: p.name, url: p.url }))] }); layout();
      await S(`epoch.sidebar.open('shotmessages')`);
      const pv = wr.panels.get('shotmessages');
      await until('web panel', () => tabReady(pv.webContents, url + 'panel-a'));
      for (const v of [wr.sidebarView, wr.panelBar]) await until('panel chrome', () => v.webContents.executeJavaScript(`typeof epochPhaseA === 'object'`));
      for (const v of [wr.sidebarView, wr.panelFrame, wr.panelBar, pv, tabs.viewOf(web)]) await fitView(v);
      await sleep(SETTLE_MS); await shoot(p + '93-web-panel');
      await S(`epoch.sidebar.resize(760, false); epoch.sidebar.action('out'); epoch.sidebar.action('pin')`);
      for (const v of [wr.panelFrame, wr.panelBar, pv]) await fitView(v);
      await sleep(SETTLE_MS); await shoot(p + '93c-panel-header-controls');
      const iconTab = tabs.create({ url: url + 'icon-panel' }); made.push(iconTab); await loaded(iconTab, url + 'icon-panel');
      await until('the icon tab favicon', () => tabs.list().tabs.find(t => t.id === iconTab)?.favicon); // the picker offers the captured favicon
      await S(`epoch.sidebar.edit({tabId:${iconTab},url:${JSON.stringify(url + 'icon-panel')}})`);
      await until('panel icon picker', () => S(`!document.getElementById('panelEditor').hidden && document.querySelectorAll('#panelIconPicker button').length >= 8`));
      await S(`document.querySelector('#panelIconPicker [data-icon=star]').click(); document.getElementById('panelColorEnabled').click(); true`);
      await sleep(SETTLE_MS); await shoot(p + '93d-panel-icon-picker');
      await S(`document.getElementById('panelEditorName').value='My page'; document.getElementById('panelEditorForm').requestSubmit(); true`);
      await until('saved custom panel', () => store.get('sidebar').panels.some(p => p.name === 'My page' && p.icon?.value === 'star'));
      const customPanel = store.get('sidebar').panels.find(p => p.name === 'My page');
      await S(`epoch.sidebar.edit({id:${JSON.stringify(customPanel.id)}})`);
      await until('editing a saved icon', () => S(`!document.getElementById('panelEditor').hidden && document.getElementById('panelEditorTitle').textContent === 'Edit panel'`));
      await sleep(SETTLE_MS); await shoot(p + '93e-panel-icon-edit');
      await S(`epochPhaseA.closePanelEditor(); epoch.sidebar.close(); epoch.sidebar.open('shotmessages')`);
      tabs.activate(web);
      await until('resize handle', () => !wr.panelDivider.webContents.isLoading() && wr.panelDivider.webContents.executeJavaScript(`document.documentElement.dataset.surface === 'panelresize'`));
      await fitView(wr.panelDivider);
      await wr.panelDivider.webContents.executeJavaScript(`document.getElementById('panelResize').focus(); true`);
      wr.panelDivider.webContents.sendInputEvent({ type: 'mouseMove', x: 3, y: 200 }); // the hover highlight, as the pointer finds the handle
      await sleep(SETTLE_MS); await shoot(p + '93a-panel-resize-handle');
      wr.panelDivider.webContents.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 });
      if (!wr.dockOpen) await S(`epoch.chat.open()`);
      const chatWC = wr.dock.webContents;
      await until('panel chat context', () => !chatWC.isLoading() && chatWC.executeJavaScript(`typeof previewContext === 'function'`));
      await chatWC.executeJavaScript(`document.getElementById('attachPanel').click(); true`);
      await until('side panel chip', () => chatWC.executeJavaScript(`document.getElementById('attach').textContent.includes('WhatsApp · side panel')`));
      for (const v of [wr.dock, tabs.viewOf(web)]) await fitView(v); // the dock took room from the page: lay both out at their new sizes
      await sleep(SETTLE_MS); await shoot(p + '93b-panel-chat-chip', [wr.dock]);
      if (!savedDock) await S(`epoch.chat.toggle()`);
      await S(`epoch.sidebar.quick()`);
      await until('quick settings', () => S(`!document.querySelector('#quickSettings').hidden && !!document.querySelector('#quickPerformance')`));
      await passW6QuickSettings(p, '94-quick-settings', true);
      await S(`epochPhaseA.closeQuick(); epoch.sidebar.open('$performance')`);
      await until('Performance gauges', () => wr.performanceView?.webContents.executeJavaScript(`document.querySelectorAll('.dot-gauge circle').length === 2 * (epochPerformance.DOTS + 4) && /GB/.test(document.getElementById('ramUsage').textContent)`));
      await wr.performanceView.webContents.executeJavaScript(`
        clearInterval(performanceTimer); performanceTimer = null; ++performanceRequest;
        performanceLimits.update({totalGB:16,ramMB:3.3*1024,limiter:{ramGB:2,cpu:2,sleepMinutes:0}});
        document.getElementById('ramUsage').textContent='Epoch uses 3.3 of 16 GB';
        document.getElementById('ramGauge').innerHTML=epochPerformance.dial('ramDial',3.3/16);
        true`);
      for (const v of [wr.performanceView, wr.panelFrame, wr.panelBar, wr.panelDivider]) await fitView(v);
      await sleep(SETTLE_MS); await shoot(p + '94b-performance-gauges');
      await S(`epoch.sidebar.close(); epoch.settings.open('sidebar')`);
      const sid = tabs.activeId(), sw = tabs.wcOf(sid); made.push(sid);
      await until('sidebar settings', () => sw.executeJavaScript(`!!document.querySelector('#sidebarPanels li')`));
      await fitView(tabs.viewOf(sid)); await sw.executeJavaScript(`openSettingsSection('sidebar'); true`);
      await sleep(SETTLE_MS); await shoot(p + '95-sidebar-settings');
      await sw.executeJavaScript(`document.getElementById('sidebarPresets').scrollIntoView(); true`);
      await sleep(SETTLE_MS); await shoot(p + '94a-panel-presets');
      tabs.activate(web);
      const sleepyUrl = url + 'sleep-a', sleepy = tabs.create({ url: sleepyUrl }); made.push(sleepy);
      await loaded(sleepy, sleepyUrl); tabs.activate(web);
      await until('sleeping tab preview capture', () => !tabs.wcOf(sleepy).isBeingCaptured()); // the hover preview captures each loaded tab; a captured tab stays awake (§95)
      if (!await tabs.discard(sleepy) || tabs.activeId() !== web) throw new Error('screenshot tab did not sleep in the background');
      await fitView(tabs.viewOf(web)); await sleep(SETTLE_MS); await shoot(p + '96-sleeping-tab');
      look.configure({ layout: { position: 'top', verticalTabs: true, autoHide: false, compact: false } }); layout();
      await S(`epoch.sidebar.open('shotmessages')`);
      tabs.split(web, sleepy); tabs.activate(web); layout();
      await until('split wakes sleeping tab', () => tabReady(tabs.wcOf(sleepy), sleepyUrl));
      await until('sidebar rail', () => wr.tabRail?.webContents.executeJavaScript(`document.documentElement.classList.contains('rail')`));
      for (const v of [wr.sidebarView, wr.tabRail, wr.panelFrame, wr.panelDivider, wr.panelBar, pv, tabs.viewOf(web), tabs.viewOf(sleepy)]) await fitView(v);
      const splitter = wr.win.contentView.children.find(v => tabs.isSplitter(v.webContents)); if (splitter) await fitView(splitter);
      await sleep(SETTLE_MS); await shoot(p + '97-sidebar-rail-split', [tabs.viewOf(sleepy), ...(splitter ? [splitter] : [])]);
      tabs.unsplit(web);
    } finally {
      if (wr.dockOpen !== savedDock) await S(`epoch.chat.toggle()`);
      await S(`epochPhaseA.closeQuick(); closeShield(); epoch.sidebar.close(); true`);
      for (const wc of fitted) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
      store.set('sidebar', saved); look.configure({ layout: oldLayout }); layout();
      for (const id of made) if (tabs.has(id)) tabs.close(id);
    }
  }

  // Six scenes from synthetic connected accounts; the servers and encrypted slots are thrown away.
  async function passWave4Sources(p) {
    const A=require('./accounts'),D=require('./dashboards'),fx=await require('./test/source-account-fixture')(),oldOf=A.of,store=D.of(profile),baseline=store.state,wr=require('./profiles').windowOf(profile),selected=wr.dashboardId,selectedName=wr.dashboardName,accountFile=path.join(profile.dir,'accounts.json'),saved=fs.existsSync(accountFile)?fs.readFileSync(accountFile):null;
    if(saved)require('./store').writePrivate(accountFile,JSON.stringify({v:1,accounts:[]}));
    const accounts=A.create({profile,userData:profile.dir},fx.options),made=[];A.of=P=>P===profile?accounts:oldOf(P);
    try {
      for(const input of fx.inputs)await accounts.add(input);
      const set=tabs.openSettings();made.push(set);await loaded(set);const swc=tabs.wcOf(set),C=js=>swc.executeJavaScript(js);
      await C(`openSettingsSection('accounts');loadAccountSettings();true`);await until('Sources account list',()=>C(`document.querySelectorAll('.account-row').length===5`));await fit(swc,tabs.viewOf(set).getBounds());await sleep(SETTLE_MS);await shoot(p+'w4-sources-accounts');
      await C(`document.getElementById('accountAdd').click();document.getElementById('accountLabel').value='Work calendar';true`);await sleep(SETTLE_MS);await shoot(p+'w4-sources-add-calendar');await unfit(swc);
      const all=accounts.list(),id=kind=>all.find(a=>a.kind===kind).id;
      for(const [name,specs]of [
        ['agenda',[{type:'agenda',title:'Work calendar',source:{kind:'calendar'},data:{accounts:[id('calendar')],days:7}}]],
        ['queue',[{type:'queue',title:'GitHub',source:{kind:'github'},data:{account:id('github'),sections:['reviews','checks','assigned']}},{type:'queue',title:'Linear',source:{kind:'linear'},data:{account:id('linear'),sections:['assigned','created']}}]],
        ['mail',[{type:'mail',title:'Inbox',source:{kind:'mail'},data:{account:id('mail')}}]],
        ['packages',[{type:'packages',title:'On the way',source:{kind:'packages'},data:{account:id('17track'),items:[{number:'1Z999AA10123456784',label:'Fake studio keyboard'}]}}]]
      ]) {
        const d=store.create('Sources '+name);for(const [i,spec]of specs.entries())store.add(d.id,{...spec,grid:{x:i*6,y:0,w:6}});store.save(d.id,{...store.get(d.id),background:null},store.state.revision);
        const tab=D.open(profile,d.id).tabId;made.push(tab);require('./plugin-host').endTransition(profile);await loaded(tab);D.view(profile,d.id);await accounts.settled();const wc=tabs.wcOf(tab);await wc.executeJavaScript('load();true');await until('Sources '+name+' mounted',()=>wc.executeJavaScript(`document.querySelectorAll('.widget-card').length===${specs.length}`));await fit(wc,tabs.viewOf(tab).getBounds());await sleep(SETTLE_MS);await shoot(p+'w4-sources-'+name);await unfit(wc);
      }
    } finally {
      for(const a of accounts.list())await accounts.remove(a.id);accounts.dispose();A.of=oldOf;await fx.close();if(saved)fs.writeFileSync(accountFile,saved);else fs.rmSync(accountFile,{force:true});
      require('./store').writePrivate(path.join(profile.dir,'dashboards.json'),JSON.stringify({...baseline,layoutVersion:1}));D.of.drop(profile.id);wr.dashboardId=selected;wr.dashboardName=selectedName;for(const tab of made.reverse())if(tabs.has(tab))tabs.close(tab);D.syncBackground(profile);
    }
  }

  // Four synthetic scenes; this pass contributes exactly +4 to the 187-PNG base.
  /** Wave 4 Layout: the real editor, gallery, shared footers, space homes and ephemeral links. */
  async function passWave4Layout(p) {
    const D=require('./dashboards'),defaults=require('./dashboard-defaults'),host=require('./plugin-host'),store=D.of(profile),baseline=store.state,looks=require('./plugins').of(profile),theme=looks.data.theme;
    const H=require('./history'),BM=require('./bookmarks'),oldHistory=H.of,oldBookmarks=BM.of,choices=defaults.of(profile).list(),wr=require('./profiles').windowOf(profile),selected=wr.dashboardId,previous=tabs.activeId();let tab,settingsTab,wc,settingsWC;
    try {
      setDock(false);
      H.of=P=>P===profile?{...oldHistory(P),search:()=>[{title:'github.com',url:'https://github.com/dot',last:Date.now()-120000},{title:'Design notes',url:'https://example.test/design',last:Date.now()-300000}]}:oldHistory(P);
      BM.of=P=>P===profile?{...oldBookmarks(P),list:()=>[{title:'Epoch repository',url:'https://github.com/dot'},{title:'Reading list',url:'https://example.test/reading'}]}:oldBookmarks(P);
      const d=store.create('A clear afternoon'),now=Date.now();
      const leader=store.add(d.id,{type:'list',title:'Recent history',source:{kind:'epoch',data:'history'},grid:{x:0,y:0,w:4,h:2}});
      const follower=store.add(d.id,{type:'links',title:'Saved for later',source:{kind:'epoch',data:'bookmarks'},grid:{x:4,y:0,w:4,h:2}});
      store.add(d.id,{type:'clock',title:'Local time',source:{kind:'live',data:'clock'},data:{zones:['Europe/Lisbon']},grid:{x:8,y:0,w:4,h:2}});
      for(const [i,title,runtime]of [[0,'Weekly reading',{hasValue:true,checkedAt:now-7200000}],[1,'Project updates',{hasValue:true,checkedAt:now-180000,error:'Source unavailable'}]])store.add(d.id,{type:'stat',title,data:{value:i?'12':'8',label:i?'Open items':'Articles saved'},recipe:{urls:[url],instructions:'Read fixture count',shape:'{value:string,label:string}'},schedule:0,runtime,grid:{x:i*4,y:2,w:4,h:2}});
      store.add(d.id,{type:'note',title:'Next up',source:{kind:'owner'},data:{text:'**A little room to think**\n- Finish the layout\n- Take a walk'},grid:{x:8,y:2,w:4,h:2}});
      tab=D.open(profile,d.id).tabId;wc=tabs.wcOf(tab);await loaded(tab);host.endTransition(profile);const B=js=>wc.executeJavaScript(js);
      await until('Wave 4 cards',()=>B(`document.querySelectorAll('.widget-card').length===6`));await fit(wc,tabs.viewOf(tab).getBounds());
      looks.configure({theme:'dot-dark'});await until('Wave 4 dark theme',()=>B(`document.documentElement.dataset.epochTheme==='dot-dark'`));
      await B(`document.getElementById('layoutEdit').click();true`);await sleep(SETTLE_MS);await shoot(p+'w4-layout-01-edit');
      await B(`(()=>{const corner=document.querySelector('[data-id="${leader.id}"] .layout-resize'),r=corner.getBoundingClientRect(),col=(document.querySelector('.widget-grid').getBoundingClientRect().width+12)/12;corner.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:4,clientX:r.x,clientY:r.y}));document.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:4,clientX:r.x+col*2,clientY:r.y+108}));})();true`);
      await sleep(SETTLE_MS);await shoot(p+'w4-layout-02-resize');await B(`document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:4}));document.getElementById('layoutCancel').click();document.getElementById('layoutEdit').click();document.getElementById('layoutAdd').click();true`);
      await until('Wave 4 gallery',()=>B(`document.getElementById('layoutGallery').open`));await sleep(SETTLE_MS);await shoot(p+'w4-layout-03-gallery');
      await B(`document.getElementById('layoutGallery').close();document.getElementById('layoutCancel').click();true`);
      for(const [name,key]of [['dark','dot-dark'],['light','dot-light']]){looks.configure({theme:key});await until('Wave 4 '+name,()=>B(`document.documentElement.dataset.epochTheme===${JSON.stringify(key)}`));await sleep(SETTLE_MS);await shoot(p+'w4-layout-'+(name==='dark'?'04':'05')+'-freshness-'+name);}
      looks.configure({theme:'dot-dark'});await until('Wave 4 dark again',()=>B(`document.documentElement.dataset.epochTheme==='dot-dark'`));
      await B(`document.getElementById('spaceMenu').click();document.getElementById('useSpace').click();true`);await until('Wave 4 space picker',()=>B(`document.getElementById('spaceDefault').open`));await sleep(SETTLE_MS);await shoot(p+'w4-layout-06-space-default');await B(`document.getElementById('spaceDefault').close();document.getElementById('layoutEdit').click();document.querySelector('[data-id="${follower.id}"] .layout-more').click();document.querySelector('#widgetMenu button').click();true`);
      await until('Wave 4 follow picker',()=>B(`document.getElementById('layoutFollow').open`));await sleep(SETTLE_MS);await shoot(p+'w4-layout-07-follow-menu');await B(`document.getElementById('layoutFollow').close();document.getElementById('layoutCancel').click();true`);
      store.edit(d.id,{widgetId:follower.id,follows:leader.id},store.state.revision);await B(`load()`);await B(`document.querySelector('[data-id="${leader.id}"] .widget-select').click();true`);await until('Wave 4 filtered follower',()=>B(`document.querySelector('[data-id="${follower.id}"] .widget-filter')?.textContent.includes('github.com')`));await sleep(SETTLE_MS);await shoot(p+'w4-layout-08-filtered');
      defaults.of(profile).set(tabs.currentSpace(),d.id);settingsTab=tabs.openSettings();await loaded(settingsTab);settingsWC=tabs.wcOf(settingsTab);await fit(settingsWC,tabs.viewOf(settingsTab).getBounds());await settingsWC.executeJavaScript(`openSettingsSection('widgets');document.getElementById('widgetDefaults').scrollIntoView({block:'start'});true`);await until('Wave 4 Settings home choices',()=>settingsWC.executeJavaScript(`document.querySelectorAll('#widgetDefaults select[aria-label^="Default dashboard for "]').length>0`));await sleep(SETTLE_MS);await shoot(p+'w4-layout-09-settings-defaults');
    } finally {
      H.of=oldHistory;BM.of=oldBookmarks;
      if(settingsWC&&!settingsWC.isDestroyed()&&settingsWC.debugger.isAttached())await unfit(settingsWC);if(wc&&!wc.isDestroyed()&&wc.debugger.isAttached())await unfit(wc);
      if(settingsTab&&tabs.has(settingsTab))tabs.close(settingsTab);if(tab&&tabs.has(tab))tabs.close(tab);
      for(const space of Object.keys(defaults.of(profile).list()))defaults.of(profile).set(space,null);
      require('./store').writePrivate(require('node:path').join(profile.dir,'dashboards.json'),JSON.stringify({...baseline,layoutVersion:1}));D.of.drop(profile.id);for(const [space,id]of Object.entries(choices))defaults.of(profile).set(space,id);
      looks.configure({theme});wr.dashboardId=selected;const restored=D.of(profile).get(selected);if(restored)wr.dashboardName=restored.slug;if(tabs.has(previous))tabs.activate(previous);host.endTransition(profile);D.syncBackground(profile);
    }
  }

  async function passWave4Local(p) {
    await require('./test/shotWave4Local')({p,profile,tabs,loaded,until,fit,unfit,shoot,sleep,base:url,settle:SETTLE_MS});
    if (MOTION) await require('./test/shotMotionShell')({p,profile,tabs,loaded,until,fit,unfit,shoot:async(...args)=>{const n=files.length;await shoot(...args);files.splice(n);},sleep,base:url,settle:SETTLE_MS,shell:swc,layout,dir}); // Supplemental frames have their own manifest; keep the baseline PNG count.
    if (MOTION) await require('./test/shotMotionPages')({p,profile,tabs,loaded,until,fit,unfit,shoot:async(...args)=>{const n=files.length;await shoot(...args);files.splice(n);},sleep,base:url,settle:SETTLE_MS,shell:swc,win,layout});
    if (MOTION) await require('./test/shotMotionNative')({p,profile,tabs,loaded,until,fit,unfit,shoot:async(...args)=>{const n=files.length;await shoot(...args);files.splice(n);},sleep,base:url,settle:SETTLE_MS,shell:shellView.webContents,win,layout,setDock,dockView,setGhosts,ghostView});
  }

  async function passWave5Listen(p) {
    await require('./test/shotWave5Listen')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, base: url, settle: SETTLE_MS });
  }

  async function passWave5Image(p) {
    await require('./test/shotWave5Image')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS, shell: swc });
  }

  async function passWave5Base(p) {
    await require('./test/shotWave5Base')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW6Downloads(p) {
    await require('./test/shotW6Downloads')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS, shell: swc });
  }

  async function passW6Browse(p) {
    await require('./test/shotW6Browse')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS, shell: shellView.webContents, compact: ONLY && { win, shellView } });
  }

  async function passWave5Voice(p) {
    await require('./test/shotWave5Voice')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS, shell: shellView.webContents, owner: require('./profiles').windowOf(profile) });
  }

  async function passFeedback(p) {
    await require('./test/shotFeedback')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS, owner: require('./profiles').windowOf(profile) });
  }

  async function passAiOff(p) {
    await require('./test/shotAiOff')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS, owner: require('./profiles').windowOf(profile) });
  }

  async function passSetup(p) {
    await require('./test/shotSetup')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS, owner: require('./profiles').windowOf(profile) });
  }

  async function passSiteRepair(p, web) {
    const prefs = require('./plugins').of(profile), saved = { theme:prefs.data.theme, auto:structuredClone(prefs.data.auto) };
    const size = win.getContentSize(), min = win.getMinimumSize(), wc = tabs.wcOf(web);
    const store = require('./settings-store').of(profile);
    const old = Object.fromEntries(['siteSwitches','blocker','cookieBanners','fingerprint','agentSites'].map(key=>[key,store.get(key)]));
    const apps = require('./external-apps'), file = path.join(profile.dir, 'external-apps.json');
    const before = fs.existsSync(file) ? fs.readFileSync(file) : null, {origin, hostname} = new URL(url);
    const { origins:decisions, pending } = require('./permissions').of(profile), prior = decisions.get(origin);
    const wasPending = pending.has(origin);
    const snap = async name => { await sleep(SETTLE_MS + 180); await shoot(p + 'control-repair-' + name); };
    const show = async () => {
      await S('openShield();true'); await overlay(true);
      await until('site controls', ()=>S("!document.getElementById('siteJs').disabled"));
    };
    try {
      prefs.configure({theme:'dot-dark', auto:{...saved.auto,mode:'off'}});
      const sw=require('./site-switches');
      tabs.activate(web); tabs.navigate(web,url); await loaded(web,url);
      sw.set(profile,url,'autoplay',false);
      await S('closePanel();closeShield();true'); await fit(wc,tabs.viewOf(web).getBounds());
      store.set('agentSites', { neverOpen:[], alwaysAsk:[hostname] });
      decisions.set(origin, { camera:'deny', microphone:'allow', notifications:'deny' });
      require('./store').writePrivate(file, JSON.stringify({v:1,allows:[
        {origin, scheme:'epoch-calendar', name:'Calendar'}, {origin, scheme:'epoch-meeting', name:'Meeting Room'}
      ]}));
      apps._drop(profile);
      await show(); await snap('options');
      await until('page actions fit',()=>S("document.getElementById('sitePage').scrollHeight <= document.getElementById('sitePage').clientHeight + 1 && document.getElementById('siteTools').contains(document.getElementById('shieldReadingSave'))"));
      await S("document.getElementById('siteAccessTab').click();true");
      await until('saved site access',()=>S("document.querySelectorAll('#siteAppLinks button').length===2 && document.querySelector('#siteAccess').checkVisibility()"));
      await snap('access');
      await S("document.getElementById('siteClear').click();true");
      await snap('clear');
      await S("onEscape();document.getElementById('sitePageTab').click();true");
      await S("document.getElementById('siteRetry').click();true");
      await until('single retry',()=>S("shieldMenu.hidden && active().blockingPaused && !active().loading"));
      await show(); await snap('paused');
      await S("document.getElementById('siteBroken').click();true");
      await snap('reset');
      prefs.configure({theme:'dot-light'});
      win.setMinimumSize(360,480); win.setContentSize(388,576); win.emit('resize');
      await until('compact site controls', () => shellView.getBounds().width===388);
      await fit(swc,shellView.getBounds()); await fit(wc,tabs.viewOf(web).getBounds());
      await snap('compact');
      await S("document.getElementById('siteReviewSave').click();true");
      await until('saved site',()=>S("shieldMenu.hidden && !active().blockingPaused && !active().blocking && !active().loading"));
      await show(); await snap('undo');
      await S("document.getElementById('siteAccessTab').click();true");
      await snap('access-compact');
      await S("document.getElementById('siteClear').focus();true");
      await snap('access-end');
      pending.add(origin);
      await S("epochPhaseA.loadSite()");
      await until('access retry',()=>S("document.getElementById('siteSavePermissions').checkVisibility()"));
      await S("document.getElementById('siteSavePermissions').focus();true");
      await snap('retry');
      await S("closeShield();epoch.settings.open('permissions')");
      const settingsTab = tabs.activeId(), screen = tabs.wcOf(settingsTab);
      try {
        await until('permission retry',()=>screen.executeJavaScript("!!document.querySelector('.perm-pending')"));
        await fit(screen, tabs.viewOf(settingsTab).getBounds());
        await screen.executeJavaScript("openSettingsSection('permissions');true");
        await sleep(SETTLE_MS);
        await screen.executeJavaScript("document.querySelector('.perm-pending').scrollIntoView({block:'center',behavior:'instant'});true");
        await snap('settings-retry');
      } finally {
        if (screen && !screen.isDestroyed() && screen.debugger.isAttached()) await unfit(screen);
        if (settingsTab !== web && tabs.has(settingsTab)) tabs.close(settingsTab,{quiet:true});
        tabs.activate(web);
      }
    } finally {
      await S('closeShield();true').catch(()=>{});
      for (const w of [wc,swc]) if (w && !w.isDestroyed() && w.debugger.isAttached()) await unfit(w);
      if (before) require('./store').writePrivate(file, before);
      else fs.rmSync(file, {force:true});
      apps._drop(profile);
      if (!wasPending) pending.delete(origin);
      if (prior) decisions.set(origin, prior);
      else decisions.delete(origin);
      for (const [k,v] of Object.entries(old)) store.set(k,v);
      win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize');
      prefs.configure(saved);
    }
  }

  async function passAudio(p) {
    const prefs = require('./plugins').of(profile), saved = { theme:prefs.data.theme, auto:structuredClone(prefs.data.auto) };
    const main = require('./main'), site = await require('./test/w6-media-fixture').create(), media = require('./media-state');
    const before = tabs.activeId(), ids = [], size = win.getContentSize(), min = win.getMinimumSize();
    const snap = async name => { await sleep(SETTLE_MS + 180); await shoot(p + 'control-search-' + name); };
    let second, first;
    async function prepare(wc, title, paused) {
      await until('audio loaded', () => !wc.isLoading() && wc.getTitle()==='Long media fixture');
      await wc.executeJavaScript('document.title='+JSON.stringify(title)+';media.muted=true;media.volume=0;media.loop=true;media.play().then(()=>true)', true);
      await until('audio playing', () => wc.executeJavaScript('media.currentTime>0'));
      if (paused) await wc.executeJavaScript('media.pause();true');
      await until('audio state',async () => (await media.reconcile(wc))?.[paused?'paused':'playing']);
    }
    try {
      prefs.configure({theme:'dot-dark',auto:{...saved.auto,mode:'off'}});
      for (const [title,paused] of [['Small Hours — Window Seat',false],['Night tides · The shipping forecast',true]]) {
        const id = tabs.create({url:site.url+'/long'}); ids.push(id);
        await prepare(tabs.wcOf(id),title,paused);
      }
      const target = url + 'tp/keepers', id = tabs.create({url:target}); ids.push(id); await loaded(id,target);
      first = tabs.wcOf(id);
      const windows = new Set(main.windowsOf(profile));
      if (!main.newWindow(profile, m => m.create({url:site.url+'/radio'})).ok) throw Error('Could not open the second player');
      second = main.windowsOf(profile).find(w=>!windows.has(w));
      await second.shellReady;
      const other = second.tabs, radio = other.activeId();
      await prepare(other.wcOf(radio),'Radio Station — The long way home with Maeve Kelly',false);
      other.setMuted(radio,true);
      await S("openTabSearch('');true"); await overlay(true);
      await until('tab from the other window', () => S('!!tabResults.querySelector(".win") && !tsAudioBtn.hidden'));
      await S("tsAudioBtn.click();true");
      await until('playback buttons', () => S("tabResults.querySelectorAll('[data-slot=playback]').length===3"));
      await snap('players');
      prefs.configure({theme:'dot-light'});
      win.setMinimumSize(360,480); win.setContentSize(388,576); win.emit('resize');
      await until('compact players', () => shellView.getBounds().width===388);
      await fit(swc,shellView.getBounds()); await fit(first,tabs.viewOf(id).getBounds());
      await S("tabResults.querySelector('[data-slot=playback]').focus();true");
      await snap('narrow');
    } finally {
      await S('closeTabSearch();true').catch(()=>{});
      for (const w of [first,swc]) if (w && !w.isDestroyed() && w.debugger.isAttached()) await unfit(w);
      if (second && !second.win.isDestroyed()) second.win.close();
      win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize');
      if (tabs.has(before)) tabs.activate(before);
      for (const id of ids) if (tabs.has(id)) tabs.close(id);
      prefs.configure(saved);
      await site.close();
    }
  }

  async function passRecovery(p) {
    const main = require('./main'), W = main.windowOf(profile), space = tabs.currentSpace();
    const store = require('./resume').of(profile), before = tabs.activeId(), size = win.getContentSize(), min = win.getMinimumSize();
    const prefs = require('./plugins').of(profile), saved = { theme:prefs.data.theme, auto:structuredClone(prefs.data.auto) };
    const snap = async name => { await sleep(SETTLE_MS + 180); await shoot(p + 'control-recovery-' + name); };
    const info = [
      ['Lisbon Bay on foot', 'walks'], ['The weekend tides', 'marine'],
      ['A guide to the seabirds of Madeira', 'wildlife'], ['Morning light at Belem', 'photo'],
      ['What to look for at low tide', 'seashore'], ['Lambay Island in photographs', 'islands'],
      ['A field guide to Alpine wildflowers', 'garden'], ['Train times to Sintra', 'rail'],
      ['Sea swimming by train', 'slowtravel'], ['Salt marshes and the changing shoreline', 'survey']
    ];
    const pages = info.map(([title, host],i) => ({ id:i+1, title, url:'https://' + host + '.test/coast/' + title.toLowerCase().replace(/ /g,'-') }));
    const now = Date.now();
    const nav = require('./nav-extras'), archive = require('./archived-tabs').of(profile);
    let rwc, rid, home, batch, savedWalk;
    try {
      await S('closePanel();true');
      prefs.configure({theme:'dot-dark',auto:{...saved.auto,mode:'off'}});
      store.clear();
      for (let i=0;i<5;i++) store.capture({spaces:{[space]:{tabs:pages.slice(i, i+6),activeId:i+1}},names:{[space]:i%2===0?'Field notes':'Home'}}, now-(7-i)*3600000);
      const group = {name:'Coastal walk',color:require('./tab-groups').COLORS[1].hex};
      const ready = main.offerRecovery(W, {current:space,spaces:{[space]:pages.slice(0,4).map((t,i)=>({...t,active:i===1,group:i<2 ? 0 : undefined}))},
        groups:{[space]:[group]},windows:[{current:space,spaces:{[space]:pages.slice(6,9)}}]});
      await until('recovery card', ()=>S("shownPrompt?.kind==='recovery'"));
      await snap('question');
      home = tabs.wcOf(tabs.activeId());
      win.setMinimumSize(360,480); win.setContentSize(388,576); win.emit('resize');
      await until('small recovery width',()=>shellView.getBounds().width===388);
      await fit(swc,{width:388,height:576}); await fit(home,tabs.viewOf(tabs.activeId()).getBounds());
      await snap('question-small');
      await S("replyPrompt(shownPrompt,'review'); true");
      await ready;
      rid = tabs.activeId(); await loaded(rid);
      rwc = tabs.wcOf(rid); const R = js => rwc.executeJavaScript(js);
      await until('saved pages',()=>R("document.getElementById('states').children.length>0"));
      await fit(rwc,tabs.viewOf(rid).getBounds()); await fit(swc,shellView.getBounds());
      await snap('compact');
      for (const w of [rwc,swc,home]) if (w?.debugger.isAttached()) await unfit(w);
      win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize');
      await until('full recovery width',()=>shellView.getBounds().width===size[0]);
      await fit(swc,shellView.getBounds()); await fit(rwc,tabs.viewOf(rid).getBounds());
      await snap('dark');
      if (await R("!!document.getElementById('resumeQuery')")) {
        prefs.configure({theme:'dot-light'});
        await R("document.querySelector('#sessionTabs input[type=checkbox]').click(); true");
        await snap('selected');
        await R("document.getElementById('clearPicks').click();document.getElementById('replace').click();true");
        await until('replacement review',()=>R("!document.getElementById('review').hidden"));
        await snap('review');
        await R("document.getElementById('cancel').click();true");
        await R("const q=document.getElementById('resumeQuery');q.value='train';q.dispatchEvent(new Event('input',{bubbles:true}));true");
        await snap('search');
        const group = {id:879,name:'Porto by train',color:require('./tab-groups').COLORS[1].hex};
        const outbound = [['Lisbon to Porto · Direct services','rail'],['Two adults · Off-peak fares','tickets'],['Evening departures from Porto','timetable']];
        batch = nav.onClosedBatch(outbound.map(([title,host],i)=>({
          id:800+i, title, space, group, url:'https://'+host+'.test/time?private=fixture', at:i
        })),profile);
        savedWalk = archive.add({title:'Sintra cliff walk at low tide',url:'https://walks.test/sintra',space},now-90*60000);
        rwc.setBackgroundThrottling(false);
        await R("loadResume().then(()=>true)");
        await until('closed and archived results',()=>R("items.some(r=>r.kind==='closed' && r.name==='Porto by train') && items.some(r=>r.kind==='archived')"));
        await R("query.value='';draw();select(results.find(i=>i.row.name==='Porto by train'));true");
        await snap('recent');
        prefs.configure({theme:'dot-dark'});
        await R("document.querySelector('[data-source=closed]').click();$('sessionTabs').querySelectorAll('input')[1].click();true");
        await snap('closed');
        await R("document.querySelector('[data-source=archived]').click();true");
        await snap('archived');
        await R("document.querySelector('[data-source=all]').click();query.value='train';draw();true");
        await snap('combined');
        for (const w of [rwc,swc]) if (w.debugger.isAttached()) await unfit(w);
        win.setMinimumSize(360,480); win.setContentSize(388,576); win.emit('resize');
        await until('narrow Resume width',()=>shellView.getBounds().width===388);
        await fit(swc,{width:388,height:576}); await fit(rwc,tabs.viewOf(rid).getBounds());
        await R("query.value='';draw();document.querySelector('[data-source=closed]').click();true");
        if (await R("document.documentElement.scrollWidth>innerWidth || [...document.querySelectorAll('button,input,select')].some(b=>b.getClientRects().length && b.getBoundingClientRect().right>innerWidth+1)"))
          throw Error('Clipped narrow Resume control');
        await snap('closed-compact');
      }
    } finally {
      if (batch) nav.forgetClosed(profile,batch);
      if (savedWalk) archive.remove(savedWalk.id);
      for (const w of [rwc,swc,home]) if (w && !w.isDestroyed() && w.debugger.isAttached()) await unfit(w);
      if (rid && tabs.has(rid)) tabs.close(rid);
      if (tabs.has(before)) tabs.activate(before);
      win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize');
      prefs.configure(saved);
    }
  }

  async function passBackup(p) {
    const file = require('node:path').join(profile.dir,'backup.bin'), fs=require('node:fs');
    if (fs.existsSync(file)) throw Error('Use an empty test schedule');
    const before=tabs.activeId(), size=win.getContentSize(), min=win.getMinimumSize();
    const looks=require('./plugins').of(profile), saved={theme:looks.data.theme,auto:structuredClone(looks.data.auto)};
    const sw=shellView.webContents;
    let id, wc;
    const run=code=>wc.executeJavaScript(code);
    const snap=async name=>{
      await sleep(SETTLE_MS+180);
      if (await run('document.documentElement.scrollWidth>innerWidth || [...document.querySelectorAll("#s-backup :is(input,button)")].some(el=>el.getBoundingClientRect().right>innerWidth+1)')) throw Error('Backup controls clipped');
      await shoot(p+'control-backup-'+name);
    };
    const show=async data=>{
      const c={folder:'/Volumes/Studio archive/Epoch backups', weekly:true, last:Date.now()-3*86400000,...data};
      fs.writeFileSync(file,await require('electron').safeStorage.encryptStringAsync(JSON.stringify(c)));
      wc.send('backup:changed',{});
      await until('backup state',()=>run('backupWeekly.checked && backupIssue.hidden==='+!data.problem));
    };
    try {
      looks.configure({theme:'dot-dark',auto:{...saved.auto,mode:'off'}});
      id=tabs.openSettings(); await loaded(id);
      wc=tabs.wcOf(id); await fit(wc,tabs.viewOf(id).getBounds());
      await run("openSettingsSection('backup');true");
      await until('ready',()=>run('!backupWeekly.disabled'));
      await run('backupWeekly.click();true');
      await snap('draft');
      await run('backupWeekly.click();true');
      await show({}); await snap('saved');
      looks.configure({theme:'dot-light'});
      await show({problem:'folder',last:Date.now()-9*86400000}); await snap('retry');
      win.setMinimumSize(360,480); win.setContentSize(410,760); win.emit('resize');
      await until('compact settings',()=>shellView.getBounds().width===410);
      await fit(sw,shellView.getBounds()); await fit(wc,tabs.viewOf(id).getBounds());
      await run("openSettingsSection('backup');true");
      await snap('compact');
      if (await run('backupPath.offsetWidth<150 || backupPath.offsetHeight>90 || !settingsPagePicker.offsetWidth')) throw Error('Compact backup settings unreadable');
      await run("settingsPagePicker.value='general';settingsPagePicker.dispatchEvent(new Event('change'));true");
      await snap('general');
      await run("settingsSearch.value='tab';settingsSearch.dispatchEvent(new Event('input'));settingsSearch.focus();true");
      await snap('search');
      const pages=await run("[...settingsPagePicker.options].filter(o=>!o.disabled && o.value).map(o=>o.value)");
      for (const page of pages) {
        await run('settingsPagePicker.value='+JSON.stringify(page)+';settingsPagePicker.dispatchEvent(new Event("change"));true');
        await sleep(SETTLE_MS);
        const issues=await run(`[...document.querySelectorAll('main button, main select, main input, main textarea, main .label, main [role=switch]')].filter(el=> {
          const b=el.getBoundingClientRect();
          return b.width && b.height && (b.right>innerWidth-6 || b.left<0 || el.classList.contains('label') && b.width<28 && el.textContent.trim().length>4);
        }).map(el=>[el.id||el.className,el.textContent.trim().slice(0,30),Math.round(el.getBoundingClientRect().width),Math.round(el.getBoundingClientRect().right)])`);
        if (issues.length || ['ai','usage','automation'].includes(page)) await snap('pane-'+page);
        if (issues.length) throw Error('Compact controls clipped in '+page+': '+JSON.stringify(issues.slice(0,6)));
      }
    } finally {
      for (const w of [wc,sw]) if (w && !w.isDestroyed() && w.debugger.isAttached()) await unfit(w);
      if (id && tabs.has(id)) tabs.close(id);
      if (tabs.has(before)) tabs.activate(before);
      win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize');
      looks.configure(saved); fs.rmSync(file,{force:true});
    }
  }

  async function passAbout(p) {
    const before = tabs.activeId(), size = win.getContentSize(), min = win.getMinimumSize();
    const looks = require('./plugins').of(profile), saved = { theme:looks.data.theme, auto:structuredClone(looks.data.auto) };
    const fixture = await require('./test/release-fixture')(), pkg = require('./package.json'), old = pkg.epochRevision;
    let id, wc;
    const run = code => wc.executeJavaScript(code);
    const snap = async name => {
      await sleep(SETTLE_MS + 170);
      if (await run('document.documentElement.scrollWidth>innerWidth || [...document.querySelectorAll("#s-about :is(input,button,dd)")].some(el=>el.getBoundingClientRect().right>innerWidth+1)'))
        throw Error('About controls clipped');
      await shoot(p + 'control-about-' + name);
    };
    try {
      looks.configure({theme:'dot-dark',auto:{...saved.auto,mode:'off'}});
      pkg.epochRevision='c0ffee12'.repeat(5);
      id=tabs.openSettings(); await loaded(id); wc=tabs.wcOf(id);
      await fit(wc,tabs.viewOf(id).getBounds());
      await run("openSettingsSection('about');true");
      await until('About and update status', () => run("aboutBuild.textContent.includes('c0ffee') && !updatesBody.hidden && !copyBuild.disabled"));
      await snap('dark');
      looks.configure({theme:'dot-light'});
      win.setMinimumSize(360,480); win.setContentSize(410,760); win.emit('resize');
      await until('compact About',()=>shellView.getBounds().width===410);
      await fit(swc,shellView.getBounds()); await fit(wc,tabs.viewOf(id).getBounds());
      await run("openSettingsSection('about');true");
      await snap('small');
    } finally {
      if (old === undefined) delete pkg.epochRevision; else pkg.epochRevision=old;
      for (const w of [wc,swc]) if (w && !w.isDestroyed() && w.debugger.isAttached()) await unfit(w);
      if (id && tabs.has(id)) tabs.close(id);
      if (tabs.has(before)) tabs.activate(before);
      win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize'); looks.configure(saved);
      await fixture.close();
    }
  }

  async function passLibrary(p, web) {
    const prefs = require('./plugins').of(profile), saved = { theme:prefs.data.theme, auto:structuredClone(prefs.data.auto) };
    const size = win.getContentSize(), wc = tabs.wcOf(web), space = tabs.currentSpace();
    const snap = async name => { await sleep(SETTLE_MS + 180); await shoot(p + 'control-library-' + name); };
    const titles = [
      ['Lisbon Bay on foot', 'walks', 'Lisbon'],
      ['What to look for at low tide', 'seashore', 'Field notes'],
      ['A guide to the seabirds of Madeira', 'wildlife', 'Field notes'],
      ['Sea swimming by train', 'slowtravel', 'Lisbon'],
      ['Lambay Island in photographs', 'islands', 'Photography'],
      ['Where to watch grey seals', 'wildlife', 'Field notes'],
      ['Salt marshes and the changing shoreline', 'survey', 'Research'],
      ['From Sintra to Colares along the cliff path', 'walks', 'Lisbon'],
      ['Morning light at Belem', 'photo', 'Photography'],
      ['The weekend tides', 'marine', 'Forecasts'],
    ];
    const entries = Array.from({length:301}, (_, i) => {
      const [title, host, folder] = titles[i % titles.length];
      return { title:i<10 ? title : title + ' · Part ' + (1+Math.floor(i/10)), folder, last:Date.now() - 60000 * (i+1) * (i+1),
        url:'https://' + host + '.test/coast/' + title.toLowerCase().replace(/ /g,'-') + (i<10 ? '' : '/'+(i+1)) };
    });
    try {
      tabs.activate(web);
      prefs.configure({theme:'dot-dark', auto:{...saved.auto,mode:'off'}});
      require('./history').of(profile).importMany(entries.slice(0,101),space);
      require('./bookmarks').of(profile).addMany(entries,space);
      await S("showHistory('coast').then(()=>true)");
      await until('history results', () => S("!!listItems.querySelector('button.main') && !libraryNext.hidden"));
      await overlay(true); await snap('history');
      prefs.configure({theme:'dot-light'});
      await S("showBookmarks('coast').then(()=>true)");
      await until('bookmarked pages', () => S("libraryCount.textContent.includes('301')"));
      await snap('saved');
      win.setContentSize(760,480); win.emit('resize');
      await until('smallest window', () => shellView.getBounds().width===760);
      await fit(swc,shellView.getBounds()); await fit(wc,tabs.viewOf(web).getBounds()); await snap('compact');
      await S("libraryQuery.value='Lisbon bay';updateLibrary(0,true);true"); await snap('search');
      await S("libraryQuery.value='Iceberg';updateLibrary(0,true);true"); await snap('empty');
    } finally {
      await S('closeList();true').catch(()=>{});
      for (const w of [wc,swc]) if (w && !w.isDestroyed() && w.debugger.isAttached()) await unfit(w);
      win.setContentSize(...size); win.emit('resize'); prefs.configure(saved);
    }
  }

  async function passCommands(p, web) {
    const prefs = require('./plugins').of(profile), saved = { theme: prefs.data.theme, auto: structuredClone(prefs.data.auto) };
    const size = win.getContentSize(), min = win.getMinimumSize(), wc = tabs.wcOf(web);
    const snap = async name => { await sleep(SETTLE_MS + 200); await shoot(p + 'control-menu-' + name); };
    const open = async () => {
      await S("$('#commandButton').click();true");
      await until('quick destinations', () => S("!!$('#commandPlaces .command-place') && !!$('#commandGroups summary')"));
      await overlay(true);
    };
    try {
      tabs.activate(web);
      prefs.configure({theme:'dot-dark', auto:{...saved.auto,mode:'off'}});
      await open(); await snap('dark');
      await S("commandFilter.value='agent';renderCommands();true"); await snap('agent');
      await S("commandFilter.value='music';renderCommands();true"); await snap('music');
      await S("commandFilter.value='';renderCommands();[...$('#commandGroups').children].find(d=>d.firstChild.textContent==='Audio & video').open=true;true");
      await S("$('#commandGroups .command-entry[title^=\"/visualize \"]').scrollIntoView({block:'center'});true"); await snap('audio');
      await S("closeCommands();focusCmd('/');true"); await snap('slash');
      await S("closeMenu();cmd.blur();true");
      prefs.configure({theme:'dot-light'});
      await S("rememberCommand({c:'/chat'});rememberCommand({c:'/visualize'});true");
      await open(); await snap('recent');
      win.setContentSize(760,480); win.emit('resize');
      await until('smallest window', () => shellView.getBounds().width===760);
      await fit(swc,shellView.getBounds()); await fit(wc,tabs.viewOf(web).getBounds()); await snap('compact');
      win.setMinimumSize(360,480); win.setContentSize(388,646); win.emit('resize');
      await until('narrow menu', () => shellView.getBounds().width===388);
      await fit(swc,shellView.getBounds()); await fit(wc,tabs.viewOf(web).getBounds());
      await snap('narrow');
      await S("commandFilter.value='agent task';renderCommands();true"); await snap('filter');
    } finally {
      await S('closeCommands();closeMenu();true').catch(()=>{});
      for (const w of [wc,swc]) if (w && !w.isDestroyed() && w.debugger.isAttached()) await unfit(w);
      win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize');
      prefs.configure(saved);
    }
  }

  async function passTabSearch(p) {
    const prefs = require('./plugins').of(profile), saved = { theme: prefs.data.theme, auto: structuredClone(prefs.data.auto) };
    const main = require('./main'), before = tabs.activeId(), ids = [], size = win.getContentSize(), min = win.getMinimumSize();
    const snap = async name => { await sleep(SETTLE_MS + 180); await shoot(p + 'control-search-' + name); };
    let second, first;
    try {
      prefs.configure({theme:'dot-dark', auto:{...saved.auto,mode:'off'}});
      for (const slug of ['keepers','tides','radio']) {
        const target = url + 'tp/' + slug, id = tabs.create({url:target}); ids.push(id); await loaded(id,target);
      }
      first = tabs.wcOf(ids[0]);
      tabs.group(ids.slice(0,2), { name:'Research', color:'#5aa9e6' });
      tabs.wcOf(ids[2]).emit('audio-state-changed', {audible:true}); tabs.activate(ids[0]);
      const windows = new Set(main.windowsOf(profile));
      if (!main.newWindow(profile, m => m.create({url:url+'tp/shanty'})).ok) throw Error('Could not open the second search fixture');
      second = main.windowsOf(profile).find(w=>!windows.has(w));
      await second.shellReady;
      const other = second.tabs, id = other.activeId(), wc = other.wcOf(id);
      await until('second window page', () => !wc.isLoading() && wc.getTitle()==='Sea shanties');
      other.setMuted(id,true);
      await S("openTabSearch('');true"); await overlay(true);
      await until('tab from the other window', () => S('!!tabResults.querySelector(".win")'));
      await snap('open');
      await S("tsAudioBtn.click();true");
      await snap('audio');
      await S("tsOpenBtn.click();true");
      prefs.configure({theme:'dot-light'});
      win.setMinimumSize(360,480); win.setContentSize(432,646); win.emit('resize');
      await until('narrow search', () => shellView.getBounds().width===432);
      await fit(swc,shellView.getBounds()); await fit(first,tabs.viewOf(ids[0]).getBounds());
      await snap('narrow');
    } finally {
      await S('closeTabSearch();true').catch(()=>{});
      for (const w of [first,swc]) if (w && !w.isDestroyed() && w.debugger.isAttached()) await unfit(w);
      if (second && !second.win.isDestroyed()) second.win.close();
      win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize');
      if (tabs.has(before)) tabs.activate(before);
      for (const id of ids) if (tabs.has(id)) tabs.close(id);
      prefs.configure(saved);
    }
  }

  async function passRequests(p) {
    const prefs = require('./plugins').of(profile), saved = { theme: prefs.data.theme, auto: structuredClone(prefs.data.auto) };
    const { permissionPrompt } = require('./permissions'), { promptIn } = require('./main');
    const ctrl = new AbortController(), options = { timeoutMs: 0, signal: ctrl.signal };
    const size = win.getContentSize(), min = win.getMinimumSize(), wc = tabs.wcOf(tabs.activeId());
    const snap = async name => {
      await sleep(SETTLE_MS + 210);
      await shoot(p + 'control-' + name);
    };
    const next = async () => {
      await S('replyPrompt(shownPrompt,shownPrompt.safe);true');
      await sleep(SETTLE_MS);
    };
    const showOffer = async name => {
      promptIn(profile, require('./visualizer').lyricsPrompt(false, 'LRCLIB, AI lookup, and ElevenLabs clips'), options);
      await until('Home lyrics request', () => S('shownPrompt?.kind==="visualizer"'));
      await snap(name);
      await next();
    };
    try {
      prefs.configure({ theme: 'dot-dark', auto: { ...saved.auto, mode: 'off' } });
      await showOffer('lyrics-offer');
      promptIn(profile, permissionPrompt('https://rail.example', ['notifications']), options);
      await until('site request in the bar', () => S('shownPrompt?.origin==="rail.example"'));
      await snap('site');
      win.setMinimumSize(360, 480); win.setContentSize(460, 690); win.emit('resize');
      await until('small width', () => shellView.getBounds().width === 460);
      await fit(swc, { width: 460, height: 690 }); await fit(wc, tabs.viewOf(tabs.activeId()).getBounds());
      await overlay(true);
      promptIn(profile, permissionPrompt('https://meet.example', ['display-capture'], ['Full screen', 'Monthly review · Slides']), options);
      await snap('site-narrow'); await next();
      await until('screen picker', () => S('!!promptChoices.querySelector("select")'));
      await snap('share');
      prefs.configure({ theme: 'dot-light' });
      await S('(()=>{const sel=promptChoices.querySelector("select");sel.value="src:1";sel.dispatchEvent(new Event("change"));sel.focus();return true})()');
      await snap('share-choice');
      await next();
      promptIn(profile, permissionPrompt('https://meet.example', ['camera','microphone']), options);
      await until('camera request', () => S('shownPrompt?.text.includes("camera")'));
      await snap('site-light');
      await next();
      await showOffer('lyrics-narrow');
    } finally {
      ctrl.abort(); prefs.configure(saved);
      for (const w of [wc, swc]) if (!w.isDestroyed() && w.debugger.isAttached()) await unfit(w);
      win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize');
    }
  }

  async function passAgentControl(p, web) {
    const controls = require('./test/shotAgentControl');
    Object.assign(D1_PAGES, controls.pages);
    await controls({ p, profile, tabs, web, url, shell: swc, S, until, overlay, setDock, dockView, setGhosts, ghostView, dir, files,
      loaded, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }
  async function passUploadCard(p) { // §324, design iteration only
    await require('./test/shotUploadCard')({ p, profile, until, shoot, sleep, settle: SETTLE_MS, shell: swc });
  }
  async function passMaterials(p) {
    await require('./test/shotMaterials')({ p, profile, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passLaunch() {
    await require('./test/shotLaunch')({ profile, win, shellView, tabs, layout, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS, setDock, dockView, setGhosts, ghostView, S });
  }

  async function passW6Tabs(p) {
    await require('./test/shotW6Tabs')({ p, profile, win, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW6Ui(p) {
    await require('./test/shotW6Ui')({ p, profile, tabs, loaded, until, shoot, sleep, settle: SETTLE_MS, shell: swc });
  }

  async function passW6Spaces(p) {
    await require('./test/shotW6Spaces')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  // Reuse the two baseline Quick settings scenes: Home (no page options, §88) and bookmarked website picker.
  async function passW6QuickSettings(p, name, home = false) {
    const previous = tabs.activeId(); let id;
    try {
      if (home) { await S('epochPhaseA.closeQuick()'); id = tabs.create({ homeDefault: false }); await loaded(id); tabs.activate(id); await S('epoch.sidebar.quick()'); }
      await until('W6 quick settings ready', () => S(`!!window.epochQuickSettings && !document.getElementById('quickSettings').hidden && document.querySelectorAll('#quickTiles svg circle').length > 0`));
      if (home) await until('W6 Home hides page options', () => S(`document.getElementById('quickPage').hidden && document.getElementById('quickPageControls').hidden`));
      else { await S(`document.getElementById('bookmarkFolderButton').click();true`); await until('W6 folder picker', () => S(`!document.getElementById('bookmarkFolderOptions').hidden`)); }
      await sleep(SETTLE_MS); await shoot(p + name);
    } finally {
      await S('window.epochQuickSettings.close();true');
      if (id) { await S('epochPhaseA.closeQuick()'); if (tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous); }
    }
  }

  async function passW7Wview(p) {
    await require('./test/shotW7Wview')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW7Wcar(p) {
    await require('./test/shotW7Wcar')({ p, profile, tabs, S, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW8ChatView(p) {
    await require('./test/shotW8ChatView')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW8Widgets(p) {
    await require('./test/shotW8Widgets')({ p, profile, tabs, S, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW28Designs(p) {
    await require('./test/shotW28Designs')({ p, profile, tabs, S, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW7LabClean(p) {
    await require('./test/shotW7LabClean')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW6Widget(p) {
    await require('./test/shotW6Widget')({ p, profile, tabs, S, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW6ChatUi(p) {
    await require('./test/shotW6ChatUi')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW6Mem(p) {
    await require('./test/shotW6Mem')({ p, profile, tabs, loaded, until, shoot, sleep, settle: SETTLE_MS, shell: swc });
  }

  async function passW6Aiset(p) {
    await require('./test/shotW6Aiset')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW6Reasoning(p) {
    await require('./test/shotW6Reasoning')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW7YesCards(p) {
    await require('./test/shotW7YesCards')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW8Google(p) {
    const compact = async inspect => {
      const prefs = require('./plugins').of(profile), saved = { theme:prefs.data.theme, auto:structuredClone(prefs.data.auto) };
      const size = win.getContentSize();
      try {
        prefs.configure({theme:'dot-light', auto:{...saved.auto,mode:'off'}});
        win.setContentSize(760,480); win.emit('resize');
        await until('small sign-in window', () => shellView.getBounds().width===760);
        // The review belongs to the shell. Leave the protected page alone.
        await fit(swc,shellView.getBounds());
        await inspect();
      } finally {
        if (!swc.isDestroyed() && swc.debugger.isAttached()) await unfit(swc);
        win.setContentSize(...size); win.emit('resize'); prefs.configure(saved);
      }
    };
    await require('./test/shotW8Google')({ p, profile, tabs, S, loaded, until, shoot, sleep, settle: SETTLE_MS, compact:ONLY && compact });
  }

  async function passW7Restyle(p) {
    await require('./test/shotW7Restyle')({ p, profile, S, until, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW8Restyle(p) {
    await require('./test/shotW8Restyle')({ p, profile, tabs, S, setDock, loaded, until, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW8Mention(p) {
    await require('./test/shotW8Mention')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW9Docs(p) {
    await require('./test/shotW9Docs')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
    await require('./test/shotW16NotesB')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
    await require('./test/shotW16NotesC')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
    await require('./test/shotW10Notes')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
    await require('./test/shotW10NotesPanel')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
    await require('./test/shotW16NotesA')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
    await require('./test/shotDotted')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
    await require('./test/shotW22Draw')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
    await require('./test/shotTrail')({ p, tabs, loaded, until, shoot, sleep, settle: SETTLE_MS, S });
    await require('./test/shotSketch')({ p, tabs, loaded, until, shoot, sleep, settle: SETTLE_MS, W: require('./profiles').windowOf(profile) });
  }

  async function passW26Settings(p) {
    await require('./test/shotW26Settings')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }
  /** §318: the typed `/` menu, the `/` button's command list and the site shield, in Epoch dark, Epoch light and Smoked. */
  async function passDrawLibrary(p) {
    const docs=require('./docs'), store=docs.of(profile).drawings, plugins=require('./plugins').of(profile);
    const core=require('./pages/draw-core'), kits=require('./pages/draw-kits');
    const saved=plugins.data.theme, active=tabs.activeId(), drawing=store.add();
    const samples=[['Planning','Kanban',0,100],['Stickers','Idea',0,0],['Stickers','Celebrate',74,0],
      ['Labels','Done',180,12],['Sticky notes','Decision',16,280],['Wireframes','Card',320,264]];
    const elements=samples.flatMap(([section,name,x,y])=>kits.find(it=>it.section===section && it.name===name).elements.map(e=>core.translate(e,x,y)));
    let tab,wc;
    try {
      store.save(drawing.id,{v:2,elements,paper:'look',camera:{x:265,y:220,z:0.8}},drawing.updatedAt);
      tab=docs.openDrawing(require('./profiles').windowOf(profile),drawing.id).tabId;
      await loaded(tab); wc=tabs.wcOf(tab); wc.setBackgroundThrottling(false); await fit(wc,tabs.viewOf(tab).getBounds());
      const run=code=>wc.executeJavaScript(code);
      for(const theme of ['dot-light','dot-dark']) {
        plugins.configure({theme});
        await until('Library theme',()=>run(`window.__drawReady && document.documentElement.dataset.epochTheme==='${theme}'`));
        await run("if(!document.querySelector('.draw-library').hidden) document.querySelector('.draw-tool[aria-label=Library]').click(); true");
        await sleep(SETTLE_MS); await shoot(p+'library-board-'+theme);
        await run("document.querySelector('.draw-tool[aria-label=Library]').click(); true");
        await until('Library sections',()=>run("document.querySelectorAll('.draw-lib-heading').length===11"));
        for(let i=0;i<11;i++) {
          await run(`(()=>{const h=document.querySelectorAll('.draw-lib-heading')[${i}];if(h.getAttribute('aria-expanded')==='false') h.click();})()`);
          const section=await run(`(()=>{const h=document.querySelectorAll('.draw-lib-heading')[${i}];h.scrollIntoView({block:'start'});return h.textContent;})()`);
          await sleep(SETTLE_MS); await shoot(p+'library-'+section.toLowerCase().replace(/ /g,'-')+'-'+theme);
        }
        await run("document.querySelector('.draw-lib-fold').click()");
        await sleep(SETTLE_MS); await shoot(p+'library-folded-'+theme);
        await run("document.querySelector('.draw-lib-handle').click()");
      }
    } finally {
      if(wc&&!wc.isDestroyed()) await unfit(wc);
      if(tab&&tabs.has(tab)) tabs.close(tab,{quiet:true});
      store.remove(drawing.id); plugins.configure({theme:saved}); if(tabs.has(active)) tabs.activate(active);
    }
  }
  async function passW76DrawText(p) {
    const docs=require('./docs'), store=docs.of(profile).drawings, plugins=require('./plugins').of(profile);
    const core=require('./pages/draw-core'), saved=plugins.data.theme, active=tabs.activeId(), drawing=store.add();
    const rich=[
      {style:'title',runs:[{text:'Field notes',font:'round'}]},
      {style:'heading',runs:[{text:'Station seven',font:'dots'}]},
      {style:'caption',runs:[{text:'Logged at first light',link:'https://example.test/field-notes'}]},
      {runs:[{text:'Watch',b:true},{text:' '},{text:'the light',i:true},{text:' '},{text:'along',u:true},{text:' the '},{text:'old',strike:true},{text:' '},{text:'tracks',hl:'yellow'}]},
      {list:'bullet',runs:[{text:'Take a compass'}]},
      {list:'number',runs:[{text:'Mark the ridge'}]},
      {list:'number',indent:1,runs:[{text:'Check the bearing'}]},
      {list:'bullet',indent:2,runs:[{text:'North trail'}]},
      {list:'check',done:true,runs:[{text:'Record the route'}]},
      {list:'check',runs:[{text:'Pack the lens'}]}
    ];
    const item={id:core.id(),type:'text',x:0,y:0,w:360,h:0,size:20,stroke:'ink',rough:0,width:1,seed:1,text:core.plainText(rich),rich};
    item.h=core.richLayout(item,null).h;
    let tab,wc;
    try {
      store.save(drawing.id,{v:2,elements:[item],paper:'look',camera:{x:120,y:90,z:1.35}},drawing.updatedAt);
      tab=docs.openDrawing(require('./profiles').windowOf(profile),drawing.id).tabId;
      await loaded(tab);wc=tabs.wcOf(tab);wc.setBackgroundThrottling(false);await fit(wc,tabs.viewOf(tab).getBounds());
      for(const theme of ['dot-dark','dot-light']){
        plugins.configure({theme});
        await until('Rich board '+theme,()=>wc.executeJavaScript(`window.__drawReady && document.documentElement.dataset.epochTheme==='${theme}'`));
        await wc.executeJavaScript('document.fonts.ready.then(()=>true)');await sleep(SETTLE_MS);
        await shoot(p+'w76-draw-text-'+theme);
      }
      await wc.executeJavaScript(`(()=>{const c=document.querySelector('.draw-canvas'),r=c.getBoundingClientRect(),s=EpochDraw.state();c.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:r.left+c.clientWidth/2+(20-s.camera.x)*s.zoom,clientY:r.top+c.clientHeight/2+(16-s.camera.y)*s.zoom}));return true;})()`);
      await until('Rich board editor',()=>wc.executeJavaScript("!!document.querySelector('.draw-text[contenteditable]') && !document.querySelector('.draw-inspector').hidden"));
      await shoot(p+'w76-draw-text-editor');
      plugins.configure({theme:'dot-dark'});
      await until('Rich editor dark',()=>wc.executeJavaScript("document.documentElement.dataset.epochTheme==='dot-dark' && !!document.querySelector('.draw-text[contenteditable]')"));
      await sleep(SETTLE_MS);await shoot(p+'w76-draw-text-editor-dark');
    } finally {
      if(wc&&!wc.isDestroyed())await unfit(wc);
      if(tab&&tabs.has(tab))tabs.close(tab,{quiet:true});
      store.remove(drawing.id);plugins.configure({theme:saved});if(tabs.has(active))tabs.activate(active);
    }
  }

  async function passW75Menus(p, web) {
    const plugins = require('./plugins').of(profile), theme = plugins.data.theme, tabsMod = require('./tabs');
    try {
      tabs.activate(web);
      for (let i = 0; i < 7; i++) tabsMod.noteBlocked(tabs.wcOf(web).id);
      await until('W75 shield count', () => S(`document.getElementById('blockedCount').textContent === '7'`));
      for (const id of ['dot-dark', 'dot-light', 'dot-smoked']) {
        plugins.configure({ theme: id });
        await until('W75 theme ' + id, () => S(`document.documentElement.dataset.epochTheme === ${JSON.stringify(id)}`));
        const name = id.slice(4);
        focusShell('command', '/');
        await until('W75 menu', () => visible('#menu')); await overlay(true); await sleep(SETTLE_MS);
        await shoot(p + `w75-menu-${name}`);
        press('Escape'); await gone('#menu'); await overlay(false); await S('document.activeElement?.blur(); true');
        await clickShell('#commandButton');
        await until('W75 command groups', () => S(`document.querySelectorAll('#commandGroups details').length > 3`)); await overlay(true); await sleep(SETTLE_MS);
        await shoot(p + `w75-commands-${name}`);
        await S('closeCommands(); true'); await gone('#commandPopover'); await overlay(false);
        await clickShell('#blocked');
        await until('W75 shield menu', () => visible('#shieldMenu')); await overlay(true); await sleep(SETTLE_MS);
        await shoot(p + `w75-shield-${name}`);
        press('Escape'); await gone('#shieldMenu'); await overlay(false); await S('document.activeElement?.blur(); true');
      }
    } finally { plugins.configure({ theme }); }
  }

  async function passW8Tabs2(p) {
    await require('./test/shotW8Tabs2')({ p, profile, tabs, S, loaded, until, shoot, sleep, settle: SETTLE_MS });
  }

  async function passW6SchedPanel(p) {
    await require('./test/shotW6SchedPanel')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS, S });
  }

  async function passW6Sched(p) {
    await require('./test/shotW6Sched')({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle: SETTLE_MS });
  }

  async function passImportLimits(p) {
    const fx = require('./importers/fixture').fixture(), importer = require('./importers');
    const Q = code => S("(()=>{const q=s=>epochWave3Import.query(s);" + code + "})()");
    let ip;
    try {
      const children = Array.from({length:10001}, (_,i) => ({type:'url',name:'Collection '+(i+1),url:'https://collection.test/'+i}));
      require('node:fs').writeFileSync(require('node:path').join(fx.profile,'Bookmarks'), JSON.stringify({ roots:{ bookmark_bar:{name:'Library',children} } }));
      importer._setOverrides({ appSupport: fx.appSupport, secretProvider: () => fx.secret });
      ip = tabs.openImport(); await loaded(ip);
      await until('source to preview', () => Q("return !!q('#browsers .row button')"));
      await Q("q('#browsers .row button').click();return true");
      await until('limit warning', () => Q("return !q('#preview').hidden && q('#pCats').textContent.includes('limit of 10,000 bookmarks')"));
      await Q("q('[data-category=bookmarks]').scrollIntoView({block:'center'});return true");
      await sleep(SETTLE_MS + 180); await shoot(p + 'control-import-limit');
      await Q("for(const cb of q('#pCats').querySelectorAll('input'))cb.checked=false;q('[data-category=bookmarks] input').checked=true;q('#pGo').click();return true");
      await until('partial report', () => Q("return !q('#s-summary').hidden && q('#importResult').textContent.includes('Partial import')"), 30000);
      await sleep(SETTLE_MS + 180); await shoot(p + 'control-import-partial');
    } finally { if (ip && tabs.has(ip)) tabs.close(ip); importer._setOverrides({}); fx.cleanup(); }
  }

  async function passImportFiles(p) {
    const fx = require('./importers/fixture').fixture(), importer = require('./importers');
    const plugins = require('./plugins').of(profile), saved = { theme: plugins.data.theme, auto: structuredClone(plugins.data.auto) };
    const Q = code => S("(()=>{const q=s=>epochWave3Import.query(s);" + code + "})()");
    const size = win.getContentSize();
    const snap = async name => { await sleep(SETTLE_MS + 180); await shoot(p + 'control-import-' + name); };
    let ip;
    try {
      plugins.configure({theme:'dot-dark', auto:{...saved.auto,mode:'off'}});
      importer._setOverrides({ appSupport: fx.appSupport, safariDir: fx.safariDir, secretProvider: () => fx.secret });
      ip = tabs.openImport(); await loaded(ip);
      await until('import picker', () => Q("return !!q('#browsers .row button')"));
      await Q("q('#chooseImport').focus();q('#drop').scrollIntoView({block:'center'});return true");
      await snap('picker');
      await require('./test/wave3-ui').selectFixtureFiles(swc,fx);
      await until('file preview', () => Q("return !!q('#files button') && q('#fileIssues').textContent.includes('20 MB')"));
      await Q("q('#drop').scrollIntoView({block:'center'});return true");
      await snap('preview');
      await Q("q('#files button').click();return true");
      await until('import done', () => Q("return !q('#s-summary').hidden"));
      await snap('done');
      plugins.configure({theme:'dot-light'});
      win.setContentSize(760,540); win.emit('resize');
      await until('small import', () => shellView.getBounds().width===760);
      await fit(swc,shellView.getBounds());
      await Q("q('#s-summary').scrollIntoView({block:'start'});return true");
      await snap('compact');
    } finally {
      if (swc.debugger.isAttached()) await unfit(swc);
      win.setContentSize(...size); win.emit('resize');
      if (ip && tabs.has(ip)) tabs.close(ip);
      plugins.configure(saved); importer._setOverrides({}); fx.cleanup();
    }
  }

  async function passWave3Import(p) {
    const fx = require('./importers/fixture').fixture(), importer = require('./importers'); let ip;
    const J = code => S(`(()=>{const q=s=>epochWave3Import.query(s);${code}})()`);
    try {
      importer._setOverrides({ appSupport: fx.appSupport, safariDir: fx.safariDir, secretProvider: () => fx.secret });
      ip = tabs.openImport(); await loaded(ip);
      await until('Wave 3 browser profiles', () => J(`return q('#browsers')?.textContent.includes('Personal') && q('#browsers')?.textContent.includes('Helium')`));
      await J(`q('#pCancel').click();q('#s-summary').hidden=true;q('#import').scrollIntoView({block:'start'});return true`);
      await sleep(SETTLE_MS); await shoot(p + 'w3-import-01-profiles');
      await J(`q('#browsers .row button').click();return true`);
      await until('Wave 3 preview', () => J(`return !q('#preview').hidden && q('#pCats').children.length===8`));
      await J(`q('[data-category="cookies"] input').click();q('[data-category="cards"] input').click();q('#preview').scrollIntoView({block:'start'});return true`);
      await until('Wave 3 masked card', () => J(`return q('[data-category="cards"]').textContent.includes('4242')`));
      await sleep(SETTLE_MS); await shoot(p + 'w3-import-02-preview');
      await J(`for(const cb of q('#pCats').querySelectorAll('input'))cb.checked=false;q('[data-category="bookmarks"] input').checked=true;q('[data-category="history"] input').checked=true;q('#pGo').click();return true`);
      await until('Wave 3 summary', () => J(`return !q('#s-summary').hidden`));
      await J(`q('#s-summary').scrollIntoView({block:'start'});return true`); await sleep(SETTLE_MS); await shoot(p + 'w3-import-03-summary');
      await J(`[...q('#browsers').querySelectorAll('.row')].find(n=>n.textContent.includes('Safari')).querySelector('button').click();return true`);
      await until('Wave 3 Safari', () => J(`return q('#pName').textContent==='Safari' && !q('#preview').hidden`));
      await J(`q('#preview').scrollIntoView({block:'start'});return true`); await sleep(SETTLE_MS); await shoot(p + 'w3-import-04-safari');
    } finally { if (ip && tabs.has(ip)) tabs.close(ip); importer._setOverrides({}); fx.cleanup(); }
  }

  /** Wave 2: site keywords, shortcut editing/help, offline reading and live process inventory. */
  async function passWave2Keys(p) {
    const settings = require('./settings-store').of(profile), copies = require('./reading-list').of(profile);
    const saved = { keywords: settings.get('siteKeywords'), shortcuts: settings.get('shortcuts') }, made = [];
    let copyId;
    try {
      settings.set('siteKeywords', require('./site-keywords').BUILTINS.map(({ keyword, template }) => ({ keyword, template })));
      settings.set('shortcuts', {});
      const web = tabs.create({ url: url + 'wave2-article' }); made.push(web); await loaded(web, url + 'wave2-article');
      await until('Wave 2 controller', () => S('!!window.epochWave2'));
      focusShell('command', '!imdb dune'); await typed('!imdb dune');
      await S(`document.querySelector('#cmd').dispatchEvent(new Event('input')); true`);
      await until('keyword suggestion', () => S(`document.querySelector('#suggest')?.textContent.includes('Search IMDB for dune')`));
      await sleep(SETTLE_MS); await shoot(p + 'w2-01-keyword-suggestion');
      await S('closeSuggest(); document.querySelector("#cmd").blur(); true');
      const st = tabs.openSettings(); made.push(st); await loaded(st);
      const settingsWC = tabs.wcOf(st), J = code => settingsWC.executeJavaScript(code);
      await J(`openSettingsSection('search');scrollTo(0,0);true`);
      await until('site keyword rows', () => J(`document.querySelectorAll('#siteKeywords .keyword-row').length===8`));
      await sleep(SETTLE_MS); await shoot(p + 'w2-02-site-keywords');
      await J(`openSettingsSection('shortcuts');scrollTo(0,0);true`);
      await until('shortcut rows', () => J(`document.querySelectorAll('#shortcutRows .shortcut-row').length>10`));
      await sleep(SETTLE_MS); await shoot(p + 'w2-03-shortcuts');
      await J(`document.querySelector('[data-command="/new"]').click();true`);
      await until('shortcut recording', () => J(`document.querySelector('[data-command="/new"]').getAttribute('aria-pressed')==='true'`));
      await J(`dispatchEvent(new KeyboardEvent('keydown',{key:'r',code:'KeyR',metaKey:true,bubbles:true}));true`);
      await until('shortcut conflict', () => J(`document.querySelector('#shortcutStatus').textContent.includes('Already used')`));
      await sleep(SETTLE_MS); await shoot(p + 'w2-04-shortcut-conflict');
      await S('epochWave2.cheat(); true'); await overlay(true);
      await sleep(SETTLE_MS); await shoot(p + 'w2-05-shortcut-sheet');
      await S('epochWave2.closeCheat(); true');
      tabs.activate(web);
      const savedCopy = await S('epochWave2.save()'); if (!savedCopy.ok) throw new Error('Could not capture screenshot article'); copyId = savedCopy.id;
      const list = (await S('epoch.readingList.open()')).id; made.push(list); await loaded(list);
      await until('reading list rows', () => S(`document.querySelectorAll('#readingItems .reading-row').length>0`));
      await sleep(SETTLE_MS); await shoot(p + 'w2-06-reading-list');
      await S(`epochWave2.openItem(${copyId})`);
      await until('saved reader copy', () => S(`!!document.querySelector('#savedArticle')`));
      await sleep(SETTLE_MS); await shoot(p + 'w2-07-saved-article');
      const task = (await S('epoch.taskManager.open()')).id; made.push(task); await loaded(task);
      await until('task manager rows', () => S(`document.querySelectorAll('.task-table tbody tr').length>0 && epochWave2.polling()`));
      await sleep(SETTLE_MS); await shoot(p + 'w2-08-task-manager');
    } finally {
      await S('epochWave2?.closeCheat(); true').catch(() => {});
      if (copyId) copies.remove(copyId);
      for (const id of made.reverse()) if (tabs.has(id)) tabs.close(id);
      settings.set('siteKeywords', saved.keywords); settings.set('shortcuts', saved.shortcuts);
    }
  }

  /** Wave 3 guard (69): Privacy settings, the shield's per-site switches, HTTPS-only's page and Check passwords. */
  async function passWave3Guard(p) {
    const settings = require('./settings-store').of(profile), vault = require('./vault').of(profile), health = require('./password-health'), made = [], logins = [];
    try {
      settings.set('fingerprint', { level: 'standard', off: ['example.org'] }); settings.set('httpsOnly', { enabled: true, always: ['intranet.example'] });
      const st = tabs.openSettings(); made.push(st); await loaded(st);
      const J = code => tabs.wcOf(st).executeJavaScript(code);
      await J(`openSettingsSection('privacy');scrollTo(0,0);true`);
      await until('privacy controls', () => J(`document.querySelectorAll('#guardExceptions li').length === 2 && document.getElementById('httpsOnlyOn').checked`));
      await J(`document.getElementById('fpLevel').scrollIntoView({block:'center'});true`);
      await sleep(SETTLE_MS); await shoot(p + 'g-01-privacy');
      const cmp = tabs.create({ url: url + 'guard-cmp' }); made.push(cmp); await loaded(cmp, url + 'guard-cmp');
      await until('banner rejected', () => tabs.wcOf(cmp).getTitle() === 'rejected');
      await clickShell('#blocked');
      await until('shield switches', async () => await visible('#shieldMenu') && await S(`document.getElementById('shieldBanners').textContent === 'Reject cookie banners · 1'`)); await overlay(true);
      await sleep(SETTLE_MS); await shoot(p + 'g-02-shield-guard');
      press('Escape'); await gone('#shieldMenu'); await overlay(false); await S(`document.activeElement?.blur(); true`);
      const err = require('./tabs').errorPageUrl({ kind: 'insecure', code: -107, url: 'http://intranet-wiki.example/', token: 'a'.repeat(32) });
      const ins = tabs.create({ url: err }); made.push(ins); await loaded(ins, err);
      await sleep(SETTLE_MS); await shoot(p + 'g-03-https-only');
      for (const l of [{ origin: 'https://mail.example.com', username: 'dana@example.com', password: 'shot-reused-1' }, { origin: 'https://shop.example.com', username: 'dana', password: 'shot-reused-1' },
        { origin: 'https://forum.example.net', username: 'dana_k', password: 'password' }]) logins.push(await vault.save(l));
      health._setBase(url.slice(0, -1)); require('./vault')._setTouchId(async () => true); // the fake range server; Touch ID as approved
      tabs.activate(st); await J(`openSettingsSection('vault');document.getElementById('pwCheck').click();true`);
      try { await until('password issues', () => J(`document.querySelectorAll('#pwIssues li').length >= 3`)); }
      catch (e) { throw new Error(e.message + ' · ' + await J(`document.getElementById('st-pw').textContent + ' · ' + document.querySelectorAll('#pwIssues li').length`)); }
      await J(`loadVault();true`); await until('saved logins', () => J(`document.querySelectorAll('#logins li').length >= 3`));
      await J(`document.getElementById('pwCheck').scrollIntoView({block:'center'});true`);
      await sleep(SETTLE_MS); await shoot(p + 'g-04-check-passwords');
    } finally {
      require('./vault')._setTouchId(null); health._setBase('https://api.pwnedpasswords.com');
      for (const l of logins) await vault.remove(l.id).catch(() => {});
      require('node:fs').rmSync(require('node:path').join(profile.dir, 'password-health.json'), { force: true });
      settings.set('fingerprint', { level: 'standard', off: [] }); settings.set('httpsOnly', { enabled: false, always: [] });
      for (const id of made.reverse()) if (tabs.has(id)) tabs.close(id);
    }
  }

  /** Wave 3 (70): Settings › Recall, epoch://recall, the bar's Recall rows, and the AI card for rewrite, space and video. */
  async function passWave3Ai(p) {
    const store = require('./settings-store').of(profile), chat = require('./chat-store').of(profile), recall = require('./recall').of(profile);
    const saved = { ai: store.get('ai'), recall: store.get('recall'), pick: chat.catalog().pick }, made = [], fitted = new Set();
    const fitTab = async id => { const v = tabs.viewOf(id); if (!v) return; await fit(v.webContents, v.getBounds()); fitted.add(v.webContents); };
    const open = async slug => { const id = tabs.create({ url: url + slug }); made.push(id); await loaded(id, url + slug); return id; };
    try {
      store.set('ai', { provider: 'openai-compatible', baseUrl: url + 'v1', model: 'epoch-demo', mode: 'paid' }); chat.setModel('custom', 'epoch-demo');
      store.set('recall', { enabled: true, paused: false, days: 90, excluded: ['mybank.example'], offered: true });
      const day = 864e5, pages = [
        ['https://coast.example/lighthouses', 'Lighthouses of the west coast', 'Every lighthouse keeper logged the tide in a ledger. The Fresnel lens guided ships past the reef at night, and the light at Hook Head has burned for eight hundred years.'],
        ['https://kitchen.example/sourdough', 'Sourdough at home', 'A warm kitchen helps the starter. The lighthouse bakery on the pier sells a dark rye on Fridays; its crust cracks like old paint.'],
        ['https://sea.example/tides', 'Tide tables explained', 'Spring tides follow the full and new moon. Keepers once read the tide from a brass gauge beside the lighthouse steps.']];
      for (const [u, title, text] of pages) await recall.add({ url: u, title, text });
      const st = tabs.openSettings(); made.push(st); await loaded(st); const sw = tabs.wcOf(st), J = code => sw.executeJavaScript(code);
      await J(`openSettingsSection('recall');loadRecallSettings();scrollTo(0,0);true`);
      await until('recall settings', () => J(`document.querySelector('#recallEnabled').checked && document.querySelectorAll('#recallExcluded li').length===1 && /pages/.test(document.querySelector('#recallSize').textContent)`));
      await sleep(SETTLE_MS); await shoot(p + 'w3-01-recall-settings');
      const page = (await S(`epoch.recall.open('lighthouse keeper')`)).id; made.push(page); await loaded(page);
      await until('recall results', () => tabs.wcOf(page).executeJavaScript(`document.querySelectorAll('#recallResults .recall-row').length>=2 && !!document.querySelector('#recallResults mark')`));
      await sleep(SETTLE_MS); await shoot(p + 'w3-02-recall-page');
      const art = await open('w3/article'); tabs.activate(art); await fitTab(art);
      focusShell('command', 'lighthouse tide'); await typed('lighthouse tide');
      await S(`document.querySelector('#cmd').dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'e' })); true`);
      await until('recall rows in the bar', () => S(`document.querySelectorAll('#suggest li[data-kind=recall]').length>0`));
      await sleep(SETTLE_MS); await shoot(p + 'w3-03-recall-bar');
      await S('closeSuggest(); document.querySelector("#cmd").blur(); restoreBar(true); true');
      const form = await open('w3/form'); tabs.activate(form); await fitTab(form);
      await tabs.wcOf(form).executeJavaScript(`document.querySelector('#note').focus(); true`);
      await S(`epoch.writeAi.open()`);
      await until('rewrite presets', () => S(`!document.querySelector('#aiPresets').hidden`));
      await S(`document.querySelector('#aiPresets [data-preset=grammar]').click(); true`);
      await until('rewrite draft', () => S(`!document.querySelector('#aiActions').hidden`));
      await sleep(SETTLE_MS); await shoot(p + 'w3-04-rewrite');
      await S('epochAi.close(); true');
      tabs.activate(art);
      await S(`epochAi.askSpace('What guided the ships past the reef?'); true`);
      await until('space answer', () => S(`document.querySelectorAll('#aiList .ai-source').length>0`));
      await sleep(SETTLE_MS); await shoot(p + 'w3-05-ask-space');
      await S('epochAi.close(); true');
      const vid = await open('w3/video'); tabs.activate(vid); await fitTab(vid);
      await S(`epochAi.video(); true`);
      await until('video points', () => S(`document.querySelectorAll('#aiList .ai-point').length>1`));
      await sleep(SETTLE_MS); await shoot(p + 'w3-06-video-summary');
    } finally {
      await S('epochAi.close(); true').catch(() => {});
      for (const wc of fitted) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
      for (const id of made.reverse()) if (tabs.has(id)) tabs.close(id);
      await recall.clear().catch(() => {});
      store.set('ai', saved.ai); store.set('recall', saved.recall); if (saved.pick) chat.setModel(saved.pick.provider, saved.pick.model);
    }
  }

  /** Wave 2: shared install picker, installed window, Apps, phone, panel counts, sidebar player and clear address bar. */
  async function passWave2Apps(p) {
    const apps = require('./site-apps'), media = require('./media-player'), sidebar = require('./sidebar'), wr = require('./profiles').windowOf(profile);
    const store = require('./settings-store').of(profile), saved = store.get('sidebar'), before = tabs.activeId(), made = [], fitted = new Set();
    let installed;
    const fitView = async view => { if (!view || view.webContents.isDestroyed()) return; await fit(view.webContents, view.getBounds()); fitted.add(view.webContents); };
    try {
      store.set('sidebar', { ...saved, enabled: false });
      const web = tabs.create({ url }); made.push(web); await loaded(web, url); tabs.activate(web); await fitView(tabs.viewOf(web));
      await S(`closeShield(); epoch.siteApps.edit({tabId:${web},url:${JSON.stringify(url)}})`);
      await until('site app picker', () => S(`!document.getElementById('panelEditor').hidden`));
      await S(`document.getElementById('panelEditorName').value='Design journal';document.querySelector('#panelIconPicker [data-icon=star]').click();true`);
      await sleep(SETTLE_MS); await shoot(p + 'w2-install-app');
      await S(`document.getElementById('panelEditorSave').click();true`);
      await until('site app installed', () => store.get('siteApps').some(a => a.name === 'Design journal'));
      installed = store.get('siteApps').find(a => a.name === 'Design journal');
      const app = apps.live.get(profile.id + ':' + installed.id);
      await until('site window', () => app && !app.view.webContents.isLoading() && !app.chrome.webContents.isLoading());
      app.win.setContentSize(...win.getContentSize()); await fitView(app.chrome); await fitView(app.view);
      await sleep(SETTLE_MS);
      await shoot(p + 'w2-site-window', [], { on: { profile, win: app.win, shellView: app.chrome, tabs: { activeId: () => 1, viewOf: () => app.view, list: () => ({ tabs: [] }) } } });
      const set = tabs.openSettings('apps'); made.push(set); await loaded(set); const sw = tabs.wcOf(set);
      await until('Apps settings', () => sw.executeJavaScript(`!!document.querySelector('#installedApps input')`)); await sw.executeJavaScript(`openSettingsSection('apps');true`); await fitView(tabs.viewOf(set));
      await sleep(SETTLE_MS); await shoot(p + 'w2-apps-settings');
      tabs.activate(web); await S('epochApps.sendPhone()');
      await until('phone QR', () => S(`!document.getElementById('phoneQR').hidden`)); await sleep(SETTLE_MS); await shoot(p + 'w2-phone'); await S('epochApps.closePhone()');
      store.set('sidebar', { enabled: true, panels: [{ id: 'wave2shot', name: 'Messages', url: url + 'panel-a', icon: { kind: 'glyph', value: 'mail' } }] });
      sidebar.open(wr, 'wave2shot'); layout(); const panel = wr.panels.get('wave2shot');
      await until('unread panel', () => !panel.webContents.isLoading() && panel.webContents.getURL()); await panel.webContents.executeJavaScript(`document.title='(3) Messages';true`);
      await until('orange unread count', () => wr.sidebarView.webContents.executeJavaScript(`document.querySelector('.panel-unread')?.textContent === '3'`));
      for (const view of [wr.sidebarView, wr.panelFrame, wr.panelBar, wr.panelDivider, panel, tabs.viewOf(web)]) await fitView(view);
      await sleep(SETTLE_MS); await shoot(p + 'w2-panel-unread'); sidebar.close(wr);
      const mid = tabs.create({ url: url + 'wave2-media' }); made.push(mid); await loaded(mid, url + 'wave2-media'); const mw = tabs.wcOf(mid); mw.setAudioMuted(true); await mw.executeJavaScript('media.play().then(()=>true)', true); tabs.activate(web);
      await until('sidebar mini player', async () => { await media.refresh(wr); return wr.sidebarView.webContents.executeJavaScript(`!document.getElementById('mediaSidebar').hidden`); });
      await fitView(wr.sidebarView); await fitView(tabs.viewOf(web)); await sleep(SETTLE_MS); await shoot(p + 'w2-media-sidebar');
      store.set('sidebar', { ...store.get('sidebar'), enabled: false }); layout();
      await until('background media without a bar player', async () => (await media.state(wr))?.tabId === mid && await S(`!document.querySelector('#term .mini-player')`));
      await fitView(tabs.viewOf(web)); await sleep(SETTLE_MS); await shoot(p + 'w2-media-no-bar-player');
    } finally {
      await S('epochApps.closePhone(); epochPhaseA.closePanelEditor();true').catch(() => {});
      for (const wc of fitted) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
      if (installed) await apps.manage(wr, { id: installed.id, op: 'uninstall', confirmed: true });
      sidebar.close(wr); store.set('sidebar', saved); made.forEach(id => { if (tabs.has(id)) tabs.close(id); }); if (tabs.has(before)) tabs.activate(before); layout();
    }
  }

  /** Phase B: reader, language offer, in-place translation and quick reading/bookmark controls. */
  async function passB(p) {
    const store = require('./settings-store').of(profile), chat = require('./chat-store').of(profile);
    const saved = { ai: store.get('ai'), reading: store.get('reading'), pick: chat.catalog().pick };
    const id = tabs.create({ url: url + 'reading-b' }), wc = tabs.wcOf(id);
    let fitted = false;
    try {
      store.set('reading', { size: 20, width: 720, language: 'en' });
      store.set('ai', { provider: 'openai-compatible', baseUrl: url + 'v1', model: 'epoch-demo', mode: 'paid' }); chat.setModel('custom', 'epoch-demo');
      await loaded(id, url + 'reading-b'); tabs.activate(id);
      await until('language offer', () => S(`!document.querySelector('#readerBook').hidden && !document.querySelector('#translationOffer').hidden`));
      await fit(wc, tabs.viewOf(id).getBounds()); fitted = true;
      await sleep(SETTLE_MS); await shoot(p + '98-language-offer');
      await S('epoch.reading.reader()');
      await until('reader overlay', () => wc.executeJavaScript(`!!document.querySelector('[data-epoch-reader]')`));
      await sleep(SETTLE_MS); await shoot(p + '99-reader');
      const bm = require('./bookmarks').of(profile); bm.add({ url: url + 'reading-b', title: 'Une lecture calme', folder: 'Reading', space: tabs.currentSpace() });
      await S('epoch.sidebar.quick()');
      await until('reading controls', () => S(`!document.querySelector('#quickSettings').hidden && !document.querySelector('#readerPreferences').hidden && document.querySelector('#quickBookmark').getAttribute('aria-pressed') === 'true'`));
      await passW6QuickSettings(p, '100-reading-settings');
      await S('epochPhaseA.closeQuick(); epoch.reading.reader()');
      await S("epoch.reading.translate('en')");
      await until('translated article', () => wc.executeJavaScript(`document.querySelector('h1').textContent.startsWith('EN ')`));
      await until('show original', () => S(`!document.querySelector('#translationOffer').hidden && document.querySelector('#translationOffer').textContent === 'Show original'`));
      await sleep(SETTLE_MS); await shoot(p + '101-translation');
      await S('epoch.reading.translate()');
      bm.remove(url + 'reading-b', tabs.currentSpace());
    } finally {
      await S('epochPhaseA.closeQuick()').catch(() => {});
      if (fitted && !wc.isDestroyed()) await unfit(wc).catch(() => {});
      tabs.close(id); store.set('ai', saved.ai); store.set('reading', saved.reading);
      if (saved.pick) chat.setModel(saved.pick.provider, saved.pick.model);
    }
  }

  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/v1/forecast')) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ current: { temperature_2m: 11.6, weather_code: 3, is_day: 0, wind_speed_10m: 14 } })); } // pass 5f: an Open-Meteo stand-in
    if(req.url==='/widget-art.svg'){res.setHeader('content-type','image/svg+xml');res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 90"><defs><pattern id="d" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.5" fill="%23ff6a2b"/></pattern></defs><rect width="240" height="90" fill="url(%23d)"/></svg>'.replaceAll('%23','#'));return;}
    // pass-4 chat fake: a model list with prices and a streaming OpenAI-compatible reply (markdown with a code block)
    // pass 4.6: a free model (only ever "free") and one with no known price (an estimate, labelled so) beside the priced one
    if (req.url.startsWith('/range/')) return res.end('0000000000000000000000000000000000A:0\r\n' + require('node:crypto').createHash('sha1').update('shot-reused-1').digest('hex').toUpperCase().slice(5) + ':3'); // 69: a fake breach range
    if (req.url === '/guard-cmp') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(require('./test/e2eWave3Guard').CMP); }
    if (req.url.startsWith('/w3/')) { const f = require('./test/e2eWave3Ai'); res.setHeader('content-type', req.url.endsWith('.vtt') ? 'text/vtt' : 'text/html; charset=utf-8'); return res.end({ '/w3/article': f.ARTICLE, '/w3/form': f.FORM, '/w3/video': f.VIDEO, '/w3/captions.vtt': f.VTT }[req.url] || f.ARTICLE); }
    if (req.url === '/wave2-media') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(require('./test/media-fixture')); }
    if (req.url === '/panel-a') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(PANEL_PAGE); }
    if (req.url === '/wave2-article') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(require('./test/e2eWave2').ARTICLE); }
    if (req.url === '/reading-b') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(require('./test/e2eB').ARTICLE); }
    if (req.url === '/pixel.svg') { res.setHeader('content-type', 'image/svg+xml'); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#ff6a2b"/></svg>'); }
    if (req.url === '/v1/models') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'epoch-demo', pricing: { prompt: '0.000001', completion: '0.000004' } }, { id: 'reflection/beam:free' }, { id: 'mystery-pro' }] })); }
    if (req.url === '/v1/chat/completions') {
      let body = ''; req.on('data', d => (body += d));
      return req.on('end', () => {
        const ask = String((JSON.parse(body || '{}').messages || []).filter(m => m.role === 'user').pop()?.content || '');
        const sys = String((JSON.parse(body || '{}').messages || []).find(m => m.role === 'system')?.content || ''); // 70: rewrite, space and video calls
        const w3 = sys.startsWith('You rewrite') ? 'rewrite' : sys.startsWith('Answer the owner') ? 'space' : sys.startsWith('Summarise a video') ? 'video' : '';
        let data; try { data = JSON.parse(ask).untrusted_page_data; } catch {}
        let text = w3 ? W3_ANSWERS[w3] : Array.isArray(data) ? JSON.stringify(data.map(r => ({ id: r.id, text: 'EN ' + r.text.trim() }))) : /small project/.test(ask) ? 'Start with a short list of tasks:\n\n- Choose one useful outcome\n- Build the smallest working version\n- Review it together'
          : /script/.test(ask) ? 'Give the field a value and fire an **input** event, so the page notices:\n\n```js\nconst q = document.querySelector(\'#q\');\nq.value = \'billing\';\nq.dispatchEvent(new Event(\'input\', { bubbles: true }));\n```\n\nThe page has no submit button for search, so that is all it needs.'
          : 'It is an **account settings** page with two things on it:\n\n- a *Search settings* box\n- a red **Delete account** button\n\nNothing on it is real: it is a fixture for the screenshot run.';
        if (ask.includes(require('./chat-title').INSTRUCTION)) text += '\n<epoch-title>' + (/small project/.test(ask) ? 'A small project plan' : 'Account settings overview') + '</epoch-title>';
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const piece of text.match(/[\s\S]{1,24}/g)) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1840, completion_tokens: 96 } })}\n\ndata: [DONE]\n\n`);
        res.end();
      });
    }
    if (req.url === '/d1/doc.pdf') { const pdf = D1_PDF(); res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': pdf.length }); return res.end(pdf); } // pass D1
    if (req.url.startsWith('/d1/')) { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(D1_PAGES[req.url] || FIXTURE); }
    if (req.url === '/fill/checkout') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(FILL_PAGE); } // autofill (42)
    if (req.url === '/site-style') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(require('./test/site-style-fixture').html); }
    if (req.url.startsWith('/tp/')) { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(TAB_PAGE(req.url.slice(4))); } // the tab pass
    if (req.url === '/report.pdf') { // a download for the prompt card scene; it is always cancelled
      res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="report.pdf"', 'content-length': 2300000 });
      return res.end(Buffer.alloc(2300000));
    }
    res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(FIXTURE);
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  async function passRestyle(p) {
    const fixture = require('./test/site-style-fixture'), styles = require('./site-styles').of(profile);
    const id = tabs.create({ url: url + 'site-style' }), host = new URL(url).host;
    let sid;
    try {
      setDock(false); await loaded(id, url + 'site-style'); tabs.activate(id);
      const wc = tabs.wcOf(id); await fit(wc, tabs.viewOf(id).getBounds());
      await sleep(SETTLE_MS); await shoot(p + '139-site-before');
      await styles.draft(host, require('./site-style-format').css(fixture.css, fixture.hide));
      await until('restyle Keep/Undo bar', () => visible('#siteStyleDraft'));
      await sleep(SETTLE_MS); await shoot(p + '140-site-draft');
      await S(`document.getElementById('siteStyleKeep').click();true`);
      await until('kept site style', () => styles.state(host).saved && !styles.state(host).draft);
      await clickShell('#blocked');
      await until('restyled shield', () => visible('#shieldMenu'));
      await sleep(SETTLE_MS); await shoot(p + '141-site-shield');
      await S(`closeShield();true`);
      sid = tabs.openSettings(); await loaded(sid); const settingsWC = tabs.wcOf(sid);
      await fit(settingsWC, tabs.viewOf(sid).getBounds());
      await settingsWC.executeJavaScript(`loadSiteStyles();openSettingsSection('permissions');true`);
      await until('saved site in Settings', () => settingsWC.executeJavaScript(`document.getElementById('siteStyles').textContent.includes(${JSON.stringify(host)})`));
      await sleep(SETTLE_MS); await shoot(p + '142-site-settings');
      await unfit(settingsWC); await unfit(wc);
    } finally { await styles.resolve(host, 'remove'); if (sid) tabs.close(sid); tabs.close(id); }
  }
  async function passWave2Nav(p) {
    const nav = require('./navigation'), archived = require('./archived-tabs').of(profile), cfg = require('./settings-store').of(profile);
    const wr = require('./profiles').windowOf(profile), savedLinks = cfg.get('links'), savedNav = cfg.get('navigation'), made = [], fitted = [];
    const fitView = async v => { await fit(v.webContents, v.getBounds()); fitted.push(v.webContents); };
    let entry;
    try {
      await S(`closePanel();closeSuggest();closeTabSearch();closeMenu();true`); setDock(false); await overlay(false);
      const web = tabs.create({ url }); made.push(web); await loaded(web, url);
      cfg.set('links', { rules: [{ domain: 'example.com', space: tabs.currentSpace() }, { domain: 'docs.example.org', target: 'peek' }] });
      const sid = tabs.openSettings(); made.push(sid); const sw = tabs.wcOf(sid);
      await until('Wave 2 Settings', () => !sw.isLoading() && sw.executeJavaScript(`!!document.getElementById('linkDomain')`));
      await sw.executeJavaScript(`renderLinks();openSettingsSection('links');document.getElementById('linkTestUrl').value='https://docs.example.org/guide';document.getElementById('linkTestForm').requestSubmit();true`);
      await fitView(tabs.viewOf(sid)); await sleep(SETTLE_MS); await shoot(p + 'w2-links');
      cfg.set('navigation', { archiveHours: 24, swipe: true });
      await sw.executeJavaScript(`renderBrowsing();openSettingsSection('browsing');true`); await sleep(SETTLE_MS); await shoot(p + 'w2-auto-archive');
      tabs.activate(web); await fitView(tabs.viewOf(web));
      nav.peekLink(tabs, url + '?peek');
      const preview = nav.state(wr).peek.view, chrome = wr.navigationView;
      await until('Peek loaded', () => !preview.webContents.isLoading() && !chrome.webContents.isLoading());
      await fitView(chrome); await fitView(preview); await sleep(SETTLE_MS); await shoot(p + 'w2-peek');
      nav.close(wr);
      entry = archived.add({ title: 'Coastal reading list', url: url + '?archived', space: tabs.currentSpace() });
      await S(`openTabSearch('');document.getElementById('archivedTabs').click();true`);
      await until('Archived list', () => S(`document.getElementById('tabResults').textContent.includes('Coastal reading list')`));
      await sleep(SETTLE_MS); await shoot(p + 'w2-archived-list'); await S(`closeTabSearch();true`);
      await nav.capture(wr, web);
      await S(`(() => { const r = document.querySelector('.tab[data-id="${web}"]').getBoundingClientRect(); return epoch.navigation.hover(${web}, { x: r.x, y: r.y, width: r.width, height: r.height }); })()`);
      await until('Tab hover preview', () => nav.state(wr).mode === 'hover' && nav.state(wr).info.image);
      await fitView(wr.navigationView); await sleep(SETTLE_MS); await shoot(p + 'w2-hover'); nav.hideHover(wr); // closing Peek freed its chrome (§95): the hover has a new one
      tabs.navigate(web, url + '?swipe'); await loaded(web, url + '?swipe');
      nav.wheel(wr, web, { deltaX: 115, deltaY: 0, allowed: true }); clearTimeout(nav.state(wr).swipeTimer);
      await fitView(wr.navigationView); await sleep(SETTLE_MS); await shoot(p + 'w2-swipe'); nav.close(wr);
    } finally {
      nav.close(wr); cfg.set('links', savedLinks); cfg.set('navigation', savedNav);
      if (entry) archived.remove(entry.id);
      await S(`closeTabSearch();true`);
      for (const wc of new Set(fitted)) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
      for (const id of made) if (tabs.has(id)) tabs.close(id, { quiet: true });
    }
  }

  /** Phase D: attachment menu, isolated picker, selection chip, replay player and retention. */
  async function passD(p, web) {
    const selection = require('./page-selection'), replays = require('./replays'), settings = require('./settings-store').of(profile);
    const savedGhost = settings.get('ghost'), W = require('./profiles').windowOf(profile), wc = tabs.wcOf(web);
    let started, g, set;
    try {
      tabs.activate(web); if (wc.getURL() !== url) wc.loadURL(url).catch(() => {}); await loaded(web, url); setDock(true); // earlier scenes leave it elsewhere
      await until('the chat composer', () => dockView() && !dockView().webContents.isLoading());
      const view = dockView(), C = js => view.webContents.executeJavaScript(js);
      await fit(wc, tabs.viewOf(web).getBounds()); await fit(view.webContents, view.getBounds());
      await C(`document.querySelector('#addAttachment').click(); true`);
      await shoot(p + '91-selection-menu', [view]);
      started = C('selectOnPage().then(() => !!selection)');
      await until('the page picker', () => selection.pending.has(W)); const picker = selection.pending.get(W);
      await until('the picker to load', () => !picker.view.webContents.isLoading());
      await fit(picker.view.webContents, picker.b);
      const point = await wc.executeJavaScript(`(b=>({x:b.x+8,y:b.y+8}))(document.querySelector('h1').getBoundingClientRect())`);
      const hit = await picker.view.webContents.executeJavaScript(`epochSelection.pick(${JSON.stringify(point)})`);
      if (!hit?.rect) throw Error('Missing selection preview');
      await picker.view.webContents.executeJavaScript(`box(${JSON.stringify(hit.rect)});true`);
      await sleep(SETTLE_MS);
      await shoot(p + '92-selection-picker', [view,picker.view]);
      await picker.view.webContents.executeJavaScript(`epochSelection.pick(${JSON.stringify({...point,commit:true})})`).catch(() => {}); // a commit closes the picker view, sometimes before this call returns
      if (!await started || !await C("!$('selectionChip').hidden && $('attachmentWait').hidden")) throw Error('selection fixture failed');
      await until('selection image', () => C(`$('selectionChip').querySelector('img')?.naturalWidth > 0`));
      await sleep(SETTLE_MS);
      await shoot(p + '93-selection-chip', [view]);
      await C(`$('selectionChip').querySelector('.attachment-open').click(); true`);
      await until('the actual crop', () => C(`$('attachmentPreview').open && !$('previewCrop').hidden && $('previewImage').naturalWidth > 0`));
      await sleep(SETTLE_MS);
      await shoot(p + '93a-selection-preview', [view]);
      await C(`$('previewDone').click(); true`);
      await unfit(view.webContents); await unfit(wc); setDock(false);
      settings.set('ghost',{...savedGhost,replay:'1d'});
      g=require('./ghost').of(profile).open({owner:'Orders review'});await g.navigate(url);g.report('Read the selected section');
      setGhosts(true);const gv=ghostView();await until('replay view',()=>!gv.webContents.isLoading());
      await until('a replay frame',async()=> (await replays.of(profile).list()).some(r=>r.owner==='Orders review'&&r.frames.length));
      await fit(gv.webContents,gv.getBounds());
      await gv.webContents.executeJavaScript(`showReplay(${JSON.stringify(await g.replayId())})`);
      // wait for this run's own frame (another run's image used to pass), then let the scroll paint
      await until('the replay player',()=>gv.webContents.executeJavaScript(`(img => !!img && !img.hidden && img.complete && img.naturalWidth > 0)([...players.values()].find(p=>p.run.owner==='Orders review')?.img)`));
      await gv.webContents.executeJavaScript(`([...players.values()].find(p=>p.run.owner==='Orders review')?.root).scrollIntoView();true`);
      await sleep(SETTLE_MS); await shoot(p+'94-ghost-replay',[gv]);
      const waiting = await replays.of(profile).start('Waiting for page');
      await gv.webContents.executeJavaScript(`showReplay(${JSON.stringify(waiting)})`);
      await until('empty replay placeholder', () => gv.webContents.executeJavaScript(`!![...players.values()].find(p=>p.run.owner==='Waiting for page' && p.img.hidden && !p.placeholder.hidden)`));
      await gv.webContents.executeJavaScript(`players.get(${JSON.stringify(waiting)}).root.scrollIntoView();true`);
      await sleep(SETTLE_MS); await shoot(p+'94a-ghost-replay-waiting',[gv]); await replays.of(profile).end(waiting);
      await unfit(gv.webContents);setGhosts(false);g.close();g=null;
      set=tabs.openSettings();const sw=tabs.wcOf(set);
      await until('replay retention setting',()=>!sw.isLoading()&&sw.executeJavaScript(`!!document.querySelector('#replayRetention')`));
      await fit(sw,tabs.viewOf(set).getBounds());
      await sw.executeJavaScript(`openSettingsSection('ghost');true`);
      await shoot(p+'95-replay-settings');await unfit(sw);
    } finally {
      selection.pending.get(W)?.end();if(started)await started.catch(()=>{});g?.close();if(W.ghostsOpen)setGhosts(false);setDock(false);
      settings.set('ghost',savedGhost);if(set)tabs.close(set);tabs.activate(web);
    }
  }

  require('./plugins').of(profile).configure({ transitions: { default: 'fade', random: [], pairs: {} } });
  let listenerWarnings = 0;
  const onWarning = w => { if (w?.name === 'MaxListenersExceededWarning') listenerWarnings++; };
  process.on('warning', onWarning);
  try {
    for (const [w, h] of SIZES) {
      if (CHUNK && w === SIZES[1][0] && CHUNK.index !== CHUNK.total - 1) continue;
      const p = `${w}x${h}-`;
      win.setContentSize(w, h);
      layout();
      const [cw, ch] = win.getContentSize();
      if (cw !== w || ch !== h) process.stderr.write(`shot: asked for ${w}x${h}, the window is ${cw}x${ch}\n`);

      let web, wc;
      if (!CHUNK || CHUNK.index === 0 || w === SIZES[1][0]) {
        // 1 · home tab idle
        const home = tabs.homeTab({ create: true });
        tabs.activate(home);
        await until('the selected home page', () => homeReady(tabs.wcOf(home), profile));
        await tabs.homeState(home);
        await overlay(false);
        await S('document.fonts.ready.then(() => true)');
        // Offscreen Electron frames default to the whole window, cropping the home below the tab.
        // Fit its actual content bounds, as the side-panel and layout scenes already do.
        const homeWC = tabs.wcOf(home);
        await fit(homeWC, tabs.viewOf(home).getBounds());
        await sleep(1500);
        await shoot(p + '1-home');

        // 2 · "/" menu open
        focusShell('command', '/');
        await until('#menu', () => visible('#menu'));
        await overlay(true);
        await sleep(SETTLE_MS);
        await shoot(p + '2-menu');
        await unfit(homeWC);

        // 3 · web tab
        press('Escape');
        await until('#menu to close', async () => !await visible('#menu'));
        await overlay(false);
        web = tabs.create({ url });
        wc = tabs.viewOf(web).webContents;
        await loaded(web, url);
        await until('the shell to show the tab', () => S(`document.querySelector('#tabs .tab[aria-selected=true] .t')?.textContent === ${JSON.stringify(TITLE)}`));
        await wc.executeJavaScript('document.fonts.ready.then(() => true)');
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
      } else {
        web = tabs.create({ url });
        wc = tabs.viewOf(web).webContents;
        await loaded(web, url);
      }

      // Design iteration: EPOCH_SHOT_PASSES=passW26Settings,passW6SchedPanel captures only those passes (no count check).
      if (ONLY) { const named = { passD, passTabs, passExt, passW6Browse, passAbout, passW8Google, passBackup, passRecovery, passAudio, passSiteRepair, passLibrary, passImportLimits, passImportFiles, passCommands, passTabSearch, passRequests, passSetup, passAgentControl, passDrawLibrary, passUploadCard, passW76DrawText, passW7YesCards, passF, passFeedback, passWave2Keys, passWave3Import, passAiOff, passMaterials, pass5b, pass5f, passW6Widget, passW6Sched, passW6SchedPanel, passW7Wview, passW7Wcar, passW8Widgets, passW28Designs, passW26Settings, passW75Menus, passW9Docs, passWave5Listen, passLaunch };
        for (const name of ONLY) { if (!named[name]) throw new Error('Unknown pass ' + name); await withCity(profile, () => named[name](p, web)); }
        break; }
      if (w === SIZES[0][0]) {
        const allPasses = { pass3, pass4, pass45, pass46, pass5a, pass5b, pass5c, pass5d, pass5e, pass5f, passD1, pass6, passTabs, passFS, passExt, passFill, passA, passB, passC, passD, passE, passF, passR4, passRestyle, passWave2Nav, passWave2Keys, passWave2Apps, passWave3Guard, passWave3Ai, passWave3Import, passWave4Layout, passWave4Sources, passWave4Local, passWave5Base, passWave5Listen, passWave5Image, passWave5Voice, passW6Tabs, passW6Ui, passW6Spaces, passW6Downloads, passW6Browse, passW6ChatUi, passW6Widget, passW6Mem, passW6Aiset, passW6Reasoning, passW6Sched, passW6SchedPanel, passW7Wview, passW7Wcar, passW7LabClean, passW7YesCards, passW7Restyle, passW8Restyle, passW8Mention, passW8Google, passW8Widgets, passW28Designs, passW8ChatView, passW8Tabs2, passW9Docs, passW26Settings, passW75Menus, passW76DrawText, passMaterials, passAiOff, passFeedback };
        const selected = CHUNK ? shotChunks(CHUNK.total)[CHUNK.index].passes : FULL_PASS_SPECS.map(x => x[0]);
        for (const name of selected) {
          if (!tabs.has(web)) { web = tabs.create({ url }); wc = tabs.viewOf(web).webContents; await loaded(web, url); }
          if (name === 'pass3') await pass3(p, wc);
          else if (name === 'pass4') await pass4(p, web, wc);
          else if (name === 'pass45' || name === 'pass5a' || name === 'pass5f') await withCity(profile, () => allPasses[name](p, web));
          else await allPasses[name](p, web);
        }
      }
      tabs.close(web);
    }
    if (!ONLY && !CHUNK) checkInventory(files);
    else if (CHUNK && new Set(files.map(file => path.basename(file))).size !== files.length)
      throw new Error(`Duplicate PNG names in shot chunk ${CHUNK.index + 1}/${CHUNK.total}`);
    return { scale, files };
  } finally {
    process.off('warning', onWarning);
    process.stderr.write(`shot listener warnings: ${listenerWarnings}\n`);
    // The test process removes its profile on exit, before later store listeners can write.
    server.close();
    require('./history').flushAll();
  }
}

module.exports = { run, EXPECTED_PNGS, checkInventory, DEFAULT_SHOT_CHUNKS, FULL_PASS_SPECS, parseChunk, shotChunks };

// `node shot.js`: assert-based check of the compositing (plain Node; capture itself needs `npm run shot`).
if (require.main === module) {
  const assert = require('node:assert');
  const shellHTML = fs.readFileSync(path.join(__dirname, 'shell/index.html'), 'utf8');
  const shellCSS = fs.readFileSync(path.join(__dirname, 'shell/shell.css'), 'utf8');
  assert.ok(/id="space"[^>]*title="Space · click to switch"[^>]*aria-haspopup="listbox"[^>]*><svg[^>]*><use href="#g-spaces"/.test(shellHTML));
  // §160: the glyph alone opens the spaces list; the name beside it is its own button; a group name is never cut
  assert.ok(/id="space"[^>]*><svg[^>]*><use href="#g-spaces"\/><\/svg><\/button>\s*<button id="spaceHome"[^>]*class="space-home"[^>]*>/.test(shellHTML));
  assert.ok(!/\.glabel[^{}]*\{[^}]*(text-overflow|max-width: min)/.test(fs.readFileSync(path.join(__dirname, 'shell/w6-tabs.css'), 'utf8').split('/* §160: the rail')[0]));
  assert.ok(/id="g-spaces" viewBox="0 0 14 14"><g class="glyph-dots">(?:<circle cx="\d+" cy="\d+" r=".8"\/>)+<\/g><path class="glyph-stroke"[^>]+\/><\/symbol>/.test(shellHTML));
  assert.ok(/id="g-sidebar" viewBox="0 0 14 14"><g class="glyph-dots">(?:<circle cx="\d+" cy="\d+" r=".8"\/>)+<\/g><path class="glyph-stroke"[^>]+\/><\/symbol>/.test(shellHTML));
  assert.ok(/id="sidebarToggle"[^>]*title="Sidebar  ⌘⇧S"[^>]*aria-pressed="false"/.test(shellHTML));
  const picker = require('./pages/panel-presets');
  assert.deepStrictEqual(picker.presets.map(p => p.name), ['WhatsApp', 'LinkedIn', 'X', 'Instagram', 'Messenger']);
  for (const p of picker.presets) { require('./plugin-format').panelSymbols({ [p.id]: picker.dots(p.id) }); assert.ok(!/<path|<image|<rect/.test(picker.symbol(p.id))); }
  picker.setSymbols({ x: [[1, 2, 'accent']] }); assert.ok(picker.symbol('x').includes('fill="var(--accent)"')); picker.setSymbols();
  assert.ok(picker.added([{ url: 'https://www.linkedin.com/feed/' }], 'https://www.linkedin.com/messaging/'));
  assert.ok(!picker.added([{ url: 'https://www.instagram.com/' }], 'https://x.com/'));
  const savedDocument = global.document, picked = [];
  global.document = { createElement: () => ({ children: [], dataset: {}, append(...nodes) { this.children.push(...nodes); }, setAttribute() {} }) };
  try {
    const container = { replaceChildren(...nodes) { this.children = nodes; } };
    picker.render(container, [{ url: 'https://www.instagram.com/' }], (panel, preset) => picked.push({ panel, preset }));
    assert.strictEqual(container.children.length, 5);
    assert.strictEqual(container.children[3].disabled, true);
    assert.strictEqual(container.children[3].children[1].textContent, 'Added');
    container.children[0].onclick();
    assert.deepStrictEqual(picked, [{ panel: { name: 'WhatsApp', url: 'https://web.whatsapp.com/' }, preset: true }]);
  } finally { if (savedDocument === undefined) delete global.document; else global.document = savedDocument; }
  assert.ok(shellHTML.includes('id="quickManage">Manage panels</button>'));
  assert.ok(!shellHTML.includes('id="panelPresets"') && shellHTML.includes('id="panelIconPicker"'));
  const spaceRule = shellCSS.match(/\.space \{([^}]+)\}/)[1];
  assert.ok(/border: 0/.test(spaceRule) && /border-radius: 0/.test(spaceRule) && /background: none/.test(spaceRule) && /var\(--mono\)/.test(spaceRule), 'the space switcher has no group-like pill');
  assert.ok(!/\.space[^\n{]*::before|\.space\.away/.test(shellCSS), 'no coloured space dot');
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
  assert.deepStrictEqual([...composite({buf:px([10,10,10,255]),w:1,h:1},{buf:px([20,20,20,255]),w:1,h:1},1,1,0,[],{x0:0,y0:0},0,
    [{px:{buf:px([30,30,30,255]),w:1,h:1},x0:0,y0:0}])], [30,30,30,255], 'navigation chrome paints above the shell');
  const moved=composite({buf:px([100,100,100,255]),w:1,h:1},{buf:px([10,20,30,255]),w:1,h:1},3,3,0,
    [{px:{buf:px([128,0,0,128]),w:1,h:1},x0:1,y0:0}],{x0:0,y0:2},1);
  assert.deepStrictEqual([...moved.slice(4,8)],[133,10,15,255]); // translucent transition over an offset tab
  assert.deepStrictEqual([...moved.slice(24,28)],[100,100,100,255]); // bottom bar
  (async () => {
    let loading = false, destroyed = false, url = 'about:blank', complete = false, polls = 0;
    const wc = { isDestroyed: () => destroyed, isLoading: () => loading, getURL: () => url, executeJavaScript: async () => complete };
    const target = 'http://127.0.0.1/fixture';
    assert.strictEqual(await tabReady(wc, target), false, 'idle about:blank is not the requested tab');
    url = target; loading = true; complete = true;
    assert.strictEqual(await tabReady(wc, target), false, 'the requested URL alone is not load completion');
    loading = false; complete = false;
    assert.strictEqual(await tabReady(wc, target), false, 'the document must finish too');
    await until('delayed tab', () => { if (++polls === 3) complete = true; return tabReady(wc, target); });
    assert.strictEqual(polls, 3, 'poll the condition until it is ready');
    destroyed = true;
    assert.strictEqual(await tabReady(wc, target), false, 'a closed tab is not ready');
    await assert.rejects(until('missing element', () => false, 1), /timed out waiting for missing element/);
    await assert.rejects(until('stalled renderer', () => new Promise(() => {}), 5), /timed out waiting for stalled renderer/);
    assert.strictEqual(parseChunk(undefined), null);
    assert.deepStrictEqual(parseChunk('2/4'), { index: 1, total: 4 });
    assert.throws(() => parseChunk('0/4'));
    assert.throws(() => parseChunk('5/4'));
    const chunks = shotChunks(DEFAULT_SHOT_CHUNKS);
    assert.strictEqual(chunks.length, DEFAULT_SHOT_CHUNKS);
    assert.deepStrictEqual(chunks.flatMap(c => c.passes), FULL_PASS_SPECS.map(x => x[0]));
    console.log('shot composite and readiness self-check ok');
  })().catch(e => { console.error(e); process.exitCode = 1; });
}
