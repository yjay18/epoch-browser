// Node only: tour copy/model, trusted entry points and shared key editor boundary. No Electron or keys on disk.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const { steps } = require('../shell/tour-steps'), providerKey = require('../pages/provider-key');
(async () => {
  const quick = steps(false), ai = steps(true);
  assert(ai.length > quick.length);
  assert(quick.every(s => !s.ai));
  for (const s of ai) {
    assert(s.target && s.title && s.text && ['shell','ai','shield','restyle'].includes(s.route) && s.placement);
    assert(!/[-–—]/.test(s.title + s.text));
    assert(fs.readFileSync(s.route === 'ai' ? 'pages/settings.html' : 'shell/index.html','utf8').includes(`data-tour="${s.target}"`));
  }
  const layout = require('../shell/tour-layout');
  for (const [vw,vh] of [[2000,1300],[1280,800],[900,650]]) {
    for (const box of [{x:vw-185,y:5,width:28,height:28},{x:16,y:5,width:28,height:28},{x:100,y:52,width:vw-200,height:30}]) {
      const placed=layout.place(box,340,170,vw,vh);
      assert(placed.visible);assert(placed.x>=16 && placed.x+340<=vw-16);assert(placed.y>=16 && placed.y+170<=vh-16);
    }
  }
  assert(!layout.place(null,340,170,1280,800).visible);
  assert(!steps(false).some(s=>s.route==='restyle'));
  assert(steps(true).some(s=>s.route==='restyle'));
  const ui = fs.readFileSync('shell/welcome.js','utf8');
  const codeNames = new Set(['aria-hidden','aria-modal','aria-keyshortcuts','.close-button','aria-labelledby','aria-describedby','aria-label','aria-live','aria-expanded','aria-controls','close-button','welcome-choices','welcome-provider','tour-count','data-epoch-ai','welcome-group','welcome-mark','btn welcome-choice','welcome-later','[data-choice]','welcome-key','welcome-pick','welcome-plus','.welcome-pick[aria-expanded=true]']);
  for (const m of ui.matchAll(/'([^'\n]*)'/g)) if (!codeNames.has(m[1])) assert(!/[-–—]/.test(m[1]), 'welcome copy');
  for (const p of require('../providers').PRESETS) { assert(!/[-–—]/.test(p.label)); assert(p.keysUrl || p.docsUrl || p.pricingUrl); }
  const groups = [...ui.match(/for \(const free of \[([^\]]+)\]/)[1].matchAll(/true|false/g)].map(m => m[0] === 'true');
  const presets = require('../providers').PRESETS;
  assert.deepEqual(groups.flatMap(free => presets.filter(p => p.free === free).map(p => p.id)),
    ['anthropic','openai','openrouter','deepseek','opencode','commandcode','mistral','gemini','groq','cerebras','ollama']);
  const writes = [], fields = { value: '' };
  const api = { keys: { set: async (key, provider, scope) => { assert.equal(fields.value, ''); writes.push({ provider, scope }); return { ok: true, set: true }; } } };
  assert.equal((await providerKey.save(api, 'groq', fields)).ok, false); assert.equal(writes.length, 0);
  fields.value = 'synthetic-' + 'a'.repeat(24);
  const result = await providerKey.save(api, 'groq', fields, 'profile');
  assert.deepEqual(result, { ok: true, set: true }); assert.deepEqual(writes, [{ provider:'groq', scope:'profile' }]);
  fields.value = 'synthetic-' + 'b'.repeat(24);
  const rejected = await providerKey.save({keys:{set:async()=>{throw Error('transport failure');}}}, 'groq', fields);
  assert.deepEqual(rejected,{ok:false,error:'internal',message:'Could not save the key'}); assert.equal(fields.value,'');
  // Exercise the real keys:set validation before any storage or secret backend can be reached.
  const source = fs.readFileSync('keys.js','utf8'), handlers = {};
  const registerKeys = vm.runInNewContext(source.slice(source.indexOf('function register(ctx, slotFor)'), source.indexOf('\nmodule.exports')) + '\nregister', {
    readyFor: () => { throw Error('invalid key reached storage'); }
  });
  registerKeys({ handle: (name, fn) => { handlers[name] = fn; } }, () => 'fixture');
  for (const key of ['', ' '.repeat(25), 'x'.repeat(513)]) {
    const r = await handlers['keys:set']({ key }, {});
    assert.equal(r.ok, false); assert(!JSON.stringify(r).includes('x'.repeat(30)));
  }
  const settings = require('../settings-store'), savedAI = settings.shared.get('aiFeatures'), savedTour = settings.shared.get('tour');
  const welcome = {}, menu = [], shell = { setIgnoreMenuShortcuts: value => menu.push(value) }, meta = { W:{ shellView:{ webContents:shell } }, sender:shell, profile:{} };
  require('../welcome').register({ handle:(n,fn)=>{welcome[n]=fn;}, settings });
  try {
    assert.equal(welcome['welcome:visible']({open:true}, {...meta,sender:{}}).error, 'forbidden');
    assert(welcome['welcome:visible']({open:true}, meta).ok); assert.equal(meta.W.welcomeModal, true);
    assert(welcome['welcome:visible']({open:false}, meta).ok); assert.deepEqual(menu,[true,false]);
    assert.equal(welcome['welcome:choose']({choice:'minimal'}, {...meta,sender:{}}).error, 'forbidden');
    assert.equal(welcome['welcome:choose']({choice:'invalid'}, meta).error, 'bad-input');
    assert(welcome['welcome:choose']({choice:'minimal'}, meta).ok); assert.equal(settings.aiOn(), false);
    assert(welcome['welcome:choose']({choice:'ai'}, meta).ok); assert.equal(settings.aiOn(), true);
    assert(welcome['tour:done']({}, {...meta,profile:{incognito:true}}).ok); assert.equal(settings.shared.get('tour').seen, savedTour.seen);
    assert(welcome['tour:done']({},meta).ok); assert.equal(settings.shared.get('tour').seen,true);
  } finally { settings.shared.set('aiFeatures',savedAI); settings.shared.set('tour',savedTour); }
  const main = fs.readFileSync('main.js','utf8');
  assert(main.includes("freshInstall && !settings.shared.get('tour').seen && !SMOKE && !SHOT"));
  assert(!main.includes("require('./minimal-start').show"));
  console.log('welcome ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
