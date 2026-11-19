// Session-wide quiet-launch gate. Owner tabs and site-app pages report navigation starts; no URLs are retained.
'use strict';
function create() {
  let seen = false, resolve;
  const ready = new Promise(r => { resolve = r; });
  return {
    ready,
    get seen() { return seen; },
    observe(url, mainFrame, sameDocument = false) {
      if (seen || !mainFrame || sameDocument) return false;
      try { if (!['http:', 'https:'].includes(new URL(url).protocol)) return false; } catch { return false; }
      seen = true; resolve(); return true;
    }
  };
}
module.exports = Object.assign(create(), { create });
