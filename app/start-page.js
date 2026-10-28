// The start page (road.html) as the first command source: its dashboard commands (/work /personal /studio /home)
// always show in the bar; the rest (/time /weather /car /pull /tweak) only while "Show in bar" is on for the profile.
// Its panel (bar on the home tab, and settings) sets time, weather, car, cursor effect and the tweak values, saved per
// profile in start-page.json and applied to every home tab through window.dotRun (plus the tweak inputs, 17.8.3).
// Main process; Electron is never required here. OWNER: BAR builder (pass 4.5; built by the integrator). Contract:
// ARCHITECTURE.md 17.8. road.html is never edited: only its own bridge and its own tweak inputs are used.
// Self-check (fake tab managers, temp dirs): node start-page.js
'use strict';
const path = require('node:path');
const { readJson, writePrivate } = require('./store');

const SOURCE_ID = 'start-page';
const HINT = 'Start-page command · turn on Show in bar in Settings › Start page';
const CORE_COMMANDS = Object.freeze(['/work', '/personal', '/studio', '/home']); // dashboards: always in the bar (source 'dot')
const PREF_KEYS = Object.freeze(['time', 'weather', 'car', 'pull', 'speed', 'depth', 'dot', 'force', 'accent']);
const WORD_KEYS = ['time', 'weather', 'car', 'pull'];      // set by an exact command: '/time dusk'
const RANGE_KEYS = { speed: 'speed', depth: 'depth', dot: 'spacing' }; // pref -> the page's own tweak input id
const FILE = 'start-page.json';
const SPEED = 2.5; // Dot's default art speed when the profile has saved none
const WORD = /^[a-z0-9][a-z0-9-]{0,31}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const fail = (error, message) => ({ ok: false, error, message });

const norm = s => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');
/** Is this start-page command one of the dashboards that always show? */
function isCore(cmd) { return CORE_COMMANDS.includes(norm(cmd)); }

const emptyPrefs = () => Object.fromEntries(PREF_KEYS.map(k => [k, null]));

/**
 * The page's options from what one home tab reports (dotState().commands + the tweak inputs and swatches), checked.
 * @returns {object|null} {time:[…], weather:[…], car:[…], pull:[…], speed:{min,max,step}, depth, dot, accents:[…]}
 */
function optionsFrom(commands, tweak) {
  if (!Array.isArray(commands)) return null;
  const o = {};
  for (const k of WORD_KEYS) {
    o[k] = [...new Set(commands.map(c => norm(c && c.c)).filter(c => c.startsWith('/' + k + ' ')).map(c => c.slice(k.length + 2)).filter(v => WORD.test(v)))].slice(0, 40);
  }
  const range = r => (r && [r.min, r.max, r.step].every(Number.isFinite) && r.max > r.min && r.step > 0 && r.step <= r.max - r.min ? { min: r.min, max: r.max, step: r.step } : null);
  for (const k of Object.keys(RANGE_KEYS)) o[k] = range(tweak && tweak[k]);
  if (o.speed) o.speed.max = Math.max(3, o.speed.max); // road's speed handler accepts 3× even though its slider stops at 2×
  o.accents = [...new Set((tweak && Array.isArray(tweak.accents) ? tweak.accents : []).filter(c => typeof c === 'string' && HEX.test(c)).map(c => c.toLowerCase()))].slice(0, 12);
  return o;
}

/** A value the panel may store for key under these options: the value (normalised), or undefined when refused. null = Dot's default (speed 2.5×; otherwise the page's default). */
function check(key, value, o) {
  if (!PREF_KEYS.includes(key)) return undefined;
  if (value === null) return null;
  if (key === 'force') return typeof value === 'boolean' ? value : undefined;
  if (!o) return undefined;
  if (WORD_KEYS.includes(key)) return typeof value === 'string' && o[key].includes(value) ? value : undefined;
  if (key === 'accent') return typeof value === 'string' && o.accents.includes(value.toLowerCase()) ? value.toLowerCase() : undefined;
  const r = o[key];
  if (!r || typeof value !== 'number' || !Number.isFinite(value) || value < r.min - 1e-9 || value > r.max + 1e-9) return undefined;
  const n = (value - r.min) / r.step;
  return Math.abs(n - Math.round(n)) < 1e-6 ? Math.round((r.min + Math.round(n) * r.step) * 1000) / 1000 : undefined;
}

