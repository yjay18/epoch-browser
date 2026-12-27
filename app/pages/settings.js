// epoch://settings. Talks to main only through window.epochInternal (preload-internal.js); main checks the sender too.
// Area: shell-ipc. Contract: ../ARCHITECTURE.md 14.7, 16.8, 17.10 and 25.9. textContent only: nothing here is
// ever parsed as HTML. Everything on this page is the sender window's profile; main never lets it reach another one.
'use strict';
const sentence=window.EpochCopy?.sentence||(text=>text);

const api = window.epochInternal;
const windows = api.platform === 'win32';
if (windows) {
  document.documentElement.classList.add('windows');
  document.querySelector('#lookMode option[value="system"]').textContent = 'Match Windows';
  document.querySelector('#lookAuto option[value="system"]').textContent = 'With Windows';
  document.getElementById('delYes').textContent = 'Move to Recycle Bin';
}
document.getElementById('takeTour').onclick = () => api.tour();
document.getElementById('privacyStatement').onclick = () => api.settings.publicDoc('privacy');
document.getElementById('credits').onclick = () => api.settings.publicDoc('credits');
const $ = id => document.getElementById(id);
// last known state from main; the Maps/Sets belong to the providers list (open panels, key chips, expiry fields, rejected slots)
const S = { settings: null, defaultsDir: '', pendingCustom: false, presets: [], plans: {}, provSig: null, loadedMode: null, warnDays: null,
  open: new Set(), chips: new Map(), dates: new Map(), keyState: new Map(), rejected: new Set(), scopes: new Map(),
  // pass 4.5: profiles (ProfileView[]), the row being edited / deleted, this profile's spaces, the start page's {prefs, options, showInBar}
  profiles: [], me: null, palette: null, editing: null, deleting: null, spaces: [], space: null, renaming: null, sp: null };

const ENGINES = [
  ['duckduckgo', 'DuckDuckGo', 'duckduckgo.com'],
  ['google', 'Google', 'google.com'],
  ['brave', 'Brave', 'search.brave.com'],
  ['kagi', 'Kagi', 'kagi.com'],
  ['custom', 'Custom', 'Your own URL']
];
const PERM_NAMES = { camera: 'camera', microphone: 'microphone', geolocation: 'location', notifications: 'notifications',
  'clipboard-read': 'clipboard', midi: 'MIDI', 'display-capture': 'screen' };
const ERRORS = { forbidden: 'Not allowed here', internal: 'Something went wrong', 'not-found': 'That is gone',
  'no-keychain': windows ? 'Windows could not protect your saved keys' : 'The macOS Keychain is not available', busy: 'A folder picker is already open', 'bad-input': 'That did not work',
  cancelled: 'cancelled', 'not-approved': 'Not approved', expired: 'That key has expired', quota: 'Over the provider\'s limit', paused: 'Paused at a cap',
  locked: 'Locked · nothing changed', 'no-touch-id': windows ? 'Unavailable on Windows' : 'This Mac cannot ask for Touch ID', 'no-window': 'That profile has no window open' };

/** <tag class>text</tag>, children appended. Text always goes in as textContent. */
function el(tag, cls, text, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  for (const k of kids) if (k) e.append(k);
  return e;
}
function button(text, cls, label, onClick) {
  const b = el('button', cls, sentence(text));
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
  p.textContent = sentence(text || '');
  p.className = 'status ' + kind;
  if (kind === 'ok' && text) timers[name] = setTimeout(() => { p.textContent = ''; }, 5000);
}
const fail = (name, r) => say(name, (r && (r.message || ERRORS[r.error] || r.error)) || 'Something went wrong', 'err');
const call = async p => { try { return await p; } catch { return { ok: false, error: 'internal' }; } }; // an invoke never rejects in practice

// ---------- 1. profiles · this profile's spaces ----------
// mirrors profiles.PALETTE (profiles.js); a palette sent with profiles:list wins
const PALETTE = ['#ff6a2b', '#5aa9e6', '#7bc47f', '#c792ea', '#e6c35a', '#e06c75', '#ecebe6'];
const COLOURS = { '#ff6a2b': 'orange', '#5aa9e6': 'blue', '#7bc47f': 'green', '#c792ea': 'violet', '#e6c35a': 'yellow', '#e06c75': 'red', '#ecebe6': 'white' };
const HEX = /^#[0-9a-f]{3,8}$/i;
const colourName = c => COLOURS[String(c).toLowerCase()] || String(c);
const palette = () => S.palette || PALETTE;
/** Colour a dot or swatch through a CSS variable (CSSOM, allowed by the CSP); only a checked hex colour gets in. */
function paint(node, c) { if (HEX.test(c)) node.style.setProperty('--c', c); return node; }
// 1–max characters, no control characters (main checks again)
const nameOk = (n, max) => n.length >= 1 && n.length <= max && !/[\u0000-\u001f\u007f]/.test(n);
/** A radio group of colour swatches; the current pick is the checked radio. */
function swatches(box, name, value, colours, label) {
  box.replaceChildren(...colours.filter(c => HEX.test(c)).map(c => {
    const r = paint(el('input', 'sw'), c);
    r.type = 'radio'; r.name = name; r.value = c; r.checked = c === value;
    r.setAttribute('aria-label', label(c));
    return r;
  }));
  return box;
}
const picked = box => { const r = box.querySelector('input:checked'); return r ? r.value : ''; };
const nextColour = () => palette().find(c => !S.profiles.some(p => p.color === c)) || palette()[S.profiles.length % palette().length];
function newColours() { swatches($('newColor'), 'newColor', nextColour(), palette(), c => 'Colour ' + colourName(c)); }

async function loadProfiles() {
  const r = await call(api.profiles.list());
  r.ok ? setProfiles(r) : fail('profiles', r);
}
/** profiles:list and profiles:update share one shape: {current, profiles: ProfileView[]} (current: true marks this window's). */
function setProfiles(d) {
  if (!d || !Array.isArray(d.profiles)) return;
  // Broadcasts contain only profile state. A fresh Settings read supplies
  // device availability without asking to confirm anything.
  if (typeof d.canLock === 'boolean') S.canLock = !windows && d.canLock;
  S.profiles = d.profiles.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string');
  if (Array.isArray(d.palette) && d.palette.some(c => HEX.test(c))) S.palette = d.palette.filter(c => HEX.test(c));
  S.me = S.profiles.find(p => p.current) || S.profiles.find(p => p.id === d.current) || S.me;
  if (S.editing && !S.profiles.some(p => p.id === S.editing)) S.editing = null;
  if (S.deleting && !S.profiles.some(p => p.id === S.deleting)) closeDelete(false);
  renderProfiles(); renderLinks();
  if (!$('newName').value && !$('newProfile').contains(document.activeElement)) newColours(); // the next unused colour, unless one is being picked
  loadUsage(); // byProfile names
}
function renderProfiles() {
  const me = S.me;
  $('who').hidden = !me;
  if (me) { paint($('who'), me.color); $('whoName').textContent = me.name; $('who').title = 'This window\'s profile'; }
  if (S.editing && document.activeElement && document.activeElement.closest('#profiles .edit')) return; // never rebuild a name being typed
  $('profiles').replaceChildren(...S.profiles.map(profileRow));
  window.EpochPageMotion?.rows($('profiles'));
}
function profileRow(p) {
  const li = el('li', 'profile');
  li.dataset.id = p.id;
  if (S.editing === p.id) { li.append(editProfile(p)); return li; }
  const lock = el('input', 'switch');
  lock.type = 'checkbox'; lock.checked = p.locked === true;
  lock.setAttribute('role', 'switch'); lock.setAttribute('aria-label', `Lock the ${p.name} profile with Touch ID`);
  lock.addEventListener('change', () => setLock(p, lock));
  const del = button('Delete…', 'btn quiet small', `Delete the ${p.name} profile`, () => askDelete(p));
  if (S.profiles.length <= 1) { del.disabled = true; del.title = 'The last profile cannot be deleted'; }
  li.append(...[paint(el('span', 'pdot'), p.color), el('span', 'label', p.name),
    el('span', 'tags', null, p.current ? el('span', 'badge on', 'This window') : p.open ? el('span', 'badge', 'Open') : null,
      p.locked ? el('span', 'badge', 'Locked') : null),
    p.current ? null : button(p.open ? 'Switch' : 'Open', 'btn small', p.open ? `Switch to the ${p.name} window` : `Open the ${p.name} profile in its own window`, () => openProfile(p)),
    button('Edit', 'btn quiet small', `Rename or recolour the ${p.name} profile`, () => {
      S.editing = p.id; renderProfiles();
      const f = $('profiles').querySelector('.edit input[type=text]'); if (f) { f.focus(); f.select(); }
    }),
    S.canLock ? el('label', 'lockrow', null, el('span', 'sub', 'Lock'), lock) : null, del].filter(Boolean)); // append() would print a null
  return li;
}
function editProfile(p) {
  const name = el('input', 'field');
  name.type = 'text'; name.maxLength = 32; name.value = p.name; name.autocomplete = 'off'; name.spellcheck = false;
  name.setAttribute('aria-label', `New name for the ${p.name} profile`);
  const colours = el('div', 'swatches');
  colours.setAttribute('role', 'radiogroup'); colours.setAttribute('aria-label', `Colour of the ${p.name} profile`);
  swatches(colours, 'edit-' + p.id, p.color, palette(), c => 'Colour ' + colourName(c));
  const cancel = () => { S.editing = null; renderProfiles(); };
  const f = el('form', 'inline wrap edit', null, name, colours, submit('Save', 'btn small'), button('Cancel', 'btn quiet small', 'Cancel the rename', cancel));
  f.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } });
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const n = name.value.trim(), c = picked(colours), next = {};
    if (!nameOk(n, 32)) { say('profiles', 'A profile name is 1 to 32 characters', 'note'); name.focus(); return; }
    if (n !== p.name) next.name = n;
    if (c && c !== p.color) next.color = c;
    if (!Object.keys(next).length) { cancel(); return; }
    const r = await call(api.profiles.update(p.id, next));
    if (!r.ok) { fail('profiles', r); return; }
    S.editing = null;
    say('profiles', `✓ ${(r.profile && r.profile.name) || n}${next.color ? ' · ' + colourName(next.color) : ''}`);
    loadProfiles();
  });
  return f;
}
async function setLock(p, input) {
  const on = input.checked;
  input.disabled = true; // Touch ID asks first; one question at a time
  const r = await call(api.profiles.update(p.id, { locked: on }));
  input.disabled = false;
  if (!r.ok) { input.checked = !on; fail('profiles', r); return; }
  say('profiles', on ? `✓ ${p.name} asks for Touch ID when its window opens` : `✓ ${p.name} opens without Touch ID`);
  loadProfiles();
}
async function openProfile(p) {
  const r = await call(api.profiles.open(p.id));
  r.ok ? say('profiles', `✓ ${p.name} is in its own window`) : fail('profiles', r);
  loadProfiles();
}
function askDelete(p) {
  S.deleting = p.id;
  $('delWhat').textContent = `Move the “${p.name}” profile to the ${windows ? 'Recycle Bin' : 'Trash'}?`;
  $('delSub').textContent = 'Its tabs, spaces, history, bookmarks, passwords, chats, settings and cookies go to the ' + (windows ? 'Recycle Bin' : 'macOS Trash')
    + (p.id === 'default' ? ', with the backup Epoch kept of your older data when it updated' : '')
    + (p.current ? ' · this window closes' : p.open ? ' · its window closes' : '') + ' · the shared AI keys and the downloads folder stay';
  $('delConfirm').hidden = false;
  $('delNo').focus(); // the safe choice has focus
}
function closeDelete(focus) {
  const id = S.deleting;
  S.deleting = null;
  $('delConfirm').hidden = true;
  const b = focus && id && $('profiles').querySelector(`li[data-id="${CSS.escape(id)}"] button:last-child`);
  if (b) b.focus();
}
function wireProfiles() {
  $('newProfile').addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('newName').value.trim(), color = picked($('newColor'));
    if (name && !nameOk(name, 32)) { say('profiles', 'A profile name is 1 to 32 characters', 'note'); $('newName').focus(); return; }
    const r = await call(api.profiles.create({ name: name || undefined, color: color || undefined })); // no name: main picks "profile <n>"
    if (!r.ok) { fail('profiles', r); return; }
    $('newName').value = '';
    say('profiles', `✓ created ${name || 'a new profile'} · open it from its row`);
    await loadProfiles();
    newColours();
  });
  $('delNo').addEventListener('click', () => closeDelete(true));
  $('delYes').addEventListener('click', async () => {
    const p = S.profiles.find(x => x.id === S.deleting);
    closeDelete(false);
    if (!p) return;
    const r = await call(api.profiles.remove(p.id));
    r.ok ? say('profiles', `✓ “${p.name}” is in the ${windows ? 'Recycle Bin' : 'Trash'}`) : fail('profiles', r);
    loadProfiles();
  });
  $('newSpace').addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('newSpaceName').value.trim();
    if (!nameOk(name, 24)) { say('spaces', 'A space name is 1 to 24 characters', 'note'); $('newSpaceName').focus(); return; }
    const r = await call(api.spaces.create(name));
    if (!r.ok) { fail('spaces', r); return; }
    $('newSpaceName').value = '';
    say('spaces', `✓ added ${name} · /space in the bar switches to it`);
    loadSpaces();
  });
}

