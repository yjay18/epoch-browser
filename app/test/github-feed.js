// Offline GitHub feed, draft release and alpha-label fixtures. Run with plain Node.
// All commands, signing, config, packaging, launches and HTTP connections are doubles.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const { Duplex, PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');

const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'epoch-feed-check-'));
const write = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
};
const hash = (data, algo = 'sha256') => crypto.createHash(algo).update(data).digest('hex');
const keyBytes = Buffer.from('offline test public identifier');
const updateKey = keyBytes.toString('base64');
const fixtureSignature = data => Buffer.from(hash(data, 'sha512'), 'hex');
const mockCrypto = {
  createHash: crypto.createHash, randomBytes: crypto.randomBytes,
  createPrivateKey: () => ({ asymmetricKeyType: 'ed25519' }),
  createPublicKey: input => ({ asymmetricKeyType: 'ed25519', export: () => input.key || keyBytes }),
  sign: (_, data) => fixtureSignature(data),
  verify: (_, data, key, sig) => fixtureSignature(data).equals(sig)
};
const never = () => { throw new Error('Unexpected external action'); };
function load(script, mocks = {}, fetch = never) {
  const filename = path.resolve(__dirname, '..', script);
  const source = fs.readFileSync(filename, 'utf8').replace(/^#!.*\n/, '');
  const mod = { exports: {} };
  const requireFake = id => {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id === 'node:crypto') return mockCrypto;
    if (id === 'node:child_process') return { execFile: never, execFileSync: never, spawn: never };
    if (id.startsWith('node:')) return require(id);
    throw new Error('Unexpected dependency ' + id);
  };
  vm.compileFunction(source, ['module', 'require', '__dirname', 'fetch', 'process'], { filename })(
    mod, requireFake, path.dirname(filename), fetch, { arch: 'arm64', platform: 'darwin', argv: [], env: {}, execPath: '/fixture/node' });
  return mod.exports;
}

const C = load('release-config.js');
const uiCopy = load('pages/ui-copy.js');
const regular = 'https://github.com/yjay18/epoch-browser/releases/latest/download/';
const early = 'https://github.com/yjay18/epoch-browser/releases/download/early/';
const blob = 'https://fixture.public.blob.vercel-storage.com/feed/';
const tagPath = v => 'https://github.com/yjay18/epoch-browser/releases/download/v' + v + '/';
const assetBase = 'https://release-assets.githubusercontent.com/fixture/';
const cfg = { updateFeed: regular, feedbackURL: 'https://example.test/feedback', feedbackKey: 'fixture', updateKey };
const store = {
  writePrivate: write,
  readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
};
const U = load('updates.js', { './store': store, './release-config': C, './pages/ui-copy': uiCopy });
const winFile = 'Epoch-Browser-0.2.0-x64-setup.exe';
const zipFile = 'Epoch-Browser-0.2.0-arm64.zip';
const dmgFile = 'Epoch-Browser-0.2.0-arm64.dmg';
const enc = name => name.replaceAll(' ', '%20');
const winManifest = 'epoch-update-win-x64.json', macManifest = 'epoch-update-arm64.json';
const earlyWin = 'epoch-update-early-win-x64.json', earlyMac = 'epoch-update-early-arm64.json';
const installer = Buffer.from('MZ offline fixture');

// Minimal central directory and local header for the updater's zip checks.
function fixtureZip() {
  const name = Buffer.from('Epoch Browser.app/Contents/Info.plist');
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 10); end.writeUInt32LE(local.length + name.length, 16);
  return Buffer.concat([local, name, central, name, end]);
}
const zip = fixtureZip();
const dmg = Buffer.from('fixture image');

function signedWin(version, channel, data = installer, vmp = false) {
  const meta = { platform: 'win32', arch: 'x64', channel, version, file: 'Epoch-Browser-' + version + '-x64-setup.exe',
    vmp, sha512: hash(data, 'sha512'), notes: 'Fixture' };
  return { ...meta, sig: U.signManifest(meta, {}) };
}

