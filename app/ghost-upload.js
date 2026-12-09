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
const inside = (file, folder) => file === folder || file.startsWith(folder.endsWith('/') ? folder : folder + '/');

const temp = os.tmpdir().replace(/^\/var\//, '/private/var/').replace(/\/$/, '').toLowerCase();

function blocked(file, data) {
  const lower = file.normalize('NFD').toLowerCase();
  // macOS keeps disposable per-user files alongside system stores under /private.
  if (inside(lower, '/private') && !inside(lower, '/private/tmp') && !inside(lower, temp)) return true;
  return file.split('/').some(part => part.startsWith('.')) ||
    [data, path.join(os.homedir(), 'Library'), '/System', '/Applications', '/Library', '/usr', '/bin', '/sbin',
      '/dev', '/etc', '/proc', '/sys', '/private/etc', '/private/var/db', '/private/var/root', '/cores', '/opt']
      .filter(Boolean).some(root => inside(lower, root.normalize('NFD').toLowerCase()));
}
function grantable(folder, data) {
  const lower = folder.normalize('NFD').toLowerCase();
  return lower !== temp &&
    !blocked(folder, data) && !inside(os.homedir().normalize('NFD').toLowerCase(), lower) &&
    !['/private','/private/var','/private/var/folders','/private/tmp','/volumes','/users/shared'].includes(lower);
}
function commonFolder(files, data) {
  const folder = path.dirname(files[0].path);
  return grantable(folder, data) && files.every(f => path.dirname(f.path) === folder) ? folder : null;
}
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