/** The main-world snippet for the tweak values: only checked numbers, a boolean and a listed hex colour go in. */
function tweakSnippet(prefs) {
  const ranges = Object.entries(RANGE_KEYS).filter(([k]) => typeof prefs[k] === 'number').map(([k, id]) => [id, prefs[k]]);
  const force = typeof prefs.force === 'boolean' ? prefs.force : null, accent = typeof prefs.accent === 'string' && HEX.test(prefs.accent) ? prefs.accent : null;
  if (!ranges.length && force === null && !accent) return null;
  // the swatch handler is called directly: a click could be swallowed by the page's skip-the-animation listener
  return `(() => { for (const [id, v] of ${JSON.stringify(ranges)}) { const e = document.getElementById(id); if (e) { e.value = String(v); if (id === 'speed' && v > +e.max && typeof e.oninput === 'function') e.oninput({ target: { value: v } }); else e.dispatchEvent(new Event('input')); } }
  const f = document.getElementById('force'), force = ${JSON.stringify(force)}; if (f && force !== null) { f.checked = force; f.dispatchEvent(new Event('change')); }
  const a = ${JSON.stringify(accent)}, sw = document.getElementById('swatches'), b = a && sw && [...sw.querySelectorAll('button[data-c]')].find(x => x.dataset.c.toLowerCase() === a);
  if (b && typeof sw.onclick === 'function') sw.onclick({ target: b }); return true; })()`;
}
// What the scene shows now (pass 4.6: the panel marks the current choice even when the owner never set one). Read only,
// from the page's own state object; every value is checked against the options before it leaves main.
const CURRENT_READ = `/* scene state */ (() => { try { const s = typeof S === 'object' && S ? S : null;
  return s ? { time: s.time, weather: s.weather, car: s.car, pull: s.pull, speed: s.speed, depth: s.depth, dot: s.dot, force: s.force, accent: s.accent } : null; } catch { return null; } })()`;
const TWEAK_READ = `(() => { const r = id => { const e = document.getElementById(id); return e ? { min: +e.min, max: +e.max, step: +e.step } : null; };
  return { speed: r('speed'), depth: r('depth'), dot: r('spacing'), accents: [...document.querySelectorAll('#swatches button[data-c]')].map(b => b.dataset.c) }; })()`;

// ---- per profile: start-page.json {v:1, showInBar, prefs} ----
let ctx = null;
const tabsOf = P => require('./tabs').of(P);
const options = new Map(); // profile id -> options read from one of its home tabs (null until one could be read)

function create(c = {}) {
  const file = c.userData ? path.join(c.userData, FILE) : null;
  const d = file ? readJson(file, 64 * 1024) : null;
  const ok = d && d.v === 1 && typeof d === 'object';
  const state = { showInBar: !!ok && d.showInBar === true, prefs: emptyPrefs() };
  if (ok && d.prefs && typeof d.prefs === 'object') {
    for (const k of PREF_KEYS) { // re-checked against the options once a home tab is read; shapes only here
      const v = d.prefs[k];
      if (v === null || v === undefined) continue;
      if (k === 'force' ? typeof v === 'boolean' : WORD_KEYS.includes(k) ? typeof v === 'string' && WORD.test(v) : k === 'accent' ? typeof v === 'string' && HEX.test(v) : Number.isFinite(v)) state.prefs[k] = v;
    }
  }
  const save = () => { if (file) writePrivate(file, JSON.stringify({ v: 1, showInBar: state.showInBar, prefs: state.prefs })); };
  return { state, save, dispose() {} };
}
const of = require('./profiles').scoped(create, { incognito: 'base' }); // incognito: the parent's start-page prefs

