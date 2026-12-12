// Extends the hidden aiset suite; only the local synthetic provider receives requests.
'use strict';
module.exports = async ({ check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const providers = require('../providers'), settings = require('../settings-store').of(P0), keys = require('../keys');
  const fake = await require('./real-keys').fakeServers(), previous = tabs.activeId(), originalFetch = globalThis.fetch;
  const saved = { ai: settings.get('ai'), reasoning: settings.get('reasoning') };
  let chat, page, web, slot;
  globalThis.fetch = (url, init) => new URL(String(url)).hostname === '127.0.0.1' ? originalFetch(url, init) : Promise.reject(new Error('Local fixtures only'));
  try {
    providers._setBase('commandcode', { baseUrl: fake.base + '/cc/v1' }); slot = providers.slotOf('commandcode');
    await keys.set('synthetic-reasoning-' + 'k'.repeat(30), slot);
    settings.set('ai', { provider: 'commandcode', model: 'claude-haiku-5-5', mode: 'paid' }); settings.set('reasoning', {});
    await providers.refresh('commandcode', { profile: P0, lookup: false });
    chat = tabs.openChat(); await loaded(chat); const D = code => tabs.wcOf(chat).executeJavaScript(code);
    await until(() => D("!!S.cat && !!document.querySelector('#modelBtn .mn')"));
    await D("(async()=>{await loadModels(true);openMenu();return true})()");
    check('W6 Aiset reasoning picker has four choices', await D("document.querySelectorAll('#chatReasoning button').length===4"));
    await D("document.querySelector('#chatReasoning [data-reasoning=high]').click();true");
    await until(() => settings.get('reasoning').chat === 'high');
    check('W6 Aiset reasoning High appears beside the model', !!await until(() => D("document.querySelector('#modelBtn .mn').textContent.endsWith(' · High')")));
    check('W6 Aiset reasoning arrows and Escape', await D("(()=>{openMenu();const b=document.querySelector('#chatReasoning [data-reasoning=auto]');b.focus();b.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));const ok=document.activeElement.dataset.reasoning==='low';document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));return ok && $('modelMenu').hidden && document.activeElement===$('modelBtn')})()"));
    let n = fake.requests.length;
    await D("(async()=>{newChat();$('input').value='Reply with a greeting';await send();return true})()");
    check('W6 Aiset reasoning High reaches the fake provider', fake.requests.slice(n).some(r => r.body.stream && r.body.output_config?.effort === 'high'));
    await D("openMenu();document.querySelector('#chatReasoning [data-reasoning=auto]').click();true");
    await until(() => settings.get('reasoning').chat === 'auto');
    await D("(async()=>{await api.ai.setModel('commandcode','plain-model');await loadModels(true);openMenu();return true})()");
    check('W6 Aiset unsupported model hides reasoning', await D("!document.getElementById('chatReasoning') && !document.querySelector('#modelBtn .mn').textContent.includes(' · High')"));
    n = fake.requests.length;
    await D("(async()=>{closeMenu();newChat();$('input').value='Reply with a greeting';await send();return true})()");
    const bodies = fake.requests.slice(n).filter(r => r.body.stream).map(r => r.body);
    check('W6 Aiset Auto omits reasoning for the plain fake model', bodies.length > 0 && bodies.every(b => !b.reasoning && !b.reasoning_effort && !b.output_config));
    page = tabs.openSettings(); await loaded(page); const I = code => tabs.wcOf(page).executeJavaScript(code);
    await until(() => I("document.querySelectorAll('#aiDefaults .reasoning-choice').length===4"));
    await I("openSettingsSection('ai');document.querySelector('[aria-label=\"Agent reasoning\"] [data-reasoning=medium]').click();true");
    await until(() => settings.get('reasoning').agent === 'medium');
    await I("document.querySelector('#aiOtherDefaults > summary').click();document.querySelector('[aria-label=\"Translate and writing reasoning\"] [data-reasoning=low]').click();true");
    await until(() => settings.get('reasoning').translation === 'low');
    check('413 changing writing reasoning keeps other defaults expanded', await I("!!document.querySelector('#aiOtherDefaults[open] [data-job=dashboard] .ai-pick')?.getClientRects().length"));
    await I("document.querySelector('[aria-label=\"Dashboards and routines reasoning\"] [data-reasoning=high]').click();true");
    await until(() => settings.get('reasoning').dashboard === 'high');
    check('W6 Aiset reasoning defaults save per job', settings.get('reasoning').chat === 'auto' && settings.get('reasoning').agent === 'medium' && settings.get('reasoning').translation === 'low' && settings.get('reasoning').dashboard === 'high');
    const shell = mainExports.windowOf(P0).shellView.webContents;
    web = tabs.create({ url: fake.base + '/fixture' }); await loaded(web);
    for (const sender of [shell, tabs.wcOf(page), tabs.wcOf(web)]) check('W6 Aiset reasoning refuses ' + (sender === shell ? 'shell' : sender === tabs.wcOf(page) ? 'settings' : 'web') + ' sender', (await invoke('chat:reasoning', sender, { level: 'high' })).error === 'forbidden');
    check('W6 Aiset reasoning rejects invalid IPC', (await invoke('chat:reasoning', tabs.wcOf(chat), { level: 'max' })).error === 'bad-input');
  } finally {
    settings.set('ai', saved.ai); settings.set('reasoning', saved.reasoning);
    if (slot) await keys.clear(slot); providers._setBase('commandcode', null); globalThis.fetch = originalFetch;
    for (const id of [web, page, chat]) if (id && tabs.has(id)) tabs.close(id);
    if (tabs.has(previous)) tabs.activate(previous); await fake.close();
  }
};
