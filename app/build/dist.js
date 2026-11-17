// §210: `npm run dist` builds Dot, notarised and stapled whenever the owner's notary profile is in the Keychain (the
// one-time step in build/RELEASING.md: xcrun notarytool store-credentials "dot-notary" …). Without it the build is still
// signed with the Developer ID and says it was not notarised. The password never passes through here: notarytool reads
// it from the Keychain. DOT_NOTARY_PROFILE picks another profile name.
'use strict';
const path = require('node:path'), { execFileSync, spawnSync } = require('node:child_process');
const PROFILE = process.env.APPLE_KEYCHAIN_PROFILE || process.env.DOT_NOTARY_PROFILE || 'dot-notary';
let ready = false;
try { execFileSync('/usr/bin/xcrun', ['notarytool', 'history', '--keychain-profile', PROFILE], { stdio: 'ignore', timeout: 60000 }); ready = true; } catch {}
process.stdout.write(ready ? `dist: notarising with the "${PROFILE}" Keychain profile\n` : `dist: not notarised (no "${PROFILE}" Keychain profile; see build/RELEASING.md)\n`);
const bin = path.join(__dirname, '..', 'node_modules', '.bin', 'electron-builder');
const r = spawnSync(bin, ['--mac', '--publish', 'never'], { stdio: 'inherit', env: { ...process.env, ...(ready ? { APPLE_KEYCHAIN_PROFILE: PROFILE } : {}) } });
process.exit(r.status ?? 1);