// Exercise Node HTTP parsing over a loopback pair of streams. No socket is
// bound, no DNS lookup runs and the logical production URLs stay unchanged.
function loopback(handler) {
  const calls = [];
  const fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    const strict = url.startsWith(blob) || url.startsWith(assetBase);
    assert.equal(init.redirect, strict ? 'error' : 'manual');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(init.headers, undefined);
    assert.ok(init.signal instanceof AbortSignal);
    const [status, body, location] = handler(url, calls.length);
    if (strict && location) throw new TypeError('redirect refused');
    const server = http.createServer((req, res) => {
      res.writeHead(status, location ? { Location: location } : {});
      res.end(body);
    });
    return new Promise((resolve, reject) => {
      http.get('http://127.0.0.1' + new URL(url).pathname, {
        createConnection() {
          const a = new PassThrough(), b = new PassThrough();
          server.emit('connection', Duplex.from({ readable: a, writable: b }));
          return Duplex.from({ readable: b, writable: a });
        }
      }, async res => {
        try {
          const chunks = [];
          for await (const chunk of res) chunks.push(chunk);
          const response = new Response(Buffer.concat(chunks), { status: res.statusCode, headers: res.headers });
          Object.defineProperty(response, 'url', { value: url });
          resolve(response);
        } catch (e) { reject(e); }
      }).on('error', reject);
    });
  };
  return { fetch, calls };
}

function github(files) {
  return loopback(url => {
    const u = new URL(url), name = decodeURIComponent(u.pathname.split('/').at(-1));
    if (url.startsWith(regular)) return [302, '', tagPath('0.2.0') + enc(name)];
    if (url.startsWith(early) || url.startsWith(tagPath('0.2.0'))) return [302, '', assetBase + enc(name) + '?fixture=1'];
    if (url.startsWith(assetBase) && files[name]) return [200, files[name]];
    return [404, ''];
  });
}

