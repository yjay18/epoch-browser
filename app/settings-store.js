// Typed settings with defaults and validation, shared by every main-process module. No Electron at the top level.
// OWNER: SETTINGS builder. Contract: ARCHITECTURE.md 14.7. File: <userData>/settings.json.
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writePrivate } = require('./store');

const DEFAULTS = Object.freeze({
  search: { engine: 'duckduckgo', custom: '' },                 // engine: duckduckgo|google|brave|kagi|custom; custom = https URL with one %s
  downloads: { dir: '' },                                       // '' = app.getPath('downloads')
  blocker: { enabled: true, exceptions: [] },                   // exceptions: sites (siteOf) where nothing is blocked
  ai: { provider: 'anthropic', model: 'claude-sonnet-5-5', baseUrl: '' }
});
const ENGINES = {
  duckduckgo: 'https://duckduckgo.com/?q=%s',
  google: 'https://www.google.com/search?q=%s',
  brave: 'https://search.brave.com/search?q=%s',
  kagi: 'https://kagi.com/search?q=%s'
};
const FILE = 'settings.json';
const MAX_FILE = 256 * 1024;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

const copy = v => JSON.parse(JSON.stringify(v));
const listeners = new Set();
let file = null;            // null until init: set() then changes memory only (plain-Node tests)
let values = copy(DEFAULTS);

class Bad extends Error {}
const bad = msg => { throw new Bad(msg); };
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : bad('expected an object'));
const text = (v, max, what) => (typeof v === 'string' && v.trim().length <= max ? v.trim() : bad(`${what}: text of at most ${max} characters`));
const parseUrl = s => { try { return new URL(s); } catch { return bad('not a valid URL'); } };

/**
 * One validator per key: (value, {disk}) -> the normalised value, or throws Bad.
 * disk: also check the file system (on set). At startup only the shape is checked, so a missing downloads folder
 * stays configured and downloads report "folder unavailable" instead of silently landing somewhere else.
 */
const VALIDATE = {
  search(v) {
    obj(v);
    const engine = v.engine;
    if (engine !== 'custom' && !Object.hasOwn(ENGINES, engine)) bad('unknown search engine');
    const custom = v.custom == null ? '' : text(v.custom, 512, 'custom search URL');
    if (custom) {
      if (custom.split('%s').length !== 2) bad('the custom search URL needs exactly one %s');
      const u = parseUrl(custom.replace('%s', 'x'));
      if (u.protocol !== 'https:') bad('the custom search URL must start with https://');
      if (u.username || u.password) bad('the custom search URL cannot hold a user name or password');
    } else if (engine === 'custom') bad('enter a search URL with %s where the words go');
    return { engine, custom };
  },
  downloads(v, { disk }) {
    obj(v);
    const dir = text(v.dir == null ? '' : v.dir, 1024, 'folder');
    if (!dir) return { dir: '' };
    if (!path.isAbsolute(dir) || dir.includes('\0')) bad('the folder must be a full path');
    if (disk) {
      let st;
      try { st = fs.statSync(dir); } catch { bad('that folder does not exist'); }
      if (!st.isDirectory()) bad('that is not a folder');
      try { fs.accessSync(dir, fs.constants.W_OK); } catch { bad('that folder is not writable'); }
    }
    return { dir: path.normalize(dir) };
  },
  blocker(v) {
    obj(v);
    if (typeof v.enabled !== 'boolean') bad('enabled must be true or false');
    if (!Array.isArray(v.exceptions)) bad('exceptions must be a list');
    if (v.exceptions.length > 500) bad('at most 500 exception sites');
    const { siteOf } = require('./agent'); // lazy: agent.js reads these settings per request
    const out = [];
    for (const raw of v.exceptions) {
      const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      if (!/^[a-z0-9.-]+$/.test(s) || s.length > 253 || siteOf('http://' + s + '/') !== s) bad(`not a site: ${String(raw).slice(0, 80)}`);
      if (!out.includes(s)) out.push(s);
    }
    return { enabled: v.enabled, exceptions: out };
  },
  ai(v) {
    obj(v);
    const provider = v.provider;
    if (provider !== 'anthropic' && provider !== 'openai-compatible') bad('unknown provider');
    const model = text(v.model == null ? '' : v.model, 200, 'model');
    if (!/^[\w.:/@-]*$/.test(model)) bad('model: letters, digits and . : / @ - _ only');
    if (provider === 'anthropic') return { provider, model, baseUrl: '' };
    const raw = text(v.baseUrl == null ? '' : v.baseUrl, 300, 'base URL');
    if (!raw) bad('enter a base URL, or pick a preset');
    if (/[?#]/.test(raw)) bad('the base URL cannot have a query or #');
    const u = parseUrl(raw);
    if (u.username || u.password) bad('the base URL cannot hold a user name or password');
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.has(u.hostname))) bad('the base URL must be https://, or http:// to this computer');
    return { provider, model, baseUrl: (u.origin + u.pathname).replace(/\/+$/, '') };
  }
};

