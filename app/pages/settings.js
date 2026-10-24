// dot://settings. Talks to main only through window.dotInternal (preload-internal.js); main checks the sender too.
// OWNER: SETTINGS builder. Contract: ../ARCHITECTURE.md 14.7 and 16.8. textContent only: nothing here is ever parsed as HTML.
'use strict';

const api = window.dotInternal;
const $ = id => document.getElementById(id);
// last known state from main; the Maps/Sets belong to the providers list (open panels, key chips, expiry fields, rejected slots)
const S = { settings: null, defaultsDir: '', pendingCustom: false, presets: [], plans: {}, provSig: null, loadedMode: null, warnDays: null,
  open: new Set(), chips: new Map(), dates: new Map(), keyState: new Map(), rejected: new Set() };

const ENGINES = [
  ['duckduckgo', 'DuckDuckGo', 'duckduckgo.com'],
  ['google', 'Google', 'google.com'],
  ['brave', 'Brave', 'search.brave.com'],
  ['kagi', 'Kagi', 'kagi.com'],
  ['custom', 'custom', 'your own URL']
];
const PERM_NAMES = { camera: 'camera', microphone: 'microphone', geolocation: 'location', notifications: 'notifications',
  'clipboard-read': 'clipboard', midi: 'MIDI', 'display-capture': 'screen' };
const ERRORS = { forbidden: 'not allowed here', internal: 'something went wrong', 'not-found': 'that is gone',
  'no-keychain': 'the macOS Keychain is not available', busy: 'a folder picker is already open', 'bad-input': 'that did not work',
  cancelled: 'cancelled', 'not-approved': 'not approved', expired: 'that key has expired', quota: 'over the provider\'s limit', paused: 'paused at a cap' };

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

// ---------- 5. ai: mode, default model, providers (keys, expiry, models, prices) ----------
// Everything here comes from main as data and goes into the page as textContent. A key goes in once and never comes back.
const CUSTOM = 'custom';
const DAY = 86400000;
const MAX_MODELS = 80;
const SRC = { provider: 'from provider', 'pricing-page': 'pricing page', est: 'est.', manual: 'set by you' };

/** ai:providers -> presets, each with its cached models [{id, free, inPrice, outPrice, priceSource, source?, at?}], at, source, rec. */
function normProviders(r) {
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const cache = isObj(r.models) ? r.models : isObj(r.cache) ? r.cache : {};
  return (Array.isArray(r.presets) ? r.presets : []).filter(p => p && typeof p.id === 'string' && typeof p.label === 'string').map(p => {
    const c = isObj(cache[p.id]) ? cache[p.id] : p;
    const models = (Array.isArray(c.models) ? c.models : []).map(m => (typeof m === 'string' ? { id: m } : m)).filter(m => m && typeof m.id === 'string');
    const rec = new Set([...(Array.isArray(p.recommended) ? p.recommended : []).filter(x => typeof x === 'string'),
      ...models.filter(m => m.recommended === true || m.pinned === true).map(m => m.id)]);
    return { ...p, baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : '', models, rec,
      at: typeof c.at === 'number' ? c.at : null, source: typeof c.source === 'string' ? c.source : '' };
  });
}
const FALLBACK = () => normProviders({ presets: [{ id: 'anthropic', label: 'Anthropic', kind: 'anthropic', baseUrl: '', free: false, needsKey: true }] });

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const presetById = id => S.presets.find(p => p.id === id) || null;
// may FREE mode use it (providers.js freeEligible): any model of a free-tier provider, else only one marked free
const isFree = (p, m) => p.free === true || m.free === true;
// shown as $0: marked free, or any free-tier model while in FREE mode (Dot counts those calls at $0)
const shownFree = (p, m) => m.free === true || (S.settings.ai.mode === 'free' && p.free === true);
// FREE mode offers free-tier providers, and paid ones only for the free models they list (OpenRouter :free, OpenCode, Command Code)
const allowed = p => S.settings.ai.mode === 'paid' || p.free === true || p.models.some(m => m.free === true);
const warnDays = () => S.warnDays ?? 7;
const slotOf = p => { if (p.kind === 'anthropic') return 'anthropic'; try { return 'openai-compatible@' + new URL(p.baseUrl).origin; } catch { return ''; } };
const shortUrl = u => { try { const x = new URL(u); return (x.host + x.pathname).replace(/\/+$/, ''); } catch { return ''; } };
const day = ms => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const stamp = ms => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const SYM = { USD: '$', EUR: '€' };
function money(n, cur = 'USD') {
  const v = Number.isFinite(n) ? n : 0, a = Math.abs(v);
  return (v < 0 ? '−' : '') + (SYM[cur] || String(cur).slice(0, 3) + ' ') + (a === 0 ? '0' : a < 0.01 ? a.toFixed(4) : a.toFixed(2));
}
const per1M = n => (n == null ? '?' : '$' + Number(n.toPrecision(3)));
function option(value, text) { const o = el('option', null, text); o.value = value; return o; }
function numInput(v, label) {
  const i = el('input', 'field mono num'); i.type = 'number'; i.min = '0'; i.step = 'any'; i.value = num(v) ?? '';
  i.setAttribute('aria-label', label); return i;
}
function select(items, value, label) {
  const s = el('select', 'field mono', null, ...items.map(([v, t]) => option(v, t)));
  s.value = value; s.setAttribute('aria-label', label); return s;
}
function submit(text, cls = 'btn') { const b = el('button', cls, text); b.type = 'submit'; return b; }
/** A destructive button that asks once more on the button itself: first click arms it for 4 s. */
function confirmButton(text, label, fn) {
  const b = button(text, 'btn quiet small', label, () => {
    if (b.classList.contains('armed')) { clearTimeout(b._t); fn(); return; }
    b.classList.add('armed'); b.textContent = text + '?';
    b._t = setTimeout(() => { b.classList.remove('armed'); b.textContent = text; }, 4000);
  });
  return b;
}