/** Every home tab of P's window (all spaces). */
function homeTabs(P) {
  const m = tabsOf(P);
  if (!m) return [];
  return Object.values(m.listAll().spaces).flatMap(s => s.tabs).filter(t => t.isHome).map(t => t.id);
}

/** Read (and cache) P's options from one home tab. @returns {Promise<object|null>} */
async function readOptions(P, tabId) {
  const m = tabsOf(P);
  if (!m) return options.get(P.id) || null;
  for (const id of tabId != null ? [tabId] : homeTabs(P)) {
    try {
      const st = await m.homeState(id), wc = m.wcOf(id);
      const o = optionsFrom(st && st.commands, wc ? await wc.executeJavaScript(TWEAK_READ) : null);
      if (o) { options.set(P.id, o); return o; }
    } catch {}
  }
  return options.get(P.id) || null;
}

/** The scene's current values from one of P's home tabs, each checked (a value off the options reads null). @returns {Promise<object|null>} */
async function readCurrent(P, tabId) {
  const m = tabsOf(P), o = P && options.get(P.id);
  if (!m || !o) return null;
  for (const id of tabId != null ? [tabId] : homeTabs(P)) {
    try {
      const wc = m.wcOf(id), raw = wc ? await wc.executeJavaScript(CURRENT_READ) : null;
      if (raw && typeof raw === 'object') return Object.fromEntries(PREF_KEYS.map(k => [k, check(k, raw[k], o) ?? null]));
    } catch {}
  }
  return null;
}

/**
 * tabs' onHomeReady (main): apply P's saved prefs to that home tab: exact page commands for time, weather, car and
 * cursor effect, then one snippet for the tweak values. Every value is checked against the page's options first.
 * Then the bar's panel hears what the scene shows (startpage:update {prefs, current}), unless quiet (set() says it).
 */
async function apply(P, tabId, { quiet = false } = {}) {
  const m = tabsOf(P);
  if (!m || !P) return;
  let st;
  try { st = of(P).state; } catch { return; } // a locked profile: nothing yet
  const o = await readOptions(P, tabId);
  if (!o) return;
  try {
    const cmds = (await m.homeState(tabId)).commands.map(c => c.c);
    for (const k of WORD_KEYS) {
      const v = check(k, st.prefs[k], o), cmd = v ? `/${k} ${v}` : null;
      if (cmd && cmds.includes(cmd)) await m.homeRun(tabId, cmd); // only an exact command the page itself listed
    }
    const checked = Object.fromEntries(['speed', 'depth', 'dot', 'force', 'accent'].map(k => [k, check(k, st.prefs[k] ?? (k === 'speed' && o.speed ? Math.min(SPEED, o.speed.max) : null), o) ?? null]));
    const code = tweakSnippet(checked), wc = m.wcOf(tabId);
    if (code && wc) await wc.executeJavaScript(code);
    if (!quiet) tell(P, { prefs: { ...st.prefs }, current: await readCurrent(P, tabId) });
  } catch {} // the tab closed or navigated meanwhile
}
/** startpage:update to P's bar and settings. */
function tell(P, data) { const c = pc(P); if (c) { try { c.send('startpage:update', data); c.sendTo('settings', 'startpage:update', data); } catch {} } }

const pc = P => (ctx && P && typeof ctx.forProfile === 'function' ? ctx.forProfile(P) : ctx);

