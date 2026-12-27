// Local file snapshots for the outside-agent upload card.
'use strict';
const fs = require('node:fs/promises');
const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = require('node:fs').constants;
const os = require('node:os');
const path = require('node:path');
// Darwin's sys/fcntl.h exposes O_NOFOLLOW_ANY. Node only exports the leaf-only flag.
// Have the kernel reject a parent swapped to a symlink between realpath and open.
const noLinks = process.platform === 'darwin' ? 0x20000000 : O_NOFOLLOW;
const limit = 25 * 1024 * 1024;

/** The folder rules of one platform. The arguments let a check run Windows' rules on any computer (§457). */
function rules(platform = process.platform, { home = os.homedir(), tmp = os.tmpdir(), env = process.env } = {}) {
  const win = platform === 'win32', p = win ? path.win32 : path;
  const plain = s => win ? s.replace(/\\/g, '/') : s, lower = s => plain(s).normalize('NFD').toLowerCase();
  const inside = (file, folder) => { file = plain(file); folder = plain(folder); return file === folder || file.startsWith(folder.endsWith('/') ? folder : folder + '/'); };
  const temp = lower(tmp.replace(/^\/var\//, '/private/var/')).replace(/\/$/, '');
  const system = (win ? [env.SystemRoot || 'C:\\Windows', env.ProgramFiles || 'C:\\Program Files', env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', env.ProgramData || 'C:\\ProgramData']
    : [p.join(home, 'Library'), '/System', '/Applications', '/Library', '/usr', '/bin', '/sbin',
      '/dev', '/etc', '/proc', '/sys', '/private/etc', '/private/var/db', '/private/var/root', '/cores', '/opt']).map(lower);
  function blocked(file, data) {
    const name = lower(file);
    if (win && !/^[a-z]:\/[^:]*$/.test(name)) return true; // a network or device path (opening one signs in to that computer), or a file's hidden stream
    // both keep disposable per-user files alongside system stores: macOS under /private, Windows under AppData
    if (inside(name, win ? lower(p.join(home, 'AppData')) : '/private') && !(!win && inside(name, '/private/tmp')) && !inside(name, temp)) return true;
    return plain(file).split('/').some(part => part.startsWith('.')) || [...(data ? [lower(data)] : []), ...system].some(root => inside(name, root));
  }
  function grantable(folder, data) {
    const name = lower(folder);
    return name !== temp && !blocked(folder, data) && !inside(lower(home), name) &&
      !(win ? /^[a-z]:\/(?:users\/public)?$/.test(name) : ['/private','/private/var','/private/var/folders','/private/tmp','/volumes','/users/shared'].includes(name));
  }
  function commonFolder(files, data) {
    const folder = p.dirname(files[0].path);
    return grantable(folder, data) && files.every(f => p.dirname(f.path) === folder) ? folder : null;
  }
  return { inside, blocked, grantable, commonFolder };
}
const { inside, blocked, grantable, commonFolder } = rules();
async function snapshots(files, data) {
  if (!Array.isArray(files) || !files.length || files.length > 20) throw Error('Choose 1 to 20 files');
  const result = [];
  for (const file of files) {
    if (typeof file !== 'string' || !path.isAbsolute(file) || path.normalize(file) !== file ||
        /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(file) || blocked(file, data)) throw Error('Blocked upload path'); // the file too: a hidden file (.env, .netrc) is never offered
    if (await fs.realpath(file) !== file) throw Error('Upload paths must contain no links');
    const before = await fs.lstat(file);
    if (!before.isFile() || before.nlink !== 1 || before.size > limit) throw Error('Choose a plain file of at most 25 MB with no links');
    const fd = await fs.open(file, O_RDONLY | noLinks | O_NONBLOCK);
    try {
      const stat = await fd.stat();
      if (before.dev !== stat.dev || before.ino !== stat.ino || !stat.isFile() || stat.nlink !== 1 ||
          stat.size > limit || await fs.realpath(file) !== file) throw Error('Upload file changed');
      const bytes = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await fd.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) throw Error('Upload file changed');
        offset += bytesRead;
      }
      const after = await fd.stat();
      if (after.nlink !== 1 || after.size !== stat.size || after.ctimeMs !== stat.ctimeMs) throw Error('Upload file changed');
      result.push({ path:file, bytes });
    } finally { await fd.close(); }
  }
  return result;
}
module.exports = { inside, grantable, commonFolder, snapshots };

// `node ghost-upload.js`: the folder rules, Windows' too, on any computer.
if (require.main === module) {
  const assert = require('node:assert/strict'), home = 'C:\\Users\\Ann', data = home + '\\AppData\\Roaming\\Epoch Browser';
  const w = rules('win32', { home, tmp: home + '\\AppData\\Local\\Temp', env: {} }), at = (...names) => [home, ...names].join('\\');
  for (const file of [at('Pictures', 'cat.png'), at('AppData', 'Local', 'Temp', 'shot.png'), 'D:\\Scans\\a.pdf']) assert.ok(!w.blocked(file, data), file);
  for (const file of [at('.ssh', 'id_rsa'), at('project', '.env'), at('AppData', 'Local', 'Chrome', 'x'), data + '\\vault.bin', 'c:\\windows\\win.ini', 'C:\\Program Files\\a\\b', 'C:\\ProgramData\\a',
    '\\\\server\\share\\a.png', '\\\\?\\C:\\Users\\Ann\\a.png', '\\a.png', at('a.png:hidden')]) assert.ok(w.blocked(file, data), file);
  assert.ok(w.blocked('D:\\Epoch data\\vault.bin', 'D:\\Epoch data'));
  assert.equal(w.commonFolder([{ path: at('Pictures', 'a.png') }, { path: at('Pictures', 'b.png') }], data), at('Pictures'));
  assert.ok(w.inside(at('Pictures', '2026', 'a.png'), at('Pictures')) && !w.inside(at('Pictures 2', 'a.png'), at('Pictures')));
  for (const folder of [home, 'C:\\Users', 'C:\\Users\\Public', 'C:\\', 'D:\\', at('AppData', 'Local', 'Temp'), data]) assert.ok(!w.grantable(folder, data), folder);
  const m = rules('darwin', { home: '/Users/ann', tmp: '/var/folders/xy/T/' });
  for (const file of ['/Users/ann/Pictures/cat.png', '/private/tmp/a.png', '/private/var/folders/xy/T/a.png']) assert.ok(!m.blocked(file, '/Users/ann/data'), file);
  for (const file of ['/Users/ann/.netrc', '/Users/ann/Library/x', '/Users/ann/data/x', '/private/var/db/x', '/etc/hosts']) assert.ok(m.blocked(file, '/Users/ann/data'), file);
  for (const folder of ['/Users/ann', '/Users', '/', '/private/tmp', '/private/var/folders/xy/T', '/Volumes']) assert.ok(!m.grantable(folder, ''), folder);
  assert.ok(m.grantable('/Users/ann/Pictures', '') && m.grantable('/Volumes/USB', ''));
  console.log('ghost-upload self-check ok');
}
