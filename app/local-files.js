// Owner file inputs; renderer navigations must also prove that their source is a local file.
'use strict';
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL, fileURLToPath } = require('node:url');
function fileUrl(input) {
  try {
    if (typeof input !== 'string' || input.includes('\0')) return null;
    if (input.startsWith('~/')) input = path.join(os.homedir(), input.slice(2));
    if (path.isAbsolute(input)) return pathToFileURL(input).href;
    if (/^file:\/\/[^/]/i.test(input) || /%2f|%5c/i.test(input)) return null;
    const u = new URL(input);
    return u.protocol === 'file:' && !u.host && !u.username && !u.password && !fileURLToPath(u).includes('\0') ? u.href : null;
  } catch { return null; }
}
const isFile = url => typeof url === 'string' && /^file:/i.test(url) && !!fileUrl(url);
function isLocalPage(url) { const t = require('./tabs'); return isFile(url) && !require('./internal-pages').pageOf(url) && !t.isHomeUrl(url); }
function navigationAllowed(url, { owner = false, from = '', warningAction = false } = {}) {
  if (!isFile(url)) return false;
  const page = require('./internal-pages').pageOf(url);
  // Warning links carry tokens and gestures checked by their own will-navigate handlers.
  const ownWarning = warningAction && ['pages/error.html', 'pages/dangerous.html'].includes(page) && require('./internal-pages').pageOf(from) === page;
  return owner || ownWarning || isLocalPage(from) && isLocalPage(url);
}
const nameOf = url => { try { return path.basename(fileURLToPath(url)) || '/'; } catch { return ''; } };
module.exports = { fileUrl, isFile, isLocalPage, navigationAllowed, nameOf };
