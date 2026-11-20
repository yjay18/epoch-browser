#!/usr/bin/env node
// Owner-run only: build (afterPack fuses + VMP), Apple sign + notarize, verify, manifest, private GitHub upload.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const app = path.resolve(__dirname, '..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: app, stdio: 'inherit' });
if (require.main === module) {
  const argv = process.argv.slice(2), feed = argv.includes('--feed');
  const arch = argv.filter(a => a !== '--feed')[0] || process.arch, version = require('../package.json').version;
  if (!['arm64', 'x64'].includes(arch)) throw new Error('Use arm64 or x64');
  if (process.env.DOT_SKIP_VMP === '1') throw new Error('Release needs VMP');
  if (!(process.env.APPLE_KEYCHAIN_PROFILE || process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID || process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER)) throw new Error('Release needs Apple notarization credentials');
  run('npm', ['run', 'dist', '--', '--' + arch]);
  const bundle = path.join(app, 'dist', arch === 'arm64' ? 'mac-arm64' : 'mac', 'Dot.app');
  if (JSON.parse(fs.readFileSync(path.join(bundle, 'Contents/Resources/dot-vmp.json'))).vmp !== true) throw new Error('VMP marker is missing');
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
  run('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=2', bundle]);
  run('/usr/bin/xcrun', ['stapler', 'validate', bundle]);
  const file = 'Dot-' + version + '-' + arch + '.zip', zip = path.join(app, 'dist', file);
  // Re-archive the notarized bundle, keeping the stapled ticket and signed VMP resources.
  run('/usr/bin/ditto', ['-c', '-k', '--keepParent', bundle, zip]);
  const manifest = path.join(app, 'dist', 'dot-update-' + arch + '.json');
  fs.writeFileSync(manifest, JSON.stringify({ version, arch, file, vmp: true, sha512: crypto.createHash('sha512').update(fs.readFileSync(zip)).digest('hex') }, null, 2) + '\n');
  if (feed) { console.log('Feed files ready in dist: upload zip first, manifest last'); return; }
  const tag = 'v' + version;
  try { execFileSync('gh', ['release', 'view', tag, '--repo', 'yjay18/dot-browser'], { stdio: 'ignore' }); }
  catch { run('gh', ['release', 'create', tag, '--repo', 'yjay18/dot-browser', '--title', 'Dot ' + version, '--notes', 'VMP signed and notarized Mac build.']); }
  run('gh', ['release', 'upload', tag, zip, manifest, '--repo', 'yjay18/dot-browser']);
}
