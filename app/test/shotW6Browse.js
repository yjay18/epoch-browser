// Four visual fixtures in the disposable shot profile; no protocol request is launched.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle, shell }) => {
  const plugins = require('../plugins').of(profile), apps = require('../external-apps'), fs = require('node:fs'), path = require('node:path');
  const theme = plugins.data.theme, previous = tabs.activeId(), file = path.join(profile.dir, 'external-apps.json'), saved = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const S = code => shell.executeJavaScript(code, true); let tab, wc;
  const fixture = { token: 'shot-only', mode: 'sheet', name: 'Slack', host: 'app.slack.com', scheme: 'slack', private: false, symbols: require('../data/external-app-symbols.json') };
  try {
    await until('App-link chrome ready', () => S('!!window.dotExternalAppsUI'));
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode });
      await until('App-link theme ' + mode, () => S(`document.documentElement.dataset.dotTheme==='dot-${mode}'`));
      await sleep(settle); shell.send('external-apps:update', fixture);
      await until('App-link sheet', () => S("!document.getElementById('externalAppSheet').hidden")); await sleep(settle);
      await shoot(p + 'w6-browse-confirm-' + mode); shell.send('external-apps:update', { closed: true });
    }
    plugins.configure({ theme: 'dot-dark' });
    shell.send('external-apps:update', { ...fixture, mode: 'chip' }); await sleep(settle); await shoot(p + 'w6-browse-chip'); shell.send('external-apps:update', { closed: true });
    require('../store').writePrivate(file, JSON.stringify({ v: 1, allows: [{ origin: 'https://app.slack.com', scheme: 'slack', name: 'Slack' }, { origin: 'https://zoom.us', scheme: 'zoommtg', name: 'zoom.us' }] })); apps._drop(profile);
    tab = tabs.openSettings(); await loaded(tab); wc = tabs.wcOf(tab);
    await until('App-link Settings list ready', () => wc.executeJavaScript('!!window.dotExternalAppSettings'));
    await wc.executeJavaScript("openSettingsSection('permissions');dotExternalAppSettings.load();true");
    await until('Remembered app rows', () => wc.executeJavaScript("document.getElementById('externalAppAllows').children.length===2"));
    await fit(wc, tabs.viewOf(tab).getBounds()); await wc.executeJavaScript("document.getElementById('externalAppAllows').previousElementSibling.scrollIntoView({block:'center',behavior:'instant'});true"); await sleep(settle);
    await shoot(p + 'w6-browse-settings'); await unfit(wc);
  } finally {
    shell.send('external-apps:update', { closed: true });
    if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) await unfit(wc).catch(() => {});
    if (saved) require('../store').writePrivate(file, saved); else fs.rmSync(file, { force: true }); apps._drop(profile);
    plugins.configure({ theme }); if (tab && tabs.has(tab)) tabs.close(tab); if (tabs.has(previous)) tabs.activate(previous);
  }
};
