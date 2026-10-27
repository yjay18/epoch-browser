// electron-builder afterPack (ARCHITECTURE.md 30): the Electron fuses, then castLabs EVS's production VMP signature, both
// BEFORE Apple code signing (castLabs: on macOS VMP-sign first, then code-sign; a fuse flipped after VMP signing would
// break that signature, so the fuses moved here from package.json). electron-builder then signs with Developer ID as before.
// Uses the owner's own EVS sign-in; never asks for it (--no-ask, no TTY) and never touches its stored tokens.
const { spawnSync } = require('node:child_process');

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

exports.default = async ctx => {
  if (ctx.electronPlatformName !== 'darwin') return;
  await ctx.packager.addElectronFuses(ctx, await ctx.packager.generateFuseConfig(FUSES));
  const r = spawnSync('python3', ['-m', 'castlabs_evs.vmp', '--no-ask', 'sign-pkg', ctx.appOutDir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15 * 60000 });
  const out = `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`;
  process.stdout.write(out);
  if (r.status !== 0) { process.stderr.write(`\n${failure(out)}\n`); process.exit(1); } // stop the build before anything is code-signed
};

// `node build/after-pack.js`: assert-based self-check of the failure line.
if (require.main === module) {
  const assert = require('node:assert');
  assert.match(failure("NonInteractiveError: 'Password' attribute has no default value"), /castlabs_evs\.account reauth/);
  assert.match(failure('ClientError: An error occurred (NotAuthorizedException) when calling the InitiateAuth operation'), /reauth/);
  const other = failure('Signing: x/Dot.app\nHTTPError: Signing request failed: 400 Bad Request\n <- ValidityError: Binary signature denied\n');
  assert.ok(!/reauth/.test(other) && /Binary signature denied/.test(other) && !other.includes('\n'), other);
  assert.match(failure(''), /no output/);
  console.log('after-pack self-check ok');
}
