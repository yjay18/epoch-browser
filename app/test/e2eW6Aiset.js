// Hidden-window settings and picker proof against the existing local provider/pricing fake.
'use strict';
const fs = require('node:fs'), path = require('node:path');
module.exports = async ({ check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const providers = require('../providers'), settings = require('../settings-store').of(P0), keys = require('../keys');
  const ai = require('../ai-settings'), fake = await require('./real-keys').fakeServers(), previous = tabs.activeId();
  const savedAI = settings.get('ai'), savedAgent = settings.get('agentModel'), savedTranslation = settings.get('translation'), realFetch = globalThis.fetch;
  const file = path.join(P0.dir, ai.FILE), saved = fs.existsSync(file) ? fs.readFileSync(file) : null;
  let tab, chat, web, I, D, slot;
  globalThis.fetch = (url, options) => new URL(String(url)).hostname === '127.0.0.1' ? realFetch(url, options) : Promise.reject(new Error('Local fixtures only'));
  try {
    providers._setBase('commandcode', { baseUrl: fake.base + '/cc/v1', modelsUrl: fake.base + '/cc/v1/models', messagesUrl: fake.base + '/cc/v1/messages', pricingUrl: fake.base + '/pricing' });
    slot = providers.slotOf('commandcode');
    settings.set('ai', { provider: 'commandcode', baseUrl: fake.base + '/cc/v1', model: 'claude-haiku-5-5', mode: 'paid' });
    await keys.set('oc-aiset-synthetic-' + 'k'.repeat(30), slot);
    tab = tabs.openSettings(); await loaded(tab); I = code => tabs.wcOf(tab).executeJavaScript(code);
    await until(() => I("!!document.querySelector('#aiDefaults .ai-pick')"));
    await I("openSettingsSection('ai');loadProviders();true");
    await until(() => I("!!document.querySelector('#provList > [data-provider=commandcode]')"));
    check('W6 Aiset defaults and provider cards render', await I("document.querySelectorAll('#aiDefaults .ai-pick').length===4 && !document.getElementById('aiAdvanced').open && document.getElementById('aiAddList').children.length>0"));
    const keyEditor = "document.querySelectorAll('#aiAddList .ai-key-editor')";
    await I("aiAddProvider.open=true;"+keyEditor+"[0].open=true;true");
    check('354 adding a provider focuses its only key editor without an unavailable refresh action', !!await until(()=>I(
      "(()=>{const a="+keyEditor+"[0];return !!a.querySelector('input[type=password]') && document.activeElement===a.querySelector('input[type=password]') && !a.closest('li').querySelector('[data-refresh]')})()")));
    await I(keyEditor+"[0].querySelector('input[type=password]').value='example-only';"+keyEditor+"[1].open=true;true");
    check('354 changing provider discards the previous unsaved key', !!await until(()=>I("(()=>{const [a,b]="+keyEditor+";return !a.open && !a.querySelector('input[type=password]').value && b.open && b.querySelector('input[type=password]')===document.activeElement})()")));
    await I("aiAddProvider.open=false;true");
    check('354 collapsing providers closes the editor', !!await until(()=>I("!document.querySelector('#aiAddList .ai-key-editor[open]')")));
    await I("document.querySelector('[data-refresh=commandcode]').click();true");
    check('W6 Aiset refresh shows counts and prices', !!await until(() => I("(()=>{const c=document.querySelector('#provList > [data-provider=commandcode]');return c?.querySelector('.ai-models')?.open && /models · [1-9]\\d* free/.test(c.querySelector('.ai-catalog-status').textContent) && [...c.querySelectorAll('.price')].some(p=>p.textContent==='$0.50 / $1.50')})()"), 30000));
    check('W6 Aiset refresh runs the existing price lookup', providers.cache().commandcode.models.find(m => m.id === 'plain-model')?.priceSource === 'pricing-page');
    // Start from an explicit empty set so the owner-starred model is the first recommendation.
    await I("(async()=>{for(const m of (await epochInternal.ai.providers()).presets.find(p=>p.id==='commandcode').models)await epochInternal.ai.recommended('commandcode',m.id,false);await loadProviders();return true})()");
    await I("document.querySelector('.ai-models[data-provider=commandcode]').open=true;document.querySelector('.ai-models[data-provider=commandcode] [data-model=\"plain-model\"]').click();true");
    await until(() => ai.recommended('commandcode', P0).includes('plain-model'));
    chat = tabs.openChat(); await loaded(chat); D = code => tabs.wcOf(chat).executeJavaScript(code);
    await until(() => D("typeof loadModels==='function' && !!S.cat"));
    await D("(async()=>{await loadModels();openMenu();showProvider('commandcode');return true})()");
    check('W6 Aiset star is first in the chat picker', await D("document.querySelector('#modelPane [data-k=m]').dataset.id==='plain-model'"));
    tabs.activate(tab);
    await I("document.querySelector('[data-reset=commandcode]').click();true");
    await until(() => JSON.stringify(ai.recommended('commandcode', P0)) === JSON.stringify(providers.RECOMMENDED.commandcode || []));
    await D("(async()=>{await loadModels();showProvider('commandcode');return true})()");
    check('W6 Aiset reset restores Epoch picks', await D("document.querySelector('#modelPane [data-k=m]').dataset.id==='claude-haiku-5-5' && S.cat.providers.find(p=>p.id==='commandcode').models.find(m=>m.id==='claude-haiku-5-5').recommended"));
    await I("document.getElementById('aiAdvanced').open=true;document.getElementById('provider').value='custom';document.getElementById('provider').dispatchEvent(new Event('change'));true");
    check('W6 Aiset Advanced holds custom base URL', await I("document.getElementById('aiAdvanced').contains(document.getElementById('baseUrl')) && !document.getElementById('baseUrl').closest('[hidden]')"));
    await I("document.getElementById('aiAdvanced').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true");
    check('W6 Aiset Escape closes Advanced', await I("!document.getElementById('aiAdvanced').open && document.activeElement===document.querySelector('#aiAdvanced>summary')"));
    await I("document.querySelector('#aiDefaults .ai-pick').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));true");
    check('W6 Aiset default menu arrows and Escape', await I("(()=>{const menu=document.querySelector('.ai-pick-menu:popover-open');if(!menu)return false;menu.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}));const end=document.activeElement===[...menu.querySelectorAll('[role=option]')].at(-1);menu.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));return end && document.activeElement===document.querySelector('#aiDefaults .ai-pick')})()"));
    // Another settings window can change the default while this one is open.
    settings.set('agentModel', { preset: 'commandcode', model: 'plain-model' });
    check('413 a model edit reaches the open Agent row without reloading Settings', !!await until(() => I(
      "document.querySelector('[data-job=agent] .ai-pick')?.textContent==='plain-model'")));
    const picker = await I(`(() => {
      const presets = S.presets, active = S.agentDefault, choice = S.settings.agentModel;
      const button = job => document.querySelector('#aiDefaults [data-job=' + job + '] .ai-pick');
      const menu = () => document.querySelector('.ai-pick-menu:popover-open');
      const key = (el, name, composing = false) => el.dispatchEvent(new KeyboardEvent('keydown', {
        key: name, bubbles: true, cancelable: true, isComposing: composing }));
      const type = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
      const run = {};
      try {
        const sample = (id, label, rate) => ({ id, label, kind: 'openai-compatible', keySet: true, at: 1, models: [
          {id:'plain-model', inPrice:rate, outPrice:2.5}, {id:'local-free', free:true},
          {id:'no-price'}, {id:'low-rate', inPrice:.000001, outPrice:2.5, est:true},
          {id:'a-long-model-name-' + 'segment-'.repeat(16)}] });
        S.presets = [sample('first', 'Studio North', 1), sample('commandcode', 'Studio South', 2)];
        S.presets[0].baseUrl = S.settings.ai.baseUrl;
        S.presets.push({ id:'offline', label:'Old server', keySet:false, at:0, needsKey:false,
          models:[{id:'cached-price-only', priceSource:'manual', inPrice:1, outPrice:2}] });
        S.agentDefault = choice;
        EpochAISettings.defaults();
        run.compact = !aiOtherDefaults.open && button('agent').checkVisibility();
        run.folded = !button('dashboard').checkVisibility() && button('dashboard').closest('details') === aiOtherDefaults;
        run.provider = button('agent').previousElementSibling.querySelector('.ai-source').textContent === 'Studio South';
        button('agent').scrollIntoView({ block: 'end' });
        button('agent').click();
        const field = menu().querySelector('input'), items = () => [...menu().querySelectorAll('[role=option]:not([hidden])')];
        const searchTop = field.getBoundingClientRect().top;
        run.initial = document.activeElement === field && items().length === 11 &&
          items().find(b=>b.ariaSelected==='true')?.closest('[role=group]').getAttribute('aria-label') === 'Studio South';
        run.disconnected = !items().some(b => b.textContent === 'cached-price-only');
        run.rates = items().some(b => b.dataset.rate === 'Free') && items().some(b => b.dataset.rate === 'Rate unknown') &&
          items().some(b => b.dataset.rate === '≈ < $0.0001 / $2.50');
        type(field,'plain-model'); key(field,'Enter');
        run.ambiguous = document.activeElement === items()[0] && items().length === 2;
        key(document.activeElement,'ArrowUp');
        type(field, 'SOUTH plain');
        run.specific = document.activeElement === field && items().length === 1 && items()[0].dataset.rate === '$2.00 / $2.50';
        key(field,'Enter',true);
        run.ime = !!menu() && document.activeElement === field;
        type(field,'not-in-this-list');
        key(field,'ArrowDown'); key(field,'Enter');
        run.empty = items().length === 0 && !menu().querySelector('[role=status]').hidden && document.activeElement === field;
        run.steady = Math.abs(field.getBoundingClientRect().top - searchTop) < 1;
        key(field,'Escape');
        run.escape = !menu() && document.activeElement === button('agent');
        button('agent').click();
        const stale = menu().querySelector('[role=option]');
        S.presets = [S.presets[0]];
        S.agentDefault = { preset: 'first', model: 'local-free' };
        EpochAISettings.defaults();
        stale.click();
        run.stale = !menu() && document.activeElement === button('agent') && button('agent').textContent === 'Saved · commandcode · plain-model' &&
          document.querySelector('[data-job=agent] .ai-source').textContent === 'Using Studio North · local-free';
        type(settingsSearch,'/do'); key(settingsSearch,'Enter');
        run.search = document.activeElement === button('agent');
        type(settingsSearch,'dashboards and routines'); key(settingsSearch,'Enter');
        run.nested = aiOtherDefaults.open && document.activeElement === button('dashboard');
        key(button('dashboard'),'Escape');
        run.disclosure = !aiOtherDefaults.open && document.activeElement === aiOtherDefaults.querySelector('summary');
        return run;
      } finally {
        S.presets = presets; S.agentDefault = active;
        openSettingsSection('ai'); EpochAISettings.defaults();
      }
    })()`);
    for (const [name, ok] of Object.entries(picker)) check('413 model picker ' + name, ok, picker);
    check('413 no stale or composing selection changed the model', settings.get('agentModel').model === 'plain-model');
    await I("document.querySelector('[data-job=agent] .ai-pick').click();" +
      "document.querySelector('.ai-pick-menu:popover-open [role=option]').click();settingsSearch.focus();true");
    check('413 resetting the agent model preserves focus in the next field', !!await until(() => !settings.get('agentModel').model &&
      I("document.activeElement===settingsSearch && document.querySelector('[data-job=agent] .ai-pick').textContent==='Chat model'")));
    await I(`(() => {
      const owner = S.presets.find(p => p.id === 'commandcode'), original = owner.models;
      try {
        owner.models = original.concat(Array.from({ length: 10 }, (_, n) => ({ id: 'alternate-' + n })));
        EpochAISettings.defaults();
        document.querySelector('[data-job=agent] .ai-pick').click();
        const search = document.querySelector('.ai-pick-menu:popover-open .ai-filter');
        search.value = 'commandcode plain-model';
        search.dispatchEvent(new Event('input'));
        search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        return true;
      } finally { owner.models = original; }
    })()`);
    check('413 Enter saves the unique provider and model then restores the Agent button',
      !!await until(() => settings.get('agentModel').preset === 'commandcode' && settings.get('agentModel').model === 'plain-model' &&
        I("document.activeElement===document.querySelector('[data-job=agent] .ai-pick') && document.activeElement.textContent==='plain-model'")));
    settings.set('agentModel', { preset: '', model: '' });
    const shell = mainExports.windowOf(P0).shellView.webContents;
    web = tabs.create({ url: fake.base + '/fixture' }); await loaded(web);
    for (const sender of [shell, tabs.wcOf(web)]) check('W6 Aiset recommendation write refuses ' + (sender === shell ? 'shell' : 'web'), (await invoke('ai:recommended', sender, { provider: 'commandcode', reset: true })).error === 'forbidden');
    check('W6 Aiset no secret in renderer catalog', !JSON.stringify(await I('epochInternal.ai.providers()')).includes('oc-aiset-synthetic-'));
    // Same provider, two models. The priced one must be absent in every Free picker, including Agent.
    providers._setBase('groq', { baseUrl: fake.base + '/groq/v1' });
    providers.setPrice({ provider: 'groq', model: 'studio-plus', inPrice: 2, outPrice: 8, free: false });
    providers.setPrice({ provider: 'groq', model: 'studio-free', inPrice: 0, outPrice: 0, free: true });
    tabs.activate(tab);
    await I("setMode('free').then(()=>true)");
    await until(() => I("S.loadedMode==='free' && !document.getElementById('aiPaid').checked"));
    check('345 the provider catalog labels the priced row even in Free mode', await I(
      "document.querySelector('[data-model=studio-plus]')?.closest('li').querySelector('.price')?.textContent==='$2.00 / $8.00'"));
    const roleChoices = i => I('(()=>{const b=document.querySelectorAll("#aiDefaults .ai-pick")['+i+'];if(b.closest("details"))b.closest("details").open=true;b.click();' +
      'const menu=document.querySelector(".ai-pick-menu:popover-open"), choices=[...menu.querySelectorAll(".ai-option")].map(e=>e.textContent);' +
      'menu.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));return choices})()');
    for (const [i, role] of [[0, 'Chat'], [1, 'Agent'], [3, 'Dashboard']]) {
      const choices = await roleChoices(i);
      check('345 ' + role + ' defaults in Free mode exclude paid models', choices.includes('studio-free') && !choices.includes('studio-plus'));
    }
    const modelTags = () => D("(async()=>{await loadModels(true);showProvider('groq');return [...document.querySelectorAll('#modelPane [data-k=m]')].map(e=>[e.dataset.id,e.querySelector('.tag')?.textContent])})()");
    check('345 Chat offers only the free row', JSON.stringify(await modelTags()) === '[["studio-free","free"]]');
    await I("setMode('paid').then(()=>true)");
    await until(() => I("S.loadedMode==='paid' && document.getElementById('aiPaid').checked"));
    const tags = await modelTags();
    check('345 switching back to Paid makes the model and its price available', tags.some(([id, tag]) => id === 'studio-plus' &&
      tag?.includes('$2') && tag.includes('$8')) && (await roleChoices(1)).includes('studio-plus'), tags);
  } finally {
    providers._setBase('groq', null);
    settings.set('ai', savedAI); settings.set('agentModel', savedAgent); settings.set('translation', savedTranslation);
    if (saved) require('../store').writePrivate(file, saved); else fs.rmSync(file, { force: true });
    if (slot) await keys.clear(slot); providers._setBase('commandcode', null);
    globalThis.fetch = realFetch;
    for (const id of [web, chat, tab]) if (id && tabs.has(id)) tabs.close(id);
    if (tabs.has(previous)) tabs.activate(previous);
    await fake.close();
  }
};
