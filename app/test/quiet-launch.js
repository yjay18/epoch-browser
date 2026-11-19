// Node-only fresh/legacy startup and local update retry checks; all filesystem inputs are disposable.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { create } = require('../first-web-page'), minimal = require('../minimal-start');
async function updateRetries(root) {
  // Real register/check/offer path with inert timers, a fake release and no OS commands or network.
  const vm = require('node:vm'), crypto = require('node:crypto'), gate = create();
  const source = fs.readFileSync(path.join(__dirname, '../updates.js'), 'utf8');
  const timers = [], handlers = {}, prompts = [], requests = [], tokenReads = [];
  const P = { id: 'ready', dir: root }, other = { id: 'idle', dir: root };
  let busy = true;
  const asset = Buffer.from('fixture zip'), hash = crypto.createHash('sha512').update(asset).digest('hex');
  const mocks = {
    './keys': { readyFor: async () => {}, get: (_slot, profile) => { tokenReads.push(profile.id); return 'fixture-token'; } },
    './profiles': { list: () => [P, other], isUnlocked: () => true, windowOf: () => ({}) },
    './takeover': { list: () => [] }, './agent': { isBusy: () => busy }, './chat-store': { of: { has: () => false } },
    './settings-store': { of: () => ({ get: () => ({ automatic: true }) }) }, './first-web-page': gate,
    './package.json': { version: '0.1.0' }
  };
  const register = vm.runInNewContext(source.slice(source.indexOf('function register(ctx)'), source.indexOf('\nmodule.exports')) + '\nregister', {
    require: name => { assert(Object.hasOwn(mocks, name), name); return mocks[name]; }, fs, path, crypto,
    process: { platform: 'darwin', arch: 'arm64', execPath: '/fixture/Dot.app/Contents/MacOS/Dot' },
    readJson: () => null, writePrivate: () => {}, sweepOld: () => {}, newer: require('../updates').newer,
    API: 'https://fixture.test', SLOT: 'fixture-slot', MAX: 1024, execFile: async () => {}, verify: async () => {}, zipEntries: () => {},
    request: async url => {
      requests.push(url);
      if (url.endsWith('/releases/latest')) return { tag_name: 'v0.2.0', assets: [{ name: 'dot-update-arm64.json', url: 'manifest' }, { name: 'fixture.zip', url: 'zip' }] };
      if (url === 'manifest') return Buffer.from(JSON.stringify({ version: '0.2.0', arch: 'arm64', vmp: true, sha512: hash, file: 'fixture.zip' }));
      assert.equal(url, 'zip'); return asset;
    },
    setInterval: (run, ms) => { timers.push({ run, ms, interval: true }); return { unref() {} }; },
    setTimeout: (run, ms) => { timers.push({ run, ms }); return { unref() {} }; }
  });
  register({ root, isTest: false, app: { isPackaged: true }, handle: (name, fn) => { handlers[name] = fn; },
    forProfile: () => ({ sendInternal() {}, prompt: async req => { prompts.push(req); return 'later'; } }) });
  assert.deepEqual(timers.map(t => t.ms), [60000, 15000], 'local restart retry timers start before the first web page');
  await handlers['updates:check']({}, { profile: P });
  assert.equal(prompts.length, 0, 'busy owner defers the restart offer');
  assert.equal(handlers['updates:status']({}, { profile: P }).status, 'ready');
  busy = false; requests.length = 0; tokenReads.length = 0;
  timers[0].run(); await new Promise(setImmediate);
  assert.equal(prompts.length, 1, 'ready updates are offered again without any web navigation');
  assert.equal(prompts[0].kind, 'update');
  assert.deepEqual(requests, [], 'automatic release checks stay quiet');
  assert.deepEqual(tokenReads, [], 'automatic token reads also wait for the first web page');
  gate.observe('https://fixture.test/', true); await gate.ready;
  timers[0].run(); await new Promise(setImmediate);
  assert.equal(requests[0], 'https://fixture.test/releases/latest', 'automatic network checks resume after the gate');
  assert.equal(prompts.length, 2, 'the already-offered update is not duplicated');
}
async function run() {
  const gate = create(); let calls = 0;
  gate.ready.then(() => { calls++; });
  for (const url of ['dot://home', 'dot://settings', 'dot-plugin://home/start.html', 'file:///fixture/start.html', 'about:blank', 'data:text/html,fixture', '', null, 'https:////']) {
    assert.equal(gate.observe(url, true), false);
  }
  assert.equal(gate.observe('https://fixture.test/', false), false, 'subframes do not start the session');
  assert.equal(gate.observe('https://fixture.test/#anchor', true, true), false, 'same-document changes do not start it');
  await Promise.resolve(); assert.equal(calls, 0); assert.equal(gate.seen, false);
  assert.equal(gate.observe('http://127.0.0.1/fixture', true), true);
  await gate.ready; assert.equal(calls, 1); assert.equal(gate.seen, true);
  assert.equal(gate.observe('https://fixture.test/', true), false);
  await Promise.resolve(); assert.equal(calls, 1, 'resolves only once across tabs/windows');
  const secure = create(); assert.equal(secure.observe('https://fixture.test/', true), true); await secure.ready;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-quiet-'));
  try {
    assert.equal(minimal.isFreshInstall(dir), true);
    fs.writeFileSync(path.join(dir, 'profiles.json'), '{}');
    assert.equal(minimal.isFreshInstall(dir), false, 'the index alone marks an existing install');
    fs.unlinkSync(path.join(dir, 'profiles.json')); fs.mkdirSync(path.join(dir, 'Profiles'));
    assert.equal(minimal.isFreshInstall(dir), false, 'even an empty Profiles folder marks an existing install');
    fs.writeFileSync(path.join(dir, 'profiles.json'), '{}'); assert.equal(minimal.isFreshInstall(dir), false);
    fs.unlinkSync(path.join(dir, 'profiles.json')); fs.rmdirSync(path.join(dir, 'Profiles'));
    const migration = require('../migrate');
    for (const file of migration.LEGACY_FILES) {
      const target = path.join(dir, file); fs.writeFileSync(target, '{}');
      assert.equal(minimal.isFreshInstall(dir), false, file + ' alone identifies an upgrade'); fs.unlinkSync(target);
    }
    for (const space of migration.LEGACY_SPACES) {
      const target = path.join(dir, 'Partitions', 'space-' + space); fs.mkdirSync(target, { recursive: true });
      assert.equal(minimal.isFreshInstall(dir), false, 'legacy partitions alone identify an upgrade');
      fs.rmdirSync(target);
    }
    fs.writeFileSync(path.join(dir, 'settings.json'), '{}'); fs.writeFileSync(path.join(dir, 'history.json'), '{}');
    fs.mkdirSync(path.join(dir, 'Partitions', 'space-home'));
    assert.equal(minimal.isFreshInstall(dir), false, 'the root-only legacy layout never gets the card');
    assert.equal((await migration.run(dir)).state, 'migrated');
    assert.equal(minimal.isFreshInstall(dir), false, 'the migrated install still never gets the card');
    const fresh = path.join(dir, 'brand-new'); fs.mkdirSync(fresh);
    assert.equal(minimal.isFreshInstall(fresh), true);
    assert.equal((await migration.run(fresh)).state, 'fresh');
    assert.equal(minimal.isFreshInstall(fresh), false);
    const unreadable = path.join(dir, 'unreadable-legacy'); fs.mkdirSync(unreadable);
    const original = path.join(unreadable, 'history.json'); fs.writeFileSync(original, '{}'); fs.chmodSync(original, 0);
    try {
      assert.equal(minimal.isFreshInstall(unreadable), false, 'an unreadable legacy store still excludes the card');
      const result = await migration.run(unreadable);
      assert.equal(result.state, 'migrated');
      if (result.notes?.unreadable) assert.equal(fs.existsSync(original), true, 'unreadable originals stay in place');
    } finally { if (fs.existsSync(original)) fs.chmodSync(original, 0o600); }
    await updateRetries(dir);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const settings = require('../settings-store'), saved = settings.shared.get('aiFeatures');
  try {
    settings.shared.set('aiFeatures', { enabled: true });
    await minimal.show(async (req, opts) => {
      assert.equal(req.text, 'Start minimal or with AI');
      assert.deepEqual(req.choices.map(c => c.label), ['Minimal', 'With AI']);
      assert.equal(opts.timeoutMs, 0); return req.safe;
    });
    assert.equal(settings.aiOn(), true, 'dismiss keeps the default');
    await minimal.show(async () => 'minimal'); assert.equal(settings.aiOn(), false);
    await minimal.show(async () => 'ai'); assert.equal(settings.aiOn(), false, 'With AI leaves the current default untouched');
  } finally { settings.shared.set('aiFeatures', saved); }
  console.log('quiet launch ok');
}
run().catch(e => { console.error(e); process.exitCode = 1; });
