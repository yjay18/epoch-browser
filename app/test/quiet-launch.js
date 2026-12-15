// Node-only fresh/legacy startup and local update retry checks; all filesystem inputs are disposable.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { create } = require('../first-web-page'), minimal = require('../minimal-start');
async function updateRetries(root) {
  // Real register/check/offer path with inert timers, a signed fake feed and no OS commands or network.
  const vm = require('node:vm'), crypto = require('node:crypto'), gate = create();
  const U = require('../updates'), C = require('../release-config');
  const source = fs.readFileSync(path.join(__dirname, '../updates.js'), 'utf8');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubKey = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const feed = 'https://fixture.public.blob.vercel-storage.com/feed/';
  const timers = [], handlers = {}, prompts = [], requests = [];
  const P = { id: 'ready', dir: root }, other = { id: 'idle', dir: root };
  let busy = true, clock = Date.now();
  const zip = (() => {
    const name = Buffer.from('Epoch Browser.app/Contents/Info.plist');
    const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(name.length, 26);
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(name.length, 28);
    end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 10); end.writeUInt32LE(local.length + name.length, 16);
    return Buffer.concat([local, name, central, name, end]);
  })();
  const hash = crypto.createHash('sha512').update(zip).digest('hex');
  const makeManifest = (version, channel = 'regular') => {
    const m = { platform: 'darwin', arch: 'arm64', channel, version, file: `Epoch Browser-${version}-arm64.zip`, sha512: hash, vmp: false, notes: 'Quiet launch note' };
    return { ...m, sig: U.signManifest(m, privateKey) };
  };
  let manifestReply = makeManifest('0.2.0');
  const mocks = {
    './keys': { ready: Promise.resolve(), readyFor: async () => {}, purgeRetired: async () => 'clean' },
    './profiles': { list: () => [P, other], lastUsed: () => P, recentList: () => [P, other], isUnlocked: () => true, windowOf: () => ({}) },
    './takeover': { list: () => [] }, './agent': { isBusy: () => busy }, './chat-store': { of: { has: () => false } },
    './settings-store': { of: () => ({ get: () => ({ automatic: true }) }) }, './first-web-page': gate,
    './release-config': { ...C, load: () => ({ updateFeed: feed, updateKey: pubKey }) },
    './package.json': { version: '0.1.0' }
  };
  const mod = { exports: {} };
  const requireFake = name => name.startsWith('node:') ? require(name) : Object.hasOwn(mocks, name) ? mocks[name] : require(path.resolve(__dirname, '..', name));
  vm.runInNewContext(source, {
    module: mod, exports: mod.exports, require: requireFake, Buffer, URL, AbortSignal, AbortController,
    Date: Object.assign(function (...a) { return new Date(...a); }, { now: () => clock }),
    process: { platform: 'darwin', arch: 'arm64', execPath: '/fixture/Epoch Browser.app/Contents/MacOS/Epoch Browser', env: {}, argv: [] },
    setInterval: (run, ms) => { timers.push({ run, ms, interval: true }); return { unref() {} }; },
    setTimeout: (run, ms) => { timers.push({ run, ms }); return { unref() {} }; },
    fetch: async url => {
      const s = String(url); requests.push(s);
      if (s.endsWith('.json')) return new Response(JSON.stringify(manifestReply));
      return new Response(zip);
    }
  });
  const ctrl = mod.exports.register({
    root, isTest: false, app: { isPackaged: true, isInApplicationsFolder: () => true },
    updateOps: { isPackaged: () => true, platform: () => 'darwin', arch: () => 'arm64', isInApplicationsFolder: () => true, isParentWritable: () => true, extract: async () => {}, verify: async () => {} },
    handle: (name, fn) => { handlers[name] = fn; },
    forProfile: () => ({ sendInternal() {}, prompt: async req => { prompts.push(req); return 'later'; } })
  });
  assert.deepEqual(timers.map(t => t.ms), [60000, 15000], 'local restart retry timers start before the first web page');
  await handlers['updates:check']({}, { profile: P });
  assert.equal(prompts.length, 0, 'busy owner defers the restart offer');
  assert.equal(handlers['updates:status']({}, { profile: P }).status, 'ready');
  busy = false; requests.length = 0;
  timers[0].run(); await new Promise(setImmediate);
  assert.equal(prompts.length, 1, 'ready updates are offered again without any web navigation');
  assert.equal(prompts[0].kind, 'update');
  assert.deepEqual(requests, [], 'automatic release checks stay quiet before first web page');
  // Now simulate idle state past 24h: automatic network check resumes once after the gate opens.
  ctrl.resetForTest();
  manifestReply = makeManifest('0.1.0');
  clock += 86400001;
  timers[0].run(); await new Promise(setImmediate);
  assert.deepEqual(requests, [], 'still quiet before first web page');
  gate.observe('https://fixture.test/', true); await gate.ready;
  timers[0].run(); await new Promise(setImmediate);
  assert.equal(requests.length, 1, 'automatic network check runs once for the app after the gate');
  assert.equal(requests[0], feed + 'epoch-update-arm64.json');
}
async function run() {
  const gate = create(); let calls = 0;
  gate.ready.then(() => { calls++; });
  for (const url of ['epoch://home', 'epoch://settings', 'dot-plugin://home/start.html', 'file:///fixture/start.html', 'about:blank', 'data:text/html,fixture', '', null, 'https:////']) {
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-quiet-'));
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
  console.log('quiet launch ok');
}
run().catch(e => { console.error(e); process.exitCode = 1; });