/** settings:get's spaces (pass 4: names; 4.5: {name: id, label}) and spaces:list's ({name: id, label, tabs}) -> {id, label, tabs}. */
function normSpaces(list) {
  return (Array.isArray(list) ? list : []).map(x => (typeof x === 'string' ? { name: x } : x))
    .filter(x => x && typeof x.name === 'string' && x.name)
    .map(x => ({ id: x.name, label: typeof x.label === 'string' && x.label ? x.label : x.name, tabs: num(x.tabs) }));
}
async function loadSpaces() {
  const r = await call(api.spaces.list());
  if (!r.ok) { fail('spaces', r); return; }
  S.spaces = normSpaces(r.spaces);
  S.space = typeof r.current === 'string' ? r.current : null;
  renderSpaces(); renderLinks();
}
function renderSpaces() {
  $('whoSpaces').textContent = S.spaces.length + (S.spaces.length === 1 ? ' space' : ' spaces');
  if (!(S.renaming && document.activeElement && document.activeElement.closest('#spaces form'))) $('spaces').replaceChildren(...S.spaces.map(spaceRow));
  fillClearSpaces();
}
function spaceRow(sp) {
  const li = el('li', 'space');
  li.dataset.id = sp.id;
  if (S.renaming === sp.id) {
    const input = el('input', 'field');
    input.type = 'text'; input.maxLength = 24; input.value = sp.label; input.autocomplete = 'off'; input.spellcheck = false;
    input.setAttribute('aria-label', `New name for the ${sp.label} space`);
    const cancel = () => { S.renaming = null; renderSpaces(); };
    const f = el('form', 'inline edit', null, input, submit('Save', 'btn small'), button('Cancel', 'btn quiet small', 'Cancel the rename', cancel));
    f.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } });
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const label = input.value.trim();
      if (!nameOk(label, 24)) { say('spaces', 'A space name is 1 to 24 characters', 'note'); input.focus(); return; }
      const r = await call(api.spaces.rename(sp.id, label));
      if (!r.ok) { fail('spaces', r); return; }
      S.renaming = null;
      say('spaces', `✓ ${sp.label} is now ${label}`);
      loadSpaces();
    });
    li.append(f);
    return li;
  }
  li.append(el('span', 'label', sp.label), el('span', 'tags', null, sp.id === S.space ? el('span', 'badge on', 'Current') : null,
    sp.tabs != null ? el('span', 'sub mono', `${sp.tabs} tab${sp.tabs === 1 ? '' : 's'}`) : null),
    button('Rename', 'btn quiet small', `Rename the ${sp.label} space`, () => {
      S.renaming = sp.id; renderSpaces();
      const i = $('spaces').querySelector('form input'); if (i) { i.focus(); i.select(); }
    }));
  return li;
}

// ---------- 2. search engine ----------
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
  if (S.pendingCustom) { renderSearch(); $('customUrl').focus(); say('search', 'Enter a URL with %s where the words go, then save', 'note'); return; }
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

// ---------- 3. start page (the first command source, 17.8) ----------
// Every value goes to main, which checks it against the options it read from a home tab; nothing here runs on the page.
const SP_LABEL = { time: 'Time', weather: 'Weather', car: 'Car', pull: 'Cursor', speed: 'Speed', depth: 'Depth', dot: 'Dot size',
  force: 'Replay drive', accent: 'accent' };
const SP_SELECTS = [['spTime', 'time'], ['spWeather', 'weather'], ['spCar', 'car'], ['spPull', 'pull']];
const SP_RANGES = [['spSpeed', 'speed'], ['spDepth', 'depth'], ['spDot', 'dot']];
const SP_FORCE = [['', 'Page default'], ['on', 'On'], ['off', 'Off']];
const SP_SOURCE = 'start-page';
/** an options list: strings, or {value|id, label} */
const optList = a => (Array.isArray(a) ? a : []).map(x => (typeof x === 'string' ? [x, x]
  : x && typeof (x.value ?? x.id) === 'string' ? [x.value ?? x.id, typeof x.label === 'string' ? x.label : x.value ?? x.id] : null)).filter(Boolean);
const rangeOf = o => (o && [o.min, o.max, o.step].every(v => num(v) != null) && o.min < o.max && o.step > 0 ? o : null);
const times = v => (num(v) == null ? 'Page default' : Number(v.toFixed(2)) + '×');
const spShown = (key, v) => (v == null ? 'The page\'s own' : key === 'force' ? (v ? 'On' : 'Off') : num(v) != null ? times(v) : key === 'accent' ? colourName(v) : String(v));

async function loadStartPage() {
  const [r, src] = await Promise.all([call(api.startPage.get()), call(api.sources.list())]);
  const fromSources = src.ok && Array.isArray(src.sources) ? src.sources.find(x => x && x.id === SP_SOURCE) : null;
  S.sp = { prefs: r.ok && r.prefs && typeof r.prefs === 'object' ? r.prefs : {}, options: r.ok && r.options && typeof r.options === 'object' ? r.options : null,
    showInBar: fromSources ? fromSources.showInBar === true : r.ok && r.showInBar === true, error: r.ok ? null : r };
  renderStartPage();
}
function renderStartPage() {
  const d = S.sp || { prefs: {}, options: null, showInBar: false }, o = d.options, prefs = d.prefs;
  $('spShow').checked = d.showInBar;
  for (const [id, key] of SP_SELECTS) {
    const sel = $(id), items = optList(o && o[key]), cur = prefs[key];
    if (typeof cur === 'string' && !items.some(([v]) => v === cur)) items.push([cur, cur]);
    if (document.activeElement !== sel) {
      sel.replaceChildren(option('', 'Page default'), ...items.map(([v, t]) => option(v, sentence(t))));
      sel.value = typeof cur === 'string' ? cur : '';
    }
    sel.disabled = !o;
  }
  $('spForce').replaceChildren(...SP_FORCE.map(([v, t]) => option(v, t)));
  $('spForce').value = prefs.force === true ? 'on' : prefs.force === false ? 'off' : '';
  $('spForce').disabled = !o;
  for (const [id, key] of SP_RANGES) {
    const r = $(id), lim = rangeOf(o && o[key]);
    r.disabled = !lim;
    if (lim) { r.min = lim.min; r.max = lim.max; r.step = lim.step; }
    if (document.activeElement !== r) r.value = num(prefs[key]) ?? (lim ? key === 'speed' ? Math.min(lim.max, 2.5) : Math.min(lim.max, Math.max(lim.min, 1)) : 1); // unset speed runs at Epoch's 2.5× (start-page.js SPEED)
    $(id + 'V').textContent = times(prefs[key]);
    r.parentElement.querySelector('button').disabled = !lim || num(prefs[key]) == null;
  }
  const accents = ((o && Array.isArray(o.accents)) ? o.accents : []).filter(c => typeof c === 'string' && HEX.test(c));
  if (!$('spAccent').contains(document.activeElement)) renderAccents(accents, prefs.accent, !o);
  $('spNote').textContent = d.error || o ? '' : 'Open a home tab to load controls';
  if (d.error) fail('startpage', d.error);
}
function renderAccents(accents, cur, off) {
  swatches($('spAccent'), 'spAccent', cur, accents, c => 'Accent ' + colourName(c));
  const def = el('input', 'sw none');
  def.type = 'radio'; def.name = 'spAccent'; def.value = ''; def.checked = !accents.includes(cur);
  def.setAttribute('aria-label', 'The page\'s own accent');
  $('spAccent').prepend(def);
  for (const r of $('spAccent').querySelectorAll('input')) r.disabled = off;
}
async function setStartPage(key, value) {
  const r = await call(api.startPage.set(key, value));
  if (!r.ok) { fail('startpage', r); renderStartPage(); return; }
  if (S.sp && r.prefs && typeof r.prefs === 'object') S.sp.prefs = r.prefs;
  renderStartPage();
  say('startpage', `✓ ${SP_LABEL[key]} · ${spShown(key, value)}`);
}
function wireStartPage() {
  for (const [id, key] of SP_SELECTS) $(id).addEventListener('change', () => setStartPage(key, $(id).value || null));
  $('spForce').addEventListener('change', () => { const v = $('spForce').value; setStartPage('force', v === 'on' ? true : v === 'off' ? false : null); });
  for (const [id, key] of SP_RANGES) {
    const r = $(id);
    r.setAttribute('aria-label', SP_LABEL[key]);
    r.addEventListener('input', () => { $(id + 'V').textContent = times(Number(r.value)); }); // shown while dragging, saved on release
    r.addEventListener('change', () => setStartPage(key, Number(r.value)));
    r.parentElement.append(button('Reset', 'btn quiet small', `Use the page's own ${SP_LABEL[key]}`, () => setStartPage(key, null)));
  }
  $('spAccent').addEventListener('change', e => { if (e.target.name === 'spAccent') setStartPage('accent', e.target.value || null); });
  $('spShow').addEventListener('change', async e => {
    const on = e.target.checked, r = await call(api.sources.set(SP_SOURCE, on));
    if (!r.ok) { e.target.checked = !on; fail('startpage', r); return; }
    setSourceState(r.sources);
    say('startpage', on ? '✓ /time, /weather, /car and /pull run from the bar too' : '✓ start-page commands stay on the start page');
  });
}
/** sources:set's result and the sources:update event: [{id, showInBar}] */
function setSourceState(list) {
  const s = Array.isArray(list) ? list.find(x => x && x.id === SP_SOURCE) : null;
  if (!s) return;
  if (S.sp) S.sp.showInBar = s.showInBar === true;
  $('spShow').checked = s.showInBar === true;
}

// The start page's weather: on or off, the city (blank = the time zone's own) and units. Off means no request at all.
function renderWeather() {
  const w = S.settings.weather || { show: true, city: '', units: '' };
  $('wxShow').checked = w.show !== false;
  if (document.activeElement !== $('wxCity')) $('wxCity').value = w.city || '';
  $('wxUnits').value = w.units || '';
  for (const id of ['wxCity', 'wxUnits', 'wxFind']) $(id).disabled = w.show === false;
}
async function loadWeather(fresh = false) {
  const r = await call(api.weather.get(fresh));
  if (!r.ok) return;
  const pl = r.place || {}, v = r.weather;
  $('wxCity').placeholder = pl.auto && pl.city ? pl.city + ' · from the time zone' : 'City';
  $('wxNow').textContent = !r.settings.show ? 'Off · no requests' : !pl.city ? 'Type a city' : v && typeof v.temp === 'number' ? `${pl.city} · ${v.temp}°${v.unit} · ${v.condition}` : `${pl.city} · —`;
}
function wireWeather() {
  const set = async (patch, text) => { const r = await save('weather', { ...S.settings.weather, ...patch }, 'startpage', text); if (r.ok) { S.settings.weather = r.value; renderWeather(); loadWeather(true); } };
  $('wxShow').addEventListener('change', e => set({ show: e.target.checked }, e.target.checked ? '✓ weather on' : '✓ weather off · no requests'));
  $('wxUnits').addEventListener('change', e => set({ units: e.target.value }, '✓ units · ' + (e.target.value ? '°' + e.target.value.toUpperCase() : 'automatic')));
  $('wxForm').addEventListener('submit', async e => {
    e.preventDefault(); const city = $('wxCity').value.trim(); $('wxFind').disabled = true;
    const r = await call(api.weather.find(city)); $('wxFind').disabled = false;
    if (!r.ok) { fail('startpage', r); return; }
    S.settings.weather = r.settings; renderWeather(); loadWeather();
    say('startpage', city ? `✓ ${r.place.city}${r.place.country ? ', ' + r.place.country : ''}` : '✓ city from the time zone');
  });
}