/** Which preset the saved default is: by provider id, else an openai-compatible base URL that matches a preset (or one it probes). */
function presetIdOf(a) {
  if (a.provider === 'anthropic') return 'anthropic';
  if (a.provider !== 'openai-compatible') return presetById(a.provider) ? a.provider : CUSTOM;
  const p = S.presets.find(x => x.kind !== 'anthropic' && (x.baseUrl === a.baseUrl || (Array.isArray(x.probe) && x.probe.includes(a.baseUrl))));
  return p ? p.id : CUSTOM;
}
const labelOf = a => { const p = presetById(presetIdOf(a)); return p ? p.label : hostOf(a.baseUrl) || 'custom'; };
/** Model ids the default-model field offers: recommended first; FREE mode only free ones. */
function modelChoices(p) {
  const known = new Map(p.models.map(m => [m.id, m]));
  return [...new Set([...p.rec, ...known.keys()])].filter(id => S.settings.ai.mode === 'paid' || isFree(p, known.get(id) || { id }));
}

function showProvider(id) {
  const p = presetById(id);
  for (const n of document.querySelectorAll('[data-oc]')) n.hidden = id !== CUSTOM;
  const choices = p ? modelChoices(p) : [];
  $('model').placeholder = choices[0] || 'model id, as the provider names it';
  $('models').replaceChildren(...choices.map(m => option(m, '')));
}
/** The saved shape stays pass-3's {provider: anthropic|openai-compatible, baseUrl, model}; a preset is its base URL. */
function aiForm() {
  const id = $('provider').value, p = presetById(id), model = $('model').value.trim();
  if (!p) return { provider: 'openai-compatible', baseUrl: $('baseUrl').value.trim(), model };
  return p.kind === 'anthropic' ? { provider: 'anthropic', baseUrl: '', model } : { provider: 'openai-compatible', baseUrl: p.baseUrl, model };
}
function markDirty() {
  const a = S.settings.ai, f = aiForm();
  $('aiDirty').hidden = presetIdOf(f) === presetIdOf(a) && f.model === a.model && (f.provider === 'anthropic' || f.baseUrl === a.baseUrl);
}
function renderAi() {
  const a = S.settings.ai, cur = presetIdOf(a);
  for (const r of document.querySelectorAll('input[name=mode]')) r.checked = r.value === a.mode;
  $('modeNote').textContent = a.mode === 'free' ? 'free-tier providers and free models only · costs show $0'
    : 'any provider and model · spend counts toward your caps';
  const opts = S.presets.filter(p => allowed(p) || p.id === cur).map(p => option(p.id, p.label + (allowed(p) ? '' : ' · paid')));
  if (a.mode === 'paid' || cur === CUSTOM) opts.push(option(CUSTOM, 'custom · OpenAI-compatible'));
  $('provider').replaceChildren(...opts);
  $('provider').value = cur;
  $('baseUrl').value = cur === CUSTOM ? a.baseUrl : '';
  $('model').value = a.model;
  showProvider(cur);
  markDirty();
  renderKey();
  if (S.loadedMode !== a.mode) loadProviders(); // ai:providers lists a mode's models: fetch them again
  else if (S.provSig !== a.mode + '|' + cur + '|' + a.baseUrl) renderProviders(); // keeps open panels
}
async function setMode(m) {
  const r = await call(api.ai.mode(m));
  if (!r.ok) { fail('mode', r); renderAi(); return; }
  if (r.mode === 'free' || r.mode === 'paid') S.settings.ai = { ...S.settings.ai, mode: r.mode }; // settings:changed may come later
  say('mode', r.mode === m ? `✓ ${m} mode` : `still in ${r.mode} mode`, r.mode === m ? 'ok' : 'err');
  loadProviders();
}
function wireAi() {
  for (const r of document.querySelectorAll('input[name=mode]')) r.addEventListener('change', () => setMode(r.value));
  $('provider').addEventListener('change', () => {
    const id = $('provider').value, a = S.settings.ai, same = id === presetIdOf(a), p = presetById(id);
    $('model').value = same ? a.model : (p && modelChoices(p)[0]) || '';
    $('baseUrl').value = id === CUSTOM && same ? a.baseUrl : '';
    showProvider(id);
    markDirty();
    if (id === CUSTOM && !same) say('ai', 'enter the base URL of an OpenAI-compatible server, then save', 'note');
  });
  $('aiForm').addEventListener('input', markDirty);
  $('aiForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = aiForm(), p = presetById($('provider').value), known = p && p.models.find(m => m.id === f.model);
    if (S.settings.ai.mode === 'free' && known && !isFree(p, known)) { say('ai', `${f.model} is not free · pick a free model or switch to paid`, 'note'); return; }
    const r = await call(api.settings.set('ai', { ...f, mode: S.settings.ai.mode }));
    if (!r.ok) { fail('ai', r); return; }
    say('ai', `✓ ${labelOf(r.value)} · ${r.value.model || 'no model set yet'}`);
  });
  $('warnDays').addEventListener('change', async () => {
    const r = await call(api.ai.keyExpiry('anthropic', { warnDays: Number($('warnDays').value) })); // one global setting; any preset will do
    if (!r.ok) { fail('prov', r); loadWarnDays(); return; }
    S.warnDays = num(r.warnDays) ?? S.warnDays;
    say('prov', `✓ warned ${warnDays()} days before a key expires`);
    loadKeyStates();
  });
}
async function loadWarnDays() {
  const r = await call(api.ai.keyExpiry('anthropic'));
  if (r.ok && num(r.warnDays) != null) S.warnDays = r.warnDays;
  if (document.activeElement !== $('warnDays')) $('warnDays').value = warnDays();
}

