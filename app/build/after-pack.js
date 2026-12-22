// electron-builder afterPack (ARCHITECTURE.md 30): the Electron fuses (every platform), then optionally on macOS castLabs EVS's
// production VMP signature, both BEFORE Apple code signing (castLabs: on macOS VMP-sign first, then code-sign; a fuse
// flipped after VMP signing would break that signature, so the fuses moved here from package.json). electron-builder then
// signs with Developer ID as before. Uses the owner's own EVS sign-in; never asks for it (--no-ask, no TTY) and never
// touches its stored tokens. VMP signing is off by default; set EPOCH_VMP=1 to opt in.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path');
const releaseConfig = require('../release-config');
const RELEASE_CONFIG_PATH = 'Contents/Resources/' + releaseConfig.FILE;

function resourcesDir(ctx) {
  if (ctx.electronPlatformName === 'darwin') {
    return path.join(ctx.appOutDir, (ctx.packager.appInfo?.productFilename || 'Epoch Browser') + '.app', 'Contents/Resources');
  }
  return path.join(ctx.appOutDir, 'resources');
}

const envFirst = (env, ...keys) => {
  for (const k of keys) if (typeof env[k] === 'string' && env[k].trim()) return env[k].trim();
  return '';
};
const envValue = (env, newKey, oldKey) => env[newKey] ?? env[oldKey];

function writeReleaseConfig(appDir, opts = {}) {
  const env = opts.env ?? process.env;
  const envLocal = envFirst(env, 'EPOCH_RELEASE_LOCAL', 'DOT_RELEASE_LOCAL');
  const localFile = opts.localFile ?? (envLocal || path.join(__dirname, 'release.local.json'));
  const target = opts.direct ? path.join(appDir, releaseConfig.FILE) : path.join(appDir, RELEASE_CONFIG_PATH);
  const updateFeed = envValue(env, 'EPOCH_UPDATE_FEED', 'DOT_UPDATE_FEED');
  let raw = null, own = false;
  if (fs.existsSync(localFile)) {
    try { raw = JSON.parse(fs.readFileSync(localFile, 'utf8')); }
    catch { throw new Error('Invalid release configuration JSON'); }
    if (updateFeed) { raw = { ...raw, updateFeed }; own = true; } // the feed of this build, whatever the file names
  } else if (!opts.localFile && envLocal) {
    throw new Error('Release configuration file not found');
  } else {
    const feedbackURL = envValue(env, 'EPOCH_FEEDBACK_URL', 'DOT_FEEDBACK_URL');
    const feedbackKey = envValue(env, 'EPOCH_FEEDBACK_KEY', 'DOT_FEEDBACK_KEY');
    const updateKey = envValue(env, 'EPOCH_UPDATE_KEY', 'DOT_UPDATE_KEY');
    if (updateFeed || feedbackURL || feedbackKey || updateKey) {
      raw = { updateFeed, feedbackURL, feedbackKey, updateKey };
    }
  }
  const cfg = releaseConfig.validate(raw);
  if (own && !cfg.updateFeed) throw new Error('EPOCH_UPDATE_FEED is not a valid update feed');
  fs.rmSync(target, { force: true });
  if (Object.keys(cfg).length > 0) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify(cfg, null, 2) + '\n');
  }
  return cfg;
}

exports.resourcesDir = resourcesDir;
exports.writeReleaseConfig = writeReleaseConfig;

// EVS signs only this set of fuse changes (castLabs FAQ); every other fuse stays at Electron's default
const FUSES = { runAsNode: false, enableCookieEncryption: true, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false,
  enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true, grantFileProtocolExtraPrivileges: true, resetAdHocDarwinSignature: true };
// what castlabs_evs prints when its sign-in has expired and it may not ask (auth.py: NonInteractiveError; Cognito: NotAuthorized)
const REAUTH = /NonInteractiveError|NotAuthorized|attribute (has no default value|requires user confirmation)/i;

/** The one line the owner reads when EVS signing failed. */
function failure(out) {
  if (REAUTH.test(out)) return 'EVS needs you to sign in again: run `python3 -m castlabs_evs.account reauth`, then `npm run dist` again.';
  return `EVS VMP signing failed: ${String(out).trim().split('\n').slice(-2).join(' ') || 'no output (is castlabs-evs installed for python3?)'}`;
}
/** The one status line for a signing run that worked: EVS's own verdict (castlabs_evs vmp.py sign()). */
const status = out => `VMP: ${String(out).replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(l => l.replace(/^\s*-\s*/, '').trim())
  .filter(l => /^(Retain existing signature|Using cached signature|Signature request successful):/.test(l)).pop() || 'signed'}`;

const vmpEnabled = (env = process.env) => (env.EPOCH_VMP ?? env.DOT_VMP) === '1';

function signVmp(ctx, checkOnly = false) {
  const marker = path.join(resourcesDir(ctx), 'epoch-vmp.json');
  fs.rmSync(marker, { force: true });
  if (!vmpEnabled()) return;
  if (checkOnly) return;
  const r = spawnSync('python3', ['-m', 'castlabs_evs.vmp', '--no-ask', 'sign-pkg', ctx.appOutDir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15 * 60000 });
  const out = `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`;
  if (r.status !== 0) throw new Error(failure(out)); // stops the build before anything is code-signed
  fs.writeFileSync(marker, JSON.stringify({ vmp: true }));
  console.log(`  • ${status(out)}`);
}
exports.signVmp = signVmp;