/** startpage:set: check, save, apply to every home tab of P (a reset reloads them, then applies Dot's defaults). */
async function set(P, key, value, { fromPlugin = false } = {}) {
  if (!PREF_KEYS.includes(key)) return fail('bad-input', 'unknown start-page setting');
  let o = options.get(P.id) || await readOptions(P);
  if (fromPlugin && require('./plugins').entries.has('road')) {
    const schema = require('./plugins').of(P).current('road').manifest.settings;
    o = { ...Object.fromEntries(WORD_KEYS.map(k=>[k,schema[k]?.enum || []])), ...Object.fromEntries(Object.keys(RANGE_KEYS).map(k=>[k,schema[k]])), accents:schema.accent?.enum || [] };
  }
  const v = check(key, value, o);
  if (v === undefined) return fail('bad-input', o || key === 'force' ? 'that is not one of the start page\'s choices' : 'open the start page once so Dot can read its options');
  const S = of(P);
  const was = S.state.prefs[key];
  S.state.prefs = { ...S.state.prefs, [key]: v };
  S.save();
  if (!fromPlugin && require('./plugins').entries.has('road')) { const ps = require('./plugins').of(P); const def = ps.current('road').manifest.settings[key]; if (def) ps.set('road', { settings: { [key]: v === null ? def.default : v } }, { fromRoad: true }); }
  const m = tabsOf(P);
  let reloading = false;
  for (const id of homeTabs(P)) {
    if (v === null && was !== null && m) { m.reload(id); reloading = true; } // onHomeReady applies the rest after the reload, and says what shows
    else await apply(P, id, { quiet: true });
  }
  const prefs = { ...S.state.prefs }, current = reloading ? null : await readCurrent(P);
  tell(P, { prefs, ...(current ? { current } : {}) });
  return { ok: true, prefs, ...(current ? { current } : {}) };
}

function register(c) {
  ctx = c;
  require('./command-sources').add({ id: SOURCE_ID, label: 'Start page', hint: HINT,
    commands: c.homeCommands, run:c.homeCommand,
    showInBar: P => !!P && of(P).state.showInBar === true && (!require('./plugins').isInitialized() || require('./plugins').entries.has('road') && require('./plugins').of(P).state('road').enabled),
    setShowInBar: (P, on) => { const S = of(P); S.state.showInBar = on === true; S.save(); if (require('./plugins').entries.has('road')) require('./plugins').of(P).set('road', { showInBar: on === true }, { fromRoad: true }); } });
  c.handle('startpage:get', async (_p, { profile } = {}) => {
    const S = of(profile), o = options.get(profile.id) || await readOptions(profile);
    // current: what the scene shows now (null when no home tab could be read), so the panel can mark it
    return { ok: true, prefs: { ...S.state.prefs }, options: o, showInBar: S.state.showInBar, current: await readCurrent(profile) };
  }, ['shell', 'settings']);
  c.handle('startpage:set', ({ key, value }, { profile } = {}) => set(profile, key, value), ['shell', 'settings']);
}

module.exports = { SPEED, of, set, SOURCE_ID, HINT, CORE_COMMANDS, PREF_KEYS, isCore, apply, register, optionsFrom, check, tweakSnippet };