async function transports() {
  assert.deepEqual(C.validate(cfg), cfg);
  assert.equal(C.channelFeed(regular, 'early'), early);
  assert.equal(C.channelFeed(regular, 'regular'), regular);
  assert.equal(C.channelFeed(blob, 'early'), blob);
  assert.equal(C.validate({ updateFeed: blob }).updateFeed, blob);
  for (const updateFeed of [
    early, tagPath('0.2.0'), regular.replace('yjay18', 'other'), regular.replace('epoch-browser', 'dot-browser'),
    regular + '?', regular.replace('https:', 'http:'), regular.replace('github.com', 'user@github.com'),
    regular + '#', regular.replace('github.com', 'github.com:555'), regular.replace('epoch-browser', 'other/../epoch-browser')
  ]) {
    assert.equal(C.validate({ updateFeed }).updateFeed, undefined);
  }
  const ok = github({ [macManifest]: '{"ok":1}', [earlyMac]: '{"ok":2}', [zipFile]: zip });
  assert.deepEqual(await U.requestFeed(macManifest, regular, 64, true, ok.fetch), { ok: 1 });
  assert.deepEqual(await U.requestFeed(earlyMac, early, 64, true, ok.fetch), { ok: 2 });
  assert.deepEqual(await U.requestFeed(zipFile, regular, zip.length, false, ok.fetch), zip);
  assert.deepEqual(await U.requestFeed(enc(zipFile), regular, zip.length, false, ok.fetch), zip);
  await assert.rejects(U.requestFeed(zipFile, regular, zip.length - 1, false, ok.fetch), /too large/);
  for (const name of [earlyMac, macManifest + '?x', macManifest + '#x', 'bad.zip', 'a/' + zipFile, dmgFile]) {
    await assert.rejects(U.requestFeed(name, regular, 100, false, never), /Invalid GitHub/);
  }
  // two minutes for a manifest, an hour for the app itself; a failure is one plain line that keeps its cause
  const waits = [], timeout = AbortSignal.timeout;
  AbortSignal.timeout = ms => { waits.push(ms); return timeout.call(AbortSignal, ms); };
  try { await U.requestFeed(macManifest, regular, 64, true, ok.fetch); await U.requestFeed(zipFile, regular, zip.length, false, ok.fetch); } finally { AbortSignal.timeout = timeout; }
  assert.deepEqual(waits, [120000, 3600000]);
  const offline = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(U.requestFeed(macManifest, regular, 64, true, offline), e => e.message === "Couldn't check for updates" && e.cause.message === 'fetch failed');
  await assert.rejects(U.requestFeed(zipFile, regular, 64, false, offline), e => e.message === "Couldn't download the update" && e.cause.message === 'fetch failed');
  const tag = tagPath('0.2.0') + enc(winFile), asset = assetBase + 'opaque?fixture=1';
  const refused = [
    [tag.replace('yjay18', 'other')], [tag.replace('epoch-browser', 'dot-browser')], [tag + '?x'], [tag + '#'],
    [tag.replace('v0.2.0', 'v0.2.1')], [tag.replace(enc(winFile), enc(zipFile))], [tag.replace('https:', 'http:')],
    [tag.replace('github.com', 'github.com:445')], [tag.replace('github.com', 'user@github.com')],
    [asset], ['https://foreign.test/'], [''], [tag, asset.replace('https:', 'http:')],
    [tag, asset.replace('.com/', '.com.evil.test/')], [tag, asset.replace('https://', 'https://user@')],
    [tag, asset.replace('.com/', '.com:4433/')], [tag, asset.replace('release-assets', 'objects')],
    [tag, asset, asset, asset], [tag, asset, 'https://foreign.test/'], [tag, tag, tag, tag]
  ];
  const refusedHop = e => /redirect/.test(e.message + ' ' + e.cause?.message);
  for (const chain of refused) {
    const fixture = loopback((url, n) => [302, '', chain[n - 1]]);
    await assert.rejects(U.requestFeed(winFile, regular, 64, false, fixture.fetch), refusedHop);
    assert.ok(fixture.calls.length <= Math.min(4, chain.length));
  }
  const redirect = loopback(() => [302, '', tag]);
  await assert.rejects(U.requestFeed(winFile, blob, 64, false, redirect.fetch), refusedHop);
  assert.equal(redirect.calls.length, 1);
  await assert.rejects(U.requestFeed(winFile, regular, 64, false, async () => ({ redirected: true })), /redirect/);
  await assert.rejects(U.requestFeed(winFile, regular, 64, false, async () => ({ url: 'https://other.test/' })), /redirect/);
  await assert.rejects(U.requestFeed(winFile, regular, 64, false, async () => new Response('unexpected')), /redirect/);
  const direct = loopback(() => [200, '{"ok":1}']);
  await assert.rejects(U.requestFeed(macManifest, regular, 64, true, direct.fetch), /release asset redirect/);
  console.log('Passed GitHub and Blob transport fixtures');
}

function client(files, useEarly = false, platform = 'win32', feed = regular, refuseWrite = false) {
  const dir = fs.mkdtempSync(path.join(root, 'client-')), app = new EventEmitter(), handlers = {}, launches = [], prompts = [];
  const fixture = feed === blob ? loopback(url => [200, files[decodeURIComponent(url.slice(blob.length))]]) : github(files);
  const checked = [];
  const updates = load('updates.js', {
    './store': { ...store, writePrivate(file, bytes) {
      if (refuseWrite && file.endsWith('.exe')) return false;
      return write(file, bytes);
    } },
    './profiles': { list: () => [{ id: 'p1', incognito: false }], lastUsed: () => ({ id: 'p1', incognito: false }), recentList: () => [{ id: 'p1', incognito: false }], isUnlocked: () => true, windowOf: () => ({}) },
    './takeover': { list: () => [] },
    './agent': { isBusy: () => false },
    './chat-store': { of: { has: () => false } },
    './release-config': { ...C, load: () => ({ ...cfg, updateFeed: feed }) },
    './pages/ui-copy': uiCopy, './launch-guard': require('../launch-guard'),
    './package.json': { version: '0.1.4' }
  }, fixture.fetch);
  updates.register({ app, root: dir, isTest: true, handle(name, fn) { handlers[name] = fn; },
    forProfile: () => ({ sendInternal() {}, prompt: async req => { prompts.push(req); return 'later'; } }),
    updateOps: { isPackaged: () => true, platform: () => platform, arch: () => platform === 'win32' ? 'x64' : 'arm64', quit() {},
      installedPath: () => path.join(dir, 'installed'), isInApplicationsFolder: () => true, isParentWritable: () => true,
      extract: async () => checked.push('extract'), verify: async () => checked.push('verify'),
      armInstall: async () => checked.push('arm'),
      spawn(file, args) { launches.push([path.basename(file), args]); return { unref() {} }; } } });
  if (useEarly) handlers['updates:early']({ enabled: true });
  return { dir, fixture, checked, launches, prompts, app, check: handlers['updates:check'], install: handlers['updates:install'] };
}