// ---------- 4. downloads ----------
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
    if (r.ok) say('downloads', '✓ downloads go to ' + r.dir.split(/[/\\]/).filter(Boolean).pop());
    else if (r.error !== 'cancelled') fail('downloads', r);
  });
  $('dlReset').addEventListener('click', async () => {
    const r = await call(api.settings.set('downloads', { dir: '' }));
    r.ok ? say('downloads', '✓ downloads go to the Downloads folder') : fail('downloads', r);
  });
}

// ---------- 4b. browsing (pass D1): picture in picture, spelling ----------
function renderBrowsing() {
  $('fadeSleepingTabs').checked = S.settings.fadeSleepingTabs === true;
  $('archiveHours').value = String(S.settings.navigation.archiveHours);
  $('swipePages').checked = S.settings.navigation.swipe;
  $('pipAuto').checked = (S.settings.pip || {}).auto !== false;   // both default on (settings-store)
  $('spellOn').checked = (S.settings.spellcheck || {}).enabled !== false;
}
function wireBrowsing() {
  $('fadeSleepingTabs').onchange = e => save('fadeSleepingTabs', e.target.checked, 'browsing', 'Saved');
  $('fadeSleepingTabs').onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault(); $('h-browsing').querySelector('button').focus(); }
    else if (['Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      if (e.key === 'Enter' || e.target.checked !== ['ArrowRight', 'ArrowUp'].includes(e.key)) e.target.click();
    }
  };
  $('archiveHours').onchange = e => save('navigation', { ...S.settings.navigation, archiveHours: Number(e.target.value) }, 'browsing', 'Saved');
  $('swipePages').onchange = e => save('navigation', { ...S.settings.navigation, swipe: e.target.checked }, 'browsing', 'Saved');
  $('pipAuto').addEventListener('change', e => save('pip', { auto: e.target.checked }, 'browsing',
    e.target.checked ? '✓ playing videos pop out when you switch tabs' : '✓ videos stay in their tab'));
  $('spellOn').addEventListener('change', e => save('spellcheck', { enabled: e.target.checked }, 'browsing',
    e.target.checked ? '✓ spelling is checked in web forms' : '✓ spelling is not checked'));
}

// ---------- 5. blocking ----------
function renderSafe() { $('safeOn').checked = S.settings.safeBrowsing.enabled; loadSafe(); }
async function loadSafe() {
  const r = await call(api.safeBrowsing.status());
  if (r.ok) $('safeLists').replaceChildren(...r.lists.map(l => el('li', null, null, el('span', 'site', l.name), el('span', 'sub mono', l.at ? 'Updated ' + stamp(l.at) : 'Not updated'))));
}
async function loadSafeKey() {
  const r = await call(api.keys.status('google-safe-browsing'));
  $('safeKeyState').textContent = r.ok && r.set ? 'Set' : 'Not set';
}
function wireSafe() {
  $('safeOn').addEventListener('change', async e => {
    const r = await call(api.settings.set('safeBrowsing', { enabled: e.target.checked }));
    if (!r.ok) fail('safe', r);
    else S.settings.safeBrowsing = r.value;
    renderSafe();
  });
  $('safeKeyForm').addEventListener('submit', async e => {
    e.preventDefault();
    const key = $('safeKeyInput').value; $('safeKeyInput').value = '';
    const r = await call(api.keys.set(key, 'google-safe-browsing'));
    r.ok ? say('safeKey', 'Key saved') : fail('safeKey', r); loadSafeKey(); loadSafe();
  });
  $('safeKeyClear').addEventListener('click', async () => {
    const r = await call(api.keys.clear('google-safe-browsing'));
    r.ok ? say('safeKey', 'Key removed') : fail('safeKey', r); loadSafeKey(); loadSafe();
  });
  $('safeKeyInput').addEventListener('blur', () => { if (!document.hasFocus()) $('safeKeyInput').value = ''; });
  const timer = setInterval(() => { if (!document.hidden) loadSafe(); }, 30000);
  window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
  loadSafeKey();
}

async function setBlocker(next, okText) {
  const r = await call(api.settings.set('blocker', { ...S.settings.blocker, ...next }));
  if (!r.ok) { fail('blocking', r); renderBlocker(); return; }
  say('blocking', okText);
}
function renderBlocker() {
  const b = S.settings.blocker, aiOn = !!(b.enabled && b.aiMarked), aiSites = Array.isArray(b.aiSites) ? b.aiSites : [];
  $('blockOn').checked = b.enabled;
  $('annoyancesOn').checked = b.enabled && b.annoyances;
  $('annoyancesOn').disabled = !b.enabled;
  $('aiMarkedOn').checked = aiOn;
  $('aiMarkedOn').disabled = !b.enabled;
  $('aiSitesHeading').hidden = !aiOn;
  $('aiSites').hidden = !aiOn;
  $('aiSites').replaceChildren(...aiSites.map(site => el('li', null, null, el('span', 'site mono', site),
    button('Remove', 'btn quiet small', 'Remove ' + site + ' from AI sites',
      () => setBlocker({ aiSites: (S.settings.blocker.aiSites || []).filter(x => x !== site) }, `✓ removed ${site}`)))));
  $('noAiSites').hidden = !aiOn || aiSites.length > 0;
  $('exceptions').replaceChildren(...b.exceptions.map(site => el('li', null, null, el('span', 'site mono', site),
    button('Remove', 'btn quiet small', 'Block on ' + site + ' again',
      () => setBlocker({ exceptions: S.settings.blocker.exceptions.filter(x => x !== site) }, `✓ blocking on ${site} again`)))));
  $('noExceptions').hidden = b.exceptions.length > 0;
}
// pass D1 (25.8): the filter lists Epoch blocks with, and a manual update (main fetches; the page only hears names and counts)
const dateOf = v => { const d = new Date(typeof v === 'number' ? v : Date.parse(v)); return v != null && !isNaN(d) ? day(d.getTime()) : ''; };
const rulesText = n => (num(n) != null ? n.toLocaleString() + ' rules' : '');
async function loadLists() {
  const r = await call(api.blocker.status());
  if (!r.ok) { $('filterLists').replaceChildren(); $('listsWhen').textContent = ''; return; }
  const lists = (Array.isArray(r.lists) ? r.lists : []).filter(l => l && typeof l.name === 'string');
  $('filterLists').replaceChildren(...lists.map(l => el('li', null, null, el('span', 'site', l.name), el('span', 'sub mono', rulesText(l.rules)))));
  const when = dateOf(r.updatedAt);
  $('listsWhen').textContent = [when ? 'updated ' + when : '', lists.length > 1 ? rulesText(r.rules) : ''].filter(Boolean).join(' · ');
}
async function updateLists() {
  const b = $('listsUpdate');
  b.disabled = true; b.textContent = 'Updating…';
  const r = await call(api.blocker.update());
  b.disabled = false; b.textContent = 'Update now';
  if (r.ok) say('blocking', '✓ filter lists updated');
  else if (r.error === 'busy') say('blocking', 'An update is already running', 'note');
  else fail('blocking', r);
  loadLists();
}

// ---------- 6. site permissions ----------
async function loadPerms() {
  loadSiteStyles();
  const r = await call(api.permissions.list());
  if (!r.ok) { $('perms').replaceChildren(); $('noPerms').hidden = true; fail('permissions', r); return; }
  const origins = r.origins && typeof r.origins === 'object' ? r.origins : {};
  const pending = new Set(r.pending || []);
  const rows = [...new Set([...Object.keys(origins), ...pending])].sort().map(origin => {
    const decisions = Object.entries(origins[origin] || {}).filter(([, v]) => v === 'allow' || v === 'deny');
    if (!decisions.length && !pending.has(origin)) return null;
    const chips = el('div', 'chips', null, ...decisions.map(([perm, v]) => {
      const name = PERM_NAMES[perm] || perm;
      return el('span', 'chip ' + v, null, el('span', null, name), el('span', 'v', v === 'allow' ? 'Allowed' : 'Blocked'),
        button('×', 'x', `Forget ${name} for ${origin}`, () => revoke(origin, perm, name)));
    }));
    if (pending.has(origin)) chips.prepend(el('span', 'perm-pending', 'Unsaved · Applies until Epoch quits'));
    return el('li', 'perm', null, el('span', 'origin mono', origin), chips,
      pending.has(origin) && button('Retry save', 'btn small', 'Retry permission changes for ' + origin, async event => {
        event.currentTarget.disabled = true;
        const saved = await call(api.permissions.retry(origin));
        saved.ok ? say('permissions', 'Permission changes saved') : fail('permissions', saved);
        await loadPerms();
      }),
      decisions.length && button('Revoke all', 'btn quiet small', 'Forget every decision for ' + origin, () => revoke(origin, undefined, 'everything')));
  }).filter(Boolean);
  $('perms').replaceChildren(...rows);
  $('noPerms').hidden = rows.length > 0;
}
async function loadSiteStyles() {
  const r = await call(api.siteStyles.list()); if (!r.ok) return;
  const edit = async (host, op) => { const result = await call(api.siteStyles.edit(host, op)); if (!result.ok) fail('permissions', result); loadSiteStyles(); };
  $('siteStyles').replaceChildren(...r.styles.map(s => el('li', null, null, el('span', 'site mono', s.host),
    button(s.enabled ? 'On' : 'Off', 'btn quiet small', 'Toggle site style on ' + s.host, () => edit(s.host, s.enabled ? 'off' : 'on')),
    button('Remove', 'btn quiet small', 'Remove site style on ' + s.host, () => edit(s.host, 'remove')))));
  $('noSiteStyles').hidden = r.styles.length > 0;
}
async function revoke(origin, perm, name) {
  const r = await call(api.permissions.revoke(origin, perm));
  r.ok ? say('permissions', `✓ ${hostOf(origin) || origin} will ask again for ${name}`) : fail('permissions', r);
  loadPerms();
}

// ---------- 7. ai: mode, default model, providers (keys and their scope, expiry, models, prices) ----------
// Everything here comes from main as data and goes into the page as textContent. A key goes in once and never comes back.
const CUSTOM = 'custom';

/** ai:providers -> presets, each with its cached models [{id, free, inPrice, outPrice, priceSource, source?, at?}], at, source, rec. */
function normProviders(r) {
  window.epochPanelPresets.addMasks(r.symbols);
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
// Display the same per-model decision main uses for Chat and the agent.
const isFree = m => m.freeEligible === true;
const allowed = p => S.settings.ai.mode === 'paid' || p.models.some(isFree);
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
function option(value, text) { const o = el('option', null, text); o.value = value; return o; }
function numInput(v, label) {
  const i = el('input', 'field mono num'); i.type = 'number'; i.min = '0'; i.step = 'any'; i.value = num(v) ?? '';
  i.setAttribute('aria-label', label); return i;
}
function select(items, value, label) {
  const s = el('select', 'field mono', null, ...items.map(([v, t]) => option(v, sentence(t))));
  s.value = value; s.setAttribute('aria-label', label); return s;
}
function submit(text, cls = 'btn') { const b = el('button', cls, sentence(text)); b.type = 'submit'; return b; }
/** A destructive button that asks once more on the button itself: first click arms it for 4 s. */
function confirmButton(text, label, fn) {
  text = sentence(text);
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
  return [...new Set([...p.rec, ...known.keys()])].filter(id => S.settings.ai.mode === 'paid' || isFree(known.get(id) || {}));
}

function showProvider(id) {
  const p = presetById(id);
  for (const n of document.querySelectorAll('[data-oc]')) n.hidden = id !== CUSTOM;
  const choices = p ? modelChoices(p) : [];
  $('model').placeholder = choices[0] || 'Model ID';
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
  const opts = S.presets.filter(p => allowed(p) || p.id === cur).map(p => option(p.id, p.label + (allowed(p) ? '' : ' · paid')));
  if (a.mode === 'paid' || cur === CUSTOM) opts.push(option(CUSTOM, 'Custom · OpenAI-compatible'));
  $('provider').replaceChildren(...opts);
  $('provider').value = cur;
  $('baseUrl').value = cur === CUSTOM ? a.baseUrl : '';
  $('model').value = a.model;
  $('translationModel').value = S.settings.translation.model;
  showProvider(cur);
  markDirty();
  if (S.loadedMode === a.mode) window.EpochAISettings.defaults();
  renderKey();
  if (S.loadedMode !== a.mode) loadProviders(); // the cached catalog also carries mode eligibility
  else if (S.provSig !== a.mode + '|' + cur + '|' + a.baseUrl) renderProviders(); // keeps open panels
}
async function setMode(m) {
  const r = await call(api.ai.mode(m));
  if (!r.ok) { fail('mode', r); renderAi(); return; }
  if (r.mode === 'free' || r.mode === 'paid') S.settings.ai = { ...S.settings.ai, mode: r.mode }; // settings:changed may come later
  say('mode', r.mode === m ? `✓ ${m} mode` : `Still in ${r.mode} mode`, r.mode === m ? 'ok' : 'err');
  loadProviders();
}
function wireAi() {
  window.EpochAISettings.init(aiSettingsEnv());
  $('translationForm').addEventListener('submit', async e => {
    e.preventDefault();
    const r = await call(api.settings.set('translation', { preset: presetIdOf(S.settings.ai), model: $('translationModel').value.trim() }));
    r.ok ? say('ai', 'Translation model saved') : fail('ai', r);
  });
  $('provider').addEventListener('change', () => {
    const id = $('provider').value, a = S.settings.ai, same = id === presetIdOf(a), p = presetById(id);
    $('model').value = same ? a.model : (p && modelChoices(p)[0]) || '';
    $('baseUrl').value = id === CUSTOM && same ? a.baseUrl : '';
    showProvider(id);
    markDirty();
    if (id === CUSTOM && !same) say('ai', 'Enter the base URL of an OpenAI-compatible server, then save', 'note');
  });
  $('aiForm').addEventListener('input', markDirty);
  $('aiForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = aiForm(), p = presetById($('provider').value), known = p && p.models.find(m => m.id === f.model);
    if (S.settings.ai.mode === 'free' && known && !isFree(known)) { say('ai', `${f.model} is not free · pick a free model or switch to paid`, 'note'); return; }
    const r = await call(api.settings.set('ai', { ...f, mode: S.settings.ai.mode }));
    if (!r.ok) { fail('ai', r); return; }
    say('ai', `✓ ${labelOf(r.value)} · ${r.value.model || 'no model set yet'}`);
  });
  $('importKeys').addEventListener('click', importKeys);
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
  st.textContent = !r.ok ? 'Unavailable' : r.locked ? 'Locked' : r.set ? 'Set' : local ? 'Not needed' : 'Not set';
  st.className = 'state ' + (r.ok && (r.set || local) ? 'on' : 'off');
  $('keyFor').textContent = `For ${labelOf(a)}` + (r.ok && r.locked ? ' · Saved keys unavailable'
    : r.ok && !r.set && !local ? '' : r.ok && r.set ? (r.scope === 'profile' ? ' · Profile key' : ' · Shared key') : '');
}

