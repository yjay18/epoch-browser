// dot://settings. Talks to main only through window.dotInternal (preload-internal.js); main checks the sender too.
// OWNER: SETTINGS builder. Contract: ../ARCHITECTURE.md 14.7. textContent only: nothing here is ever parsed as HTML.
'use strict';

const api = window.dotInternal;
const $ = id => document.getElementById(id);
const S = { settings: null, defaultsDir: '', models: null, pendingCustom: false }; // last known state from main

const ENGINES = [
  ['duckduckgo', 'DuckDuckGo', 'duckduckgo.com'],
  ['google', 'Google', 'google.com'],
  ['brave', 'Brave', 'search.brave.com'],
  ['kagi', 'Kagi', 'kagi.com'],
  ['custom', 'custom', 'your own URL']
];
const PRESETS = [ // ARCHITECTURE.md 14.7
  ['OpenAI', 'https://api.openai.com/v1'],
  ['OpenRouter', 'https://openrouter.ai/api/v1'],
  ['Ollama', 'http://127.0.0.1:11434/v1']
];
const DEFAULT_MODEL = { anthropic: 'claude-sonnet-5-5', 'openai-compatible': '' };
const PERM_NAMES = { camera: 'camera', microphone: 'microphone', geolocation: 'location', notifications: 'notifications',
  'clipboard-read': 'clipboard', midi: 'MIDI', 'display-capture': 'screen' };
const ERRORS = { forbidden: 'not allowed here', internal: 'something went wrong', 'not-found': 'that is gone',
  'no-keychain': 'the macOS Keychain is not available', busy: 'a folder picker is already open', 'bad-input': 'that did not work' };

/** <tag class>text</tag>, children appended. Text always goes in as textContent. */
function el(tag, cls, text, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  for (const k of kids) if (k) e.append(k);
  return e;
}
function button(text, cls, label, onClick) {
  const b = el('button', cls, text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}
const hostOf = u => { try { return new URL(u).host; } catch { return ''; } };
const isLoopback = u => { try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(u).hostname); } catch { return false; } };

const timers = {};
/** One quiet line under a section: ok lines clear themselves, errors stay until the next action. */
function say(name, text, kind = 'ok') {
  const p = $('st-' + name);
  clearTimeout(timers[name]);
  p.textContent = text || '';
  p.className = 'status ' + kind;
  if (kind === 'ok' && text) timers[name] = setTimeout(() => { p.textContent = ''; }, 5000);
}
const fail = (name, r) => say(name, (r && (r.message || ERRORS[r.error] || r.error)) || 'something went wrong', 'err');
const call = async p => { try { return await p; } catch { return { ok: false, error: 'internal' }; } }; // an invoke never rejects in practice

// ---------- 1. search engine ----------
function buildEngines() {
  for (const [id, name, host] of ENGINES) {
    const r = el('input'); r.type = 'radio'; r.name = 'engine'; r.value = id; r.id = 'engine-' + id;
    r.addEventListener('change', () => pickEngine(id));
    $('engines').append(el('label', 'choice', null, r, el('span', 'label', name), el('span', 'sub mono', host)));
  }
  $('customForm').addEventListener('submit', async e => {
    e.preventDefault();
    const r = await call(api.settings.set('search', { engine: 'custom', custom: $('customUrl').value }));
    if (!r.ok) { fail('search', r); return; }
    S.pendingCustom = false;
    say('search', `✓ searching with ${hostOf(r.value.custom.replace('%s', 'x'))}`);
  });
}
async function pickEngine(id) {
  const s = S.settings.search;
  S.pendingCustom = id === 'custom' && !s.custom; // picked, but nothing to save until there is a URL
  if (S.pendingCustom) { renderSearch(); $('customUrl').focus(); say('search', 'enter a URL with %s where the words go, then save', 'note'); return; }
  const r = await call(api.settings.set('search', { engine: id, custom: s.custom }));
  if (!r.ok) { fail('search', r); renderSearch(); return; }
  say('search', `✓ searching with ${id === 'custom' ? hostOf(r.value.custom.replace('%s', 'x')) : ENGINES.find(x => x[0] === id)[1]}`);
}
function renderSearch() {
  const s = S.settings.search;
  $('engine-' + (S.pendingCustom ? 'custom' : s.engine)).checked = true;
  $('customForm').hidden = s.engine !== 'custom' && !S.pendingCustom;
  if (document.activeElement !== $('customUrl')) $('customUrl').value = s.custom;
}