/** The default provider's key: set / not set (the page never learns more). */
async function renderKey() {
  const a = S.settings.ai, id = presetIdOf(a), p = presetById(id);
  const local = id === CUSTOM ? isLoopback(a.baseUrl) : !!p && p.needsKey === false;
  const r = await call(api.keys.status());
  const st = $('keyState');
  st.textContent = !r.ok ? 'unavailable' : r.locked ? 'locked' : r.set ? 'set' : local ? 'not needed' : 'not set';
  st.className = 'state ' + (r.ok && (r.set || local) ? 'on' : 'off');
  $('keyFor').textContent = `for ${labelOf(a)}` + (r.ok && r.locked ? ' · the macOS Keychain did not unlock your saved keys · they are kept, and Dot tries again on the next save'
    : r.ok && !r.set && !local ? ' · add it under providers below' : '');
}

function customPreset() {
  const a = S.settings.ai;
  return { id: 'openai-compatible', label: 'custom', kind: 'openai-compatible', baseUrl: a.baseUrl, free: false,
    needsKey: !isLoopback(a.baseUrl), models: [], rec: new Set(), at: null, source: '' };
}
function renderProviders() {
  const a = S.settings.ai, cur = presetIdOf(a);
  S.provSig = a.mode + '|' + cur + '|' + a.baseUrl;
  const list = [...S.presets].sort((x, y) => (a.mode === 'free' ? allowed(y) - allowed(x) : 0));
  if (cur === CUSTOM && a.baseUrl) list.push(customPreset());
  S.chips.clear(); S.dates.clear();
  $('provList').replaceChildren(...list.map(providerRow));
  loadKeyStates();
}
function providerRow(p) {
  const d = el('details', 'prov'), body = el('div', 'pbody');
  const chip = el('span', p.needsKey === false ? 'state on' : 'state off', p.needsKey === false ? 'no key needed' : '…');
  S.chips.set(p.id, { p, chip });
  const tags = el('span', 'tags', null,
    p.free ? el('span', 'badge free', 'free tier') : null,
    !p.free && p.models.some(m => m.free === true) ? el('span', 'badge', 'free models') : null,
    allowed(p) ? null : el('span', 'badge dim', 'paid mode'));
  const host = hostOf(p.baseUrl) || (p.kind === 'anthropic' ? 'api.anthropic.com' : '');
  d.append(el('summary', null, null, el('span', 'label', p.label), tags, el('span', 'host sub mono', host), chip), body);
  const fill = () => { if (d.open && !body.childElementCount) fillProvider(p, body); };
  d.addEventListener('toggle', () => { if (d.open) S.open.add(p.id); else S.open.delete(p.id); fill(); });
  d.open = S.open.has(p.id);
  fill();
  return el('li', null, null, d);
}
function fillProvider(p, body) {
  const parts = [];
  if (p.needsKey === false) parts.push(el('p', 'sub', 'runs on this computer · no key needed'));
  else {
    // The key lives only in this field, and only until save: the page never gets it back.
    const input = el('input', 'field mono');
    input.type = 'password'; input.autocomplete = 'off'; input.spellcheck = false;
    input.placeholder = `paste your ${p.label} API key`; input.setAttribute('aria-label', `${p.label} API key`);
    const f = el('form', 'inline', null, input, submit('save'), button('clear', 'btn quiet', `Remove the stored ${p.label} key`, () => clearKey(p)));
    f.addEventListener('submit', e => { e.preventDefault(); saveKey(p, input); });
    const date = el('input', 'field mono date');
    date.type = 'date'; date.setAttribute('aria-label', `${p.label} key expiry date`);
    const known = S.keyState.get(p.id);
    date.value = known && typeof known.expires === 'string' ? known.expires : '';
    date.addEventListener('change', () => setExpiry(p, date.value));
    S.dates.set(p.id, date);
    parts.push(f, el('div', 'inline', null, el('span', 'k', 'expires'), date, el('span', 'sub', 'optional · Dot warns before it')));
    if (p.docsUrl) parts.push(el('p', 'sub keyhint', 'keys: ', el('span', 'mono', shortUrl(p.docsUrl))));
  }
  parts.push(modelsBlock(p));
  body.replaceChildren(...parts);
}
function modelsBlock(p) {
  const btn = button('refresh', 'btn small', `Refresh the ${p.label} model list and prices`, () => refreshModels(p, btn));
  const when = p.at ? `refreshed ${stamp(p.at)}` + (p.source ? ` · ${shortUrl(p.source)}` : '') : 'not fetched yet';
  const kids = [el('div', 'mhead', null, el('span', 'k', `models · ${p.models.length}`), el('span', 'sub mono', when), btn)];
  const ul = el('ul', 'models'), more = el('p', 'sub');
  let q = '';
  const draw = () => {
    const ms = p.models.filter(m => !q || m.id.toLowerCase().includes(q)).sort((x, y) => p.rec.has(y.id) - p.rec.has(x.id));
    ul.replaceChildren(...ms.slice(0, MAX_MODELS).map(m => modelRow(p, m)));
    more.textContent = ms.length > MAX_MODELS ? `${ms.length - MAX_MODELS} more · filter to find them`
      : p.models.length ? '' : S.settings.ai.mode === 'free' && p.at ? 'no free models here · paid mode lists them all' : 'refresh fetches the list from the provider';
  };
  if (p.models.length > 12) {
    const filter = el('input', 'field mono');
    filter.type = 'search'; filter.placeholder = 'filter models'; filter.setAttribute('aria-label', `Filter ${p.label} models`);
    filter.addEventListener('input', () => { q = filter.value.trim().toLowerCase(); draw(); });
    kids.push(filter);
  }
  draw();
  kids.push(ul, more);
  return el('div', 'mblock', null, ...kids);
}
function priceText(p, m) {
  if (shownFree(p, m)) return '$0';
  const i = num(m.inPrice), o = num(m.outPrice);
  return i == null && o == null ? 'no price yet' : `${per1M(i)} · ${per1M(o)}`;
}
function sourceTag(m) {
  if (!Object.hasOwn(SRC, m.priceSource)) return null;
  const t = el('span', 'src ' + m.priceSource, SRC[m.priceSource] + (m.priceSource === 'pricing-page' && typeof m.at === 'number' ? ' · ' + day(m.at) : ''));
  if (typeof m.source === 'string') t.title = m.source;
  return t;
}
function modelRow(p, m) {
  const li = el('li', 'model', null, el('span', 'mid mono', m.id), p.rec.has(m.id) ? el('span', 'badge', 'recommended') : null,
    shownFree(p, m) ? el('span', 'badge free', 'free') : null, el('span', 'price mono', priceText(p, m)), sourceTag(m));
  li.append(button('edit', 'btn quiet small', `Set the price of ${m.id} by hand`, () => openOverride(p, m, li)));
  return li;
}
/** A hand-set price or free flag: kept across refreshes until "use theirs" drops it. */
function openOverride(p, m, li) {
  if (li.querySelector('.ovr')) return;
  const free = el('input'); free.type = 'checkbox'; free.checked = m.free === true;
  const inP = numInput(m.inPrice, `${m.id} input price, dollars per million tokens`);
  const outP = numInput(m.outPrice, `${m.id} output price, dollars per million tokens`);
  const f = el('form', 'ovr', null, el('label', 'chk', null, free, el('span', null, 'free')),
    el('span', 'k', 'in $'), inP, el('span', 'k', 'out $'), outP, el('span', 'sub', 'per 1M'), submit('save', 'btn small'),
    m.priceSource === 'manual' ? button('use theirs', 'btn quiet small', `Drop your price for ${m.id}`, () => savePrice(p, m, null)) : null,
    button('cancel', 'btn quiet small', 'Cancel', () => f.remove()));
  f.addEventListener('submit', e => {
    e.preventDefault();
    const val = i => (i.value.trim() === '' ? undefined : Number(i.value));
    const price = { free: free.checked, inPrice: val(inP), outPrice: val(outP) };
    if (![price.inPrice, price.outPrice].every(n => n === undefined || (Number.isFinite(n) && n >= 0 && n <= 1000))) {
      say('prov', 'prices are dollars per million tokens, 0 to 1000', 'note'); return;
    }
    savePrice(p, m, price);
  });
  li.append(f);
  inP.focus();
}
async function savePrice(p, m, price) {
  const r = await call(api.ai.setPrice(p.id, m.id, price));
  if (!r.ok) { fail('prov', r); return; }
  say('prov', price ? `✓ ${m.id} · your price stays across refreshes` : `✓ ${m.id} · back to ${p.label}'s price`);
  loadProviders();
}
async function refreshModels(p, btn) {
  btn.disabled = true; btn.textContent = 'refreshing…';
  const r = await call(api.ai.refreshModels(p.id));
  btn.disabled = false; btn.textContent = 'refresh';
  if (!r.ok) { fail('prov', r); return; }
  if (r.lookup && !r.lookup.ok) say('prov', `${p.label} · the model list is new, but its prices were not looked up: ${r.lookup.message || r.lookup.error}`, 'note');
  else say('prov', `✓ ${p.label} · models refreshed`);
  loadProviders();
}
async function saveKey(p, input) {
  const pending = input.value;
  input.value = ''; // cleared before the call, so the page never holds the key while waiting
  if (!pending.trim()) { say('prov', 'paste a key first', 'note'); return; }
  const r = await call(api.keys.set(pending, p.id));
  if (!r.ok) { fail('prov', r); return; }
  S.rejected.delete(slotOf(p));
  say('prov', `✓ ${p.label} key saved to Keychain · fetching its models`);
  renderKey();
  loadProviders();
  // main fetches the new key's model list in the background (no pricing lookup); show it once it has landed.
  // shortcut: one delayed re-read, upgrade to a models event if slow providers make it miss
  setTimeout(() => { if (!$('provList').querySelector('input[type=password]:not(:placeholder-shown)')) loadProviders(); }, 4000); // never wipe a key being typed
}
async function clearKey(p) {
  const r = await call(api.keys.clear(p.id));
  if (!r.ok) { fail('prov', r); return; }
  say('prov', r.set && p.kind === 'anthropic' ? '✓ stored key removed · ANTHROPIC_API_KEY from the environment is still used' : `✓ ${p.label} key removed`);
  renderKey();
  loadProviders();
}
async function setExpiry(p, date) {
  const r = await call(api.ai.keyExpiry(p.id, { expires: date || '' }));
  if (!r.ok) { fail('prov', r); loadProviders(); return; }
  say('prov', date ? `✓ ${p.label} key expires ${date} · warned ${warnDays()} days before` : `✓ ${p.label} key has no expiry date`);
  loadProviders();
}
function keyChip(p, r) {
  if (!r.ok) return ['unavailable', 'off'];
  if (r.rejected || S.rejected.has(slotOf(p))) return ['rejected', 'warn'];
  if (!r.set) return ['not set', 'off'];
  const left = typeof r.expires === 'string' ? Math.ceil((Date.parse(r.expires + 'T00:00:00') - Date.now()) / DAY) : NaN;
  if (left < 0) return ['expired', 'warn'];
  if (left === 0) return ['expires today', 'warn'];
  if (left <= warnDays()) return [`expires in ${left}d`, 'warn'];
  return ['set', 'on'];
}
async function loadKeyStates() {
  await Promise.all([...S.chips].map(async ([id, { p, chip }]) => {
    if (p.needsKey === false) return;
    // ai:providers carries each preset's key state (never the key); the custom endpoint asks keys:status
    const r = typeof p.keySet === 'boolean' ? { ok: true, set: p.keySet, expires: p.expires, rejected: p.rejected } : await call(api.keys.status(id));
    S.keyState.set(id, r);
    const [text, kind] = keyChip(p, r);
    chip.textContent = text;
    chip.className = 'state ' + kind;
    const d = S.dates.get(id);
    if (d && document.activeElement !== d) d.value = r.ok && typeof r.expires === 'string' ? r.expires : '';
  }));
}
async function loadProviders() {
  const mode = S.settings.ai.mode, r = await call(api.ai.providers());
  if (r.ok) S.presets = normProviders(r);
  else fail('prov', r);
  S.loadedMode = mode;
  S.provSig = null;
  renderAi();
}

