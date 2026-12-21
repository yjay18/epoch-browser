// Two settings frames. All state belongs to the shot profile; nothing records, speaks or calls a provider.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), media = require('../media-ai'), settings = require('../settings-store').of(profile), theme = plugins.data.theme, saved = settings.get('media'), previous = tabs.activeId();
  let tab, wc;
  try {
    media._setDeps({ keys: { get: () => 'synthetic-media-key' } }); settings.set('media', require('../media-config').DEFAULTS);
    tab = tabs.openSettings(); await loaded(tab); wc = tabs.wcOf(tab);
    await wc.executeJavaScript("openSettingsSection('media');true");
    await until('Voice and images settings ready', () => wc.executeJavaScript("document.getElementById('mediaVoice').options.length >= 10 && document.querySelectorAll('#ttsModel optgroup').length === 2 && !!document.querySelector('.media-section-icon svg')"));
    if (!await wc.executeJavaScript("!document.querySelector('#mediaProvider, #mediaSampleCost, #s-media .section-summary, #s-media small')")) throw Error('Voice and images contains helper copy');
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode });
      await until('settings in ' + mode, () => wc.executeJavaScript(`document.documentElement.dataset.epochTheme === 'dot-${mode}'`).catch(() => false));
      await fit(wc, tabs.viewOf(tab).getBounds()); await sleep(settle);
      await shoot(p + 'w5-base-settings-' + mode); await unfit(wc);
    }
  } finally {
    if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) await unfit(wc).catch(() => {}); // the loop already unfits after each frame
    media._setDeps(null); settings.set('media', saved); plugins.configure({ theme });
    if (tab && tabs.has(tab)) tabs.close(tab); if (tabs.has(previous)) tabs.activate(previous);
  }
};
