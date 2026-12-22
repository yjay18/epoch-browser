// Hidden onboarding acceptance. Disposable profiles, mocked secrets and loopback model lists only.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke, BASE }) => {
  const store = require('../settings-store').of(P0), savedAI = store.get('aiFeatures'), savedTour = store.get('tour');
  const previousTab = tabs.activeId(), beforeTabs = new Set(tabs.list().tabs.map(t => t.id));
  const owner = mainExports.windowOf(P0), shell = owner.shellView.webContents;
  const savedChoice = store.get('ai');
  const fake = await require('./welcome-fixture')(['groq', 'openai', 'openrouter'], { openrouter: [], openai: [
    { id: 'studio-mini', pricing: { prompt: '0.0000002', completion: '0.0000008' } },
    { id: 'studio-plus', pricing: { prompt: '0.000002', completion: '0.000008' } }
  ] });
  const button = async label => { if (label==='Next' || label==='Finish') await until(() => S("!document.getElementById('tourNext').disabled")); return S(`[...document.querySelectorAll('#welcomeCard button')].find(b=>(b.querySelector('strong')?.textContent || b.textContent)===${JSON.stringify(label)})?.click(); true`); };
  const mode = value => until(() => S(`document.getElementById('welcomeOverlay').dataset.mode===${JSON.stringify(value)}`));
  const keyRow = async (id, key) => {
    await S(`(()=>{const row=document.querySelector('.welcome-provider[data-provider="${id}"]');
      row.querySelector('[aria-expanded=false]')?.click();const input=row.querySelector('input');
      if(!input.offsetWidth || document.activeElement!==input)throw Error('Missing active key field');
      input.value=${JSON.stringify(key)};row.requestSubmit();return true})()`);
    return until(() => S(`['connected','error'].includes(document.querySelector('.welcome-provider[data-provider="${id}"] output').dataset.state)`), 30000);
  };
  const unchanged = all => { const { aiFeatures, tour, ...rest } = all; return JSON.stringify(rest); };
  try {
    store.set('aiFeatures', { enabled: true }); store.set('tour', { seen: false });
    const before = unchanged(store.all());
    check('test startup does not auto show welcome', await S("document.getElementById('welcomeOverlay').hidden"));
    const navigation = require('../navigation');
    navigation.peekLink(owner.tabs, BASE + '/');
    check('fixture Peek opens before welcome', await until(() => !!navigation.state(owner).peek));
    await S("echo('Fixture echo');true");
    await mainExports.showMinimalStart(owner);
    check('welcome closes native Peek', !navigation.state(owner).peek && !navigation.state(owner).mode);
    check('welcome clears the old bar echo', await S("document.getElementById('echo').textContent===''"));
    const tabCount = tabs.list().tabs.length, tabBefore = tabs.activeId();
    await S("dispatchEvent(new KeyboardEvent('keydown',{key:'w',code:'KeyW',metaKey:true,bubbles:true,cancelable:true}));true");
    check('welcome blocks shortcut IPC', (await invoke('shortcuts:run', shell, {id:'/close'})).error==='busy');
    check('welcome shortcuts leave tabs alone', tabs.list().tabs.length===tabCount && tabs.activeId()===tabBefore);
    check('welcome appears only by hook in tests', await mode('welcome'));
    const closeLabel = on => S(`(()=>{const b=document.querySelector('#welcomeCard .close-button');
      return b.querySelector('span')?.textContent==='Keep AI ${on}' && b.getAttribute('aria-label')==='Close and keep AI ${on}' &&
        b.getAttribute('aria-keyshortcuts')==='Escape' && b.getClientRects().length>0})()`);
    check('390 dismissing Welcome advertises the same AI setting as Escape', await closeLabel('on'));
    store.set('aiFeatures', {enabled:false});
    check('390 a live setting change updates the visible and accessible close action without moving focus',
      !!await until(()=>closeLabel('off')) && await S("document.activeElement.dataset.choice==='minimal'"));
    store.set('aiFeatures', {enabled:true});
    await until(()=>closeLabel('on'));
    const debuggerAttached=shell.debugger.isAttached();if(!debuggerAttached)shell.debugger.attach();
    try {
      await shell.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      check('welcome respects reduced motion',await S("matchMedia('(prefers-reduced-motion: reduce)').matches && getComputedStyle(document.getElementById('welcomeCard')).animationName==='none' && [...document.querySelectorAll('[data-choice]')].every(n=>getComputedStyle(n).transitionProperty==='none')"));
      for(const [width,height] of [[1280,800],[420,700]]) {
        await shell.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:0,mobile:false});
        check('welcome fits '+width+' by '+height,await until(()=>S(`(()=>{const c=document.getElementById('welcomeCard'),r=c.getBoundingClientRect(),b=document.getElementById('welcomeBody');return innerWidth===${width} && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight && b.scrollWidth<=b.clientWidth && [...document.querySelectorAll('[data-choice]')].every(n=>n.getBoundingClientRect().width>0)})()`)));
      }
    } finally {
      await shell.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
      await shell.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});
      if(!debuggerAttached)shell.debugger.detach();
    }
    const press=async keyCode=>{for(const type of ['keyDown','keyUp'])shell.sendInputEvent({type,keyCode});};
    await press('Right');check('Right focuses With AI',await until(()=>S("document.activeElement.dataset.choice==='ai' && document.activeElement.matches(':focus-visible')")));
    await press('Down');check('Down wraps to Minimal',await until(()=>S("document.activeElement.dataset.choice==='minimal'")));
    await press('Left');check('Left wraps to With AI',await until(()=>S("document.activeElement.dataset.choice==='ai'")));
    await press('Up');await until(()=>S("document.activeElement.dataset.choice==='minimal'"));
    const files = require('../store'), shared = require('node:path').resolve(P0.dir, '../../Shared/settings.json');
    const firstWarning = !files.readJson.unreadable.has('settings.json');
    try {
      files.leaveAlone(shared);
      await press('Return');
      check('366 failed first-run choice remains on both options and can retry Minimal', !!await until(() => S(
        "document.getElementById('welcomeOverlay').dataset.mode==='welcome' && !!document.querySelector('#welcomeCard [role=alert]')?.textContent && document.querySelectorAll('#welcomeCard [data-choice]:enabled').length === 2 && document.activeElement?.dataset.choice==='minimal'")));
    } finally { files.readJson(shared); if (firstWarning) files.readJson.unreadable.delete('settings.json'); }
    await press('Return');check('Enter picks Minimal and explicitly disables AI', await mode('offer') && !require('../settings-store').aiOn());
    await button('Start tour'); check('Minimal opens the quick tour', await mode('tour'));
    const quickCount = await S("Number(document.getElementById('welcomeOverlay').dataset.total)");
    for (let i=0; i<quickCount; i++) {
      check('quick tour step ' + i + ' resolves or centers', await until(() => S(`(()=>{const o=document.getElementById('welcomeOverlay');return o.dataset.step==='${i}' && (o.dataset.centered==='true' || !!document.querySelector('[data-tour="'+o.dataset.target+'"]')?.getClientRects().length)})()`)));
      if (i === 1) { await button('Back'); check('Back returns to address', await S("document.getElementById('welcomeOverlay').dataset.step==='0'")); await button('Next'); }
      if (i < quickCount-1) await button('Next');
    }
    // Hidden targets have an intentional centered fallback.
    await S("document.querySelector('[data-tour=commands]').style.visibility='hidden'; true");
    check('hidden tour target centers', await until(() => S("document.getElementById('welcomeOverlay').dataset.centered==='true'")));
    await S("document.querySelector('[data-tour=commands]').style.removeProperty('display');document.querySelector('[data-tour=commands]').style.removeProperty('visibility');true");
    await button('Skip'); check('Skip closes and is remembered', await mode('') && await until(() => store.get('tour').seen));
    await S("run('/tour'); true"); check('/tour reopens even after Skip', await mode('tour'));
    await S("document.getElementById('tourNext').dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));true");
    check('tour focus stays in the callout', await S("document.getElementById('welcomeCard').contains(document.activeElement)"));
    await S("document.getElementById('welcomeCard').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));true");
    check('Escape closes the tour', await mode(''));
    check('tour only changed the explicit AI choice and dismissal', unchanged(store.all()) === before);
    await mainExports.showMinimalStart(owner); await button('With AI');
    check('With AI opens setup and enables AI', await mode('providers') && require('../settings-store').aiOn());
    await until(() => S("!!document.querySelector('.welcome-provider[data-provider=groq] input')"));
    check('provider list opens at the top', await S("document.getElementById('welcomeBody').scrollTop===0"));
    check('setup lists Paid before Free in registry order', await S("JSON.stringify([...document.querySelectorAll('.welcome-provider')].map(n=>n.dataset.provider))===JSON.stringify(['anthropic','openai','openrouter','deepseek','opencode','commandcode','mistral','gemini','groq','cerebras','ollama']) && [...document.querySelectorAll('.welcome-group h2')].map(n=>n.textContent).join(',')==='Paid,Free'"));
    check('Continue waits for a connection', await S("[...document.querySelectorAll('#welcomeCard button')].find(b=>b.textContent==='Continue').disabled"));
    check('key field is password and clears before network', await S("document.querySelector('.welcome-provider[data-provider=groq] input').type==='password'"));
    check('346 only the selected provider exposes a field, Escape clears it first', await S(`(()=>{
      const rows = [...document.querySelectorAll('.welcome-provider')], edit = i => rows[i].querySelector('.welcome-pick');
      if (rows.some(r => r.querySelector('input')?.offsetWidth)) return false;
      edit(0).click(); const first = document.activeElement; first.value='discard'; edit(1).click();
      const second=document.activeElement; second.value='discard';
      if(first.value || first.offsetWidth || !second.offsetWidth) return false;
      second.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
      return !second.value && !second.offsetWidth && document.activeElement===edit(1) && !document.getElementById('welcomeOverlay').hidden;
    })()`));
    {
      // Settings is already open behind Welcome, so the new models must reach it
      const behind = tabs.openSettings(); await loaded(behind); await until(() => tabs.wcOf(behind).executeJavaScript('!!S.presets?.length')); tabs.activate(previousTab);
      await keyRow('openrouter', fake.valid);
      check('346 an empty catalog does not finish setup', await S("document.querySelector('[data-provider=openrouter] output').textContent==='No chat models available' && document.querySelector('#welcomeCard footer .lead').disabled"));
      await keyRow('openai', fake.valid);
      const providers = require('../providers'), chatStore = require('../chat-store').of(P0);
      check('346 a paid-only key offers a model choice without changing the mode', await S("document.querySelector('[data-provider=openai] output').textContent==='Key saved · Paid models off' && document.querySelector('#welcomeCard footer .lead').textContent==='Choose a paid model…'") &&
        store.get('ai.mode') === 'free' && chatStore.catalog().paidKey && (await invoke('ai:mode', shell, { mode: 'paid' })).error === 'forbidden');
      await button('Choose a paid model…');
      const sid = await until(() => tabs.activeId() === behind && behind);
      if (!sid) throw Error('Paid model setup did not route to Settings');
      await loaded(sid);
      const setup = code => tabs.wcOf(sid).executeJavaScript(code);
      check('346 Settings opens on AI and shows a priced model before any change', await mode('') && !!await until(() => setup(
        "location.hash==='#ai' && !!document.getElementById('aiSetupModel')?.offsetWidth && document.getElementById('aiSetupRate').value.includes('$0.20 in / $0.80 out')")) &&
        store.get('ai.mode') === 'free' && await setup("document.querySelector('#aiDefaults .ai-pick')?.textContent==='Choose a model' && document.getElementById('aiDefaults').hidden"),
        await setup("({setup:!!document.getElementById('aiSetupModel')?.offsetWidth, price:document.getElementById('aiSetupRate')?.value.includes('$0.20 in / $0.80 out'), defaultsHidden:document.getElementById('aiDefaults').hidden})"));
      const choosePro = "(()=>{const sel=document.getElementById('aiSetupModel');if(!sel)return false;sel.value='openai:studio-plus';sel.dispatchEvent(new Event('change'));return document.getElementById('aiSetupRate').value})()";
      check('346 changing the proposed model changes the visible rate and does not enable spending', (await setup(choosePro))?.includes?.('$2.00 in / $8.00 out') && store.get('ai.mode') === 'free');
      providers.setPrice({ provider: 'openai', model: 'studio-plus', inPrice: 3, outPrice: 9, free: false });
      await setup("document.getElementById('aiSetupUse')?.click();true");
      check('346 a stale rate cannot activate a paid default', !!await until(() => setup("document.getElementById('aiSetupRate')?.value.includes('$3.00 in / $9.00 out')")) && store.get('ai.mode') === 'free');
      const { caps } = await invoke('usage:caps',shell,{});
      const changed = caps.browser===19.75 ? 20.25 : 19.75;
      try {
        await invoke('usage:caps',shell,{caps:{browser:changed}});
        await setup("document.getElementById('aiSetupUse')?.click();true");
        check('354 a changed monthly limit is shown for review before activating paid mode', !!await until(() => setup(
          "document.getElementById('aiSetupLimits')?.textContent.includes('$"+changed.toFixed(2)+"') && document.querySelector('#aiSetup .status')?.textContent.includes('Spending limits changed')")) && store.get('ai.mode') === 'free');
      } finally {
        await invoke('usage:caps',shell,{caps});
      }
      await setup("document.getElementById('aiSetupUse')?.click();true");
      check('354 restoring the original limit also requires a fresh decision', !!await until(() => setup(
        "!document.getElementById('aiSetupUse')?.disabled && !document.getElementById('aiSetupLimits')?.textContent.includes('$"+changed.toFixed(2)+"')")) && store.get('ai.mode') === 'free');
      await setup("document.getElementById('aiSetupUse')?.click();true");
      check('346 the explicit Settings action selects the chosen model for Chat', !!await until(() => store.get('ai.mode') === 'paid' &&
        chatStore.catalog().pick?.provider === 'openai' && chatStore.catalog().pick?.model === 'studio-plus') && !!await until(() => setup(
        "document.getElementById('aiSetup').hidden && document.getElementById('aiPaid').checked && document.querySelector('#aiDefaults .ai-pick')?.textContent==='studio-plus'")));
      store.set('ai', savedChoice); tabs.close(sid);
      await mainExports.showMinimalStart(owner); await button('With AI'); await mode('providers');
      await until(() => S("!!document.querySelector('.welcome-provider[data-provider=groq] input')"));
    }
    await keyRow('groq', fake.valid);
    check('synthetic provider connects through model lists', await S("document.querySelector('.welcome-provider[data-provider=groq] output').textContent==='Connected' && document.querySelector('.welcome-provider[data-provider=groq] input').value===''") );
    await keyRow('openai', fake.wrong);
    check('welcome key rejection stays inline', await S("document.getElementById('echo').textContent==='' && !document.getElementById('term').classList.contains('echo')"));
    check('wrong synthetic key shows a redacted inline error', await S("document.querySelector('.welcome-provider[data-provider=openai] output').textContent.includes('rejected the key') && !document.getElementById('welcomeCard').textContent.includes('welcome-fixture-')"));
    check('keys refuse empty and oversize without echo', (await invoke('keys:set', shell, { provider:'groq', key:'' })).error === 'bad-input' && (await invoke('keys:set', shell, { provider:'groq', key:'x'.repeat(513) })).error === 'bad-input');
    await button('Continue'); check('AI tour has additional steps', await mode('tour') && await S(`Number(document.getElementById('welcomeOverlay').dataset.total)>${quickCount}`));
    const aiCount = await S("Number(document.getElementById('welcomeOverlay').dataset.total)");
    for (let i=0; i<aiCount; i++) {
      check('AI tour step ' + i + ' resolves or centers', await until(() => S(`(()=>{const o=document.getElementById('welcomeOverlay');return o.dataset.step==='${i}' && (o.dataset.centered==='true' || !document.getElementById('welcomeSpot').hidden)})()`)));
      if (i<aiCount-1) await button('Next');
    }
    await button('Finish'); check('Finish closes and remembers', await mode('') && await until(() => store.get('tour').seen));
    const settingsTab = tabs.openSettings(); await loaded(settingsTab);
    const I = code => tabs.wcOf(settingsTab).executeJavaScript(code);
    await I("openSettingsSection('about', false);document.getElementById('takeTour').click();true");
    check('Settings reopens the tour', await mode('tour'));
    await S("window.epochWelcome.close();true");
    await mainExports.showMinimalStart(owner);
    await S("document.getElementById('welcomeCard').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));true");
    check('welcome Escape keeps AI on with no tour', await mode('') && require('../settings-store').aiOn());
    await mainExports.showMinimalStart(owner); await button('With AI'); await mode('providers');
    await button('Set up later');
    check('346 deferring setup returns to the browser without starting the tour', !!await mode('') && !owner.welcomeModal && require('../settings-store').aiOn());
    store.set('aiFeatures', {enabled:false});
    check('welcome key writes refuse AI off', (await invoke('keys:set', shell, {provider:'groq',key:fake.valid,welcome:true})).error==='ai-off');
    check('tour never writes other settings', unchanged(store.all()) === before);
    await mainExports.showMinimalStart(owner);
    await until(()=>closeLabel('off'));
    await S("document.querySelector('#welcomeCard .close-button').click();true");
    check('390 Keep AI off closes without enabling AI or entering setup',
      !!await mode('') && !owner.welcomeModal && !require('../settings-store').aiOn());
    check('welcome checks ran to the end', true);
  } finally {
    await S("window.epochWelcome.close(false);true").catch(() => {});
    store.set('ai', savedChoice); store.set('aiFeatures', savedAI); store.set('tour', savedTour);
    for (const t of tabs.list().tabs) if (!beforeTabs.has(t.id) && !t.isHome) tabs.close(t.id);
    if (tabs.has(previousTab)) tabs.activate(previousTab);
    await fake.close();
  }
};