function customPreset() {
  const a = S.settings.ai;
  return { id: 'openai-compatible', label: 'Custom', kind: 'openai-compatible', baseUrl: a.baseUrl, free: false,
    needsKey: !isLoopback(a.baseUrl), models: [], rec: new Set(), at: null, source: '' };
}
const aiSettingsEnv = () => ({ S, api, call, fail, say, presetIdOf, customPreset, fillProvider, openOverride, clearKey,
  loadProviders, loadKeyStates, renderAi, setMode });
function renderProviders() {
  const a = S.settings.ai;
  S.provSig = a.mode + '|' + presetIdOf(a) + '|' + a.baseUrl;
  window.EpochAISettings.providers(aiSettingsEnv());
}

function fillProvider(p, body) {
  const parts = [];
  if (p.needsKey === false) parts.push(el('p', 'sub', 'Local · No key required'));
  else {
    // The key lives only in this field, and only until save: the page never gets it back.
    const input = el('input', 'field mono');
    input.type = 'password'; input.autocomplete = 'off'; input.spellcheck = false;
    input.placeholder = 'Paste API key'; input.setAttribute('aria-label', `${p.label} API key`);
    const clear = button('Clear', 'btn quiet', `Remove the shared ${p.label} key, for every profile`, () => clearKey(p));
    const f = el('form', 'inline', null, input, submit('Save'), clear);
    // a key is shared by every profile unless this profile gets its own (17.9); "use the shared key" drops the override
    const own = el('input'); own.type = 'checkbox';
    const ownRow = el('label', 'chk', null, own, el('span', null, 'Use a key just for this profile'));
    const back = button('Use the shared key', 'btn quiet small', `Drop this profile's own ${p.label} key and use the shared one`, () => clearKey(p, 'profile'));
    const where = el('span', 'sub');
    S.scopes.set(p.id, { label: p.label, own, ownRow, back, where, clear });
    f.addEventListener('submit', e => { e.preventDefault(); saveKey(p, input, own.checked ? 'profile' : undefined); });
    const date = el('input', 'field mono date');
    date.type = 'date'; date.setAttribute('aria-label', `${p.label} key expiry date`);
    const known = S.keyState.get(p.id);
    date.value = known && typeof known.expires === 'string' ? known.expires : '';
    date.addEventListener('change', () => setExpiry(p, date.value));
    S.dates.set(p.id, date);
    parts.push(f, el('div', 'inline scope', null, where, ownRow, back),
      el('div', 'inline', null, el('span', 'k', 'Expires'), date, el('span', 'sub', 'Optional')));
    if (p.docsUrl) parts.push(el('p', 'sub keyhint', 'Keys: ', el('span', 'mono', shortUrl(p.docsUrl))));
  }

  body.replaceChildren(...parts);
  renderScope(p.id, S.keyState.get(p.id));
}
/** Which key a provider uses in this profile: the shared one, this profile's own, or none yet. */
function renderScope(id, r) {
  const s = S.scopes.get(id);
  if (!s) return;
  const scope = r && r.ok && r.set ? (r.scope === 'profile' ? 'profile' : 'shared') : null;
  s.where.textContent = scope === 'profile' ? 'Profile key' : scope === 'shared' ? 'Shared key' : 'No key';
  s.ownRow.hidden = scope === 'profile';
  s.back.hidden = scope !== 'profile';
  s.clear.hidden = scope !== 'shared'; // for an override, "use the shared key" is the clear
}
/** A hand-set price or free flag: kept across refreshes until "use theirs" drops it. */
function openOverride(p, m, li) {
  if (li.querySelector('.ovr')) return;
  const free = el('input'); free.type = 'checkbox'; free.checked = m.free === true;
  const inP = numInput(m.inPrice, `${m.id} input price, dollars per million tokens`);
  const outP = numInput(m.outPrice, `${m.id} output price, dollars per million tokens`);
  const f = el('form', 'ovr', null, el('label', 'chk', null, free, el('span', null, 'Free')),
    el('span', 'k', 'In $'), inP, el('span', 'k', 'Out $'), outP, el('span', 'sub', 'Per 1M'), submit('Save', 'btn small'),
    m.priceSource === 'manual' ? button('Use theirs', 'btn quiet small', `Drop your price for ${m.id}`, () => savePrice(p, m, null)) : null,
    button('Cancel', 'btn quiet small', 'Cancel', () => f.remove()));
  f.addEventListener('submit', e => {
    e.preventDefault();
    const val = i => (i.value.trim() === '' ? undefined : Number(i.value));
    const price = { free: free.checked, inPrice: val(inP), outPrice: val(outP) };
    if (![price.inPrice, price.outPrice].every(n => n === undefined || (Number.isFinite(n) && n >= 0 && n <= 1000))) {
      say('prov', 'Prices are dollars per million tokens, 0 to 1000', 'note'); return;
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
async function saveKey(p, input, scope) {
  const r = await window.EpochProviderKey.save(api, p.id, input, scope);
  if (!r.ok) { fail('prov', r); return; }
  S.rejected.delete(slotOf(p));
  say('prov', `✓ ${p.label} key saved${r.scope === 'profile' || scope === 'profile' ? ' for this profile only' : ' · Shared key'} · fetching its models`);
  renderKey();
  await loadProviders();
  document.querySelector(`.ai-provider[data-provider="${p.id}"] .ai-key-editor>summary`)?.focus();
  // main fetches the new key's model list in the background (no pricing lookup); show it once it has landed.
  // shortcut: one delayed re-read, upgrade to a models event if slow providers make it miss
  setTimeout(() => { if (!$('s-ai').querySelector('input[type=password]:not(:placeholder-shown)')) loadProviders(); }, 4000); // never wipe a key being typed
}
/** A .env file, picked in main's own dialog; main asks in the bar first. The page only ever hears provider names. */
async function importKeys() {
  const b = $('importKeys');
  b.disabled = true;
  say('prov', 'Pick a .env file · then confirm in the bar', 'note');
  const r = await call(api.keys.importFile());
  b.disabled = false;
  if (r.ok) {
    const names = r.imported.length > 1 ? r.imported.slice(0, -1).join(', ') + ' and ' + r.imported.at(-1) : r.imported[0];
    say('prov', `✓ keys saved for ${names}${r.skipped && r.skipped.length ? ' · skipped ' + r.skipped.join(', ') : ''} · fetching their models`);
    renderKey(); loadProviders();
    setTimeout(() => { if (!$('s-ai').querySelector('input[type=password]:not(:placeholder-shown)')) loadProviders(); }, 4000); // as after a typed key
  } else if (r.error === 'cancelled') say('prov', r.message || '');
  else fail('prov', r);
}
async function clearKey(p, scope) {
  const r = await call(api.keys.clear(p.id, scope));
  if (!r.ok) { fail('prov', r); return; }
  say('prov', scope === 'profile' ? `✓ this profile uses the shared ${p.label} key again${r.set ? '' : ' · there is none yet'}`
    : r.set && p.kind === 'anthropic' ? '✓ stored key removed · ANTHROPIC_API_KEY from the environment is still used' : `✓ ${p.label} key removed, for every profile`);
  renderKey();
  await loadProviders();
}
async function setExpiry(p, date) {
  const r = await call(api.ai.keyExpiry(p.id, { expires: date || '' }));
  if (!r.ok) { fail('prov', r); loadProviders(); return; }
  say('prov', date ? `✓ ${p.label} key expires ${date} · warned ${warnDays()} days before` : `✓ ${p.label} key has no expiry date`);
  loadProviders();
}
function keyChip(p, r) {
  if (!r.ok) return ['Unavailable', 'off'];
  if (r.rejected || S.rejected.has(slotOf(p))) return ['Rejected', 'warn'];
  if (!r.set) return ['Not set', 'off'];
  return ['Saved' + (r.expires ? ' · expires ' + r.expires : ''), 'on'];
}
async function loadKeyStates() {
  await Promise.all([...S.chips].map(async ([id, { p, chip }]) => {
    if (p.needsKey === false) return;
    // ai:providers carries each preset's key state (never the key); the custom endpoint asks keys:status
    // pass 4.5: scope (keys.info) says whose key it is; a pass-4 answer without it only ever meant the shared key
    const r = typeof p.keySet === 'boolean' ? { ok: true, set: p.keySet, expires: p.expires, rejected: p.rejected, scope: p.scope } : await call(api.keys.status(id));
    S.keyState.set(id, r);
    const [text, kind] = keyChip(p, r);
    chip.textContent = text;
    chip.className = 'state ' + kind;
    chip.title = r.ok && r.set ? (r.scope === 'profile' ? 'This profile\'s own key' : 'The shared key, used by every profile without its own') : '';
    renderScope(id, r);
    const d = S.dates.get(id);
    if (d && document.activeElement !== d) d.value = r.ok && typeof r.expires === 'string' ? r.expires : '';
  }));
}
let catalogVersion = 0, agentVersion = 0;
async function updateAgentDefault() {
  // An edit in a different window must not rebuild a partially filled key editor.
  const version = ++agentVersion;
  S.agentDefault = undefined;
  const r = await call(api.ai.agentDefault());
  if (version !== agentVersion || !r.ok) return;
  S.agentDefault = r.agent;
  window.EpochAISettings.showAgent();
}
async function loadProviders() {
  const version = ++catalogVersion, agent = ++agentVersion;
  const mode = S.settings.ai.mode, r = await call(api.ai.providers(true));
  if (version !== catalogVersion || mode !== S.settings.ai.mode || (r.ok && r.mode !== mode)) return;
  if (!r.ok) { fail('prov', r); return; }
  S.presets = normProviders(r);
  if (agent === agentVersion) S.agentDefault = r.current?.agent;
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

// ---------- 8. spending caps ----------
const CAP_FIELDS = [['capTask', 'task'], ['capMonth', 'month'], ['capBrowser', 'browser']];
let currentCaps = null, savingCaps = false;
function capControls() {
  const busy = savingCaps || !currentCaps;
  for (const [id] of CAP_FIELDS) {
    const field = $(id), mode = $(id+'Mode');
    mode.disabled = busy;
    field.parentElement.hidden = mode.value === 'none' || !currentCaps;
    field.disabled = busy || field.parentElement.hidden;
  }
  $('capsSave').disabled = busy;
}
function showCaps(caps) {
  if (!CAP_FIELDS.every(([,k]) => num(caps?.[k]) !== null && caps[k] >= 0)) {
    currentCaps = null;
    say('caps', 'Could not load spending limits', 'err');
  } else {
    currentCaps = caps;
    for (const [id,k] of CAP_FIELDS) {
      $(id+'Mode').value = caps[k] === 0 ? 'none' : 'amount';
      $(id).value = caps[k] === 0 ? '' : caps[k].toFixed(2);
    }
  }
  capControls();
  window.EpochAISettings.showCaps(currentCaps);
}
async function loadCaps() {
  const r = await call(api.usage.caps());
  if (!r.ok) { fail('caps', r); return; }
  showCaps(r.caps);
}
function wireCaps() {
  for (const [id] of CAP_FIELDS) $(id+'Mode').addEventListener('change', () => {
    capControls();
    if (!$(id).disabled && !$(id).value) $(id).focus();
  });
  $('capsForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (savingCaps || !currentCaps) return;
    const caps = {};
    for (const [id, k] of CAP_FIELDS) {
      const field = $(id), unset = $(id+'Mode').value === 'none';
      if (!unset && !field.reportValidity()) { field.focus(); return; }
      const amount = unset ? 0 : Math.round(field.valueAsNumber * 100) / 100;
      // These limits are shared. Leave another window's changes to untouched fields alone.
      if (currentCaps[k] !== amount) caps[k] = amount;
    }
    savingCaps = true; capControls();
    const r = await call(api.usage.caps(Object.keys(caps).length ? caps : undefined));
    savingCaps = false; capControls();
    if (!r.ok) { fail('caps', r); return; }
    showCaps(r.caps);
    if (currentCaps) say('caps', 'Spending limits saved');
  });
}

// ---------- 9. plans & usage ----------
const RESETS = [['monthly', 'Resets monthly'], ['weekly', 'Resets weekly'], ['none', 'No reset']];
const CURRENCIES = [['EUR', 'EUR'], ['USD', 'USD']];
const FEATURES = { chat: 'Chat', agent: 'Agents', 'price-lookup': 'Price lookups', look: 'Look edits', widget: 'Widgets', dashboard: 'Dashboards', 'watch-refind': 'Watches', translate: 'Translation', teach: 'Teach Epoch · Record reusable tasks', rewrite: 'Rewrite', space: 'Ask about this space', video: 'Video summaries', voice: 'Voice', captions: 'Captions', notes: 'Notes', lyrics: 'Visualizer lyrics', 'song-lookup': 'Song lookup', image: 'Images' };
const usdOf = v => (typeof v === 'number' ? v : v && typeof v.usd === 'number' ? v.usd : 0);
/** A spend as every counter says it: "free", "· plan", "+ $x plan", "≈" for an estimate (pages/spend-words.js, shared). */
const spendText = v => window.spendWords.spendTag(typeof v === 'number' ? { usd: v } : v || {});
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
  if (!a || left == null) return el('span', 'sub meter', a ? 'Nothing spent yet' : 'No allowance');
  const used = Math.min(1, Math.max(0, (a - left) / a)), warn = typeof p.warn === 'boolean' ? p.warn : used >= (num(p.warnAt) ?? 0.8);
  const fill = el('span', 'fill');
  fill.style.width = (used * 100).toFixed(1) + '%'; // CSSOM, allowed by the CSP (no inline style attribute)
  return el('div', 'meter' + (warn ? ' warn' : ''), null, el('span', 'track', null, fill),
    el('span', 'sub mono', `${money(left, c)} left of ${money(a, c)} · ${Math.round(used * 100)}% used${p.reported ? ' · as the provider reports' : ''}${warn ? ' · nearly out' : ''}`));
}
function wirePlans() {
  $('plansSave').addEventListener('click', async () => {
    const plans = {};
    for (const li of $('plans').children) {
      const [amount, cur, reset] = li.querySelectorAll('input, select'), v = Number(amount.value);
      if (amount.value.trim() === '' || !Number.isFinite(v) || v < 0 || v > 1e6) { say('plans', 'An allowance is a number, 0 or more', 'note'); amount.focus(); return; }
      plans[li.dataset.id] = { allowance: v, currency: cur.value, reset: reset.value, warnAt: num(S.plans[li.dataset.id].warnAt) ?? 0.8 };
    }
    const rate = Number($('rate').value);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 100) { say('plans', 'The rate is euros per dollar, like 0.92', 'note'); $('rate').focus(); return; }
    const r = await call(api.usage.plans(plans, rate));
    if (!r.ok) { fail('plans', r); return; }
    say('plans', '✓ plans saved');
    loadPlans();
  });
}
async function loadUsage() {
  const r = await call(api.usage.get());
  if (!r.ok) { fail('usage', r); return; }
  // the bar's own money words: a cheap model's savings are fractions of a cent, which toFixed(2) showed as $0.00
  $('cacheSavings').textContent = `Saved by caching: ${window.spendWords.money(Math.max(0, r.month?.cacheSavings || 0))} this month`;
  const lyricSeconds = r.byFeature?.lyrics?.audioSeconds || 0;
  $('visualizerSpending').hidden = !lyricSeconds;
  $('visualizerMinutes').textContent = lyricSeconds ? (lyricSeconds / 60).toFixed(2) + ' min transcribed' : '';
  const mine = r.profile && typeof r.profile === 'object' ? r.profile.month : null; // pass 4.5: this profile's share
  const top = [['today', r.today], ['This month', r.month], ['This session', r.session],
    [S.profiles.length > 1 && S.me ? `${S.me.name} · this month` : null, mine]].filter(([k, v]) => k && v != null);
  $('spendTop').replaceChildren(...top.map(([k, v]) => el('div', 'stat', null, el('dt', null, k), el('dd', null, spendText(v)),
    tokensOf(v) ? el('dd', 'sub', tokensOf(v)) : null)));
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const groups = [['byProvider', obj(r.byProvider), k => (presetById(k) || {}).label || k],
    ['byModel', obj(r.byModel), k => k],
    ['byFeature', { chat: 0, agent: 0, 'price-lookup': 0, voice: 0, captions: 0, notes: 0, image: 0, ...obj(r.byFeature) }, k => FEATURES[k] || k],
    ['byProfile', obj(r.byProfile), k => { const p = S.profiles.find(x => x.id === k); return p ? p.name : S.profiles.length ? 'A deleted profile' : k; }]];
  const rowValue = (id, k, v) => {
    const dollars = spendText(v);
    return id === 'byFeature' && k === 'lyrics' && v?.audioSeconds
      ? `${dollars} · ${(v.audioSeconds / 60).toFixed(2)} min transcribed`
      : dollars;
  };
  for (const [id, data, name] of groups) {
    const rows = Object.entries(data).map(([k, v]) => [k, usdOf(v), v]).sort((a, b) => b[1] - a[1]).slice(0, id === 'byFeature' ? Object.keys(data).length : 12);
    $(id).replaceChildren(...(rows.length ? rows.flatMap(([k, , v]) => [el('dt', null, name(k)), el('dd', null, rowValue(id, k, v))])
      : [el('dt', null, 'Nothing yet')]));
  }
}

// ---------- 10. chat · 11. ghost tabs · 12. passwords · 13. bookmarks & import · 14. outside agents ----------
const RETENTION = [['1d', '1 day'], ['7d', '7 days'], ['30d', '30 days'], ['forever', 'Keep forever'], ['never', 'Never save']];
const SESSIONS = [['space', 'Use this profile\'s logins'], ['isolated', 'Temporary session', 'Signed out']];
function radios(box, name, items, onPick) {
  box.replaceChildren(...items.map(([id, label, sub]) => {
    const r = el('input'); r.type = 'radio'; r.name = name; r.value = id;
    r.addEventListener('change', () => onPick(id));
    return el('label', 'choice', null, r, el('span', 'label', label), sub ? el('span', 'sub', sub) : null);
  }));
}
const pick = (name, value) => { for (const r of document.querySelectorAll(`input[name=${name}]`)) r.checked = r.value === value; };
const renderChat = () => { pick('retention', S.settings.chat.retention); $('readPages').checked = S.settings.chat.readPages; };
function renderGhost() {
  if (document.activeElement !== $('ghostCap')) $('ghostCap').value = S.settings.ghost.cap;
  pick('ghostSession', S.settings.ghost.session);
  $('replayRetention').value = S.settings.ghost.replay;
}
let opState = { installed: false, canConfirm: false, vaults: [], transferredCount: 0 };
function disarmOpClear() {
  const b = $('opClearTransferred');
  if (!b) return;
  b.dataset.armed = '';
  b.textContent = opState.transferredCount > 0 ? `Remove transferred from Epoch (${opState.transferredCount})` : 'Remove transferred from Epoch';
  b.hidden = !(opState.transferredCount > 0 && opState.canConfirm);
}
function renderOpControls() {
  const on = !!(S.settings && S.settings.vault && S.settings.vault.onepassword);
  $('opControls').hidden = !on;
  if (!on) return;
  const accounts = opState.accounts || [];
  $('opAccountRow').hidden = accounts.length < 2;
  $('opAccount').replaceChildren(new Option('Choose an account', ''), ...accounts.map(a => new Option(a.label, a.id)));
  $('opAccount').value = S.settings.vault.onepasswordAccount || '';
  $('opExportCsv').hidden = !opState.canConfirm;
  $('opTransfer').hidden = !opState.canConfirm || !opState.installed;
  const sel = $('opVault');
  const wanted = S.settings.vault.onepasswordVault || '';
  const opts = [el('option', '', 'Default vault')];
  opts[0].value = '';
  const seen = new Set(['']);
  for (const v of opState.vaults) {
    if (!v || seen.has(v.id)) continue;
    seen.add(v.id);
    const o = el('option', '', v.name || v.id);
    o.value = v.id;
    opts.push(o);
  }
  if (wanted && !seen.has(wanted)) {
    const o = el('option', '', 'Selected vault');
    o.value = wanted;
    opts.push(o);
  }
  sel.replaceChildren(...opts);
  sel.value = wanted;
  $('opVault').hidden = !opState.installed || !opState.vaults.length;
  document.querySelector('label[for=opVault]').hidden = $('opVault').hidden;
  $('opTransfer').disabled = !opState.installed;
  const clr = $('opClearTransferred');
  clr.hidden = !(opState.transferredCount > 0 && opState.canConfirm);
  if (clr.dataset.armed !== '1') {
    clr.textContent = opState.transferredCount > 0 ? `Remove transferred from Epoch (${opState.transferredCount})` : 'Remove transferred from Epoch';
  }
}
async function loadOpStatus(fetchVaults = false) {
  if (!(S.settings && S.settings.vault && S.settings.vault.onepassword) || !api.onepassword) return;
  const account = S.settings.vault.onepasswordAccount;
  const r = await call(api.onepassword.status(fetchVaults));
  if (!r?.ok || !S.settings.vault.onepassword || S.settings.vault.onepasswordAccount !== account) return;
  opState.installed = !!r.installed;
  opState.canConfirm = !windows && r.canConfirm === true;
  if (fetchVaults) opState.accounts = r.accounts;
  opState.transferredCount = r.transferredCount || 0;
  if (fetchVaults && Array.isArray(r.vaults)) opState.vaults = r.vaults;
  else if (!r.installed) opState.vaults = [];
  renderOpControls();
  if (r.message) say('op', r.message, 'note');
  else if (fetchVaults) say('op', '', 'ok');
}
function renderVaultSetting() { $('vaultOn').checked = S.settings.vault.enabled; $('opOn').checked = S.settings.vault.onepassword; renderOpControls(); }
const renderBookmarks = () => { $('bmBar').checked = S.settings.bookmarks.bar; };

async function loadVault() {
  const r = await call(api.vault.list());
  if (!r.ok) { $('logins').replaceChildren(); $('noLogins').hidden = true; fail('vault', r); return; }
  const logins = (Array.isArray(r.logins) ? r.logins : []).filter(l => l && (typeof l.id === 'string' || typeof l.id === 'number'));
  $('logins').replaceChildren(...logins.map(l => loginRow(l, !windows && r.canConfirm === true)));
  $('agentGrants').replaceChildren(...(r.grants || []).map(grantRow));
  $('noLogins').hidden = logins.length > 0 || !!r.locked;
  if (r.locked) say('vault', 'Saved logins unavailable', 'note');
  else if (r.reset) say('vault', 'The vault file was damaged and was set aside as vault.bin.bad · new logins save normally', 'note');
}
function grantRow(g) {
  const toggle = el('input', 'switch'); toggle.type = 'checkbox'; toggle.setAttribute('role', 'switch'); toggle.checked = g.away === true;
  toggle.addEventListener('change', async () => { const r = await call(api.vault.grant(g.site, false, toggle.checked)); if (!r.ok) fail('vault', r); loadVault(); });
  return el('li', 'grant', null, el('span', 'site mono', g.site), el('label', null, null, el('span', null, "Also when I'm away"), toggle),
    button('Revoke', 'btn quiet small', `Revoke agent sign-in on ${g.site}`, async () => { const r = await call(api.vault.grant(g.site, true)); if (!r.ok) fail('vault', r); loadVault(); }));
}
function totpControls(l) {
  const code = el('code', 'secret mono'); code.hidden = true;
  const setup = el('input', 'field'); setup.type = 'password'; setup.placeholder = 'TOTP setup key'; setup.autocomplete = 'off'; setup.setAttribute('aria-label', 'TOTP setup key');
  const row = el('span', 'totp-setup'); row.hidden = true;
  const save = button('Save code', 'btn quiet small', 'Save the TOTP setup key', async () => {
    const value = setup.value; setup.value = ''; const r = await call(api.vault.totpSave(l.id, value));
    if (!r.ok) fail('vault', r); else loadVault();
  });
  row.append(setup, save);
  const edit = button(l.hasTotp ? 'Change 2FA' : 'Add 2FA', 'btn quiet small', 'Set up a one-time code', () => { row.hidden = !row.hidden; setup.value = ''; if (!row.hidden) setup.focus(); });
  const show = l.hasTotp ? button('Show code', 'btn quiet small', 'View the current one-time code', async () => {
    code.textContent = ''; const r = await call(api.vault.totpView(l.id));
    if (!r.ok) return fail('vault', r);
    code.textContent = r.code; code.hidden = false; clearTimeout(code._t);
    code._t = setTimeout(() => { code.textContent = ''; code.hidden = true; }, Math.max(0, Math.min(30000, r.expires - Date.now())));
  }) : null;
  return [edit, show, row, code].filter(Boolean); // the setup line and the code sit on their own line, like a revealed password
}
let editingLogin = null;
function loginRow(l, canConfirm) { // the stored host as-is: a punycode lookalike stays visible
  const site = String(l.site || hostOf(l.origin) || ''), user = String(l.username || '');
  const secret = el('code', 'secret mono');
  secret.hidden = true;
  const show = button('Show', 'btn quiet small', `Show the password for ${user} on ${site}`, () => reveal(l, secret, show));
  return el('li', 'login', null, el('span', 'site mono', site), el('span', 'user', user || '(no user name)'),
    typeof l.at === 'number' ? el('span', 'sub', day(l.at)) : null, secret, canConfirm ? show : null, ...(canConfirm ? totpControls(l) : []),
    button('Edit', 'btn quiet small', `Edit the login for ${user} on ${site}`, () => editLogin(l)),
    confirmButton('delete', `Delete the login for ${user} on ${site}`, () => deleteLogin(l, site)));
}
function editLogin(l) {
  editingLogin = l || null;
  $('lOrigin').value = l ? String(l.origin || '') : '';
  $('lUser').value = l ? String(l.username || '') : '';
  $('lPass').value = '';
  $('lPass').type = 'password';
  $('loginForm').hidden = false; $('addLogin').hidden = true;
  $(l ? 'lPass' : 'lOrigin').focus();
}
function closeLoginForm() {
  $('lPass').value = '';
  $('lPass').type = 'password';
  $('loginForm').hidden = true; $('addLogin').hidden = false;
  editingLogin = null;
}
function wireLoginForm() {
  $('addLogin').addEventListener('click', () => editLogin(null));
  $('loginCancel').addEventListener('click', closeLoginForm);
  $('lGenerate').addEventListener('click', async () => {
    const r = await call(api.vault.generate());
    if (!r.ok || typeof r.password !== 'string') { fail('vault', r); return; }
    $('lPass').value = r.password;
    $('lPass').type = 'text';
    $('lPass').focus();
  });
  $('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const raw = $('lOrigin').value.trim();
    const origin = raw && !/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? 'https://' + raw : raw;
    const r = await call(api.vault.save({ ...(editingLogin ? { id: editingLogin.id } : {}), origin, username: $('lUser').value, password: $('lPass').value }));
    if (!r.ok) { fail('vault', r); return; }
    say('vault', `✓ saved the login for ${r.login.site}`); closeLoginForm(); loadVault();
  });
}
function hideSecret(secret, btn) { clearTimeout(secret._t); secret.textContent = ''; secret.hidden = true; btn.textContent = 'Show'; }
/** Touch ID in main first; the value shows here for 30 s, never anywhere else, and is wiped when the tab hides. */
async function reveal(l, secret, btn) {
  if (!secret.hidden) { hideSecret(secret, btn); return; }
  btn.disabled = true;
  const r = await call(api.vault.reveal(l.id));
  btn.disabled = false;
  if (!r.ok || typeof r.password !== 'string') { fail('vault', r.ok ? { error: 'internal' } : r); return; }
  secret.textContent = r.password;
  secret.hidden = false;
  btn.textContent = 'Hide';
  secret._t = setTimeout(() => hideSecret(secret, btn), 30000);
}
async function deleteLogin(l, site) {
  const r = await call(api.vault.delete(l.id));
  r.ok ? say('vault', `✓ deleted the login for ${site}`) : fail('vault', r);
  loadVault();
}
// ---------- payment methods and addresses (ARCHITECTURE.md 42): a card is only ever its last 4 digits and expiry here ----------
const W = { card: null, address: null }; // the entry being edited (null: adding)
const two = n => String(n).padStart(2, '0');
async function loadWallet() {
  const r = await call(api.wallet.list());
  if (!r.ok) { $('cards').replaceChildren(); $('addresses').replaceChildren(); fail('wallet', r); return; }
  const cards = (Array.isArray(r.cards) ? r.cards : []).filter(c => c && typeof c.id === 'string');
  const addrs = (Array.isArray(r.addresses) ? r.addresses : []).filter(a => a && typeof a.id === 'string');
  $('cards').replaceChildren(...cards.map(c => el('li', 'login', null, el('span', 'site', c.nickname || 'Card'),
    el('span', 'user mono', `•••• ${c.last4} · ${two(c.expMonth)}/${two(c.expYear % 100)}`),
    button('Edit', 'btn quiet small', `Edit the card ending ${c.last4}`, () => editCard(c)),
    confirmButton('delete', `Delete the card ending ${c.last4}`, () => deleteWallet(c.id, 'card')))));
  $('addresses').replaceChildren(...addrs.map(a => el('li', 'login', null, el('span', 'site', a.label || a.name || a.street[0] || a.email),
    el('span', 'user', [a.street[0], a.city, a.postcode].filter(Boolean).join(', ')),
    button('Edit', 'btn quiet small', `Edit the address ${a.label || a.name || ''}`.trim(), () => editAddress(a)),
    confirmButton('delete', 'Delete this address', () => deleteWallet(a.id, 'address')))));
  $('noCards').hidden = cards.length > 0 || !!r.locked;
  $('noAddresses').hidden = addrs.length > 0 || !!r.locked;
  if (r.locked) say('wallet', windows ? 'Saved addresses unavailable' : 'Saved cards and addresses unavailable', 'note');
}
function editCard(c) {
  W.card = c || null;
  $('cNumber').value = '';
  $('cNumber').placeholder = c ? `•••• ${c.last4} · type to replace` : '';
  $('cMonth').value = c ? String(c.expMonth) : String(new Date().getMonth() + 1);
  $('cYear').value = c ? String(c.expYear) : String(new Date().getFullYear());
  $('cName').value = c ? c.name : ''; $('cNick').value = c ? c.nickname : '';
  $('cardForm').hidden = false; $('addCard').hidden = true; $('cNumber').focus();
}
function editAddress(a) {
  W.address = a || null;
  const f = { aLabel: 'label', aName: 'name', aOrg: 'organisation', aCity: 'city', aRegion: 'region', aPostcode: 'postcode', aCountry: 'country', aPhone: 'phone', aEmail: 'email' };
  for (const [id, k] of Object.entries(f)) $(id).value = a ? String(a[k] || '') : '';
  $('aStreet').value = a ? a.street.join('\n') : '';
  $('addressForm').hidden = false; $('addAddress').hidden = true; $('aName').focus();
}
function closeWalletForms() {
  $('cNumber').value = ''; // a typed number never stays in the page
  for (const [form, add] of [['cardForm', 'addCard'], ['addressForm', 'addAddress']]) { $(form).hidden = true; $(add).hidden = false; }
  W.card = W.address = null;
}
async function deleteWallet(id, what) {
  const r = await call(api.wallet.delete(id));
  r.ok ? say('wallet', `✓ deleted the ${what}`) : fail('wallet', r);
  loadWallet();
}
function wireWallet() {
  const y = new Date().getFullYear();
  $('cMonth').replaceChildren(...Array.from({ length: 12 }, (_, i) => option(String(i + 1), two(i + 1))));
  $('cYear').replaceChildren(...Array.from({ length: 16 }, (_, i) => option(String(y + i), String(y + i))));
  $('addCard').addEventListener('click', () => editCard(null));
  $('addAddress').addEventListener('click', () => editAddress(null));
  $('cardCancel').addEventListener('click', closeWalletForms);
  $('addressCancel').addEventListener('click', closeWalletForms);
  $('cardForm').addEventListener('submit', async e => {
    e.preventDefault();
    const card = { ...(W.card ? { id: W.card.id } : {}), number: $('cNumber').value, expMonth: Number($('cMonth').value), expYear: Number($('cYear').value),
      name: $('cName').value, nickname: $('cNick').value };
    const r = await call(api.wallet.saveCard(card));
    if (!r.ok) { fail('wallet', r); return; }
    say('wallet', `✓ saved the card ending ${r.card.last4}`); closeWalletForms(); loadWallet();
  });
  $('addressForm').addEventListener('submit', async e => {
    e.preventDefault();
    const address = { ...(W.address ? { id: W.address.id } : {}), label: $('aLabel').value, name: $('aName').value, organisation: $('aOrg').value,
      street: $('aStreet').value.split('\n').slice(0, 3), city: $('aCity').value, region: $('aRegion').value, postcode: $('aPostcode').value,
      country: $('aCountry').value, phone: $('aPhone').value, email: $('aEmail').value };
    const r = await call(api.wallet.saveAddress(address));
    if (!r.ok) { fail('wallet', r); return; }
    say('wallet', '✓ saved the address'); closeWalletForms(); loadWallet();
  });
}
/** §209: what the capped stores use, each beside its cap. */
async function loadStorage() {
  const r = await call(api.storage.sizes());
  if (!r.ok) { $('storageSizes').replaceChildren(); return; }
  const mb = b => (b < 1024 * 1024 ? Math.max(0, Math.round(b / 1024)) + ' KB' : (b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0) + ' MB');
  $('storageSizes').replaceChildren(...r.rows.map(x => el('li', null, null, el('span', 'site', String(x.label)), el('span', 'sub', mb(x.bytes) + ' of ' + mb(x.cap)))));
}
async function loadAgents() {
  const r = await call(api.mcp.list());
  if (!r.ok) { $('agents').replaceChildren(); $('noAgents').hidden = true; fail('agents', r); return; }
  renderAgents(r.agents);
}
/** §204: an agent works with this profile's sign-ins (the default) or signed out. */
function agentSession(a) {
  const pick = document.createElement('select'); pick.setAttribute('aria-label', 'Session for ' + String(a.name || 'agent'));
  for (const [v, t] of [['space', 'Your logins'], ['isolated', 'Signed out']]) { const o = document.createElement('option'); o.value = v; o.textContent = t; pick.append(o); }
  pick.value = a.isolated ? 'isolated' : 'space';
  pick.onchange = async () => { const x = await call(api.mcp.set(a.id, pick.value === 'isolated')); x.ok ? say('agents', pick.value === 'isolated' ? `✓ ${a.name} starts signed out` : `✓ ${a.name} uses your logins`) : fail('agents', x); };
  return pick;
}
function renderAgents(list) {
  const agents = (Array.isArray(list) ? list : []).filter(a => a && a.id != null);
  $('agents').replaceChildren(...agents.map(a => el('li', null, null, el('span', 'site', String(a.name || 'agent')),
    typeof a.approvedAt === 'number' ? el('span', 'sub', 'Approved ' + day(a.approvedAt)) : null,
    ...(a.folders || []).map(folder => el('span', null, null, el('span', null, folder),
      button('Remove', 'btn quiet small', 'Remove ' + folder, async () => {
        const x = await call(api.mcp.removeFolder(a.id, folder));
        if (!x.ok) fail('agents', x);
        await loadAgents();
      }))),
    agentSession(a), // §204
    button('Revoke', 'btn quiet small', `Revoke ${a.name}`, async () => {
      const x = await call(api.mcp.revoke(a.id));
      x.ok ? say('agents', `✓ ${a.name} can no longer use Epoch · it has to be approved again`) : fail('agents', x);
      loadAgents();
    }))));
  $('noAgents').hidden = agents.length > 0;
}
function wireSections() {
  $('replayRetention').addEventListener('change', e => save('ghost', { ...S.settings.ghost, replay: e.target.value }, 'ghost', ''));
  $('readPages').addEventListener('change', e => save('chat', { ...S.settings.chat, readPages: e.target.checked }, 'chat', ''));
  radios($('retention'), 'retention', RETENTION, id => save('chat', { ...S.settings.chat, retention: id }, 'chat',
    id === 'never' ? '✓ chats are not saved' : id === 'forever' ? '✓ chats are kept' : `✓ chats are deleted after ${RETENTION.find(x => x[0] === id)[1]}`));
  radios($('ghostSession'), 'ghostSession', SESSIONS, id => save('ghost', { ...S.settings.ghost, session: id }, 'ghost',
    id === 'space' ? '✓ ghost tabs use this profile\'s logins' : '✓ ghost tabs start signed out'));
  $('ghostCap').addEventListener('change', () => save('ghost', { ...S.settings.ghost, cap: Number($('ghostCap').value) }, 'ghost',
    `✓ at most ${$('ghostCap').value} ghost tabs per task`));
  $('vaultOn').addEventListener('change', e => save('vault', { ...S.settings.vault, enabled: e.target.checked }, 'vault',
    e.target.checked ? '✓ Epoch offers to save logins' : '✓ Epoch no longer offers to save logins'));
  $('opOn').addEventListener('change', async e => {
    const on = e.target.checked;
    const r = await save('vault', { ...S.settings.vault, onepassword: on }, 'vault',
      on ? '✓ 1Password is on' : '✓ 1Password is off');
    if (r && r.ok) S.settings.vault = r.value;
    if (!on) { opState.accounts = []; opState.vaults = []; disarmOpClear(); }
    renderOpControls();
    if (on) await loadOpStatus(true);
  });
  $('opAccount').addEventListener('change', async e => {
    const r = await save('vault', { ...S.settings.vault, onepasswordAccount: e.target.value, onepasswordVault: '' }, 'op', '');
    if (r?.ok) S.settings.vault = r.value;
    opState.vaults = [];
    await loadOpStatus(true);
  });
  $('opVault').addEventListener('change', async e => {
    const r = await save('vault', { ...S.settings.vault, onepasswordVault: e.target.value }, 'op', '✓ 1Password vault updated');
    if (r && r.ok) S.settings.vault = r.value;
    renderOpControls();
  });
  $('opRefresh').addEventListener('click', async () => {
    const b = $('opRefresh');
    b.disabled = true;
    try { await loadOpStatus(true); }
    finally { b.disabled = false; }
  });
  $('opTransfer').addEventListener('click', async () => {
    const b = $('opTransfer');
    if (b.dataset.copying) { await call(api.onepassword.progress(true)); return; }
    b.dataset.copying = '1';
    b.textContent = 'Cancel';
    say('op', 'Preparing transfer…', 'note');
    const unsubscribe = api.on('onepassword:copy-progress', p => {
      if (b.dataset.copying && p?.total) say('op', `Copying ${p.done} of ${p.total}`, 'note');
    });
    try {
      const r = await call(api.onepassword.transfer(S.settings.vault.onepasswordVault || ''));
      if (!r.ok) { say('op', r.message || 'Transfer failed', 'err'); return; }
      opState.transferredCount = r.transferredCount || 0;
      disarmOpClear();
      renderOpControls();
      if (r.cancelled) say('op', `Cancelled · copied ${r.created} of ${r.total}`, 'note');
      else if (r.total === 0) say('op', 'No saved logins in Epoch', 'note');
      else if (r.created > 0) {
        const msg = [`Copied ${r.created} to 1Password`, r.skipped ? `${r.skipped} already in 1Password` : '', r.failed ? `${r.failed} failed` : ''].filter(Boolean).join(' · ');
        say('op', msg, r.failed ? 'note' : 'ok');
      } else if (r.skipped > 0 && !r.failed) say('op', 'All saved logins are already in 1Password', 'ok');
      else say('op', r.message || `Could not transfer (${r.failed || 0} failed)`, 'err');
    } finally { unsubscribe(); delete b.dataset.copying; b.textContent = 'Transfer to 1Password'; b.disabled = !opState.installed; }
  });
  $('opClearTransferred').addEventListener('click', async () => {
    const b = $('opClearTransferred');
    if (b.dataset.armed !== '1') {
      b.dataset.armed = '1';
      b.textContent = `Confirm removal (${opState.transferredCount})`;
      return;
    }
    b.disabled = true;
    try {
      const r = await call(api.onepassword.clearTransferred());
      if (!r.ok) { disarmOpClear(); say('op', r.message || 'Could not remove transferred logins', 'err'); return; }
      opState.transferredCount = 0;
      disarmOpClear();
      renderOpControls();
      await loadVault();
      say('op', `Removed ${r.removed} transferred logins from Epoch`, 'ok');
    } finally { b.disabled = false; }
  });
  $('opExportCsv').addEventListener('click', async () => {
    const b = $('opExportCsv');
    b.disabled = true;
    try {
      const r = await call(api.onepassword.exportCsv());
      if (!r.ok) { say('op', r.message || 'Export failed', 'err'); return; }
      if (!r.canceled) say('op', `Exported ${r.count} logins to CSV`, 'ok');
    } finally { b.disabled = false; }
  });
  $('bmBar').addEventListener('change', e => save('bookmarks', { bar: e.target.checked }, 'import',
    e.target.checked ? '✓ bookmarks bar on' : '✓ bookmarks bar off'));
  $('importOpen').addEventListener('click', async () => { const r = await call(api.import.open()); if (!r.ok) fail('import', r); });
}

// ---------- 15. clear browsing data ----------
const CLEAR_WORDS = [['cHistory', 'history, recently closed tabs and time per site'], ['cCookies', 'cookies and site data'], ['cCache', 'cached files'], ['cDownloads', 'download list']];
function clearChoice() {
  return { history: $('cHistory').checked, cookies: $('cCookies').checked, cache: $('cCache').checked, downloads: $('cDownloads').checked,
    spaces: 'all', words: CLEAR_WORDS.filter(([id]) => $(id).checked).map(([, w]) => w), where: 'this profile' };
}
function closeClear(focus) { $('clearConfirm').hidden = true; if (focus) $('clearAsk').focus(); }
function fillClearSpaces() { $('cSpace').value = 'all'; }
function wireClear() {
  $('clearAsk').addEventListener('click', () => {
    const c = clearChoice();
    if (!c.words.length) { say('clear', 'Pick at least one thing to clear', 'note'); return; }
    $('clearWhat').textContent = `Clear ${c.words.join(', ')} from ${c.where}?`;
    $('clearConfirm').hidden = false;
    $('clearNo').focus(); // the safe choice has focus
  });
  // what the card asked about is what gets cleared: any change closes it
  for (const id of ['cHistory', 'cCookies', 'cCache', 'cDownloads', 'cSpace']) $(id).addEventListener('change', () => closeClear(false));
  $('clearNo').addEventListener('click', () => closeClear(true));
  $('clearYes').addEventListener('click', async () => {
    const c = clearChoice();
    closeClear(true);
    const r = await call(api.privacy.clear({ history: c.history, cookies: c.cookies, cache: c.cache, downloads: c.downloads, spaces: c.spaces, confirmed: true }));
    r.ok ? say('clear', `✓ cleared ${c.words.join(', ')} · ${c.where}`) : fail('clear', r);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('clearConfirm').hidden) closeClear(true);
    if (!$('delConfirm').hidden) closeDelete(true);
  });
}