/** Save one whole setting; on failure the section goes back to what main has. */
async function save(key, value, name, okText) {
  const r = await call(api.settings.set(key, value));
  if (!r.ok) { fail(name, r); if (RENDER[key]) RENDER[key](); return r; }
  say(name, okText);
  return r;
}

// ---------- 6. spending caps ----------
const CAP_FIELDS = [['capTask', 'task'], ['capMonth', 'month'], ['capBrowser', 'browser']];
async function loadCaps() {
  const r = await call(api.usage.caps());
  if (!r.ok) { fail('caps', r); return; }
  const c = r.caps && typeof r.caps === 'object' ? r.caps : {};
  for (const [id, k] of CAP_FIELDS) if (document.activeElement !== $(id)) $(id).value = num(c[k]) ?? 0;
}
function wireCaps() {
  $('capsForm').addEventListener('submit', async e => {
    e.preventDefault();
    const caps = {};
    for (const [id, k] of CAP_FIELDS) {
      const v = $(id).value.trim() === '' ? 0 : Number($(id).value);
      if (!Number.isFinite(v) || v < 0 || v > 100000) { say('caps', 'a cap is dollars, from 0 (no cap) to 100000', 'note'); $(id).focus(); return; }
      caps[k] = Math.round(v * 100) / 100;
    }
    const r = await call(api.usage.caps(caps));
    if (!r.ok) { fail('caps', r); return; }
    const c = r.caps || caps, t = v => (num(v) ? money(v) : 'none');
    say('caps', `✓ per task ${t(c.task)} · per month ${t(c.month)} · whole browser ${t(c.browser)}`);
    loadCaps();
  });
}

