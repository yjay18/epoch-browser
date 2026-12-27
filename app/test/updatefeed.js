// Signed feed, app-wide state, install lock, Move to Applications, early builds and update history regressions (§247, §249–§252).
'use strict';
const assert = require('node:assert/strict'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const U = require('../updates'), C = require('../release-config');

function makeZip(name = 'Epoch Browser.app/Contents/Info.plist') {
  const n = Buffer.from(name);
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(n.length, 26);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(n.length, 28);
  central.writeUInt32LE(1024,24); // synthetic expanded size for volume checks
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 10); end.writeUInt32LE(local.length + n.length, 16);
  return Buffer.concat([local, n, central, n, end]);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-feed-'));
(async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const { publicKey: wrongPub } = crypto.generateKeyPairSync('ed25519');
  const pubKey = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const wrongKey = wrongPub.export({ format: 'der', type: 'spki' }).toString('base64');
  const feed = 'https://fixture.public.blob.vercel-storage.com/feed/';
  const zipBuf = makeZip();
  const zipHash = crypto.createHash('sha512').update(zipBuf).digest('hex');

  const sign = fields => {
    const m = {
      platform: 'darwin', arch: process.arch, channel: 'regular', version: '99.0.0',
      file: `Epoch-Browser-99.0.0-${process.arch}.zip`, sha512: zipHash, vmp: false, notes: 'Faster tabs', ...fields
    };
    return { ...m, sig: U.signManifest(m, privateKey) };
  };

  // §251: signed manifest validation
  const validMeta = sign({});
  assert.equal(U.validateFeedManifest(validMeta, '1.0.0', { updateKey: pubKey }).current, false);
  assert.equal(U.validateFeedManifest(sign({ vmp: true }), '1.0.0', { updateKey: pubKey }).current, false);
  assert.equal(U.validateFeedManifest(sign({ version: '0.0.1', file: `Epoch-Browser-0.0.1-${process.arch}.zip` }), '1.0.0', { updateKey: pubKey }).current, true);
  // Notes control chars stripped while signature verified over raw notes
  const ctrlMeta = sign({ notes: 'Hello\x07\x00 world\n' });
  assert.equal(U.validateFeedManifest(ctrlMeta, '1.0.0', { updateKey: pubKey }).meta.notes, 'Hello world');
  // Missing updateKey refuses updates
  assert.throws(() => U.validateFeedManifest(validMeta, '1.0.0', {}), /signing key/);
  // Missing sig refused
  assert.throws(() => U.validateFeedManifest({ ...validMeta, sig: undefined }, '1.0.0', { updateKey: pubKey }), /signature/);
  // Wrong key refused
  assert.throws(() => U.validateFeedManifest(validMeta, '1.0.0', { updateKey: wrongKey }), /signature/);
  // Tampered field breaks signature
  for (const patch of [{ version: '99.0.1' }, { notes: 'Tampered' }, { sha512: 'b'.repeat(128) }, { arch: 'x64' }, { platform: 'linux' }, { vmp: true }, { vmp: 'yes' }]) {
    assert.throws(() => U.validateFeedManifest({ ...validMeta, ...patch }, '1.0.0', { updateKey: pubKey }), /manifest|signature/);
  }
  // Wrong channel for file name refused
  assert.throws(() => U.validateFeedManifest(sign({ channel: 'early' }), '1.0.0', { channel: 'regular', updateKey: pubKey }), /manifest/);
  assert.throws(() => U.validateFeedManifest(sign({ channel: 'regular' }), '1.0.0', { channel: 'early', updateKey: pubKey }), /manifest/);
  // Notes > 500 refused
  assert.throws(() => U.validateFeedManifest(sign({ notes: 'a'.repeat(501) }), '1.0.0', { updateKey: pubKey }), /manifest/);

  // §252: shortError strips URLs and paths
  const cleaned = U.shortError(new Error('Failed fetching https://secret.blob.test/token?x=1 from /Users/owner/Library/Epoch Browser/file.zip'));
  assert(!cleaned.includes('https://') && !cleaned.includes('/Users/') && cleaned.length <= 80);

  // Feed transport: no auth headers, no redirects, origin lock, size cap
  const savedFetch = globalThis.fetch, calls = [];
  try {
    globalThis.fetch = async (url, opts) => { calls.push([String(url), opts]); return new Response(JSON.stringify(validMeta)); };
    assert.deepEqual(await U.requestFeed(feed + 'epoch-update-arm64.json', feed, 16384, true), validMeta);
    assert(!calls[0][1].headers); assert.equal(calls[0][1].redirect, 'error'); assert(calls[0][1].signal instanceof AbortSignal);
    const count = calls.length;
    await assert.rejects(U.requestFeed('https://evil.test/file', feed, 16384), /origin/);
    await assert.rejects(U.requestFeed('https://evil.test/file', 'https://evil.test/', 16384), /feed/);
    assert.equal(calls.length, count);
    globalThis.fetch = async () => new Response('x'.repeat(16385)); await assert.rejects(U.requestFeed(feed + 'm', feed, 16384), /large/);
    globalThis.fetch = async () => new Response(null, { status: 302, headers: { location: feed + 'zip' } }); await assert.rejects(U.requestFeed(feed + 'm', feed, 16384), /redirect/);
    globalThis.fetch = async () => ({ ok: true, url: 'https://evil.test/x', status: 200 }); await assert.rejects(U.requestFeed(feed + 'm', feed, 16384), /redirect/);
  } finally { globalThis.fetch = savedFetch; }

  // Full register() harness for §247, §249, §250, §251, §252
  function makeHarness(subName, harnessOpts = {}) {
    const dir = path.join(root, subName); fs.mkdirSync(dir, { recursive: true });
    const src = fs.readFileSync(require.resolve('../updates'), 'utf8');
    let clock = Date.now();
    let config = { updateFeed: feed, updateKey: pubKey };
    let currentVersion = '0.1.1';
    let inApps = true, writable = true, moveResult = true, moveConflict = null, moveThrows = null;
    let releaseCalls = 0, retakeCalls = 0, retakeResult = true, moveCalls = [], quitCalls = 0, purgedSlots = [];
    let regularReply = null, earlyReply = null, zipReplies = 0, manifestDelay = 0;
    let verify = async () => {};
    const P1 = { id: 'p1', dir: path.join(dir, 'p1') }, P2 = { id: 'p2', dir: path.join(dir, 'p2') };
    fs.mkdirSync(P1.dir); fs.mkdirSync(P2.dir);
    if (harnessOpts.p1KeyFile) fs.writeFileSync(path.join(P1.dir, 'keys.bin'), 'stub');
    if (harnessOpts.p2KeyFile) fs.writeFileSync(path.join(P2.dir, 'keys.bin'), 'stub');
    const unlockedIds = new Set(harnessOpts.unlocked || ['p1', 'p2']);
    const unlockCbs = new Set();
    let focused = P2, autoByProfile = { p1: false, p2: true };
    const handlers = {}, timers = [], timeouts = [], prompts = [], notices = [], network = [];
    const appListeners = new Map();
    const win = !!harnessOpts.installer;
    const suffix = win ? 'win-x64' : process.arch;
    let promptAnswer = 'later';
    const fakeAppsDir = path.join(dir, 'fake-Applications');
    const fakeAppsBundle = path.join(fakeAppsDir, 'Epoch Browser.app');
    const writeInstalledAppVersion = ver => {
      if (!ver) { fs.rmSync(fakeAppsBundle, { recursive: true, force: true }); return; }
      fs.mkdirSync(path.join(fakeAppsBundle, 'Contents'), { recursive: true });
      fs.writeFileSync(path.join(fakeAppsBundle, 'Contents/Info.plist'),
        `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${ver}</string></dict></plist>\n`);
    };

    const req = id => id === './keys' ? { ready: Promise.resolve(), readyFor: async () => {}, purgeRetired: async (slot, P) => { purgedSlots.push(P ? `${slot}:${P.id}` : slot); return 'purged'; } }
      : id === './profiles' ? {
          list: () => [P1, P2], lastUsed: () => focused, recentList: () => [focused, focused === P2 ? P1 : P2],
          isUnlocked: P => unlockedIds.has(P.id),
          onUnlock: fn => { unlockCbs.add(fn); return () => unlockCbs.delete(fn); },
          windowOf: P => ({ profile: P })
        }
      : id === './release-config' ? { ...C, load: () => config }
      : id === './first-web-page' ? { seen: true }
      : id === './settings-store' ? { of: P => ({ get: () => ({ automatic: !!autoByProfile[P.id] }) }) }
      : id === './takeover' ? { list: () => [] }
      : id === './agent' ? { isBusy: () => false }
      : id === './chat-store' ? { of: { has: () => false } }
      : id === './package.json' ? { get version() { return currentVersion; } }
      : require(path.resolve(__dirname, '..', id));
    const requireFake = id => id.startsWith('node:') ? require(id) : req(id);
    const mod = { exports: {} };
    vm.runInNewContext(src, {
      module: mod, exports: mod.exports, require: requireFake, Buffer, URL, AbortSignal, AbortController,
      Date: Object.assign(function (...a) { return new Date(...a); }, { now: () => clock }),
      process: { arch: process.arch, platform: 'darwin', execPath: path.join(dir, 'Epoch Browser.app/Contents/MacOS/Epoch Browser'), env: {}, argv: [] },
      setInterval: f => (timers.push(f), { unref() {} }),
      setTimeout: (f, ms) => { const t = { f, ms, cleared: false, unref() {} }; timeouts.push(t); return t; },
      clearTimeout: t => { if (t) t.cleared = true; },
      fetch: async (url, options) => {
        const u = String(url); network.push([u, options]);
        if (manifestDelay) await new Promise(r => setTimeout(r, manifestDelay));
        if (u.endsWith(`epoch-update-${suffix}.json`)) {
          if (!regularReply) return new Response('not found', { status: 404 });
          return new Response(JSON.stringify(regularReply));
        }
        if (u.endsWith(`epoch-update-early-${suffix}.json`)) {
          if (!earlyReply) return new Response('not found', { status: 404 });
          return new Response(JSON.stringify(earlyReply));
        }
        if (win && u.endsWith('-setup.exe')) return new Response(harnessOpts.installer);
        if (u.endsWith('.zip')) { zipReplies++; return new Response(zipBuf); }
        return new Response('missing', { status: 404 });
      }
    });
    const ctrl = mod.exports.register({
      isTest: false,
      app: {
        isPackaged: true,
        once(ev, fn) { appListeners.set(ev, fn); },
        removeListener(ev, fn) { if (appListeners.get(ev) === fn) appListeners.delete(ev); },
        quit() { quitCalls++; }
      },
      root: dir,
      updateOps: {
        isPackaged: () => true, platform: () => win ? 'win32' : 'darwin', arch: () => win ? 'x64' : process.arch, spawn: harnessOpts.spawn,
        applicationsAppPath: () => fakeAppsBundle,
        isInApplicationsFolder: () => inApps, isParentWritable: () => writable,
        releaseSingleInstanceLock: () => { releaseCalls++; },
        requestSingleInstanceLock: () => { retakeCalls++; return retakeResult; },
        moveToApplicationsFolder: opts => {
          moveCalls.push(opts);
          if (moveThrows) throw moveThrows;
          if (moveConflict) return opts.conflictHandler(moveConflict);
          return moveResult;
        },
        extract: async () => {}, verify: (...args) => verify(...args),
        armInstall: async () => { quitCalls++; }
      },
      handle: (ch, fn, scope) => { handlers[ch] = fn; assert.equal(scope, 'settings'); },
      promptInWindow: async (W, reqObj) => { prompts.push({ profile: W.profile.id, ...reqObj }); return promptAnswer; },
      forProfile: P => ({
        sendInternal: (ch, d) => notices.push({ profile: P.id, ch, d }),
        prompt: async reqObj => { prompts.push({ profile: P.id, ...reqObj }); return promptAnswer; }
      })
    });
    return {
      dir, ctrl, handlers, appListeners, timers, timeouts, prompts, notices, network, P1, P2, fakeAppsBundle,
      get purgedSlots() { return purgedSlots; },
      get zipReplies() { return zipReplies; },
      get releaseCalls() { return releaseCalls; },
      get retakeCalls() { return retakeCalls; },
      get moveCalls() { return moveCalls; },
      get quitCalls() { return quitCalls; },
      setConfig: c => { config = c; },
      setVersion: v => { currentVersion = v; },
      setRegular: r => { regularReply = r; },
      setEarly: e => { earlyReply = e; },
      setVerify: fn => { verify = fn; },
      setDelay: ms => { manifestDelay = ms; },
      setLocation: (a, w) => { inApps = a; writable = w; },
      setMoveOutcome: (res, conflict = null, err = null) => { moveResult = res; moveConflict = conflict; moveThrows = err; },
      setRetakeResult: r => { retakeResult = r; },
      setInstalledAppVersion: writeInstalledAppVersion,
      unlockProfile: P => { unlockedIds.add(P.id); for (const fn of unlockCbs) fn(P); },
      cancelQuit: () => { const stay = appListeners.get('quit-cancelled'); assert(stay, 'the quit can be called off'); stay(); },
      setPromptAnswer: a => { promptAnswer = a; },
      setFocused: P => { focused = P; },
      setAuto: m => { autoByProfile = m; },
      advance: ms => { clock += ms; }
    };
  }

  {
    const installer = Buffer.from('MZ fixture installer');
    const sha512 = crypto.createHash('sha512').update(installer).digest('hex');
    const fields = { platform: 'win32', arch: 'x64', file: 'Epoch-Browser-99.0.0-x64-setup.exe', sha512 };
    const opts = { platform: 'win32', arch: 'x64', updateKey: pubKey };
    assert.throws(() => U.validateFeedManifest(sign(fields), '1', { ...opts, platform: 'darwin' }));
    assert.throws(() => U.validateFeedManifest(validMeta, '1', opts));
    assert.throws(() => U.validateFeedManifest(sign({ ...fields, file: 'setup.exe' }), '1', opts));
    assert.throws(() => U.validateFeedManifest({ ...sign(fields), notes: 'changed' }, '1', opts));
    const leftover = path.join(root, 'win', 'update-0123456789abcdef');
    fs.mkdirSync(leftover, { recursive: true });
    let launched;
    const h = makeHarness('win', { installer, spawn: (file, args, options) => {
      launched = { file, args: Array.from(args), options: { ...options } };
      return { unref() { launched.detached = true; } };
    } });
    assert(!fs.existsSync(leftover));
    h.setRegular(sign({ ...fields, sha512: '0'.repeat(128) }));
    await assert.rejects(h.handlers['updates:check'](), /checksum/);
    const bad = makeHarness('win-bad', { installer: zipBuf });
    bad.setRegular(sign({ ...fields, sha512: zipHash }));
    await assert.rejects(bad.handlers['updates:check'](), /PE header/);
    h.setRegular(sign(fields));
    h.setLocation(false, false);
    assert.equal((await h.handlers['updates:check']()).status, 'ready');
    const staged = () => fs.readdirSync(h.dir).find(name=>/^update-[a-f0-9]{16}$/.test(name));
    const damaged = path.join(h.dir,staged(),fields.file);
    fs.writeFileSync(damaged,'damaged');
    await assert.rejects(h.handlers['updates:install']());
    assert(!launched && !h.appListeners.has('will-quit'));
    assert.equal(h.handlers['updates:status']().status,'error','a failed checksum needs a fresh download');
    assert(!staged());
    assert.equal((await h.handlers['updates:check']()).status,'ready');
    const missing = path.join(h.dir,staged(),fields.file);
    assert.notEqual(missing,damaged); fs.unlinkSync(missing);
    await assert.rejects(h.handlers['updates:install']());
    assert.equal(h.handlers['updates:status']().status,'error');
    assert.equal((await h.handlers['updates:check']()).status,'ready');
    { // §457: the installer also fills the temp and the program drive; short of room there it is not started
      const statfs = fs.statfsSync;
      try {
        for (const drive of [require('node:os').tmpdir(), path.join(h.dir, 'Epoch Browser.app/Contents/MacOS')]) {
          fs.statfsSync = dir => dir === drive ? { bsize: 1, bavail: 600 * 1024 ** 2 } : statfs(dir);
          await assert.rejects(h.handlers['updates:install'](), /disk space/);
          assert(!launched && !h.appListeners.has('will-quit')); assert.equal(h.handlers['updates:status']().status, 'ready');
        }
      } finally { fs.statfsSync = statfs; }
    }
    await h.handlers['updates:install']();
    h.cancelQuit();
    assert(!h.appListeners.has('will-quit'));
    await h.handlers['updates:install']();
    assert(!launched);
    h.appListeners.get('will-quit')();
    assert.deepEqual(fs.readFileSync(launched.file), installer);
    assert.deepEqual(launched.args, ['--updated', '/S', '--force-run']);
    assert.deepEqual(launched.options, { detached: true, stdio: 'ignore' });
    assert(launched.detached);
  }

  // §375. Missing or invalid staging must never leave the same copy ready.
  {
    const h = makeHarness('retry');
    h.setRegular(validMeta);
    await h.handlers['updates:check']();
    const staged = () => fs.readdirSync(h.dir).filter(name=>/^update-[a-f0-9]{16}$/.test(name));
    assert.equal(staged().length,1);
    const rename = fs.renameSync;
    try {
      fs.renameSync = (src,dst) => {
        if (dst === path.join(h.dir,'update-history.json')) throw Object.assign(Error('fixture history failure'),{code:'ENOSPC'});
        return rename(src,dst);
      };
      h.setVerify(async () => { throw Error('fixture invalid package'); });
      await assert.rejects(h.handlers['updates:install'](), /check for updates again/i);
      assert.equal(h.handlers['updates:status']().status,'error');
      assert(!h.handlers['updates:status']().notes && !staged().length && !h.quitCalls);
      await assert.rejects(h.handlers['updates:check'](), /invalid package/);
      assert(!staged().length,'failed history log cannot strand the update');
      h.setVerify(async () => {});
      assert.equal((await h.handlers['updates:check']()).status,'ready');
      assert.equal(staged().length,1);
      assert.equal(h.zipReplies,3,'each failed verification lets the owner fetch a fresh update');
    } finally { fs.renameSync = rename; }
    assert.equal((await h.handlers['updates:install']()).ok,true);
    assert.equal(h.quitCalls,1);
  }
  {
    const h = makeHarness('unwritable');
    await new Promise(setImmediate);
    h.setRegular(validMeta);
    const store = require('../store'), stateFile = path.join(h.dir,'update-state.json');
    store.leaveAlone(stateFile);
    assert.throws(()=>h.handlers['updates:early']({enabled:true}),/save update/i);
    assert.equal(h.handlers['updates:status']().early,false);
    await assert.rejects(h.handlers['updates:check'](),/save update/i);
    assert.equal(h.handlers['updates:status']().status,'error');
    assert(!h.network.length,'status failed before downloading');
    store.readJson(stateFile);
    assert.equal((await h.handlers['updates:check']()).status,'ready');
  }
  {
    const h = makeHarness('capacity');
    h.setRegular(validMeta);
    const statfs = fs.statfsSync;
    let remaining = 512;
    try {
      fs.statfsSync = dir => dir === h.dir ? {bsize:1,bavail:remaining} : statfs(dir);
      await assert.rejects(h.handlers['updates:check'](), /disk space/);
      assert(!fs.readdirSync(h.dir).some(name=>/^update-[a-f0-9]{16}$/.test(name)));
      remaining = 4096;
      assert.equal((await h.handlers['updates:check']()).status,'ready');
      const staged = fs.readdirSync(h.dir).find(name=>/^update-[a-f0-9]{16}$/.test(name));
      assert(!fs.existsSync(path.join(h.dir,staged,'update.zip')));
      remaining = 512;
      await assert.rejects(h.handlers['updates:install'](), /disk space/);
      assert.equal(h.handlers['updates:status']().status,'ready','a valid staged copy is reusable after making space');
      assert(!h.quitCalls);
      remaining = 4096;
      assert.equal((await h.handlers['updates:install']()).ok,true);
    } finally { fs.statfsSync = statfs; }
  }
  {
    const h = makeHarness('move-failure');
    h.setLocation(false,true);
    h.setMoveOutcome(false,null,Error('platform error with local path'));
    h.setPromptAnswer('move');
    await h.ctrl.onLaunch({profile:h.P1});
    assert.equal(h.prompts.length,2);
    assert.equal(h.prompts.at(-1).text,'Could not move Epoch · try again in Settings › About');
    assert.equal(h.retakeCalls,1);
  }
  // §247: retired GitHub token route, one app-wide state, one download & prompt across 2 profiles, install lock
  {
    const h = makeHarness('appwide');
    await new Promise(setImmediate);
    assert.equal(h.handlers['updates:token'], undefined, 'token IPC retired');
    assert(!('token' in h.handlers['updates:status']({}, { profile: h.P1 })), 'no token field in status');
    assert.deepEqual(h.purgedSlots, ['github-updates'], 'legacy token slot cleared once on start');
    assert.equal(JSON.parse(fs.readFileSync(path.join(h.dir, 'update-state.json'), 'utf8')).tokenCleared, true);

    h.setRegular(sign({ version: '0.2.0', file: `Epoch-Browser-0.2.0-${process.arch}.zip`, notes: 'Smoother scrolling' }));
    h.setDelay(20);
    h.setFocused(h.P2);
    const [r1, r2] = await Promise.all([
      h.handlers['updates:check']({}, { profile: h.P1 }),
      h.handlers['updates:check']({}, { profile: h.P2 })
    ]);
    assert.equal(r1.status, 'ready'); assert.equal(r2.status, 'ready');
    assert.equal(h.zipReplies, 1, 'two concurrent profile checks download once');
    assert.equal(h.prompts.length, 1, 'restart prompt shows once');
    assert.equal(h.prompts[0].profile, 'p2', 'prompt goes to most recently focused unlocked profile');
    assert(h.prompts[0].text.includes('Smoother scrolling'), 'restart card shows notes as text');
    assert.equal(h.handlers['updates:status']({}, { profile: h.P1 }).notes, 'Smoother scrolling');
    assert(fs.existsSync(path.join(h.dir, 'update-state.json')), 'state stored at ctx.root/update-state.json');
    assert(!fs.existsSync(path.join(h.P1.dir, 'update-state.json')), 'no per-profile update-state.json');

    // Second install while armed/running refused with "Already installing"
    assert.equal((await h.handlers['updates:install']({}, { profile: h.P1 })).ok, true);
    await assert.rejects(h.handlers['updates:install']({}, { profile: h.P2 }), /^Error: Already installing$/);
  }

  // §247 daily tick: checks once when any unlocked profile has automatic on, skips when all off
  {
    const h = makeHarness('tick');
    h.setRegular(sign({ version: '0.1.1', file: `Epoch-Browser-0.1.1-${process.arch}.zip` }));
    h.setAuto({ p1: false, p2: false });
    h.advance(86400001);
    h.timers[0](); await new Promise(setImmediate);
    assert.equal(h.network.length, 0, 'no check when all profiles have automatic off');
    h.setAuto({ p1: false, p2: true });
    h.timers[0](); await new Promise(setImmediate);
    assert.equal(h.network.length, 1, 'daily tick checks once for the app when any unlocked profile has automatic on');
    h.advance(-3600000); h.timers[0](); await new Promise(setImmediate);
    assert.equal(h.network.length, 1, 'an hour back is still the same day');
    h.advance(-30 * 86400000); h.timers[0](); await new Promise(setImmediate);
    assert.equal(h.network.length, 2, '§457: a clock that was a month ahead does not stop the checks for a month');
  }

  // §249: Move to Applications
  {
    const h = makeHarness('move');
    h.setLocation(false, true);
    assert.equal(h.handlers['updates:status']({}, { profile: h.P1 }).status, 'move-needed');
    // First launch shows "Move Epoch to Applications?" with Not now and Move
    h.setPromptAnswer('later');
    await h.ctrl.onLaunch({ profile: h.P1 });
    assert.equal(h.prompts.length, 1);
    assert.equal(h.prompts[0].text, 'Move Epoch to Applications?');
    assert.deepEqual(Array.from(h.prompts[0].choices, c => c.label), ['Not now', 'Move']);
    // Not now remembered app-wide: another launch does NOT prompt
    h.ctrl.resetForTest();
    await h.ctrl.onLaunch({ profile: h.P1 });
    assert.equal(h.prompts.length, 1, 'Not now remembered across launches');

    // Update check sees newer version -> status move-needed, nothing downloads, asks ONCE
    h.setRegular(sign({ version: '0.2.0', file: `Epoch-Browser-0.2.0-${process.arch}.zip`, notes: 'New build' }));
    const r = await h.handlers['updates:check']({}, { profile: h.P1 });
    assert.equal(r.status, 'move-needed');
    assert.equal(h.zipReplies, 0, 'nothing downloads outside /Applications');
    assert.equal(h.prompts.length, 2, 'asks again once when update is ready');
    assert.equal(h.prompts[1].text, 'Move Epoch to Applications?');
    // Second check does NOT ask again
    await h.handlers['updates:check']({}, { profile: h.P1 });
    assert.equal(h.prompts.length, 2, 'asks again ONLY once when update is ready');

    // Move with conflict 'exists' refuses equal or newer version in /Applications/Epoch Browser.app/Contents/Info.plist
    h.setInstalledAppVersion('0.2.0');
    assert.equal(U.readBundleVersion(h.fakeAppsBundle), '0.2.0', 'reads CFBundleShortVersionString from Info.plist');
    h.setMoveOutcome(true, 'exists');
    await assert.rejects(h.handlers['updates:move']({}, { profile: h.P1 }), /^Error: A newer Epoch is already in Applications$/);
    assert.equal(h.retakeCalls, 1, 're-takes single-instance lock after newer conflict');

    h.setInstalledAppVersion('0.1.1');
    await assert.rejects(h.handlers['updates:move']({}, { profile: h.P1 }), /^Error: A newer Epoch is already in Applications$/);
    assert.equal(h.retakeCalls, 2, 'refuses equal version too and re-takes lock');

    // Move with conflict 'exists' replaces older copy; guards repeated clicks; cancelled quit re-takes lock
    h.setInstalledAppVersion('0.1.0');
    assert.equal((await h.handlers['updates:move']({}, { profile: h.P1 })).ok, true);
    assert.equal(h.releaseCalls, 3);
    assert.equal(h.moveCalls.length, 3);
    await assert.rejects(h.handlers['updates:move']({}, { profile: h.P1 }), /^Error: Already moving to Applications$/);
    assert.equal(h.moveCalls.length, 3, 'repeated click does not call moveToApplicationsFolder again');
    // Cancelled quit: re-takes lock; false return quits
    h.setRetakeResult(false);
    const quitsBefore = h.quitCalls;
    h.cancelQuit();
    assert.equal(h.retakeCalls, 3, 'cancelled quit re-takes single-instance lock');
    assert.equal(h.quitCalls, quitsBefore + 1, 'quits when re-taking lock returns false after cancelled quit');

    // Move with conflict 'existsAndRunning' refuses with "Quit the other Epoch first" and quits if lock re-take returns false
    h.setRetakeResult(false);
    h.setMoveOutcome(false, 'existsAndRunning');
    await assert.rejects(h.handlers['updates:move']({}, { profile: h.P1 }), /^Error: Quit the other Epoch first$/);
    assert.equal(h.retakeCalls, 4);
    assert.equal(h.quitCalls, quitsBefore + 2, 'quits when lock re-take fails after existsAndRunning');

    // False return and exception from moveToApplicationsFolder both re-take lock and quit on false
    h.setMoveOutcome(false, null);
    await assert.rejects(h.handlers['updates:move']({}, { profile: h.P1 }), /Could not move Epoch/);
    assert.equal(h.retakeCalls, 5);
    assert.equal(h.quitCalls, quitsBefore + 3, 'quits when lock re-take fails after false return');

    h.setMoveOutcome(false, null, new Error('move boom'));
    await assert.rejects(h.handlers['updates:move']({}, { profile: h.P1 }), /move boom/);
    assert.equal(h.retakeCalls, 6);
    assert.equal(h.quitCalls, quitsBefore + 4, 'quits when lock re-take fails after exception');

    // In /Applications but parent not writable -> status 'not-writable', no Move allowed, no lock release, nothing downloads
    h.setLocation(true, false);
    assert.equal(h.handlers['updates:status']({}, { profile: h.P1 }).status, 'not-writable');
    const rUnwritable = await h.handlers['updates:check']({}, { profile: h.P1 });
    assert.equal(rUnwritable.status, 'not-writable');
    assert.equal(h.zipReplies, 0, 'nothing downloads when parent folder is not writable');
    const relBefore = h.releaseCalls, movBefore = h.moveCalls.length;
    await assert.rejects(h.handlers['updates:move']({}, { profile: h.P1 }), /^Error: Epoch can't update itself here$/);
    assert.equal(h.releaseCalls, relBefore, 'never releases lock when already in Applications');
    assert.equal(h.moveCalls.length, movBefore, 'never calls moveToApplicationsFolder when already in Applications');
  }

  // §247 token purge: locked profile with a key file keeps tokenCleared false until it unlocks and is purged
  {
    const h = makeHarness('purge-locked', { p1KeyFile: true, p2KeyFile: true, unlocked: ['p1'] });
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    assert.deepEqual(h.purgedSlots, ['github-updates', 'github-updates:p1']);
    const mid = JSON.parse(fs.readFileSync(path.join(h.dir, 'update-state.json'), 'utf8'));
    assert.equal(mid.tokenCleared, false, 'tokenCleared must stay false while a locked profile with a key file has not been purged');
    assert.deepEqual(mid.tokenClearedProfiles, ['p1']);

    // Unlock P2: purges P2 and ONLY THEN marks tokenCleared true
    h.unlockProfile(h.P2);
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    assert.deepEqual(h.purgedSlots, ['github-updates', 'github-updates:p1', 'github-updates:p2']);
    const after = JSON.parse(fs.readFileSync(path.join(h.dir, 'update-state.json'), 'utf8'));
    assert.equal(after.tokenCleared, true, 'tokenCleared becomes true once every profile with a key file is purged');
    assert.deepEqual(after.tokenClearedProfiles, []);
  }

  // §250: Early builds switch, newer valid wins, never downgrade; §252 history cap 10
  {
    const h = makeHarness('early');
    assert.equal(h.handlers['updates:status']({}, { profile: h.P1 }).early, false);
    await h.handlers['updates:early']({ enabled: true }, { profile: h.P1 });
    assert.equal(h.handlers['updates:status']({}, { profile: h.P2 }).early, true, 'early switch is app-wide');

    // Early ON: reads both regular and early, takes newer valid one (early 0.3.0 > regular 0.2.0)
    h.setRegular(sign({ channel: 'regular', version: '0.2.0', file: `Epoch-Browser-0.2.0-${process.arch}.zip`, notes: 'Reg notes' }));
    h.setEarly(sign({ channel: 'early', version: '0.3.0', file: `Epoch-Browser-0.3.0-${process.arch}.zip`, notes: 'Early notes' }));
    const resEarly = await h.handlers['updates:check']({}, { profile: h.P1 });
    assert.equal(resEarly.status, 'ready');
    assert.equal(resEarly.version, '0.3.0');
    assert.equal(resEarly.channel, 'early');
    assert.equal(resEarly.notes, 'Early notes');

    const staged = fs.readdirSync(h.dir).find(name => name.startsWith('update-') && !name.endsWith('.json'));
    assert(staged, 'early candidate was staged');
    await h.handlers['updates:early']({ enabled: false });
    assert(!fs.existsSync(path.join(h.dir, staged)), 'opt-out removes the staged early update');
    await assert.rejects(h.handlers['updates:install'](), /Check for updates first/);
    assert.equal(h.quitCalls, 0);
    await h.handlers['updates:early']({ enabled: true });

    let enteredVerify, finishVerify;
    const verifying = new Promise(resolve => { enteredVerify = resolve; });
    h.setVerify(() => new Promise(resolve => { finishVerify = resolve; enteredVerify(); }));
    const checking = h.handlers['updates:check']();
    await verifying;
    await h.handlers['updates:early']({ enabled: false });
    finishVerify();
    assert.equal((await checking).status, 'idle', 'opt-out during verification prevents ready status');
    assert(!fs.readdirSync(h.dir).includes(staged));
    assert(!fs.readdirSync(h.dir).some(name => name.startsWith('update-') && !name.endsWith('.json')));
    h.setVerify(async () => {});
    await h.handlers['updates:early']({ enabled: true });

    // Early ON when regular (0.4.0) is newer than early (0.3.0): regular wins
    h.ctrl.resetForTest();
    h.setRegular(sign({ channel: 'regular', version: '0.4.0', file: `Epoch-Browser-0.4.0-${process.arch}.zip`, notes: 'Reg 0.4' }));
    const resReg = await h.handlers['updates:check']({}, { profile: h.P1 });
    assert.equal(resReg.version, '0.4.0');
    assert.equal(resReg.channel, 'regular');

    // Early OFF: regular only, and never downgrade (running 0.5.0 while regular is 0.4.0)
    h.ctrl.resetForTest();
    await h.handlers['updates:early']({ enabled: false }, { profile: h.P1 });
    h.setVersion('0.5.0');
    const netBefore = h.network.length;
    const resOff = await h.handlers['updates:check']({}, { profile: h.P1 });
    assert.equal(resOff.status, 'current', 'never downgrades when turning early builds off');
    assert.equal(h.network.length, netBefore + 1, 'fetches regular manifest only when early is off');

    // Missing updateKey refuses updates
    h.setConfig({ updateFeed: feed });
    await assert.rejects(h.handlers['updates:check']({}, { profile: h.P1 }), /signing key/);

    // §252: history capped at 10 entries, newest first, no URLs/paths
    h.setConfig({ updateFeed: feed, updateKey: pubKey });
    for (let i = 0; i < 12; i++) await h.handlers['updates:check']({}, { profile: h.P1 });
    const hist = JSON.parse(fs.readFileSync(path.join(h.dir, 'update-history.json'), 'utf8'));
    assert.equal(hist.length, 10, 'history keeps last 10 check results');
    assert(hist.every(x => Number.isFinite(x.at) && (x.channel === 'regular' || x.channel === 'early') && typeof x.result === 'string' && !x.result.includes('://')));
  }

  console.log('updatefeed checks passed');
})().finally(() => fs.rmSync(root, { recursive: true, force: true })).catch(e => { console.error(e); process.exitCode = 1; });
