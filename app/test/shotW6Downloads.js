// Six download scenes, confined to the shot profile and test-only renderer/list fixtures.
'use strict';
module.exports = async ({ p, profile, tabs, shell, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), ipc = require('../downloads-ipc'), oldTheme = plugins.data.theme, previous = tabs.activeId();
  const S = js => shell.executeJavaScript(js), now = Date.now();
  const finished = { id: 8201, filename: 'Epoch studio assets and reference images.zip', host: 'github.com', state: 'completed', total: 2300000, received: 2300000, at: now - 300000, endedAt: now - 300000 };
  const active = { id: 8203, filename: 'Harbour type specimens.pdf', host: 'example.com', state: 'progressing', received: 14800000, total: 32000000, speed: 920000, at: now, canResume: true };
  const failed = { id: 8202, filename: 'Campaign reference photos.zip', host: 'files.example.com', state: 'interrupted', total: 148000000, received: 32000000, at: now - 120000, error: 'Download interrupted', canRetry: true };
  const data = [active, failed, finished, { ...finished, id: 8200, filename: 'Quarterly report.pdf', at: now - 86400000, endedAt: now - 86400000 }, { ...finished, id: 8199, filename: 'Archive of early sketches.zip', at: now - 4 * 86400000, endedAt: now - 4 * 86400000 }];
  let page, wc;
  try {
    await until('downloads controls', () => S('!!window.epochDownloadsPanel'));
    await S('closeMenu();closeList();closePanel();closeStartPanel();closeProfileMenu();closeCommands();true');
    plugins.configure({ theme: 'dot-dark' });
    await S(`epochDownloadsPanel.hide();epochDownloadsPanel.fixture(${JSON.stringify([finished])})`);
    await S('epochDownloadsPanel.show().then(() => epochDownloadsPanel.hide())');
    await S(`epochDownloadsPanel.fixture(${JSON.stringify([finished])}, Date.now()+60000)`); await sleep(settle); await shoot(p + 'w6-downloads-button-idle');
    await S(`epochDownloadsPanel.fixture(${JSON.stringify([active, { ...active, id: 8204, filename: 'Type index.zip', received: 4000000 }])})`); await sleep(settle); await shoot(p + 'w6-downloads-button-progress');
    await S(`epochDownloadsPanel.fixture(${JSON.stringify(data)})`);
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode }); await S('epochDownloadsPanel.show()');
      await until('downloads shell theme ' + mode, () => S(`document.documentElement.dataset.epochTheme === 'dot-${mode}'`));
      await until('downloads panel ' + mode, () => S(`!document.getElementById('downloadsPanel').hidden && document.querySelectorAll('#downloadsPanel .download-row').length === 5`));
      await sleep(settle); await shoot(p + 'w6-downloads-panel-' + mode); await S('epochDownloadsPanel.hide()');
    }
    ipc._setDeps({ list: () => data });
    page = tabs.openInternal('downloads'); await loaded(page); wc = tabs.wcOf(page);
    await until('downloads page fixtures', () => wc.executeJavaScript('document.querySelectorAll(".download-row").length === 5'));
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode }); await until('downloads page theme ' + mode, () => wc.executeJavaScript(`document.documentElement.dataset.epochTheme === 'dot-${mode}'`).catch(() => false));
      await fit(wc, tabs.viewOf(page).getBounds()); await sleep(settle); await shoot(p + 'w6-downloads-page-' + mode, [], { fullPage: true }); await unfit(wc);
    }
  } finally {
    ipc._setDeps(null);
    if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) await unfit(wc).catch(() => {});
    if (page && tabs.has(page)) tabs.close(page); if (tabs.has(previous)) tabs.activate(previous);
    plugins.configure({ theme: oldTheme }); await S('epochDownloadsPanel.hide();epochDownloadsPanel.fixture(null)').catch(() => {});
  }
};
