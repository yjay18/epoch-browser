// Builds the ad-blocking engine from filter-list text in a worker thread, so startup never waits for it.
// Area: privacy-blocking. Contract: ARCHITECTURE.md 25.8. blocker.js starts it; its self-check also calls build() directly.
const fs = require('node:fs');
const path = require('node:path');
const { isMainThread, parentPort, workerData } = require('node:worker_threads');

// Ghostery's engine, found through the one declared dependency. Its Electron wrapper is never loaded: that one wires
// sessions with a page preload and IPC, and sets ELECTRON_DISABLE_SECURITY_WARNINGS for the whole app.
let libCache = null;
function lib() {
  if (libCache) return libCache;
  libCache = require(require.resolve('@ghostery/adblocker', { paths: [path.dirname(require.resolve('@ghostery/adblocker-electron/package.json'))] }));
  const { NetworkFilter } = libCache, parse = NetworkFilter.parse;
  NetworkFilter.parse = (line, debug) => misread(line) ? null : parse(line, debug);
  return libCache;
}

/**
 * §450: true for a rule the package would take whole, options included, as its pattern. It looks for options after the last
 * `$`, and finds none when that one closes a regex (`$/`). uBlock keeps looking, because an option's value can be a regex:
 * `/^https:…$/$script,to=com|de,ipaddress=/^64\.120\.$/` read whole blocked every address with "de" in it. The package
 * supports no such option, so nothing it could have used is lost.
 */
function misread(line) {
  let end = line.lastIndexOf('$');
  while (end > 0 && line[end - 1] === '\\') end = line.lastIndexOf('$', end - 1);
  return end > 0 && line[end + 1] === '/' && /(?<!\\)\$(?![/)|])/.test(line.slice(0, end));
}

const SL = require('../scriptlets');
const RULES_V = 5; // bump when the rules here change: caches built under the old ones are then rebuilt
// the scriptlet table (names, aliases, trust) is part of the key too, so adding or retrusting one rebuilds the cache
const TABLE = require('node:crypto').createHash('sha256')
  .update(JSON.stringify(Object.entries(SL.LIB).map(([n, x]) => [n, x.aliases, !!x.trusted]))).digest('hex').slice(0, 12);
const CONFIG = Object.freeze({ loadPreprocessors: true, loadExtendedSelectors: false, enableHtmlFiltering: false, loadCSPFilters: false });
const ENV = [['env_chromium', true]]; // uBlock's `!#if` blocks: Chromium, not mobile, not Firefox, no HTML filtering
// Hiding rules, and calls to Epoch's own scriptlets (scriptlets.js, ARCHITECTURE.md 33) on named sites: list text may hide an
// element or name one of Epoch's functions with data arguments; it never styles, runs its own code or rewrites the page.
// A scriptlet with no positive site (generic) is dropped (the shipped lists have none); trusted ones only from uBlock's lists.
const named = c => !!c.domains && !!(c.domains.hostnames || c.domains.entities);
const scriptletOk = (c, id) => { if (c.isUnhide()) return true; const p = c.parseScript(); return !!p && SL.allowed(p.name, id) && named(c); };
const unsafe = (c, id) => c.isScriptInject() ? !scriptletOk(c, id) : c.hasCustomStyle() || c.isExtended() || c.isHtmlFiltering() || c.isRemove();
/** The cache key in lists.json: the package's serialization version, these rules and the scriptlet table. */
const engineKey = () => `${lib().ENGINE_VERSION}.${RULES_V}.${TABLE}`;

// §450: addresses any site may use, from its own pages and from another site's. No list means to block them.
const ORDINARY = ['', 'index.html', 'w/index.php?title=Main_Page', '2026/12/the-quick-brown-fox-jumps-over-the-lazy-dog/', 'app.js',
  'index.js', 'video.js', 'node_modules/react/index.js', 'styles/main.css', 'images/header-logo.png', 'fonts/inter.woff2', 'api/v1/models'];
const blocksOrdinary = engine => ORDINARY.some(p => ['https://www.example.com/', 'https://news.example.org/'].some(sourceUrl =>
  ['mainFrame', 'subFrame', 'script', 'xhr', 'stylesheet', 'image', 'font', 'media'].some(type =>
    engine.match(lib().Request.fromRawDetails({ url: `https://www.example.com/${p}`, sourceUrl, type })).match)));

/**
 * Parse each list (`{id, text}` or `{id, file}`), keep its network filters and safe hiding rules, and serialize one engine.
 * Throws when that engine blocks ordinary addresses: the caller then keeps the engine it has.
 * @returns {{bytes: Uint8Array, rules: Object<string, number>, trusted: number[]}} rules: the filters kept per list id;
 *   trusted: the ids of the trusted-scriptlet rules, all from uBlock's lists (blocker.scriptletsFor runs no others)
 */
function build(lists) {
  const { parseFilters, FiltersEngine } = lib();
  let net = [], cos = [], pre = [];
  const rules = {}, trusted = [];
  for (const l of lists) {
    const r = parseFilters(l.text != null ? String(l.text) : fs.readFileSync(l.file, 'utf8'), CONFIG);
    const keep = r.cosmeticFilters.filter(c => !unsafe(c, l.id));
    rules[l.id] = r.networkFilters.length + keep.length;
    for (const c of keep) if (c.isScriptInject() && !c.isUnhide() && SL.trusted(c.parseScript().name)) trusted.push(c.getId());
    net = net.concat(r.networkFilters); cos = cos.concat(keep); pre = pre.concat(r.preprocessors);
  }
  const engine = new FiltersEngine({ networkFilters: net, cosmeticFilters: cos, preprocessors: pre, config: CONFIG });
  engine.updateEnv(new Map(ENV));
  if (blocksOrdinary(engine)) throw new Error('the lists block ordinary addresses');
  engine.resources = new (lib().Resources)({ scriptlets: SL.resources() }); // names only: `#@#+js` exceptions by alias
  return { bytes: engine.serialize(), rules, trusted };
}

module.exports = { build, lib, engineKey, CONFIG };

if (!isMainThread && workerData && Array.isArray(workerData.lists)) {
  try {
    const base = build(workerData.lists);
    const extra = workerData.annoyances?.length ? build(workerData.annoyances) : null;
    const badwareLists = workerData.lists.filter(l => l.id === 'ublock-badware');
    const badware = badwareLists.length ? build(badwareLists) : null;
    parentPort.postMessage({ ok: true, ...base, extra, badware });
  }
  catch (e) { parentPort.postMessage({ ok: false, error: String((e && e.message) || e) }); }
}