// ---------- 16. about ----------
function renderAbout(a) {
  const title = 'Epoch Browser ' + window.EpochCopy.versionLabel(a.app);
  const revision = a.revision || '';
  $('aboutVersion').textContent = title;
  $('aboutBuild').textContent = revision ? 'Build ' + revision.slice(0, 12) : 'Local build';
  $('aboutBuild').title = revision;
  const os = a.platform === 'win32' ? 'Windows' : a.platform === 'darwin' ? 'macOS' : a.platform;
  const cpu = a.platform === 'darwin' ? ({arm64:'Apple chip', x64:'Intel chip'})[a.arch] || a.arch : a.arch;
  const rows = [['Platform', [os, cpu].filter(Boolean).join(' · ')], ['Chromium', a.chrome],
    ['Electron', a.electron], ['Node.js', a.node]].filter(([,v]) => v);
  const channel = $('aboutChannel');
  $('about').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', null, k), el('dd', null, String(v))]),
    el('dt', null, 'Update channel'), channel);

  const copy = $('copyBuild');
  let reset;
  copy.onclick = async () => {
    clearTimeout(reset);
    const lines = [title, revision ? 'Build ' + revision : 'Local build', ...rows.map(([key, value]) => key + ' ' + value)];
    if (channel.textContent) lines.push('Updates ' + channel.textContent);
    try { await navigator.clipboard.writeText(lines.join('\n')); copy.textContent = 'Copied'; }
    catch { copy.textContent = 'Copy failed'; }
    reset = setTimeout(() => { copy.textContent = 'Copy details'; }, 2000);
  };
  copy.disabled = false;
}