// ---------- 2. downloads ----------
function renderDownloads() {
  const dir = S.settings.downloads.dir;
  $('dlDir').textContent = dir || S.defaultsDir || 'Downloads';
  $('dlDir').title = dir || S.defaultsDir;
  $('dlDefault').hidden = !!dir;
  $('dlReset').hidden = !dir;
}
function wireDownloads() {
  $('dlPick').addEventListener('click', async () => {
    const r = await call(api.settings.pickDownloadsDir());
    if (r.ok) say('downloads', '✓ downloads go to ' + r.dir.split('/').filter(Boolean).pop());
    else if (r.error !== 'cancelled') fail('downloads', r);
  });
  $('dlReset').addEventListener('click', async () => {
    const r = await call(api.settings.set('downloads', { dir: '' }));
    r.ok ? say('downloads', '✓ downloads go to the Downloads folder') : fail('downloads', r);
  });
}

// ---------- 3. blocking ----------
async function setBlocker(next, okText) {
  const r = await call(api.settings.set('blocker', { ...S.settings.blocker, ...next }));
  if (!r.ok) { fail('blocking', r); renderBlocker(); return; }
  say('blocking', okText);
}
function renderBlocker() {
  const b = S.settings.blocker;
  $('blockOn').checked = b.enabled;
  $('exceptions').replaceChildren(...b.exceptions.map(site => el('li', null, null, el('span', 'site mono', site),
    button('remove', 'btn quiet small', 'Block on ' + site + ' again',
      () => setBlocker({ exceptions: S.settings.blocker.exceptions.filter(x => x !== site) }, `✓ blocking on ${site} again`)))));
  $('noExceptions').hidden = b.exceptions.length > 0;
}

// ---------- 4. site permissions ----------
async function loadPerms() {
  const r = await call(api.permissions.list());
  if (!r.ok) { $('perms').replaceChildren(); $('noPerms').hidden = true; fail('permissions', r); return; }
  const origins = r.origins && typeof r.origins === 'object' ? r.origins : {};
  const rows = Object.keys(origins).sort().map(origin => {
    const decisions = Object.entries(origins[origin] || {}).filter(([, v]) => v === 'allow' || v === 'deny');
    if (!decisions.length) return null;
    const chips = el('div', 'chips', null, ...decisions.map(([perm, v]) => {
      const name = PERM_NAMES[perm] || perm;
      return el('span', 'chip ' + v, null, el('span', null, name), el('span', 'v', v === 'allow' ? 'allowed' : 'blocked'),
        button('×', 'x', `Forget ${name} for ${origin}`, () => revoke(origin, perm, name)));
    }));
    return el('li', 'perm', null, el('span', 'origin mono', origin), chips,
      button('revoke all', 'btn quiet small', 'Forget every decision for ' + origin, () => revoke(origin, undefined, 'everything')));
  }).filter(Boolean);
  $('perms').replaceChildren(...rows);
  $('noPerms').hidden = rows.length > 0;
}
async function revoke(origin, perm, name) {
  const r = await call(api.permissions.revoke(origin, perm));
  r.ok ? say('permissions', `✓ ${hostOf(origin) || origin} will ask again for ${name}`) : fail('permissions', r);
  loadPerms();
}

