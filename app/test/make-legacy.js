// Legacy fixture maker (ARCHITECTURE.md 17.5.6): runs an OLD commit's own app, in test mode, to write a realistic
// pass-3 or pass-4 userData folder for migration tests. OWNER: PROFILES-CORE (pass 4.5).
// The old app only knows its own names (dot.*, dotChat, DOT_TEST_USER_DATA), so they stay here after the Epoch rename.
//
//   node test/make-legacy.js <commit> <outDir>        e.g. 368ad51 (pass 3) or ecd500f (pass 4)
//
// outDir must be under os.tmpdir(). The commit is checked out in a temporary git worktree, its main.js is booted the
// way e2e.js does (--smoke + DOT_TEST_USER_DATA=<outDir>, so it gets the throwaway folder, a throwaway downloads folder
// and the mock Keychain), a driver writes data through that tree's own modules (tabs in two spaces, a cookie in work,
// settings, history, a zoom level, a site permission, a fake key; on pass 4 also paid mode, bookmarks, a vault login, a
// chat answered by the local fake API and an MCP approval), closes the window the normal way so the session saves, and
// the worktree is removed. No real network (the main process may only fetch 127.0.0.1), no real AI call.
// Prints one JSON line: {ok, commit, outDir, wrote: {...}, files: [...]}.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, execFile } = require('node:child_process');

const KEY = 'sk-ant-test-' + 'legacyfixture'.repeat(3);

// ---- the driver, run by the old tree's Electron as <oldApp>/.make-legacy-driver.js ----
const DRIVER = String.raw`'use strict';
process.argv.push('--smoke');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { app, BaseWindow, webContents } = require('electron');
const realExit = app.exit.bind(app);
let smokeDone; const smokeP = new Promise(r => (smokeDone = r));
app.exit = code => smokeDone(code);
const realFetch = globalThis.fetch; // no real network from the main process: only the local fixtures answer
globalThis.fetch = (u, init) => (new URL(String(u && u.url ? u.url : u)).hostname === '127.0.0.1' ? realFetch(u, init) : Promise.reject(new TypeError('fixture: no real network')));
require('./main.js');
const has = m => fs.existsSync(path.join(__dirname, m + '.js'));
const M = m => require('./' + m);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 8000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(80); } return null; }
const out = { ok: false, wrote: {} };
const done = (ok, extra) => process.stdout.write(JSON.stringify({ ...out, ok, ...extra }) + '\n', () => realExit(ok ? 0 : 1));
setTimeout(() => done(false, { error: 'driver timeout' }), 100000);
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><title>Legacy ' + req.url.replace(/[^a-z0-9/]/gi, '') + '</title><h1>legacy fixture</h1>');
}).listen(0, '127.0.0.1');
smokeP.then(async code => {
  if (code !== 0) return done(false, { error: 'smoke failed' });
  const B = 'http://127.0.0.1:' + server.address().port;
  const tabs = M('tabs'), spaces = M('spaces'), settings = M('settings-store'), navExtras = M('nav-extras'), keys = M('keys');
  const userData = app.getPath('userData');
  const win = BaseWindow.getAllWindows()[0];
  const shell = webContents.getAllWebContents().find(w => w.getURL().endsWith('/shell/index.html'));
  const S = js => shell.executeJavaScript(js, true);
  const asks = [], send = shell.send.bind(shell);
  shell.send = (ch, d) => { if (ch === 'prompt:ask') asks.push(d); return send(ch, d); };
  const loaded = id => until(() => { const w = tabs.wcOf(id); return w && !w.isLoading() && w.getURL().startsWith(B); });
  // tabs in two spaces (home and work), work current at close; history comes from the visits
  const h1 = tabs.create({ url: B + '/home-a', space: 'home' }); await loaded(h1);
  const h2 = tabs.create({ url: B + '/home-b', space: 'home' }); await loaded(h2);
  tabs.activate(h1);
  navExtras.zoom('in'); // a zoom level for 127.0.0.1
  out.wrote.zoom = true;
  // a site permission, through the real card: notifications, "always allow"
  tabs.wcOf(h1).executeJavaScript('Notification.requestPermission()', true).catch(() => {});
  const ask = await until(() => asks.find(a => a.kind === 'permission'));
  if (ask) { await sleep(600); await S('dot.prompt.reply(' + JSON.stringify(ask.id) + ', "always")'); out.wrote.permission = 'notifications'; }
  const w1 = tabs.create({ url: B + '/work-a', space: 'work' }); await loaded(w1);
  await tabs.wcOf(w1).executeJavaScript("document.cookie = 'legacy=work-cookie; max-age=8640000; path=/'; document.cookie");
  await spaces.sessionFor('work').cookies.flushStore();
  out.wrote.cookie = (await spaces.sessionFor('work').cookies.get({ name: 'legacy' })).length === 1;
  out.wrote.tabs = { home: [B + '/home-a', B + '/home-b'], work: [B + '/work-a'] };
  // settings: a custom search engine (pass 4 also paid mode)
  settings.set('search', { engine: 'custom', custom: 'https://search.legacy.test/?q=%s' });
  out.wrote.search = 'https://search.legacy.test/?q=%s';
  await keys.set(${JSON.stringify(KEY)}, 'anthropic');
  out.wrote.key = 'anthropic';
  if (has('bookmarks')) { M('bookmarks').add({ url: B + '/work-a', title: 'Legacy work page', space: 'work' }); out.wrote.bookmark = B + '/work-a'; }
  if (has('agents-registry')) { const ar = M('agents-registry'); ar.approve({ name: 'legacy agent', tokenHash: ar.hashToken('legacy-token') }); out.wrote.mcp = 'legacy agent'; }
  if (has('vault')) { await M('vault').save({ origin: B, username: 'ada@legacy.test', password: 'legacy-pass-123' }); out.wrote.vault = 'ada@legacy.test'; }
  if (has('providers')) {
    const r = settings.set('ai.mode', 'paid'); out.wrote.mode = r.ok ? 'paid' : null;
    const { fakeServers } = M('test/real-keys');
    const fake = await fakeServers();
    M('providers')._setBase('anthropic', { baseUrl: fake.base + '/anthropic/v1' });
    await S('dot.chat.open()');
    const dock = await until(() => webContents.getAllWebContents().find(w => w.getURL().includes('chat.html?dock=1') && !w.isLoading()));
    await until(() => dock.executeJavaScript('typeof dotChat === "object"'));
    const r2 = await dock.executeJavaScript("dotChat.send('hello from the legacy fixture', { provider: 'anthropic', model: 'claude-haiku-5-5' })");
    out.wrote.chat = !!(r2 && r2.ok);
    await until(() => fs.existsSync(path.join(userData, 'chats.bin')));
    await S('dot.chat.toggle()');
  }
  tabs.activate(w1);
  await sleep(300);
  // close the window the normal way: main saves session.json and flushes history in its close handler
  app.removeAllListeners('window-all-closed'); app.on('window-all-closed', () => {});
  const closed = new Promise(r => win.once('closed', r));
  win.close(); await closed;
  await sleep(500);
  out.files = fs.readdirSync(userData).sort();
  server.close();
  done(true);
}).catch(e => done(false, { error: String(e && e.stack || e) }));
`;