// node start-page.js : option reading and checks, the prefs round trip per profile, and apply's exact commands.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const os = require('node:os');
  assert.ok(isCore(' /Work ') && isCore('/home') && !isCore('/time dusk') && !isCore('/tweak'));
  const commands = ['/work', '/home', '/time day', '/time dusk', '/time night', '/time auto', '/weather rain', '/car retro', '/car van',
    '/pull wave', '/pull repel', '/tweak', '/car <img src=x>'].map(c => ({ c, d: '' }));
  const tweak = { speed: { min: 0.5, max: 2, step: 0.1 }, depth: { min: 0, max: 1.5, step: 0.1 }, dot: { min: 0.6, max: 1.6, step: 0.1 },
    accents: ['#ff6a2b', '#6DFF8B', 'red', '#123'] };
  const o = optionsFrom(commands, tweak);
  assert.deepEqual(o.time, ['day', 'dusk', 'night', 'auto']); assert.deepEqual(o.car, ['retro', 'van'], 'a non-word choice never becomes an option');
  assert.deepEqual(o.accents, ['#ff6a2b', '#6dff8b']); assert.deepEqual(o.dot, { min: 0.6, max: 1.6, step: 0.1 });
  assert.equal(o.speed.max, 3);
  // Exercise road's actual handler with the native slider clamped to 2; its internal value and label still reach 3.
  const vm = require('node:vm'), road = fs.readFileSync(require('./paths').HOME_FILE, 'utf8');
  const speedInput = { max: 2, get value() { return this.v; }, set value(v) { this.v = Math.min(2, Number(v)); } }, label = {}, S = {};
  const sceneContext = vm.createContext({ S, $: id => id === '#speed' ? speedInput : label, document: { getElementById: id => id === 'speed' ? speedInput : null }, Event: class {} });
  vm.runInContext(road.match(/^\$\('#speed'\)\.oninput = .*$/m)[0], sceneContext);
  vm.runInContext(tweakSnippet({ speed: 3 }), sceneContext);
  assert.equal(speedInput.value, 2); assert.equal(S.speed, 3); assert.equal(label.textContent, '3×');
  assert.equal(optionsFrom(null), null);
  assert.equal(optionsFrom(commands, { speed: { min: 2, max: 1, step: 1 } }).speed, null);
  // checks: only listed choices, numbers on the grid and in range, booleans for force, null = the page's default
  assert.equal(check('time', 'dusk', o), 'dusk'); assert.equal(check('time', 'noon', o), undefined); assert.equal(check('time', null, o), null);
  assert.equal(check('car', '<img src=x>', o), undefined); assert.equal(check('accent', '#6DFF8B', o), '#6dff8b'); assert.equal(check('accent', 'red', o), undefined);
  assert.equal(check('speed', 1.2, o), 1.2); assert.equal(check('speed', 1.25, o), undefined); assert.equal(check('speed', 5, o), undefined);
  assert.equal(check('speed', '1', o), undefined); assert.equal(check('force', true, null), true); assert.equal(check('force', 'yes', o), undefined);
  assert.equal(check('nope', 1, o), undefined); assert.equal(check('time', 'day', null), undefined, 'no options read yet');
  // the snippet carries only checked values (JSON), never page text
  const code = tweakSnippet({ speed: 1.2, depth: null, dot: 0.8, force: false, accent: '#6dff8b' });
  assert.ok(code.includes('[["speed",1.2],["spacing",0.8]]') && code.includes('force = false') && code.includes('"#6dff8b"'));
  assert.equal(tweakSnippet({ speed: null, force: null, accent: 'javascript:x' }), null);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-startpage-'));
  (async () => {
    try {
      const pr = require('./profiles');
      await pr.init(tmp);
      const A = pr.fallback(), B = (await pr.create({ name: 'B' })) && pr.list()[1];
      // fake tab managers: one home tab each; record what runs in the page
      const ran = { [A.id]: [], [B.id]: [] }, reloads = [];
      const vm = require('node:vm');
      const scene = { time: 'auto', weather: 'clear', car: 'retro', pull: 'wave', speed: 1, depth: 1, dot: 1, force: false, accent: '#FF6A2B', extra: 'x' };
      const page = id => ({ executeJavaScript: async js => {
        if (js.includes('/* scene state */')) { ran[id].push('current'); return { ...scene }; }
        if (js.includes('return e ?')) { ran[id].push('read'); return tweak; }
        ran[id].push('snippet');
        const speed = { max: 2, get value() { return this.v; }, set value(v) { this.v = Math.min(2, Number(v)); }, oninput(e) { scene.speed = Number(e.target.value); }, dispatchEvent() { this.oninput({ target: this }); } };
        return vm.runInNewContext(js, { document: { getElementById: key => key === 'speed' ? speed : null }, Event: class {} }); } });
      const fake = P => ({ listAll: () => ({ spaces: { home: { tabs: [{ id: 1, isHome: true }, { id: 2, isHome: false }] } } }),
        homeState: async () => ({ commands }), wcOf: () => page(P.id), homeRun: async (_id, cmd) => ran[P.id].push(cmd), reload: id => reloads.push([P.id, id]) });
      require('./tabs').of = P => (P === A || P === B ? fake(P) : null);
      const h = {}, sent = [];
      register({ handle: (ch, fn, from) => { h[ch] = { fn, from }; },
        forProfile: P => ({ send: (ch, d) => sent.push([P.id, ch, d]), sendTo: (k, ch, d) => sent.push([P.id, k + ' ' + ch, d]) }) });
      await apply(A, 1, { quiet: true });
      let r = await h['startpage:get'].fn({}, { profile: A });
      assert.ok(r.ok && r.showInBar === false && r.options.car.includes('van') && Object.values(r.prefs).every(v => v === null));
      // pass 4.6: what the scene shows now, checked against the options (an unknown value reads null, nothing extra)
      assert.deepEqual(r.current, { time: 'auto', weather: null, car: 'retro', pull: 'wave', speed: 2.5, depth: 1, dot: 1, force: false, accent: '#ff6a2b' });
      scene.car = 'van';
      assert.equal((await h['startpage:set'].fn({ key: 'car', value: 'bus' }, { profile: A })).error, 'bad-input');
      ran[A.id].length = 0;
      r = await h['startpage:set'].fn({ key: 'car', value: 'van' }, { profile: A });
      assert.ok(r.ok && r.prefs.car === 'van');
      assert.deepEqual(ran[A.id].filter(x => x.startsWith('/')), ['/car van'], 'only the exact page command');
      r = await h['startpage:set'].fn({ key: 'speed', value: 1 }, { profile: A });
      assert.ok(r.ok && ran[A.id].includes('snippet') && r.current.speed === 1, 'an explicit saved 1× wins');
      await apply(A, 1, { quiet: true });
      assert.equal(scene.speed, 1, 'a home load keeps the saved speed');
      assert.deepEqual(sent.filter(s => s[1] === 'startpage:update').map(s => s[0]), [A.id, A.id], 'to A\'s bar only');
      assert.equal(sent.filter(s => s[1] === 'startpage:update')[0][2].current.car, 'van', 'the panel hears what the scene shows');
      assert.ok(sent.some(s => s[1] === 'settings startpage:update'));
      // persisted per profile; B untouched
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(A.dir, FILE), 'utf8')).prefs.car, 'van');
      assert.equal((fs.statSync(path.join(A.dir, FILE)).mode & 0o777), 0o600);
      assert.equal((await h['startpage:get'].fn({}, { profile: B })).prefs.car, null);
      // a reset reloads A's home tabs; onHomeReady reapplies Dot's defaults
      r = await h['startpage:set'].fn({ key: 'car', value: null }, { profile: A });
      assert.ok(r.ok && r.prefs.car === null); assert.deepEqual(reloads, [[A.id, 1]]);
      await h['startpage:set'].fn({ key: 'speed', value: null }, { profile: A });
      await apply(A, 1, { quiet: true });
      assert.equal(scene.speed, 2.5, "resetting speed restores Dot's default");
      assert.equal(of(A).state.prefs.speed, null, 'the default is not saved as an owner preference');
      // Show in bar: per profile, through command-sources, saved
      const sources = require('./command-sources');
      assert.equal(sources.showInBar(A, SOURCE_ID), false);
      assert.ok(sources.set(A, SOURCE_ID, true).ok && sources.showInBar(A, SOURCE_ID) && !sources.showInBar(B, SOURCE_ID));
      assert.equal(JSON.parse(fs.readFileSync(path.join(A.dir, FILE), 'utf8')).showInBar, true);
      // apply on a home load: the saved prefs, exact commands only, then the snippet
      ran[B.id].length = 0;
      await h['startpage:set'].fn({ key: 'time', value: 'dusk' }, { profile: B });
      ran[B.id].length = 0;
      sent.length = 0;
      await apply(B, 1);
      assert.deepEqual(ran[B.id].filter(x => x.startsWith('/')), ['/time dusk']);
      assert.deepEqual(sent.filter(s => s[1] === 'startpage:update').map(s => [s[0], s[2].prefs.time, !!s[2].current]), [[B.id, 'dusk', true]], 'a home load tells B\'s bar');
      // a hand-edited file with junk keeps only well-shaped values
      fs.writeFileSync(path.join(B.dir, FILE), JSON.stringify({ v: 1, showInBar: 'yes', prefs: { car: 'x y', speed: 'fast', force: true, accent: '#zzzzzz' } }));
      const fresh = create({ userData: B.dir });
      assert.deepEqual([fresh.state.showInBar, fresh.state.prefs.car, fresh.state.prefs.speed, fresh.state.prefs.force, fresh.state.prefs.accent], [false, null, null, true, null]);
      console.log('start-page self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
