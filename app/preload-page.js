// The one preload web pages get (ARCHITECTURE.md 30), registered on every web session by streaming.js. No IPC and nothing
// exposed: one constant snippet runs in the page's own world before its scripts. navigator.userAgentData then reads as
// Google Chrome's (the request headers say the same), and in an AI's ghost tab (--dot-ghost, ghost.js) DRM is off:
// requestMediaKeySystemAccess answers as if there were no Widevine.
require('electron').contextBridge.executeInMainWorld({ func: inPage, args: [process.argv.includes('--dot-ghost')] });

function inPage(ghost) {
  // Chromium's two brands -> Chrome's three, in Chrome's order for that major version (streaming.js brands())
  const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const chrome = list => {
    const cr = Array.isArray(list) && list.length === 2 ? list.find(b => b && b.brand === 'Chromium') : null;
    if (!cr) return list;
    const o = ORDERS[parseInt(cr.version, 10) % 6], out = [];
    out[o[0]] = list.find(b => b !== cr); out[o[1]] = cr; out[o[2]] = { brand: 'Google Chrome', version: cr.version };
    return out;
  };
  const UA = typeof NavigatorUAData === 'function' ? NavigatorUAData.prototype : null; // secure contexts only
  if (UA) {
    const brands = Object.getOwnPropertyDescriptor(UA, 'brands'), hev = UA.getHighEntropyValues, json = UA.toJSON;
    let cached = null;
    Object.defineProperty(UA, 'brands', { ...brands, get() { const b = brands.get.call(this); return cached || (cached = Object.freeze(chrome([...b]))); } });
    UA.getHighEntropyValues = function getHighEntropyValues(hints) {
      return hev.call(this, hints).then(r => { if (r.brands) r.brands = chrome(r.brands); if (r.fullVersionList) r.fullVersionList = chrome(r.fullVersionList); return r; });
    };
    UA.toJSON = function toJSON() { const j = json.call(this); j.brands = chrome(j.brands); return j; };
  }
  if (ghost && typeof Navigator === 'function' && Navigator.prototype.requestMediaKeySystemAccess) {
    Navigator.prototype.requestMediaKeySystemAccess = function requestMediaKeySystemAccess() {
      return Promise.reject(new DOMException('Unsupported keySystem or supportedConfigurations.', 'NotSupportedError'));
    };
  }
}
