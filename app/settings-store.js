// Typed settings with defaults and validation, shared by every main-process module. No Electron at the top level.
// Area: shell-ipc. Contract: ARCHITECTURE.md 14.7 and 17.9.
// Files: <profile>/settings.json (one per profile: of(P)), and <root>/Shared/settings.json for the browser-wide keys
// (SHARED_KEYS: the downloads folder), which every profile reads and any profile's set() changes for all of them.
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writePrivate } = require('./store');
const profiles = require('./profiles');
const { SHARED_DIRNAME } = require('./paths');

const DEFAULTS = Object.freeze({
  aiFeatures: { enabled: true },
  tour: { seen: false },
  siteTime: {enabled:false,offered:false},
  links: { rules: [] },
  navigation: { archiveHours: 0, swipe: true },
  siteApps: [],
  memory: { enabled: true },
  recall: { enabled: false, paused: false, days: 90, excluded: [], offered: false }, // 70: off until the owner turns it on
  resume: { days: 30 },
  recovery: { log: false },
  updates: { automatic: true },
  siteKeywords: require('./site-keywords').BUILTINS.map(({ keyword, template }) => ({ keyword, template })),
  shortcuts: {},
  visualizer: require('./visualizer-settings').DEFAULTS, // §257: look, automatic placements, design options, lyrics
  search: { engine: 'duckduckgo', custom: '' },                 // engine: duckduckgo|google|brave|kagi|custom; custom = https URL with one %s
  downloads: { dir: '' },                                       // '' = app.getPath('downloads')
  safeBrowsing: { enabled: true },
  blocker: { enabled: true, annoyances: true, aiMarked: false, aiSites: [], exceptions: [] }, // exceptions: sites (siteOf) where nothing is blocked
  ai: { provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: '', mode: 'free', defaultsVersion: 1 }, // pass 4: mode free|paid (16.2)
  translation: { model: 'claude-haiku-5-5' },                   // §457: preset = the provider the model was picked for
  agentModel: { preset: '', model: '' }, // §219: /do's own model; empty is the chat model
  chat: { retention: '7d', readPages: true },                                    // chat-store RETENTIONS
  ghost: { cap: 4, session: 'space', replay: '1d' },                          // cap: ghost tabs per task for Epoch's own agents; session: space|isolated
  vault: { enabled: true, onepassword: false, onepasswordAccount: '', onepasswordVault: '' }, // enabled: offer to save logins; onepassword: use op CLI; onepasswordVault: target vault id
  tabRail: { collapsed: false },
  bookmarks: { bar: false },                                    // show the bookmarks bar under the shell bar
  sidebar: { enabled: false, notes: false, panels: [], width: 760 },
  reading: { size: 19, width: 720, language: 'en' },
  limiter: { ramGB: 0, sleepMinutes: 0, cpu: false },
  teaching: { recording: false },
  schedules: { paused: false, zone: Intl.DateTimeFormat().resolvedOptions().timeZone },
  backgroundAgent: { enabled: true },
  agentSites: { neverOpen: [], alwaysAsk: [] },                  // per-profile navigation policy, including subdomains
  agent: { steps: 100, checkIn: 30 },                           // pass 4.6: /do's step cap (model calls; pauses, never ends) and check-in every N (0 = off)
  weather: { show: true, city: '', lat: null, lon: null, units: '' }, // 24: city '' = the time zone's city; units '' = the locale's (c|f)
  pip: { auto: true },                                          // pass D1 (25.3): pop out a playing video when the owner switches away
  spellcheck: { enabled: true },                                // pass D1 (25.7): the macOS spellchecker in web forms
  fingerprint: { level: 'standard', off: [] },                  // 69: off|standard|strict; off: sites switched off in the shield
  cookieBanners: { enabled: true, off: [] },                    // 69: reject cookie banners; off: sites switched off in the shield
  httpsOnly: { enabled: false, always: [] },                    // 69: always: sites the owner let load over http
  siteSwitches: { sites: {} },                                  // §186: per-site JavaScript, autoplay, mobile, dark, hidden elements
  dns: { provider: 'off', nextdns: '', custom: '', strict: false }, // 69, browser-wide: secure DNS (secure-dns.js)
  media: require('./media-config').DEFAULTS,
  passwordHealth: { weekly: false },                             // 69: written only by password-health.js (Touch ID first)
  reasoning: require('./reasoning').DEFAULTS,
  chatLayout: require('./chat-layout').DEFAULTS,
  lab: { retention: '30d' },
  googleSignIn: { enabled: true },
  chatViewerRatio: .5,
  fadeSleepingTabs: false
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

const SHARED_KEYS = Object.freeze(['aiFeatures', 'tour', 'downloads', 'schedules', 'dns']); // browser-wide: Shared/settings.json, never a profile's file

const copy = v => JSON.parse(JSON.stringify(v));

class Bad extends Error {}
const bad = msg => { throw new Bad(msg); };
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : bad('expected an object'));
const text = (v, max, what) => (typeof v === 'string' && v.trim().length <= max ? v.trim() : bad(`${what}: text of at most ${max} characters`));
const parseUrl = s => { try { return new URL(s); } catch { return bad('not a valid URL'); } };
const bool = (v, what) => (typeof v === 'boolean' ? v : bad(`${what} must be true or false`));
const int = (v, lo, hi, what) => (Number.isInteger(v) && v >= lo && v <= hi ? v : bad(`${what}: a whole number from ${lo} to ${hi}`));
const oneOf = (v, list, what) => (list.includes(v) ? v : bad(`${what}: one of ${list.join(', ')}`));
const withDefaults = (key, v) => ({ ...DEFAULTS[key], ...obj(v) }); // pass-4 keys: a missing field takes its default
/** 69: up to 500 registrable sites (siteOf), lower-case, de-duplicated. */
function siteList(list) {
  if (!Array.isArray(list) || list.length > 500) bad('at most 500 sites');
  const { siteOf } = require('./agent');
  return [...new Set(list.map(raw => {
    const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    const ipv6 = /^\[[0-9a-f:.]+\]$/.test(s);
    if ((!/^[a-z0-9.-]+$/.test(s) && !ipv6) || s.length > 253) bad(`not a site: ${String(raw).slice(0, 80)}`);
    const site = siteOf('http://' + s + '/'); // URL validates and canonicalizes bracketed IPv6 literals
    if (!site || (!ipv6 && site !== s)) bad(`not a site: ${String(raw).slice(0, 80)}`);
    return site;
  }))];
}

/**
 * One validator per key: (value, {disk}) -> the normalised value, or throws Bad.
 * disk: also check the file system (on set). At startup only the shape is checked, so a missing downloads folder
 * stays configured and downloads report "folder unavailable" instead of silently landing somewhere else.
 */
const VALIDATE = {
  media(v, { disk }) {
    try { return require('./media-config').validate(v, { saved: !disk }); }
    catch (e) { bad(e.mediaError === 'key-in-text' ? 'Remove the API key from your style' : 'Choose valid voice and image settings'); }
  },
  siteTime(v){obj(v);return {enabled:bool(v.enabled,'enabled'),offered:bool(v.offered,'offered')};},
  links(v) {
    obj(v);
    const rules = require('./pages/link-rules').rules(v.rules);
    if (!rules) bad('Enter up to 100 hostname rules with a space, profile or Peek target');
    return { rules };
  },
  navigation(v) {
    const x = withDefaults('navigation', v);
    return { archiveHours: oneOf(x.archiveHours, [0, 12, 24, 168], 'archive hours'), swipe: bool(x.swipe, 'swipe') };
  },
  siteKeywords(v) { try { return require('./site-keywords').validate(v); } catch (e) { bad(e.message); } },
  shortcuts(v) { try { return require('./shortcuts').validate(v); } catch (e) { bad(e.message); } },
  visualizer(v) { try { return require('./visualizer-settings').validate(v); } catch (e) { bad(e.message); } },
  siteApps: value => require('./site-apps').validate(value),
  aiFeatures(v) { obj(v); return { enabled: bool(v.enabled, 'enabled') }; },
  tour(v) { obj(v); return { seen: bool(v.seen, 'seen') }; },
  memory(v) { obj(v); return { enabled: bool(v.enabled, 'enabled') }; },
  recall: v => require('./recall').validate(v, bad),
  resume(v) { obj(v); return { days: oneOf(v.days, [7, 30, 90], 'days') }; },
  recovery(v) { obj(v); return { log: bool(v.log, 'log') }; },
  updates(v) { obj(v); return { automatic: bool(v.automatic, 'automatic') }; },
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
  safeBrowsing(v) { obj(v); return { enabled: bool(v.enabled, 'enabled') }; },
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
    return {
      enabled: v.enabled,
      annoyances: v.annoyances === undefined ? true : bool(v.annoyances, 'annoyances'),
      aiMarked: v.aiMarked === undefined ? false : bool(v.aiMarked, 'aiMarked'),
      aiSites: v.aiSites === undefined ? [] : siteList(v.aiSites),
      exceptions: out
    };
  },
  ai(v, { prev }) {
    obj(v);
    const provider = v.provider;
    const preset = typeof provider === 'string' ? require('./providers').preset(provider) : null; // pass 4: a preset id is a provider too
    if (provider !== 'anthropic' && provider !== 'openai-compatible' && !preset) bad('unknown provider');
    // omitted = keep the current mode: ai:set-model and /model save {provider, model, baseUrl} only
    const mode = oneOf(v.mode === undefined ? ((prev && prev.mode) || DEFAULTS.ai.mode) : v.mode, ['free', 'paid'], 'mode');
    const model = text(v.model == null ? '' : v.model, 200, 'model');
    if (!/^[\w.:/@-]*$/.test(model)) bad('model: letters, digits and . : / @ - _ only');
    if (provider === 'anthropic' || (preset && preset.kind === 'anthropic')) return { provider, model, baseUrl: '', mode, defaultsVersion: v.defaultsVersion === 0 ? 0 : 1 };
    const raw = text(v.baseUrl == null || v.baseUrl === '' ? (preset ? preset.baseUrl : '') : v.baseUrl, 300, 'base URL');
    if (!raw) bad('enter a base URL, or pick a preset');
    if (/[?#]/.test(raw)) bad('the base URL cannot have a query or #');
    const u = parseUrl(raw);
    if (u.username || u.password) bad('the base URL cannot hold a user name or password');
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.has(u.hostname))) bad('the base URL must be https://, or http:// to this computer');
    return { provider, model, baseUrl: (u.origin + u.pathname).replace(/\/+$/, ''), mode, defaultsVersion: v.defaultsVersion === 0 ? 0 : 1 };
  },
  agentModel(v) { obj(v); const preset = text(v.preset ?? '', 60, 'preset'), model = text(v.model ?? '', 200, 'model'); if (!preset !== !model || preset && (!/^[\w.-]{1,60}$/.test(preset) || !/^[\w.:/@-]{1,200}$/.test(model))) bad('choose an agent model'); return { preset, model }; },
  translation(v) { obj(v); const model = text(v.model, 200, 'model'), preset = text(v.preset ?? '', 60, 'preset'); if (!/^[\w.:/@-]{1,200}$/.test(model) || preset && !/^[\w.-]{1,60}$/.test(preset)) bad('choose a translation model'); return { model, ...(preset ? { preset } : {}) }; },
  chat(v) { v = withDefaults('chat', v); return { retention: oneOf(v.retention, require('./chat-store').RETENTIONS, 'retention'), readPages: bool(v.readPages, 'readPages') }; },
  ghost(v) {
    v = withDefaults('ghost', v);
    return { cap: int(v.cap, 1, 16, 'ghost tab cap'), session: oneOf(v.session, ['space', 'isolated'], 'session'), replay: oneOf(v.replay, ['off', '1h', '1d', '7d'], 'replay') };
  },
  vault(v) {
    v = withDefaults('vault', v);
    const onepasswordVault = text(v.onepasswordVault, 64, 'onepasswordVault');
    if (onepasswordVault && !/^[A-Za-z0-9]{1,64}$/.test(onepasswordVault)) bad('onepasswordVault: 1Password vault id only');
    const onepasswordAccount = text(v.onepasswordAccount, 64, 'onepasswordAccount');
    if (onepasswordAccount && !/^[A-Za-z0-9]{1,64}$/.test(onepasswordAccount)) bad('Invalid 1Password account id');
    return { onepasswordAccount, enabled: bool(v.enabled, 'enabled'), onepassword: bool(v.onepassword, 'onepassword'), onepasswordVault };
  },
  tabRail(v) { v = withDefaults('tabRail', v); return { collapsed: bool(v.collapsed, 'collapsed') }; },
  bookmarks(v) { v = withDefaults('bookmarks', v); return { bar: bool(v.bar, 'bar') }; },
  weather(v) {
    v = withDefaults('weather', v);
    const city = text(v.city == null ? '' : v.city, 80, 'city'), coord = (x, lim) => (typeof x === 'number' && Math.abs(x) <= lim ? Math.round(x * 1e4) / 1e4 : bad('a city needs its coordinates'));
    return { show: bool(v.show, 'show'), city, lat: city ? coord(v.lat, 90) : null, lon: city ? coord(v.lon, 180) : null, units: oneOf(v.units, ['', 'c', 'f'], 'units') };
  },
  pip(v) { v = withDefaults('pip', v); return { auto: bool(v.auto, 'auto') }; },
  spellcheck(v) { v = withDefaults('spellcheck', v); return { enabled: bool(v.enabled, 'enabled') }; },
  fingerprint(v) { v = withDefaults('fingerprint', v); return { level: oneOf(v.level, ['off', 'standard', 'strict'], 'level'), off: siteList(v.off) }; },
  cookieBanners(v) { v = withDefaults('cookieBanners', v); return { enabled: bool(v.enabled, 'enabled'), off: siteList(v.off) }; },
  httpsOnly(v) { v = withDefaults('httpsOnly', v); return { enabled: bool(v.enabled, 'enabled'), always: siteList(v.always) }; },
  siteSwitches(v) { try { return require('./site-switches').validate(v); } catch (e) { bad(e.message); } },
  dns(v) { try { return require('./secure-dns').validate({ ...DEFAULTS.dns, ...obj(v) }); } catch (e) { bad(e.message); } },
  passwordHealth(v) { v = withDefaults('passwordHealth', v); return { weekly: bool(v.weekly, 'weekly') }; },
  sidebar(v) {
    v = withDefaults('sidebar', v);
    if (!Array.isArray(v.panels) || v.panels.length > 20) bad('at most 20 panels');
    const ids = new Set();
    const panels = v.panels.map(p => {
      obj(p);
      const id = text(p.id, 32, 'panel id'), name = text(p.name, 40, 'panel name'), u = parseUrl(text(p.url, 2048, 'panel URL'));
      if (!/^[a-z0-9]{1,32}$/.test(id) || ids.has(id) || !name || !['https:', 'http:'].includes(u.protocol) || u.username || u.password) bad('invalid panel');
      ids.add(id);
      const symbols = require('./pages/panel-presets');
      if (p.favicon !== undefined && !symbols.validIcon({ kind: 'favicon', value: p.favicon })) bad('invalid panel favicon');
      if (p.icon !== undefined && !symbols.validIcon(p.icon)) bad('invalid panel icon');
      if (p.color !== undefined && (typeof p.color !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(p.color))) bad('invalid panel colour');
      const preset = symbols.presetFor(u.href);
      const zoom = p.zoom === undefined ? (['whatsapp', 'messenger'].includes(preset) ? .8 : 1) : oneOf(p.zoom, require('./nav-extras').FACTORS, 'panel zoom');
      return { id, name, url: u.href, showUnread: p.showUnread === undefined ? true : bool(p.showUnread, 'show unread'), keepRunning: p.keepRunning === undefined ? false : bool(p.keepRunning, 'keep running'), ...(p.favicon ? { favicon: p.favicon } : {}), ...(p.icon ? { icon: { kind: p.icon.kind, value: p.icon.value } } : {}), ...(p.color ? { color: p.color.toLowerCase() } : {}), width: int(p.width === undefined ? 760 : p.width, 360, 10000, 'panel width'), zoom };
    });
    return { enabled: bool(v.enabled, 'enabled'), notes: bool(v.notes, 'notes'), panels, width: Math.max(360, int(v.width, 280, 10000, 'panel width')) };
  },
  reading(v) {
    v = withDefaults('reading', v);
    const language = text(v.language, 40, 'language');
    if (!/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{2,8})*$/.test(language)) bad('use a language code');
    return { size: int(v.size, 14, 32, 'text size'), width: int(v.width, 480, 1000, 'reading width'), language };
  },
  limiter(v) {
    v = withDefaults('limiter', v);
    return { ramGB: int(v.ramGB, 0, Math.ceil(require('node:os').totalmem() / 1024 ** 3), 'RAM limit'), sleepMinutes: int(v.sleepMinutes, 0, 1440, 'sleep minutes'), cpu: oneOf(v.cpu, [false, true, 1, 2, 3], 'CPU limiter') };
  },
  schedules(v) { v = withDefaults('schedules', v); const zone = text(v.zone, 80, 'time zone'); try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); } catch { bad('invalid time zone'); } return { paused: bool(v.paused, 'paused'), zone }; },
  teaching(v) { v = withDefaults('teaching', v); return { recording: bool(v.recording, 'recording') }; },
  backgroundAgent(v) { v = withDefaults('backgroundAgent', v); return { enabled: bool(v.enabled, 'enabled') }; },
  agentSites(v) {
    v = withDefaults('agentSites', v);
    const sites = list => {
      if (!Array.isArray(list) || list.length > 500) bad('at most 500 sites');
      return [...new Set(list.map(raw => {
        const input = text(raw, 2048, 'site').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^\*\./, '');
        const u = parseUrl('https://' + input), host = u.hostname.toLowerCase().replace(/\.$/, '');
        if (!host || host.length > 253 || u.username || u.password || host.split('.').some(label => !label || label.length > 63 || (!host.startsWith('[') && !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)))) bad('enter a host, such as example.com');
        return host;
      }))];
    };
    return { neverOpen: sites(v.neverOpen), alwaysAsk: sites(v.alwaysAsk) };
  },
  agent(v) {
    v = withDefaults('agent', v);
    return { steps: int(v.steps, 10, 1000, 'step cap'), checkIn: v.checkIn === 0 ? 0 : int(v.checkIn, 5, 1000, 'check-in (0 = off)') };
  },
  reasoning(v) { try { return require('./reasoning').validate(v); } catch (e) { bad(e.message); } },
  chatLayout(v) { try { return require('./chat-layout').validate(v); } catch (e) { bad(e.message); } },
  lab(v) { v = obj(v); if (Object.keys(v).some(k => k !== 'retention') || typeof v.retention !== 'string' || !Object.hasOwn(require('./lab-cleanup').RETENTIONS, v.retention)) bad('invalid workspace retention'); return { retention: v.retention }; },
  googleSignIn(v) { obj(v); return { enabled: bool(v.enabled, 'enabled') }; },
  chatViewerRatio(v) { if (!Number.isFinite(v) || v < .25 || v > .75) bad('Invalid viewer width'); return v; },
  fadeSleepingTabs: v => bool(v, 'fade sleeping tabs')
};

