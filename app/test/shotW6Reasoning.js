// One renderer-only dark picker scene. No model call, key write or refresh.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const looks = require('../plugins').of(profile), theme = looks.data.theme, previous = tabs.activeId();
  let tab, wc;
  try {
    tab = tabs.openChat(); await loaded(tab); wc = tabs.wcOf(tab);
    await until('Reasoning picker ready', () => wc.executeJavaScript('!!S.cat && !!window.EpochReasoning'));
    looks.configure({ theme: 'dot-dark' });
    await until('Reasoning picker dark theme', () => wc.executeJavaScript("document.documentElement.dataset.epochTheme==='dot-dark'"));
    await fit(wc, tabs.viewOf(tab).getBounds());
    await wc.executeJavaScript(`newChat();S.cat={ok:true,mode:'paid',reasoning:'high',providers:[{id:'anthropic',label:'Anthropic',keySet:true,models:[{id:'claude-sonnet-5-5',recommended:true,inPrice:3,outPrice:15,reasoning:true},{id:'claude-haiku-5-5',recommended:true,inPrice:.25,outPrice:2,reasoning:true}]}]};selectModel('anthropic','claude-sonnet-5-5');openMenu();true`);
    await sleep(settle); await shoot(p + 'w6-aiset-reasoning-dark');
  } finally {
    if (wc && !wc.isDestroyed()) { await wc.executeJavaScript('closeMenu();loadModels(true);true').catch(() => {}); await unfit(wc).catch(() => {}); }
    looks.configure({ theme }); if (tab && tabs.has(tab)) tabs.close(tab); if (tabs.has(previous)) tabs.activate(previous);
  }
};
