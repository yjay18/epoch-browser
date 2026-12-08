// Hidden settings and real workspace files, only in the harness's temporary profile tree.
'use strict';
module.exports = async ({ check, until, loaded, mainExports, invoke }) => {
  const fs = require('node:fs'), path = require('node:path'), profiles = require('../profiles'), { shell, ipcMain } = require('electron');
  const original = { openExternal: shell.openExternal, showItemInFolder: shell.showItemInFolder }, fetch = globalThis.fetch;
  let P, fixture;
  shell.openExternal = async () => {}; shell.showItemInFolder = () => {};
  globalThis.fetch = async () => { throw Error('No network in Lab cleanup tests'); };
  try {
    const made = await profiles.create({ name: 'Lab cleanup' }); P = profiles.get(made.id); await profiles.open(P.id);
    const W = mainExports.windowOf(P), tabs = W.tabs; await W.shellReady;
    fixture = require('./w7-labclean-fixture')(P);
    const tab = tabs.openSettings(); await loaded(tab); const wc = tabs.wcOf(tab), I = js => wc.executeJavaScript(js, true);
    await until(() => I("document.querySelectorAll('#labWorkspaces > li').length===2"));
    await I("openSettingsSection('lab');true");
    check('W7 Lab cleanup settings list shows two workspaces', await I("!document.getElementById('s-lab').hidden && document.querySelectorAll('#labWorkspaces > li').length===2"));
    check('W7 Lab cleanup in-use row names its widget and has no Delete', await I(`(()=>{const row=document.querySelector('[data-workspace="${fixture.used}"]');return row.textContent.includes('Daily totals')&&!row.querySelector('button');})()`));
    const denied = await invoke('lab-workspaces:delete', wc, { name: fixture.used, confirmed: true });
    check('W7 Lab cleanup refuses deleting an in-use workspace', !denied.ok && fs.existsSync(path.join(P.dir, 'Workspaces', fixture.used)));
    await I(`document.querySelector('[data-workspace="${fixture.unused}"] button').click();true`);
    check('W7 Lab cleanup Delete opens inline confirmation at Cancel', await I("!document.querySelector('#labWorkspaces .confirm').hidden && document.activeElement.textContent==='Cancel'"));
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await until(() => I("document.querySelector('#labWorkspaces .confirm').hidden"));
    check('W7 Lab cleanup Escape cancels without deleting', fs.existsSync(path.join(P.dir, 'Workspaces', fixture.unused)));
    await I(`document.querySelector('[data-workspace="${fixture.unused}"] button').focus();true`);
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' }); wc.sendInputEvent({ type: 'char', keyCode: '\r' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
    await until(() => I("!document.querySelector('#labWorkspaces .confirm').hidden"));
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
    await until(() => I("document.activeElement.textContent==='Delete now'"));
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' }); wc.sendInputEvent({ type: 'char', keyCode: '\r' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
    await until(() => !fs.existsSync(path.join(P.dir, 'Workspaces', fixture.unused)));
    await until(() => I("document.querySelectorAll('#labWorkspaces > li').length===1"));
    check('W7 Lab cleanup confirmed Delete removes its folder and row', !fs.existsSync(path.join(P.dir, 'Workspaces', fixture.unused)));
    check('W7 Lab cleanup shell cannot list workspaces', (await invoke('lab-workspaces:list', W.shellView.webContents, {})).error === 'forbidden');
    const child = await ipcMain._invokeHandlers.get('lab-workspaces:list')({ sender: wc, senderFrame: { url: wc.getURL() } }, {});
    check('W7 Lab cleanup child frames cannot list workspaces', child.error === 'forbidden');
    check('W7 Lab cleanup rejects path escapes and extra fields', !(await invoke('lab-workspaces:delete', wc, { name: '../escape', confirmed: true })).ok && !(await invoke('lab-workspaces:list', wc, { profile: P.id })).ok);
    const web = tabs.create({ url: 'about:blank' }); await loaded(web);
    check('W7 Lab cleanup web pages cannot list or delete workspaces', (await invoke('lab-workspaces:list', tabs.wcOf(web), {})).error === 'forbidden' && (await invoke('lab-workspaces:delete', tabs.wcOf(web), { name: fixture.used, confirmed: true })).error === 'forbidden');
    const incognito = require('../incognito'); await incognito.open(P);
    const Pi = incognito.childOf(P), privateWindow = mainExports.windowOf(Pi); await privateWindow.shellReady;
    const privateTab = privateWindow.tabs.openSettings(); await loaded(privateTab); const privateWC = privateWindow.tabs.wcOf(privateTab);
    await until(() => privateWC.executeJavaScript("document.getElementById('s-lab').dataset.unavailable==='true'"));
    check('W7 Lab cleanup hides the private section and navigation entry', await privateWC.executeJavaScript("getComputedStyle(document.getElementById('s-lab')).display==='none' && ![...document.querySelectorAll('#settingsSections button')].some(b=>b.dataset.page==='lab'&&!b.hidden)"));
    check('W7 Lab cleanup private channels and settings are refused without a workspace', (await invoke('lab-workspaces:list', privateWC, {})).error === 'incognito' && (await invoke('lab-workspaces:delete', privateWC, { name: fixture.used, confirmed: true })).error === 'incognito' && (await invoke('settings:set', privateWC, { key: 'lab', value: { retention: '7d' } })).error === 'incognito' && !fs.existsSync(Pi.dir));
    check('W7 Lab cleanup keeps the window hidden', !W.win.isVisible());
  } finally {
    try { if (fixture) fixture.dispose(); }
    finally { try { if (P) await profiles.remove(P.id); } finally { Object.assign(shell, original); globalThis.fetch = fetch; } }
  }
};
