// Select the upstream Electron runtime for a build or hidden test (ARCHITECTURE.md 282).
// Use the installed runtime for the matching Mac architecture. Fetch other variants from Electron's
// releases, verify the package checksums and unpack into ~/Library/Caches/epoch-electron;
// dependencies and the lockfile stay as they are. `node build/electron-dist.js x64` prints that folder, for
// electron-builder's electronDist and for ELECTRON_OVERRIDE_DIST_PATH (hidden tests under Rosetta).
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const ELECTRON = path.join(__dirname, '..', 'node_modules', 'electron');
const LIPO = { arm64: 'arm64', x64: 'x86_64' };

const binary = dir => path.join(dir, 'Electron.app', 'Contents', 'MacOS', 'Electron');
function archOf(file) {
  try { return execFileSync('/usr/bin/lipo', ['-archs', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return ''; }
}

async function electronDist(arch, { platform = 'darwin', cacheRoot } = {}) {
  const defaultRoot = path.join(os.homedir(), 'Library', 'Caches', 'epoch-electron');
  const legacyRoot = path.join(os.homedir(), 'Library', 'Caches', 'dot-electron');
  const root = cacheRoot ?? defaultRoot;
  if (!LIPO[arch]) throw new Error('Use arm64 or x64');
  if (platform !== 'darwin' && (platform !== 'win32' || arch !== 'x64')) throw new Error('Windows builds require x64');
  const valid = dir => {
    if (platform === 'darwin') return archOf(binary(dir)) === LIPO[arch];
    try {
      const fd = fs.openSync(path.join(dir, 'electron.exe'), 'r');
      try {
        const magic = Buffer.alloc(2);
        return fs.readSync(fd, magic) === 2 && magic.toString() === 'MZ';
      } finally { fs.closeSync(fd); }
    } catch { return false; }
  };
  const local = path.join(ELECTRON, 'dist');
  if (platform === 'darwin' && valid(local)) return local;
  const { version } = require(path.join(ELECTRON, 'package.json'));
  const sub = `${version}-${platform}-${arch}`;
  const dir = path.join(root, sub);
  if (valid(dir)) return dir;
  if (!cacheRoot) {
    const legacyDir = path.join(legacyRoot, sub);
    if (valid(legacyDir)) return legacyDir;
  }
  const { downloadArtifact } = require('@electron/get');
  const zip = await downloadArtifact({ version, artifactName: 'electron', platform, arch,
    checksums: require(path.join(ELECTRON, 'checksums.json')) });
  // ditto keeps the framework symlinks and code signatures that a plain unzip can break.
  const part = dir + '.part';
  fs.rmSync(part, { recursive: true, force: true });
  fs.mkdirSync(part, { recursive: true });
  execFileSync('/usr/bin/ditto', ['-x', '-k', zip, part]);
  if (!valid(part)) throw new Error(`Electron ${version} for ${arch} did not unpack`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(part, dir);
  return dir;
}

module.exports = { electronDist, LIPO };

if (require.main === module) {
  electronDist(process.argv[2] || process.arch, { platform: process.argv[3] }).then(dir => { process.stdout.write(dir + '\n'); },
    e => { process.stderr.write(`electron-dist: ${e.message || e}\n`); process.exit(1); });
}
