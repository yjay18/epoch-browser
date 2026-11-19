// Hidden onboarding acceptance. Disposable profiles, mocked secrets and loopback model lists only.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke, BASE }) => {
  const store = require('../settings-store').of(P0), savedAI = store.get('aiFeatures'), savedTour = store.get('tour');
  const previousTab = tabs.activeId(), beforeTabs = new Set(tabs.list().tabs.map(t => t.id));
  const owner = mainExports.windowOf(P0), shell = owner.shellView.webContents;
  const fake = await require('./welcome-fixture')();
  const button = async label => { if (label==='Next' || label==='Finish') await until(() => S("!document.getElementById('tourNext').disabled")); return S(`[...document.querySelectorAll('#welcomeCard button')].find(b=>(b.querySelector('strong')?.textContent || b.textContent)===${JSON.stringify(label)})?.click(); true`); };
  const mode = value => until(() => S(`document.getElementById('welcomeOverlay').dataset.mode===${JSON.stringify(value)}`));
  const keyRow = async (id, key) => {
    await S(`(()=>{const row=document.querySelector('.welcome-provider[data-provider="${id}"]');row.querySelector('input').value=${JSON.stringify(key)};row.requestSubmit();return true})()`);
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
    check('setup lists Paid before Free in registry order', await S("JSON.stringify([...document.querySelectorAll('.welcome-provider')].map(n=>n.dataset.provider))===JSON.stringify(['anthropic','openai','openrouter','deepseek','opencode','commandcode','gemini','groq','cerebras','mistral','ollama']) && [...document.querySelectorAll('.welcome-group h2')].map(n=>n.textContent).join(',')==='Paid,Free'"));
    check('Continue waits for a connection', await S("[...document.querySelectorAll('#welcomeCard button')].find(b=>b.textContent==='Continue').disabled"));
    check('key field is password and clears before network', await S("document.querySelector('.welcome-provider[data-provider=groq] input').type==='password'"));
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
    await S("window.dotWelcome.close();true");
    await mainExports.showMinimalStart(owner);
    await S("document.getElementById('welcomeCard').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));true");
    check('welcome Escape keeps AI on with no tour', await mode('') && require('../settings-store').aiOn());
    store.set('aiFeatures', {enabled:false});
    check('welcome key writes refuse AI off', (await invoke('keys:set', shell, {provider:'groq',key:fake.valid,welcome:true})).error==='ai-off');
    check('tour never writes other settings', unchanged(store.all()) === before);
    check('welcome checks ran to the end', true);
  } finally {
    await S("window.dotWelcome.close(false);true").catch(() => {});
    store.set('aiFeatures', savedAI); store.set('tour', savedTour);
    for (const t of tabs.list().tabs) if (!beforeTabs.has(t.id) && !t.isHome) tabs.close(t.id);
    if (tabs.has(previousTab)) tabs.activate(previousTab);
    await fake.close();
  }
};
