// Settings pages (317): every page in dark, the busiest again in light, the ends of the long pages, live search, Looks under each material and the live Home preview. The Home theme is switched for one shot and restored.
'use strict';
const END = ['general', 'looks', 'ai', 'privacy', 'extensions']; // the lower half of the longest pages
const LIGHT = ['profiles', 'general', 'looks', 'ai', 'privacy', 'passwords', 'usage', 'about'];
const MATERIALS = ['dot-smoked', 'dot-instrument', 'dot-ink', 'dot-phosphor'];
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), theme = plugins.data.theme, previous = tabs.activeId();
  let tab, wc;
  const js = s => wc.executeJavaScript(s);
  const use = async id => {
    plugins.configure({ theme: id });
    await until('W26 settings in ' + id, () => js(`document.documentElement.dataset.epochTheme === '${id}'`));
    await fit(wc, tabs.viewOf(tab).getBounds());
  };
  const page = async id => {
    await js(`(()=>{settingsSearch.value='';settingsSearch.dispatchEvent(new Event('input'));document.querySelector('button[data-page=${id}]').click();settings.scrollTop=0;return true})()`);
    await until('W26 page ' + id, () => js(`document.querySelector('button[data-page=${id}]').getAttribute('aria-current')==='page'`));
    await sleep(settle);
  };
  try {
    tab = tabs.openSettings(); await loaded(tab); wc = tabs.wcOf(tab);
    await until('W26 settings pages', () => js("!!document.querySelector('#settingsSections button[data-page]') && !who.hidden"));
    const all = await js("[...document.querySelectorAll('button[data-page]')].filter(b=>!b.hidden).map(b=>b.dataset.page)");
    for (const mode of ['dark', 'light']) {
      await use('dot-' + mode);
      for (const id of mode === 'dark' ? all : LIGHT) {
        await page(id);
        await shoot(p + `w26-settings-${id}-${mode}`);
        if (END.includes(id)) { await js('settings.scrollTop=settings.scrollHeight;true'); await sleep(settle); await shoot(p + `w26-settings-${id}-end-${mode}`); }
      }
      await js("settingsSearch.value='tab';settingsSearch.dispatchEvent(new Event('input'));settingsSearch.focus();true");
      await sleep(settle); await shoot(p + `w26-settings-query-${mode}`);
      await unfit(wc);
    }
    for (const id of MATERIALS) {
      await use(id);
      await page('looks');
      await shoot(p + `w26-settings-looks-${id.slice(4)}`);
      await unfit(wc);
    }
    // the live Home preview shows only under Dotted, so switch Home to Dotted for one shot and back
    await use('dot-dark'); await page('looks');
    const home = await js("document.getElementById('homeTheme').value");
    const setHome = value => js(`(()=>{const s=document.getElementById('homeTheme');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change'));return true})()`);
    await setHome('dotted');
    await until('W26 Home preview', () => js('EpochLooksPreview.status().mounted'));
    await sleep(settle * 2);
    await shoot(p + 'w26-settings-looks-preview-dark');
    await setHome(home);
    await unfit(wc);
  } finally {
    if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) await unfit(wc).catch(() => {});
    plugins.configure({ theme });
    if (tab && tabs.has(tab)) tabs.close(tab);
    if (tabs.has(previous)) tabs.activate(previous);
  }
};