// ---------- 8b. long tasks (pass 4.6): /do's step cap and check-ins, this profile's ----------
async function renderAgentSites() {
  const r = await call(api.settings.get()), names = r.siteNames || {};
  for (const key of ['neverOpen', 'alwaysAsk']) {
    const sites = S.settings.agentSites?.[key] || [];
    $(key + 'Sites').replaceChildren(...sites.map(site => {
      const remove = el('button', 'btn quiet', 'Remove');
      remove.type = 'button'; remove.setAttribute('aria-label', 'Remove ' + (names[site] || site));
      remove.addEventListener('click', () => saveAgentSites(key, sites.filter(x => x !== site)));
      return el('li', null, null, el('span', 'site mono', names[site] || site), remove);
    }));
  }
}
async function saveAgentSites(key, sites) {
  const r = await save('agentSites.' + key, sites, 'agentSites', 'Saved');
  if (r.ok) { S.settings.agentSites = r.value; renderAgentSites(); }
  return r;
}
function wireAgentSites() {
  for (const key of ['neverOpen', 'alwaysAsk']) $(key + 'Form').addEventListener('submit', async e => {
    e.preventDefault();
    const input = $(key + 'Site');
    const r = await saveAgentSites(key, [...(S.settings.agentSites?.[key] || []), input.value.trim()]);
    if (r.ok) input.value = '';
  });
  renderAgentSites();
}