async function windowsChecks() {
  const regularMeta = signedWin('0.2.0', 'regular'), earlyMeta = signedWin('0.2.1', 'early');
  const files = { [winManifest]: JSON.stringify(regularMeta), [winFile]: installer,
    [earlyWin]: JSON.stringify(earlyMeta), [earlyMeta.file]: installer };
  for (const useEarly of [false, true]) {
    const h = client(files, useEarly);
    const view = await h.check();
    assert.equal(view.status, 'ready');
    assert.equal(view.channel, useEarly ? 'early' : 'regular');
    assert.ok(h.fixture.calls.includes(regular + winManifest));
    assert.equal(h.fixture.calls.includes(early + earlyWin), useEarly);
    const file = useEarly ? earlyMeta.file : winFile;
    assert.ok(h.fixture.calls.includes((useEarly ? early : regular) + enc(file)));
    assert.ok(h.prompts[0].text.includes(`Version ${view.version} alpha is ready`));
    await h.install();
    h.app.emit('quit-cancelled'); h.app.emit('will-quit');
    assert.equal(h.launches.length, 0, 'the owner stayed: a later quit installs nothing by itself');
    await h.install();
    assert.equal(h.launches.length, 0);
    h.app.emit('will-quit');
    assert.deepEqual(h.launches, [[file, ['--updated', '/S', '--force-run']]]);
  }
  const fallback = client({ ...files, [earlyWin]: JSON.stringify(regularMeta) }, true);
  assert.equal((await fallback.check()).channel, 'regular');
  const missingEarly = client({ [winManifest]: files[winManifest], [winFile]: installer }, true);
  assert.equal((await missingEarly.check()).channel, 'regular');
  const blocked = client(files, false, 'win32', regular, true);
  await assert.rejects(blocked.check(), /save Windows update/);
  assert.equal(blocked.launches.length, 0);
  for (const [meta, bytes, reason] of [
    [{ ...regularMeta, notes: 'changed' }, installer, /signature/],
    [{ ...regularMeta, arch: 'arm64' }, installer, /manifest/],
    [{ ...regularMeta, vmp: 'yes' }, installer, /manifest/],
    [earlyMeta, installer, /manifest/],
    [regularMeta, 'MZ changed', /checksum/],
    [signedWin('0.2.0', 'regular', 'XX'), 'XX', /PE header/]
  ]) {
    const h = client({ [winManifest]: JSON.stringify(meta), [winFile]: bytes });
    await assert.rejects(h.check(), reason);
    assert.equal(h.launches.length, 0);
    assert.ok(!fs.readdirSync(h.dir).some(n => /^update-[a-f0-9]+$/.test(n)));
  }
  const bad = client(files);
  await bad.check();
  const staging = fs.readdirSync(bad.dir).find(n => /^update-[a-f0-9]+$/.test(n));
  write(path.join(bad.dir, staging, winFile), 'MZ changed after staging');
  await assert.rejects(bad.install(), /verify/);
  assert.equal(bad.launches.length, 0);
  console.log('Passed Windows regular and early checks, staging and mocked quit');
}

