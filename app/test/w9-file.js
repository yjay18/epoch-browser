// Node-only file navigation and actual preload trust checks; no owner files or Electron launch.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const tabs = require('../tabs'), files = require('../local-files'), trust = require('../internal-pages'), P = require('../paths');
for (const input of ['/Users/a b/x.html', '~/x.html', 'file:///Users/a%20b/x.html', '/tmp/text', '/tmp/a#b?.html']) {
  const expected = input.startsWith('~/') ? pathToFileURL(path.join(os.homedir(), input.slice(2))).href : input.startsWith('/') ? pathToFileURL(input).href : new URL(input).href;
  a.deepEqual(tabs.normalizeInput(input), { ok: true, url: expected, home: false });
}
for (const url of ['file://remote-host/x', 'file://localhost/tmp/x', 'file:///tmp/a%2fb', 'file:///tmp/a%5cb', 'file:///tmp/%00']) a.equal(tabs.normalizeInput(url).ok, false, url);
a.equal(tabs.normalizeInput('/TIME dusk').error, 'command');
{ // §283: Windows paths, checked with path.win32 on any machine
  const lfs = require('../local-file-session'), w = path.win32;
  a.deepEqual(lfs.below('C:\\Users\\a\\x.html', w), ['Users', 'a', 'x.html'], 'the drive is not joined onto itself (C:\\C:)');
  a.deepEqual(lfs.below('\\\\srv\\share\\d\\x.html', w), ['d', 'x.html']);
  a.ok(lfs.volumeRoot('D:\\', w) && lfs.volumeRoot('\\\\srv\\share\\', w) && !lfs.volumeRoot('D:\\docs', w) && lfs.volumeRoot('/'), 'a volume root is broad');
}
const local = 'file:///tmp/scene/index.html';
a.equal(tabs.isAllowedUrl(local, { owner: true }), true);
a.equal(tabs.isAllowedUrl(local), false);
for (const from of ['http://127.0.0.1/', 'https://web.test/', 'data:text/html,x', 'blob:https://web.test/id', 'about:blank', 'chrome-extension://' + 'a'.repeat(32) + '/x', tabs.HOME_URL, tabs.CHAT_URL]) a.equal(tabs.isAllowedUrl(local, { from }), false, from);
a.equal(tabs.isAllowedUrl(local, { from: 'file:///tmp/scene/other.html' }), true);
a.equal(tabs.isAllowedUrl('https://web.test/', { from: local }), true);
a.equal(tabs.isAllowedUrl(tabs.CHAT_URL, { from: local }), false);
a.equal(tabs.isAllowedUrl(tabs.CHAT_URL), false);
for (const page of ['error.html', 'dangerous.html']) {
  const warning = pathToFileURL(path.join(P.PAGES_DIR, page)).href;
  const action = warning + '?action=continue&token=' + 'a'.repeat(32);
  a.equal(tabs.isAllowedUrl(action, { from: warning + '?kind=insecure#x', warningAction: true }), true);
  a.equal(tabs.isAllowedUrl(action, { from: warning }), false, 'popups and ordinary file navigation get no warning exemption');
  for (const from of [local, 'https://web.test/', 'file:///tmp/pages/' + page, tabs.CHAT_URL]) a.equal(tabs.isAllowedUrl(action, { from, warningAction: true }), false, from);
}
const real = pathToFileURL(path.join(P.PAGES_DIR, 'chat.html')).href;
for (const url of ['file:///tmp/x/pages/chat.html', 'file:///tmp/x/shell/index.html', real.replace('/pages/', '/pages-evil/'), 'https://web.test/pages/chat.html']) {
  a.equal(trust.pageOf(url), null); a.equal(tabs.internalOf(url), null);
}
a.equal(trust.pageOf(real + '?dock=1#x'), 'pages/chat.html'); a.equal(tabs.internalOf(real), 'chat');
const frame = { url: real }, sender = { mainFrame: frame };
a.equal(trust.senderPage({ sender, senderFrame: frame }), 'pages/chat.html');
a.equal(trust.senderPage({ sender, senderFrame: { url: real } }), null, 'a subframe cannot gain the bridge');
const preloads = [...fs.readdirSync(P.PAGES_DIR).filter(n => /^preload-.*\.js$/.test(n)).map(n => path.join(P.PAGES_DIR, n)), ...['preload-shell.js', 'preload-site-app.js', 'shell/preload-fill.js', 'shell/preload-read-player.js'].map(n => path.join(P.APP_DIR, n))];
function runPreload(file, url) {
  const exposed = [], frame = { url }, sender = { mainFrame: frame };
  const electron = { contextBridge: { exposeInMainWorld: name => exposed.push(name) }, ipcRenderer: { sendSync: ch => { a.equal(ch, 'epoch:internal-page'); return trust.senderPage({ sender, senderFrame: frame }); } } };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { require: () => electron, process: { platform: 'darwin' }, location: new URL(url), document: { addEventListener() {} } }, { filename: file });
  return exposed;
}
for (const file of preloads) for (const target of ['pages/docs.html', 'pages/chat.html', 'pages/settings.html', 'pages/import.html', 'pages/dashboard.html', 'pages/art.html', 'pages/image-edit.html', 'pages/downloads.html', 'pages/ghost.html', 'pages/captions.html', 'pages/notes.html', 'pages/recall.html', 'pages/resume.html', 'pages/selection.html', 'pages/lab.html', 'pages/schedules-panel.html', 'shell/index.html', 'shell/read-player.html', 'shell/fill.html', 'shell/site-app.html']) a.deepEqual(runPreload(file, 'file:///tmp/x/' + target), [], path.basename(file) + ': ' + target);
a.ok(runPreload(path.join(P.PAGES_DIR, 'preload-chat.js'), real).includes('epochChat'));
a.ok(runPreload(path.join(P.APP_DIR, 'preload-shell.js'), pathToFileURL(path.join(P.APP_DIR, 'shell/index.html')).href).includes('epoch'));
// The session preload must not inject identity, scriptlets or any bridge into local documents.
const handlers = {}, win = {}, ipc = [];
vm.runInNewContext(fs.readFileSync(path.join(P.APP_DIR, 'preload-page.js'), 'utf8'), { window: Object.assign(win, { top: win }), location: new URL(local), addEventListener: (n, fn) => handlers[n] = fn,
  require: () => ({ ipcRenderer: { send: (...args) => ipc.push(args), sendSync: () => a.fail('file page queried an injection bridge') }, contextBridge: { executeInMainWorld: () => a.fail('file page was patched') }, webUtils: { getPathForFile: f => f.nativePath || '' } }) });