const STEP_DEFAULTS = { steps: 100, checkIn: 30 };
function renderSteps() {
  const a = { ...STEP_DEFAULTS, ...(S.settings.agent && typeof S.settings.agent === 'object' ? S.settings.agent : {}) };
  if (document.activeElement !== $('agentSteps')) $('agentSteps').value = a.steps;
  if (document.activeElement !== $('agentCheckIn')) $('agentCheckIn').value = a.checkIn;
}
function wireSteps() {
  $('stepsForm').addEventListener('submit', async e => {
    e.preventDefault();
    const steps = Number($('agentSteps').value), checkIn = $('agentCheckIn').value.trim() === '' ? 0 : Number($('agentCheckIn').value);
    if (!Number.isInteger(steps) || steps < 10 || steps > 1000) { say('steps', 'The step cap is a whole number from 10 to 1000', 'note'); $('agentSteps').focus(); return; }
    if (!Number.isInteger(checkIn) || (checkIn !== 0 && (checkIn < 5 || checkIn > 1000))) { say('steps', 'Check in every 5 to 1000 steps, or 0 for never', 'note'); $('agentCheckIn').focus(); return; }
    const r = await save('agent', { steps, checkIn }, 'steps', `✓ /do pauses after ${steps} steps · ${checkIn ? `checks in every ${checkIn}` : 'no check-ins'}`);
    if (r.ok) { S.settings.agent = r.value || { steps, checkIn }; renderSteps(); }
  });
}

