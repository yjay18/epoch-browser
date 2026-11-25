// Node-only build, config and one-command release regressions (§243, §248, §251); runners are fakes and files disposable.
'use strict';
const assert = require('node:assert/strict'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const C = require('../release-config'), D = require('../build/dist'), A = require('../build/after-pack'), R = require('../bin/release'), U = require('../updates');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-release-'));
(async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubKey = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const feed = 'https://fixture.public.blob.vercel-storage.com/feed/';
  const fullCfg = { updateFeed: feed, feedbackURL: 'https://example.test/feedback', feedbackKey: 'fixture-fb-secret', updateKey: pubKey };

  // §248 release-config validation (all 4 fields including Ed25519 SPKI DER updateKey)
  assert.deepEqual(C.validate(fullCfg), fullCfg);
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
  assert.deepEqual(C.load({ packaged: false, env: { DOT_RELEASE_CONFIG: config } }), { updateFeed: feed });
  assert.deepEqual(C.load({ packaged: true, resourcesPath: root, env: { DOT_RELEASE_CONFIG: config } }), {});
  fs.writeFileSync(path.join(root, C.FILE), JSON.stringify({ feedbackKey: 'baked' }));
  assert.deepEqual(C.load({ packaged: true, resourcesPath: root, env: { DOT_RELEASE_CONFIG: config } }), { feedbackKey: 'baked' });
  assert.deepEqual(C.load({ packaged: false, env: {} }), {});
  fs.writeFileSync(config, '{'); assert.deepEqual(C.load({ packaged: false, env: { DOT_RELEASE_CONFIG: config } }), {});

  // §248 after-pack: DOT_RELEASE_LOCAL precedence + writes dot-release.json BEFORE darwin early return
  const bundle = path.join(root, 'Dot.app');
  assert.throws(() => A.writeReleaseConfig(bundle, { localFile: config, env: {} }), /^Error: Invalid release configuration JSON$/);
  fs.writeFileSync(config, JSON.stringify(fullCfg));
  assert.deepEqual(A.writeReleaseConfig(bundle, { env: { DOT_RELEASE_LOCAL: config, DOT_FEEDBACK_KEY: 'ignored' } }), fullCfg);
  assert.throws(() => A.writeReleaseConfig(bundle, { env: { DOT_RELEASE_LOCAL: path.join(root, 'missing.json') } }), /not found/);
  assert.deepEqual(A.writeReleaseConfig(bundle, { localFile: path.join(root, 'missing'), env: { DOT_FEEDBACK_URL: 'https://example.test/send', DOT_UPDATE_KEY: pubKey } }), { feedbackURL: 'https://example.test/send', updateKey: pubKey });
  A.writeReleaseConfig(bundle, { localFile: path.join(root, 'missing'), env: {} });
  assert(!fs.existsSync(path.join(bundle, 'Contents/Resources', C.FILE)));

  // Non-darwin platforms also receive resources/dot-release.json before the darwin-only early return
  const hook = { exports: {} }, calls = [];
  const hookSource = fs.readFileSync(require.resolve('../build/after-pack'), 'utf8');
  vm.runInNewContext(hookSource, { exports: hook.exports, module: hook, require: Object.assign(id => id === '../release-config' ? C : require(id), { main: null }), __dirname: root, process: { env: { DOT_SKIP_VMP: '1' } }, console: { warn: () => {}, log: () => {} } });
  fs.writeFileSync(path.join(root, 'release.local.json'), JSON.stringify(fullCfg));
  const winOut = path.join(root, 'win-out'), macOut = path.join(root, 'mac-out');
  await hook.exports.default({ electronPlatformName: 'win32', appOutDir: winOut, packager: { appInfo: { productFilename: 'Dot' }, generateFuseConfig: async f => f, addElectronFuses: async (_c, f) => calls.push(['win32', f]) } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(winOut, 'resources', C.FILE), 'utf8')), fullCfg, 'non-darwin writes resources/dot-release.json');
  await hook.exports.default({ electronPlatformName: 'darwin', appOutDir: macOut, packager: { appInfo: { productFilename: 'Dot' }, generateFuseConfig: async f => f, addElectronFuses: async (_c, f) => calls.push(['darwin', f]) } });
  assert.equal(calls[1][1].grantFileProtocolExtraPrivileges, true);
  assert.equal(calls[1][1].enableCookieEncryption, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(macOut, 'Dot.app/Contents/Resources', C.FILE), 'utf8')), fullCfg);

  // §243 dist.js DMG notarisation checks
  const dmgs = [path.join(root, 'Dot-1.2.3-arm64.dmg'), path.join(root, 'Dot-1.2.3-x64.dmg')], commands = [];
  D.notariseDmgs(dmgs, 'fixture', (cmd, args) => { commands.push([cmd, args]); });
  assert.deepEqual(commands, dmgs.flatMap(d => [['/usr/bin/xcrun', ['notarytool', 'submit', d, '--keychain-profile', 'fixture', '--wait']], ['/usr/bin/xcrun', ['stapler', 'staple', d]], ['/usr/bin/xcrun', ['stapler', 'validate', d]]]));
  for (let fail = 0; fail < 3; fail++) { let n = 0; assert.throws(() => D.notariseDmgs(dmgs, 'fixture', () => ({ status: n++ === fail ? 1 : 0 })), /dist:.*failed/); assert.equal(n, fail + 1); }
  fs.writeFileSync(dmgs[1], 'old'); fs.writeFileSync(path.join(root, 'Dot-0.1.0-arm64.dmg'), 'stale');
  let builderArgs, steps = [];
  assert.equal(D.runDist({ root, distDir: root, version: '1.2.3', env: {}, argv: ['--arm64'], checkProfile: () => true, log: () => {}, spawnBuilder: (_bin, args) => { builderArgs = args; fs.writeFileSync(dmgs[0], 'new'); return { status: 0 }; }, execStep: (_cmd, args) => { steps.push(args); } }), 0);
  assert.deepEqual(builderArgs, ['--mac', '--publish', 'never', '--arm64']); assert.equal(steps.length, 3); assert.equal(steps[0][2], dmgs[0]);
  steps = []; assert.equal(D.runDist({ root, distDir: root, version: '1.2.3', env: {}, argv: ['--x64'], checkProfile: () => false, log: () => {}, spawnBuilder: () => ({ status: 0 }), execStep: () => { throw Error('must not run'); } }), 0);
  assert.equal(D.runDist({ root, distDir: root, version: '1.2.3', env: {}, checkProfile: () => true, log: () => {}, spawnBuilder: () => ({ status: 7 }) }), 7);
  assert.equal(D.runDist({ root, distDir: root, version: '1.2.3', env: {}, argv: ['--dir'], checkProfile: () => true, log: () => {}, spawnBuilder: () => ({ status: 0 }), execStep: () => { throw Error('unchanged DMGs must not be notarised'); } }), 0);

  // §248 keygen: 0600, refuse overwrite, prints ONLY public key
  const keyFile = path.join(root, 'keys/update.pem');
  let keygenOut = '';
  const generatedPub = R.keygen(keyFile, { write: s => { keygenOut += s; } });
  assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600, 'private key written with mode 0600');
  assert.equal(keygenOut, generatedPub + '\n', 'keygen prints only the public key');
  assert(!keygenOut.includes('PRIVATE KEY'));
  assert.equal(C.validate({ updateKey: generatedPub }).updateKey, generatedPub);
  assert.throws(() => R.keygen(keyFile, { write: () => {} }), /overwrite/);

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
    const run = (cmd, args, runOpts = {}) => {
      ran.push({ cmd, args: [...args], cwd: runOpts.cwd, env: runOpts.env });
      if (cmd === 'git' && args[0] === 'rev-parse') return opts.branch ?? 'main';
      if (cmd === 'git' && args[0] === 'status') return opts.dirty ?? '';
      if (cmd === 'git' && args[0] === 'diff') return ' vault.bin | 2 +-\n';
      if (cmd === 'npm' && args[1] === 'dist') {
        const arch = args.at(-1).replace(/^--/, '');
        const resDir = path.join(appDir, 'dist', arch === 'arm64' ? 'mac-arm64' : 'mac', 'Dot.app/Contents/Resources');
        fs.mkdirSync(resDir, { recursive: true });
        fs.writeFileSync(path.join(resDir, 'dot-vmp.json'), JSON.stringify({ vmp: opts.vmp !== false }));
        const baked = opts.bakedCfg === undefined ? fullCfg : opts.bakedCfg;
        if (baked) fs.writeFileSync(path.join(resDir, C.FILE), JSON.stringify(baked));
        fs.writeFileSync(path.join(appDir, 'dist', `Dot-${opts.version || '0.2.0'}-${arch}.dmg`), Buffer.from('FAKE-DMG-BYTES'));
      }
      if (cmd === '/usr/bin/ditto') {
        fs.writeFileSync(args.at(-1), Buffer.from('FAKE-ZIP-BYTES'));
      }
      if (cmd === '/fake/vercel' && args[0] === 'blob' && args[1] === 'put' && args[2].endsWith('.json')) {
        uploadedManifest = JSON.parse(fs.readFileSync(args[2], 'utf8'));
      }
      return '';
    };
    const fetchImpl = async url => {
      const s = String(url);
      if (opts.liveManifest && !uploadedManifest) return new Response(JSON.stringify(opts.liveManifest));
      if (!uploadedManifest) return new Response('not found', { status: 404 });
      pollHits++;
      if (pollHits < 2) return new Response(JSON.stringify({ version: '0.1.1', sha512: '0'.repeat(128) }));
      return new Response(JSON.stringify(uploadedManifest));
    };
    const env = {
      APPLE_KEYCHAIN_PROFILE: 'dot-notary',
      DOT_RELEASE_LOCAL: opts.withConfig === false ? path.join(secretDir, 'absent.json') : ownerCfgFile,
      DOT_UPDATE_SIGNING_KEY: privPath,
      BLOB_READ_WRITE_TOKEN: SECRET_BLOB,
      VERCEL_BIN: '/fake/vercel',
      DOT_SITE_DIR: siteDir,
      DOT_SECRET_DIR: secretDir,
      ...(opts.extraEnv || {})
    };
    return { appDir, siteDir, secretDir, env, ran, logs, run, fetchImpl, getUploaded: () => uploadedManifest, getPollHits: () => pollHits };
  }

  // 1) No owner config stops BEFORE building
  {
    const e = makeReleaseEnv('no-config', { withConfig: false });
    await assert.rejects(R.runRelease({ argv: ['--feed', '--arch', 'arm64', '--notes', 'Test'], env: e.env, appDir: e.appDir, run: e.run, fetch: e.fetchImpl, log: s => e.logs.push(s), ask: async () => 'n', sleep: async () => {} }), /config is missing/);
    assert(!e.ran.some(c => c.cmd === 'npm'), 'must stop before building when owner config is missing');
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

  // 4) Built bundle missing a field in dot-release.json stops BEFORE upload
  {
    const e = makeReleaseEnv('missing-field', { bakedCfg: { updateFeed: feed, feedbackURL: fullCfg.feedbackURL, feedbackKey: fullCfg.feedbackKey } });
    await assert.rejects(R.runRelease({ argv: ['--feed', '--arch', 'arm64'], env: e.env, appDir: e.appDir, run: e.run, fetch: e.fetchImpl, log: () => {}, ask: async () => 'n', sleep: async () => {} }), /missing required fields/);
    assert(e.ran.some(c => c.cmd === 'npm'), 'built before checking bundle');
    assert(!e.ran.some(c => c.cmd === '/fake/vercel'), 'must stop before upload when bundle misses a field');
  }

  // 5) Full arm64 release: verify upload order, signature, site vault payload, seal env, y/N, poll, size/plan output, zero secret leaks
  {
    const e = makeReleaseEnv('full-arm64', { version: '0.2.0', liveManifest: { version: '0.1.1' } });
    const meta = await R.runRelease({
      argv: ['--feed', '--arch', 'arm64', '--notes', 'Faster tabs\x07'],
      env: e.env, appDir: e.appDir, run: e.run, fetch: e.fetchImpl,
      log: s => e.logs.push(s), ask: async () => 'y', sleep: async () => {}, pollIntervalMs: 1
    });
    assert.equal(meta.platform, 'darwin'); assert.equal(meta.channel, 'regular'); assert.equal(meta.notes, 'Faster tabs');
    U.verifyManifestSignature(meta, pubKey);
    // Upload order: zip -> DMG -> manifest last
    const puts = e.ran.filter(c => c.cmd === '/fake/vercel').map(c => c.args[c.args.indexOf('--pathname') + 1]);
    assert.deepEqual(puts, ['feed/Dot-0.2.0-arm64.zip', 'feed/Dot-0.2.0-arm64.dmg', 'feed/dot-update-arm64.json']);
    // No gh anywhere
    assert(!e.ran.some(c => c.cmd === 'gh'), 'GitHub upload retired');
    // Site vault payload updated, legacy download === mac-arm64
    const payload = JSON.parse(fs.readFileSync(path.join(e.secretDir, 'payload.json'), 'utf8'));
    assert.equal(payload.downloads['mac-arm64'].version, '0.2.0');
    assert.equal(payload.downloads['mac-arm64'].notarised, true);
    assert.equal(payload.downloads['mac-arm64'].url, feed + 'Dot-0.2.0-arm64.dmg');
    assert.deepEqual(payload.download, payload.downloads['mac-arm64']);
    // seal.mjs ran in DOT_SITE_DIR with SEAL_STARS in env, never argv
    const seal = e.ran.find(c => c.args.includes('tools/seal.mjs'));
    assert(seal && seal.cwd === e.siteDir && seal.env.SEAL_STARS === SECRET_STARS);
    assert(!seal.args.some(a => a.includes(SECRET_STARS)), 'stars never on command line');
    // Site committed and pushed on y
    assert(e.ran.some(c => c.cmd === 'git' && c.args[0] === 'commit' && c.cwd === e.siteDir));
    assert(e.ran.some(c => c.cmd === 'git' && c.args[0] === 'push' && c.cwd === e.siteDir));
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

  // 6) x64 release keeps legacy download === mac-arm64, and answering 'n' skips site commit/push
  {
    const armEntry = { url: feed + 'Dot-0.2.0-arm64.dmg', version: '0.2.0', bytes: 10, sha256: 'a'.repeat(64), notarised: true };
    const e = makeReleaseEnv('full-x64', { version: '0.2.0', payload: { download: armEntry, downloads: { 'mac-arm64': armEntry } } });
    await R.runRelease({
      argv: ['--feed', '--arch', 'x64', '--notes', 'Intel build'],
      env: e.env, appDir: e.appDir, run: e.run, fetch: e.fetchImpl,
      log: s => e.logs.push(s), ask: async () => 'n', sleep: async () => {}, pollIntervalMs: 1
    });
    const payload = JSON.parse(fs.readFileSync(path.join(e.secretDir, 'payload.json'), 'utf8'));
    assert.equal(payload.downloads['mac-x64'].version, '0.2.0');
    assert.deepEqual(payload.download, armEntry, 'legacy download stays equal to mac-arm64');
    assert(!e.ran.some(c => c.cmd === 'git' && c.args[0] === 'push' && c.cwd === e.siteDir), 'answering n skips push');
  }

  // 7) promote <version>: re-signs early manifest for regular channel and uploads it
  {
    const e = makeReleaseEnv('promote-test');
    const earlyMeta = { platform: 'darwin', arch: 'arm64', channel: 'early', version: '0.3.0', file: 'Dot-0.3.0-arm64.zip', sha512: 'c'.repeat(128), vmp: true, notes: 'Early feature' };
    earlyMeta.sig = U.signManifest(earlyMeta, privateKey);
    let uploaded = null;
    const promoted = await R.promote(['0.3.0', '--arch', 'arm64'], {
      env: e.env, appDir: e.appDir,
      run: (cmd, args) => { if (cmd === '/fake/vercel') uploaded = JSON.parse(fs.readFileSync(args[2], 'utf8')); return ''; },
      fetch: async url => {
        if (String(url).includes('early')) return new Response(JSON.stringify(earlyMeta));
        return new Response(JSON.stringify(uploaded));
      },
      log: () => {}, sleep: async () => {}, pollIntervalMs: 1
    });
    assert.equal(promoted.channel, 'regular');
    assert.equal(promoted.version, '0.3.0');
    assert.equal(promoted.notes, 'Early feature');
    assert.notEqual(promoted.sig, earlyMeta.sig, 're-signed for regular channel');
    U.verifyManifestSignature(promoted, pubKey);
  }

  console.log('release checks passed');
})().finally(() => fs.rmSync(root, { recursive: true, force: true })).catch(e => { console.error(e); process.exitCode = 1; });
