// Hidden windows, temporary local files and loopback only; no owner data or services.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { pathToFileURL } = require('node:url');
module.exports = async ({ S, check, until, sleep, tabs, loaded, P0, mainExports, invoke, shell }) => {
  const before = new Set(Object.values(tabs.listAll().spaces).flatMap(s => s.tabs.map(t => t.id)));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-file-e2e-')), active = tabs.activeId(), ids = [];
  const file = path.join(dir, 'scene space', 'index.html'), other = path.join(path.dirname(file), 'other.html'), fake = path.join(dir, 'pages/chat.html');
  const url = pathToFileURL(file).href, otherUrl = pathToFileURL(other).href;
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.mkdirSync(path.dirname(fake), { recursive: true });
  fs.writeFileSync(file, '<!doctype html><link rel="stylesheet" href="style.css"><p id="script">Waiting</p><img id="image" src="img.png"><a id="next" href="other.html">Next</a><script src="script.js"></script>');
  fs.writeFileSync(path.join(path.dirname(file), 'script.js'), 'document.getElementById("script").textContent="Local script ran";window.runs=1;');
  fs.writeFileSync(path.join(path.dirname(file), 'style.css'), '#script { color: rgb(11, 22, 33); }');
  fs.writeFileSync(path.join(path.dirname(file), 'img.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4n6b9HwAGiAKQhyt+SwAAAABJRU5ErkJggg==', 'base64'));
  fs.writeFileSync(other, '<!doctype html><p>Sibling file</p><a id="back" href="index.html">Back</a>');
  fs.writeFileSync(fake, '<!doctype html><p>Owner file with a privileged page name</p>');
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Web file boundary</title><p id="web">Web page</p>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const make = async value => { const r = await S(`dot.tabs.new(${JSON.stringify(value)})`); if (!r.ok) throw Error('File fixture tab failed: ' + r.error); ids.push(r.id); await loaded(r.id); return r.id; };
  try {
    check('local file suite stays hidden', !mainExports.windowOf(P0).win.isVisible());
    const id = await make();
    const opened = await S(`dot.nav.go(${JSON.stringify(file)})`);
    check('owner address path opens a file URL', opened.ok && opened.url === url, opened);
    check('local scene loads its script', !!await until(() => tabs.wcOf(id).executeJavaScript('document.getElementById("script")?.textContent === "Local script ran"')));
    const wc = tabs.wcOf(id);
    check('local scene loads its stylesheet', await wc.executeJavaScript('getComputedStyle(document.getElementById("script")).color === "rgb(11, 22, 33)"'));
    check('local scene loads its image', !!await until(() => wc.executeJavaScript('document.getElementById("image")?.naturalWidth === 1')));
    const prefs = wc.getLastWebPreferences();
    check('file renderer has no privileged preload and stays sandboxed', !prefs.preload && prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration);
    check('local tab has no Node and keeps the profile session', await wc.executeJavaScript('typeof require === "undefined" && typeof process === "undefined"') && wc.session === require('../spaces').of(P0).sessionFor(tabs.currentSpace()));
    check('local title falls back to file name', tabs.list().tabs.find(t => t.id === id)?.title === 'index.html');
    check('bar shows the real file and a local indicator', !!await until(() => S(`document.getElementById('cmd').value===${JSON.stringify(url)} && !document.getElementById('localFile').hidden`)));
    await wc.executeJavaScript('document.getElementById("next").click();true');
    check('local relative link opens its sibling', !!await until(() => wc.getURL() === otherUrl && !wc.isLoading()));
    await S('dot.nav.back()'); check('file back works', !!await until(() => wc.getURL() === url && !wc.isLoading()));
    await S('dot.nav.forward()'); check('file forward works', !!await until(() => wc.getURL() === otherUrl && !wc.isLoading()));
    await wc.executeJavaScript('document.getElementById("back").click();true');
    await until(() => wc.getURL() === url && !wc.isLoading());
    await wc.executeJavaScript('window.runs=9;true'); await S('dot.nav.reload()');
    check('file reload runs local scripts again', !!await until(() => wc.executeJavaScript('window.runs===1')));
    const sid = await make(fake), swc = tabs.wcOf(sid);
    check('lookalike pages/chat.html is an ordinary file with no Dot bridges', !tabs.list().tabs.find(t => t.id === sid)?.internal && await swc.executeJavaScript('!Object.keys(window).some(k=>/^dot[A-Z]|^dot$/.test(k))'));
    check('lookalike page cannot use privileged IPC', (await invoke('chat:list', swc)).error === 'forbidden');
    check('file agent navigation is refused', (await tabs.pageFor(sid).navigate(url)).error === 'blocked-url');
    // Owner file selections travel through webUtils in the shell preload; a page cannot forge this IPC sender.
    check('web sender cannot use owner file IPC', (await invoke('files:open', swc, { paths: [file] })).error === 'forbidden');
    const dropped = await invoke('files:open', shell, { paths: [file] });
    check('owner drop route opens a normal file tab', dropped.ok && dropped.ids.length === 1);
    if (dropped.ok) { ids.push(...dropped.ids); await loaded(dropped.ids[0]); check('dropped file loads its script', !!await until(() => tabs.wcOf(dropped.ids[0]).executeJavaScript('window.runs===1'))); }
    const fileMenu = require('electron').Menu.getApplicationMenu().items.find(i => i.label === 'File')?.submenu.items.find(i => i.label === 'Open file…');
    check('File menu registers the owner open dialog shortcut', fileMenu?.accelerator === 'CmdOrCtrl+O');
    const wid = await make(base), web = tabs.wcOf(wid);
    await web.executeJavaScript(`location.href=${JSON.stringify(url)};true`); await sleep(300);
    check('web content still cannot navigate to file', web.getURL().startsWith(base));
    check('web content cannot fetch file', await web.executeJavaScript(`fetch(${JSON.stringify(url)}).then(()=>false,()=>true)`));
    await web.executeJavaScript(`const f=document.createElement('iframe');f.src=${JSON.stringify(url)};document.body.append(f);true`); await sleep(300);
    check('web content cannot frame file', !web.mainFrame.frames.some(f => /^file:/i.test(f.url)));
    const count = tabs.list().tabs.length;
    await web.executeJavaScript(`window.open(${JSON.stringify(url)},'_blank');true`); await sleep(300);
    check('web content cannot open file', tabs.list().tabs.length === count);
    tabs.activate(id); await wc.executeJavaScript(`location.href=${JSON.stringify(base)};true`);
    check('file pages can link out to the web', !!await until(() => wc.getURL().startsWith(base) && !wc.isLoading()));
    await wc.executeJavaScript(`location.href=${JSON.stringify(url)};true`); await sleep(300);
    check('leaving a file does not grant web content file access', wc.getURL().startsWith(base));
    await S(`dot.nav.go(${JSON.stringify(url)})`); await until(() => wc.getURL() === url && !wc.isLoading());
    const session = require('../session'), saveDir = path.join(dir, 'session'); fs.mkdirSync(saveDir);
    session.save(saveDir, { tabs: [{ id, url }], activeId: id });
    const saved = session.load(saveDir).find(t => t.url === url);
    check('file tab survives session save and restore', saved?.active === true);
    if (saved) { tabs.close(id, { quiet: true }); const restored = tabs.create({ url: saved.url }); ids.push(restored); await loaded(restored); check('restored file tab loads its script', !!await until(() => tabs.wcOf(restored).executeJavaScript('window.runs===1'))); }
    // The real internal chat still receives its bridge after all lookalike checks.
    const chat = tabs.openInternal('chat'); ids.push(chat); await loaded(chat);
    check('real internal chat keeps its bridge', await tabs.wcOf(chat).executeJavaScript('typeof window.dotChat?.list === "function"'));
  } finally {
    for (const id of ids.reverse()) if (!before.has(id) && tabs.wcOf(id)) tabs.close(id, { quiet: true });
    tabs.activate(active); await new Promise(r => server.close(r)); fs.rmSync(dir, { recursive: true, force: true });
  }
};
