// Every Settings section on the one row grammar (163): all sections in dark, the busiest ones again in light, and the ends of Looks and AI. No data is changed.
'use strict';
const END = ['looks', 'ai']; // the lower half of the two longest sections
const LIGHT = ['looks', 'ai', 'profiles', 'browsing', 'privacy', 'vault', 'spending', 'usage', 'widgets', 'about'];
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), theme = plugins.data.theme, previous = tabs.activeId();
  let tab, wc;
  try {
    tab = tabs.openSettings(); await loaded(tab); wc = tabs.wcOf(tab);
    await until('W26 settings sections', () => wc.executeJavaScript("typeof openSettingsSection==='function'"));
    const all = await wc.executeJavaScript("[...document.querySelectorAll('#settings>section[id^=s-]')].map(n=>n.id.slice(2))");
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode });
      await until('W26 settings in ' + mode, () => wc.executeJavaScript(`document.documentElement.dataset.dotTheme === 'dot-${mode}'`));
      await fit(wc, tabs.viewOf(tab).getBounds());
      for (const section of mode === 'dark' ? all : LIGHT) {
        // a section the current home theme hides (Start page under Dotted) is shown directly so every section is reviewed
        await wc.executeJavaScript(`(()=>{const g=document.getElementById('s-${section}');if(!openSettingsSection('${section}')){for(const s of document.querySelectorAll('#settings>section[id^=s-]'))s.hidden=s!==g;g.toggleAttribute('data-open',true);}scrollTo(0,0);return true})()`);
        await until('W26 section ' + section, () => wc.executeJavaScript(`!document.getElementById('s-${section}').hidden`));
        await sleep(settle);
        await shoot(p + `w26-settings-${section}-${mode}`);
        if (END.includes(section)) { await wc.executeJavaScript('scrollTo(0,document.documentElement.scrollHeight);true'); await sleep(settle); await shoot(p + `w26-settings-${section}-end-${mode}`); }
      }
      await unfit(wc);
    }
  } finally {
    if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) await unfit(wc).catch(() => {});
    plugins.configure({ theme });
    if (tab && tabs.has(tab)) tabs.close(tab);
    if (tabs.has(previous)) tabs.activate(previous);
  }
};