/** @returns {{ok:true, value}|{ok:false, error:'bad-input', message:string}} prev: the key's current value */
function validate(key, value, disk, prev) {
  if (!Object.hasOwn(VALIDATE, key)) return { ok: false, error: 'bad-input', message: 'unknown setting' };
  try { return { ok: true, value: VALIDATE[key](value, { disk, prev }) }; }
  catch (e) { if (e instanceof Bad) return { ok: false, error: 'bad-input', message: e.message }; throw e; }
}

/** Sync read of one settings file: each key validated alone, a bad or missing key falls back to its default. */
function readFile(f, keys) {
  const out = {};
  for (const k of keys) out[k] = copy(DEFAULTS[k]);
  const data = f ? readJson(f, MAX_FILE) : undefined; // unparsable or oversized -> moved to .bad by store.js
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.v !== 1) {
    if (data && !Array.isArray(data) && Number(data.v) > 1) require('./store').leaveAlone(f); // 155: a newer build's format: defaults in memory, the file is kept
    // Never re-enable AI from defaults if the saved browser-wide choice is unreadable.
    if (keys.includes('aiFeatures') && f && readJson.protected(f)) out.aiFeatures.enabled = false;
    if (keys.includes('ai') && f && fs.existsSync(path.join(path.dirname(f), 'chats.bin'))) out.ai = { ...out.ai, model: 'claude-sonnet-5-5', defaultsVersion: 0 };
    return out;
  }
  for (const k of keys) {
    if (!Object.hasOwn(data, k)) continue;
    const r = validate(k, data[k], false, out[k]);
    if (r.ok) out[k] = r.value;
  }
  if (keys.includes('ai') && data.ai?.defaultsVersion !== 1) {
    // Existing profiles keep their former effective default until the encrypted chat pick is migrated.
    if (!data.ai || data.ai.provider === 'anthropic' && !data.ai.model) out.ai.model = 'claude-sonnet-5-5';
    out.ai.defaultsVersion = 0;
  }
  return out;
}

