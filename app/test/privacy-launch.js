// Focused offline Node tests for §442 launch privacy fixes.
// Synthetic fixtures only: no Electron, no network, no port binding, no real profile data.
'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

async function testExtensionsStoreFilter() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-pl-ext-'));
  try {
    const storeOn = 'a'.repeat(32);
    const storeOff = 'b'.repeat(32);
    const unpackedId = 'c'.repeat(32);
    const storeAdded = 'd'.repeat(32);
    const unpackedAdded = 'e'.repeat(32);
    const devId = 'f'.repeat(32);
    const builtinId = 'g'.repeat(32);
    const storeNew = 'h'.repeat(32);

    fs.writeFileSync(path.join(dir, 'extensions.json'), JSON.stringify({
      v: 1,
      items: [
        { id: storeOn, kind: 'store', enabled: true, pinned: false, name: 'Store On', version: '1.0' },
        { id: storeOff, kind: 'store', enabled: false, pinned: false, name: 'Store Off', version: '2.0' },
        { id: unpackedId, kind: 'unpacked', path: '/tmp/fixture-unpacked', enabled: true, pinned: false, name: 'Dev Tool', version: '0.1' }
      ]
    }));

    const ext = require('../extensions');
    const P = { id: 'epoch-pl-ext-profile', dir };
    const ses = {};
    ext._sessions().set(ses, { P, space: 'home', ext: null, loaded: new Set(), holds: 0, waiting: new Set() });

    const DETAIL = `https://chromewebstore.google.com/detail/x/${storeOn}`;
    const frame = { url: DETAIL, parent: null, sent: [], send(ch, d) { this.sent.push([ch, d]); } };
    const wc = Object.assign(new EventEmitter(), {
      id: 7001,
      session: ses,
      isDestroyed: () => false,
      mainFrame: frame
    });
    ext.watch(P, 1, wc, {});

    try {
      // Store 'list' must return kind === 'store' items only.
      const res = await ext.storeCall(wc, frame, 'list');
      assert.equal(res.ok, true);
      assert.deepEqual(
        res.items.map(x => [x.id, x.installType]),
        [[storeOn, 'normal'], [storeOff, 'normal']],
        'store list returns store-installed items only and omits unpacked items'
      );

      const allowed = await ext.storeCall(wc, frame, 'status', { id: storeOn });
      assert.equal(allowed.status, 'enabled');

      // Store list also excludes newly added unpacked, developer and builtin items.
      const reg = ext.of(P);
      reg.items.push(
        { id: unpackedAdded, kind: 'unpacked', path: '/tmp/other-unpacked', enabled: true, name: 'Unpacked 2', version: '0.2' },
        { id: devId, kind: 'developer', enabled: true, name: 'Developer', version: '0.3' },
        { id: builtinId, kind: 'builtin', enabled: true, name: 'Builtin', version: '0.4' },
        { id: storeAdded, kind: 'store', enabled: true, name: 'Store 3', version: '3.0' }
      );
      const res2 = await ext.storeCall(wc, frame, 'list');
      assert.deepEqual(
        res2.items.map(x => x.id),
        [storeOn, storeOff, storeAdded],
        'only store-installed extensions reach store list'
      );

      // storeAllowed snapshot and storeNotify must ignore non-store kinds and still emit epoch:store-event for store items.
      assert.equal(typeof ext.storeAllowed, 'function', 'extensions.js exports storeAllowed');
      assert.equal(typeof ext.storeNotify, 'function', 'extensions.js exports storeNotify');
      assert.equal(ext.storeAllowed(wc, frame), true);
      frame.sent.length = 0;

      // Removing pre-existing non-store items must not emit 'uninstalled' (proves storeSnap filtered on init).
      reg.items = reg.items.filter(x => x.kind === 'store');
      ext.storeNotify(P);
      assert.equal(frame.sent.length, 0, 'removing pre-existing non-store items emits no store event');

      // Adding and removing non-store items must emit nothing.
      reg.items.push(
        { id: 'i'.repeat(32), kind: 'unpacked', path: '/tmp/u3', enabled: true, name: 'U3', version: '0.3' },
        { id: 'j'.repeat(32), kind: 'developer', enabled: true, name: 'Dev', version: '0.4' },
        { id: 'k'.repeat(32), kind: 'builtin', enabled: true, name: 'Built', version: '0.5' }
      );
      ext.storeNotify(P);
      reg.items = reg.items.filter(x => x.kind === 'store');
      ext.storeNotify(P);
      assert.equal(frame.sent.length, 0, 'storeNotify sends no event for non-store extensions');

      reg.items.push({ id: storeNew, kind: 'store', enabled: true, name: 'Store 4', version: '4.0' });
      ext.storeNotify(P);
      assert.deepEqual(
        frame.sent,
        [['epoch:store-event', { type: 'installed', item: { id: storeNew, name: 'Store 4', version: '4.0', enabled: true, type: 'extension', installType: 'normal' } }]],
        'storeNotify still emits epoch:store-event installed event for store extensions'
      );
    } finally {
      wc.emit('destroyed');
      ext._sessions().delete(ses);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function testBlockerScheduleWhenOff() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-pl-blk-'));
  try {
    const profiles = require('../profiles');
    const settings = require('../settings-store');
    const fwp = require('../first-web-page');
    const W = require('../adblock-lists/worker');

    await profiles.init(dir);
    const p1 = profiles.list()[0];
    const made = await profiles.create({ name: 'Second' });
    assert.equal(made.ok, true);
    const p2 = profiles.get(made.id);
    settings.register({ root: dir, app: { getPath: () => dir }, handle() {} });

    // Start with blocking OFF in every non-private profile.
    assert.equal(settings.of(p1).set('blocker', { enabled: false, annoyances: true, exceptions: [] }).ok, true);
    assert.equal(settings.of(p2).set('blocker', { enabled: false, annoyances: true, exceptions: [] }).ok, true);

    const timers = [];
    let nextTid = 1;
    let fetches = 0;
    const mod = { exports: {} };
    const blockerSrc = fs.readFileSync(require.resolve('../blocker'), 'utf8');
    const localFwp = fwp.create();
    localFwp.observe('https://example.test/', true);
    await localFwp.ready;

    const clock = Date.parse('2026-10-01T00:00:00.000Z') + 8 * 24 * 3600e3;
    const mocks = {
      'electron': { ipcMain: { on() {} } },
      './settings-store': settings,
      './profiles': profiles,
      './first-web-page': localFwp,
      './tabs': { of: () => null },
      './spaces': { onSession: () => {} },
      './adblock-lists/worker': W
    };
    vm.runInNewContext(blockerSrc, {
      module: mod,
      exports: mod.exports,
      __filename: require.resolve('../blocker'),
      __dirname: path.dirname(require.resolve('../blocker')),
      Buffer, URL, AbortSignal, process, console,
      setInterval: (fn, ms) => { const t = { id: nextTid++, ms, cleared: false, interval: true, unref() {} }; timers.push(t); return t; },
      clearInterval: t => { if (t) t.cleared = true; },
      setTimeout: (fn, ms) => { const t = { id: nextTid++, ms, cleared: false, unref() {} }; timers.push(t); return t; },
      clearTimeout: t => { if (t) t.cleared = true; },
      setImmediate,
      fetch: async () => { fetches++; throw new Error('unexpected fetch while blocking off'); },
      require: id => id.startsWith('node:') ? require(id) : (Object.hasOwn(mocks, id) ? mocks[id] : require(path.resolve(path.dirname(require.resolve('../blocker')), id)))
    });

    const B = mod.exports;
    B.register({ root: dir, isTest: true, handle() {} });
    for (let i = 0; i < 1200 && B.status().source === 'domains'; i++) { // reading the shipped lists takes seconds on a busy computer
      await new Promise(r => setTimeout(r, 50));
    }
    assert.notEqual(B.status().source, 'domains', 'blocker loaded shipped engine');
    B._setNow(() => clock);
    B._setListUrls({ easylist: 'https://127.0.0.1/easylist.txt' });

    const activeTimers = () => timers.filter(t => !t.cleared);

    // When every non-private profile has blocking off, no timer is scheduled and _check() returns null.
    assert.equal(B.status().nextCheck, null, 'nextCheck is null when blocking is off in every profile');
    assert.equal(activeTimers().length, 0, 'neither hourly interval nor first timer is active when blocking is off');
    assert.equal(await B._check(), null, 'check() returns null when blocking is off');
    assert.equal(fetches, 0, 'no network fetch when blocking is off');

    // Enabling blocking in one profile starts scheduling.
    assert.equal(settings.of(p2).set('blocker', { enabled: true, annoyances: true, exceptions: [] }).ok, true);
    assert.notEqual(B.status().nextCheck, null, 'nextCheck becomes active when a profile enables blocking');
    assert.equal(activeTimers().some(t => t.interval), true, 'hourly interval starts when blocking turns on');
    assert.equal(activeTimers().some(t => !t.interval && t.ms === 2 * 60e3), true, 'first check timer starts when blocking turns on');

    // Disabling blocking again clears both timers and stops check().
    assert.equal(settings.of(p2).set('blocker', { enabled: false, annoyances: true, exceptions: [] }).ok, true);
    assert.equal(B.status().nextCheck, null, 'nextCheck returns to null when blocking turns back off');
    assert.equal(activeTimers().length, 0, 'both timers are cleared when blocking turns off');
    assert.equal(await B._check(), null, 'check() returns null again after blocking turns off');
    assert.equal(fetches, 0, 'still zero fetches');

    // Re-evaluating via _setListUrls while blocking is on starts timers; clearing list URLs stops both.
    assert.equal(settings.of(p1).set('blocker', { enabled: true, annoyances: true, exceptions: [] }).ok, true);
    assert.equal(activeTimers().length, 2, 'timers start when p1 turns blocking on');
    B._setListUrls(null);
    assert.equal(activeTimers().length, 0, 'clearing list URLs in test mode clears both timers');
    assert.equal(B.status().nextCheck, null, 'nextCheck is null without list URLs in test mode');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function testSafeBrowsingPlatforms() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-pl-sb-'));
  try {
    const sbPath = require.resolve('../safe-browsing');
    const sbSrc = fs.readFileSync(sbPath, 'utf8');

    const offered = [
      { threatType: 'MALWARE', platformType: 'OSX', threatEntryType: 'URL' },
      { threatType: 'MALWARE', platformType: 'WINDOWS', threatEntryType: 'URL' },
      { threatType: 'MALWARE', platformType: 'LINUX', threatEntryType: 'URL' },
      { threatType: 'SOCIAL_ENGINEERING', platformType: 'ANY_PLATFORM', threatEntryType: 'URL' },
      { threatType: 'UNWANTED_SOFTWARE', platformType: 'OSX', threatEntryType: 'URL' },
      { threatType: 'UNWANTED_SOFTWARE', platformType: 'WINDOWS', threatEntryType: 'URL' },
      { threatType: 'UNWANTED_SOFTWARE', platformType: 'LINUX', threatEntryType: 'URL' },
      { threatType: 'POTENTIALLY_HARMFUL_APPLICATION', platformType: 'ANDROID', threatEntryType: 'URL' }
    ];

    const runForPlatform = async platform => {
      const requests = [];
      const parentPort = new EventEmitter();
      const responses = new Map();
      parentPort.postMessage = msg => {
        const res = responses.get(msg.id);
        if (res) res(msg);
      };

      const fakeFetch = async (url, init) => {
        const u = String(url);
        if (u.includes('threatLists?')) {
          return new Response(JSON.stringify({ threatLists: offered }), { status: 200 });
        }
        if (u.includes('threatListUpdates:fetch?')) {
          const body = JSON.parse(init.body);
          requests.push(body.listUpdateRequests.map(t => `${t.threatType}/${t.platformType}`));
          const listUpdateResponses = body.listUpdateRequests.map(t => ({
            threatType: t.threatType,
            platformType: t.platformType,
            threatEntryType: 'URL',
            responseType: 'FULL_UPDATE',
            newClientState: 's1',
            additions: [],
            checksum: { sha256: crypto.createHash('sha256').update(Buffer.alloc(0)).digest('base64') }
          }));
          return new Response(JSON.stringify({ minimumWaitDuration: '3600s', listUpdateResponses }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      };

      class FakeWorker {
        constructor(_file, opts) { this._opts = opts; }
        on() {}
        unref() {}
        ref() {}
        postMessage(job) { parentPort.emit('message', job); }
      }

      const mod = { exports: {} };
      const mocks = {
        'node:worker_threads': { Worker: FakeWorker, isMainThread: false, parentPort, workerData: { safeBrowsing: true } },
        './profiles': { scoped: () => () => {} },
        './settings-store': { of: () => ({ get: () => ({ enabled: true }) }), onAnyChange: () => {} },
        './keys': { get: () => 'fake-key', onChange: () => {}, readyFor: async () => {} },
        './first-web-page': { ready: Promise.resolve() }
      };

      vm.runInNewContext(sbSrc, {
        module: mod,
        exports: mod.exports,
        __filename: sbPath,
        __dirname: path.dirname(sbPath),
        Buffer, URL, AbortSignal, process: { ...process, platform }, console,
        fetch: fakeFetch,
        setTimeout, clearTimeout, setInterval, clearInterval, setImmediate,
        require: id => Object.hasOwn(mocks, id) ? mocks[id]
          : id.startsWith('node:') ? require(id)
          : require(path.resolve(path.dirname(sbPath), id))
      });

      const out = await new Promise((resolve, reject) => {
        const id = 1;
        responses.set(id, msg => msg.error ? reject(new Error(msg.error)) : resolve(msg.value));
        parentPort.emit('message', {
          id,
          op: 'google',
          key: 'fake-key',
          endpoint: 'https://safebrowsing.test/v4/',
          platform,
          file: path.join(dir, `google-${platform}.json`)
        });
      });
      return { requests: requests[0] || [], tables: out.tables.map(t => `${t.threatType}/${t.platformType}`) };
    };

    const win = await runForPlatform('win32');
    assert.deepEqual(win.requests, [
      'MALWARE/WINDOWS',
      'SOCIAL_ENGINEERING/ANY_PLATFORM',
      'UNWANTED_SOFTWARE/WINDOWS',
      'POTENTIALLY_HARMFUL_APPLICATION/ANDROID'
    ], 'win32 requests WINDOWS tables (plus ANY_PLATFORM and ANDROID PHA), never OSX');
    assert.ok(!win.tables.some(t => t.includes('/OSX')), 'win32 retains no OSX tables');

    const mac = await runForPlatform('darwin');
    assert.deepEqual(mac.requests, [
      'MALWARE/OSX',
      'SOCIAL_ENGINEERING/ANY_PLATFORM',
      'UNWANTED_SOFTWARE/OSX',
      'POTENTIALLY_HARMFUL_APPLICATION/ANDROID'
    ], 'darwin continues to request OSX tables');

    const lin = await runForPlatform('linux');
    assert.deepEqual(lin.requests, [
      'MALWARE/LINUX',
      'SOCIAL_ENGINEERING/ANY_PLATFORM',
      'UNWANTED_SOFTWARE/LINUX',
      'POTENTIALLY_HARMFUL_APPLICATION/ANDROID'
    ], 'linux requests LINUX tables');

    const other = await runForPlatform('freebsd');
    assert.deepEqual(other.requests, [
      'SOCIAL_ENGINEERING/ANY_PLATFORM',
      'POTENTIALLY_HARMFUL_APPLICATION/ANDROID'
    ], 'unknown platform requests ANY_PLATFORM and ANDROID PHA only');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function testFeedbackChannelAndHeaders() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-pl-fb-'));
  try {
    const F = require('../feedback');

    // metaInfo and buildPayload include valid channel and reject forged or invalid values.
    const metaEarly = F.metaInfo({ version: '0.2.0', os: 'macOS 15.2', arch: 'arm64', revision: 'ab'.repeat(20), channel: 'early' });
    assert.equal(metaEarly.channel, 'early');
    assert.match(metaEarly.metaLine, /^Epoch Browser 0\.2\.0 · .* · early · /);
    const built = F.buildPayload({ note: 'Bug report', channel: 'forged' }, { id: '2345-ABCD' }, metaEarly);
    assert.equal(built.payload.channel, 'early', 'payload uses trusted meta.channel, ignoring input.channel');
    const builtPrivate = F.buildPayload({ note: 'Private report', channel: 'forged' }, { id: '2345-ABCD' }, metaEarly, true);
    assert.equal(builtPrivate.payload.channel, 'early', 'private report keeps non-identifying build channel');

    const badMeta = F.metaInfo({ version: '0.2.0', os: 'macOS 15.2', arch: 'arm64', channel: 'nightly' });
    assert.equal('channel' in badMeta, false, 'invalid channel is rejected');

    // Live updates controller wiring: manual -> regular -> early.
    const uHandlers = {};
    const cfgPath = path.join(dir, 'epoch-release.json');
    let currentCfg = { feedbackURL: 'https://example.test/fb' };
    const uSrc = fs.readFileSync(require.resolve('../updates'), 'utf8');
    const uMod = { exports: {} };
    vm.runInNewContext(uSrc, {
      module: uMod,
      exports: uMod.exports,
      __filename: require.resolve('../updates'),
      __dirname: path.dirname(require.resolve('../updates')),
      Buffer, URL, process, console, Date, setTimeout, clearTimeout, setInterval, clearInterval,
      require: id => id === './release-config'
        ? { ...require('../release-config'), load: () => currentCfg }
        : id === './profiles' ? { list: () => [], onUnlock: () => {} }
        : id.startsWith('node:') ? require(id)
        : require(path.resolve(path.dirname(require.resolve('../updates')), id))
    });
    assert.equal(typeof uMod.exports.channel, 'function', 'updates.js exports channel()');
    assert.equal(uMod.exports.channel(), 'manual', 'before register without updateFeed, channel is manual');
    uMod.exports.register({ root: dir, isTest: true, app: { isPackaged: false }, handle: (ch, fn) => { uHandlers[ch] = fn; } });
    assert.equal(uMod.exports.channel(), 'manual', 'without updateFeed, channel is manual');
    currentCfg = { updateFeed: 'https://fixture.public.blob.vercel-storage.com/feed/', feedbackURL: 'https://example.test/fb', feedbackKey: 'k', updateKey: 'u' };
    assert.equal(uMod.exports.channel(), 'regular', 'with updateFeed and early=false, channel is regular');
    uHandlers['updates:early']({ enabled: true });
    assert.equal(uMod.exports.channel(), 'early', 'after opting into early builds, channel is early');

    // Verify main.js wires live channel into feedback.register.
    const mainSrc = fs.readFileSync(require.resolve('../main'), 'utf8');
    assert.match(mainSrc, /require\('\.\/feedback'\)\.register\([\s\S]*channel:\s*\(\)\s*=>\s*require\('\.\/updates'\)\.channel\(\)/, 'main.js passes live updates.channel() to feedback.register');

    // End-to-end through feedback.register: header name, empty/missing key, credentials: 'omit', live channel.
    const fbHandlers = {};
    const posts = [];
    let releaseCfg = { feedbackURL: 'https://example.test/feedback', feedbackKey: 'shared-key', updateFeed: currentCfg.updateFeed };
    const fbSrc = fs.readFileSync(require.resolve('../feedback'), 'utf8');
    const fbMod = { exports: {} };
    vm.runInNewContext(fbSrc, {
      module: fbMod,
      exports: fbMod.exports,
      Buffer, URL, AbortSignal, process, console, globalThis: {},
      require: id => id === './release-config'
        ? { ...require('../release-config'), load: () => releaseCfg }
        : id === './navigation' ? { close() {} }
        : id === './safe-browsing' ? { warningOf: () => null }
        : id.startsWith('node:') ? require(id)
        : require(path.resolve(path.dirname(require.resolve('../feedback')), id))
    });
    const shell = { setIgnoreMenuShortcuts() {} };
    const W = { shellView: { webContents: shell }, tabs: { activeId: () => 1, wcOf: () => null } };
    const m = { W, sender: shell, profile: { id: 'default', incognito: false } };
    fbMod.exports.register(
      { handle: (ch, fn) => { fbHandlers[ch] = fn; }, reveal() {} },
      {
        channel: () => uMod.exports.channel(),
        fetch: async (url, opts) => { posts.push({ url, opts }); return { ok: true }; }
      }
    );

    fbHandlers['feedback:visible']({ open: true }, m);
    const prep = await fbHandlers['feedback:prepare']({}, m);
    assert.equal(prep.channel, 'early', 'feedback:prepare includes live channel');
    assert.ok(prep.metaLine.includes('early'), 'feedback:prepare metaLine includes channel');
    assert.equal((await fbHandlers['feedback:send']({ note: 'Forged', screenshot: false, address: false, channel: 'regular' }, m)).error, 'bad-input', 'IPC rejects forged channel key');

    const sent = await fbHandlers['feedback:send']({ note: 'Early report', screenshot: false, address: false }, m);
    assert.equal(sent.ok, true);
    assert.equal(JSON.parse(posts[0].opts.body).channel, 'early', 'posted payload includes channel');
    assert.equal(posts[0].opts.credentials, 'omit', 'feedback POST explicitly sets credentials: omit');
    assert.equal(posts[0].opts.headers['x-epoch-feedback'], 'shared-key', 'feedback POST sends x-epoch-feedback when feedbackKey is configured');
    assert.equal('x-dot-feedback' in posts[0].opts.headers, false, 'legacy x-dot-feedback header is never sent');

    // Absent feedbackKey omits x-epoch-feedback.
    releaseCfg = { feedbackURL: 'https://example.test/feedback', updateFeed: currentCfg.updateFeed };
    uHandlers['updates:early']({ enabled: false });
    fbHandlers['feedback:visible']({ open: true }, m);
    const prep2 = await fbHandlers['feedback:prepare']({}, m);
    assert.equal(prep2.channel, 'regular');
    assert.equal((await fbHandlers['feedback:send']({ note: 'Regular report', screenshot: false, address: false }, m)).ok, true);
    assert.equal(JSON.parse(posts[1].opts.body).channel, 'regular');
    assert.equal(posts[1].opts.credentials, 'omit');
    assert.equal('x-epoch-feedback' in posts[1].opts.headers, false, 'no empty x-epoch-feedback header when feedbackKey is absent');

    // Empty feedbackKey omits x-epoch-feedback.
    releaseCfg = { feedbackURL: 'https://example.test/feedback', feedbackKey: '', updateFeed: currentCfg.updateFeed };
    currentCfg = { feedbackURL: 'https://example.test/fb' };
    fbHandlers['feedback:visible']({ open: true }, m);
    const prep3 = await fbHandlers['feedback:prepare']({}, m);
    assert.equal(prep3.channel, 'manual');
    assert.equal((await fbHandlers['feedback:send']({ note: 'Manual report', screenshot: false, address: false }, m)).ok, true);
    assert.equal(JSON.parse(posts[2].opts.body).channel, 'manual');
    assert.equal(posts[2].opts.credentials, 'omit');
    assert.equal('x-epoch-feedback' in posts[2].opts.headers, false, 'no empty x-epoch-feedback header when feedbackKey is empty');

    assert.equal(fs.existsSync(cfgPath), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

(async () => {
  const tests = [
    ['4.1 extension list leak', testExtensionsStoreFilter],
    ['4.2 blocker schedule when off', testBlockerScheduleWhenOff],
    ['4.3 safe-browsing platform tables', testSafeBrowsingPlatforms],
    ['4.3 & 4.5 feedback headers and channel', testFeedbackChannelAndHeaders]
  ];
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log('PASS:', name);
    } catch (e) {
      failed++;
      console.error('FAIL:', name, '-', e.message);
    }
  }
  if (failed) process.exit(1);
  console.log('privacy-launch checks passed');
})();
