// Makes the app icon: `electron build/make-icon.js` -> build/icon.iconset/*.png -> build/icon.icns (macOS iconutil).
// Draw the bundled Aperture E at each output size without remote assets. See §§14.9 and 427.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const SET = path.join(__dirname, 'icon.iconset');
const ICNS = path.join(__dirname, 'icon.icns');

/** Runs in the page. Returns a PNG data URL of the icon at px × px. */
async function draw(px, src) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const image = new Image();
  image.src = src;
  await image.decode();
  // The plate spans 124 units of the 128-unit SVG. Centre that plate on Apple's 824/1024 grid.
  const side = px * (824 / 1024) * (128 / 124), inset = (px - side) / 2;
  c.getContext('2d').drawImage(image, inset, inset, side, side);
  return c.toDataURL('image/png');
}

function writeIco() {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  const pngs = [];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-ico-'));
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
app.commandLine.appendSwitch('disable-component-update');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-icon-')); // throwaway profile: never the owner's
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
  const src = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(__dirname, '../pages/epoch-aperture.svg')).toString('base64');
  for (const n of [16, 32, 128, 256, 512]) for (const k of [1, 2]) {
    const url = await win.webContents.executeJavaScript(`(${draw})(${n * k}, ${JSON.stringify(src)})`);
    fs.writeFileSync(path.join(SET, `icon_${n}x${n}${k === 2 ? '@2x' : ''}.png`), Buffer.from(url.split(',')[1], 'base64'));
  }
  writeIco();
  execFileSync('iconutil', ['-c', 'icns', SET, '-o', ICNS]);
  done(0, `icon: ${path.relative(process.cwd(), ICNS)} (${fs.statSync(ICNS).size} bytes)`);
}).catch(e => done(1, `make-icon: ${e.message}`));
