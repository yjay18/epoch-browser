// Release-only. Inspect the NSIS archive as data, without launching or installing it.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function checkX64(filename) {
  const fd = fs.openSync(filename, 'r');
  try {
    const header = Buffer.alloc(64);
    if (fs.readSync(fd, header, 0, 64, 0) !== 64 || header.readUInt16LE(0) !== 0x5a4d ||
        fs.readSync(fd, header, 0, 6, header.readUInt32LE(60)) !== 6 ||
        header.readUInt32LE(0) !== 0x4550 || header.readUInt16LE(4) !== 0x8664)
      throw new Error('Unpacked Epoch Browser.exe is not Windows x64');
  } finally { fs.closeSync(fd); }
}

// The builder packages one x64 app in an uncompressed NSIS member. Redirect just
// that member into a file we own. No path supplied by the installer is written.
function payloadSize(list, limit) {
  const archives = list.trim().split(/\r?\n\r?\n/).filter(block => /^Path = .+\.(?:7z|zip)\r?$/im.test(block));
  if (archives.length !== 1 || !/^Path = \$PLUGINSDIR[\\/]app-64\.7z\r?$/m.test(archives[0]) ||
      !/^Method = Copy\r?$/m.test(archives[0])) throw new Error('Expected one NSIS x64 app payload');
  const size = Number(/^Size = (\d+)\r?$/m.exec(archives[0])?.[1]);
  if (!Number.isSafeInteger(size) || size <= 0 || size > limit) throw new Error('Invalid NSIS payload size');
  return size;
}

function treeDigest(output) {
  // 7-Zip computes the same order-independent checksum over relative names
  // and unpacked content for both "h" (directory) and "t" (archive).
  const sums = [...output.matchAll(/^SHA256 for data and names:[ \t]*([a-f0-9]{64}(?:-[a-f0-9]{8})?)\r?$/gmi)];
  const count = Number(/^Files:[ \t]+(\d+)\r?$/m.exec(output)?.[1]);
  const size = Number(/^Size:[ \t]+(\d+)\r?$/m.exec(output)?.[1]);
  if (sums.length !== 1 || !Number.isSafeInteger(count) || count <= 0 || !Number.isSafeInteger(size) || size <= 0)
    throw new Error('Could not establish the Windows payload checksum');
  return count + '/' + size + '/' + sums[0][1].toLowerCase();
}

async function withVerifiedInstaller(bundle, filename, bytes, publish, tools = {}) {
  if (!/^Epoch Browser-\d+\.\d+\.\d+-x64-setup\.exe$/.test(filename) || bytes[0] !== 0x4d || bytes[1] !== 0x5a)
    throw new Error('Invalid installer PE header or filename');
  checkX64(path.join(bundle, 'Epoch Browser.exe'));
  const zip = tools.sevenZip || await require('app-builder-lib/out/toolsets/7zip').getPath7za();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-win-check-'));
  const setup = path.join(temp, filename), archive = path.join(temp, 'app.7z');
  function run(args, cwd = temp, out = 'pipe') {
    try {
      return (tools.exec || execFileSync)(zip, [...args, '-sccUTF-8', '-bsp0'], {
        cwd, stdio:['ignore', out, 'pipe'], encoding:'utf8', timeout:180000, maxBuffer:8 * 1024 * 1024
      });
    } catch { throw new Error('Cannot verify Windows installer contents with 7-Zip'); }
  }
  try {
    // Sign and upload the same snapshot even if a subsequent build reuses dist.
    fs.writeFileSync(setup, bytes, { flag:'wx', mode:0o600 });
    const expected = payloadSize(run(['l', '-tNSIS', '-slt', '-ba', setup]), bytes.length);
    const fd = fs.openSync(archive, 'wx', 0o600);
    try { run(['x', '-tNSIS', '-spd', '-so', setup, '$PLUGINSDIR/app-64.7z'], temp, fd); }
    finally { fs.closeSync(fd); }
    if (fs.statSync(archive).size !== expected) throw new Error('Incomplete Windows installer payload');
    const actual = treeDigest(run(['t', '-t7z', '-scrcSHA256', archive]));
    const unpacked = treeDigest(run(['h', '-scrcSHA256', '-r', '*'], bundle));
    if (actual !== unpacked) throw new Error('Windows installer payload does not match win-unpacked');
    return await publish(setup);
  } finally { fs.rmSync(temp, { recursive:true, force:true }); }
}

module.exports = { withVerifiedInstaller };
