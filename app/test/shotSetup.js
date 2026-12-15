// Opt-in review of the handoff from Welcome to Settings. Output is composed with the real bar and tab.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle, owner }) => {
  const store = require('../settings-store').of(profile);
  const saved = Object.fromEntries(['aiFeatures', 'ai', 'tour'].map(key => [key, store.get(key)]));
  const looks = require('../plugins').of(profile), look = { theme: looks.data.theme, auto: structuredClone(looks.data.auto) };
  const shell = owner.shellView.webContents, S = code => shell.executeJavaScript(code);
  const previous = tabs.activeId(), before = new Set(tabs.list().tabs.map(t => t.id)), size = owner.win.getContentSize();
  const minimum = owner.win.getMinimumSize(), fitted = new Set(), fitView = async v => {
    const wc = v.webContents; await fit(wc, v.getBounds()); fitted.add(wc);
  };
  const fake = await require('./welcome-fixture')(['openai'], { openai: [
    { id: 'studio-mini', pricing: { prompt: '0.0000002', completion: '0.0000008' } },
    { id: 'studio-plus', pricing: { prompt: '0.000002', completion: '0.000008' } }
  ] });
  const snap = async name => { await sleep(settle + 180); await shoot(p + 'control-' + name, [], { on: owner }); };
  const readOnly = async run => {
    const files = require('../store'), shared = require('node:path').resolve(profile.dir, '../../Shared/settings.json');
    const firstWarning = !files.readJson.unreadable.has('settings.json');
    files.leaveAlone(shared);
    try { await run(); }
    finally { files.readJson(shared); if (firstWarning) files.readJson.unreadable.delete('settings.json'); }
  };
  const resize = async (w, h) => {
    owner.win.setMinimumSize(360, 480); owner.win.setContentSize(w, h); owner.win.emit('resize');
    await until('native setup width', () => owner.shellView.getBounds().width === w);
    await fitView(owner.shellView);
  };
  try {
    looks.configure({ theme: 'dot-dark', auto: { ...look.auto, mode: 'off' } });
    store.set('aiFeatures', { enabled: true }); store.set('ai.mode', 'free');
    await require('../main').showMinimalStart(owner);
    await until('native welcome', () => owner.overlayOpen && owner.shellView.getBounds().height > 200);
    await fitView(owner.shellView);
    await until('AI on at Welcome', () => S("document.querySelector('#welcomeCard .close-button span')?.textContent==='Keep AI on'"));
    await snap('welcome-current');
    await resize(388,684); looks.configure({theme:'dot-light'});
    store.set('aiFeatures', {enabled:false});
    await until('AI off at Welcome', () => S("document.documentElement.dataset.epochTheme==='dot-light' && document.querySelector('#welcomeCard .close-button span')?.textContent==='Keep AI off'"));
    await snap('welcome-current-narrow');
    store.set('aiFeatures', {enabled:true}); looks.configure({theme:'dot-dark'});
    await resize(...size);
    await until('return to default welcome', () => S("document.documentElement.dataset.epochTheme==='dot-dark' && document.querySelector('#welcomeCard .close-button span')?.textContent==='Keep AI on'"));
    await readOnly(async () => {
      await S("document.querySelector('[data-choice=minimal]').click(); true");
      await until('setup failure', () => S("!!document.querySelector('#welcomeCard [role=alert]')?.textContent"));
      await snap('welcome-readonly');
    });
    await S("document.querySelector('[data-choice=ai]').click(); true");
    const query = "document.querySelector('.welcome-provider[data-provider=openai]')";
    await until('provider list', () => S('!!' + query));
    await snap('connect-start');
    await S(query + ".querySelector('.welcome-pick').click();true");
    await snap('connect-edit');
    await S(query + ".querySelector('input').value=" + JSON.stringify(fake.valid) + ';' + query + '.requestSubmit(); true');
    await until('model checked and key cleared', () => S(query + ".querySelector('output').dataset.state==='connected' && !" + query + ".querySelector('input').value"));
    await snap('connect');
    await resize(460, 710); await snap('connect-narrow'); await resize(...size);
    await S("document.querySelector('#welcomeCard footer .lead').click();true");
    await until('open Settings', () => tabs.list().tabs.some(t => t.id === tabs.activeId() && t.internal === 'settings'));
    const id = tabs.activeId(); await loaded(id); const view = tabs.viewOf(id), I = code => view.webContents.executeJavaScript(code);
    await until('rate control', () => I("!!document.getElementById('aiSetupModel')?.offsetWidth"));
    await fitView(owner.shellView); await fitView(view);
    await snap('setup-dark');
    await readOnly(async () => {
      await I("aiFeatures.click();true");
      await until('setting failed', () => I("aiFeatures.checked && !!aiFeaturesError.offsetHeight"));
      await snap('setup-readonly');
    });
    store.set('aiFeatures', { enabled: true });
    const search = term => I("settingsSearch.focus();settingsSearch.value="+JSON.stringify(term)+";settingsSearch.dispatchEvent(new Event('input'));true");
    await search('Ghost tabs'); await snap('settings-ghost');
    await search('gesture video preferences'); await snap('settings-section');
    await search('monthly per provider'); await snap('settings-match');
    await I("openSettingsSection('spending');true"); await snap('settings-limits');
    await I("openSettingsSection('ai');true");
    looks.configure({ theme: 'dot-light' }); await sleep(settle);
    await snap('setup-light');
    await I("openSettingsSection('spending');true");
    await resize(760, 520); await fitView(view); await snap('settings-compact');
    await search('tab'); await snap('settings-results');
    await I("openSettingsSection('ai');true");
    await resize(520, 740); await fitView(view); await snap('setup-narrow');
    await resize(...size); await fitView(view);
    await I("document.getElementById('aiSetupUse').click();true");
    await until('default applied to fake endpoint', () => store.get('ai.mode') === 'paid' && I("document.getElementById('aiSetup').hidden"));
    await snap('setup-ready');
    // Populate only this renderer with a large catalog. No model or key
    // change leaves the page. Include duplicate names and unknown rates.
    await I(`(() => {
      window.setupCatalog = { presets: S.presets, agentDefault: S.agentDefault, saved: S.settings.agentModel };
      const a = S.presets.find(p => p.id === 'openai');
      S.presets = [{ ...a, models: [
        { id: 'studio-mini', inPrice: .25, outPrice: 1.5 },
        { id: 'studio-plus', inPrice: 2, outPrice: 8 },
        { id: 'studio-preview' },
        { id: 'canvas-small', free: true },
        { id: 'canvas-large', inPrice: 1, outPrice: 5 }
      ]}, { id: 'groq', label: 'Groq', keySet: true, at: 1, models: [
        { id: 'studio-mini', inPrice: .15, outPrice: .85 },
        { id: 'studio-plus', inPrice: 1.92, outPrice: 7.5, est: true },
        { id: 'motion', inPrice: 1, outPrice: 5 },
        { id: 'motion-preview', free: true }
      ]}];
      S.agentDefault = S.settings.agentModel = { preset: 'groq', model: 'studio-mini' };
      EpochAISettings.defaults();
      return true;
    })()`);
    const openModels = async () => {
      await I("document.querySelector('[data-job=agent] .ai-pick').click();true");
      await until('searchable model picker', () => I("!!document.querySelector('.ai-pick-menu:popover-open input')"));
    };
    const closeModels = () => I("document.querySelector('.ai-pick-menu:popover-open')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));true");
    const findModels = term => I("(()=>{const b=document.querySelector('.ai-pick-menu:popover-open input');b.value="+JSON.stringify(term)+";b.dispatchEvent(new Event('input',{bubbles:true}));return true})()");
    await snap('models-roles');
    await openModels();
    await findModels('studio');
    await snap('models-search');
    await closeModels();
    await I("aiOtherDefaults.open=true;true");
    await snap('models-more');
    await I("aiOtherDefaults.open=false;true");
    looks.configure({ theme: 'dot-dark' }); await sleep(settle);
    await resize(410, 745); await fitView(view);
    await I("openSettingsSection('ai');true");
    await snap('models-compact');
    await openModels();
    await findModels('studio');
    await snap('models-search-compact');
    await findModels('missing');
    await snap('models-empty');
    await closeModels();
    await I("S.presets[1].keySet=false;S.agentDefault={preset:'openai',model:'studio-mini'};EpochAISettings.defaults();true");
    await snap('models-fallback');
    await resize(...size); await fitView(view);
    looks.configure({ theme: 'dot-light' }); await sleep(settle);
    await snap('models-fallback-light');
    await I("S.presets=setupCatalog.presets;S.agentDefault=setupCatalog.agentDefault;S.settings.agentModel=setupCatalog.saved;delete window.setupCatalog;EpochAISettings.defaults();true");
    await I("document.getElementById('aiAddProvider').open=true;document.getElementById('aiAddProvider').scrollIntoView({block:'start'});true");
    await snap('settings-add');
    await I("document.querySelector('#aiAddProvider .ai-key-editor').open=true;true");
    await snap('settings-key');
  } finally {
    await S('window.epochWelcome.close(false,false).then(()=>true)').catch(() => {});
    for (const wc of fitted) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
    owner.win.setContentSize(...size); owner.win.setMinimumSize(...minimum); owner.win.emit('resize');
    for (const [k, v] of Object.entries(saved)) store.set(k, v);
    for (const t of tabs.list().tabs) if (!before.has(t.id) && !t.isHome) tabs.close(t.id);
    if (tabs.has(previous)) tabs.activate(previous);
    looks.configure(look);
    await fake.close();
  }
};