// 'ai.mode', 'chat.retention': one field of a key (other modules use both spellings)
const split = key => (typeof key === 'string' && key.includes('.') ? key.split('.', 2) : [key, null]);
const OWN_KEYS = Object.keys(DEFAULTS).filter(k => !SHARED_KEYS.includes(k));
const FOLLOWED = Object.freeze(['search', 'blocker', 'safeBrowsing', 'pip', 'spellcheck', 'agentSites', 'fingerprint', 'cookieBanners', 'httpsOnly', 'siteSwitches']); // pass D1: an open incognito window follows its parent's
const anyListeners = new Set(); // fn(P, key, value) after any profile's change (a shared key: once per open profile)
const live = new Set();         // every instance, so a shared change reaches each profile's listeners

// ---- the browser-wide keys: <root>/Shared/settings.json ----
let root = null;   // the userData root (register / the deprecated init); null: shared keys live in memory only
let sharedVals = null;
const sharedFile = () => (root ? path.join(root, SHARED_DIRNAME, FILE) : null);
function sharedValues() { return sharedVals || (sharedVals = readFile(sharedFile(), SHARED_KEYS)); }
function setRoot(r) { if (typeof r === 'string' && r && r !== root) { root = r; sharedVals = null; } }
function persistSettings(file, json, createFolder = false) {
  if (!file) return { ok: true }; // e.g. a private profile's memory-only overrides
  try {
    if (createFolder) fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (writePrivate(file, json) === false) return { ok: false, error: 'read-only', message: 'Settings are read-only. Reopen Epoch to try again.' };
    return { ok: true };
  } catch (e) {
    if (e.code === 'ENOSPC' || e.code === 'EDQUOT') return { ok: false, error: 'disk-full', message: 'Free some disk space and try again.' };
    return { ok: false, error: 'write-failed', message: 'Couldn’t save settings. Check the data folder permissions.' };
  }
}
/** settings.shared: the browser-wide keys, read and written for every profile at once. */
const shared = {
  get: key => (SHARED_KEYS.includes(key) ? copy(sharedValues()[key]) : undefined),
  /** Validate, write Shared/settings.json, notify every profile. */
  set(key, value) {
    if (!SHARED_KEYS.includes(key)) return { ok: false, error: 'bad-input', message: 'unknown setting' };
    const r = validate(key, value, true, sharedValues()[key]);
    if (!r.ok) return r;
    const next = { ...sharedValues(), [key]: r.value }, f = sharedFile();
    const saved = persistSettings(f, JSON.stringify({ v: 1, ...next }, null, 1), true);
    if (!saved.ok) return saved;
    sharedVals = next;
    for (const inst of [...live]) inst._emit(key, r.value);
    return { ok: true, value: copy(r.value) };
  }
};

