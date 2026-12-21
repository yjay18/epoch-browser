// Node-only build, config and one-command release regressions (§243, §248, §251); runners are fakes and files disposable.
'use strict';
const assert = require('node:assert/strict'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const C = require('../release-config'), D = require('../build/dist'), A = require('../build/after-pack'), R = require('../bin/release'), U = require('../updates');

function runTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-release-'));
  return runFixtures(root).finally(() => fs.rmSync(root, { recursive: true, force: true }));
}

async function runFixtures(root) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubKey = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const feed = 'https://fixture.public.blob.vercel-storage.com/feed/';
  const fullCfg = { updateFeed: feed, feedbackURL: 'https://example.test/feedback', feedbackKey: 'fixture-fb-secret', updateKey: pubKey };

  // §248 release-config validation (all 4 fields including Ed25519 SPKI DER updateKey)
  assert.deepEqual(C.validate(fullCfg), fullCfg);
  assert.equal(C.channelFeed(C.GITHUB_FEED, 'regular'), C.GITHUB_FEED);
  assert.equal(C.channelFeed(C.GITHUB_FEED, 'early'), C.GITHUB_EARLY);
  assert.equal(C.channelFeed(feed, 'early'), feed);
  assert.equal(C.validate({ ...fullCfg, updateFeed: C.GITHUB_FEED }).updateFeed, C.GITHUB_FEED);
  for (const updateFeed of [
    C.GITHUB_EARLY,
    `https://github.com/${C.GITHUB_REPO}/releases/download/v0.2.0/`,
    'https://github.com/yjay18/dot-browser/releases/latest/download/',
    'https://github.com/other/epoch-browser/releases/latest/download/',
    C.GITHUB_FEED.replace('https:', 'http:'),
    C.GITHUB_FEED.replace('github.com', 'user@github.com'),
    C.GITHUB_FEED.replace('github.com', 'github.com:444'),
    C.GITHUB_FEED + '?x=1',
    C.GITHUB_FEED + '#x',
    C.GITHUB_FEED.replace('epoch-browser', 'other/../epoch-browser')
  ]) {
    assert.equal(C.validate({ updateFeed }).updateFeed, undefined);
  }
  assert.equal(C.hasAllFields(C.validate(fullCfg)), true);
  assert.equal(C.hasAllFields(C.validate({ ...fullCfg, updateKey: undefined })), false);
  for (const updateFeed of ['https://evil.test/', 'http://fixture.public.blob.vercel-storage.com/', feed.slice(0, -1), feed + '?x=1', feed + '#x', feed + '?', feed + '#', feed.replace('https://', 'https://u:p@'), 'https://public.blob.vercel-storage.com/', 'https://fixture.public.blob.vercel-storage.com.evil.test/']) {
    assert.equal(C.validate({ updateFeed }).updateFeed, undefined);
  }
  const rsaPub = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  for (const badKey of ['not-base64!!!', Buffer.from('short').toString('base64'), rsaPub, pubKey + 'AAAA']) {
    assert.equal(C.validate({ updateKey: badKey }).updateKey, undefined);
  }
  assert.deepEqual(C.validate({ feedbackURL: 'http://example.test/', feedbackKey: 'x'.repeat(129) }), {});
  assert.deepEqual(C.validate(null), {});

  const config = path.join(root, 'config.json'); fs.writeFileSync(config, JSON.stringify({ updateFeed: feed }));
  const legacyConfig = path.join(root, 'legacy-config.json'); fs.writeFileSync(legacyConfig, JSON.stringify({ feedbackURL: 'https://example.test/legacy-fb' }));
  assert.deepEqual(C.load({ packaged: false, env: { EPOCH_RELEASE_CONFIG: config, DOT_RELEASE_CONFIG: legacyConfig } }), { updateFeed: feed });
  assert.deepEqual(C.load({ packaged: false, env: { DOT_RELEASE_CONFIG: legacyConfig } }), { feedbackURL: 'https://example.test/legacy-fb' });
  assert.deepEqual(C.load({ packaged: true, resourcesPath: root, env: { EPOCH_RELEASE_CONFIG: config } }), {});
  fs.writeFileSync(path.join(root, C.FILE), JSON.stringify({ feedbackKey: 'baked' }));
  assert.deepEqual(C.load({ packaged: true, resourcesPath: root, env: { EPOCH_RELEASE_CONFIG: config } }), { feedbackKey: 'baked' });
  assert.deepEqual(C.load({ packaged: false, env: {} }), {});
  fs.writeFileSync(config, '{'); assert.deepEqual(C.load({ packaged: false, env: { EPOCH_RELEASE_CONFIG: config } }), {});

  // §248 after-pack: EPOCH_RELEASE_LOCAL (with DOT_RELEASE_LOCAL fallback) + writes epoch-release.json BEFORE darwin early return
  const bundle = path.join(root, 'Epoch Browser.app');
  assert.throws(() => A.writeReleaseConfig(bundle, { localFile: config, env: {} }), /^Error: Invalid release configuration JSON$/);
  fs.writeFileSync(config, JSON.stringify(fullCfg));
  assert.deepEqual(A.writeReleaseConfig(bundle, { env: { EPOCH_RELEASE_LOCAL: config, DOT_RELEASE_LOCAL: legacyConfig, EPOCH_FEEDBACK_KEY: 'ignored' } }), fullCfg);
  assert.deepEqual(A.writeReleaseConfig(bundle, { env: { DOT_RELEASE_LOCAL: legacyConfig } }), { feedbackURL: 'https://example.test/legacy-fb' });
  assert.throws(() => A.writeReleaseConfig(bundle, { env: { EPOCH_RELEASE_LOCAL: path.join(root, 'missing.json') } }), /not found/);
  assert.deepEqual(A.writeReleaseConfig(bundle, { localFile: path.join(root, 'missing'), env: { EPOCH_FEEDBACK_URL: 'https://example.test/send', EPOCH_UPDATE_KEY: pubKey, DOT_FEEDBACK_URL: 'https://example.test/old' } }), { feedbackURL: 'https://example.test/send', updateKey: pubKey });
  assert.deepEqual(A.writeReleaseConfig(bundle, { localFile: path.join(root, 'missing'), env: { DOT_UPDATE_FEED: feed, DOT_FEEDBACK_URL: 'https://example.test/old', DOT_FEEDBACK_KEY: 'old-k', DOT_UPDATE_KEY: pubKey } }), { updateFeed: feed, feedbackURL: 'https://example.test/old', feedbackKey: 'old-k', updateKey: pubKey });
  A.writeReleaseConfig(bundle, { localFile: path.join(root, 'missing'), env: {} });
  assert(!fs.existsSync(path.join(bundle, 'Contents/Resources', C.FILE)));

  // Non-darwin platforms also receive resources/epoch-release.json before the darwin-only early return
  const hook = { exports: {} }, calls = [];
  const hookSource = fs.readFileSync(require.resolve('../build/after-pack'), 'utf8');
  vm.runInNewContext(hookSource, { exports: hook.exports, module: hook, require: Object.assign(id => id === '../release-config' ? C : require(id), { main: null }), __dirname: root, process: { env: {} }, console: { warn: () => {}, log: () => {} } });
  fs.writeFileSync(path.join(root, 'release.local.json'), JSON.stringify(fullCfg));
  const winOut = path.join(root, 'win-out'), macOut = path.join(root, 'mac-out');
  await hook.exports.default({ electronPlatformName: 'win32', appOutDir: winOut, packager: { appInfo: { productFilename: 'Epoch Browser' }, generateFuseConfig: async f => f, addElectronFuses: async (_c, f) => calls.push(['win32', f]) } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(winOut, 'resources', C.FILE), 'utf8')), fullCfg, 'non-darwin writes resources/epoch-release.json');
  await hook.exports.default({ electronPlatformName: 'darwin', appOutDir: macOut, packager: { appInfo: { productFilename: 'Epoch Browser' }, generateFuseConfig: async f => f, addElectronFuses: async (_c, f) => calls.push(['darwin', f]) } });
  assert.equal(calls[1][1].grantFileProtocolExtraPrivileges, true);
  assert.equal(calls[1][1].enableCookieEncryption, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(macOut, 'Epoch Browser.app/Contents/Resources', C.FILE), 'utf8')), fullCfg);
  assert(!fs.existsSync(path.join(macOut, 'Epoch Browser.app/Contents/Resources/epoch-vmp.json')));

  // §243 dist.js DMG notarisation checks
  const dmgs = [path.join(root, 'Epoch-Browser-1.2.3-arm64.dmg'), path.join(root, 'Epoch-Browser-1.2.3-x64.dmg')], commands = [];
  D.notariseDmgs(dmgs, 'fixture', (cmd, args) => { commands.push([cmd, args]); });
  assert.deepEqual(commands, dmgs.flatMap(d => [['/usr/bin/xcrun', ['notarytool', 'submit', d, '--keychain-profile', 'fixture', '--wait']], ['/usr/bin/xcrun', ['stapler', 'staple', d]], ['/usr/bin/xcrun', ['stapler', 'validate', d]]]));
  for (let fail = 0; fail < 3; fail++) { let n = 0; assert.throws(() => D.notariseDmgs(dmgs, 'fixture', () => ({ status: n++ === fail ? 1 : 0 })), /dist:.*failed/); assert.equal(n, fail + 1); }
  fs.writeFileSync(dmgs[1], 'old'); fs.writeFileSync(path.join(root, 'Epoch-Browser-0.1.0-arm64.dmg'), 'stale');
  let builderArgs, steps = [];
  // §282: each CPU's run gets its own castLabs Electron; the installed Apple-chip copy needs no override.
  const electronDist = arch => arch === 'arm64' ? path.join(root, 'node_modules/electron/dist') : path.join(root, 'cache', arch);
  assert.equal(D.runDist({ root, distDir: root, version: '1.2.3', env: {}, argv: ['--arm64'], electronDist, checkProfile: () => true, log: () => {}, spawnBuilder: (_bin, args) => { builderArgs = args; fs.writeFileSync(dmgs[0], 'new'); return { status: 0 }; }, execStep: (_cmd, args) => { steps.push(args); } }), 0);
  assert.deepEqual(builderArgs, ['--mac', '--publish', 'never', '--arm64']); assert.equal(steps.length, 3); assert.equal(steps[0][2], dmgs[0]);
  steps = []; assert.equal(D.runDist({ root, distDir: root, version: '1.2.3', env: {}, argv: ['--x64'], electronDist, checkProfile: () => false, log: () => {}, spawnBuilder: (_bin, args) => { builderArgs = args; return { status: 0 }; }, execStep: () => { throw Error('must not run'); } }), 0);
  assert.deepEqual(builderArgs, ['--mac', '--publish', 'never', '--x64', '-c.electronDist=' + path.join(root, 'cache', 'x64')]);
  const both = [];
  assert.equal(D.runDist({ root, distDir: root, version: '1.2.3', env: {}, argv: ['--x64', '--dir', '--arm64'], electronDist, checkProfile: () => false, log: () => {}, spawnBuilder: (_bin, args) => { both.push(args); return { status: 0 }; } }), 0);
  assert.deepEqual(both, [['--mac', '--publish', 'never', '--dir', '--arm64'], ['--mac', '--publish', 'never', '--dir', '--x64', '-c.electronDist=' + path.join(root, 'cache', 'x64')]]);
  assert.deepEqual(D.archRuns(['--dir'], 'arm64'), [{ arch: 'arm64', argv: ['--dir', '--arm64'] }]);
  assert.equal(D.runDist({ root, distDir: root, version: '1.2.3', env: {}, electronDist, hostArch: 'arm64', checkProfile: () => true, log: () => {}, spawnBuilder: () => ({ status: 7 }) }), 7);
  assert.equal(D.runDist({ root, distDir: root, version: '1.2.3', env: {}, argv: ['--dir'], electronDist, hostArch: 'arm64', checkProfile: () => true, log: () => {}, spawnBuilder: () => ({ status: 0 }), execStep: () => { throw Error('unchanged DMGs must not be notarised'); } }), 0);

  const mustNotNotarise = () => { throw Error('Windows must not touch notarization'); };
  assert.equal(D.runDist({
    root, version: '1.2.3', env: {}, argv: ['--win'], hostArch: 'arm64',
    electronDist: (arch, { platform }) => {
      assert.equal(arch, 'x64');
      assert.equal(platform, 'win32');
      return path.join(root, 'win32-x64');
    },
    checkProfile: mustNotNotarise, execStep: mustNotNotarise,
    spawnBuilder: (_bin, args) => {
      assert.deepEqual(args, ['--win', '--publish', 'never', '--x64', '-c.electronDist=' + path.join(root, 'win32-x64')]);
      return { status: 0 };
    }
  }), 0);
  assert.throws(() => D.archRuns(['--win', '--arm64'], 'arm64'), /x64 only/);
  const ico = fs.readFileSync(path.join(__dirname, '../build/icon.ico'));
  assert.deepEqual([...ico.subarray(0, 6)], [0, 0, 1, 0, 7, 0]);
  assert.deepEqual(Array.from({ length: 7 }, (_, i) => ico[6 + i * 16] || 256), [16, 24, 32, 48, 64, 128, 256]);
  const nsh = fs.readFileSync(path.join(__dirname, '../build/installer.nsh'), 'utf8');
  assert.match(nsh, /WriteRegStr HKCU "Software\\RegisteredApplications" "Epoch Browser"/);
  assert.equal((nsh.match(/Epoch Browser\.exe\$\\" -- \$\\"%1\$\\"/g) || []).length, 2, 'link and file commands fence %1 behind -- (§283)');

  // §248 keygen: 0600, refuse overwrite, prints ONLY public key
  const keyFile = path.join(root, 'keys/update.pem');
  let keygenOut = '';
  const generatedPub = R.keygen(keyFile, { write: s => { keygenOut += s; } });
  assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600, 'private key written with mode 0600');
  assert.equal(keygenOut, generatedPub + '\n', 'keygen prints only the public key');
  assert(!keygenOut.includes('PRIVATE KEY'));
  assert.equal(C.validate({ updateKey: generatedPub }).updateKey, generatedPub);
  assert.throws(() => R.keygen(keyFile, { write: () => {} }), /overwrite/);

  // Only a clean source tree gets its commit written to the packaged app.
  const sourceId = 'c0ffee12'.repeat(5);
  const cleanGit = ([cmd]) => cmd === 'rev-parse' ? sourceId + '\n' : '';
  assert.equal(D.sourceRevision(root, cleanGit), sourceId);
  assert.equal(D.sourceRevision(root, () => { throw Error('unavailable'); }), '');
  assert.equal(D.sourceRevision(root, ([cmd]) => cmd === 'rev-parse' ? sourceId : ' M app/main.js'), '');
  assert.equal(C.revision('local/main'), '');
  assert.equal(C.revision('b'.repeat(64)), 'b'.repeat(64));
  assert.equal(C.revision('c'.repeat(41)), '');
  for (const target of ['--arm64', '--x64', '--win']) {
    let args;
    assert.equal(D.runDist({ root, version:'0.2.0', argv:[target], git:cleanGit, electronDist,
      checkProfile:() => false, log() {}, spawnBuilder:(_bin, a) => { args = a; return {status:0}; } }), 0);
    assert.ok(args.includes('-c.extraMetadata.epochRevision=' + sourceId));
  }
  assert.equal(D.profileName({}), 'dot-notary');
  assert.equal(D.profileName({ DOT_NOTARY_PROFILE: 'old-notary' }), 'old-notary');
  assert.equal(D.profileName({ EPOCH_NOTARY_PROFILE: 'epoch-notary', DOT_NOTARY_PROFILE: 'old-notary' }), 'epoch-notary');
  const stampSource = path.join(root, 'stamped');
  fs.mkdirSync(stampSource);
  const asar = require('@electron/asar');
  // The hidden update suite also runs these fixtures. Electron's normal fs
  // treats an asar as a directory, but this operation copies the packed bytes.
  const raw = process.versions.electron ? require('original-fs') : fs;
  for (const version of ['0.2.0', '0.3.0', 'old']) {
    fs.writeFileSync(path.join(stampSource, 'package.json'), JSON.stringify(version === 'old'
      ? {version:'0.2.0'} : {version, epochRevision:sourceId}));
    await asar.createPackage(stampSource, path.join(root, version + '.asar'));
  }

  // §248 one-command release with injected runner
  const SECRET_BLOB = 'vercel_blob_rw_SUPER_SECRET_TOKEN_999';
  const SECRET_STARS = 'alpha-beta-gamma-constellation-secret';
  const privPem = privateKey.export({ format: 'pem', type: 'pkcs8' });

  function makeReleaseEnv(name, opts = {}) {
    const base = path.join(root, name), appDir = path.join(base, 'app'), siteDir = path.join(base, 'site'), secretDir = path.join(base, 'secret');
    fs.mkdirSync(path.join(appDir, 'build'), { recursive: true });
    fs.mkdirSync(siteDir, { recursive: true });
    fs.mkdirSync(secretDir, { recursive: true });
    fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ version: opts.version || '0.2.0' }));
    const ownerCfgFile = path.join(secretDir, 'release.local.json');
    if (opts.withConfig !== false) fs.writeFileSync(ownerCfgFile, JSON.stringify(opts.ownerCfg || fullCfg));
    const privPath = path.join(secretDir, 'update-signing.pem');
    fs.writeFileSync(privPath, privPem, { mode: 0o600 });
    fs.writeFileSync(path.join(secretDir, 'constellation.txt'), SECRET_STARS + '\n');
    fs.writeFileSync(path.join(secretDir, 'payload.json'), JSON.stringify(opts.payload || { downloads: {} }, null, 2));

    const ran = [], logs = [];
    let pollHits = 0, uploadedManifest = null;
    const seedDist = (arch = 'arm64') => {
      const resDir = path.join(appDir, 'dist', arch === 'arm64' ? 'mac-arm64' : 'mac', 'Epoch Browser.app/Contents/Resources');
      fs.mkdirSync(resDir, { recursive: true });
      if (opts.vmp === true) fs.writeFileSync(path.join(resDir, 'epoch-vmp.json'), JSON.stringify({ vmp: true }));
      raw.copyFileSync(path.join(root, (opts.old ? 'old' : opts.version || '0.2.0') + '.asar'), path.join(resDir, 'app.asar'));
      const baked = opts.bakedCfg === undefined ? fullCfg : opts.bakedCfg;
      if (baked) fs.writeFileSync(path.join(resDir, C.FILE), JSON.stringify(baked));
      fs.writeFileSync(path.join(appDir, 'dist', `Epoch-Browser-${opts.version || '0.2.0'}-${arch}.dmg`), Buffer.from('FAKE-DMG-BYTES'));
    };
    if (opts.prebuildArch) seedDist(opts.prebuildArch);
    const run = (cmd, args, runOpts = {}) => {
      ran.push({ cmd, args: [...args], cwd: runOpts.cwd, env: runOpts.env });
      if (opts.failOn && opts.failOn(cmd, args)) throw new Error(`Injected failure: ${cmd} ${args.join(' ')}`);
      if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === '--verify') return opts.revision ?? sourceId;
      if (cmd === 'git' && args[0] === 'rev-parse') return opts.branch ?? 'main';
      if (cmd === 'git' && args[0] === 'status') return opts.dirty ?? '';
      if (cmd === 'git' && args[0] === 'diff') return ' vault.bin | 2 +-\n';
      if (cmd === 'npm' && args[1] === 'dist') {
        seedDist(args.at(-1).replace(/^--/, ''));
      }
      if (cmd === '/usr/libexec/PlistBuddy') return opts.bundleVersion || opts.version || '0.2.0';
      if (cmd === '/usr/bin/ditto') {
        fs.writeFileSync(args.at(-1), Buffer.from('FAKE-ZIP-BYTES'));
      }
      if (cmd === '/fake/vercel' && args[0] === 'blob' && args[1] === 'put' && args[2].endsWith('.json')) {
        uploadedManifest = JSON.parse(fs.readFileSync(args[2], 'utf8'));
      }
      return '';
    };
    const fetchImpl = async (url, init = {}) => {
      const s = String(url);
      if (s.endsWith('.zip')) {
        if (opts.existingZip) return new Response(null, { status: 200 });
        return new Response('not found', { status: 404 });
      }
      if (s.endsWith('.dmg')) {
        if (opts.dmgBytes) return new Response(opts.dmgBytes);
        return new Response('not found', { status: 404 });
      }
      if (opts.liveManifest && !uploadedManifest && !s.includes('early')) return new Response(JSON.stringify(opts.liveManifest));
      if (!uploadedManifest) return new Response('not found', { status: 404 });
      pollHits++;
      if (pollHits < 2) return new Response(JSON.stringify({ version: '0.1.1', sha512: '0'.repeat(128) }));
      return new Response(JSON.stringify(uploadedManifest));
    };
    const env = {
      ...(opts.noNotaryEnv ? {} : { APPLE_KEYCHAIN_PROFILE: 'dot-notary' }),
      EPOCH_RELEASE_LOCAL: opts.withConfig === false ? path.join(secretDir, 'absent.json') : ownerCfgFile,
      EPOCH_UPDATE_SIGNING_KEY: privPath,
      BLOB_READ_WRITE_TOKEN: SECRET_BLOB,
      VERCEL_BIN: '/fake/vercel',
      EPOCH_SITE_DIR: siteDir,
      EPOCH_SECRET_DIR: secretDir,
      ...(opts.extraEnv || {})
    };
    return { appDir, siteDir, secretDir, env, ran, logs, run, fetchImpl, getUploaded: () => uploadedManifest, getPollHits: () => pollHits };
  }

  for (const early of [false, true]) {
    const e = makeReleaseEnv('win-' + early, { noNotaryEnv: true });
    delete e.env.EPOCH_SITE_DIR;
    delete e.env.EPOCH_SECRET_DIR;
    const bundle = path.join(e.appDir, 'dist/win-unpacked');
    const resources = path.join(bundle, 'resources');
    fs.mkdirSync(resources, { recursive: true });
    fs.writeFileSync(path.join(resources, C.FILE), JSON.stringify(fullCfg));
    const source = path.join(e.appDir, 'fixture-source');
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({version:'0.2.0', epochRevision:sourceId}));
    await require('@electron/asar').createPackage(source, path.join(resources, 'app.asar'));
    const file = 'Epoch-Browser-0.2.0-x64-setup.exe';
    const uploaded = 'MZ fixture';
    const dest = path.join(e.appDir, 'dist', file);
    fs.writeFileSync(dest, uploaded);
    const exe = Buffer.alloc(144);
    exe.write('MZ'); exe.writeUInt32LE(128, 60); exe.write('PE', 128);
    const dot = path.join(bundle, 'Epoch Browser.exe');
    fs.writeFileSync(dot, exe);
    const member = 'Path = $PLUGINSDIR/app-64.7z\nSize = 4\nMethod = Copy\n\n';
    const summary = hex => 'Files: 5\nSize: 412\nSHA256 for data and names:    ' + hex.repeat(64) + '-00000002\n';
    let staged;
    const runWin = (fault = '') => R.runRelease({
      argv: early ? ['--win', '--early', '--no-build'] : ['--win'],
      env:e.env, appDir:e.appDir, fetch:e.fetchImpl, log() {}, sleep:async () => {},
      archiveTools: { sevenZip:'/fake/7za', exec(cmd, args, opts) {
        assert.equal(cmd, '/fake/7za');
        if (args[0] === 'l') {
          staged = args.find(arg => arg.endsWith(file));
          assert.notEqual(staged, dest); assert.equal(fs.readFileSync(staged, 'utf8'), uploaded);
          if (fault === 'unreadable') throw new Error('7-Zip failed');
          if (fault === 'wrong arch') return member.replace('64', '32');
          if (fault === 'ambiguous') return member + member;
          return member;
        }
        if (args[0] === 'x') {
          assert.ok(args.includes('-so') && args.includes('$PLUGINSDIR/app-64.7z'));
          fs.writeSync(opts.stdio[1], fault === 'truncated' ? 'xx' : 'xxxx');
          return;
        }
        if (args[0] === 'h') {
          assert.equal(opts.cwd, bundle);
          if (!fault) fs.writeFileSync(dest, 'MZ different later build');
          return summary('a');
        }
        assert.equal(args[0], 't');
        return fault === 'malformed' ? 'Everything is Ok' : summary(fault === 'stale' ? 'b' : 'a');
      } },
      run(cmd, args, opts) {
        if (cmd === '/fake/vercel' && args[2].endsWith('.exe')) {
          assert.equal(args[2], staged);
          assert.equal(fs.readFileSync(args[2], 'utf8'), uploaded);
        }
        return e.run(cmd, args, opts);
      }
    });
    await assert.rejects(runWin(), /not Windows x64/);
    exe.writeUInt16LE(0x8664, 132); fs.writeFileSync(dot, exe);
    for (const [fail, reason] of [['ambiguous', /one NSIS/], ['wrong arch', /one NSIS/], ['unreadable', /7-Zip/],
      ['truncated', /Incomplete/], ['malformed', /checksum/], ['stale', /does not match/]]) {
      await assert.rejects(runWin(fail), reason);
      assert.ok(staged && !fs.existsSync(staged));
      assert.ok(!e.ran.some(r => r.cmd === '/fake/vercel'));
      assert.ok(!fs.readdirSync(path.dirname(dest)).some(n => n.startsWith('epoch-update-')));
    }
    const meta = await runWin();
    assert.equal(fs.existsSync(staged), false);
    assert.equal(meta.sha512, crypto.createHash('sha512').update(uploaded).digest('hex'));
    assert.equal(meta.platform, 'win32');
    assert.equal(meta.vmp, false);
    assert.equal(meta.file, file);
    const puts = e.ran.filter(r => r.cmd === '/fake/vercel').map(r => path.basename(r.args[2]));
    assert.deepEqual(puts, [file, early ? 'epoch-update-early-win-x64.json' : 'epoch-update-win-x64.json']);
    assert.equal(e.ran.some(r => r.cmd === 'npm' && r.args.at(-1) === '--win'), !early);
  }

  for (const opts of [{ revision:'a'.repeat(40) }, { old:true }]) {
    const e = makeReleaseEnv(opts.old ? 'pre-revision' : 'other-revision', {prebuildArch:'arm64', ...opts});
    await assert.rejects(R.runRelease({argv:['--no-build', '--feed', '--arch', 'arm64'], env:e.env,
      appDir:e.appDir, fetch:e.fetchImpl, run:e.run, log() {}, sleep:async () => {}}), /current release commit/);
    assert.ok(!e.ran.some(r => r.cmd === '/fake/vercel'));
  }

  // 1) No release config stops BEFORE building
  {
    const e = makeReleaseEnv('no-config', { withConfig: false });
    await assert.rejects(R.runRelease({ argv: ['--feed', '--arch', 'arm64', '--notes', 'Test'], env: e.env, appDir: e.appDir, run: e.run, fetch: e.fetchImpl, log: s => e.logs.push(s), ask: async () => 'n', sleep: async () => {} }), /config is missing/);
    assert(!e.ran.some(c => c.cmd === 'npm'), 'must stop before building when release config is missing');
  }

  // 2) Dirty tree or non-main branch stops BEFORE building
  {
    const e1 = makeReleaseEnv('not-main', { branch: 'feature' });
    await assert.rejects(R.runRelease({ argv: ['--feed', '--arch', 'arm64'], env: e1.env, appDir: e1.appDir, run: e1.run, fetch: e1.fetchImpl, log: () => {}, ask: async () => 'n', sleep: async () => {} }), /main/);
    assert(!e1.ran.some(c => c.cmd === 'npm'));

    const e2 = makeReleaseEnv('dirty', { dirty: ' M app/updates.js' });
    await assert.rejects(R.runRelease({ argv: ['--feed', '--arch', 'arm64'], env: e2.env, appDir: e2.appDir, run: e2.run, fetch: e2.fetchImpl, log: () => {}, ask: async () => 'n', sleep: async () => {} }), /clean/);
    assert(!e2.ran.some(c => c.cmd === 'npm'));
  }

  // 3) Version not newer than live feed stops BEFORE building
  {
    const e = makeReleaseEnv('not-newer', { version: '0.1.1', liveManifest: { version: '0.1.1' } });
    await assert.rejects(R.runRelease({ argv: ['--feed', '--arch', 'arm64'], env: e.env, appDir: e.appDir, run: e.run, fetch: e.fetchImpl, log: () => {}, ask: async () => 'n', sleep: async () => {} }), /not newer/);
    assert(!e.ran.some(c => c.cmd === 'npm'));
  }

  // 4) Built bundle missing a field in epoch-release.json stops BEFORE upload
  {
    const e = makeReleaseEnv('missing-field', { bakedCfg: { updateFeed: feed, feedbackURL: fullCfg.feedbackURL, feedbackKey: fullCfg.feedbackKey } });
    await assert.rejects(R.runRelease({ argv: ['--feed', '--arch', 'arm64'], env: e.env, appDir: e.appDir, run: e.run, fetch: e.fetchImpl, log: () => {}, ask: async () => 'n', sleep: async () => {} }), /missing required fields/);
    assert(e.ran.some(c => c.cmd === 'npm'), 'built before checking bundle');
    assert(!e.ran.some(c => c.cmd === '/fake/vercel'), 'must stop before upload when bundle misses a field');
  }

  // 5) Full arm64 release: order (zip -> DMG -> seal/commit/push -> manifest last -> poll), cache-control 60, SEAL_PAYLOAD, zero secret leaks
  {
    const e = makeReleaseEnv('full-arm64', { version: '0.2.0', liveManifest: { version: '0.1.1' } });
    const meta = await R.runRelease({
      argv: ['--feed', '--arch', 'arm64', '--notes', 'Faster tabs\x07'],
      env: e.env, appDir: e.appDir, run: e.run, fetch: e.fetchImpl,
      log: s => e.logs.push(s), ask: async () => 'y', sleep: async () => {}, pollIntervalMs: 1
    });
    assert.equal(meta.platform, 'darwin'); assert.equal(meta.channel, 'regular'); assert.equal(meta.vmp, false); assert.equal(meta.notes, 'Faster tabs');
    U.verifyManifestSignature(meta, pubKey);
    // All three uploads pass --cache-control-max-age 60
    const vercelCalls = e.ran.filter(c => c.cmd === '/fake/vercel');
    assert.deepEqual(vercelCalls.map(c => c.args[c.args.indexOf('--pathname') + 1]), ['feed/Epoch-Browser-0.2.0-arm64.zip', 'feed/Epoch-Browser-0.2.0-arm64.dmg', 'feed/epoch-update-arm64.json']);
    for (const vc of vercelCalls) {
      const idx = vc.args.indexOf('--cache-control-max-age');
      assert(idx >= 0 && vc.args[idx + 1] === '60', 'zip, DMG and manifest all use --cache-control-max-age 60');
    }
    // Exact order: zip < DMG < seal < git commit < git push < manifest
    const idxZip = e.ran.findIndex(c => c.cmd === '/fake/vercel' && c.args.includes('feed/Epoch-Browser-0.2.0-arm64.zip'));
    const idxDmg = e.ran.findIndex(c => c.cmd === '/fake/vercel' && c.args.includes('feed/Epoch-Browser-0.2.0-arm64.dmg'));
    const idxSeal = e.ran.findIndex(c => c.args.includes('tools/seal.mjs'));
    const idxCommit = e.ran.findIndex(c => c.cmd === 'git' && c.args[0] === 'commit' && c.cwd === e.siteDir);
    const idxPush = e.ran.findIndex(c => c.cmd === 'git' && c.args[0] === 'push' && c.cwd === e.siteDir);
    const idxManifest = e.ran.findIndex(c => c.cmd === '/fake/vercel' && c.args.includes('feed/epoch-update-arm64.json'));
    assert(idxZip < idxDmg && idxDmg < idxSeal && idxSeal < idxCommit && idxCommit < idxPush && idxPush < idxManifest, 'manifest uploads strictly last after site commit & push');
    // No gh anywhere
    assert(!e.ran.some(c => c.cmd === 'gh'), 'GitHub upload retired');
    // Site vault payload updated, legacy download === mac-arm64
    const payload = JSON.parse(fs.readFileSync(path.join(e.secretDir, 'payload.json'), 'utf8'));
    assert.equal(payload.downloads['mac-arm64'].version, '0.2.0');
    assert.equal(payload.downloads['mac-arm64'].notarised, true);
    assert.equal(payload.downloads['mac-arm64'].url, feed + 'Epoch-Browser-0.2.0-arm64.dmg');
    assert.deepEqual(payload.download, payload.downloads['mac-arm64']);
    // seal.mjs ran in EPOCH_SITE_DIR with SEAL_STARS and absolute SEAL_PAYLOAD in env, never argv
    const seal = e.ran[idxSeal];
    assert(seal && seal.cwd === e.siteDir && seal.env.SEAL_STARS === SECRET_STARS);
    assert.equal(seal.env.SEAL_PAYLOAD, path.resolve(e.secretDir, 'payload.json'), 'SEAL_PAYLOAD points at EPOCH_SECRET_DIR/payload.json');
    assert(!seal.args.some(a => a.includes(SECRET_STARS)), 'stars never on command line');
    // Live poll retried past stale cache
    assert.equal(e.getPollHits(), 2);
    // Output mentions download size and 10 GB/month free plan, and NEVER prints any secret
    const allLogs = e.logs.join('\n');
    const allArgs = e.ran.map(c => c.args.join(' ')).join('\n');
    assert.match(allLogs, /Download size:/);
    assert.match(allLogs, /10 GB a month/);
    for (const secret of [SECRET_BLOB, SECRET_STARS, fullCfg.feedbackKey, 'BEGIN PRIVATE KEY']) {
      assert(!allLogs.includes(secret), 'secret must never appear in logs');
      assert(!allArgs.includes(secret), 'secret must never appear in command args');
    }
  }

  // 6) Answering 'n' aborts BEFORE manifest upload and prints exact resume command; x64 keeps legacy download === mac-arm64
  {
    const armEntry = { url: feed + 'Epoch-Browser-0.2.0-arm64.dmg', version: '0.2.0', bytes: 10, sha256: 'a'.repeat(64), notarised: true };
    const e = makeReleaseEnv('abort-n-x64', { version: '0.2.0', payload: { download: armEntry, downloads: { 'mac-arm64': armEntry } } });
    await assert.rejects(R.runRelease({
      argv: ['--feed', '--arch', 'x64', '--notes', 'Intel build'],
      env: e.env, appDir: e.appDir, run: e.run, fetch: e.fetchImpl,
      log: s => e.logs.push(s), ask: async () => 'n', sleep: async () => {}, pollIntervalMs: 1
    }), /manifest was not uploaded/i);
    const payload = JSON.parse(fs.readFileSync(path.join(e.secretDir, 'payload.json'), 'utf8'));
    assert.equal(payload.downloads['mac-x64'].version, '0.2.0');
    assert.deepEqual(payload.download, armEntry, 'legacy download stays equal to mac-arm64');
    assert(!e.ran.some(c => c.cmd === 'git' && c.args[0] === 'push' && c.cwd === e.siteDir), 'answering n skips push');
    assert.equal(e.getUploaded(), null, 'answering n does NOT upload manifest');
    assert(e.logs.some(l => l.includes('npm run release -- --feed --no-build --arch x64 --replace --notes')), 'prints exact resume command');
  }

  // 6b) Failure in seal.mjs aborts before manifest upload and prints exact resume command
  {
    const e = makeReleaseEnv('seal-fail', { version: '0.2.0', failOn: (_cmd, args) => args.includes('tools/seal.mjs') });
    await assert.rejects(R.runRelease({
      argv: ['--feed', '--arch', 'arm64', '--notes', 'Seal test'],
      env: e.env, appDir: e.appDir, run: e.run, fetch: e.fetchImpl,
      log: s => e.logs.push(s), ask: async () => 'y', sleep: async () => {}
    }), /seal\.mjs/);
    assert.equal(e.getUploaded(), null, 'seal failure leaves manifest not uploaded');
    assert(e.logs.some(l => l.includes('npm run release -- --feed --no-build --arch arm64 --replace')), 'prints exact resume command on failure');
  }

  // 6c) --no-build skips npm run dist (and notarization creds check) but still runs every bundle check on dist
  {
    const e = makeReleaseEnv('no-build-ok', { version: '0.2.0', prebuildArch: 'arm64', noNotaryEnv: true });
    const meta = await R.runRelease({
      argv: ['--feed', '--no-build', '--arch', 'arm64'],
      env: e.env, appDir: e.appDir, run: e.run, fetch: e.fetchImpl,
      log: s => e.logs.push(s), ask: async () => 'y', sleep: async () => {}, pollIntervalMs: 1
    });
    assert.equal(meta.version, '0.2.0');
    assert(!e.ran.some(c => c.cmd === 'npm'), '--no-build skips npm run dist');
    assert(e.ran.some(c => c.cmd === '/usr/bin/codesign'), '--no-build still runs codesign');
    assert(e.ran.some(c => c.cmd === '/usr/sbin/spctl'), '--no-build still runs spctl');
    assert.equal(e.ran.filter(c => c.cmd === '/usr/bin/xcrun' && c.args[0] === 'stapler').length, 2, '--no-build still staples-validates bundle and DMG');

    // --no-build succeeds without VMP marker or EPOCH_SKIP_VMP error, and still rejects bad bundle in dist
    const eNoVmp = makeReleaseEnv('no-build-skip-vmp', { version: '0.2.0', prebuildArch: 'arm64', noNotaryEnv: true, extraEnv: { EPOCH_SKIP_VMP: '1' } });
    const skipVmpMeta = await R.runRelease({
      argv: ['--feed', '--no-build', '--arch', 'arm64'],
      env: eNoVmp.env, appDir: eNoVmp.appDir, run: eNoVmp.run, fetch: eNoVmp.fetchImpl,
      log: () => {}, ask: async () => 'y', sleep: async () => {}, pollIntervalMs: 1
    });
    assert.equal(skipVmpMeta.vmp, false);

    const eBad = makeReleaseEnv('no-build-bad', { version: '0.2.0', prebuildArch: 'arm64', noNotaryEnv: true, bakedCfg: null });
    await assert.rejects(R.runRelease({
      argv: ['--feed', '--no-build', '--arch', 'arm64'],
      env: eBad.env, appDir: eBad.appDir, run: eBad.run, fetch: eBad.fetchImpl,
      log: () => {}, ask: async () => 'y', sleep: async () => {}
    }), /missing epoch-release\.json/);
  }

  // 6d) Existing zip URL refused unless --replace; with --replace prints 60 s CDN warning
  {
    const eRefuse = makeReleaseEnv('zip-exists', { version: '0.2.0', existingZip: true });
    await assert.rejects(R.runRelease({
      argv: ['--feed', '--arch', 'arm64'],
      env: eRefuse.env, appDir: eRefuse.appDir, run: eRefuse.run, fetch: eRefuse.fetchImpl,
      log: () => {}, ask: async () => 'y', sleep: async () => {}
    }), /already exists.*--replace/i);
    assert(!eRefuse.ran.some(c => c.cmd === 'npm'), 'stops before building when zip exists without --replace');

    const eReplace = makeReleaseEnv('zip-replace', { version: '0.2.0', existingZip: true, prebuildArch: 'arm64', noNotaryEnv: true });
    await R.runRelease({
      argv: ['--feed', '--no-build', '--replace', '--arch', 'arm64'],
      env: eReplace.env, appDir: eReplace.appDir, run: eReplace.run, fetch: eReplace.fetchImpl,
      log: s => eReplace.logs.push(s), ask: async () => 'y', sleep: async () => {}, pollIntervalMs: 1
    });
    assert(eReplace.logs.some(l => /CDN.*60\s*s/i.test(l)), '--replace prints 60 s CDN cache warning');
  }

  // 7) promote <version>: refuses if not newer than live regular; updates/seals/pushes site BEFORE uploading regular manifest; refuses cleanly if site not updated
  {
    const e = makeReleaseEnv('promote-test');
    const early = makeReleaseEnv('publish-early', { version: '0.3.0' });
    const earlyMeta = await R.runRelease({
      argv: ['--feed', '--early', '--arch', 'arm64', '--notes', 'Early feature'],
      env: early.env, appDir: early.appDir, run: early.run, fetch: early.fetchImpl, sleep: async () => {}, log: () => {}
    });
    const legacyBytes = Buffer.from(JSON.stringify(['darwin', 'arm64', 'early', '0.3.0', earlyMeta.file, earlyMeta.sha512, false, 'Early feature']));
    assert(crypto.verify(null, legacyBytes, publicKey, Buffer.from(earlyMeta.sig, 'base64')));
    const dmgBytes = Buffer.from('FAKE-DMG-BYTES');
    const ran = [];
    let uploaded = null;
    const promoteRun = (cmd, args, runOpts = {}) => {
      ran.push({ cmd, args: [...args], cwd: runOpts.cwd, env: runOpts.env });
      if (cmd === 'git' && args[0] === 'diff') return ' vault.bin | 2 +-\n';
      if (cmd === '/fake/vercel') uploaded = JSON.parse(fs.readFileSync(args[2], 'utf8'));
      return '';
    };
    const makePromoteFetch = (liveReg, bytes = dmgBytes, manifest = earlyMeta) => async url => {
      const s = String(url);
      if (s.includes('early')) return new Response(JSON.stringify(manifest));
      if (s.endsWith('.dmg')) return new Response(bytes);
      if (uploaded) return new Response(JSON.stringify(uploaded));
      if (liveReg) return new Response(JSON.stringify(liveReg));
      return new Response('not found', { status: 404 });
    };

    const payloadPath = path.join(e.secretDir, 'payload.json');
    const before = fs.readFileSync(payloadPath, 'utf8');
    for (const [fetch, expected] of [
      [makePromoteFetch(null, Buffer.from('tampered')), /DMG checksum/],
      [makePromoteFetch(null, dmgBytes, { ...earlyMeta, dmgSig: undefined }), /invalid signed DMG digest/]
    ]) {
      await assert.rejects(R.promote(['0.3.0', '--arch', 'arm64'], {
        env: e.env, appDir: e.appDir, run: promoteRun, fetch, log: () => {}
      }), expected);
      assert.equal(fs.readFileSync(payloadPath, 'utf8'), before);
      assert.equal(ran.length, 0);
    }

    const regular = { ...earlyMeta, channel: 'regular' };
    regular.sig = U.signManifest(regular, privateKey);
    const collision = makeReleaseEnv('replace-live', { version: regular.version, liveManifest: regular });
    await assert.rejects(R.runRelease({
      argv: ['--early', '--replace', '--arch', 'arm64'],
      env: collision.env, appDir: collision.appDir, run: collision.run, fetch: collision.fetchImpl
    }), /assets referenced by the live regular manifest/);
    assert(!collision.ran.some(c => c.cmd === '/fake/vercel' || c.cmd === 'npm'));

    for (const [name, options, expected] of [
      ['bundle-version', { bundleVersion: '0.1.1' }, /bundle version does not match/],
      ['bundle-feed', { bakedCfg: { ...fullCfg, updateFeed: feed + 'wrong/' } }, /updateFeed or updateKey/],
      ['bundle-key', { bakedCfg: { ...fullCfg, updateKey: generatedPub } }, /updateFeed or updateKey/]
    ]) {
      const wrong = makeReleaseEnv(name, { ...options, prebuildArch: 'arm64' });
      await assert.rejects(R.runRelease({
        argv: ['--no-build', '--arch', 'arm64'],
        env: wrong.env, appDir: wrong.appDir, run: wrong.run, fetch: wrong.fetchImpl
      }), expected);
      assert(!wrong.ran.some(c => c.cmd === '/fake/vercel' || c.cmd === '/usr/bin/ditto'));
    }

    // Refuse when promoted version is equal to or older than live regular
    await assert.rejects(R.promote(['0.3.0', '--arch', 'arm64'], {
      env: e.env, appDir: e.appDir, run: promoteRun, fetch: makePromoteFetch({ version: '0.3.0' }),
      ask: async () => 'y', log: () => {}, sleep: async () => {}
    }), /not newer than live regular/i);
    assert.equal(uploaded, null);

    // Refuse a partial site configuration before publishing.
    await assert.rejects(R.promote(['0.3.0', '--arch', 'arm64'], {
      env: { ...e.env, EPOCH_SITE_DIR: '' }, appDir: e.appDir, run: promoteRun, fetch: makePromoteFetch({ version: '0.2.0' }),
      ask: async () => 'y', log: () => {}, sleep: async () => {}
    }), /site was not updated/i);
    assert.equal(uploaded, null);

    // Refuse when user answers 'n' — site not pushed and manifest not uploaded
    const declineLogs = [];
    await assert.rejects(R.promote(['0.3.0', '--arch', 'arm64'], {
      env: e.env, appDir: e.appDir, run: promoteRun, fetch: makePromoteFetch({ version: '0.2.0' }),
      ask: async () => 'n', log: s => declineLogs.push(s), sleep: async () => {}
    }), /site was not updated/i);
    assert.equal(uploaded, null);
    assert(declineLogs.some(l => l.includes('node bin/release.js promote 0.3.0 --arch arm64')));

    // Happy path: seals with SEAL_PAYLOAD, commits & pushes site BEFORE uploading regular manifest
    ran.length = 0;
    const promoted = await R.promote(['0.3.0', '--arch', 'arm64'], {
      env: e.env, appDir: e.appDir, run: promoteRun, fetch: makePromoteFetch({ version: '0.2.0' }),
      ask: async () => 'y', log: () => {}, sleep: async () => {}, pollIntervalMs: 1
    });
    assert.equal(promoted.channel, 'regular');
    assert.equal(promoted.version, '0.3.0');
    assert.equal(promoted.notes, 'Early feature');
    assert.notEqual(promoted.sig, earlyMeta.sig, 're-signed for regular channel');
    U.verifyManifestSignature(promoted, pubKey);
    const pSeal = ran.findIndex(c => c.args.includes('tools/seal.mjs'));
    const pPush = ran.findIndex(c => c.cmd === 'git' && c.args[0] === 'push' && c.cwd === e.siteDir);
    const pUpload = ran.findIndex(c => c.cmd === '/fake/vercel');
    assert(pSeal >= 0 && pPush > pSeal && pUpload > pPush, 'promote seals and pushes site before uploading regular manifest');
    assert.equal(ran[pSeal].env.SEAL_PAYLOAD, path.resolve(e.secretDir, 'payload.json'));
    const promotedPayload = JSON.parse(fs.readFileSync(path.join(e.secretDir, 'payload.json'), 'utf8'));
    assert.equal(promotedPayload.downloads['mac-arm64'].version, '0.3.0');
    assert.equal(promotedPayload.downloads['mac-arm64'].bytes, dmgBytes.length);
    assert.equal(promotedPayload.downloads['mac-arm64'].sha256, crypto.createHash('sha256').update(dmgBytes).digest('hex'));

    uploaded = null;
    ran.length = 0;
    const feedOnlyEnv = { ...e.env };
    delete feedOnlyEnv.EPOCH_SITE_DIR;
    delete feedOnlyEnv.EPOCH_SECRET_DIR;
    await R.promote(['0.3.0', '--arch', 'arm64'], {
      env: feedOnlyEnv, appDir: e.appDir, run: promoteRun, fetch: makePromoteFetch({ version: '0.2.0' }),
      ask: async () => assert.fail('Feed-only promotion must not prompt for a site update'),
      log: () => {}, sleep: async () => {}, pollIntervalMs: 1
    });
    assert.equal(uploaded.version, '0.3.0');
    assert(!ran.some(c => c.cwd === e.siteDir));

    // Legacy DOT_* release fallbacks and dot-release-dmg-v1 promote compatibility
    const eLegacy = makeReleaseEnv('legacy-env', { version: '0.3.0', prebuildArch: 'arm64' });
    const legacyEnv = {
      DOT_NOTARY_PROFILE: 'dot-notary',
      DOT_RELEASE_LOCAL: eLegacy.env.EPOCH_RELEASE_LOCAL,
      DOT_UPDATE_SIGNING_KEY: eLegacy.env.EPOCH_UPDATE_SIGNING_KEY,
      BLOB_READ_WRITE_TOKEN: SECRET_BLOB,
      VERCEL_BIN: '/fake/vercel',
      DOT_SITE_DIR: eLegacy.siteDir,
      DOT_SECRET_DIR: eLegacy.secretDir
    };
    const legacyRunMeta = await R.runRelease({
      argv: ['--feed', '--no-build', '--arch', 'arm64'],
      env: legacyEnv, appDir: eLegacy.appDir, run: eLegacy.run, fetch: eLegacy.fetchImpl,
      log: () => {}, ask: async () => 'y', sleep: async () => {}, pollIntervalMs: 1
    });
    assert.equal(legacyRunMeta.version, '0.3.0');
    const legacyDmgEarly = { ...earlyMeta };
    legacyDmgEarly.dmgSig = crypto.sign(null, Buffer.from(JSON.stringify(['dot-release-dmg-v1', earlyMeta.sig, earlyMeta.dmgSha256])), privateKey).toString('base64');
    const eLegacyProm = makeReleaseEnv('legacy-promote');
    const legacyPromoteEnv = {
      DOT_RELEASE_LOCAL: eLegacyProm.env.EPOCH_RELEASE_LOCAL,
      DOT_UPDATE_SIGNING_KEY: eLegacyProm.env.EPOCH_UPDATE_SIGNING_KEY,
      BLOB_READ_WRITE_TOKEN: SECRET_BLOB,
      VERCEL_BIN: '/fake/vercel',
      DOT_SITE_DIR: eLegacyProm.siteDir,
      DOT_SECRET_DIR: eLegacyProm.secretDir
    };
    uploaded = null;
    const legacyPromoted = await R.promote(['0.3.0', '--arch', 'arm64'], {
      env: legacyPromoteEnv, appDir: eLegacyProm.appDir, run: promoteRun,
      fetch: makePromoteFetch({ version: '0.2.0' }, dmgBytes, legacyDmgEarly),
      ask: async () => 'y', log: () => {}, sleep: async () => {}, pollIntervalMs: 1
    });
    assert.equal(legacyPromoted.version, '0.3.0');
  }

  // §443: --github argument validation, feed/target matching, promote restriction and 0.2.0 alpha label
  assert.deepEqual(R.parseReleaseArgs(['--github', '--early', '--verify-only', '--no-build', '--notes', 'Draft notes']),
    { github: true, verifyOnly: true, win: false, feed: false, early: true, noBuild: true, replace: false, arch: process.arch, notes: 'Draft notes' });
  for (const bad of [['--github', '--win'], ['--github', '--feed'], ['--github', '--replace'], ['--github', '--arch=x64'], ['--verify-only'], ['--bridge']]) {
    assert.throws(() => R.parseReleaseArgs(bad));
  }
  {
    const ghCfg = { ...fullCfg, updateFeed: C.GITHUB_FEED };
    const eBlob = makeReleaseEnv('github-reject-blob', { prebuildArch: 'arm64', noNotaryEnv: true });
    await assert.rejects(R.runRelease({ argv: ['--github', '--no-build'], env: eBlob.env, appDir: eBlob.appDir, run: eBlob.run, fetch: eBlob.fetchImpl }), /regular GitHub/);
    const eGh = makeReleaseEnv('feed-reject-github', { ownerCfg: ghCfg, bakedCfg: ghCfg, prebuildArch: 'arm64', noNotaryEnv: true });
    await assert.rejects(R.runRelease({ argv: ['--feed', '--no-build'], env: eGh.env, appDir: eGh.appDir, run: eGh.run, fetch: eGh.fetchImpl }), /legacy/);
    await assert.rejects(R.promote(['0.3.0', '--arch', 'arm64'], { env: eGh.env, appDir: eGh.appDir, run: eGh.run, fetch: eGh.fetchImpl }), /Blob only/);
  }
  {
    const pkg = require('../package.json');
    const copy = require('../pages/ui-copy');
    assert.equal(pkg.version, '0.2.0');
    assert.equal(copy.RELEASE_LABEL, 'alpha');
    assert.equal(copy.versionLabel('0.2.0'), '0.2.0 alpha');
    assert.equal(require('../feedback').metaInfo({ version: pkg.version, os: 'macOS fixture', arch: 'arm64' }).version, '0.2.0');
  }

  console.log('release checks passed');
}
module.exports = runTests;
if (require.main === module) runTests().catch(e => { console.error(e); process.exitCode = 1; });