handlers.drop({ isTrusted: false, dataTransfer: { types: ['Files'], files: [{ nativePath: '/tmp/forged' }] } }); a.equal(ipc.length, 0);
handlers.drop({ isTrusted: true, dataTransfer: { types: ['Files'], files: [{ nativePath: '/tmp/owner.html' }] }, preventDefault() {}, stopImmediatePropagation() {} });
a.equal(JSON.stringify(ipc), JSON.stringify([['files:drop', ['/tmp/owner.html']]]));
// Execute the web preload entry point as well as inPage: internal-page trust must not gate media IPC.
for (const protocol of ['http:', 'https:']) {
  const listeners = {}, replies = [], win = {}, main = vm.createContext({ DOMException });
  vm.runInContext(`class MediaSession { setActionHandler() {} }
    var navigator = { mediaSession: new MediaSession() }, next = 0, previous = 0;`, main);
  const electron = { ipcRenderer: {
    sendSync: ch => { a.ok(['epoch:page-policy', 'epoch:scriptlets', 'epoch:privacy'].includes(ch)); return null; },
    on: (ch, fn) => { listeners[ch] = fn; }, send: (...args) => replies.push(args)
  }, contextBridge: {
    exposeInMainWorld: () => a.fail('a web page gained an Epoch bridge'),
    executeInMainWorld: ({ func, args }) => { main.opts = args[0]; vm.runInContext('(' + func + ')(opts)', main); }
  } };
  vm.runInNewContext(fs.readFileSync(path.join(P.APP_DIR, 'preload-page.js'), 'utf8'), {
    window: Object.assign(win, { top: win }), location: new URL(protocol + '//web.test/media'),
    process: { argv: [] }, require: () => electron, addEventListener() {}
  });
  vm.runInContext(`navigator.mediaSession.metadata = { title: 'Evening radio' };
    navigator.mediaSession.setActionHandler('nexttrack', () => next++);
    navigator.mediaSession.setActionHandler('previoustrack', () => previous++);`, main);
  const ask = op => { const n = replies.length + 1; listeners['epoch:media']({}, n, op); const reply = replies.at(-1); a.equal(reply[0], 'epoch:media-done'); a.equal(reply[1], n); return reply[2]; };
  a.equal(ask('state').metadata, true);
  for (const action of ['nexttrack', 'previoustrack']) { a.equal(ask('has:' + action), true); a.equal(ask('run:' + action), true); }
  a.equal(vm.runInContext('next === 1 && previous === 1', main), true);
  vm.runInContext(`navigator.mediaSession.setActionHandler('nexttrack', null)`, main);
  a.equal(ask('has:nexttrack'), false); a.equal(ask('run:nexttrack'), false);
  a.equal(vm.runInContext('next', main), 1);
}
// 156: on a web page the page's own drop handler goes first, and a frame makes one blocking call, not three.
{
  const web = {}, timers = [], sent = [], sync = [], win = {};
  vm.runInNewContext(fs.readFileSync(path.join(P.APP_DIR, 'preload-page.js'), 'utf8'), {
    window: Object.assign(win, { top: win }), location: new URL('https://web.test/upload'), process: { argv: [] },
    addEventListener: (n, fn, capture) => { web[n] = fn; web[n + 'Capture'] = capture; }, setTimeout: fn => timers.push(fn),
    require: () => ({ webUtils: { getPathForFile: f => f.nativePath || '' }, contextBridge: { executeInMainWorld() {} }, webFrame: {},
      ipcRenderer: { on() {}, send: (...args) => sent.push(args), sendSync: ch => { sync.push(ch); return { native: false, scriptlets: null, privacy: null }; } } }) });
  a.equal(sync.join(), 'epoch:page-policy'); a.equal(web.dropCapture, false);
  const drop = defaultPrevented => { const e = { isTrusted: true, defaultPrevented: false, dataTransfer: { types: ['Files'], files: [{ nativePath: '/tmp/photo.png' }] }, preventDefault() { a.fail('Epoch took a web page drop'); }, stopImmediatePropagation() { a.fail('Epoch hid a drop from the page'); } }; web.drop(e); e.defaultPrevented = defaultPrevented; timers.splice(0).forEach(fn => fn()); };
  drop(true); a.equal(sent.length, 0, 'an upload zone keeps its drop');
  drop(false); a.equal(JSON.stringify(sent), JSON.stringify([['files:drop', ['/tmp/photo.png']]]));
}
a.equal(require('../blocker').verdict('https://ads.test/script.js', local, 'script', { enabled: true, exceptions: [] }, new Set(['ads.test'])), null);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-file-node-'));
try {
  require('../session').save(dir, { tabs: [{ id: 1, url: local }], activeId: 1 });
  a.ok(require('../session').load(dir).some(t => t.url === local && t.active));
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

// Every embedded internal surface still receives its own bridge, including query-string variants.
const surfaces = [
  ['pages/preload-visualizer.js', 'pages/visualizer.html', '?design=orbit', 'epochViz'],
  ['pages/preload-visualizer.js', 'pages/visualizer/listener.html', '', 'epochViz'],
  ['preload-shell.js', 'shell/index.html', '?rail=1', 'epoch'],
  ...['sidebar', 'panelbar', 'panelresize', 'panelframe', 'performance'].map(surface => ['preload-shell.js', 'shell/index.html', '?surface=' + surface, 'epoch']),
  ['preload-shell.js', 'shell/index.html', '?split=1', 'epoch'],
  ['preload-shell.js', 'shell/navigation.html', '', 'epoch'],
  ['preload-shell.js', 'pages/schedules-panel.html', '?surface=schedules', 'epoch'],
  ['pages/preload-docs.js', 'pages/docs.html', '?id=' + 'a'.repeat(16) + '#editor', 'epochDocs'],
  ['pages/preload-chat.js', 'pages/chat.html', '?dock=1', 'epochChat'],
  ['pages/preload-chat.js', 'pages/chat.html', '?dock=1', 'epochDocs'],
  ['pages/preload-chat.js', 'pages/chat.html', '', 'epochDocs'],
  ['pages/preload-chat.js', 'pages/chat.html', '?dock=1#voice', 'epochMedia'],
  ['pages/preload-chat.js', 'pages/chat.html', '#voice', 'epochMedia'],
  ['pages/preload-ghost.js', 'pages/ghost.html', '', 'epochGhost'],
  ['pages/preload-listen.js', 'pages/captions.html', '?menu=1', 'epochListen'],
  ['pages/preload-dashboard.js', 'pages/dashboard.html', '?dashboard=fixture', 'epochDashboard'],
  ['pages/preload-selection.js', 'pages/selection.html', '', 'epochSelection'],
  ['shell/preload-fill.js', 'shell/fill.html', '', 'epochFill'],
  ['shell/preload-read-player.js', 'shell/read-player.html', '', 'epochRead'],
  ['preload-site-app.js', 'shell/site-app.html', '', 'epochSiteApp']
];
for (const [preload, page, query, bridge] of surfaces) {
  const url = pathToFileURL(path.join(P.APP_DIR, page)).href + query;
  a.equal(trust.pageOf(url), page);
  a.ok(runPreload(path.join(P.APP_DIR, preload), url).includes(bridge), page + query + ' bridge');
}

async function regressions() {
  // Execute the actual main IPC wrapper, including the registered-WebContents and main-frame checks.
  const main = fs.readFileSync(path.join(P.APP_DIR, 'main.js'), 'utf8'), handlers = {}, profile = { id: 'fixture' };
  const panelUrl = pathToFileURL(path.join(P.PAGES_DIR, 'schedules-panel.html')).href + '?surface=schedules';
  const panel = { mainFrame: { url: panelUrl } }, W = { tabs: { isInternalSender: () => false }, shellView: {}, schedulesView: { webContents: panel } };
  const sandbox = { settings: require('../settings-store'), ipcMain: { handle: (ch, fn) => handlers[ch] = fn }, profiles: { ofSender: () => profile, isUnlocked: () => true },
    windowsOf: () => [W], windows: new Map([[profile.id, W]]), internalPages: trust, FORBIDDEN: { ok: false, error: 'forbidden' },
    PASSIVE: new Set(), KEY_GUARDED: new Set(), ctx: { forProfile: () => ({}) }, CODES: new Set() };
  vm.runInNewContext(main.slice(main.indexOf('function handle(channel,'), main.indexOf('// ---- prompts in the bar')), sandbox);
  sandbox.handle('fixture', () => ({ ok: true }), 'schedules');
  const call = (sender, senderFrame = sender.mainFrame) => handlers.fixture({ sender, senderFrame }, {});
  a.equal((await call(panel)).ok, true);
  a.equal((await call({ mainFrame: { url: panelUrl } })).error, 'forbidden', 'unregistered WebContents');
  a.equal((await call(panel, { url: panelUrl })).error, 'forbidden', 'subframe');
  for (const url of ['file:///tmp/x/pages/schedules-panel.html?surface=schedules', pathToFileURL(path.join(P.APP_DIR, 'shell/index.html')).href, 'https://web.test/']) {
    panel.mainFrame.url = url;
    a.equal((await call(panel)).error, 'forbidden', url);
  }

  const confinement = require('../local-file-session'), root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-file-roots-')));
  try {
    const allowed = path.join(root, 'Allowed'), sibling = path.join(root, 'Allowed-sibling');
    fs.mkdirSync(allowed); fs.mkdirSync(sibling);
    const own = path.join(allowed, 'index.html'), json = path.join(allowed, 'data.json'), secret = path.join(sibling, 'secret.txt');
    fs.writeFileSync(own, '<!doctype html>'); fs.writeFileSync(json, '{"ok":true}'); fs.writeFileSync(secret, 'outside');
    fs.symlinkSync(secret, path.join(allowed, 'escape.txt')); fs.symlinkSync(sibling, path.join(allowed, 'escape-dir'));
    fs.symlinkSync(allowed, path.join(root, 'alias'));
    const roots = new Set(), url = p => pathToFileURL(p).href;
    a.equal(confinement.grant(roots, url(path.join(root, 'alias/index.html'))), true);
    a.equal(await confinement.resolve(roots, url(json)), fs.realpathSync(json));
    // On case-insensitive APFS a differently cased owner path resolves to the same canonical root.
    const variant = path.join(root, 'allowed/index.html');
    if (fs.existsSync(variant)) { const cases = new Set(); a.equal(confinement.grant(cases, url(variant)), true); a.equal(await confinement.resolve(cases, url(json)), fs.realpathSync(json)); }
    const blocked = [url(secret), url(allowed) + '/../Allowed-sibling/secret.txt', url(allowed) + '/%2e%2e/Allowed-sibling/secret.txt',
      url(allowed) + '/..%2fAllowed-sibling%2fsecret.txt', url(allowed) + '/..%5cAllowed-sibling%5csecret.txt', url(path.join(allowed, 'escape.txt')),
      url(path.join(allowed, 'escape-dir/secret.txt')), 'file://host' + json, 'file://localhost' + json, 'file:///etc/hosts', url(allowed), 'file:///dev/null'];
    const serve = confinement.handler(roots);
    for (const target of blocked) {
      a.equal(await confinement.resolve(roots, target), null, target);
      const response = await serve({ url: target, method: 'GET', headers: new Headers() }); a.equal(response.status, 403, target); a.equal(await response.text(), '');
    }
    let response = await serve(new Request(url(json)));
    a.equal(response.headers.get('content-type'), 'application/json'); a.deepEqual(await response.json(), { ok: true });
    response = await serve(new Request(url(json), { headers: { Range: 'bytes=1-4' } }));
    a.equal(response.status, 206); a.equal(await response.text(), '"ok"');
    response = await serve(new Request(url(json), { headers: { Range: 'bytes=-5' } }));
    a.equal(response.status, 206); a.equal(await response.text(), 'true}');
    a.equal((await serve(new Request(url(json), { headers: { Range: 'bytes=999-' } }))).status, 416);
    a.equal((await serve(new Request(url(json), { method: 'HEAD' }))).body, null);
    for (const [ext, type] of [['mjs', 'text/javascript'], ['wasm', 'application/wasm'], ['svg', 'image/svg+xml'], ['woff2', 'font/woff2'], ['unknown', 'application/octet-stream']]) {
      const file = path.join(allowed, 'fixture.' + ext); fs.writeFileSync(file, 'fixture'); response = await serve(new Request(url(file)));
      a.equal(response.headers.get('content-type'), type); await response.text();
    }
    a.equal(await confinement.resolve(new Set(), url(json)), null, 'another tab has no grants');
    a.equal(await confinement.resolve(roots, url(secret)), null, 'page navigation never expands roots');
    confinement.grant(roots, url(secret)); a.equal(await confinement.resolve(roots, url(secret)), fs.realpathSync(secret), 'another owner open adds its directory');
    roots.clear(); a.equal((await serve(new Request(url(json)))).status, 403, 'closing revokes grants');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  { // §211: a page straight in a broad folder reads only itself; a page in its own folder reads that folder
    const lfs = require('../local-file-session'), base = fs.realpathSync.native(os.tmpdir());
    const loose = path.join(base, 'epoch-broad-' + process.pid + '.html'), project = fs.mkdtempSync(path.join(base, 'epoch-project-')), page = path.join(project, 'index.html');
    fs.writeFileSync(loose, 'x'); fs.writeFileSync(page, 'y');
    try {
      const r1 = new Set(); lfs.grant(r1, pathToFileURL(loose).href); a.deepEqual([...r1], [loose], 'a temporary folder: the file alone');
      const r2 = new Set(); lfs.grant(r2, pathToFileURL(page).href); a.deepEqual([...r2], [project], 'a project folder: the folder');
    } finally { fs.rmSync(loose, { force: true }); fs.rmSync(project, { recursive: true, force: true }); }
  }
  console.log('local files self-check ok');
}
regressions().catch(e => { console.error(e); process.exitCode = 1; });