// ---------- 7. plans & usage ----------
const RESETS = [['monthly', 'resets monthly'], ['weekly', 'resets weekly'], ['none', 'no reset']];
const CURRENCIES = [['EUR', 'EUR'], ['USD', 'USD']];
const FEATURES = { chat: 'chat', agent: 'agents', 'price-lookup': 'price lookups' };
const usdOf = v => (typeof v === 'number' ? v : v && typeof v.usd === 'number' ? v.usd : 0);
const kTok = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));
const tokensOf = v => (v && num(v.inTokens) != null && num(v.outTokens) != null ? `${kTok(v.inTokens)} in · ${kTok(v.outTokens)} out` : '');

async function loadPlans() {
  const r = await call(api.usage.plans());
  if (!r.ok) { fail('plans', r); return; }
  S.plans = r.plans && typeof r.plans === 'object' ? r.plans : {};
  if (document.activeElement !== $('rate')) $('rate').value = num(r.rate) ?? '';
  const rows = Object.entries(S.plans).filter(([, p]) => p && typeof p === 'object').map(([id, p]) => planRow(id, p));
  $('plans').replaceChildren(...rows);
  $('noPlans').hidden = rows.length > 0;
}
function planRow(id, p) {
  const label = (presetById(id) || {}).label || id;
  const li = el('li', 'plan', null, el('span', 'label', label),
    el('div', 'pfields', null, numInput(p.allowance, `${label} allowance`),
      select(CURRENCIES, p.currency === 'USD' ? 'USD' : 'EUR', `${label} currency`),
      select(RESETS, RESETS.some(([v]) => v === p.reset) ? p.reset : 'monthly', `${label} reset period`)),
    planMeter(p));
  li.dataset.id = id;
  return li;
}
function planMeter(p) {
  const a = num(p.allowance), left = num(p.remaining), c = p.currency;
  if (!a || left == null) return el('span', 'sub meter', a ? 'nothing spent yet' : 'no allowance');
  const used = Math.min(1, Math.max(0, (a - left) / a)), warn = typeof p.warn === 'boolean' ? p.warn : used >= (num(p.warnAt) ?? 0.8);
  const fill = el('span', 'fill');
  fill.style.width = (used * 100).toFixed(1) + '%'; // CSSOM, allowed by the CSP (no inline style attribute)
  return el('div', 'meter' + (warn ? ' warn' : ''), null, el('span', 'track', null, fill),
    el('span', 'sub mono', `${money(left, c)} left of ${money(a, c)} · ${Math.round(used * 100)}% used${warn ? ' · nearly out' : ''}`));
}
function wirePlans() {
  $('plansSave').addEventListener('click', async () => {
    const plans = {};
    for (const li of $('plans').children) {
      const [amount, cur, reset] = li.querySelectorAll('input, select'), v = Number(amount.value);
      if (amount.value.trim() === '' || !Number.isFinite(v) || v < 0 || v > 1e6) { say('plans', 'an allowance is a number, 0 or more', 'note'); amount.focus(); return; }
      plans[li.dataset.id] = { allowance: v, currency: cur.value, reset: reset.value, warnAt: num(S.plans[li.dataset.id].warnAt) ?? 0.8 };
    }
    const rate = Number($('rate').value);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 100) { say('plans', 'the rate is euros per dollar, like 0.92', 'note'); $('rate').focus(); return; }
    const r = await call(api.usage.plans(plans, rate));
    if (!r.ok) { fail('plans', r); return; }
    say('plans', '✓ plans saved');
    loadPlans();
  });
}
async function loadUsage() {
  const r = await call(api.usage.get());
  if (!r.ok) { fail('usage', r); return; }
  const top = [['today', r.today], ['this month', r.month], ['this session', r.session]].filter(([, v]) => v != null);
  $('spendTop').replaceChildren(...top.map(([k, v]) => el('div', 'stat', null, el('dt', null, k), el('dd', null, money(usdOf(v))),
    tokensOf(v) ? el('dd', 'sub', tokensOf(v)) : null)));
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const groups = [['byProvider', obj(r.byProvider), k => (presetById(k) || {}).label || k],
    ['byModel', obj(r.byModel), k => k],
    ['byFeature', { chat: 0, agent: 0, 'price-lookup': 0, ...obj(r.byFeature) }, k => FEATURES[k] || k]];
  for (const [id, data, name] of groups) {
    const rows = Object.entries(data).map(([k, v]) => [k, usdOf(v)]).sort((a, b) => b[1] - a[1]).slice(0, 12);
    $(id).replaceChildren(...(rows.length ? rows.flatMap(([k, u]) => [el('dt', null, name(k)), el('dd', null, money(u))])
      : [el('dt', null, 'nothing yet')]));
  }
}

