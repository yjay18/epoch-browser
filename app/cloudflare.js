// Verification documents need the engine's own APIs, not site privacy/identity shims.
'use strict';
const documents = new WeakMap(); // WebContents -> challenge document URLs; reset by each main-frame response

function challengeURL(value) {
  try {
    const u = new URL(value);
    return /^https?:$/.test(u.protocol) && (u.hostname.toLowerCase().replace(/\.$/, '') === 'challenges.cloudflare.com'
      || /^\/cdn-cgi\/challenge-platform(?:\/|$)/.test(u.pathname));
  } catch { return false; }
}
function mitigated(headers) {
  return Object.entries(headers || {}).some(([k, v]) => k.toLowerCase() === 'cf-mitigated'
    && [].concat(v).some(x => String(x).trim().toLowerCase() === 'challenge'));
}
// Called before the document/preloads are created, including challenges served at the site's original URL.
function response(d) {
  const wc = d.webContents;
  if (!wc || !['mainFrame', 'subFrame'].includes(d.resourceType)) return;
  let urls = documents.get(wc);
  if (!urls || d.resourceType === 'mainFrame') documents.set(wc, urls = new Set());
  urls.delete(d.url);
  if (mitigated(d.responseHeaders) && urls.size < 64) urls.add(d.url);
}
function forFrame(wc, frame) {
  const urls = documents.get(wc);
  try {
    for (let f = frame; f; f = f.parent) if (challengeURL(f.url) || urls?.has(f.url)) return true;
  } catch {} // a frame can detach between the request and this lookup
  return false;
}
function forRequest(d) {
  return challengeURL(d.url) || forFrame(d.webContents, d.frame)
    || forFrame(d.webContents, d.webContents?.mainFrame) || challengeURL(d.referrer);
}
function register() {
  require('electron').ipcMain.on('dot:page-policy', e => {
    e.returnValue = { native: forFrame(e.sender, e.senderFrame) };
  });
}
module.exports = { challengeURL, mitigated, response, forFrame, forRequest, register };
