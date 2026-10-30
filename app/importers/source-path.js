// Reject links before reading any source profile, metadata or SQLite sidecar.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const unsafe = () => Object.assign(new Error('Linked or outside browser source'), { code: 'unsafe-source' });
function sourcePath(root, name = '') {
  const base = path.resolve(root), file = path.resolve(base, name), relative = path.relative(base, file);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw unsafe();
  let at = base;
  try {
    if (fs.lstatSync(at).isSymbolicLink()) throw unsafe();
    const canonical = fs.realpathSync(base);
    for (const part of relative.split(path.sep).filter(Boolean)) {
      at = path.join(at, part);
      if (fs.lstatSync(at).isSymbolicLink()) throw unsafe();
    }
    const resolved = path.relative(canonical, fs.realpathSync(file));
    if (resolved === '..' || resolved.startsWith('..' + path.sep) || path.isAbsolute(resolved)) throw unsafe();
    return file;
  } catch (e) { if (['ENOENT', 'ENOTDIR'].includes(e.code)) return null; throw e; }
}
module.exports = { sourcePath };
