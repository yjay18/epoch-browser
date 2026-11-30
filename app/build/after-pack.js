// electron-builder afterPack (ARCHITECTURE.md 30): the Electron fuses (every platform), then on macOS castLabs EVS's
// production VMP signature, both BEFORE Apple code signing (castLabs: on macOS VMP-sign first, then code-sign; a fuse
// flipped after VMP signing would break that signature, so the fuses moved here from package.json). electron-builder then
// signs with Developer ID as before. Uses the owner's own EVS sign-in; never asks for it (--no-ask, no TTY) and never
// touches its stored tokens. DOT_SKIP_VMP=1 builds without the VMP signature (streaming services will refuse that build).
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path');
const releaseConfig = require('../release-config');
const RELEASE_CONFIG_PATH = 'Contents/Resources/' + releaseConfig.FILE;

function resourcesDir(ctx) {
  if (ctx.electronPlatformName === 'darwin') {
    return path.join(ctx.appOutDir, (ctx.packager.appInfo?.productFilename || 'Dot') + '.app', 'Contents/Resources');
  }
  return path.join(ctx.appOutDir, 'resources');
}

function writeReleaseConfig(appDir, opts = {}) {
  const env = opts.env ?? process.env;
  const envLocal = typeof env.DOT_RELEASE_LOCAL === 'string' && env.DOT_RELEASE_LOCAL.trim() ? env.DOT_RELEASE_LOCAL.trim() : '';
  const localFile = opts.localFile ?? (envLocal || path.join(__dirname, 'release.local.json'));
  const target = opts.direct ? path.join(appDir, releaseConfig.FILE) : path.join(appDir, RELEASE_CONFIG_PATH);
  let raw = null;
  if (fs.existsSync(localFile)) {
    try { raw = JSON.parse(fs.readFileSync(localFile, 'utf8')); }
    catch { throw new Error('Invalid release configuration JSON'); }
  } else if (!opts.localFile && envLocal) {
    throw new Error('Release configuration file not found');
  } else if (env.DOT_UPDATE_FEED || env.DOT_FEEDBACK_URL || env.DOT_FEEDBACK_KEY || env.DOT_UPDATE_KEY) {
    raw = { updateFeed: env.DOT_UPDATE_FEED, feedbackURL: env.DOT_FEEDBACK_URL, feedbackKey: env.DOT_FEEDBACK_KEY, updateKey: env.DOT_UPDATE_KEY };
  }
  const cfg = releaseConfig.validate(raw);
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

function signVmp(ctx, checkOnly = false) {
  const marker = path.join(resourcesDir(ctx), 'dot-vmp.json');
  fs.rmSync(marker, { force: true });
  if (process.env.DOT_SKIP_VMP === '1') {
    console.warn('\n!!! DOT_SKIP_VMP=1: this build has NO production VMP signature. Netflix, Disney+ and other streaming services will refuse it. Do not ship it. !!!\n');
    return;
  }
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
  if (ctx.electronPlatformName === 'win32' && process.env.DOT_SKIP_VMP === '1') signVmp(ctx, true);
};

// `node build/after-pack.js`: assert-based self-check of the status and failure lines.
if (require.main === module) {
  const assert = require('node:assert');
  assert.match(failure("NonInteractiveError: 'Password' attribute has no default value"), /castlabs_evs\.account reauth/);
  assert.match(failure('ClientError: An error occurred (NotAuthorizedException) when calling the InitiateAuth operation'), /reauth/);
  const other = failure('Signing: x/Dot.app\nHTTPError: Signing request failed: 400 Bad Request\n <- ValidityError: Binary signature denied\n');
  assert.ok(!/reauth/.test(other) && /Binary signature denied/.test(other) && !other.includes('\n'), other);
  assert.match(failure(''), /no output/);
  assert.strictEqual(status('Signing: x\n - Existing signature invalid: Failed to verify signature\n - Uploading binary: 197.0 MB\n - Signature request successful: streaming, 1360 days left\n'),
    'VMP: Signature request successful: streaming, 1360 days left');
  assert.strictEqual(status('Signing: x\n - Existing signature invalid: y\n - Checking cached signature\n - Using cached signature: \x1b[1mstreaming\x1b[0m, 1360 days left\n'), 'VMP: Using cached signature: streaming, 1360 days left');
  assert.strictEqual(status('Signing: x\n - Checking existing signature\n - Retain existing signature: streaming, 1360 days left\n'), 'VMP: Retain existing signature: streaming, 1360 days left');
  // fuses and release config on every platform, VMP on macOS only; DOT_SKIP_VMP skips only VMP
  (async () => {
    const fused = [];
    const os = require('node:os'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-afterpack-'));
    const ctx = (plat, dir) => ({ electronPlatformName: plat, appOutDir: dir, packager: { generateFuseConfig: async f => f, addElectronFuses: async (_c, f) => fused.push([plat, f.runAsNode]) } });
    const previous = process.env.DOT_SKIP_VMP, warn = console.warn; let warned = '';
    try {
      const cfgPath = path.join(tmp, 'owner.json');
      fs.writeFileSync(cfgPath, JSON.stringify({ feedbackURL: 'https://example.test/fb' }));
      await exports.default(ctx('win32', path.join(tmp, 'win')), { env: { DOT_RELEASE_LOCAL: cfgPath } });
      await exports.default(ctx('linux', path.join(tmp, 'lin')), { env: { DOT_RELEASE_LOCAL: cfgPath } });
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'win/resources/dot-release.json'), 'utf8')), { feedbackURL: 'https://example.test/fb' });
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'lin/resources/dot-release.json'), 'utf8')), { feedbackURL: 'https://example.test/fb' });
      process.env.DOT_SKIP_VMP = '1'; console.warn = m => { warned += m; };
      await exports.default(ctx('darwin', path.join(tmp, 'mac')), { localFile: path.join(tmp, 'absent.json'), env: {} });
    } finally {
      console.warn = warn;
      if (previous === undefined) delete process.env.DOT_SKIP_VMP; else process.env.DOT_SKIP_VMP = previous;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    assert.deepStrictEqual(fused, [['win32', false], ['linux', false], ['darwin', false]]);
    assert.match(warned, /NO production VMP signature/);
    console.log('after-pack self-check ok');
  })().catch(e => { console.error(e); process.exit(1); });
}
