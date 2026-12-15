// Integrator-only: hidden windows, a fresh temporary profile and loopback pages.
'use strict';
module.exports = async ({ check, until, P0, tabs, mainExports, invoke }) => {
  const { webContents } = require('electron'), profiles = require('../profiles'), memory = require('../w6-memory'), sidebar = require('../sidebar'), settings = require('../settings-store'), navigation = require('../navigation');
  const server = require('node:http').createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Memory fixture</title><main>A local page with no fields or media.</main>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port, previous = tabs.activeId(); let P;
  const ids = () => webContents.getAllWebContents().map(wc => wc.id).sort((a, b) => a - b).join(',');
  try {
    const before = new Set(webContents.getAllWebContents().map(wc => wc.id)), made = await profiles.create({ name: 'Memory fixture' }); P = profiles.get(made.id); await profiles.open(P.id);
    const W = mainExports.windowOf(P), m = W.tabs, shell = W.shellView.webContents, S = js => shell.executeJavaScript(js, true);
    await W.shellReady;
    await until(() => m.list().tabs.length === 1 && m.list().tabs[0].isHome && !m.wcOf(m.activeId()).isLoading());
    const expected = [shell.id, m.wcOf(m.activeId()).id].sort((a, b) => a - b), fresh = webContents.getAllWebContents().filter(wc => !before.has(wc.id)).map(wc => wc.id).sort((a, b) => a - b);
    check('W6 Mem fresh profile has exactly Bar and Home WebContents', JSON.stringify(expected) === JSON.stringify(fresh) && !W.win.isVisible() && !W.dock && !W.ghostView && !W.tabRail && !W.panels?.size, { expected, fresh });
    memory._setDelays({ chat: 25, panel: 25 }, P);
    const initial = ids();
    await S('epoch.chat.open()'); await until(() => W.dock && !W.dock.webContents.isLoading() && W.dock.webContents.getURL().includes('chat.html'));
    await S('epoch.chat.toggle()'); await until(async () => { await memory.tick(); return !W.dock; });
    await until(() => ids() === initial, 3000); // a released view's WebContents closes asynchronously
    check('W6 Mem chat close and idle release return to the initial set', ids() === initial, { initial, now: ids(), urls: webContents.getAllWebContents().map(wc => wc.id + ' ' + wc.getType() + ' ' + (wc.isDestroyed() ? 'destroyed' : wc.getURL().replace(/^file:.*\/app\//, '')).slice(0, 80)) });
    const page = m.create({ url: base + '/page' }); await until(() => !m.wcOf(page).isLoading() && m.wcOf(page).getURL() === base + '/page');
    const overlayStart = ids(); navigation.peekLink(m, base + '/preview'); await until(() => navigation.state(W).peek?.view.webContents.getURL() === base + '/preview'); navigation.close(W);
    await until(() => !W.navigationView && ids() === overlayStart);
    check('W6 Mem closing a native overlay returns to the same WebContents set', ids() === overlayStart);
    const store = settings.of(P), panel = { id: 'mail', name: 'Mail', url: base + '/panel', showUnread: false };
    store.set('sidebar', { enabled: true, panels: [panel] }); await invoke('sidebar:open', shell, { id: panel.id });
    await until(() => W.panels?.get(panel.id)?.webContents.getURL() === panel.url && !W.panels.get(panel.id).webContents.isLoading());
    const original = W.panels.get(panel.id).webContents; await original.loadURL(base + '/last'); await invoke('sidebar:close', shell);
    await until(async () => { await memory.tick(); return !W.panels.has(panel.id); });
    check('W6 Mem hidden side panel releases its WebContents after the injected grace period', original.isDestroyed());
    await invoke('sidebar:open', shell, { id: panel.id }); await until(() => W.panels.get(panel.id).webContents.getURL() === base + '/last');
    check('W6 Mem sleeping side panel reopens at its remembered URL', W.panels.get(panel.id).webContents !== original);
    store.set('sidebar', { enabled: true, panels: [{ ...panel, keepRunning: true }] }); await invoke('sidebar:close', shell); await new Promise(resolve => setTimeout(resolve, 60)); await memory.tick();
    check('W6 Mem Keep running retains a hidden panel', W.panels.has(panel.id) && !W.panels.get(panel.id).webContents.isDestroyed());
    await invoke('tasks:open', shell); await until(() => S("!!window.EpochMemoryUI && document.querySelectorAll('.memory-table tbody').length >= 2"));
    const result = await invoke('tasks:list', shell), wanted = ['Bar', 'Side panel: Mail', 'Tab: Memory fixture'];
    check('W6 Mem task manager lists Bar, Side panel and Tab with MB values', wanted.every(title => result.items.some(r => r.title === title && Number.isFinite(r.memory))) && result.items.some(r => r.title === 'Epoch' && !r.canEnd));
    check('W6 Mem task manager total counts each OS process once', result.items.reduce((n, r) => n + r.memory, 0) === result.total && new Set(result.items.map(r => r.pid)).size === result.items.length);
    check('W6 Mem task manager renders groups and total', await S("!!document.getElementById('taskTotal') && [...document.querySelectorAll('.memory-group')].some(r=>r.textContent.includes('Epoch'))"));
    check('W6 Mem web pages cannot list or sleep processes', (await invoke('tasks:list', m.wcOf(page))).error === 'forbidden' && (await invoke('tasks:end', m.wcOf(page), { id: result.items[0].id })).error === 'forbidden');
    const child = await require('electron').ipcMain._invokeHandlers.get('tasks:list')({ sender: shell, senderFrame: { url: shell.getURL() } }, {});
    check('W6 Mem child frames cannot list processes', child.error === 'forbidden');
    const home = m.resourceTabs().find(t => t.homeItem), own = memory.owners(P, [], [m], []);
    const fixed = own.find(t => t.id === 'tab:' + home?.id);
    check('344 the fixed Home never offers Close tab', !!fixed && !fixed.action && !fixed.end &&
      !(await invoke('tasks:end', shell, { id: fixed.id })).ok && m.has(home.id));
    const row = result.items.find(t => t.id === 'tab:' + page);
    check('344 an individual tab says Close tab and closes only that tab', row?.action === 'Close tab' && row.canEnd &&
      (await invoke('tasks:end', shell, { id: row.id })).ok && !!await until(() => !m.has(page)) && m.has(home.id) &&
      m.list().tabs.some(t => t.id === m.activeId() && t.internal === 'tasks'));
  } finally {
    memory._setDelays(null); if (P) await profiles.remove(P.id); if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
};
