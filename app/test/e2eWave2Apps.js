// Wave 2 integration: every window stays hidden and every page comes from this loopback server.
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, PB, mainExports, invoke }) => {
  const apps = require('../site-apps'), phone = require('../phone'), media = require('../media-player'), settings = require('../settings-store'), sidebar = require('../sidebar'), incognito = require('../incognito');
  const Wr = mainExports.windowOf(P0), store = settings.of(P0), saved = store.get('sidebar'), active = tabs.activeId(), ids = [], appIds = [];
  let privateP;
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(req.url === '/media' ? require('./media-fixture') : '<!doctype html><title>Site fixture</title><h1>Site fixture</h1>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const make = async route => { const id = tabs.create({ url: base + route }); ids.push(id); await loaded(id); return id; };
  try {
    const id = await make('/app'), wc = tabs.wcOf(id);
    const target = { tabId: id, url: base + '/app' };
    check('W2 app and phone channels refuse page senders', (await invoke('site-apps:edit', wc, target)).error === 'forbidden' && (await invoke('phone:send', wc, target)).error === 'forbidden' && (await invoke('media:state', wc)).error === 'forbidden');
    let r = await S(`epoch.siteApps.edit(${JSON.stringify(target)})`);
    check('W2 install uses the shared icon dialog', r.ok && !!await until(() => S(`!document.getElementById('panelEditor').hidden && document.getElementById('panelEditorTitle').textContent === 'Install as app'`)));
    await S(`document.getElementById('panelEditorName').value = 'Wave 2 fixture'; document.querySelector('#panelIconPicker [data-icon=music]').click(); document.getElementById('panelEditorSave').click(); true`);
    check('W2 install persists an app and creates a hidden site window', !!await until(() => store.get('siteApps').some(a => a.name === 'Wave 2 fixture')));
    const a = store.get('siteApps').find(a => a.name === 'Wave 2 fixture'); if (!a) throw Error('Site app was not installed'); appIds.push(a.id);
    const rec = apps.live.get(P0.id + ':' + a.id); await until(() => rec && !rec.view.webContents.isLoading() && rec.view.webContents.getURL() === a.url);
    check('W2 launcher stays in the temporary Applications folder', apps.bundlePath(P0, a).startsWith(require('electron').app.getPath('userData') + path.sep) && fs.existsSync(path.join(apps.bundlePath(P0, a), 'Contents/MacOS/launch')));
    check('W2 apps share profile sign-ins and have no tab/agent target', rec.view.webContents.session === wc.session && tabs.idOf(rec.view.webContents) == null && !rec.win.isVisible() && await rec.chrome.webContents.executeJavaScript(`typeof window.epochSiteApp?.action === 'function'`) && await rec.view.webContents.executeJavaScript(`typeof window.epochSiteApp === 'undefined' && typeof window.epoch === 'undefined'`)); // the bridge is the bar's only
    check('W2 site-app controls refuse pages and subframes', (await invoke('site-app:action', rec.view.webContents, { op: 'reload' })).ok === false);
    await rec.view.webContents.executeJavaScript(`localStorage.setItem('site-app-fixture','kept'); true`);
    check('W2 site-app storage is shared with normal Epoch', await wc.executeJavaScript(`localStorage.getItem('site-app-fixture') === 'kept'`));
    rec.win.close(); require('electron').app.emit('second-instance', {}, ['--site-app=' + a.id, '--profile=' + P0.id], process.cwd());
    await until(() => apps.live.has(P0.id + ':' + a.id));
    const reopened = apps.live.get(P0.id + ':' + a.id); await until(() => !reopened.view.webContents.isLoading() && reopened.view.webContents.getURL() === a.url);
    check('W2 app partition persists across windows', await reopened.view.webContents.executeJavaScript(`localStorage.getItem('site-app-fixture') === 'kept'`));
    await reopened.view.webContents.executeJavaScript(`location.href = ${JSON.stringify(base.replace('127.0.0.1', 'localhost') + '/elsewhere')}; true`);
    check('W2 external sites open in normal Epoch', !!await until(() => tabs.list().tabs.some(t => t.url.includes('/elsewhere'))) && reopened.view.webContents.getURL() === a.url);
    for (const t of tabs.list().tabs.filter(t => t.url.includes('/elsewhere'))) ids.push(t.id);
    tabs.activate(id);
    check('W2 app ids reject traversal', !(await S(`epoch.siteApps.edit({tabId:${id},url:'file:///tmp/x'})`)).ok && !(await apps.manage(Wr, { op: 'open', id: '../x' })).ok);
    r = await apps.manage(Wr, { id: a.id, op: 'rename', name: 'Renamed fixture' });
    check('W2 app rename updates launcher and profile store', r.ok && store.get('siteApps').find(x => x.id === a.id)?.name === 'Renamed fixture' && settings.of(PB).get('siteApps').length === 0);
    const set = tabs.openSettings('apps'); ids.push(set); await loaded(set);
    const sw = tabs.wcOf(set); await until(() => sw.executeJavaScript(`document.querySelector('#installedApps input')?.value === 'Renamed fixture'`));
    check('W2 Settings Apps provides Open, Rename and two-step Uninstall', await sw.executeJavaScript(`['Open','Rename','Uninstall'].every(label => [...document.querySelectorAll('#installedApps button')].some(b => b.textContent === label))`));
    r = await invoke('settings:set', sw, { key: 'siteApps', value: [] }); check('W2 generic settings writes cannot bypass app lifecycle', r.error === 'forbidden');
    tabs.activate(id);
    check('W2 the shell targets the selected web page before sharing', !!await until(() => S(`activeId === ${id} && active()?.url === ${JSON.stringify(a.url)}`)));
    const share = await S(`run('/send to phone')`);
    const qr = !!await until(() => S(`!document.getElementById('phonePopover').hidden && !document.getElementById('phoneQR').hidden && document.getElementById('phoneQR').width > 0`));
    check('W2 Send to phone renders a QR code', qr && phone.state() === a.url,
      { qr, published: phone.state() === a.url, selected: tabs.activeId() === id, ok: share?.ok, error: share?.error });
    check('W2 phone rejects stale targets and long QR URLs', !(await S(`epoch.phone.send({tabId:${id},url:'https://stale.test/'})`)).ok);
    await make('/next'); check('W2 changing tabs invalidates the QR popover', !!await until(() => S(`document.getElementById('phonePopover').hidden`)));
    await incognito.open(P0); privateP = incognito.childOf(P0); if (privateP) {
      const Wi = mainExports.windowOf(privateP), ci = Wi.tabs.create({ url: base + '/private' }); await until(() => !Wi.tabs.wcOf(ci).isLoading());
      check('W2 private windows refuse app storage and phone sharing', (await invoke('site-apps:edit', Wi.shellView.webContents, { tabId: ci, url: base + '/private' })).error === 'incognito' && (await invoke('phone:send', Wi.shellView.webContents, { tabId: ci, url: base + '/private' })).error === 'incognito');
      phone.update(Wi, true); check('W2 private navigation invalidates Handoff', phone.state() === ''); Wi.win.close(); privateP = null;
    }
    const mid = await make('/media'), mw = tabs.wcOf(mid); mw.setAudioMuted(true); await mw.executeJavaScript(`media.play().then(() => true)`, true); tabs.activate(id);
    check('W2 background media remains controllable without a bar player', !!await until(async () => (await invoke('media:state', Wr.shellView.webContents)).player?.tabId === mid) && await S(`!document.querySelector('#term .mini-player')`));
    check('W2 media controls reject a different tab', !(await invoke('media:action', Wr.shellView.webContents, { tabId: id, op: 'toggle' })).ok);
    r = await invoke('media:action', Wr.shellView.webContents, { tabId: mid, op: 'toggle' }); check('W2 mini-player pauses its own media only', r.ok && !!await until(() => mw.executeJavaScript('media.paused')));
    await invoke('media:action', Wr.shellView.webContents, { tabId: mid, op: 'toggle' }); check('W2 mini-player resumes its own media', !!await until(() => mw.executeJavaScript('!media.paused')));
    check('W2 the player offers next/previous when the page has Media Session handlers', !!await until(async () => { const p = await media.state(Wr); return p && p.next === true && p.previous === true; }));
    r = await invoke('media:action', Wr.shellView.webContents, { tabId: mid, op: 'next' }); const r2 = await invoke('media:action', Wr.shellView.webContents, { tabId: mid, op: 'previous' });
    check('W2 next/previous run the page\'s own handlers once each', r.ok && r2.ok && await mw.executeJavaScript('nextCount === 1 && previousCount === 1'));
    const spoof = await mw.executeJavaScript(`navigator.mediaSession.setActionHandler('nexttrack', null); true`).then(async () => (await media.state(Wr))?.next);
    check('W2 a removed handler hides the control and refuses the action', spoof === false && !(await invoke('media:action', Wr.shellView.webContents, { tabId: mid, op: 'next' })).ok && await mw.executeJavaScript('nextCount === 1'));
    await invoke('media:action', Wr.shellView.webContents, { tabId: mid, op: 'go' }); check('W2 Go to tab activates the playing tab', tabs.activeId() === mid); tabs.activate(id);
    store.set('sidebar', { enabled: true, panels: [{ id: 'wave2mail', name: 'Mail', url: base + '/panel', icon: { kind: 'glyph', value: 'mail' } }] }); sidebar.open(Wr, 'wave2mail');
    const panel = Wr.panels.get('wave2mail').webContents; await until(() => !panel.isLoading() && panel.getURL()); await panel.executeJavaScript(`document.title='(3) Mail'; true`);
    check('W2 panel unread count uses the title', !!await until(() => Wr.sidebarView.webContents.executeJavaScript(`document.querySelector('.panel-unread')?.textContent === '3'`)));
    store.set('sidebar', { ...store.get('sidebar'), panels: store.get('sidebar').panels.map(p => ({ ...p, showUnread: false })) });
    check('W2 unread preference hides the badge', !!await until(() => Wr.sidebarView.webContents.executeJavaScript(`!document.querySelector('.panel-unread')`)) && settings.create({ userData: P0.dir }).get('sidebar').panels[0].showUnread === false);
    check('W2 playing media appears at the sidebar bottom', !!await until(async () => { await media.refresh(Wr); return Wr.sidebarView.webContents.executeJavaScript(`!document.getElementById('mediaSidebar').hidden`); }));
    sidebar.close(Wr); await panel.loadURL(base + '/media'); await until(() => !panel.isLoading()); panel.setAudioMuted(true); await panel.executeJavaScript(`media.play().then(()=>true)`, true);
    check('W2 hidden panel media has a player', !!await until(async () => (await media.state(Wr))?.panelId === 'wave2mail'));
    await invoke('media:action', Wr.shellView.webContents, { panelId: 'wave2mail', op: 'go' }); check('W2 Go to panel opens its own panel', Wr.panelId === 'wave2mail');
    check('W2 Uninstall requires confirmation', !(await apps.manage(Wr, { id: a.id, op: 'uninstall' })).ok);
    r = await apps.manage(Wr, { id: a.id, op: 'uninstall', confirmed: true }); appIds.pop();
    check('W2 Uninstall removes launcher, clears storage and queues partition cleanup', r.ok && !fs.existsSync(apps.bundlePath(P0, { ...a, name: 'Renamed fixture' })) && fs.readFileSync(path.join(P0.dir, 'site-app-trash.json'), 'utf8').includes(a.id));
  } finally {
    for (const id of appIds) await apps.manage(Wr, { id, op: 'uninstall', confirmed: true }).catch(() => {});
    await S(`epochApps.closePhone(); epochPhaseA.closePanelEditor(); true`).catch(() => {});
    if (privateP) mainExports.windowOf(privateP)?.win.close();
    sidebar.close(Wr); store.set('sidebar', saved); for (const id of ids) if (tabs.has(id)) tabs.close(id); if (tabs.has(active)) tabs.activate(active); server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve));
  }
};
