// Makes the app icon: `electron build/make-icon.js` -> build/icon.iconset/*.png -> build/icon.icns (macOS iconutil).
// A hidden offscreen page draws the mark on a canvas: a near-black plate, a field of dots, a dotted sun setting over
// a dotted road. No image tools, no network. OWNER: PACKAGING builder. Contract: ARCHITECTURE.md 14.9.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const SET = path.join(__dirname, 'icon.iconset');
const ICNS = path.join(__dirname, 'icon.icns');

/** Runs in the page. Returns a PNG data URL of the icon at px × px. */
function draw(px) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d');
  const s = px / 1024, m = 100 * s, w = 824 * s; // Apple's grid: an 824/1024 plate, centred, corner radius 185/1024
  g.beginPath();
  g.roundRect(m, m, w, w, 185 * s);
  g.fillStyle = '#09090a';
  g.fill();
  g.lineWidth = Math.max(1, 3 * s);
  g.strokeStyle = 'rgba(255,255,255,.12)';
  g.stroke();
  const n = px >= 256 ? 17 : px >= 64 ? 13 : 7; // odd, so the road has a centre column; fewer, bigger dots when small
  const pad = w * 0.09, cell = (w - 2 * pad) / n;
  const hj = Math.round(n * 0.55), vh = (hj + 0.5) / n; // the horizon row
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n, v = (j + 0.5) / n;
    let fill = 'rgba(236,235,230,.13)', r = 0.28;
    if (j === hj) { fill = 'rgba(236,235,230,.42)'; r = 0.34; }                          // the horizon
    else if (j < hj && Math.hypot(u - 0.5, v - vh) < 0.3) { fill = '#ff6a2b'; r = 0.4; }  // the sun, setting on it
    else if (j > hj && Math.abs(u - 0.5) <= 0.03 + (j - hj) / (n - 1 - hj) * 0.45      // the road widens towards us
      && !(i === (n - 1) / 2 && (j - hj) % 2 === 0)) { fill = '#ecebe6'; r = 0.4; }      // centre-line gaps
    g.beginPath();
    g.arc(m + pad + (i + 0.5) * cell, m + pad + (j + 0.5) * cell, cell * r, 0, 2 * Math.PI);
    g.fillStyle = fill;
    g.fill();
  }
  return c.toDataURL('image/png');
}

function writeIco() {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  const pngs = [];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-ico-'));
  try {
    let offset = header.length;
    for (const [i, size] of sizes.entries()) {
      // Crop Apple's transparent plate margin before sizing the Windows taskbar image.
      const sourceSize = size <= 32 ? 32 : size <= 64 ? 64 : size;
      const name = sourceSize === 64 ? 'icon_32x32@2x.png' : `icon_${sourceSize}x${sourceSize}.png`;
      const crop = String(Math.ceil(sourceSize * 0.81));
      const file = path.join(temp, `win-${size}.png`);
      execFileSync('/usr/bin/sips', ['-c', crop, crop, path.join(SET, name), '--out', file]);
      execFileSync('/usr/bin/sips', ['-z', String(size), String(size), file]);
      const png = fs.readFileSync(file);
      const entry = 6 + i * 16;
      header[entry] = header[entry + 1] = size % 256;
      header.writeUInt16LE(1, entry + 4);
      header.writeUInt16LE(32, entry + 6);
      header.writeUInt32LE(png.length, entry + 8);
      header.writeUInt32LE(offset, entry + 12);
      offset += png.length;
      pngs.push(png);
    }
    fs.writeFileSync(path.join(__dirname, 'icon.ico'), Buffer.concat([header, ...pngs]));
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

if (process.argv.includes('--ico-only')) {
  writeIco();
  return;
}
const { app, BrowserWindow } = require('electron');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-icon-')); // throwaway profile: never the owner's
app.setPath('userData', tmp);
app.setPath('downloads', tmp);

function done(code, msg) {
  (code ? process.stderr : process.stdout).write(msg + '\n');
  // Chromium writes profile files while it shuts down, so a detached shell removes the folder once we are gone.
  spawn('/bin/sh', ['-c', 'sleep 2; rm -rf "$0"', tmp], { detached: true, stdio: 'ignore' }).unref();
  app.exit(code);
}

app.dock?.hide();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadURL('about:blank');
  fs.rmSync(SET, { recursive: true, force: true });
  fs.mkdirSync(SET, { recursive: true });
  for (const n of [16, 32, 128, 256, 512]) for (const k of [1, 2]) {
    const url = await win.webContents.executeJavaScript(`(${draw})(${n * k})`);
    fs.writeFileSync(path.join(SET, `icon_${n}x${n}${k === 2 ? '@2x' : ''}.png`), Buffer.from(url.split(',')[1], 'base64'));
  }
  writeIco();
  execFileSync('iconutil', ['-c', 'icns', SET, '-o', ICNS]);
  done(0, `icon: ${path.relative(process.cwd(), ICNS)} (${fs.statSync(ICNS).size} bytes)`);
}).catch(e => done(1, `make-icon: ${e.message}`));
