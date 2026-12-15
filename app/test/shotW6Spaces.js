// Existing Settings surfaces, with the shared-profile copy in both themes. No data is cleared.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), theme = plugins.data.theme, previous = tabs.activeId();
  let tab, wc;
  try {
    tab = tabs.openSettings(); await loaded(tab); wc = tabs.wcOf(tab);
    for (const [mode, section] of [['dark', 'profiles'], ['light', 'clear']]) {
      plugins.configure({ theme: 'dot-' + mode });
      await wc.executeJavaScript(`openSettingsSection(${JSON.stringify(section)});true`);
      await until('W6 shared-profile copy in ' + mode, () => wc.executeJavaScript(`document.documentElement.dataset.epochTheme === 'dot-${mode}' && !document.getElementById('s-${section}').hidden`));
      await wc.executeJavaScript(section === 'profiles' ? "document.getElementById('h-spaces').scrollIntoView({block:'center'});true" : "document.getElementById('clearAsk').click();document.getElementById('clearConfirm').scrollIntoView({block:'center'});true");
      await fit(wc, tabs.viewOf(tab).getBounds()); await sleep(settle);
      await shoot(p + 'w6-spaces-' + section); await unfit(wc);
    }
  } finally {
    if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) await unfit(wc).catch(() => {});
    plugins.configure({ theme });
    if (tab && tabs.has(tab)) tabs.close(tab);
    if (tabs.has(previous)) tabs.activate(previous);
  }
};