function releaseFixture(fault = '', legacy = false) {
  const appDir = fs.mkdtempSync(path.join(root, 'release-')), dist = path.join(appDir, 'dist');
  const id = 'a'.repeat(40), other = 'b'.repeat(40), version = '0.2.0';
  const config = { ...cfg, updateFeed: legacy ? blob : regular };
  const env = fault === 'legacyEnv'
    ? { DOT_RELEASE_LOCAL: path.join(appDir, 'synthetic-config'), DOT_UPDATE_SIGNING_KEY: path.join(appDir, 'mock-signer'), APPLE_KEYCHAIN_PROFILE: 'unused' }
    : { EPOCH_RELEASE_LOCAL: path.join(appDir, 'synthetic-config'), EPOCH_UPDATE_SIGNING_KEY: path.join(appDir, 'mock-signer'), APPLE_KEYCHAIN_PROFILE: 'unused' };
  const cfgEnv = env.EPOCH_RELEASE_LOCAL || env.DOT_RELEASE_LOCAL;
  const keyEnv = env.EPOCH_UPDATE_SIGNING_KEY || env.DOT_UPDATE_SIGNING_KEY;
  const commands = [], uploads = [], logs = [], served = new Map(), requests = [];
  let draft, verifiedWindows = false;
  write(cfgEnv, JSON.stringify(config));
  write(keyEnv, 'synthetic placeholder');
  write(path.join(appDir, 'package.json'), JSON.stringify({ version }));
  for (const dir of ['mac-arm64/Epoch Browser.app/Contents/Resources', 'win-unpacked/resources']) {
    if (fault === 'withVmp') write(path.join(dist, dir, 'epoch-vmp.json'), JSON.stringify({ vmp: true }));
    write(path.join(dist, dir, 'fixture-baked'), JSON.stringify(fault === 'feed' ? { ...cfg, updateFeed: blob } : config));
  }
  if (fault !== 'dmg') write(path.join(dist, dmgFile), dmg);
  write(path.join(dist, winFile), installer);

  const R = load('bin/release.js', {
    '../updates': U, '../release-config': { ...C, FILE: 'fixture-baked' },
    '@electron/asar': { extractFile(filename) {
      return JSON.stringify({ version, epochRevision: fault === 'commit' && filename.includes('win-unpacked') ? other : id });
    } },
    '../build/verify-windows': { async withVerifiedInstaller(bundle, file, bytes, upload) {
      assert.equal(path.basename(bundle), 'win-unpacked');
      assert.equal(file, winFile);
      if (fault === 'nsis') throw new Error('Rejected NSIS fixture');
      const staged = path.join(appDir, 'snapshot', file);
      write(staged, bytes);
      write(path.join(dist, winFile), 'MZ later build');
      verifiedWindows = true;
      return upload(staged);
    } }
  });

  function gh(args) {
    assert.ok(verifiedWindows);
    if (args[0] === 'api') {
      assert.deepEqual(args.slice(1, 3), ['--hostname', 'github.com']);
      assert.ok(args[3].startsWith('repos/yjay18/epoch-browser/'));
      const resource = args[3].slice('repos/yjay18/epoch-browser/'.length);
      if (resource.startsWith('git/ref/tags/')) {
        if (fault === 'annotated') return JSON.stringify({ object: { type: 'tag', sha: other } });
        return JSON.stringify({ object: { type: 'commit', sha: fault === 'remote' ? other : id } });
      }
      if (resource === 'git/tags/' + other) return JSON.stringify({ object: { type: 'commit', sha: id } });
      if (resource === 'releases') return draft && fault === 'duplicate' ? '42\n43' : (draft || fault === 'exists' ? '42' : '');
      assert.equal(resource, 'releases/42');
      return JSON.stringify(draft);
    }
    assert.deepEqual(args.slice(0, 2), ['release', 'create']);
    assert.ok(!draft);
    assert.ok(args.includes('--verify-tag') && args.includes('--draft'));
    assert.equal(args[args.indexOf('--repo') + 1], 'github.com/yjay18/epoch-browser');
    assert.ok(!args.includes('--clobber') && !args.includes('--latest'));
    const prerelease = args.includes('--prerelease');
    assert.equal(args[2], prerelease ? 'early' : 'v0.2.0');
    const assets = args.filter(a => a.startsWith(appDir)).map(filename => {
      const bytes = fs.readFileSync(filename), name = path.basename(filename);
      if (name === winFile) assert.deepEqual(bytes, installer);
      served.set(name, bytes);
      uploads.push(name);
      return { name, size: bytes.length, digest: 'sha256:' + hash(bytes), state: 'uploaded' };
    });
    if (fault === 'missing') assets.pop();
    if (fault === 'digest') assets[0].digest = 'sha256:' + '0'.repeat(64);
    if (fault === 'missingDigest') delete assets[0].digest;
    if (fault === 'size') assets[1].size++;
    if (fault === 'state') assets[2].state = 'new';
    draft = { draft: fault !== 'public', tag_name: args[2], prerelease, assets };
  }

  function run(cmd, args) {
    commands.push([cmd, ...args]);
    if (cmd === 'git') {
      if (args[0] === 'status') return '';
      assert.equal(args[0], 'rev-parse');
      return args[1] === '--verify' ? id : 'main';
    }
    if (cmd === '/usr/libexec/PlistBuddy') return version;
    if (cmd === '/usr/bin/ditto') return write(args.at(-1), zip);
    if (cmd === 'gh') return gh(args);
    if (fault === 'stapler' && cmd === '/usr/bin/xcrun') throw new Error('stapler failed');
    assert.ok(['npm', '/usr/bin/codesign', '/usr/sbin/spctl', '/usr/bin/xcrun'].includes(cmd));
  }

  const fetch = async (url, opts) => {
    const name = decodeURIComponent(new URL(url).pathname.split('/').at(-1));
    requests.push(String(url));
    assert.equal(opts.credentials, 'omit');
    if (fault === 'postRedirect404' && name === winManifest) {
      if (String(url).startsWith(regular)) return Response.redirect(tagPath(version) + name, 302);
      if (String(url).startsWith(tagPath(version))) return new Response('', { status: 404 });
    }
    if (fault === 'live' && name === winManifest) {
      if (String(url).startsWith(regular)) return Response.redirect(tagPath(version) + name, 302);
      if (String(url).startsWith(tagPath(version))) return Response.redirect(assetBase + name, 302);
      return new Response(JSON.stringify(signedWin(version, 'regular')));
    }
    if (!served.has(name)) return new Response('', { status: 404 });
    return new Response(served.get(name));
  };
  const release = (...argv) => R.runRelease({
    appDir, argv, env, run, fetch, log: s => logs.push(s), pollTimeoutMs: 0
  });
  return { release, commands, uploads, env, logs, requests, served };
}