/** @returns {{ok:true, value}|{ok:false, error:'bad-input', message:string}} */
function validate(key, value, disk) {
  if (!Object.hasOwn(VALIDATE, key)) return { ok: false, error: 'bad-input', message: 'unknown setting' };
  try { return { ok: true, value: VALIDATE[key](value, { disk }) }; }
  catch (e) { if (e instanceof Bad) return { ok: false, error: 'bad-input', message: e.message }; throw e; }
}

/** Sync load of <dir>/settings.json; each key validated alone, a bad or missing key falls back to its default. */
function init(dir) {
  file = path.join(dir, FILE);
  values = copy(DEFAULTS);
  const data = readJson(file, MAX_FILE); // unparsable or oversized -> moved to .bad by store.js
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.v !== 1) return;
  for (const key of Object.keys(DEFAULTS)) {
    if (!Object.hasOwn(data, key)) continue;
    const r = validate(key, data[key], false);
    if (r.ok) values[key] = r.value;
  }
}

/** @param {'search'|'downloads'|'blocker'|'ai'} key @returns a deep copy */
function get(key) { return Object.hasOwn(values, key) ? copy(values[key]) : undefined; }
/** @returns every setting (deep copy) */
function all() { return copy(values); }

/** Validate, persist (sync, 0o600), notify. @returns {{ok:true, value}|{ok:false, error:'bad-input', message:string}} */
function set(key, value) {
  const r = validate(key, value, true);
  if (!r.ok) return r;
  const next = { ...values, [key]: r.value };
  if (file) writePrivate(file, JSON.stringify({ v: 1, ...next }, null, 1)); // disk first: memory never claims what was not saved
  values = next;
  for (const fn of [...listeners]) { try { fn(key, copy(r.value)); } catch (e) { process.stderr.write(`settings listener failed: ${e.message}\n`); } }
  return { ok: true, value: copy(r.value) };
}

/** @param {(key:string, value:any)=>void} fn @returns {() => void} unsubscribe */
function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/** The search URL template for tabs.setSearchTemplate (always https, exactly one %s). */
function searchTemplate() { const s = values.search; return s.engine === 'custom' && s.custom ? s.custom : ENGINES[s.engine] || ENGINES.duckduckgo; }

/** IPC for the settings page: settings:get, settings:set, settings:pick-downloads-dir; settings:changed to every settings page. */
function register(ctx) {
  // every change, from the page or from another module (blocker:toggle-site, ai:set-model), reaches open settings pages
  onChange((key, value) => ctx.sendInternal('settings:changed', { key, value }));
  ctx.handle('settings:get', () => ({
    ok: true, settings: all(), defaultsDownloadsDir: ctx.app.getPath('downloads'), spaces: [...require('./spaces').NAMES],
    about: { app: require('./package.json').version, // app.getVersion() is Electron's when run as `electron e2e.js`
      electron: process.versions.electron, chrome: process.versions.chrome,
      node: process.versions.node, platform: process.platform, arch: process.arch }
  }), 'settings');
  ctx.handle('settings:set', ({ key, value }) => (typeof key === 'string' ? set(key, value) : { ok: false, error: 'bad-input', message: 'unknown setting' }), 'settings');
  let picking = false; // one folder dialog at a time
  ctx.handle('settings:pick-downloads-dir', async () => {
    if (picking) return { ok: false, error: 'busy' };
    picking = true;
    try {
      const { dialog } = require('electron');
      const opts = { properties: ['openDirectory', 'createDirectory'] };
      const w = ctx.win();
      const r = await (w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts));
      if (r.canceled || !r.filePaths.length) return { ok: false, error: 'cancelled' };
      const s = set('downloads', { dir: r.filePaths[0] });
      return s.ok ? { ok: true, dir: s.value.dir } : s;
    } finally { picking = false; }
  }, 'settings');
}

module.exports = { DEFAULTS, ENGINES, init, get, all, set, onChange, searchTemplate, register };