// ---------- 8. chat · 9. ghost tabs · 10. passwords · 11. bookmarks & import · 12. outside agents ----------
const RETENTION = [['1d', '1 day'], ['7d', '7 days'], ['30d', '30 days'], ['forever', 'keep forever'], ['never', 'never save', 'chats vanish when closed']];
const SESSIONS = [['space', 'use this space\'s logins', 'ghost tabs are signed in like your tabs'], ['isolated', 'a throwaway session', 'signed out, gone when the ghost closes']];
function radios(box, name, items, onPick) {
  box.replaceChildren(...items.map(([id, label, sub]) => {
    const r = el('input'); r.type = 'radio'; r.name = name; r.value = id;
    r.addEventListener('change', () => onPick(id));
    return el('label', 'choice', null, r, el('span', 'label', label), sub ? el('span', 'sub', sub) : null);
  }));
}
const pick = (name, value) => { for (const r of document.querySelectorAll(`input[name=${name}]`)) r.checked = r.value === value; };
const renderChat = () => pick('retention', S.settings.chat.retention);
function renderGhost() {
  if (document.activeElement !== $('ghostCap')) $('ghostCap').value = S.settings.ghost.cap;
  pick('ghostSession', S.settings.ghost.session);
}
function renderVaultSetting() { $('vaultOn').checked = S.settings.vault.enabled; $('opOn').checked = S.settings.vault.onepassword; }
const renderBookmarks = () => { $('bmBar').checked = S.settings.bookmarks.bar; };