exports.default = async (ctx, configOpts) => {
  await ctx.packager.addElectronFuses(ctx, await ctx.packager.generateFuseConfig(FUSES));
  writeReleaseConfig(resourcesDir(ctx), { ...configOpts, direct: true });
  if (ctx.electronPlatformName === 'darwin') signVmp(ctx);
  if (ctx.electronPlatformName === 'win32' && !vmpEnabled()) signVmp(ctx, true);
};

// `node build/after-pack.js`: assert-based self-check of the status and failure lines.
if (require.main === module) {
  const assert = require('node:assert');
  assert.match(failure("NonInteractiveError: 'Password' attribute has no default value"), /castlabs_evs\.account reauth/);
  assert.match(failure('ClientError: An error occurred (NotAuthorizedException) when calling the InitiateAuth operation'), /reauth/);
  const other = failure('Signing: x/Epoch Browser.app\nHTTPError: Signing request failed: 400 Bad Request\n <- ValidityError: Binary signature denied\n');
  assert.ok(!/reauth/.test(other) && /Binary signature denied/.test(other) && !other.includes('\n'), other);
  assert.match(failure(''), /no output/);
  assert.strictEqual(status('Signing: x\n - Existing signature invalid: Failed to verify signature\n - Uploading binary: 197.0 MB\n - Signature request successful: streaming, 1360 days left\n'),
    'VMP: Signature request successful: streaming, 1360 days left');
  assert.strictEqual(status('Signing: x\n - Existing signature invalid: y\n - Checking cached signature\n - Using cached signature: \x1b[1mstreaming\x1b[0m, 1360 days left\n'), 'VMP: Using cached signature: streaming, 1360 days left');
  assert.strictEqual(status('Signing: x\n - Checking existing signature\n - Retain existing signature: streaming, 1360 days left\n'), 'VMP: Retain existing signature: streaming, 1360 days left');
  // fuses and release config on every platform; VMP is skipped unless EPOCH_VMP=1 (or DOT_VMP=1)
  (async () => {
    const fused = [];
    const os = require('node:os'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-afterpack-'));
    const ctx = (plat, dir) => ({ electronPlatformName: plat, appOutDir: dir, packager: { generateFuseConfig: async f => f, addElectronFuses: async (_c, f) => fused.push([plat, f.runAsNode]) } });
    const prevEpochVmp = process.env.EPOCH_VMP, prevDotVmp = process.env.DOT_VMP;
    try {
      delete process.env.EPOCH_VMP;
      delete process.env.DOT_VMP;
      assert.strictEqual(vmpEnabled({ EPOCH_VMP: '1' }), true);
      assert.strictEqual(vmpEnabled({ DOT_VMP: '1' }), true);
      assert.strictEqual(vmpEnabled({ EPOCH_VMP: '0', DOT_VMP: '1' }), false);
      const cfgPath = path.join(tmp, 'owner.json');
      fs.writeFileSync(cfgPath, JSON.stringify({ feedbackURL: 'https://example.test/fb' }));
      await exports.default(ctx('win32', path.join(tmp, 'win')), { env: { EPOCH_RELEASE_LOCAL: cfgPath } });
      await exports.default(ctx('linux', path.join(tmp, 'lin')), { env: { DOT_RELEASE_LOCAL: cfgPath } });
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'win/resources/epoch-release.json'), 'utf8')), { feedbackURL: 'https://example.test/fb' });
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'lin/resources/epoch-release.json'), 'utf8')), { feedbackURL: 'https://example.test/fb' });
      assert.deepStrictEqual(writeReleaseConfig(tmp, { direct: true, env: { EPOCH_RELEASE_LOCAL: cfgPath, EPOCH_UPDATE_FEED: releaseConfig.GITHUB_FEED } }),
        { updateFeed: releaseConfig.GITHUB_FEED, feedbackURL: 'https://example.test/fb' });
      assert.throws(() => writeReleaseConfig(tmp, { direct: true, env: { EPOCH_RELEASE_LOCAL: cfgPath, EPOCH_UPDATE_FEED: 'https://evil.test/' } }), /not a valid update feed/);
      const staleMarker = path.join(tmp, 'mac/Epoch Browser.app/Contents/Resources/epoch-vmp.json');
      fs.mkdirSync(path.dirname(staleMarker), { recursive: true });
      fs.writeFileSync(staleMarker, '{"vmp":true}');
      await exports.default(ctx('darwin', path.join(tmp, 'mac')), { localFile: path.join(tmp, 'absent.json'), env: {} });
      assert.strictEqual(fs.existsSync(staleMarker), false);
    } finally {
      if (prevEpochVmp === undefined) delete process.env.EPOCH_VMP; else process.env.EPOCH_VMP = prevEpochVmp;
      if (prevDotVmp === undefined) delete process.env.DOT_VMP; else process.env.DOT_VMP = prevDotVmp;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    assert.deepStrictEqual(fused, [['win32', false], ['linux', false], ['darwin', false]]);
    console.log('after-pack self-check ok');
  })().catch(e => { console.error(e); process.exit(1); });
}
