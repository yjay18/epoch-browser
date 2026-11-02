// One settings scene; real stores in the shot harness's temporary profile, no execution or network.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const { shell } = require('electron'), original = { openExternal: shell.openExternal, showItemInFolder: shell.showItemInFolder };
  const fixture = require('./w7-labclean-fixture')(profile), previous = tabs.activeId(), fetch = globalThis.fetch; let tab, wc;
  shell.openExternal = async () => {}; shell.showItemInFolder = () => {};
  globalThis.fetch = async () => { throw Error('No network in Lab cleanup shots'); };
  try {
    tab = tabs.openSettings(); await loaded(tab); wc = tabs.wcOf(tab);
    await until('Lab workspace rows', () => wc.executeJavaScript("document.querySelector('[data-workspace=\"w7-daily-totals\"]') && !!document.querySelector('[data-workspace=\"w7-old-notes\"]')"));
    await wc.executeJavaScript("openSettingsSection('lab');true"); await fit(wc, tabs.viewOf(tab).getBounds());
    await wc.executeJavaScript("document.querySelectorAll('#labWorkspaces > li').forEach(row=>{row.hidden=!['w7-daily-totals','w7-old-notes'].includes(row.dataset.workspace);});true");
    await sleep(settle); await shoot(p + 'w7-labclean-workspaces');
  } finally {
    if (wc && !wc.isDestroyed()) await unfit(wc).catch(() => {});
    if (tab && tabs.has(tab)) tabs.close(tab); if (tabs.has(previous)) tabs.activate(previous);
    try { fixture.dispose(); } finally { Object.assign(shell, original); globalThis.fetch = fetch; }
  }
};
