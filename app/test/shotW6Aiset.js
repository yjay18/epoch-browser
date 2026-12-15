// Three renderer-only scenes; no refresh, key write, model request or provider page.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const looks = require('../plugins').of(profile), theme = looks.data.theme, previous = tabs.activeId();
  let tab, wc;
  try {
    tab = tabs.openSettings(); await loaded(tab); wc = tabs.wcOf(tab);
    await until('AI settings ready', () => wc.executeJavaScript("!!document.querySelector('#aiDefaults .ai-pick')"));
    const fixture = [
      { id: 'anthropic', label: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', keySet: true, scope: 'profile', needsKey: true, free: false, at: Date.now() - 300000,
        models: [{ id: 'claude-haiku-5-5', inPrice: 0.25, outPrice: 2, priceSource: 'provider', pinned: true }, { id: 'claude-sonnet-5-5', inPrice: 3, outPrice: 15, priceSource: 'est', est: true }] },
      { id: 'openrouter', label: 'OpenRouter', kind: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', keySet: true, needsKey: true, at: Date.now() - 300000,
        models: [{ id: 'openai/gpt-5-mini', inPrice: 0.25, outPrice: 2, priceSource: 'provider', pinned: true }, { id: 'meta/llama:free', inPrice: 0, outPrice: 0, free: true, priceSource: 'provider' }] },
      { id: 'deepseek', label: 'DeepSeek', kind: 'openai-compatible', baseUrl: 'https://api.deepseek.com/v1', keySet: false, needsKey: true, models: [] }
    ];
    await wc.executeJavaScript(`openSettingsSection('ai'); S.settings.ai={...S.settings.ai,provider:'anthropic',model:'claude-haiku-5-5',mode:'paid'}; S.presets=normProviders({presets:${JSON.stringify(fixture)}});S.open.clear();renderProviders();true`);
    await fit(wc, tabs.viewOf(tab).getBounds());
    for (const mode of ['dark', 'light']) {
      looks.configure({ theme: 'dot-' + mode });
      await until('AI ' + mode + ' theme', () => wc.executeJavaScript(`document.documentElement.dataset.epochTheme==='dot-${mode}'`));
      await wc.executeJavaScript("document.getElementById('aiDefaults').scrollIntoView({block:'start',behavior:'instant'});true");
      await sleep(settle); await shoot(p + 'w6-aiset-' + mode);
    }
    looks.configure({ theme: 'dot-dark' });
    await until('AI expanded theme', () => wc.executeJavaScript("document.documentElement.dataset.epochTheme==='dot-dark'"));
    await wc.executeJavaScript("document.querySelector('.ai-models[data-provider=anthropic]').open=true;document.querySelector('#provList>[data-provider=anthropic]').scrollIntoView({block:'start',behavior:'instant'});true");
    await sleep(settle); await shoot(p + 'w6-aiset-provider');
  } finally {
    if (wc && !wc.isDestroyed()) { if (wc.debugger.isAttached()) await unfit(wc).catch(() => {}); await wc.executeJavaScript('loadProviders();true').catch(() => {}); }
    looks.configure({ theme }); if (tab && tabs.has(tab)) tabs.close(tab); if (tabs.has(previous)) tabs.activate(previous);
  }
};