async function releaseChecks() {
  for (const isEarly of [false, true]) {
    const f = releaseFixture(isEarly ? 'withVmp' : 'annotated');
    const result = await f.release('--github', '--notes', 'Fixture', ...(isEarly ? ['--early', '--no-build'] : []));
    assert.deepEqual(f.uploads, [zipFile, dmgFile, winFile, isEarly ? earlyMac : macManifest, isEarly ? earlyWin : winManifest]);
    assert.deepEqual(f.commands.filter(c => c[0] === 'npm').map(c => c.at(-1)), isEarly ? [] : ['--arm64', '--win']);
    assert.equal(f.commands.filter(c => c[0] === '/usr/bin/xcrun').length, 2);
    assert.ok(f.commands.some(c => c[0] === '/usr/bin/codesign'));
    assert.ok(f.commands.some(c => c[0] === '/usr/sbin/spctl'));
    assert.equal(f.commands.filter(c => c[0] === 'gh' && c[1] === 'release').length, 1);
    assert.ok(f.requests.includes(regular + winManifest) && f.requests.includes(early + earlyWin));
    assert.ok(!f.commands.some(c => c[0] === 'vercel' || c[1] === 'push'));
    assert.equal(result[0].vmp, isEarly);
    assert.equal(result[1].vmp, isEarly);
    assert.equal(result[0].dmgSha256, hash(dmg));
    assert.equal(result[1].sha512, hash(installer, 'sha512'));
    for (const meta of result) U.verifyManifestSignature(meta, updateKey);
    for (const platform of ['darwin', 'win32']) {
      const h = client(Object.fromEntries(f.served), isEarly, platform);
      assert.equal((await h.check()).status, 'ready');
      assert.ok(h.fixture.calls.includes((isEarly ? early : regular) + enc(platform === 'darwin' ? zipFile : winFile)));
      if (platform === 'darwin') {
        await h.install();
        assert.deepEqual(h.checked, ['extract', 'verify', 'verify', 'arm']);
      }
    }
  }
  for (const fault of ['', 'legacyEnv']) {
    const offline = releaseFixture(fault);
    await offline.release('--github', '--verify-only', '--no-build');
    assert.equal(offline.requests.length, 0);
    assert.ok(!offline.commands.some(c => ['gh', 'vercel', 'npm'].includes(c[0])));
  }
  for (const flag of ['--win', '--feed', '--replace', '--arch=x64']) {
    await assert.rejects(releaseFixture().release('--github', flag), /target|replace/);
  }
  await assert.rejects(releaseFixture().release('--github', '--bridge'), /Unknown argument/);
  await assert.rejects(releaseFixture().release('--verify-only'), /requires --github/);
  await assert.rejects(releaseFixture().release('--feed'), /legacy/);
  await assert.rejects(releaseFixture('', true).release('--github'), /regular GitHub/);
  await assert.rejects(releaseFixture().release('promote', '0.2.0', '--arch', 'arm64'), /Blob only/);
  for (const [fault, reason] of [
    ['feed', /updateFeed/], ['commit', /commit/], ['dmg', /DMG/], ['stapler', /stapler/],
    ['nsis', /NSIS/], ['remote', /Remote tag/], ['exists', /already/], ['live', /not newer/],
    ['postRedirect404', /404/]
  ]) {
    const f = releaseFixture(fault);
    await assert.rejects(f.release('--github', '--no-build'), e => reason.test(e.message + ' ' + (e.cause?.message || '')));
    assert.equal(f.uploads.length, 0);
  }
  for (const [fault, reason] of [
    ['missing', /draft/], ['size', /draft/], ['digest', /draft/], ['missingDigest', /draft/],
    ['state', /draft/], ['public', /draft/], ['duplicate', /unique GitHub draft/]
  ]) {
    const f = releaseFixture(fault);
    await assert.rejects(f.release('--github', '--no-build'), reason);
    assert.ok(!f.logs.some(l => l.includes('Verified GitHub draft')));
  }
  console.log('Passed draft checks, combined platform gates and remote asset verification');
}