/**
 * One profile's settings (17.2): <c.userData>/settings.json, or memory only without a folder. The shared keys read and
 * write Shared/settings.json through `shared`.
 */
function create(c = {}) {
  const P = c.profile || null;
  const file = c.userData ? path.join(c.userData, FILE) : null;
  let values = readFile(file, OWN_KEYS);
  const listeners = new Set();
  const has = (key, field) => (Object.hasOwn(values, key) || SHARED_KEYS.includes(key)) && (field == null || Object.hasOwn(cur(key), field));
  const cur = key => (SHARED_KEYS.includes(key) ? sharedValues()[key] : values[key]);
  function commit(next) {
    const json = JSON.stringify({ v: 1, ...next }, null, 1);
    if (Buffer.byteLength(json, 'utf8') > MAX_FILE) return { ok: false, error: 'bad-input', message: 'Settings are full. Use a smaller panel icon or remove unused panels.' };
    const saved = persistSettings(file, json);
    if (!saved.ok) return saved;
    values = next;
    return { ok: true };
  }
  const inst = {
    profile: P,
    /** @param {'search'|'downloads'|'blocker'|'ai'|'chat'|'ghost'|'vault'|'bookmarks'|'ai.mode'|…} key @returns a deep copy */
    get(key) {
      const [k, f] = split(key);
      return has(k, f) ? copy(f == null ? cur(k) : cur(k)[f]) : undefined;
    },
    /** @returns every setting (deep copy), shared keys included, in DEFAULTS order */
    all() { return Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, copy(cur(k))])); },
    /** Validate, persist (sync, 0o600), notify. @returns {{ok:true, value}|{ok:false, error:'bad-input', message:string}} */
    set(key, value) {
      const [k, f] = split(key);
      if (f != null) return has(k, f) ? inst.set(k, { ...cur(k), [f]: value }) : { ok: false, error: 'bad-input', message: 'unknown setting' };
      if (SHARED_KEYS.includes(key) && P && P.incognito) return { ok: false, error: 'incognito', message: 'not in an incognito window' }; // pass D1: browser-wide, on disk
      if (SHARED_KEYS.includes(key)) return shared.set(key, value);
      const r = validate(key, value, true, values[key]);
      if (!r.ok) return r;
      const accountChanged = key === 'vault' && r.value.onepasswordAccount !== values.vault.onepasswordAccount;
      if (accountChanged) r.value.onepasswordVault = '';
      const saved = commit({ ...values, [key]: r.value });
      if (!saved.ok) return saved;
      if (accountChanged) require('./onepassword').clearCache(P?.id);
      inst._emit(key, r.value);
      return { ok: true, value: copy(r.value) };
    },
    // §357: the shield's multi-setting site reset and undo are one private file change.
    // No renderer can pass a batch of settings or observe a half-applied profile.
    setSitePreferences(prefs) {
      const next = { ...values }, changed = [];
      for (const key of ['siteSwitches', 'blocker', 'fingerprint', 'cookieBanners']) {
        const r = validate(key, prefs[key], true, values[key]);
        if (!r.ok) return r;
        if (JSON.stringify(r.value) !== JSON.stringify(values[key])) { next[key] = r.value; changed.push(key); }
      }
      if (!changed.length) return { ok:true };
      const saved = commit(next);
      if (saved.ok) for (const key of changed) inst._emit(key, next[key]);
      return saved;
    },
    /** @param {(key:string, value:any)=>void} fn @returns {() => void} unsubscribe */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** The search URL template for this profile's tabs (always https, exactly one %s). */
    searchTemplate() { const s = values.search; return s.engine === 'custom' && s.custom ? s.custom : ENGINES[s.engine] || ENGINES.duckduckgo; },
    _emit(key, value) {
      for (const fn of [...listeners]) { try { fn(key, copy(value)); } catch (e) { process.stderr.write(`settings listener failed: ${e.message}\n`); } }
      if (P) for (const fn of [...anyListeners]) { try { fn(P, key, copy(value)); } catch (e) { process.stderr.write(`settings listener failed: ${e.message}\n`); } }
    },
    /** pass D1 (25.4): an incognito window's copy of its parent's settings, in memory; nothing is written or announced. */
    _seed(all) {
      for (const k of OWN_KEYS) { const r = validate(k, all && all[k], false, values[k]); if (r.ok) values = { ...values, [k]: r.value }; }
      // A regular profile's selected lyric versions are not private-window preferences.
      values.visualizer = { ...values.visualizer, lyricRecordings: {} };
    },
    flush() {}, // every set() is already on disk
    dispose() { listeners.clear(); live.delete(inst); }
  };
  live.add(inst);
  return inst;
}

const of = profiles.scoped(create, { seed: (mine, parents) => mine._seed(parents.all()) }); // incognito: a memory copy
/** fn(P, key, value) after any profile's settings change (main: each window's search template and bar; blocker). */
function onAnyChange(fn) { anyListeners.add(fn); return () => anyListeners.delete(fn); }

// ---- deprecated (pass 4.5): module-level calls act on the fallback profile; plain-Node callers without a profile
// get one loose instance (memory only, or the folder init(dir) named). No new call site uses these.
let loose = null;
const legacy = () => { const P = profiles.fallback(); return P ? of(P) : (loose || (loose = create({}))); };
/** deprecated (pass 4.5): main passes the userData root (shared keys); a profile reads its own folder by itself. */
function init(dir) {
  setRoot(dir);
  if (profiles.fallback()) { legacy(); return; }
  if (loose) loose.dispose();
  loose = create({ userData: dir });
}
function get(key) { return legacy().get(key); }          // deprecated (pass 4.5)
function all() { return legacy().all(); }                // deprecated (pass 4.5)
function set(key, value) { return legacy().set(key, value); } // deprecated (pass 4.5)
function onChange(fn) { return legacy().onChange(fn); }  // deprecated (pass 4.5)
function searchTemplate() { return legacy().searchTemplate(); } // deprecated (pass 4.5)

