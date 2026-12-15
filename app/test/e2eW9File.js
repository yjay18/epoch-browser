// Hidden windows, temporary local files and loopback only; no owner data or services.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { pathToFileURL } = require('node:url');
module.exports = async ({ S, check, until, sleep, tabs, loaded, P0, mainExports, invoke, shell }) => {
  const before = new Set(Object.values(tabs.listAll().spaces).flatMap(s => s.tabs.map(t => t.id)));
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-file-e2e-'))), active = tabs.activeId(), ids = [];
  const file = path.join(dir, 'scene space', 'index.html'), other = path.join(path.dirname(file), 'other.html'), fake = path.join(dir, 'pages/chat.html');
  const url = pathToFileURL(file).href, otherUrl = pathToFileURL(other).href;
  const outside = path.join(dir, 'outside', 'secret.json'), escape = path.join(path.dirname(file), 'escape.json');
  fs.mkdirSync(path.dirname(outside), { recursive: true }); fs.writeFileSync(outside, '{"outside":true}');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.mkdirSync(path.dirname(fake), { recursive: true });
  fs.writeFileSync(file, '<!doctype html><link rel="stylesheet" href="style.css"><p id="script">Waiting</p><img id="image" src="img.png"><a id="next" href="other.html">Next</a><script src="script.js"></script>');
  fs.writeFileSync(path.join(path.dirname(file), 'script.js'), 'document.getElementById("script").textContent="Local script ran";window.runs=1;');
  fs.writeFileSync(path.join(path.dirname(file), 'style.css'), '#script { color: rgb(11, 22, 33); }');
  fs.writeFileSync(path.join(path.dirname(file), 'img.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4n6b9HwAGiAKQhyt+SwAAAABJRU5ErkJggg==', 'base64'));
  fs.writeFileSync(path.join(path.dirname(file), 'data.json'), '{"inside":true}');
  fs.writeFileSync(path.join(path.dirname(file), 'module.mjs'), 'export const value = 42;');
  fs.symlinkSync(outside, escape);
  fs.writeFileSync(path.join(path.dirname(file), 'confinement.js'), `
    const refused = url => fetch(url).then(r => !r.ok, () => true);
    window.confinement = Promise.all([
      refused('file:///etc/hosts'), refused(${JSON.stringify(pathToFileURL(outside).href)}), refused('./escape.json'),
      fetch('./data.json').then(r => r.json()).then(v => v.inside === true),
      import('./module.mjs').then(m => m.value === 42)
    ]).catch(() => [false]);
  `);
  fs.appendFileSync(file, '<script src="confinement.js"></script>');
  fs.writeFileSync(other, '<!doctype html><p>Sibling file</p><a id="back" href="index.html">Back</a>');
  fs.writeFileSync(fake, '<!doctype html><p>Owner file with a privileged page name</p>');
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Web file boundary</title><p id="web">Web page</p>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const make = async value => { const r = await S(`epoch.tabs.new(${JSON.stringify(value)})`); if (!r.ok) throw Error('File fixture tab failed: ' + r.error); ids.push(r.id); await loaded(r.id); return r.id; };
  const click = async (wc, selector) => {
    const point = await wc.executeJavaScript(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
  };
  const historyOf = id => { const wc = tabs.wcOf(id), h = wc.navigationHistory; return { url: wc.getURL(), entries: h.getAllEntries().map(e => e.url), index: h.getActiveIndex(), back: h.canGoBack(), forward: h.canGoForward() }; };
  try {
    check('local file suite stays hidden', !mainExports.windowOf(P0).win.isVisible());
    const home = await make();
    const opened = await S(`epoch.nav.go(${JSON.stringify(file)})`);
    check('owner address path opens a file URL', opened.ok && opened.url === url, opened);
    const id = tabs.activeId(); ids.push(id); await loaded(id);
    // §160: a new tab is an ordinary tab, so the file opens in it; the space's own Home stays
    await S('document.getElementById("cmd").blur();renderNav();true'); // the new tab focused the bar; a typed address would have left it
    check('local file navigation leaves Home intact', id === home && tabs.list().tabs.some(t => t.homeItem && t.isHome) && !tabs.list().tabs.find(t => t.id === id)?.isHome, { id, home, tabs: tabs.list().tabs.map(t => [t.id, t.isHome, !!t.homeItem, t.url]) });
    check('local scene loads its script', !!await until(() => tabs.wcOf(id).executeJavaScript('document.getElementById("script")?.textContent === "Local script ran"')));
    let wc = tabs.wcOf(id);
    const localSession = wc.session;
    check('local scene loads its stylesheet', await wc.executeJavaScript('getComputedStyle(document.getElementById("script")).color === "rgb(11, 22, 33)"'));
    check('local scene loads its image', !!await until(() => wc.executeJavaScript('document.getElementById("image")?.naturalWidth === 1')));
    const prefs = wc.getLastWebPreferences();
    check('file renderer has no privileged preload and stays sandboxed', !prefs.preload && prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration);
    check('local tab has no Node and uses a separate confined session', await wc.executeJavaScript('typeof require === "undefined" && typeof process === "undefined"') && wc.session !== require('../spaces').of(P0).sessionFor(tabs.currentSpace()) && wc.session !== require('electron').session.defaultSession && require('../local-file-session').isSession(wc.session));
    check('local files partition has no session preloads or extensions', wc.session.getPreloadScripts().length === 0 && wc.session.extensions.getAllExtensions().length === 0);
    const confined = await wc.executeJavaScript('window.confinement');
    check('local handler blocks hosts, sibling directory and symlink escape while JSON and ES module work', confined?.length === 5 && confined.every(Boolean), confined);
    check('local title falls back to file name', tabs.list().tabs.find(t => t.id === id)?.title === 'index.html');
    check('bar shows the real file and a local indicator', !!await until(() => S(`document.getElementById('cmd').value===${JSON.stringify(url)} && !document.getElementById('localFile').hidden`)), await S(`({cmd:document.getElementById('cmd').value,hidden:document.getElementById('localFile').hidden,focus:document.activeElement?.id,active:typeof active==='function'?active():null,activeId:typeof activeId!=='undefined'?activeId:null,shown:typeof shown!=='undefined'?shown:null})`));
    // Native activation keeps Chromium's history intervention from skipping a scripted redirect's source entry.
    await click(wc, '#next');
    check('local relative link opens its sibling', !!await until(() => wc.getURL() === otherUrl && !wc.isLoading()));
    const beforeBack = historyOf(id);
    await S('epoch.nav.back()'); check('file back works', !!await until(() => tabs.wcOf(id).getURL() === url && !tabs.wcOf(id).isLoading()), { before: beforeBack, after: historyOf(id) });
    await S('epoch.nav.forward()'); check('file forward works', !!await until(() => tabs.wcOf(id).getURL() === otherUrl && !tabs.wcOf(id).isLoading()), historyOf(id));
    wc = tabs.wcOf(id);
    await click(wc, '#back');
    await until(() => wc.getURL() === url && !wc.isLoading());
    await wc.executeJavaScript('window.runs=9;true'); await S('epoch.nav.reload()');
    check('file reload runs local scripts again', !!await until(() => wc.executeJavaScript('window.runs===1')));
    const isolated = await make(outside);
    check('another owner tab has a separate local partition and grants', tabs.wcOf(isolated).session !== wc.session && await wc.executeJavaScript(`fetch(${JSON.stringify(pathToFileURL(outside).href)}).then(r=>!r.ok,()=>true)`));
    const sid = await make(fake), swc = tabs.wcOf(sid);
    check('lookalike pages/chat.html is an ordinary file with no Epoch bridges', !tabs.list().tabs.find(t => t.id === sid)?.internal && await swc.executeJavaScript('!Object.keys(window).some(k=>/^(?:epoch|dot)[A-Z]|^(?:epoch|dot)$/.test(k))'));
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
    check('file pages can link out to the web in the profile session', !!await until(() => tabs.wcOf(id).getURL().startsWith(base) && !tabs.wcOf(id).isLoading()));
    wc = tabs.wcOf(id);
    check('web exit drops the local partition', wc.session === require('../spaces').of(P0).sessionFor(tabs.currentSpace()));
    await S('epoch.nav.back()');
    check('Back from web restores the file and its confined session', !!await until(() => tabs.wcOf(id).getURL() === url && !tabs.wcOf(id).isLoading()) && tabs.wcOf(id).session === localSession, historyOf(id));
    await S('epoch.nav.forward()');
    check('Forward from file restores the web profile session', !!await until(() => tabs.wcOf(id).getURL().startsWith(base) && !tabs.wcOf(id).isLoading()) && tabs.wcOf(id).session === require('../spaces').of(P0).sessionFor(tabs.currentSpace()), historyOf(id));
    wc = tabs.wcOf(id);
    await wc.executeJavaScript(`location.href=${JSON.stringify(url)};true`); await sleep(300);
    check('leaving a file does not grant web content file access', wc.getURL().startsWith(base));
    await S(`epoch.nav.go(${JSON.stringify(url)})`); await until(() => tabs.wcOf(id).getURL() === url && !tabs.wcOf(id).isLoading()); wc = tabs.wcOf(id);
    const session = require('../session'), saveDir = path.join(dir, 'session'); fs.mkdirSync(saveDir);
    const savedTab = Object.values(tabs.sessionSnapshot().spaces).flatMap(s => s.tabs).find(t => t.id === id);
    session.save(saveDir, { tabs: [savedTab], activeId: id });
    const saved = session.load(saveDir).find(t => t.url === url);
    check('file tab survives session save and restore', saved?.active === true);
    if (saved) { tabs.close(id, { quiet: true }); const restored = tabs.create({ url: saved.url, owner: false, fileRoots: require('../local-file-session').restoreRoots(saved.fileRoots, saved.url) }); ids.push(restored); await loaded(restored); check('restored file tab loads its script', !!await until(() => tabs.wcOf(restored).executeJavaScript('window.runs===1'))); }
    // The real internal chat still receives its bridge after all lookalike checks.
    const chat = tabs.openInternal('chat'); ids.push(chat); await loaded(chat);
    check('real internal chat keeps its bridge', await tabs.wcOf(chat).executeJavaScript('typeof window.epochChat?.list === "function"'));
  } finally {
    for (const id of ids.reverse()) if (!before.has(id) && tabs.wcOf(id)) tabs.close(id, { quiet: true });
    tabs.activate(active); await new Promise(r => server.close(r)); fs.rmSync(dir, { recursive: true, force: true });
  }
};
