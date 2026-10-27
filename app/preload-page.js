// The one preload web pages get (ARCHITECTURE.md 30), registered on every web session by streaming.js; web tabs and
// ghosts set nodeIntegrationInSubFrames (sandboxed: still no Node), so it runs in every frame that loads a document.
// No IPC and nothing exposed: inPage runs in the frame's own (main) world before the page's scripts.
// Its data comes from the view's additionalArguments (streaming.pageArgs): a sandboxed preload cannot read files.
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
// 31: never in an extension's own pages (they share the space's session; electron-chrome-extensions' preload serves them)
if (location.protocol !== 'chrome-extension:') require('electron').contextBridge.executeInMainWorld({ func: inPage, args: [{ ghost: process.argv.includes('--dot-ghost'), chromeFull: arg('dot-chrome-full') }] });

/** Main world, once per frame. Overrides go through `kit` so they look native and never call what the page can patch. */
function inPage(opts) {
  // ---- kit: natives captured before any page script, and overrides that read as [native code] ----
  const apply = Reflect.apply, defineProperty = Object.defineProperty, getDesc = Object.getOwnPropertyDescriptor;
  const wmGet = WeakMap.prototype.get, wmSet = WeakMap.prototype.set, wmHas = WeakMap.prototype.has, fnToString = Function.prototype.toString;
  const natives = new WeakMap();
  const kit = {
    apply, freeze: Object.freeze, hasOwn: Object.hasOwn, parseInt, then: Promise.prototype.then, reject: Promise.reject, Promise, DOMException,
    /** fn prints as `function <name>() { [native code] }` ('get brands' for a getter). */
    native(fn, name) { apply(wmSet, natives, [fn, `function ${name}() { [native code] }`]); return fn; },
    /** proto[key] = fn, keeping the descriptor; fn should be a method shorthand ({ key(a) {…} }.key: right name, length, no prototype). */
    method(proto, key, fn) { defineProperty(proto, key, { ...getDesc(proto, key), value: kit.native(fn, key) }); },
    /** proto's `key` getter = get, a getter shorthand (getDesc({ get key() {…} }, 'key').get: named 'get key'). */
    getter(proto, key, get) { defineProperty(proto, key, { ...getDesc(proto, key), get: kit.native(get, 'get ' + key) }); }
  };
  kit.method(Function.prototype, 'toString', { toString() {
    return apply(wmHas, natives, [this]) ? apply(wmGet, natives, [this]) : apply(fnToString, this, []);
  } }.toString);

  // ---- the parts, in order. To add one: write `function part(kit, opts)` below, call it here, and pass its data in
  // opts (built from process.argv above; streaming.pageArgs sets the arguments) ----
  chromeBrands(kit, opts);
  if (opts.ghost) noDrm(kit);

  /** navigator.userAgentData: Chromium's two brands become Chrome's three (streaming.brands), full versions Chrome Stable's. */
  function chromeBrands(kit, { chromeFull }) {
    if (typeof NavigatorUAData !== 'function') return; // secure contexts only
    const UA = NavigatorUAData.prototype, { apply, hasOwn } = kit;
    // the slot each of [GREASE, Chromium, Google Chrome] takes, by major version % 6 (Chromium's GenerateBrandVersionList)
    const SLOTS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [2, 0, 1], [1, 2, 0], [2, 1, 0]];
    const chrome = (list, full) => {
      if (!list || list.length !== 2) return list;
      const i = list[0].brand === 'Chromium' ? 0 : list[1].brand === 'Chromium' ? 1 : -1;
      if (i < 0) return list;
      const cr = list[i], v = full && chromeFull ? chromeFull : cr.version;
      const by = [list[1 - i], { brand: 'Chromium', version: v }, { brand: 'Google Chrome', version: v }], s = SLOTS[kit.parseInt(v, 10) % 6];
      return [by[s[0]], by[s[1]], by[s[2]]];
    };
    const brands = getDesc(UA, 'brands').get, hev = UA.getHighEntropyValues, json = UA.toJSON;
    let cached = null;
    kit.getter(UA, 'brands', getDesc({ get brands() { const b = apply(brands, this, []); return cached || (cached = kit.freeze(chrome(b, false))); } }, 'brands').get);
    kit.method(UA, 'getHighEntropyValues', { getHighEntropyValues(hints) {
      return apply(kit.then, apply(hev, this, [hints]), [r => {
        if (hasOwn(r, 'brands')) r.brands = chrome(r.brands, false);
        if (hasOwn(r, 'fullVersionList')) r.fullVersionList = chrome(r.fullVersionList, true);
        if (hasOwn(r, 'uaFullVersion') && chromeFull) r.uaFullVersion = chromeFull;
        return r;
      }]);
    } }.getHighEntropyValues);
    kit.method(UA, 'toJSON', { toJSON() { const j = apply(json, this, []); if (hasOwn(j, 'brands')) j.brands = chrome(j.brands, false); return j; } }.toJSON);
  }

  /** An AI's ghost tab: no DRM, as a browser without Widevine answers (the session also sends encrypted-media=()). */
  function noDrm(kit) {
    if (typeof Navigator !== 'function' || !Navigator.prototype.requestMediaKeySystemAccess) return;
    kit.method(Navigator.prototype, 'requestMediaKeySystemAccess', { requestMediaKeySystemAccess(keySystem, supportedConfigurations) {
      return kit.apply(kit.reject, kit.Promise, [new kit.DOMException('Unsupported keySystem or supportedConfigurations.', 'NotSupportedError')]);
    } }.requestMediaKeySystemAccess);
  }
}
