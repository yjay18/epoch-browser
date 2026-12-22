// Browser-wide AI gate checks with memory-only profiles and inert provider transports.
'use strict';
const assert = require('node:assert/strict');
const settings = require('../settings-store');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const requireApp = require('node:module').createRequire(path.join(__dirname, '../main.js'));
function isolated(file, mocks = {}, globals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    module, require: name => Object.hasOwn(mocks, name) ? mocks[name] : requireApp(name),
    AbortController, AbortSignal, URL, Buffer, setTimeout, clearTimeout, setInterval, clearInterval, console, ...globals
  }, { filename: file });
  return module.exports;
}
async function harnessCleanup(store, kind, initial, failure) {
  const agent = require('../agent'), themes = require('../home-themes').create();
  themes.remember({ theme: kind === 'shot' ? 'city' : 'dotted', pinned: null, current: 'kinetic', chosenAt: 123, shape: 4, shuffle: true });
  const savedTheme = themes.state, savedAI = store.get('aiFeatures'), captures = [], checks = [], fitted = new Set();
  const savedActive = initial === 'no-home' ? 2 : 1;
  let current = 'original', active = savedActive, next = 3, template = 'https://fixture.test/?q=%s', closed = 0, board = null, restored = 0;
  const spaces = new Set(['original']), rows = new Map(), originals = [];
  const render = id => ({ isDestroyed: () => !rows.has(id), executeJavaScript: async () => true });
  if (initial !== 'no-home') rows.set(1, { id: 1, space: current, homeItem: true, url: initial, wc: render(1) });
  rows.set(2, { id: 2, space: current, url: 'owner-settings', wc: render(2) });
  for (const row of rows.values()) originals.push({ ...row });
  const add = (url, homeItem = false) => {
    const id = next++; rows.set(id, { id, space: current, url, homeItem, wc: render(id) }); active = id;
    themes.arrive('newtab', 9999, () => 0); return id;
  };
  const home = () => [...rows.values()].find(r => r.space === current && r.homeItem)?.id;
  const tabs = {
    currentSpace: () => current, activeId: () => active, has: id => rows.has(id),
    spaces: { create: () => { spaces.add('fixture'); return 'fixture'; }, ids: () => [...spaces], has: id => spaces.has(id), remove: id => spaces.delete(id) },
    setSpace: id => { current = id; active = [...rows.values()].find(r => r.space === id)?.id; if (!active) add('home', true); },
    activate: id => { assert(rows.has(id)); active = id; current = rows.get(id).space; },
    homeTab: ({ create = false } = {}) => home() ?? (create ? add('home', true) : null),
    create: options => { if (options?.url) return add(options.url); assert.equal(options.homeDefault, false); return (active = home() ?? add('home', true)); },
    openSettings: () => add('settings'), wcOf: id => rows.get(id)?.wc ?? null, viewOf: () => ({ getBounds: () => ({}) }),
    list: () => ({ tabs: [...rows.values()].filter(r => r.space === current) }),
    close: id => { if (rows.get(id)?.homeItem && spaces.has(current)) return false; return rows.delete(id); },
    forgetSpace: id => { assert(!spaces.has(id)); for (const row of rows.values()) if (row.space === id) rows.delete(row.id); },
    setSearchTemplate: value => { template = value; }
  };
  const shell = { isDestroyed: () => false, executeJavaScript: async code => {
    if (code.includes("run('ordinary fixture search')")) {
      const row = rows.get(active); if (row.url === 'settings') row.wc = null;
      row.url = 'http://fixture.test/?q=ordinary+fixture+search';
      if (failure === 'search') throw Error('injected search');
    }
    if (code.startsWith('!!document.getElementById(')) return store.get('aiFeatures.enabled');
    return true;
  } };
  const owner = { shellView: { webContents: shell, getBounds: () => ({}) }, prompts: new Map(), dashboardId: 'original-board', dashboardName: 'Original board' };
  const mainExports = { windowOf: () => owner };
  const boards = { state: { revision: 0 }, create: () => (board = { id: 'fixture-board' }), remove: () => { board = null; } };
  const mocks = {
    '../settings-store': { aiOn: settings.aiOn, of: () => ({ get: key => store.get(key), set: (...args) => store.set(...args), searchTemplate: () => template }) },
    '../main': mainExports,
    '../home-themes': { of: () => themes }, '../agent': agent,
    './shotWelcome': async ({shoot,p}) => { for (const name of ['welcome','welcome-dark','welcome-narrow-dark','welcome-narrow-light','welcome-providers','tour-quick','tour-ai','tour-restyle']) await shoot(p+name); },
    './real-keys': { fakeServers: async () => ({ requests: [], close: async () => { closed++; } }) },
    './home-harness': { homeReady: async wc => themes.state.theme === 'dotted' && current === 'fixture' && wc === tabs.wcOf(home()), removeSpace: require('./home-harness').removeSpace },
    '../dashboards': { of: () => boards, open: () => { owner.dashboardId = board.id; owner.dashboardName = 'Fixture'; return { tabId: home() }; } }
  };
  const provider = { name: 'outer-fixture', available: () => true }, previous = agent.setProvider(provider);
  const driver = isolated('test/' + (kind === 'e2e' ? 'e2eAiOff.js' : 'shotAiOff.js'), mocks);
  const run = driver({ p: 'fixture-', P0: {}, profile: {}, tabs, owner, mainExports, S: shell.executeJavaScript,
    BASE: 'http://fixture.test', loaded: async id => { assert(tabs.wcOf(id)); },
    until: async (label, ready) => { const result = await (ready || label)(); assert(result); return result; },
    check: (name, ok) => {
      assert(ok, name); checks.push(name);
      if ((failure === 'dashboard' && name.includes('refuses dashboard chat')) || (failure === 'end' && name.endsWith('ran to the end'))) throw Error('injected ' + failure);
    },
    invoke: async channel => {
      if (channel === 'settings:set') { store.set('aiFeatures', { enabled: false }); return { ok: true }; }
      if (channel === 'recall:open-page') return { ok: true, id: add('recall') };
      if (channel === 'recall:search' && failure === 'recall') throw Error('injected recall');
      if (['agent:ask', 'chat:bar', 'media:transcribe', 'looks:change', 'dashboard:chat'].includes(channel)) return { error: 'ai-off' };
      return { ok: true, entries: [] };
    },
    fit: async wc => { fitted.add(wc); }, unfit: async wc => { fitted.delete(wc); restored++; }, sleep: async () => {}, settle: 0,
    shoot: async name => { captures.push(name); if (failure && name.endsWith('-' + failure)) throw Error('injected ' + failure); }
  });
  try {
    if (failure) await assert.rejects(run, /injected/); else await run;
    assert.deepEqual([...rows.values()], originals, kind + ' restores all original tabs/renderers');
    assert.deepEqual([...spaces], ['original']); assert.equal(current, 'original'); assert.equal(active, savedActive);
    assert.deepEqual(themes.state, savedTheme); assert.deepEqual(store.get('aiFeatures'), savedAI);
    assert.equal(template, 'https://fixture.test/?q=%s'); assert.equal(board, null);
    assert.equal(owner.dashboardId, 'original-board'); assert.equal(owner.dashboardName, 'Original board');
    assert.equal(fitted.size, 0); assert.equal(closed, kind === 'e2e' ? 1 : 0);
    assert.equal(owner.prompts.size, 0, 'first-launch cards always settle during cleanup');
    if (kind === 'shot') assert.equal(restored, failure === 'welcome' ? 1 : failure === 'settings' ? 2 : 3);
    assert.equal(agent.setProvider(previous), provider, 'restores exact harness provider');
    if (!failure) assert(kind === 'e2e' ? checks.includes('AI off checks ran to the end') : captures.length === 11);
  } finally { agent.setProvider(previous); store.set('aiFeatures', savedAI); }
}
async function regressions(A) {
  const source = fs.readFileSync(path.join(__dirname, '../agent.js'), 'utf8');
  let calls = 0;
  const post = vm.runInNewContext(source.slice(source.indexOf('async function post('), source.indexOf('\nconst count =')) + '\npost', {
    require: () => settings, AbortSignal, API_TIMEOUT_MS: 1000, NET_RETRY_MS: 0,
    fetch: async () => { calls++; return { ok: false, status: 503, headers: { get: () => '0' }, text: async () => '' }; },
    setTimeout: resolve => { A.set('aiFeatures', { enabled: false }); resolve(); }
  });
  await assert.rejects(post('https://fixture.test', {}, {}, {}), /AI features are off/);
  assert.equal(calls, 0, 'off refuses before the first fetch');
  for (const status of [429, 503]) {
    // Exercise the actual provider post function across its retry delay.
    calls = 0; A.set('aiFeatures', { enabled: true });
    const retry = vm.runInNewContext(source.slice(source.indexOf('async function post('), source.indexOf('\nconst count =')) + '\npost', {
      require: () => settings, AbortSignal, API_TIMEOUT_MS: 1000,
      fetch: async () => { calls++; return { ok: false, status, headers: { get: () => '0' }, text: async () => '' }; },
      setTimeout: resolve => { A.set('aiFeatures', { enabled: false }); resolve(); }
    });
    await assert.rejects(retry('https://fixture.test', {}, {}, {}), /AI features are off/);
    assert.equal(calls, 1, 'zero retry fetches after disable on ' + status);
  }
  const agent = require('../agent'), usage = require('../usage'), checkCap = usage.checkCap;
  let entered, signal; const started = new Promise(resolve => { entered = resolve; });
  usage.checkCap = () => null; A.set('aiFeatures', { enabled: true });
  agent.setProvider({ name: 'ai-off-fixture', available: () => true, complete: r => { signal = r.signal; entered(); return new Promise(() => {}); } });
  try {
    const pending = agent.oneShot({ prompt: 'fixture' }); await started;
    A.set('aiFeatures', { enabled: false });
    assert(signal.aborted, 'standalone oneShot transport aborts');
    assert.equal((await pending).error, 'stopped');
  } finally { usage.checkCap = checkCap; agent.setProvider(null); }

  const teach = require('../teach'), routines = require('../routines'), clearTest = routines.clearTest, P = { id: 'teach-ai-off' };
  let cleared = 0; routines.clearTest = () => { cleared++; };
  const rec = { steps: [{ kind: 'click', name: 'Fixture' }], end() { this.ended = true; } };
  const draft = { value: { name: 'Fixture draft' } };
  teach.records.set(P.id, rec); teach.drafts.set(P.id, draft);
  try {
    teach.pause(P); assert(rec.ended); assert.equal(rec.steps.length, 1);
    assert.equal(teach.records.get(P.id), rec); assert.equal(teach.drafts.get(P.id), draft);
    const pending = { pending: true, ac: new AbortController(), abstract: [...rec.steps] }; teach.drafts.set(P.id, pending);
    teach.pause(P); assert(pending.ac.signal.aborted); assert.equal(pending.pending, false); assert.equal(pending.abstract.length, 1);
    assert.equal(cleared, 0, 'disable retains successful routine tests');
  } finally { teach.records.delete(P.id); teach.drafts.delete(P.id); routines.clearTest = clearTest; }

  // Real refresh/tick code, with inert page and local-script adapters.
  const watch = { id: 'watch', type: 'watch', title: 'Fixture', data: { value: '1' }, watch: { url: 'https://fixture.test', locator: { css: '#value' }, interval: 5, autoRefind: true, alert: { kind: 'change' }, history: [] } };
  const local = { id: 'local', type: 'stat', data: { value: 0 }, computed: { layer: 'javascript' }, schedule: 5 };
  const recipe = { id: 'recipe', type: 'stat', recipe: {}, runtime: { status: 'paused' }, schedule: 5 };
  const widgets = [recipe, watch, local]; let reads = 0, scripts = 0, value = '2';
  const store = { state: { prefs: {}, dashboards: [{ id: 'fixture', widgets }] }, draftOf: () => null,
    find: id => ({ widget: widgets.find(w => w.id === id), dashboard: { id: 'fixture' } }), update: (id, fn) => fn(widgets.find(w => w.id === id)) };
  const service = isolated('widget-service.js', { './dashboards': { of: Object.assign(() => store, { has: () => true }) },
    './lab': { refresh: async () => { scripts++; return { value: 42 }; } } });
  service._setDeps({ isOpen: () => true, now: () => 600000, open: () => ({ navigate: async () => ({ ok: true }), exec: async () => { reads++; return value ? { value, locator: watch.watch.locator } : null; }, close() {} }), call: () => assert.fail('model call while off') });
  await service.tick(P); assert.equal(reads, 1); assert.equal(watch.data.value, '2');
  await service.tick(P); assert.equal(scripts, 1); assert.equal(local.data.value, 42);
  value = null; assert((await service.refresh(P, 'watch')).ok); assert.equal(watch.watch.status, 'lost', 'lost locator skips AI re-find while off');
  assert.equal((await service.refresh(P, 'recipe')).error, 'ai-off');

  const { EventEmitter } = require('node:events'), wc = new EventEmitter();
  let translationSignal, requested, stops = 0; const requesting = new Promise(resolve => { requested = resolve; });
  Object.assign(wc, { getURL: () => 'https://fixture.test/article', isDestroyed: () => false, getTitle: () => 'Fixture', mainFrame: { framesInSubtree: [] },
    executeJavaScriptInIsolatedWorld: async (_world, [{ code }]) => {
      const op = [...code.matchAll(/\)\("(start|batch|stop)",/g)].at(-1)?.[1];
      if (op === 'stop') { stops++; return true; }
      return { ok: true, page: op === 'batch' ? [{ id: 'one', text: 'Fixture' }] : true };
    } });
  const reading = isolated('reading.js', { './chat-store': { of: () => ({ requestText: r => { translationSignal = r.signal; requested(); return new Promise(() => {}); } }) } });
  const manager = { activeId: () => 1, list: () => ({ tabs: [{ id: 1, url: wc.getURL() }] }), wcOf: () => wc };
  const dispose = reading.watch(P, 1, wc, () => {});
  try {
    A.set('aiFeatures', { enabled: true }); assert((await reading.translate(P, { language: 'fr' }, manager)).ok); await requesting;
    A.set('aiFeatures', { enabled: false }); assert(translationSignal.aborted); assert(stops > 0, 'disable stops the page translation observer');
  } finally { dispose(); }

  const recall = require('../recall'), R = { id: 'local-recall-fixture' }, prefs = settings.of(R);
  assert(recall.enabled(R) === false); prefs.set('recall', { ...prefs.get('recall'), enabled: true });
  assert(recall.enabled(R), 'local Recall capture remains available while AI is off');
  prefs.set('recall', { ...prefs.get('recall'), enabled: false, offered: false });
  assert.equal((await recall.suggest(R, 'what did I read')).length, 1, 'local Recall offer remains available');
  assert(require('../command-list').available(false).some(c => c.c === '/recall'));

  // Replay both native drivers with inert renderers; failures must release the whole fixture space.
  for (const kind of ['e2e', 'shot']) for (const initial of ['no-home', 'home', 'dashboard']) {
    const failures = kind === 'e2e' ? ['', 'search', 'recall', 'dashboard', 'end'] : ['', 'welcome', 'settings', 'home'];
    for (const failure of failures) await harnessCleanup(A, kind, initial, failure);
  }

  const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  const gate = new RegExp(main.match(/!settings.aiOn\(\) && \(\/(.*?)\/\.test\(channel\)/)[1]);
  for (const channel of ['dashboard:chat', 'dashboard:generate', 'looks:change', 'watch:refind', 'sketch:start', 'lab:open', 'listen:confirm-notes', 'media:arm-mic']) assert(gate.test(channel), channel);
  for (const channel of ['widget:refresh', 'watch:pick', 'recall:suggest', 'recall:open-page', 'recall:search']) assert(!gate.test(channel), channel);

  const tabsNew = main.slice(main.indexOf("handle('tabs:new'"), main.indexOf("\n  handle('tabs:volume'"));
  const navGo = main.slice(main.indexOf("handle('nav:go'"), main.indexOf("\n  for (const [ch, name] of [['nav:back'"));
  const reg = {};
  const fakeM = { activeId: () => 1, normalizeInput: () => ({ ok: true, url: 'file:///pages/chat.html', home: false, internal: 'chat' }), create: () => null, navigate: () => ({ ...settings.AI_OFF }), wcOf: () => null };
  vm.runInNewContext(tabsNew + ';\n' + navGo, {
    handle: (ch, fn) => { reg[ch] = fn; }, M: () => fakeM, str: v => (typeof v === 'string' ? v : null), address: v => (typeof v === 'string' ? v : null), BAD: { ok: false, error: 'bad-input' },
    settings: { AI_OFF: settings.AI_OFF, aiOn: () => false }, tabs: { HOME_LABEL: 'epoch://home' }, history: { of: () => ({ markTyped() {} }) },
    Wof: () => ({}), newTab: () => 1, focusShell() {}
  });
  assert.equal(reg['tabs:new']({ url: 'epoch://chat' }, { profile: { id: 'p' } }).error, 'ai-off', 'tabs:new propagates AI-off refusal');
  assert.equal(reg['nav:go']({ input: 'epoch://chat' }, { profile: { id: 'p' } }).error, 'ai-off', 'nav:go propagates AI-off refusal');
}

(async () => {
  const A = settings.create({ profile: { id: 'ai-a' } }), B = settings.create({ profile: { id: 'ai-b', incognito: true } });
  assert.deepEqual(settings.DEFAULTS.aiFeatures, { enabled: true });
  assert(settings.SHARED_KEYS.includes('aiFeatures'));
  assert.equal(A.set('aiFeatures', { enabled: 'false' }).ok, false);
  const changes = []; B.onChange((key, value) => changes.push({ key, value }));
  let calls = 0; const agent = require('../agent');
  agent.setProvider({ name: 'ai-off-fixture', available: () => true, complete: async () => { calls++; throw Error('unexpected model call'); } });
  const usage = require('../usage'), oldCap = usage.capGate, oldRecord = usage.record; let caps = 0, spends = 0;
  usage.capGate = async () => { caps++; throw Error('unexpected cap prompt'); }; usage.record = () => { spends++; };
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => { calls++; throw Error('unexpected provider request'); };
  try {
    assert(A.set('aiFeatures', { enabled: false }).ok);
    assert.equal(B.get('aiFeatures.enabled'), false);
    assert(changes.some(c => c.key === 'aiFeatures' && c.value.enabled === false));
    assert.throws(() => settings.requireAI(), /AI features are off/);
    assert.equal((await require('../agent').oneShot({ prompt: 'fixture' })).error, 'ai-off');
    assert.equal((await require('../media-ai').text({ id: 'fixture' }, { text: 'fixture' })).error, 'ai-off');
    await assert.rejects(require('../providers').fetchModels({ id: 'anthropic' }), /AI features are off/);
    const commands = require('../command-list');
    assert(!commands.available(false).some(c => c.ai));
    assert(commands.available(false).some(c => c.c === '/reader'));
    assert(commands.available(true).some(c => c.c === '/ask'));
    assert.equal(calls, 0); assert.equal(caps, 0); assert.equal(spends, 0);
    await regressions(A);
  } finally { usage.capGate = oldCap; usage.record = oldRecord; agent.setProvider(null); globalThis.fetch = oldFetch; settings.shared.set('aiFeatures', { enabled: true }); A.dispose(); B.dispose(); }
  console.log('AI off checks passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