// ---------- 5. ai ----------
const aiForm = () => ({
  provider: (document.querySelector('input[name=provider]:checked') || {}).value || 'anthropic',
  baseUrl: $('baseUrl').value.trim(),
  model: $('model').value.trim()
});
function modelsFor(provider) {
  const p = S.models && Array.isArray(S.models.providers) && S.models.providers.find(x => x && x.id === provider);
  if (p && Array.isArray(p.models)) return p.models.filter(m => typeof m === 'string');
  return provider === 'anthropic' ? ['claude-sonnet-5-5', 'claude-haiku-5-5'] : [];
}
/** Shows the fields for the chosen provider; the form only saves on "save". */
function showProvider(provider) {
  const oc = provider === 'openai-compatible';
  for (const n of document.querySelectorAll('[data-oc]')) n.hidden = !oc;
  $('model').placeholder = oc ? 'model id, as the provider names it' : DEFAULT_MODEL.anthropic;
  $('models').replaceChildren(...modelsFor(provider).map(m => { const o = el('option'); o.value = m; return o; }));
}
function markDirty() {
  const a = S.settings.ai, f = aiForm();
  $('aiDirty').hidden = f.provider === a.provider && f.model === a.model && (f.provider === 'anthropic' || f.baseUrl === a.baseUrl);
}
function renderAi() {
  const a = S.settings.ai;
  document.querySelector(`input[name=provider][value="${a.provider}"]`).checked = true;
  $('baseUrl').value = a.baseUrl;
  $('model').value = a.model;
  showProvider(a.provider);
  markDirty();
  renderKey();
}
function wireAi() {
  for (const [name, url] of PRESETS) {
    $('presets').append(button(name, 'preset', `Use ${name}: ${url}`, () => { $('baseUrl').value = url; markDirty(); }));
  }
  for (const r of document.querySelectorAll('input[name=provider]')) r.addEventListener('change', () => {
    const a = S.settings.ai, p = r.value, same = p === a.provider;
    $('model').value = same ? a.model : DEFAULT_MODEL[p];
    $('baseUrl').value = same ? a.baseUrl : '';
    showProvider(p);
    markDirty();
    if (p === 'openai-compatible' && !same) say('ai', 'pick a preset or enter a base URL, then save', 'note');
  });
  $('aiForm').addEventListener('input', markDirty);
  $('aiForm').addEventListener('submit', async e => {
    e.preventDefault();
    const r = await call(api.settings.set('ai', aiForm()));
    if (!r.ok) { fail('ai', r); return; }
    say('ai', `✓ ${r.value.provider === 'anthropic' ? 'Anthropic' : hostOf(r.value.baseUrl)} · ${r.value.model || 'no model set yet'}`);
  });
}

// The key goes in once and never comes back: the page only ever learns set / not set.
async function renderKey() {
  const a = S.settings.ai;
  const who = a.provider === 'anthropic' ? 'Anthropic' : hostOf(a.baseUrl);
  $('keyFor').textContent = a.provider === 'anthropic' ? 'for Anthropic'
    : `for ${who}${isLoopback(a.baseUrl) ? ' · a local server may not need one' : ''}`;
  $('keyIn').placeholder = `paste your ${who} API key`;
  $('keyIn').setAttribute('aria-label', `${who} API key`);
  const r = await call(api.keys.status());
  const st = $('keyState');
  st.textContent = r.ok ? (r.set ? 'set' : 'not set') : 'unavailable';
  st.className = 'state ' + (r.ok && r.set ? 'on' : 'off');
  $('keyClear').disabled = !(r.ok && r.set);
}
function wireKey() {
  $('keyForm').addEventListener('submit', async e => {
    e.preventDefault();
    const field = $('keyIn');
    const pending = field.value;
    field.value = ''; // cleared before the call, so the page never holds the key while waiting
    if (!pending.trim()) { say('key', 'paste a key first', 'note'); return; }
    const r = await call(api.keys.set(pending));
    r.ok ? say('key', '✓ key saved to Keychain') : fail('key', r);
    renderKey();
  });
  $('keyClear').addEventListener('click', async () => {
    const r = await call(api.keys.clear());
    if (!r.ok) { fail('key', r); return; }
    say('key', r.set && S.settings.ai.provider === 'anthropic' ? '✓ stored key removed · ANTHROPIC_API_KEY from the environment is still used' : '✓ stored key removed');
    renderKey();
  });
}