function renderSidebarSettings() {
  const c = S.settings.sidebar, locked = S.me?.incognito === true;
  epochPanelPresets.render($('sidebarPresets'), c.panels, addSidebarPanel, locked);
  $('sidebarOn').checked = c.enabled; $('sidebarOn').disabled = locked;
  $('sidebarPanels').replaceChildren(...c.panels.map(p => {
    const row = el('li', 'row'), name = el('span', '', p.name), remove = el('button', 'btn quiet', 'Remove');
    name.title = p.url; remove.disabled = locked;
    remove.onclick = () => save('sidebar', { ...S.settings.sidebar, panels: S.settings.sidebar.panels.filter(x => x.id !== p.id) }, 'sidebar', 'Panel removed');
    const icon = el('span', 'settings-panel-icon'); epochPanelPresets.paintIcon(icon, p);
    const label = el('label', 'switch-row', 'Unread count'), toggle = el('input', 'switch'); toggle.type = 'checkbox'; toggle.setAttribute('role', 'switch'); toggle.checked = p.showUnread !== false; toggle.disabled = locked; toggle.setAttribute('aria-label', 'Unread count for ' + p.name);
    toggle.onchange = () => save('sidebar', { ...S.settings.sidebar, panels: S.settings.sidebar.panels.map(x => x.id === p.id ? { ...x, showUnread: toggle.checked } : x) }, 'sidebar', 'Saved');
    label.append(toggle); row.append(icon, name, label, remove); return row;
  }));
}
let addingSidebarPanel = false;
async function addSidebarPanel(panel, preset = false) {
  if (addingSidebarPanel || (preset && epochPanelPresets.added(S.settings.sidebar.panels, panel.url))) return;
  addingSidebarPanel = true;
  try {
    const p = { id: crypto.randomUUID().replaceAll('-', ''), ...panel };
    const r = await save('sidebar', { ...S.settings.sidebar, panels: [...S.settings.sidebar.panels, p] }, 'sidebar', 'Panel added');
    if (r.ok) { $('sidebarAdd').reset(); $('sidebarCustom').open = false; }
  } finally { addingSidebarPanel = false; }
}
function wireSidebarSettings() {
  $('sidebarOn').onchange = e => save('sidebar', { ...S.settings.sidebar, enabled: e.target.checked }, 'sidebar', 'Saved');
  $('sidebarAdd').onsubmit = async e => {
    e.preventDefault();
    await addSidebarPanel({ name: $('sidebarName').value.trim(), url: $('sidebarUrl').value.trim() });
  };
}

function routeLabel(rule) {
  const profile = rule.profile ? S.profiles.find(p => p.id === rule.profile) : S.me;
  const space = !rule.profile || rule.profile === S.me?.id ? S.spaces.find(s => s.id === rule.space) : null;
  return [profile ? profile.name + (profile.locked ? ' · Locked' : '') : rule.profile || 'This profile', rule.space ? space?.label || rule.space : 'Current space', rule.target === 'peek' ? 'Peek' : 'Tab'].join(' · ');
}
function renderLinks() {
  if (!S.settings) return;
  const value = $('linkProfile').value;
  $('linkProfile').replaceChildren(el('option', '', 'This profile'), ...S.profiles.filter(p => p.id !== S.me?.id).map(p => { const o = el('option', '', p.name + (p.locked ? ' · locked' : '')); o.value = p.id; return o; }));
  $('linkProfile').firstChild.value = ''; $('linkProfile').value = value;
  $('linkSpaces').replaceChildren(...S.spaces.map(s => { const o = el('option', '', s.label); o.value = s.id; return o; }));
  const list = S.settings.links.rules;
  $('linkRules').replaceChildren(...list.map((r, i) => {
    const li = el('li', '', null, el('span', 'rule-text', r.domain + ' → ' + routeLabel(r)));
    for (const [label, delta] of [['Move up', -1], ['Move down', 1]]) {
      const b = button(delta < 0 ? '↑' : '↓', 'btn quiet', label, () => { const next = [...list]; [next[i], next[i + delta]] = [next[i + delta], next[i]]; save('links', { rules: next }, 'links', 'Saved'); });
      b.disabled = i + delta < 0 || i + delta >= list.length; li.append(b);
    }
    li.append(button('Remove', 'btn quiet', 'Remove rule for ' + r.domain, () => save('links', { rules: list.filter((_, n) => n !== i) }, 'links', 'Saved')));
    return li;
  }));
}
function wireLinks() {
  $('linkRuleForm').onsubmit = async e => {
    e.preventDefault();
    const rules = window.EpochLinkRules.rules([...S.settings.links.rules, { domain: $('linkDomain').value.trim(), profile: $('linkProfile').value, space: $('linkSpace').value.trim(), target: $('linkTarget').value }]);
    if (!rules) return say('links', 'Enter a hostname and a target', 'err');
    const r = await call(api.settings.set('links', { rules }));
    if (!r.ok) return fail('links', r);
    S.settings.links = r.value; $('linkDomain').value = ''; renderLinks(); say('links', 'Saved');
  };
  $('linkTestForm').onsubmit = e => {
    e.preventDefault(); const url = $('linkTestUrl').value.trim();
    if (!window.EpochLinkRules.webUrl(url)) { $('linkTestResult').textContent = 'Enter an http or https URL'; return; }
    const rule = !S.me?.id.startsWith('incognito-') && window.EpochLinkRules.match(url, S.settings.links.rules);
    $('linkTestResult').textContent = rule ? routeLabel(rule) : 'This profile · Current space · Tab';
  };
}

const RENDER = { links: renderLinks, siteApps: renderSiteApps, navigation: renderBrowsing, sidebar: renderSidebarSettings, safeBrowsing: renderSafe, search: renderSearch, downloads: renderDownloads, blocker: renderBlocker, ai: renderAi, pip: renderBrowsing, spellcheck: renderBrowsing,
  chat: renderChat, ghost: renderGhost, vault: renderVaultSetting, bookmarks: renderBookmarks, translation: () => window.EpochAISettings.defaults(), agent: renderSteps, agentModel: () => window.EpochAISettings.defaults(), agentSites: renderAgentSites, weather: renderWeather, reasoning: () => window.EpochAISettings.defaults(), googleSignIn: () => { $('googleSignInOn').checked = S.settings.googleSignIn.enabled; }, fadeSleepingTabs: renderBrowsing };

async function start() {
  if (!api) { $('settings').replaceChildren(el('p', 'empty', 'Open in Epoch')); return; }
  const [r, pr] = await Promise.all([call(api.settings.get()), call(api.ai.providers(true))]);
  if (!r.ok) { $('settings').replaceChildren(el('p', 'empty', 'Settings could not load')); return; }
  S.settings = r.settings;
  S.defaultsDir = typeof r.defaultsDownloadsDir === 'string' ? r.defaultsDownloadsDir : '';
  S.presets = pr.ok ? normProviders(pr) : FALLBACK();
  S.agentDefault = pr.current?.agent;
  S.loadedMode = r.settings.ai.mode;
  // --scope user: every project folder, not only the one Claude Code was in; --name: the name the approval card shows
  const bridge = ' -- node ' + JSON.stringify(typeof r.mcpBridge === 'string' ? r.mcpBridge : 'bin/epoch-mcp.js') + ' --name ';
  $('mcpCmd').textContent = 'claude mcp add --scope user epoch' + bridge + 'claude-code';
  $('mcpCodex').textContent = 'codex mcp add epoch' + bridge + 'codex';
  // pass 4.5: settings:get names this window's profile and its spaces; the lists below refresh themselves
  if (r.profile && typeof r.profile.id === 'string') { S.me = { ...r.profile, current: true }; S.profiles = [S.me]; renderProfiles(); }
  S.spaces = normSpaces(r.spaces);
  wireSafe(); buildEngines(); wireProfiles(); wireStartPage(); wireWeather(); wireDownloads(); wireBrowsing(); wireAi(); wireAgentSites(); wireCaps(); wireSteps(); wirePlans(); wireSections(); wireLoginForm(); wireWallet();
  wireSidebarSettings(); wireLinks();
  $('googleSignInOn').addEventListener('change', async e => {
    const r = await call(api.settings.set('googleSignIn', { enabled: e.target.checked }));
    if (r.ok) S.settings.googleSignIn = r.value; else say('googleSignIn', r.message || 'Setting could not be saved', 'err');
    RENDER.googleSignIn();
  });
  wireClear(); fillClearSpaces();
  $('annoyancesOn').addEventListener('change', e => setBlocker({ annoyances: e.target.checked }, ''));
  $('aiMarkedOn').addEventListener('change', e => setBlocker({ aiMarked: e.target.checked }, ''));
  $('blockOn').addEventListener('change', e => setBlocker({ enabled: e.target.checked }, e.target.checked ? '✓ blocking ads and trackers' : '✓ blocking is off'));
  $('listsUpdate').addEventListener('click', updateLists);
  renderAbout(r.about || {});
  for (const fn of Object.values(RENDER)) fn();
  api.on('settings:changed', ({ key, value } = {}) => {
    if (key === 'aiFeatures') {
      if (value.enabled) updateAgentDefault();
      else { ++agentVersion; S.agentDefault = null; }
    }
    if (!RENDER[key]) return;
    S.settings[key] = value;
    if (key === 'agentModel' || (key === 'ai' && value.mode === S.loadedMode)) updateAgentDefault();
    RENDER[key]();
  });
  api.on('usage:update', () => loadUsage());
  api.on('key:expiring', () => loadProviders());
  api.on('keys:update', () => { loadSafeKey(); renderKey(); loadProviders(); });
  api.on('mcp:update', d => renderAgents(d && d.agents));
  api.on('profiles:update', setProfiles);
  api.on('sources:update', d => setSourceState(d && d.sources));
  api.on('startpage:update', d => { if (S.sp && d && d.prefs && typeof d.prefs === 'object') { S.sp.prefs = d.prefs; renderStartPage(); } });
  api.on('key:rejected', ({ slot, host, message, cleared } = {}) => {
    if (cleared) { S.rejected.delete(slot); return loadProviders(); } // the key worked again
    if (typeof slot === 'string') S.rejected.add(slot);
    say('prov', `${host || 'a provider'} rejected its key${message ? ' · ' + message : ''} · paste a new one`, 'err');
    loadProviders();
  });
  newColours(); renderStartPage();
  loadProfiles(); loadSpaces(); loadStartPage(); loadWeather();
  loadPerms(); loadWarnDays(); loadCaps(); loadPlans(); loadUsage(); loadVault(); if (S.settings.vault.onepassword) loadOpStatus(false); loadWallet(); loadAgents(); loadLists(); loadStorage(); // §209
  // things change in the bar while this tab is hidden: refresh when it comes back; a revealed password never outlives a hide
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { document.querySelectorAll('#logins input').forEach(e => { e.value = ''; }); disarmOpClear(); loadVault(); closeLoginForm(); closeWalletForms(); return; }
    loadPerms(); loadProviders(); loadUsage(); loadPlans(); loadAgents(); loadProfiles(); loadSpaces(); loadStartPage(); loadWeather(); loadLists();
    if (S.settings.vault.onepassword) loadOpStatus(false);
  });
}

start();

function panelLooks(look) { epochPanelPresets.setSymbols(look.panelSymbols); if (S.settings.sidebar) renderSidebarSettings(); }
if (api) {
  api.on('looks:update', panelLooks);
  call(api.looks.get()).then(r => { if (r.ok) panelLooks(r); });
}

function renderSiteApps() {
  $('installedApps').replaceChildren(...S.settings.siteApps.map(a => {
    const row = el('li', 'row'), icon = el('span', 'settings-panel-icon'), name = el('input', 'field');
    epochPanelPresets.paintIcon(icon, a); name.value = a.name; name.maxLength = 40; name.setAttribute('aria-label', 'App name');
    row.append(icon, name);
    for (const [op, label] of [['open', 'Open'], ['rename', 'Rename'], ['uninstall', 'Uninstall']]) {
      const b = el('button', 'btn quiet', label); b.type = 'button';
      b.onclick = async () => {
        if (op === 'uninstall' && b.dataset.confirm !== 'yes') { b.dataset.confirm = 'yes'; b.textContent = 'Remove app and data?'; return; }
        b.disabled = true;
        try { const r = await call(api.settings.set('siteAppAction', { id: a.id, op, name: name.value.trim(), confirmed: op === 'uninstall' })); $('st-apps').textContent = r.ok ? '' : r.message || 'Could not update app'; }
        finally { b.disabled = false; }
      };
      row.append(b);
    }
    return row;
  }));
  $('appsEmpty').hidden = S.settings.siteApps.length > 0;
}

// The permission list owns this small appended surface.
const externalAppsScript = document.createElement('script'); externalAppsScript.src = 'external-apps.js'; document.body.append(externalAppsScript);