let ctxRef = null;
const pctx = P => (ctxRef && P && typeof ctxRef.forProfile === 'function' ? ctxRef.forProfile(P) : ctxRef);

/** IPC for the settings page: settings:get, settings:set, settings:pick-downloads-dir; settings:changed to that profile's settings pages. */
function register(ctx) {
  ctxRef = ctx;
  setRoot(ctx.root || ctx.userData);
  // every change, from the page or from another module (blocker:toggle-site, ai:set-model), reaches that profile's open settings pages
  onAnyChange((P, key, value) => { const pc = pctx(P); if (pc && pc.sendInternal) pc.sendInternal('settings:changed', { key, value }); });
  // pass D1: Settings opened from an incognito window edit its parent, so the parent's browsing choices reach its open
  // incognito window's memory copy too (the latest change wins; spellcheck and blocking re-apply through onAnyChange)
  onAnyChange((P, key, value) => {
    const Pi = !P.incognito && FOLLOWED.includes(key) ? require('./incognito').childOf(P) : null;
    if (Pi) of(Pi).set(key, value);
  });
  ctx.handle('settings:get', (_p, { profile } = {}) => ({
    ok: true, siteNames: Object.fromEntries(Object.values(of(profile).get('agentSites')).flat().map(host => [host, require('node:url').domainToUnicode(host)])), settings: of(profile).all(), defaultsDownloadsDir: ctx.app.getPath('downloads'),
    profile: profiles.view(profile, profile),
    spaces: require('./spaces').of(profile).list().map(s => ({ name: s.id, label: s.name })), // 17.9: {name: id, label}
    mcpBridge: path.join(__dirname, 'bin', 'epoch-mcp.js').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`), // system node cannot read app.asar; shown in "outside agents" so the owner can add it to Claude Code
    about: { app: require('./package.json').version, // app.getVersion() is Electron's when run as `electron e2e.js`
      revision: require('./release-config').revision(require('./package.json').epochRevision),
      electron: process.versions.electron, chrome: process.versions.chrome,
      node: process.versions.node, platform: process.platform, arch: process.arch }
  }), 'settings');
  ctx.handle('settings:set', ({ key, value }, { profile, W } = {}) => {
    const [group, field] = split(key);
    if (group === 'visualizer' && field === 'lyricRecordings') return { ok: false, error: 'forbidden' };
    if (key === 'visualizer') return require('./visualizer-settings').patch(of(profile), value);
    if (key === 'siteAppAction') return require('./site-apps').manage(W, value);
    if (key === 'siteApps' || (typeof key === 'string' && key.startsWith('siteApps.'))) return { ok: false, error: 'forbidden' };
    if (typeof key === 'string' && key.split('.')[0] === 'passwordHealth') return { ok: false, error: 'forbidden' }; // 69: passwords:weekly asks Touch ID first
    return profile?.incognito && ['tour', 'siteTime', 'links', 'navigation', 'siteKeywords', 'shortcuts', 'memory', 'recall', 'resume', 'recovery', 'updates', 'schedules', 'teaching', 'lab'].includes(key.split?.('.')[0] ?? key) ? { ok: false, error: 'incognito' } : typeof key === 'string' ? of(profile).set(key, value) : { ok: false, error: 'bad-input', message: 'unknown setting' };
  }, 'settings');
  const picking = new Set(); // one folder dialog at a time per profile
  ctx.handle('settings:pick-downloads-dir', async (_p, { profile, ctx: pc } = {}) => {
    if (picking.has(profile.id)) return { ok: false, error: 'busy' };
    picking.add(profile.id);
    try {
      const { dialog } = require('electron');
      const opts = { properties: ['openDirectory', 'createDirectory'] };
      const w = (pc || ctx).win();
      const r = await (w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts));
      if (r.canceled || !r.filePaths.length) return { ok: false, error: 'cancelled' };
      const s = of(profile).set('downloads', { dir: r.filePaths[0] });
      return s.ok ? { ok: true, dir: s.value.dir } : s;
    } finally { picking.delete(profile.id); }
  }, 'settings');
}

function aiOn() { return shared.get('aiFeatures').enabled; }
function requireAI() { if (!aiOn()) throw Object.assign(new Error('AI features are off'), { code: 'ai-off' }); }
const AI_OFF = Object.freeze({ ok: false, error: 'ai-off', message: 'AI features are off' });

module.exports = { aiOn, requireAI, AI_OFF, of, create, shared, persistSettings, SHARED_KEYS, DEFAULTS, ENGINES, onAnyChange, register,
  init, get, all, set, onChange, searchTemplate }; // the last six: deprecated (pass 4.5)

// node settings-store.js : defaults, validation, round trip, bad keys, corrupt file, notify. Temp dirs only.
if (require.main === module) {
  const assert = require('node:assert');
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-settings-'));
  const errWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = () => true; // store.js reports the .bad move; keep the check's output to one line
  try {
    // profile A lives in tmp/A, profile B in tmp/B; the shared keys in tmp/Shared
    const PA = { id: 'a', dir: path.join(tmp, 'A') }, PB = { id: 'b', dir: path.join(tmp, 'B') };
    fs.mkdirSync(PA.dir); fs.mkdirSync(PB.dir);
    setRoot(tmp);
    const f = path.join(PA.dir, FILE);
    let S = null;
    const init = () => { if (S) S.dispose(); S = create({ profile: PA, userData: PA.dir }); }; // a fresh read of A's file
    const get = k => S.get(k), all = () => S.all(), set = (k, v) => S.set(k, v), onChange = fn => S.onChange(fn), searchTemplate = () => S.searchTemplate();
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
      { enabled: false, annoyances: true, aiMarked: false, aiSites: [], exceptions: ['example.com', 'bbc.co.uk', 'localhost', '127.0.0.1'] });
    assert.deepStrictEqual(set('blocker', { enabled: true, annoyances: true, aiMarked: true, aiSites: ['Example.com', 'example.com', 'bbc.co.uk'], exceptions: [] }).value,
      { enabled: true, annoyances: true, aiMarked: true, aiSites: ['example.com', 'bbc.co.uk'], exceptions: [] });
    bad('blocker', { enabled: true, annoyances: 'no', exceptions: [] });
    bad('blocker', { enabled: true, aiMarked: 'yes', exceptions: [] });
    bad('blocker', { enabled: true, aiSites: ['www.example.com'], exceptions: [] });
    bad('blocker', { enabled: true, aiSites: ['https://example.com'], exceptions: [] });
    bad('blocker', { enabled: true, aiSites: Array.from({ length: 501 }, (_, i) => `a${i}.com`), exceptions: [] });
    bad('blocker', { enabled: 'yes', exceptions: [] });
    bad('blocker', { enabled: true });
    bad('blocker', { enabled: true, exceptions: ['www.example.com'] });   // not its own site
    bad('blocker', { enabled: true, exceptions: ['news.bbc.co.uk'] });
    bad('blocker', { enabled: true, exceptions: ['https://example.com'] });
    bad('blocker', { enabled: true, exceptions: ['exa mple.com'] });
    bad('blocker', { enabled: true, exceptions: [42] });
    bad('blocker', { enabled: true, exceptions: Array.from({ length: 501 }, (_, i) => `s${i}.com`) });
    assert.ok(set('blocker', { enabled: true, exceptions: Array.from({ length: 500 }, (_, i) => `s${i}.com`) }).ok);

    // Agent site policies are profile-owned, normalized, bounded and persisted.
    assert.deepStrictEqual(get('agentSites'), { neverOpen: [], alwaysAsk: [] });
    assert.deepStrictEqual(set('agentSites', { neverOpen: ['Example.COM.', 'example.com', 'news.example.org'], alwaysAsk: ['bbc.co.uk'] }).value,
      { neverOpen: ['example.com', 'news.example.org'], alwaysAsk: ['bbc.co.uk'] });
    for (const site of ['a b.com', '-bad.test', 'bad..test', 'a'.repeat(64) + '.test', 'user@x.com', '', 42]) bad('agentSites', { neverOpen: [site] });
    assert.deepStrictEqual(validate('agentSites', { neverOpen: ['https://*.BÜCHER.example/a?q=1', 'example.com/path', 'x.com:443', 'https://example.com/a b?email=a@b.test'], alwaysAsk: [] }).value.neverOpen, ['xn--bcher-kva.example', 'example.com', 'x.com']);
    bad('agentSites', { alwaysAsk: Array(501).fill('x.com') });
    const rereadSites = create({ profile: PA, userData: PA.dir });
    assert.deepStrictEqual(rereadSites.get('agentSites.neverOpen'), ['example.com', 'news.example.org']); rereadSites.dispose();
    set('agentSites', { neverOpen: [], alwaysAsk: [] });

    // ai
    assert.deepStrictEqual(set('ai', { provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: 'https://ignored.example' }).value,
      { provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: '', mode: 'free', defaultsVersion: 1 });
    assert.deepStrictEqual(set('ai', { provider: 'openai-compatible', model: 'openai/gpt-x:free', baseUrl: 'https://OpenRouter.ai/api/v1/' }).value,
      { provider: 'openai-compatible', model: 'openai/gpt-x:free', baseUrl: 'https://openrouter.ai/api/v1', mode: 'free', defaultsVersion: 1 });
    // mode: set explicitly, then kept when a caller (ai:set-model, /model) leaves it out
    assert.strictEqual(set('ai', { ...get('ai'), mode: 'paid' }).value.mode, 'paid');
    assert.strictEqual(set('ai', { provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: '' }).value.mode, 'paid');
    bad('ai', { provider: 'anthropic', model: '', baseUrl: '', mode: 'cheap' });
    // a preset id is a provider: its base URL fills in, anthropic-kind gets none, the URL rules still hold
    assert.deepStrictEqual(set('ai', { provider: 'groq', model: 'llama-x' }).value,
      { provider: 'groq', model: 'llama-x', baseUrl: require('./providers').preset('groq').baseUrl, mode: 'paid', defaultsVersion: 1 });
    assert.strictEqual(set('ai', { provider: 'commandcode', model: 'claude-x', baseUrl: '' }).value.baseUrl, 'https://api.commandcode.ai/provider/v1');
    assert.strictEqual(set('ai', { provider: 'opencode', model: 'm', baseUrl: 'https://opencode.ai/zen/go/v1/' }).value.baseUrl, 'https://opencode.ai/zen/go/v1');
    bad('ai', { provider: 'groq', model: 'm', baseUrl: 'http://evil.example/v1' });
    assert.ok(set('ai', { provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: '', mode: 'free' }).ok);
    for (const u of ['http://127.0.0.1:11434/v1', 'http://localhost:8080', 'http://[::1]:1234/v1'])
      assert.strictEqual(set('ai', { provider: 'openai-compatible', model: 'llama', baseUrl: u }).value.baseUrl, u);
    bad('ai', { provider: 'pluto', model: '', baseUrl: '' });
    bad('ai', { provider: 42, model: '', baseUrl: '' });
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

    // dotted keys: one field of a key, validated as the whole key
    assert.strictEqual(get('ai.mode'), 'free');
    assert.deepStrictEqual(set('ai.mode', 'paid').value, { ...get('ai'), mode: 'paid' });
    assert.strictEqual(get('ai.mode'), 'paid');
    bad('ai.mode', 'cheap'); bad('ai.nope', 1); bad('nope.x', 1); bad('ai.constructor', 1);
    assert.strictEqual(get('ai.nope'), undefined); assert.strictEqual(get('nope.x'), undefined); assert.strictEqual(get('ai.toString'), undefined);
    assert.ok(set('ai.mode', 'free').ok);
    assert.strictEqual(get('chat.retention'), '7d');

    // pass-4 keys: each field typed and bounded; a missing field takes its default
    for (const r of ['1d', '7d', '30d', 'forever', 'never']) assert.deepStrictEqual(set('chat', { retention: r }).value, { retention: r, readPages: true });
    assert.equal(get('chat.readPages'), true);
    assert.ok(set('chat.readPages', false).ok); assert.equal(get('chat.readPages'), false);
    bad('chat.readPages', 'yes'); assert.ok(set('chat.readPages', true).ok);
    bad('chat', { retention: '2d' }); bad('chat', null);
    assert.deepStrictEqual(set('chat', {}).value, { retention: '7d', readPages: true });
    assert.deepStrictEqual(set('ghost', { cap: 16, session: 'isolated' }).value, { cap: 16, session: 'isolated', replay: '1d' });
    assert.deepStrictEqual(set('ghost', { cap: 2 }).value, { cap: 2, session: 'space', replay: '1d' });
    for (const c of [0, 17, 1.5, '4']) bad('ghost', { cap: c, session: 'space' });
    bad('ghost', { cap: 4, session: 'incognito' });
    for(const replay of ['off','1h','1d','7d'])assert.equal(set('ghost',{replay}).value.replay,replay);
    bad('ghost',{replay:'forever'});
    assert.deepStrictEqual(set('vault', { enabled: false, onepassword: true }).value, { enabled: false, onepassword: true, onepasswordAccount: '', onepasswordVault: '' });
    assert.deepStrictEqual(set('vault', { enabled: true, onepassword: true, onepasswordVault: 'vA123' }).value, { enabled: true, onepassword: true, onepasswordAccount: '', onepasswordVault: 'vA123' });
    bad('vault', { enabled: 'yes', onepassword: false }); bad('vault', { enabled: true, onepassword: 1 });
    bad('vault', { enabled: true, onepassword: true, onepasswordAccount: '../bad' });
    assert.equal(set('vault', { enabled: true, onepassword: true, onepasswordAccount: 'newAccount', onepasswordVault: 'vA123' }).value.onepasswordVault, '');
    bad('vault', { enabled: true, onepassword: true, onepasswordVault: '../bad' }); bad('vault', { enabled: true, onepassword: true, onepasswordVault: 99 });
    assert.deepStrictEqual(set('bookmarks', { bar: true }).value, { bar: true });
    assert.deepStrictEqual(set('tabRail', { collapsed: true }).value, { collapsed: true });
    bad('tabRail', { collapsed: 'yes' }); bad('tabRail', []);
    bad('bookmarks', { bar: 'on' }); bad('bookmarks', []);
    assert.deepStrictEqual(set('weather', { show: false, city: 'Porto', lat: 41.14961, lon: -8.61099, units: 'f' }).value, { show: false, city: 'Porto', lat: 41.1496, lon: -8.611, units: 'f' });
    assert.deepStrictEqual(set('weather', { show: true, city: '', lat: 1, lon: 2 }).value, { show: true, city: '', lat: null, lon: null, units: '' });
    bad('weather', { city: 'Nowhere' }); bad('weather', { units: 'k' }); bad('weather', { show: 1 }); bad('weather', { city: 'X', lat: 91, lon: 0 });
    assert.deepStrictEqual(get('agent'), { steps: 100, checkIn: 30 }, 'pass 4.6: a 100-step cap, a check-in every 30');
    assert.deepStrictEqual(set('agent', { steps: 250 }).value, { steps: 250, checkIn: 30 });
    assert.deepStrictEqual(set('agent', { steps: 10, checkIn: 0 }).value, { steps: 10, checkIn: 0 }, '0 = no check-ins');
    for (const v of [{ steps: 9 }, { steps: 1001 }, { steps: 50.5 }, { checkIn: 3 }, { checkIn: -1 }, { checkIn: '30' }]) bad('agent', v);
    set('agent', { steps: 100, checkIn: 30 });
    assert.strictEqual(seen.length > 5, true);
    // pass D1: picture in picture pops out on a tab switch by default; spelling is checked by default
    assert.deepStrictEqual([get('pip'), get('spellcheck')], [{ auto: true }, { enabled: true }]);
    assert.deepStrictEqual(set('pip', { auto: false }).value, { auto: false });
    assert.deepStrictEqual(set('spellcheck.enabled', false).value, { enabled: false });
    for (const v of [{ auto: 'yes' }, null, []]) bad('pip', v);
    bad('spellcheck', { enabled: 1 });
    assert.strictEqual(get('fullscreen'), undefined);
    bad('fullscreen', { hideBar: true }); bad('fullscreen.hideBar', false);
    // The retired key is ignored on disk without losing other saved preferences.
    const oldDir = fs.mkdtempSync(path.join(tmp, 'old-fullscreen-'));
    for (const hideBar of [true, false, 'old']) {
      fs.writeFileSync(path.join(oldDir, FILE), JSON.stringify({ v: 1, fullscreen: { hideBar }, pip: { auto: false } }));
      const old = create({ userData: oldDir });
      assert.strictEqual(old.get('fullscreen'), undefined);
      assert.strictEqual(Object.hasOwn(old.all(), 'fullscreen'), false);
      assert.deepStrictEqual(old.get('pip'), { auto: false }); old.dispose();
    }
    set('pip', { auto: true }); set('spellcheck', { enabled: true });
    // pass D1 (25.4): an incognito copy starts from the parent's values and never writes
    const I = create({ profile: { id: 'incognito-abcd1234', incognito: true }, userData: path.join(require('./paths').EPHEMERAL_ROOT, 'incognito-abcd1234') });
    set('agentSites', { neverOpen: ['private.test'], alwaysAsk: ['ask.test'] });
    set('pip', { auto: false });
    const seed = S.all();
    seed.visualizer = { ...seed.visualizer, lyricRecordings: { ['a'.repeat(64)]: 457 } };
    I._seed(seed);
    assert.deepStrictEqual(I.get('visualizer.lyricRecordings'), {}, 'private settings never inherit saved lyric versions');
    assert.deepStrictEqual(I.get('agentSites'), get('agentSites'), 'incognito inherits the parent navigation lists');
    set('agentSites', { neverOpen: [], alwaysAsk: [] });
    assert.deepStrictEqual(I.get('pip'), { auto: false }); assert.ok(I.set('pip', { auto: true }).ok);
    assert.deepStrictEqual([I.get('pip'), get('pip')], [{ auto: true }, { auto: false }], 'the copy changes alone');
    I.dispose(); set('pip', { auto: true });
    off();
    const n = seen.length; set('ai', { provider: 'anthropic', model: '', baseUrl: '' }); assert.strictEqual(seen.length, n);

    // round trip: 0o600, v1, re-read
    assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
    const before = all();
    init(tmp);
    assert.deepStrictEqual(all(), before);
    assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).v, 1);

    // each key alone: a bad key falls back to its default, the good ones stay, unknown keys are dropped
    fs.writeFileSync(f, JSON.stringify({ v: 1, search: { engine: 'bing' }, downloads: { dir: '/ignored/in/a/profile' },
      blocker: { enabled: false, exceptions: ['www.x.com'] }, ai: { provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: '' },
      ghost: { cap: 99, session: 'space' }, vault: { enabled: false, onepassword: false }, evil: 1 }));
    fs.writeFileSync(path.join(tmp, SHARED_DIRNAME, FILE), JSON.stringify({ v: 1, downloads: { dir: '/no/such/folder' } }));
    sharedVals = null; // re-read the shared file too
    init(tmp);
    assert.deepStrictEqual(get('search'), DEFAULTS.search);
    assert.deepStrictEqual(get('downloads'), { dir: '/no/such/folder' }); // shape only at startup: never a silent other folder
    assert.deepStrictEqual(get('blocker'), DEFAULTS.blocker);
    assert.strictEqual(get('ai').model, 'claude-haiku-5-5');
    assert.strictEqual(get('ai').mode, 'free'); // a pass-3 file has no mode: the default
    assert.deepStrictEqual(get('ghost'), DEFAULTS.ghost);
    assert.deepStrictEqual(get('vault'), { enabled: false, onepassword: false, onepasswordAccount: '', onepasswordVault: '' });
    assert.ok(set('search', { engine: 'brave' }).ok);
    assert.ok(!('evil' in JSON.parse(fs.readFileSync(f, 'utf8'))));
    // a damaged shared file: the default folder, and it is set aside like any other
    fs.writeFileSync(path.join(tmp, SHARED_DIRNAME, FILE), '{nope'); sharedVals = null;
    assert.deepStrictEqual(get('downloads'), DEFAULTS.downloads);
    assert.ok(fs.existsSync(path.join(tmp, SHARED_DIRNAME, FILE + '.bad')));

    // wrong version, corrupt and oversized files: defaults; unreadable ones moved aside to .bad
    fs.writeFileSync(f, JSON.stringify({ v: 2, search: { engine: 'kagi', custom: '' } }));
    init(tmp); assert.deepStrictEqual(all(), copy(DEFAULTS));
    set('search', { engine: 'brave' }); // 155: another build's file is kept, not replaced by this build's defaults
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).v, 2);
    fs.writeFileSync(f, '{not json');
    init(tmp); assert.deepStrictEqual(all(), copy(DEFAULTS));
    assert.ok(fs.existsSync(f + '.bad') && !fs.existsSync(f));
    fs.writeFileSync(f, JSON.stringify({ v: 1, pad: 'x'.repeat(MAX_FILE) }));
    init(tmp); assert.deepStrictEqual(all(), copy(DEFAULTS));
    assert.ok(!fs.existsSync(f));

    // no folder (plain Node callers): memory only, nothing written
    S.dispose(); S = create({ profile: PA });
    assert.ok(set('search', { engine: 'google' }).ok && get('search').engine === 'google');
    assert.ok(!fs.existsSync(f), 'nothing written');
    S.dispose();

    // two profiles: each its own file and listeners; a write in A never shows in B; the shared downloads folder is both's
    fs.rmSync(f, { force: true }); fs.rmSync(path.join(tmp, SHARED_DIRNAME), { recursive: true, force: true }); sharedVals = null;
    const A = of(PA), B = of(PB);
    assert.strictEqual(of(PA), A, 'one instance per profile');
    const heard = [], offAny = onAnyChange((P, k, v) => heard.push([P.id, k, v]));
    const heardB = []; B.onChange((k, v) => heardB.push([k, v]));
    assert.ok(A.set('search', { engine: 'kagi' }).ok && A.set('ai.mode', 'paid').ok);
    assert.strictEqual(A.searchTemplate(), ENGINES.kagi); assert.strictEqual(B.searchTemplate(), ENGINES.duckduckgo);
    A.set('agentSites.neverOpen', ['private.test']);
    assert.deepStrictEqual(B.get('agentSites.neverOpen'), []);
    assert.strictEqual(A.get('ai.mode'), 'paid'); assert.strictEqual(B.get('ai.mode'), 'free', 'Free/Paid is per profile');
    assert.ok(!fs.existsSync(path.join(PB.dir, FILE)), 'B\'s folder is never written by A');
    assert.deepStrictEqual(heardB, [], 'B hears nothing of A');
    of.drop(PB.id); assert.strictEqual(of(PB).get('search').engine, 'duckduckgo', 'B reloaded from its own file');
    of(PB).onChange((k, v) => heardB.push([k, v]));
    const dl2 = fs.mkdtempSync(path.join(tmp, 'dl2-'));
    assert.ok(of(PB).set('downloads', { dir: dl2 }).ok);
    assert.deepStrictEqual(A.get('downloads'), { dir: dl2 }, 'the downloads folder is browser-wide');
    assert.deepStrictEqual(shared.get('downloads'), { dir: dl2 });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(tmp, SHARED_DIRNAME, FILE), 'utf8')), { v: 1, aiFeatures: DEFAULTS.aiFeatures, tour: DEFAULTS.tour, downloads: { dir: dl2 }, schedules: DEFAULTS.schedules, dns: DEFAULTS.dns });
    assert.ok(!('downloads' in JSON.parse(fs.readFileSync(path.join(PA.dir, FILE), 'utf8'))), 'never in a profile\'s own file');
    assert.deepStrictEqual(heardB, [['downloads', { dir: dl2 }]]);
    assert.deepStrictEqual(heard.filter(h => h[1] === 'downloads').map(h => h[0]).sort(), ['a', 'b'], 'every profile is told');
    assert.deepStrictEqual(heard.filter(h => h[1] === 'search').map(h => h[0]), ['a']);
    assert.strictEqual(A.all().downloads.dir, dl2);
    offAny(); of.drop(PA.id); of.drop(PB.id);

    // IPC: each handler acts on the sender's profile; settings:changed goes to that profile's pages only
    const h = {}, pages = [];
    const ctx = { root: tmp, userData: tmp, app: { getPath: () => '/Downloads' },
      handle: (ch, fn, from) => { h[ch] = { fn, from }; },
      forProfile: P => ({ sendInternal: (ch, d) => pages.push([P.id, ch, d]), win: () => null }) };
    register(ctx);
    assert.strictEqual(h['settings:set'].from, 'settings');
    assert.ok(h['settings:set'].fn({ key: 'search', value: { engine: 'brave' } }, { profile: PB }).ok);
    assert.strictEqual(of(PB).get('search').engine, 'brave'); assert.strictEqual(of(PA).get('search').engine, 'kagi');
    assert.deepStrictEqual(pages, [['b', 'settings:changed', { key: 'search', value: { engine: 'brave', custom: '' } }]]);
    const g = h['settings:get'].fn({}, { profile: PA });
    assert.strictEqual(g.settings.search.engine, 'kagi'); assert.strictEqual(g.profile.id, 'a'); assert.ok(!('dir' in g.profile), 'never the folder');
    of(PA).set('agentSites.neverOpen', ['bücher.example']);
    assert.equal(h['settings:get'].fn({}, { profile: PA }).siteNames['xn--bcher-kva.example'], 'bücher.example', 'settings display IDNs in Unicode');
    assert.deepStrictEqual(g.spaces[0], { name: 'home', label: 'home' });
    assert.deepStrictEqual(h['settings:set'].fn({ key: 42 }, { profile: PA }).error, 'bad-input');

    // A read-protected file, disk-full failure or refused overwrite cannot
    // activate a change in memory, even briefly, or notify other windows.
    const snapshot = of(PA).all(), count = pages.length, sharedPath = sharedFile();
    const disk = [f, sharedPath].map(file => fs.readFileSync(file, 'utf8'));
    for (const file of [f, sharedPath]) require('./store').leaveAlone(file);
    for (const [key, value] of [['aiFeatures', { enabled: !snapshot.aiFeatures.enabled }], ['search', { engine:'brave' }]]) {
      const result = h['settings:set'].fn({ key, value }, { profile: PA });
      assert.equal(result.ok, false, 'a protected file was reported as saved');
      assert.equal(result.error, 'read-only');
      assert.ok(result.message && !result.message.includes(tmp));
    }
    assert.equal(of(PA).setSitePreferences({ ...snapshot, blocker: { ...snapshot.blocker, enabled: !snapshot.blocker.enabled } }).error, 'read-only');
    assert.deepEqual(of(PA).all(), snapshot);
    assert.equal(pages.length, count);
    for (const file of [f, sharedPath]) readJson(file);
    const open = fs.openSync;
    try {
      fs.openSync = function (file, ...args) {
        if ([f + '.tmp', sharedPath + '.tmp'].includes(file)) throw Object.assign(Error('simulated at ' + tmp), { code: 'ENOSPC' });
        return open.call(this, file, ...args);
      };
      for (const [key, value] of [['aiFeatures', { enabled: !snapshot.aiFeatures.enabled }], ['search', { engine:'brave' }]]) {
        const result = of(PA).set(key, value);
        assert(!result.ok && result.error === 'disk-full' && !result.message.includes(tmp));
      }
    } finally { fs.openSync = open; }
    assert.deepEqual(of(PA).all(), snapshot);
    assert.equal(pages.length, count);
    assert.deepEqual([f, sharedPath].map(file => fs.readFileSync(file, 'utf8')), disk);
    assert(of(PA).set('search', { engine:'brave' }).ok && pages.length === count + 1);
    assert(shared.set('aiFeatures', { enabled: !snapshot.aiFeatures.enabled }).ok);
    const read = fs.readFileSync;
    try {
      fs.readFileSync = function (file, ...args) {
        if (file === sharedPath) throw Object.assign(Error('test read'), { code: 'EIO' });
        return read.call(this, file, ...args);
      };
      sharedVals = null;
      assert(!aiOn() && !shared.set('aiFeatures', { enabled:true }).ok, 'an unreadable switch cannot opt into AI');
      assert(of(PA).set('search', { engine:'kagi' }).ok, 'a protected file does not block its same-named neighbor');
    } finally { fs.readFileSync = read; }
  } finally {
    process.stderr.write = errWrite;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  { const v = VALIDATE.agentModel; assert.deepEqual(v({ preset: 'anthropic', model: 'claude-haiku-5-5' }), { preset: 'anthropic', model: 'claude-haiku-5-5' }); assert.deepEqual(v({}), { preset: '', model: '' }); for (const bad of [{ preset: 'anthropic' }, { preset: 'a b', model: 'x' }, { preset: 'x', model: 'a b' }]) assert.throws(() => v(bad)); } // §219
  console.log('settings-store self-check ok');
}