// ---------- 6. clear browsing data ----------
const CLEAR_WORDS = [['cHistory', 'history'], ['cCookies', 'cookies and site data'], ['cCache', 'cached files']];
function clearChoice() {
  const space = $('cSpace').value;
  return { history: $('cHistory').checked, cookies: $('cCookies').checked, cache: $('cCache').checked,
    spaces: space === 'all' ? 'all' : [space],
    words: CLEAR_WORDS.filter(([id]) => $(id).checked).map(([, w]) => w),
    where: space === 'all' ? 'every space' : `the ${space} space` };
}
function closeClear(focus) { $('clearConfirm').hidden = true; if (focus) $('clearAsk').focus(); }
function wireClear(spaces) {
  for (const n of spaces) { const o = el('option', null, n); o.value = n; $('cSpace').append(o); }
  $('clearAsk').addEventListener('click', () => {
    const c = clearChoice();
    if (!c.words.length) { say('clear', 'pick at least one thing to clear', 'note'); return; }
    $('clearWhat').textContent = `clear ${c.words.join(', ')} from ${c.where}?`;
    $('clearConfirm').hidden = false;
    $('clearNo').focus(); // the safe choice has focus
  });
  // what the card asked about is what gets cleared: any change closes it
  for (const id of ['cHistory', 'cCookies', 'cCache', 'cSpace']) $(id).addEventListener('change', () => closeClear(false));
  $('clearNo').addEventListener('click', () => closeClear(true));
  $('clearYes').addEventListener('click', async () => {
    const c = clearChoice();
    closeClear(true);
    const r = await call(api.privacy.clear({ history: c.history, cookies: c.cookies, cache: c.cache, spaces: c.spaces, confirmed: true }));
    r.ok ? say('clear', `✓ cleared ${c.words.join(', ')} · ${c.where}`) : fail('clear', r);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('clearConfirm').hidden) closeClear(true); });
}

// ---------- 7. about ----------
function renderAbout(a) {
  const rows = [['dot', a.app], ['electron', a.electron], ['chromium', a.chrome], ['node', a.node],
    ['platform', [a.platform, a.arch].filter(Boolean).join(' ')]];
  $('about').replaceChildren(...rows.filter(([, v]) => v).flatMap(([k, v]) => [el('dt', null, k), el('dd', null, String(v))]));
}

const RENDER = { search: renderSearch, downloads: renderDownloads, blocker: renderBlocker, ai: renderAi };

async function start() {
  if (!api) { $('settings').replaceChildren(el('p', 'empty', 'settings open only inside dot')); return; }
  const r = await call(api.settings.get());
  if (!r.ok) { $('settings').replaceChildren(el('p', 'empty', 'settings could not load')); return; }
  S.settings = r.settings;
  S.defaultsDir = typeof r.defaultsDownloadsDir === 'string' ? r.defaultsDownloadsDir : '';
  buildEngines(); wireDownloads(); wireAi(); wireKey();
  wireClear(Array.isArray(r.spaces) ? r.spaces.filter(n => typeof n === 'string') : []);
  $('blockOn').addEventListener('change', e => setBlocker({ enabled: e.target.checked }, e.target.checked ? '✓ blocking ads and trackers' : '✓ blocking is off'));
  renderAbout(r.about || {});
  for (const fn of Object.values(RENDER)) fn();
  api.on('settings:changed', ({ key, value } = {}) => { if (RENDER[key]) { S.settings[key] = value; RENDER[key](); } });
  loadPerms();
  // decisions change in the bar while this tab is hidden: refresh when it comes back
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadPerms(); renderKey(); } });
  const models = await call(api.ai.models());
  if (models.ok) { S.models = models; showProvider(aiForm().provider); }
}

start();
