// Hidden Electron checks. The fixture is local; every file action is an injected fake.
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
module.exports = async ({ check, until, tabs, W, loaded, P0, S, invoke, mainExports }) => {
  const ipc = require('../downloads-ipc'), downloads = require('../downloads'), incognito = require('../incognito');
  const previous = tabs.activeId(), calls = [], streams = new Set(), timers = new Set();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const server = http.createServer((req, res) => {
    if (req.url === '/') return res.end('<!doctype html><title>Download fixture</title><a href="/file">Download report</a>');
    const total = 4 * 1024 * 1024; let sent = 0;
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="w6-report.txt"', 'content-length': total });
    const timer = setInterval(() => { const size = Math.min(32768, total - sent); res.write(Buffer.alloc(size, 65)); sent += size; if (sent === total) { clearInterval(timer); timers.delete(timer); res.end(); } }, 40);
    timers.add(timer); res.on('close', () => { clearInterval(timer); timers.delete(timer); });
  });
  server.on('connection', s => { streams.add(s); s.on('close', () => streams.delete(s)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  let web, all, Pi, IW, secondWindow;
  const inst = downloads.of(P0), initial = new Set(inst.list().map(d => d.id)), files = [];
  ipc._setDeps({ shell: { openPath: async file => { calls.push(['open', file]); return ''; }, showItemInFolder: file => calls.push(['reveal', file]) }, drag: file => calls.push(['drag', file]) });
  const shell = mainExports.windowOf(P0).shellView.webContents;
  const confirm = async (run, choice = 'save') => {
    check('W6 Downloads bar asks before saving', !!await until(() => run("!document.getElementById('prompt').hidden && document.getElementById('promptText').textContent.includes('w6-report.txt')")));
    await sleep(600); await run(`document.querySelector('#prompt [data-choice=${choice}]').click();true`);
    await until(() => run("document.getElementById('prompt').hidden"));
  };
  try {
    await until(() => S('!!window.epochDownloadsPanel'));
    check('Download progress leaves completed rows attached', await S(`(() => {
      const list = document.createElement('ol');
      const done = { id: 1, filename: 'saved.txt', state: 'completed', at: Date.now() };
      const live = { id: 2, filename: 'active.txt', state: 'progressing', received: 1, total: 10 };
      const render = items => EpochDownloadsRows.render(list, items, {}, () => {});
      render([live, done]);
      const saved = list.lastElementChild, current = list.firstElementChild, progress = list.querySelector('progress');
      const pause = current.querySelector('[data-action=pause]');
      const observer = new MutationObserver(() => {});
      observer.observe(list, { childList: true });
      render([{ ...live, received: 5 }, { ...done, at: done.at - 60000 }]);
      const removed = observer.takeRecords().flatMap(record => [...record.removedNodes]);
      observer.disconnect();
      return list.lastElementChild === saved && !removed.length && saved.textContent.includes('1 min ago') && list.firstElementChild === current &&
        progress === list.querySelector('progress') && progress.value === 50 && pause === current.querySelector('[data-action=pause]');
    })()`));
    web = tabs.create({ url: base + '/' }); await loaded(web);
    for (const ch of ['list', 'acknowledge', 'open', 'reveal', 'pause', 'resume', 'retry', 'remove', 'clear', 'folder', 'show-all', 'drag']) check('W6 Downloads refuses web sender ' + ch, (await invoke('downloads:' + ch, W(web), { id: 1 })).error === 'forbidden');
    W(web).downloadURL(base + '/file?token=synthetic'); await confirm(S);
    const active = await until(() => inst.list().find(d => !initial.has(d.id) && d.state === 'progressing')); const id = active.id;
    check('W6 Downloads button and ring track progress', !!await until(() => S("!document.getElementById('dl').hidden && !document.querySelector('.downloads-ring').hidden && +document.querySelector('.downloads-ring').getAttribute('aria-valuenow') > 0")));
    await invoke('downloads:pause', shell, { id });
    const openSecond = async () => {
      const before = new Set(mainExports.windowsOf(P0));
      mainExports.newWindow(P0, m => m.create({ url: 'about:blank' }));
      secondWindow = mainExports.windowsOf(P0).find(W => !before.has(W));
      if (!secondWindow) throw Error('Second downloads window missing');
      await secondWindow.shellReady;
      await until(() => secondWindow.shellView.webContents.executeJavaScript('!!window.epochDownloadsPanel'));
    };
    const secondState = () => secondWindow.shellView.webContents.executeJavaScript("document.getElementById('dl').dataset.downloadState");
    const closeSecond = async () => {
      const closed = new Promise(resolve => secondWindow.win.once('closed', resolve));
      secondWindow.win.close(); await closed; secondWindow = null;
    };
    await openSecond();
    check('W10 Downloads a new window inherits unseen activity', !!await until(async () => await secondState() === 'attention'));
    await invoke('shortcuts:run', shell, { id: '/downloads' });
    check('W10 Downloads opening in A acknowledges B', !!await until(async () => await secondState() === 'recent'));
    const deadline = inst.attention().recentUntil;
    await closeSecond(); await openSecond();
    check('W10 Downloads recreated window keeps Recent and its absolute deadline', !!await until(async () => await secondState() === 'recent') && inst.attention().recentUntil === deadline);
    await closeSecond();
    check('W6 Downloads shortcut opens its panel', !!await until(() => S("!document.getElementById('downloadsPanel').hidden")));
    check('W6 Downloads panel lists the active file', !!await until(() => S(`!!document.querySelector('#downloadsPanel [data-id="${id}"] progress')`)));
    await invoke('downloads:pause', shell, { id }); check('W6 Downloads pauses', inst.list().find(d => d.id === id).state === 'paused');
    await S(`document.querySelector('#downloadsPanel [data-id="${id}"] [data-action=resume]')?.focus();true`);
    await invoke('downloads:resume', shell, { id });
    check('348 resume puts keyboard focus on Pause for the same file', !!await until(() => S(`document.activeElement?.dataset.action==='pause' && document.activeElement.closest('.download-row').dataset.id==='${id}'`), 2000));
    await until(() => inst.list().find(d => d.id === id)?.state === 'completed', 15000); files.push(inst.done(id).file);
    await until(() => S(`!!document.querySelector('#downloadsPanel [data-id="${id}"] [data-action=reveal]')`));
    await S(`document.querySelector('#downloadsPanel [data-id="${id}"]').focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));true`);
    check('W6 Downloads Open reaches injected fake', !!await until(() => calls.some(c => c[0] === 'open' && c[1] === files[0])));
    await S(`document.querySelector('#downloadsPanel [data-id="${id}"] [data-action=reveal]').click();true`);
    check('348 Show in folder uses the platform file manager', !!await until(() => calls.some(c => c[0] === 'reveal' && c[1] === files[0])) &&
      await S(`document.querySelector('#downloadsPanel [data-id="${id}"] [data-action=reveal]').title==='Show in folder'`));
    await invoke('downloads:drag', shell, { id }); check('W6 Downloads drag reaches injected fake', calls.at(-1)[0] === 'drag');
    await S("document.querySelector('#downloadsPanel [data-action=showAll]').click();true");
    all = tabs.activeId(); await loaded(all); const page = W(all), run = js => page.executeJavaScript(js);
    check('W6 Downloads refuses internal subframes', !tabs.isInternalSender({ sender: page, senderFrame: { url: page.getURL() } }, 'downloads'));
    check('W6 Downloads Show all opens epoch://downloads', tabs.list().tabs.some(t => t.id === all && t.internal === 'downloads'));
    await until(() => run('!!document.querySelector(".download-row")'));
    check('348 downloads page has the same accessible file action', await run(`document.querySelector('[data-id="${id}"] [data-action=reveal]')?.getAttribute('aria-label')==='Show in folder'`));
    await run("document.getElementById('downloadSearch').value='no-such-file';document.getElementById('downloadSearch').dispatchEvent(new Event('input'));true");
    check('W6 Downloads page filters by name', await run("!document.getElementById('downloadsEmpty').hidden && !document.querySelector('.download-group:not([hidden])')"));
    await run("document.getElementById('downloadSearch').value='127.0.0.1';document.getElementById('downloadSearch').dispatchEvent(new Event('input'));true");
    check('W6 Downloads page filters by site', await run("!!document.querySelector('.download-group:not([hidden]) .download-row')"));
    await run(`document.querySelector('[data-id="${id}"]').focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Backspace',bubbles:true}));true`);
    check('W6 Downloads keyboard removes a finished row only', !!await until(() => !inst.list().some(d => d.id === id)) && fs.existsSync(files[0]));
    tabs.activate(web); W(web).downloadURL(base + '/file?cancel'); await confirm(S); const cancel = inst.list()[0].id;
    await invoke('downloads:cancel', shell, { id: cancel }); await until(() => inst.list().find(d => d.id === cancel)?.state === 'cancelled');
    check('W6 Downloads Retry is session-only and asks again', (await invoke('downloads:retry', shell, { id: cancel })).ok); await confirm(S, 'cancel');
    tabs.activate(all);
    const rename = fs.renameSync, savedFile = path.join(P0.dir,'downloads.json');
    const beforeClear = fs.readFileSync(savedFile,'utf8');
    try {
      fs.renameSync = (src,dst) => {
        if (dst === savedFile) throw Error('fixture failed write');
        return rename(src,dst);
      };
      await run("document.getElementById('downloadsClear').click();true");
      check('374 Downloads keeps the finished rows and shows the failed Clear',
        !!await until(()=>run("document.getElementById('downloadsStatus').textContent.includes('Could not save') && !!document.querySelector('.download-row')")) &&
        inst.list().some(d=>d.id===cancel) && fs.readFileSync(savedFile,'utf8')===beforeClear);
    } finally { fs.renameSync = rename; }
    await run("document.getElementById('downloadsClear').click();true");
    check('W6 Downloads Clear removes finished rows without deleting files', !!await until(() => inst.list().length === 0) && fs.existsSync(files[0]));
    check('374 successful retry dismisses the failed Clear', !!await until(()=>run("!document.getElementById('downloadsStatus').textContent && !document.querySelector('.download-row')")));
    await S('epochDownloadsPanel.hide()');
    const disk = fs.readFileSync(path.join(P0.dir, 'downloads.json'), 'utf8');
    await invoke('incognito:open', shell, {}); Pi = await until(() => incognito.childOf(P0)); IW = mainExports.windowOf(Pi); await IW.shellReady;
    check('W6 Downloads private window stays hidden', !IW.win.isVisible());
    const privateTabs = IW.tabs, privateId = privateTabs.create({ url: base + '/' });
    await until(() => !privateTabs.wcOf(privateId).isLoading() && privateTabs.wcOf(privateId).getURL() === base + '/');
    const I = js => IW.shellView.webContents.executeJavaScript(js);
    privateTabs.wcOf(privateId).downloadURL(base + '/file?private'); await confirm(I);
    await until(() => downloads.of(Pi).list().length > 0);
    check('W6 Downloads private metadata never changes parent disk', fs.readFileSync(path.join(P0.dir, 'downloads.json'), 'utf8') === disk);
    // §447: a download still running there would be lost, so closing asks; "Close" lets it go
    const { dialog } = require('electron'), ask = dialog.showMessageBoxSync, asked = [];
    dialog.showMessageBoxSync = (...a) => { asked.push(a.at(-1).message); return 0; };
    try { const gone = new Promise(resolve => IW.win.once('closed', resolve)); IW.win.close(); await gone; IW = null; }
    finally { dialog.showMessageBoxSync = ask; }
    check('W6 Downloads closing the private window asks about its running download', asked.length === 1 && asked[0] === 'Close and cancel 1 download?', asked);
    await until(() => !incognito.childOf(P0));
    check('W6 Downloads private list vanishes on close', !fs.existsSync(path.join(P0.dir, 'downloads-staging-incognito', Pi.id)));
  } finally {
    for (const d of inst.list()) if (!initial.has(d.id)) { inst.cancel(d.id); const file = inst.file(d.id); if (file && !files.includes(file)) files.push(file); inst.remove(d.id); }
    if (secondWindow && !secondWindow.win.isDestroyed()) secondWindow.win.close();
    ipc._setDeps(null); if (IW && !IW.win.isDestroyed()) IW.win.close();
    for (const id of [web, all]) if (id && tabs.has(id)) tabs.close(id);
    if (tabs.has(previous)) tabs.activate(previous);
    await S('window.epochDownloadsPanel?.hide();true').catch(() => {});
    for (const timer of timers) clearInterval(timer); for (const stream of streams) stream.destroy(); await new Promise(resolve => server.close(resolve));
    for (const file of files) fs.rmSync(file, { force: true });
  }
};