function versionLabelChecks() {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(uiCopy.RELEASE_LABEL, 'alpha');
  assert.equal(uiCopy.versionLabel(pkg.version), pkg.version + ' alpha');
  assert.equal(uiCopy.versionLabel(''), '');
  const feedback = require('../feedback');
  const meta = feedback.metaInfo({ version: pkg.version, os: 'macOS fixture', arch: 'arm64' });
  assert.equal(meta.version, pkg.version);
  assert.ok(!meta.metaLine.includes('alpha'));
  console.log('Passed version and alpha label checks');
}

async function main() {
  await transports();
  await windowsChecks();
  await releaseChecks();
  versionLabelChecks();
  // GitHub renames uploaded files with characters outside [A-Za-z0-9._+@-] (a space becomes a dot), so every
  // release file name must already be one GitHub keeps: the build's own names and the updater's expected ones
  const safe = /^[A-Za-z0-9._+@-]+$/, build = require('../package.json').build;
  for (const t of [build.dmg.artifactName, build.nsis.artifactName]) assert.match(t.replace('${productName}', build.productName || require('../package.json').productName).replace('${version}', '0.2.0').replace('${arch}', 'x64').replace('${ext}', 'dmg'), safe, t);
  for (const n of [zipFile, dmgFile, winFile, 'epoch-update-arm64.json', 'epoch-update-early-arm64.json', 'epoch-update-win-x64.json']) assert.match(n, safe, n);
  console.log('github-feed checks passed');
}
main().catch(e => { console.error(e); process.exitCode = 1; })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }));
