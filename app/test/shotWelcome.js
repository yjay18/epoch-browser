// Four welcome/tour scenes using the same loopback setup as hidden acceptance, with fake keys only.
'use strict';
module.exports = async ({ p, profile, until, shoot, sleep, settle, owner, fit }) => {
  const store = require('../settings-store').of(profile), savedAI = store.get('aiFeatures'), savedTour = store.get('tour');
  const looks = require('../plugins').of(profile), savedLook = looks.data.theme;
  const fake = await require('./welcome-fixture')(['gemini', 'groq']), S = code => owner.shellView.webContents.executeJavaScript(code);
  const click = label => S(`[...document.querySelectorAll('#welcomeCard button')].find(b=>(b.querySelector('strong')?.textContent || b.textContent)===${JSON.stringify(label)}).click(); true`);
  const capture = async name => { await sleep(settle); await shoot(p + name, [], { on: owner }); };
  try {
    store.set('aiFeatures', { enabled: true });
    await require('../main').showMinimalStart(owner);
    await until('welcome sheet', () => S("document.getElementById('welcomeOverlay').dataset.mode==='welcome'"));
    await until('welcome native overlay', () => owner.overlayOpen && owner.shellView.getBounds().height > 200);
    await fit(owner.shellView.webContents, owner.shellView.getBounds());
    looks.configure({ theme: 'dot-light' });
    await until('welcome light look', () => S("document.documentElement.dataset.dotTheme==='dot-light'"));
    await capture('welcome');
    await click('With AI');
    await until('provider rows', () => S("!!document.querySelector('.welcome-provider[data-provider=gemini] input')"));
    for (const [id, key, state] of [['gemini',fake.valid,'connected'], ['groq',fake.wrong,'error']]) {
      await S(`(()=>{const row=document.querySelector('.welcome-provider[data-provider="${id}"]');row.querySelector('input').value=${JSON.stringify(key)};row.requestSubmit();return true})()`);
      await until(id + ' welcome model list ' + state, () => S(`document.querySelector('.welcome-provider[data-provider="${id}"] output').dataset.state===${JSON.stringify(state)}`));
    }
    // Both result rows in view; no password value remains in the scene.
    await until('provider list starts at the top', () => S("document.getElementById('welcomeBody').scrollTop===0"));
    looks.configure({ theme: 'dot-dark' });
    await until('provider dark look', () => S("document.documentElement.dataset.dotTheme==='dot-dark'"));
    await capture('welcome-providers');
    await click('Continue');
    for(let i=0;i<6;i++) await click('Next');
    await until('AI Ask spotlight', () => S("document.getElementById('welcomeOverlay').dataset.target==='ask'"));
    await capture('tour-ai');
    await S("window.dotWelcome.close(false, false);true");
    store.set('aiFeatures', { enabled: false });
    await until('minimal tour mode', () => S("document.documentElement.dataset.dotAi==='off'"));
    await S("window.dotWelcome.start();true");
    looks.configure({ theme: 'dot-light' });
    await until('tour light look', () => S("document.documentElement.dataset.dotTheme==='dot-light'"));
    await capture('tour-quick');
    await S("window.dotWelcome.close(false, false).then(() => true)");
    await until('welcome DOM hidden and native modal released', () => S("document.getElementById('welcomeOverlay').hidden").then(hidden => hidden && !owner.welcomeModal));
  } finally {
    await S("window.dotWelcome.close(false, false);true").catch(() => {});
    looks.configure({ theme: savedLook });
    store.set('aiFeatures', savedAI); store.set('tour', savedTour); await fake.close();
  }
};
