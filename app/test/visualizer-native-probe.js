// Does tab capture divert the source's local playback? Helper renders to a 'none' sink, so only the source can hold the speaker.
if (process.type !== 'browser' || !process.argv.includes('--native')) throw Error('Run this probe in the Electron main process with --native');
const { app, BrowserWindow, session } = require('electron');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createServer } = require('node:http');
const { execFileSync } = require('node:child_process');
const profile = mkdtempSync(join(tmpdir(), 'dot-viz-divert-'));
app.setPath('userData', profile);
app.on('quit', () => rmSync(profile, { recursive: true, force: true }));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('use-mock-keychain');
app.dock?.hide();
setTimeout(() => { process.exitCode = 1; app.quit(); }, 60000).unref();
const delay = ms => new Promise(r => setTimeout(r, ms));
const page = readFileSync(join(__dirname, 'visualizer-native-page.js'));
function wav(hz) { const rate = 48000, b = Buffer.alloc(44 + 4 * rate); b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(4 * rate, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(4 * rate, 40); for (let i = 0; i < rate; i++) b.writeFloatLE(0.0001 * Math.sin(2 * Math.PI * hz * i / rate), 44 + 4 * i); return b; }
const server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/tone') { res.writeHead(200, { 'Content-Type': 'audio/wav' }); return res.end(wav(1500)); }
  if (u.pathname === '/p.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(page); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><script src="/p.js"></script>');
});
function speaker(label, extra = {}) {
  const audio = app.getAppMetrics().filter(m => /audio/i.test(m.serviceName || m.name || '')).map(m => m.pid);
  const text = execFileSync('/usr/bin/pmset', ['-g', 'assertions'], { encoding: 'utf8', timeout: 2000 });
  const held = [...text.matchAll(/Created for PID: (\d+)/g)].map(m => Number(m[1])).filter(p => audio.includes(p)).length;
  console.log(label.padEnd(34), 'speaker assertions for Dot audio service:', held, JSON.stringify(extra));
}
app.whenReady().then(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + server.address().port, ses = session.defaultSession;
  const win = async p => { const w = new BrowserWindow({ show: false, webPreferences: { session: ses, backgroundThrottling: false } }); await w.loadURL(origin + p); return w.webContents; };
  const helper = await win('/helper'), src = await win('/a'), H = c => helper.executeJavaScript(c);
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(wc === src && permission === 'display-capture'));
  ses.setPermissionCheckHandler(() => false);
  speaker('nothing playing');
  await src.executeJavaScript('play()'); await delay(2500);
  speaker('A: source playing, no capture');
  await src.executeJavaScript('fixture.pause()'); await delay(6000);
  speaker('B: source paused 6 s (control)');
  await src.executeJavaScript('fixture.play()'); await delay(2500);
  speaker('C: source playing again');
  const info = await H(`capture(${JSON.stringify(src.getMediaSourceId(helper))})`); await delay(5000);
  speaker('D: captured 5 s (helper sink none)', { ...info, rmsDb: +(await H('rmsDb()')).toFixed(1) });
  const rms = await H('rmsDb()');
  if (info.sink !== 'none' || !Number.isFinite(rms) || Math.abs(rms + 83) > 6) throw Error('Capture signal or silent sink did not match the fixture');
  await H('restore()'); await delay(3000);
  speaker('E: helper plays the capture back', { rmsDb: +(await H('rmsDb()')).toFixed(1) });
  await H('stop()'); await delay(5000);
  speaker('F: capture stopped 5 s');
  app.quit();
}).catch(e => { console.error(e); process.exitCode = 1; app.quit(); });