function main() {
  const [commit, outArg] = process.argv.slice(2);
  if (!commit || !/^[0-9a-f]{7,40}$/i.test(commit) || !outArg) { process.stderr.write('usage: node test/make-legacy.js <commit> <outDir under the temp folder>\n'); process.exit(2); }
  const tmpRoot = fs.realpathSync(os.tmpdir());
  const outDir = path.resolve(outArg);
  let base = outDir; // the nearest folder that exists, resolved (macOS: /var -> /private/var), checked before anything is made
  while (!fs.existsSync(base)) base = path.dirname(base);
  const real = path.join(fs.realpathSync(base), path.relative(base, outDir));
  if (!real.startsWith(tmpRoot + path.sep)) { process.stderr.write(`refused: ${outDir} is not under ${tmpRoot}\n`); process.exit(2); }
  if (fs.existsSync(real) && fs.readdirSync(real).length) { process.stderr.write(`refused: ${outDir} is not empty\n`); process.exit(2); }
  fs.mkdirSync(real, { recursive: true });
  const repo = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: __dirname, encoding: 'utf8' }).trim();
  const tree = fs.mkdtempSync(path.join(tmpRoot, 'epoch-legacy-tree-'));
  fs.rmdirSync(tree); // git worktree add wants to create it
  const electron = require(path.join(__dirname, '..', 'node_modules', 'electron')); // the binary's path (plain Node)
  const finish = res => {
    try { execFileSync('git', ['worktree', 'remove', '--force', tree], { cwd: repo, stdio: 'ignore' }); } catch {}
    try { execFileSync('git', ['worktree', 'prune'], { cwd: repo, stdio: 'ignore' }); } catch {}
    process.stdout.write(JSON.stringify({ commit, outDir: real, ...res }) + '\n');
    process.exit(res.ok ? 0 : 1);
  };
  try { execFileSync('git', ['worktree', 'add', '--detach', tree, commit], { cwd: repo, stdio: 'ignore' }); }
  catch (e) { return finish({ ok: false, error: 'git worktree add failed: ' + e.message }); }
  const oldApp = path.join(tree, 'app');
  fs.writeFileSync(path.join(oldApp, '.make-legacy-driver.js'), DRIVER);
  const env = { ...process.env, DOT_TEST_USER_DATA: real };
  delete env.ELECTRON_RUN_AS_NODE;
  execFile(electron, ['.make-legacy-driver.js'], { cwd: oldApp, timeout: 120000, env },
    (err, stdout, stderr) => {
      let res = null;
      try { res = JSON.parse(String(stdout).trim().split('\n').pop()); } catch {}
      if (!res) res = { ok: false, error: (err && err.message) || 'no result', stderr: String(stderr).slice(-800) };
      finish(res);
    });
}

if (require.main === module) main();
module.exports = { KEY };