async function loadVault() {
  const r = await call(api.vault.list());
  if (!r.ok) { $('logins').replaceChildren(); $('noLogins').hidden = true; fail('vault', r); return; }
  const logins = (Array.isArray(r.logins) ? r.logins : []).filter(l => l && (typeof l.id === 'string' || typeof l.id === 'number'));
  $('logins').replaceChildren(...logins.map(loginRow));
  $('noLogins').hidden = logins.length > 0 || !!r.locked;
  if (r.locked) say('vault', 'the macOS Keychain did not unlock the vault · your logins are kept, not shown · Dot tries again on the next save', 'note');
  else if (r.reset) say('vault', 'the vault file was damaged and was set aside as vault.bin.bad · new logins save normally', 'note');
}
function loginRow(l) {
  const site = String(l.site || hostOf(l.origin) || ''), user = String(l.username || '');
  const secret = el('code', 'secret mono');
  secret.hidden = true;
  const show = button('show', 'btn quiet small', `Show the password for ${user} on ${site}`, () => reveal(l, secret, show));
  return el('li', 'login', null, el('span', 'site mono', site), el('span', 'user', user || '(no user name)'),
    typeof l.at === 'number' ? el('span', 'sub', day(l.at)) : null, secret, show,
    confirmButton('delete', `Delete the login for ${user} on ${site}`, () => deleteLogin(l, site)));
}
function hideSecret(secret, btn) { clearTimeout(secret._t); secret.textContent = ''; secret.hidden = true; btn.textContent = 'show'; }
/** Touch ID in main first; the value shows here for 30 s, never anywhere else, and is wiped when the tab hides. */
async function reveal(l, secret, btn) {
  if (!secret.hidden) { hideSecret(secret, btn); return; }
  btn.disabled = true;
  const r = await call(api.vault.reveal(l.id));
  btn.disabled = false;
  if (!r.ok || typeof r.password !== 'string') { fail('vault', r.ok ? { error: 'internal' } : r); return; }
  secret.textContent = r.password;
  secret.hidden = false;
  btn.textContent = 'hide';
  secret._t = setTimeout(() => hideSecret(secret, btn), 30000);
}
async function deleteLogin(l, site) {
  const r = await call(api.vault.delete(l.id));
  r.ok ? say('vault', `✓ deleted the login for ${site}`) : fail('vault', r);
  loadVault();
}
async function loadAgents() {
  const r = await call(api.mcp.list());
  if (!r.ok) { $('agents').replaceChildren(); $('noAgents').hidden = true; fail('agents', r); return; }
  renderAgents(r.agents);
}
function renderAgents(list) {
  const agents = (Array.isArray(list) ? list : []).filter(a => a && a.id != null);
  $('agents').replaceChildren(...agents.map(a => el('li', null, null, el('span', 'site', String(a.name || 'agent')),
    typeof a.approvedAt === 'number' ? el('span', 'sub', 'approved ' + day(a.approvedAt)) : null,
    button('revoke', 'btn quiet small', `Revoke ${a.name}`, async () => {
      const x = await call(api.mcp.revoke(a.id));
      x.ok ? say('agents', `✓ ${a.name} can no longer use Dot · it has to be approved again`) : fail('agents', x);
      loadAgents();
    }))));
  $('noAgents').hidden = agents.length > 0;
}
function wireSections() {
  radios($('retention'), 'retention', RETENTION, id => save('chat', { retention: id }, 'chat',
    id === 'never' ? '✓ chats are not saved' : id === 'forever' ? '✓ chats are kept' : `✓ chats are deleted after ${RETENTION.find(x => x[0] === id)[1]}`));
  radios($('ghostSession'), 'ghostSession', SESSIONS, id => save('ghost', { ...S.settings.ghost, session: id }, 'ghost',
    id === 'space' ? '✓ ghost tabs use this space\'s logins' : '✓ ghost tabs start signed out'));
  $('ghostCap').addEventListener('change', () => save('ghost', { ...S.settings.ghost, cap: Number($('ghostCap').value) }, 'ghost',
    `✓ at most ${$('ghostCap').value} ghost tabs per task`));
  $('vaultOn').addEventListener('change', e => save('vault', { ...S.settings.vault, enabled: e.target.checked }, 'vault',
    e.target.checked ? '✓ Dot offers to save logins' : '✓ Dot no longer offers to save logins'));
  $('opOn').addEventListener('change', e => save('vault', { ...S.settings.vault, onepassword: e.target.checked }, 'vault',
    e.target.checked ? '✓ 1Password is asked when signing in for an AI' : '✓ 1Password is not used'));
  $('bmBar').addEventListener('change', e => save('bookmarks', { bar: e.target.checked }, 'import',
    e.target.checked ? '✓ bookmarks bar on' : '✓ bookmarks bar off'));
  $('importOpen').addEventListener('click', async () => { const r = await call(api.import.open()); if (!r.ok) fail('import', r); });
}