// node settings-store.js : defaults, validation, round trip, bad keys, corrupt file, notify. Temp dirs only.
if (require.main === module) {
  const assert = require('node:assert');
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-settings-'));
  const errWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = () => true; // store.js reports the .bad move; keep the check's output to one line
  try {
    const f = path.join(tmp, FILE);
    const bad = (k, v) => { const r = set(k, v); assert.strictEqual(r.ok, false, `${k} ${JSON.stringify(v)} should fail`); assert.strictEqual(r.error, 'bad-input'); assert.ok(r.message); };

    // missing file -> defaults; get/all are copies
    init(tmp);
    assert.deepStrictEqual(all(), copy(DEFAULTS));
    get('blocker').exceptions.push('x.com');
    assert.deepStrictEqual(get('blocker').exceptions, []);
    assert.strictEqual(searchTemplate(), ENGINES.duckduckgo);
    assert.strictEqual(get('nope'), undefined);

    // notify
    const seen = [];
    const off = onChange((k, v) => seen.push([k, v]));

    // search
    assert.deepStrictEqual(set('search', { engine: 'kagi' }).value, { engine: 'kagi', custom: '' });
    assert.strictEqual(searchTemplate(), ENGINES.kagi);
    bad('search', { engine: 'bing' });
    bad('search', { engine: 'custom', custom: '' });
    bad('search', { engine: 'custom', custom: 'http://x.com/?q=%s' });
    bad('search', { engine: 'custom', custom: 'https://x.com/?q=' });
    bad('search', { engine: 'custom', custom: 'https://x.com/?q=%s&r=%s' });
    bad('search', { engine: 'custom', custom: 'https://u:p@x.com/?q=%s' });
    bad('search', { engine: 'custom', custom: 'https://x.com/?q=%s' + 'a'.repeat(512) });
    bad('search', null);
    bad('search', ['google']);
    assert.ok(set('search', { engine: 'custom', custom: ' https://search.example/?q=%s ' }).ok);
    assert.strictEqual(searchTemplate(), 'https://search.example/?q=%s');
    assert.deepStrictEqual(seen.at(-1), ['search', { engine: 'custom', custom: 'https://search.example/?q=%s' }]);
    assert.ok(set('search', { engine: 'google', custom: 'https://search.example/?q=%s' }).ok); // custom kept for later
    assert.strictEqual(searchTemplate(), ENGINES.google);

    // downloads: '' or an existing writable absolute folder
    const dl = fs.mkdtempSync(path.join(tmp, 'dl-'));
    assert.deepStrictEqual(set('downloads', { dir: dl }).value, { dir: dl });
    assert.deepStrictEqual(set('downloads', { dir: '' }).value, { dir: '' });
    bad('downloads', { dir: 'relative/path' });
    bad('downloads', { dir: path.join(tmp, 'missing') });
    bad('downloads', { dir: f + '.not-a-dir' });
    fs.writeFileSync(path.join(tmp, 'plain'), 'x');
    bad('downloads', { dir: path.join(tmp, 'plain') });
    bad('downloads', { dir: '/' + 'a'.repeat(1100) });
    if (process.getuid && process.getuid() !== 0) {
      const ro = fs.mkdtempSync(path.join(tmp, 'ro-')); fs.chmodSync(ro, 0o500);
      bad('downloads', { dir: ro });
      fs.chmodSync(ro, 0o700);
    }

    // blocker: sites only, each its own siteOf, de-duplicated, at most 500
    assert.deepStrictEqual(set('blocker', { enabled: false, exceptions: ['Example.com', 'example.com', 'bbc.co.uk', 'localhost', '127.0.0.1'] }).value,
      { enabled: false, exceptions: ['example.com', 'bbc.co.uk', 'localhost', '127.0.0.1'] });
    bad('blocker', { enabled: 'yes', exceptions: [] });
    bad('blocker', { enabled: true });
    bad('blocker', { enabled: true, exceptions: ['www.example.com'] });   // not its own site
    bad('blocker', { enabled: true, exceptions: ['news.bbc.co.uk'] });
    bad('blocker', { enabled: true, exceptions: ['https://example.com'] });
    bad('blocker', { enabled: true, exceptions: ['exa mple.com'] });
    bad('blocker', { enabled: true, exceptions: [42] });
    bad('blocker', { enabled: true, exceptions: Array.from({ length: 501 }, (_, i) => `s${i}.com`) });
    assert.ok(set('blocker', { enabled: true, exceptions: Array.from({ length: 500 }, (_, i) => `s${i}.com`) }).ok);

    // ai
    assert.deepStrictEqual(set('ai', { provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: 'https://ignored.example' }).value,
      { provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: '' });
    assert.deepStrictEqual(set('ai', { provider: 'openai-compatible', model: 'openai/gpt-x:free', baseUrl: 'https://OpenRouter.ai/api/v1/' }).value,
      { provider: 'openai-compatible', model: 'openai/gpt-x:free', baseUrl: 'https://openrouter.ai/api/v1' });
    for (const u of ['http://127.0.0.1:11434/v1', 'http://localhost:8080', 'http://[::1]:1234/v1'])
      assert.strictEqual(set('ai', { provider: 'openai-compatible', model: 'llama', baseUrl: u }).value.baseUrl, u);
    bad('ai', { provider: 'openai', model: '', baseUrl: '' });
    bad('ai', { provider: 'openai-compatible', model: 'm', baseUrl: '' });
    bad('ai', { provider: 'openai-compatible', model: 'm', baseUrl: 'http://example.com/v1' });
    bad('ai', { provider: 'openai-compatible', model: 'm', baseUrl: 'http://192.168.1.2/v1' });
    bad('ai', { provider: 'openai-compatible', model: 'm', baseUrl: 'https://u:p@example.com/v1' });
    bad('ai', { provider: 'openai-compatible', model: 'm', baseUrl: 'https://example.com/v1?x=1' });
    bad('ai', { provider: 'openai-compatible', model: 'm', baseUrl: 'https://example.com/v1#x' });
    bad('ai', { provider: 'openai-compatible', model: 'm', baseUrl: 'ftp://example.com' });
    bad('ai', { provider: 'openai-compatible', model: 'm', baseUrl: 'https://example.com/' + 'a'.repeat(300) });
    bad('ai', { provider: 'anthropic', model: 'bad model', baseUrl: '' });
    bad('ai', { provider: 'anthropic', model: 'm'.repeat(201), baseUrl: '' });
    bad('nope', {});
    assert.strictEqual(seen.length > 5, true);
    off();
    const n = seen.length; set('ai', { provider: 'anthropic', model: '', baseUrl: '' }); assert.strictEqual(seen.length, n);

    // round trip: 0o600, v1, re-read
    assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
    const before = all();
    init(tmp);
    assert.deepStrictEqual(all(), before);
    assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).v, 1);

    // each key alone: a bad key falls back to its default, the good ones stay, unknown keys are dropped
    fs.writeFileSync(f, JSON.stringify({ v: 1, search: { engine: 'bing' }, downloads: { dir: '/no/such/folder' },
      blocker: { enabled: false, exceptions: ['www.x.com'] }, ai: { provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: '' }, evil: 1 }));
    init(tmp);
    assert.deepStrictEqual(get('search'), DEFAULTS.search);
    assert.deepStrictEqual(get('downloads'), { dir: '/no/such/folder' }); // shape only at startup: never a silent other folder
    assert.deepStrictEqual(get('blocker'), DEFAULTS.blocker);
    assert.strictEqual(get('ai').model, 'claude-haiku-5-5');
    assert.ok(set('search', { engine: 'brave' }).ok);
    assert.ok(!('evil' in JSON.parse(fs.readFileSync(f, 'utf8'))));

    // wrong version, corrupt and oversized files: defaults; unreadable ones moved aside to .bad
    fs.writeFileSync(f, JSON.stringify({ v: 2, search: { engine: 'kagi', custom: '' } }));
    init(tmp); assert.deepStrictEqual(all(), copy(DEFAULTS));
    fs.writeFileSync(f, '{not json');
    init(tmp); assert.deepStrictEqual(all(), copy(DEFAULTS));
    assert.ok(fs.existsSync(f + '.bad') && !fs.existsSync(f));
    fs.writeFileSync(f, JSON.stringify({ v: 1, pad: 'x'.repeat(MAX_FILE) }));
    init(tmp); assert.deepStrictEqual(all(), copy(DEFAULTS));
    assert.ok(!fs.existsSync(f));

    // no init (plain Node callers): memory only, nothing written
    file = null; values = copy(DEFAULTS);
    assert.ok(set('search', { engine: 'google' }).ok && get('search').engine === 'google');
  } finally {
    process.stderr.write = errWrite;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('settings-store self-check ok');
}
