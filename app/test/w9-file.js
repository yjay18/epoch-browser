// Node-only file navigation and actual preload trust checks; no owner files or Electron launch.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const tabs = require('../tabs'), files = require('../local-files'), trust = require('../internal-pages'), P = require('../paths');
for (const input of ['/Users/a b/x.html', '~/x.html', 'file:///Users/a%20b/x.html', '/tmp/text', '/tmp/a#b?.html']) {
  const expected = input.startsWith('~/') ? pathToFileURL(path.join(os.homedir(), input.slice(2))).href : input.startsWith('/') ? pathToFileURL(input).href : new URL(input).href;
  a.deepEqual(tabs.normalizeInput(input), { ok: true, url: expected, home: false });
}
for (const url of ['file://remote-host/x', 'file:///tmp/a%2fb', 'file:///tmp/%00']) a.equal(tabs.normalizeInput(url).ok, false, url);
a.equal(tabs.normalizeInput('/TIME dusk').error, 'command');
const local = 'file:///tmp/scene/index.html';
a.equal(tabs.isAllowedUrl(local, { owner: true }), true);
a.equal(tabs.isAllowedUrl(local), false);
for (const from of ['http://127.0.0.1/', 'https://web.test/', 'data:text/html,x', 'blob:https://web.test/id', 'about:blank', 'chrome-extension://' + 'a'.repeat(32) + '/x', tabs.HOME_URL, tabs.CHAT_URL]) a.equal(tabs.isAllowedUrl(local, { from }), false, from);
a.equal(tabs.isAllowedUrl(local, { from: 'file:///tmp/scene/other.html' }), true);
a.equal(tabs.isAllowedUrl('https://web.test/', { from: local }), true);
a.equal(tabs.isAllowedUrl(tabs.CHAT_URL, { from: local }), false);
a.equal(tabs.isAllowedUrl(tabs.CHAT_URL), false);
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
  const electron = { contextBridge: { exposeInMainWorld: name => exposed.push(name) }, ipcRenderer: { sendSync: ch => { a.equal(ch, 'dot:internal-page'); return trust.senderPage({ sender, senderFrame: frame }); } } };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { require: () => electron, process: { platform: 'darwin' }, location: new URL(url) }, { filename: file });
  return exposed;
}
for (const file of preloads) for (const target of ['pages/chat.html', 'pages/settings.html', 'pages/import.html', 'pages/dashboard.html', 'pages/art.html', 'pages/image-edit.html', 'pages/downloads.html', 'pages/ghost.html', 'pages/captions.html', 'pages/notes.html', 'pages/recall.html', 'pages/resume.html', 'pages/selection.html', 'pages/lab.html', 'shell/index.html', 'shell/read-player.html', 'shell/fill.html', 'shell/site-app.html']) a.deepEqual(runPreload(file, 'file:///tmp/x/' + target), [], path.basename(file) + ': ' + target);
a.ok(runPreload(path.join(P.PAGES_DIR, 'preload-chat.js'), real).includes('dotChat'));
a.ok(runPreload(path.join(P.APP_DIR, 'preload-shell.js'), pathToFileURL(path.join(P.APP_DIR, 'shell/index.html')).href).includes('dot'));
// The session preload must not inject identity, scriptlets or any bridge into local documents.
const handlers = {}, win = {}, ipc = [];
vm.runInNewContext(fs.readFileSync(path.join(P.APP_DIR, 'preload-page.js'), 'utf8'), { window: Object.assign(win, { top: win }), location: new URL(local), addEventListener: (n, fn) => handlers[n] = fn,
  require: () => ({ ipcRenderer: { send: (...args) => ipc.push(args), sendSync: () => a.fail('file page queried an injection bridge') }, contextBridge: { executeInMainWorld: () => a.fail('file page was patched') }, webUtils: { getPathForFile: f => f.nativePath || '' } }) });
handlers.drop({ isTrusted: false, dataTransfer: { types: ['Files'], files: [{ nativePath: '/tmp/forged' }] } }); a.equal(ipc.length, 0);
handlers.drop({ isTrusted: true, dataTransfer: { types: ['Files'], files: [{ nativePath: '/tmp/owner.html' }] }, preventDefault() {}, stopImmediatePropagation() {} });
a.equal(JSON.stringify(ipc), JSON.stringify([['files:drop', ['/tmp/owner.html']]]));
a.equal(require('../blocker').verdict('https://ads.test/script.js', local, 'script', { enabled: true, exceptions: [] }, new Set(['ads.test'])), null);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-file-node-'));
try {
  require('../session').save(dir, { tabs: [{ id: 1, url: local }], activeId: 1 });
  a.ok(require('../session').load(dir).some(t => t.url === local && t.active));
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log('local files self-check ok');