// ---------- 13. clear browsing data ----------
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

// ---------- 14. about ----------
function renderAbout(a) {
  const rows = [['dot', a.app], ['electron', a.electron], ['chromium', a.chrome], ['node', a.node],
    ['platform', [a.platform, a.arch].filter(Boolean).join(' ')]];
  $('about').replaceChildren(...rows.filter(([, v]) => v).flatMap(([k, v]) => [el('dt', null, k), el('dd', null, String(v))]));
}

const RENDER = { search: renderSearch, downloads: renderDownloads, blocker: renderBlocker, ai: renderAi,
  chat: renderChat, ghost: renderGhost, vault: renderVaultSetting, bookmarks: renderBookmarks };

async function start() {
  if (!api) { $('settings').replaceChildren(el('p', 'empty', 'settings open only inside dot')); return; }
  const [r, pr] = await Promise.all([call(api.settings.get()), call(api.ai.providers())]);
  if (!r.ok) { $('settings').replaceChildren(el('p', 'empty', 'settings could not load')); return; }
  S.settings = r.settings;
  S.defaultsDir = typeof r.defaultsDownloadsDir === 'string' ? r.defaultsDownloadsDir : '';
  S.presets = pr.ok ? normProviders(pr) : FALLBACK();
  S.loadedMode = r.settings.ai.mode;
  // --scope user: every project folder, not only the one Claude Code was in; --name: the name the approval card shows
  $('mcpCmd').textContent = 'claude mcp add --scope user dot -- node ' + JSON.stringify(typeof r.mcpBridge === 'string' ? r.mcpBridge : 'bin/dot-mcp.js') + ' --name claude-code';
  buildEngines(); wireDownloads(); wireAi(); wireCaps(); wirePlans(); wireSections();
  wireClear(Array.isArray(r.spaces) ? r.spaces.filter(n => typeof n === 'string') : []);
  $('blockOn').addEventListener('change', e => setBlocker({ enabled: e.target.checked }, e.target.checked ? '✓ blocking ads and trackers' : '✓ blocking is off'));
  renderAbout(r.about || {});
  for (const fn of Object.values(RENDER)) fn();
  api.on('settings:changed', ({ key, value } = {}) => { if (RENDER[key]) { S.settings[key] = value; RENDER[key](); } });
  api.on('usage:update', () => loadUsage());
  api.on('key:expiring', () => loadProviders());
  api.on('mcp:update', d => renderAgents(d && d.agents));
  api.on('key:rejected', ({ slot, host, message, cleared } = {}) => {
    if (cleared) { S.rejected.delete(slot); return loadProviders(); } // the key worked again
    if (typeof slot === 'string') S.rejected.add(slot);
    say('prov', `${host || 'a provider'} rejected its key${message ? ' · ' + message : ''} · paste a new one`, 'err');
    loadProviders();
  });
  loadPerms(); loadWarnDays(); loadCaps(); loadPlans(); loadUsage(); loadVault(); loadAgents();
  // things change in the bar while this tab is hidden: refresh when it comes back; a revealed password never outlives a hide
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { loadVault(); return; }
    loadPerms(); loadProviders(); loadUsage(); loadPlans(); loadAgents();
  });
  const section = $('s-' + location.hash.slice(1)); // dot://settings#usage etc.
  if (section && location.hash) section.scrollIntoView();
}

start();
