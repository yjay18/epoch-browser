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

  // Selected shot passes enter in City; verify explicit Dotted setup and cleanup.
  for (const failHome of [false, true]) {
    let theme = 'city', fixed = false, restored = 0; const captures = [];
    const shell = { isDestroyed: () => false, executeJavaScript: async () => true }, home = { ...shell }, settingsWC = { ...shell };
    const shot = isolated('test/shotAiOff.js', {
      '../settings-store': { of: () => A },
      '../home-themes': { of: () => ({ state: { theme } }), configure: (_P, patch) => { theme = patch.theme; } },
      './home-harness': { homeReady: wc => wc === home && theme === 'dotted' && fixed }
    });
    const run = shot({ p: 'fixture-', profile: P, owner: { shellView: { webContents: shell, getBounds: () => ({}) } },
      tabs: { openSettings: () => 2, create: options => { assert.equal(options.homeDefault, false); fixed = true; return 1; }, activate() {},
        wcOf: id => id === 1 ? home : settingsWC, viewOf: () => ({ getBounds: () => ({}) }), has: () => true, close() {} },
      loaded: async () => {}, until: async (_label, ready) => { assert(await ready()); }, fit: async () => {}, unfit: async () => { restored++; },
      sleep: async () => {}, settle: 0, shoot: async name => { captures.push(name); if (failHome && name.endsWith('-home')) throw Error('capture fixture'); }
    });
    if (failHome) await assert.rejects(run, /capture fixture/); else await run;
    assert.equal(theme, 'city'); assert.equal(A.get('aiFeatures.enabled'), false); assert.equal(restored, 3); assert.equal(captures.length, 3);
  }

  const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  const gate = new RegExp(main.match(/!settings.aiOn\(\) && \(\/(.*?)\/\.test\(channel\)/)[1]);
  for (const channel of ['dashboard:chat', 'dashboard:generate', 'looks:change', 'watch:refind', 'sketch:start', 'lab:open', 'listen:confirm-notes', 'media:arm-mic']) assert(gate.test(channel), channel);
  for (const channel of ['widget:refresh', 'watch:pick', 'recall:suggest', 'recall:open-page', 'recall:search']) assert(!gate.test(channel), channel);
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
