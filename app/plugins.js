// Local shared library; all selections, settings, edits and undo stacks belong to the calling profile.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const Colour = require('./colour');
const F = require('./plugin-format'), { readJson, writePrivate } = require('./store');
const N = 10, copy = x => JSON.parse(JSON.stringify(x));
let ctx = null, library = '', trash = null;
const entries = new Map(), watchers = new Map(), instances = new Map(), listeners = new Set();
const fail = e => ({ ok: false, error: e.code || 'bad-input', message: e.message || String(e) });
const hash = s => crypto.createHash('sha256').update(JSON.stringify(s)).digest('hex');
const bytes = (s, f) => Buffer.from(s.files[f], 'base64').toString('utf8');
function emit(P, kind = 'look') {
  if (ctx) { const c = ctx.forProfile(P), d = { kind }; c.send('plugins:update', d); c.sendTo('settings', 'plugins:update', d); }
  for (const fn of listeners) fn(P, kind);
}
function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const LATER = new Set(['hk-street']); // starters added after the first set: an existing library gets them once (.starters-v2)
function copyStarter(id, dest) {
  fs.cpSync(path.join(__dirname, 'plugin-starters', id), dest, { recursive: true });
  if (id === 'road') {
    fs.copyFileSync(require('./paths').HOME_FILE, path.join(dest, 'background.html'));
    fs.cpSync(path.join(require('./paths').SITE_DIR, 'cars'), path.join(dest, 'cars'), { recursive: true });
    const m = JSON.parse(fs.readFileSync(path.join(dest, 'epoch-plugin.json')));
    m.assets = fs.readdirSync(path.join(dest, 'cars')).filter(f => f.endsWith('.js')).map(f => 'cars/' + f);
    writePrivate(path.join(dest, 'epoch-plugin.json'), JSON.stringify(m));
  }
}
function starterSnapshot(id) {
  const s = F.snapshot(path.join(__dirname, 'plugin-starters', id));
  if (id === 'road') {
    s.files['background.html'] = fs.readFileSync(require('./paths').HOME_FILE).toString('base64');
    s.manifest.assets = fs.readdirSync(path.join(require('./paths').SITE_DIR, 'cars')).filter(f => f.endsWith('.js')).map(f => 'cars/' + f);
    for (const f of s.manifest.assets) s.files[f] = fs.readFileSync(path.join(require('./paths').SITE_DIR, f)).toString('base64');
  }
  return F.validateSnapshot(s);
}
function seed() {
  const marker = path.join(library, '.starters-v1'), v2 = path.join(library, '.starters-v2'); if (fs.existsSync(v2)) return;
  const starters = path.join(__dirname, 'plugin-starters'), fresh = !fs.existsSync(marker);
  for (const id of fs.readdirSync(starters)) {
    const dest = path.join(library, id); if (fs.existsSync(dest) || !fresh && !LATER.has(id)) continue;
    copyStarter(id, dest);
  }
  if (fresh) writePrivate(marker, '1');
  writePrivate(v2, '1');
}
// Known untouched releases (44, 46, and 46's street before flights to each sign) renew once; owner edits and per-profile settings stay.
const EARLIER = {
  road: ['8d182f4f58236b3353bbe718429e7846737a01e6eebfecf6375ca9f5de023fea'],
  'hk-street': ['a57a75e01ca5e40adc1208854d05a01217aaac8f696da2e714701a79aae3ef0e', 'ad34dad63cf04be8e17fd60d867129acc1d39d465390c65ae72b2d439e948602', '3c3f078b67e5b0dacf5ed0ae7c4185ec8681c16e2a55c89dd1a9762fe53abfca'],
  fade: ['791b3dbb1d034a66aae0dde5aadee0e025bd283026c6ecda50d54101d997804f', 'addd45e64fc6645514e5ff7cb06bc1688817ab88960a00a04af1b883ccd646be'],
  'dot-dissolve': ['a0af3494ad0237e0ad69e64d2a85a351a6c355e5f84db8f459cad9a908b80f84', 'b201ce19028e8d46735e9acf30ad24301ee7085317bc205a203122f3184e84bb'],
  'dot-dark': ['f7eaf972fa04ca884065a5b348518a41e8bd3134667e73ec73f56b506bb008be'],
  'dot-light': ['8c43d3c3a963f640422dc24b8ae5d946c60fef251f68ef01ba711845770b9897']
};
const earlier = (id, s) => !!EARLIER[id]?.includes(hash(s));
function renew() {
  const v5 = path.join(library, '.starters-v5'); if (fs.existsSync(v5)) return;
  for (const id of Object.keys(EARLIER)) { const dest = path.join(library, id); try { if (earlier(id, F.snapshot(dest))) { fs.rmSync(dest, { recursive: true }); copyStarter(id, dest); } } catch {} }
  writePrivate(v5, '1');
}
function seedMaterials() {
  const marker = path.join(library, '.starters-v6'); if (fs.existsSync(marker)) return;
  for (const id of ['dot-smoked', 'dot-instrument', 'dot-ink', 'dot-phosphor']) {
    const dest = path.join(library, id); if (!fs.existsSync(dest)) copyStarter(id, dest);
  }
  writePrivate(marker, '1');
}
// §233: identical at 3cc543a (§227) and 0db9bc0 (§232); keep EARLIER unchanged.
const MATERIAL_EARLIER = {
  "dot-smoked": [
    "0327200e2e24b3593275bdeb5d1043af2493a7bff4963691427da1e246bc0498"
  ],
  "dot-instrument": [
    "1aaa601f3ce34f16647da3eb201e8102032f396497385635c844f023d86aa21c"
  ],
  "dot-ink": [
    "b0ed020144a5d7c801176a088f665361ffd5a57a1588e175b86253a4c3f5b4d5"
  ],
  "dot-phosphor": [
    "202449169cfcdd59bc7d3039ea4a610ad7e121ca2e095d98d655374a2875f48b"
  ]
};
const earlierMaterial = (id, s) => !!MATERIAL_EARLIER[id]?.includes(hash(s));
// §426. Only exact snapshots of the bundled pre-rename starters (9006a1a) can follow the new brand.
// Use the installed copy in memory. Never replace a folder, owner edit, unpacked pointer or preview.
const BEFORE_EPOCH = {
  'dot-dark': 'b13a060cc026469d5d589770ae8eaebfc7d7495589c47330daa4d410c4c1af24',
  'dot-dissolve': 'ca6ab23e0b37e57e31970526f5be701d9059aa39dc465bf666a54967318cf39f',
  'dot-ink': '5984eacd88972ddc59ee7eb7e5a6d1ef12e11f67d20c6f5b07029675b72777b2',
  'dot-instrument': '9cdc6a0dccac744a8bfbd326aff707d6e7920de6c72a537e57034efb16d39617',
  'dot-light': 'a11a9e9e92636831f1d487eb68909a7011ba4d13b16b9c1d4dce82f90cbddc59',
  'dot-phosphor': '769830a2fcf8d736cde4757267169ca3204915c4c4ed8378f71d02af62ab4656',
  'dot-smoked': 'd6af2226d58ab3371f6c3c80bdd24bf3ac098a2a3b8a50313e8a0c60ebe8fd17',
  fade: '5b59c87705cc02f69634e0e3e2c2cb7d9782687fab2562d9e66f6b9e717bb42e',
  'hk-street': 'abf20007553ae0633e5b0e11646b747aaf3a80796ff62e318f01ecdacf826cf0',
  paper: '57a38fcbbbedca7e277947ddfd80412716caede58efa61244c212914c2130aba',
  road: '600717a89245cb7b1fcfa59ec8ed0e05d3adeb015338fc40d6ea6b98461365ec'
};
const beforeEpoch = (id, s) => s.manifest.author === 'Dot' && BEFORE_EPOCH[id] === hash(s);
function installedSnapshot(source, dir) {
  const s = F.snapshot(source), id = s.manifest.id;
  return dir === source && beforeEpoch(id, s) ? starterSnapshot(id) : s;
}
function renewModes() {
  const marker = path.join(library, '.starters-v7'); if (fs.existsSync(marker)) return;
  for (const id of Object.keys(MATERIAL_EARLIER)) {
    const dest = path.join(library, id);
    try {
      const s = F.snapshot(dest);
      const mf = F.manifestFile(dest);
      // Extra owner files (including unpacked pointers) must never be removed by renewal.
      if (!fs.lstatSync(dest).isSymbolicLink() && earlierMaterial(id, s) && fs.readdirSync(dest).sort().join() === [mf, ...Object.keys(s.files)].sort().join() && fs.readFileSync(path.join(dest, mf), 'utf8') === fs.readFileSync(path.join(__dirname, 'plugin-starters', id, 'epoch-plugin.json'), 'utf8').replace('"author": "Epoch"', '"author": "Dot"')) {
        fs.rmSync(dest, { recursive: true }); copyStarter(id, dest);
      }
    } catch {} // missing, edited and invalid packages stay exactly as they are
  }
  writePrivate(marker, '1');
}
function watch(id, dir) {
  if (watchers.has(id)) { const w = watchers.get(id); w.close(); }
  let timer;
  try { const w = fs.watch(dir, { recursive: true }, () => { clearTimeout(timer); timer = setTimeout(() => { try { reload(id); } catch (e) { const item = entries.get(id); if (item) item.error = e.message; for (const s of instances.values()) emit(s.P, 'error'); } }, 180); });
    w.on('error',()=>{const item=entries.get(id);if(item)item.error='plugin folder watcher stopped · Reload to retry';clearTimeout(timer);w.close();watchers.delete(id);for(const s of instances.values())emit(s.P,'error');});
    w.unref(); watchers.set(id, { close() { clearTimeout(timer); w.close(); } }); } catch {}
}
function scan() {
  for (const d of fs.readdirSync(library, { withFileTypes: true })) if (d.isDirectory() && F.ID.test(d.name)) {
    const dir = path.join(library, d.name); let source=dir;
    try {
      // A dev pointer is Epoch-owned metadata in the library, never a symlink in a package.
      const link = readJson(path.join(dir, '.unpacked.json'), 8192); source = link && typeof link.path === 'string' && path.isAbsolute(link.path) ? link.path : dir;
      const s = installedSnapshot(source, dir); if (s.manifest.id !== d.name) F.error('manifest id differs from library folder');
      entries.set(d.name, { dir, source, snapshot: s, dev: source !== dir }); watch(d.name, source);
    } catch (e) { entries.set(d.name, { dir, source, dev:source!==dir, error: e.message }); }
  }
}
function init(root, { starters = true } = {}) {
  library = path.join(root, 'Shared', 'plugins'); fs.mkdirSync(library, { recursive: true, mode: 0o700 });
  if (starters) { seed(); renew(); seedMaterials(); renewModes(); for(const name of require('./skills').BUILTINS){ const id='skill-'+name,dest=path.join(library,id); if(!fs.existsSync(dest))fs.cpSync(path.join(__dirname,'plugin-starters',id),dest,{recursive:true}); } } scan();
}
function reload(id) {
  if(require('./skills').builtin(id))F.error('built-in skills are read-only');
  const item = entries.get(id); if (!item) F.error('plugin not found');
  const s = installedSnapshot(item.source || item.dir, item.dir); if (s.manifest.id !== id) F.error('plugin id cannot change on reload');
  item.snapshot = s; delete item.error;
  if(!watchers.has(id))watch(id, item.source || item.dir); addSource(id);
  for (const st of instances.values()) { if (st.data.plugins[id]) st.sync(id); emit(st.P); }
  return { ok: true };
}
function loadUnpacked(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) F.error('choose a local plugin folder');
  const source = fs.realpathSync(folder), s = F.snapshot(source), id = s.manifest.id;
  if (entries.has(id)) F.error('a plugin with this id is already in the library; reload it instead');
  const dir = path.join(library, id); fs.mkdirSync(dir, { mode: 0o700 });
  writePrivate(path.join(dir, '.unpacked.json'), JSON.stringify({ path: source }));
  entries.set(id, { dir, source, snapshot: s, dev: true }); watch(id, source); addSource(id);
  for (const st of instances.values()) emit(st.P, 'library');
  return { ok: true, id };
}
function defaults() { return { v: 1, starters: 2, liveEditing: true, theme: 'dot-dark', mode: 'system', colors: {}, background: 'hk-street', skins: {}, layout: { position: 'top', autoHide: false, verticalTabs: false, compact: false }, auto: { mode: 'off', day: 'dot-light', night: 'dot-dark', schedule: [] }, transitions: { default: 'hk-street', random: [], pairs: {} }, lookVersions: [], plugins: {}, accentImages: {} }; }
function options(value, { loading = false } = {}) {
  if (!F.plain(value) || !Object.keys(value).length || Object.keys(value).some(k => ['__proto__', 'constructor', 'prototype'].includes(k))) F.error('invalid plugin options');
  const d = defaults(), out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === 'accentImages') { if (!F.plain(v) || Object.keys(v).length > 100 || Object.entries(v).some(([theme, id]) => !themeId(theme) || !/^[a-f0-9]{32}$/.test(id))) F.error('invalid accent images'); }
    else if (k === 'mode') { if (!['system', 'light', 'dark'].includes(v)) F.error('invalid look mode'); }
    else if (k === 'colors') {
      if (!F.plain(v) || Object.keys(v).length > 50 || Object.entries(v).some(([id, colors]) => ['__proto__', 'constructor', 'prototype'].includes(id) || !F.ID.test(id) || !loading && !themeId(id) || !F.plain(colors) || Object.entries(colors).some(([key, color]) => ['__proto__', 'constructor', 'prototype'].includes(key) || !['main', 'second'].includes(key) || typeof color !== 'string' || !/^#[a-f0-9]{6}$/i.test(color)))) F.error('invalid look colours');
    }
    else if (k === 'liveEditing') { if (typeof v !== 'boolean') F.error('live editing must be on or off'); }
    else if (['theme', 'background'].includes(k)) { if (v !== '' && (typeof v !== 'string' || !F.ID.test(v) || !entries.get(v)?.snapshot?.manifest.provides.includes(k === 'theme' ? 'theme' : 'background'))) F.error('unknown ' + k); }
    else if (k === 'layout') {
      if (!F.plain(v) || Object.keys(v).some(x => !Object.hasOwn(d.layout, x)) || !['top', 'bottom'].includes(v.position) || ['autoHide', 'verticalTabs', 'compact'].some(x => typeof v[x] !== 'boolean')) F.error('invalid layout options');
    } else if (k === 'skins') {
      if (!F.plain(v) || Object.keys(v).some(x => !F.SURFACES.includes(x)) || Object.entries(v).some(([surface, ids]) => !Array.isArray(ids) || ids.length > 12 || new Set(ids).size !== ids.length || ids.some(id => !entries.get(id)?.snapshot?.manifest.entries.skin?.[surface]))) F.error('invalid skin selection');
    } else if (k === 'auto') {
      if (!F.plain(v) || Object.keys(v).some(x => !Object.hasOwn(d.auto, x)) || !['off', 'time', 'system', 'schedule'].includes(v.mode) || !themeId(v.day) || !themeId(v.night) || !Array.isArray(v.schedule) || v.schedule.length > 24 || v.schedule.some(r => !F.plain(r) || Object.keys(r).sort().join() !== 'at,theme' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.at) || !themeId(r.theme))) F.error('invalid automatic theme rules');
    } else if (k === 'transitions') {
      if (!F.plain(v) || Object.keys(v).some(x => !Object.hasOwn(d.transitions, x)) || !transitionId(v.default) || !Array.isArray(v.random) || v.random.length > 20 || v.random.some(x => !transitionId(x) || x === '') || !F.plain(v.pairs) || Object.keys(v.pairs).length > 100 || Object.entries(v.pairs).some(([pair, id]) => pair.length > 100 || !/^[^\x00-\x1f>]+>[^\x00-\x1f>]+$/.test(pair) || !transitionId(id))) F.error('invalid transition mix');
    } else F.error('unknown plugin option: ' + k);
    out[k] = k === 'colors' ? Object.fromEntries(Object.entries(v).filter(([id, colors]) => themeId(id) && Object.keys(colors).length).map(([id, colors]) => [id, copy(colors)])) : copy(v);
  }
  return out;
}
const themeId = id => typeof id === 'string' && !!entries.get(id)?.snapshot?.manifest.provides.includes('theme');
const transitionId = id => id === '' || typeof id === 'string' && !!entries.get(id)?.snapshot?.manifest.provides.includes('transition');
function create(c) {
  const P = c.profile, file = path.join(c.userData, 'plugins.json'), saved = readJson(file, 512 * 1024), data = defaults();
  if (saved && saved.v === 1) {
    for (const k of ['liveEditing', 'theme', 'mode', 'colors', 'background', 'skins', 'layout', 'auto', 'transitions', 'accentImages']) try { Object.assign(data, options({ [k]: saved[k] }, { loading: true })); } catch {}
    if (F.plain(saved.plugins)) for (const [id, v] of Object.entries(saved.plugins)) if (F.ID.test(id) && F.plain(v)) data.plugins[id] = { enabled: v.enabled === true, showInBar: v.showInBar === true, interactive: v.interactive !== false, sound: v.sound === true, settings: F.plain(v.settings) ? v.settings : {} };
    // Once per profile: the start page and transition still on the first starters' defaults move to the street (24.6).
    if (saved.starters !== 2 && entries.get('hk-street')?.snapshot) { if (data.background === 'road') data.background = 'hk-street'; if (data.transitions.default === 'fade') data.transitions.default = 'hk-street'; }
    if (Array.isArray(saved.lookVersions)) for (const row of saved.lookVersions.slice(-N)) try { data.lookVersions.push({ id: String(row.id).slice(0,40), at: Number(row.at), options: { mode: 'system', colors: {}, ...options(row.options, { loading: true }) } }); } catch {}
  }
  const edits = new Map(), editDir = path.join(c.userData, 'plugin-versions'); fs.mkdirSync(editDir, { recursive: true, mode: 0o700 });
  function save() { writePrivate(file, JSON.stringify(data)); }
  function state(id) {
    const item = entries.get(id); if (!item?.snapshot) F.error(item?.error || 'plugin not found');
    if (!Object.hasOwn(data.plugins, id)) {
      const legacy = id === 'road' ? readJson(path.join(c.userData, 'start-page.json'), 65536) : null;
      data.plugins[id] = { enabled: require('./skills').builtin(id) || ['dot-dark', 'dot-light', 'dot-smoked', 'dot-instrument', 'dot-ink', 'dot-phosphor', 'road', 'hk-street', 'fade', 'dot-dissolve'].includes(id), showInBar: legacy?.showInBar === true, interactive: true, sound: false, settings: F.plain(legacy?.prefs) ? Object.fromEntries(Object.entries(legacy.prefs).filter(([,v]) => v !== null)) : {} };
    }
    if(require('./skills').builtin(id))data.plugins[id].enabled=true;
    const s = data.plugins[id], schema = current(id).manifest.settings;
    s.settings = Object.fromEntries(Object.entries(schema).map(([k, def]) => { try { return [k, F.setting(def, s.settings[k] ?? def.default)]; } catch { return [k, def.default]; } }));
    return s;
  }
  function edit(id) {
    if (!F.ID.test(id)) F.error('invalid plugin id');
    if (!edits.has(id)) {
      const v = readJson(path.join(editDir, id + '.json'), 384 * 1024 * 1024); let e = { versions: [], pending: null, base: '' };
      if (v && Array.isArray(v.versions) && v.versions.length <= N) try {
        e.versions = v.versions.map(r => {
          const snapshot=F.validateSnapshot(r.snapshot);
          if(snapshot.manifest.id!==id || typeof r.id!=='string' || r.id.length>40 || !Number.isFinite(r.at) || typeof r.label!=='string' || r.label.length>80) F.error('invalid plugin version');
          if(r.prefs && (!F.plain(r.prefs) || ['enabled','showInBar','interactive','sound'].some(k=>typeof r.prefs[k]!=='boolean') || !F.plain(r.prefs.settings))) F.error('invalid version settings');
          return { ...r, snapshot };
        });
        e.base = typeof v.base === 'string' ? v.base : '';
        if (v.pending) { e.pending = F.validateSnapshot(v.pending); if(e.pending.manifest.id!==id) F.error('invalid preview id'); }
        if(typeof v.undoTarget==='string' && e.versions.some(r=>r.id===v.undoTarget))e.undoTarget=v.undoTarget;
      } catch { e = { versions: [], pending: null, base: '' }; }
      edits.set(id, e);
    }
    return edits.get(id);
  }
  function persist(id) { writePrivate(path.join(editDir, id + '.json'), JSON.stringify(edit(id))); save(); }
  function current(id) { if(require('./skills').builtin(id))return F.snapshot(path.join(__dirname,'plugin-starters',id)); const e = edit(id); return e.versions.at(-1)?.snapshot || entries.get(id)?.snapshot || F.error('plugin not found'); }
  function record(id, snapshot, label) {
    F.validateSnapshot(snapshot); if (snapshot.manifest.id !== id) F.error('patch cannot change plugin id');
    const e = edit(id); e.undoTarget = null; e.versions.push({ id: crypto.randomUUID(), at: Date.now(), label: String(label).slice(0, 80), snapshot: copy(snapshot) }); e.versions = e.versions.slice(-N); persist(id);
  }
  function sync(id) {
    const item = entries.get(id); if (!item?.snapshot) return;
    const e = edit(id), h = hash(item.snapshot), old = current(id), s = item.snapshot;
    if (e.base === h) return;
    if (!item.dev && BEFORE_EPOCH[id] && (e.base === BEFORE_EPOCH[id] || beforeEpoch(id, old)) && h === hash(starterSnapshot(id))) {
      if (!e.pending && beforeEpoch(id, old)) record(id, s, 'starter update');
      e.base = h; persist(id); return;
    }
    // A renewed library must also replace its untouched cached profile version, rather than wait as a code preview.
    if ((earlier(id, old) || earlierMaterial(id, old)) && h === hash(starterSnapshot(id))) {
      if (!e.pending || earlier(id, e.pending) || earlierMaterial(id, e.pending)) { e.pending = null; record(id, s, 'starter update'); }
      e.base = h; persist(id); return;
    }
    if (MATERIAL_EARLIER[id]?.includes(e.base) && h === hash(starterSnapshot(id)) && !earlierMaterial(id, old)) {
      e.base = h; persist(id); return; // the library renewed, but this profile has its own token edits
    }
    if (!e.versions.length) record(id, s, 'installed ' + s.manifest.version);
    else if (codeChanged(old, s)) { e.pending = copy(s); persist(id); }
    else record(id, s, 'local look edit');
    e.base = h; persist(id);
  }
  function list(dark = false) {
    return [...entries].map(([id, item]) => {
      if (!item.snapshot) return { id, error: item.error, name: id };
      sync(id); const s = state(id), m = current(id).manifest, e = edit(id);
      const parsed = m.entries.theme ? F.theme(JSON.parse(bytes(current(id), m.entries.theme))) : null;
      const resolved = parsed && effective(parsed, data, id, dark);
      const swatch = resolved && Object.fromEntries(['bg', 'fg', 'accent', 'material'].map(key => [key, resolved.tokens[key]]));
      const palette = parsed && Object.keys(parsed.modes).length ? resolved.colours : undefined;
      return { ...m, ...(swatch && { swatch }), colours: palette, readOnly:require('./skills').builtin(id), ...copy(s), settingsSchema: copy(m.settings), dev: item.dev, error: item.error, pending: !!e.pending, versions: e.versions.map(({ snapshot, ...v }) => ({ ...v, version: snapshot.manifest.version })) };
    });
  }
  function set(id, patch, { fromRoad = false } = {}) {
    if(require('./skills').builtin(id))F.error('built-in skills are read-only');
    const s = state(id); if (!F.plain(patch)) F.error('invalid plugin options');
    const next = copy(s);
    for (const [k, v] of Object.entries(patch)) {
      if (['enabled', 'showInBar', 'interactive', 'sound'].includes(k)) { if (typeof v !== 'boolean') F.error('plugin switches must be booleans'); if (v && ['interactive', 'sound'].includes(k) && !current(id).manifest.capabilities.includes(k)) F.error('plugin did not request ' + k); next[k] = v; }
      else if (k === 'settings' && F.plain(v)) { for (const [name, val] of Object.entries(v)) { const def = current(id).manifest.settings[name]; if (!def) F.error('unknown plugin setting'); next.settings[name] = F.setting(def, val); } }
      else F.error('unknown plugin option');
    }
    // Settings have their own versions alongside the package, so undo restores both.
    const e = edit(id); if (!e.versions.length) record(id, current(id), 'installed');
    const before = copy(s); Object.assign(s, next);
    record(id, current(id), 'settings'); e.versions.at(-1).prefs = copy(next); e.versions.at(-2).prefs ||= before; persist(id);
    if (id === 'road' && !fromRoad) {
      if (patch.showInBar !== undefined) { const sp = require('./start-page').of(P); sp.state.showInBar = patch.showInBar; sp.save(); }
      for (const [k,v] of Object.entries(patch.settings || {})) require('./start-page').set(P, k, v, { fromPlugin: true }).catch(() => {});
    }
    emit(P, 'settings');
    return { ok: true };
  }
  function coreOptions() { return Object.fromEntries(['liveEditing','theme','mode','colors','background','skins','layout','auto','transitions','accentImages'].map(k => [k,copy(data[k])])); }
  let lastColourConfigure = null;
  function configure(patch) {
    const valid = options(patch);
    if(valid.accentImages)for(const id of Object.values(valid.accentImages))require('./art').library(P).read(id);
    for(const kind of ['theme','background'])if(valid[kind]&&!current(valid[kind]).manifest.provides.includes(kind))F.error('apply the pending plugin version before selecting this slot');
    const now = Date.now(), coloursOnly = Object.keys(valid).length === 1 && Object.hasOwn(valid, 'colors');
    if (!coloursOnly || lastColourConfigure === null || now - lastColourConfigure >= 1000) {
      data.lookVersions.push({ id: crypto.randomUUID(), at: now, options: coreOptions() }); data.lookVersions = data.lookVersions.slice(-N);
    }
    lastColourConfigure = coloursOnly ? now : null;
    Object.assign(data, valid); for (const id of [valid.theme, valid.background].filter(Boolean)) state(id).enabled = true;
    save(); emit(P); return { ok: true };
  }
  function restoreLook(id) { const row=id ? data.lookVersions.find(r=>r.id===id) : data.lookVersions.at(-1); if(!row)F.error('no earlier look'); return configure(row.options); }
  function patch(id, patch, label = 'look edit') {
    if(require('./skills').builtin(id))F.error('built-in skills are read-only');
    const before = current(id), s = copy(before);
    if (!F.plain(patch) || !Object.keys(patch).length || Object.keys(patch).some(k => !['tokens', 'css', 'files'].includes(k))) F.error('invalid plugin patch');
    if (patch.tokens !== undefined) {
      if (!s.manifest.entries.theme) F.error('this plugin has no theme');
      const f = s.manifest.entries.theme, theme = JSON.parse(bytes(s, f)), tokens = F.tokens(patch.tokens);
      if (theme.modes) {
        const variant = data.mode === 'system' ? (require('electron').nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : data.mode;
        const block = theme.modes[variant];
        if (block) for (const [key, value] of Object.entries(tokens)) if (Object.hasOwn(block, key)) block[key] = value;
      }
      s.files[f] = Buffer.from(JSON.stringify({ ...theme, ...tokens })).toString('base64');
    }
    if (patch.css !== undefined) { if (!F.plain(patch.css)) F.error('invalid skin patch'); for (const [surface, css] of Object.entries(patch.css)) { const f = s.manifest.entries.skin?.[surface]; if (!f) F.error('this skin does not provide ' + surface); F.css(css); s.files[f] = Buffer.from(css).toString('base64'); } }
    if (patch.files !== undefined) { if (!s.manifest.provides.some(k=>['background','transition'].includes(k))) F.error('themes and skins cannot execute code'); if (!F.plain(patch.files) || Object.entries(patch.files).some(([f, text]) => !Object.hasOwn(s.files, f) || !/\.(js|html)$/.test(f) || typeof text !== 'string' || Buffer.byteLength(text) > 1024 * 1024)) F.error('code patch must replace existing HTML/JS files'); for (const [f, text] of Object.entries(patch.files)) s.files[f] = Buffer.from(text).toString('base64'); }
    F.validateSnapshot(s); const e = edit(id); if (!e.versions.length) record(id, before, 'installed');
    if (codeChanged(before, s)) { e.pending = s; e.previewed = null; persist(id); emit(P, 'preview'); return { ok: true, preview: true }; }
    record(id, s, label); emit(P); return { ok: true, preview: false };
  }
  function resolve(id, apply) { if(require('./skills').builtin(id))F.error('built-in skills are read-only'); const e = edit(id); if (apply && e.previewed !== hash(e.pending)) F.error('open the code preview before Apply'); if (!e.pending) F.error('no preview waiting'); if (apply) record(id, e.pending, 'applied preview'); e.pending = null; persist(id); emit(P, 'code'); return { ok: true }; }
  function restore(id, version) { if(require('./skills').builtin(id))F.error('built-in skills are read-only'); const e = edit(id), v = e.versions.find(x => x.id === version); if (!v) F.error('version not found'); const snap = copy(v.snapshot), prefs = v.prefs && copy(v.prefs); record(id, snap, 'restored ' + v.label); if (prefs) data.plugins[id] = prefs; e.pending = null; persist(id);
    if (id === 'road' && prefs) { const sp = require('./start-page').of(P); sp.state.showInBar = prefs.showInBar; sp.save(); for (const [k,v] of Object.entries(prefs.settings)) require('./start-page').set(P, k, v, { fromPlugin: true }).catch(() => {}); }
    emit(P, 'code'); return { ok: true }; }
  function undo(id) { const e = edit(id), index = e.undoTarget ? e.versions.findIndex(v=>v.id===e.undoTarget) : e.versions.length-1; if (index < 1) F.error('no earlier version'); const target=e.versions[index-1].id, r=restore(id,target); e.undoTarget=target; persist(id); return r; }
  const api = { P, data, save, markPreview(id, snapshot) { const e = edit(id); if (e.pending && (!snapshot || hash(snapshot) === hash(e.pending))) e.previewed = hash(e.pending); }, list, state, edit, current, sync, set, configure, restoreLook, patch, resolve, restore, undo, dispose() { instances.delete(P.id); } };
  instances.set(P.id, api); return api;
}
const of = require('./profiles').scoped(create, { incognito: 'base' }); // incognito shows the parent's look and art
function codeChanged(a, b) { if([a,b].every(s=>s.manifest.provides.every(k=>['theme','skin'].includes(k))))return false; const looks = new Set([a.manifest.entries.theme, ...Object.values(a.manifest.entries.skin || {})]); return JSON.stringify(a.manifest) !== JSON.stringify(b.manifest) || Object.keys({ ...a.files, ...b.files }).some(f => !looks.has(f) && a.files[f] !== b.files[f]); }
function autoTheme(s, date = new Date(), dark = false) {
  const a = s.data.auto, enabled = id => entries.has(id) && !!entries.get(id).snapshot && s.current(id).manifest.provides.includes('theme') && s.state(id).enabled;
  let id = s.data.theme;
  if (a.mode === 'system') id = dark ? a.night : a.day;
  if (a.mode === 'time') id = date.getHours() >= 7 && date.getHours() < 19 ? a.day : a.night;
  if (a.mode === 'schedule' && a.schedule.length) { const rows = [...a.schedule].sort((a, b) => a.at.localeCompare(b.at)), now = String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0'); id = rows.filter(r => r.at <= now).at(-1)?.theme || rows.at(-1).theme; }
  return enabled(id) ? id : enabled('dot-dark') ? 'dot-dark' : 'core';
}
function effective(parsed, data, id, dark) {
  const variant = data.mode === 'system' ? (dark ? 'dark' : 'light') : data.mode;
  const tokens = { ...parsed.tokens, ...(Object.keys(parsed.modes).length ? { 'color-scheme': variant } : {}), ...parsed.modes[variant] }, own = Object.hasOwn(data.colors, id) ? data.colors[id] : {};
  const second = own.second || tokens.bg;
  if (own.main) {
    tokens.accent = own.main;
    if (tokens.material === 'ink') for (const key of ['fg', 'soft', 'muted', 'line-strong']) tokens[key] = own.main;
  }
  if (own.second) {
    const strength = { smoked: .08, instrument: .16, phosphor: .10, ink: 1 }[tokens.material] || .10;
    for (const key of ['bg', 'panel', 'menu']) {
      const base = Colour.parse(tokens[key]);
      if (base) tokens[key] = Colour.format(Colour.mix(base, Colour.parse(own.second), strength));
    }
  }
  // Classic without overrides retains its literal tokens, including colour spelling and alpha.
  if (Object.keys(parsed.modes).length || Object.keys(own).length) {
    const bg = Colour.parse(tokens.bg), backgrounds = [tokens.bg];
    for (const key of ['panel', 'menu']) {
      const c = Colour.parse(tokens[key]);
      if (c && c[3] < 1) {
        const behind = key === 'menu' && c[3] >= .85 ? [Colour.parse('#fff'), Colour.parse('#000')] : [bg];
        for (const b of behind.filter(Boolean)) backgrounds.push(Colour.over(c, b));
      } else backgrounds.push(tokens[key]);
    }
    for (const key of ['fg', 'muted', ...(['phosphor', 'ink'].includes(tokens.material) ? ['accent'] : [])]) if (tokens[key]) tokens[key] = Colour.nudge(tokens[key], backgrounds);
    if (tokens.material === 'ink') {
      // Ink always has one ink colour, even when the contrast guard moves it.
      for (const key of ['accent', 'soft', 'muted', 'line', 'line-strong', 'warn']) tokens[key] = tokens.fg;
      tokens.hover = tokens.bg;
    }
  }
  return { tokens, colours: { main: Colour.hex(Colour.parse(tokens.accent) || Colour.parse('#ff6a2b')), second: Colour.hex(Colour.parse(second) || Colour.parse('#09090a')) } };
}
function look(P, date, dark) {
  const s = of(P); s.list(); const id = autoTheme(s, date, dark), theme = id === 'core' ? null : s.current(id), parsed = F.theme(theme ? JSON.parse(bytes(theme, theme.manifest.entries.theme)) : JSON.parse(fs.readFileSync(path.join(__dirname, 'plugin-starters/dot-dark/tokens.json')))), tokens = effective(parsed, s.data, id, dark).tokens, skins = [];
  for (const [surface, ids] of Object.entries(s.data.skins)) for (const id of ids) { if (!entries.get(id)?.snapshot || !s.state(id).enabled) continue; const snap = s.current(id), f = snap.manifest.entries.skin?.[surface]; if (f) skins.push({ surface, rules: F.css(bytes(snap, f)) }); }
  const colors = Object.hasOwn(s.data.colors, id) ? s.data.colors[id] : null;
  return { theme: id, tokens, panelSymbols: parsed.panelSymbols, skins, layout: copy(s.data.layout), ...(colors ? { colors: copy(colors) } : {}) };
}
function transition(P, from, to, random = Math.random) { const s = of(P), t = s.data.transitions, valid=id=>entries.get(id)?.snapshot&&s.current(id).manifest.provides.includes('transition')&&s.state(id).enabled, pair = t.pairs[from + '>' + to], pool = t.random.filter(valid), id = pair !== undefined ? pair : pool.length ? pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] : t.default; return id && valid(id) ? id : null; }
function addSource(id) { require('./command-sources').add({ id: 'plugin:' + id, label: entries.get(id)?.snapshot?.manifest.name || id, hint: 'plugin command · turn on Show in bar in Settings › Plugins', commands:P=>commands(P).filter(c=>c.id===id).map(c=>({...c,changes:true})), run:(P,text)=>runCommand(P,id,text,{model:true}), showInBar: P => entries.has(id) && of(P).state(id).enabled && of(P).state(id).showInBar, setShowInBar: (P, on) => of(P).set(id, { showInBar: on }) }); }
function runCommand(P,id,text,{model=false}={}) {
  const s=of(P),m=s.current(id).manifest,command=m.commands?.find(c=>c.command.toLowerCase()===text.toLowerCase());
  if(!command||!s.state(id).enabled||!model&&!s.state(id).showInBar)return {ok:false,error:'hidden-command',message:'Turn on Show in bar in Settings › Plugins'};
  return s.set(id,{settings:{[command.setting]:command.value}});
}
function commands(P) { return of(P).list().flatMap(m => m.enabled ? (m.commands || []).map(c => ({ c: c.command, d: c.description, source: 'plugin:' + m.id, id: m.id })) : []); }
async function remove(id) {
  if(require('./skills').builtin(id))F.error('built-in skills are read-only');
  const item = entries.get(id); if (!item) F.error('plugin not found');
  await (trash || (p => require('electron').shell.trashItem(p)))(item.dir);
  watchers.get(id)?.close(); watchers.delete(id); entries.delete(id); require('./command-sources').remove('plugin:' + id);
  for (const s of instances.values()) { if (Object.hasOwn(s.data.colors, id)) { delete s.data.colors[id]; s.save(); } emit(s.P, 'code'); }
  return { ok: true };
}
function register(c) {
  ctx = c; init(c.root); for (const id of entries.keys()) addSource(id);
  if(c.isTest && !trash) trash = async dir => { const dest=path.join(c.root,'plugin-test-trash',path.basename(dir)+'-'+crypto.randomUUID()); fs.mkdirSync(path.dirname(dest),{recursive:true}); fs.renameSync(dir,dest); };
  const ipc = (name, fn, from = 'settings') => c.handle('plugins:' + name, async (p, { profile }) => { try { return await fn(of(profile), p, profile); } catch (e) { return fail(e); } }, from);
  ipc('review-skill',(s,p)=>{const snap=s.edit(p.id).pending;if(!snap?.manifest.entries.skill||snap.manifest.provides.some(k=>k!=='skill'))F.error('review executable art with Preview code');s.markPreview(p.id,snap);const e=snap.manifest.entries.skill;return {ok:true,instructions:bytes(snap,e.instructions),actions:e.actions,apis:e.apis};});
  ipc('read', (s,p) => { const snap=s.current(p.id); return {ok:true, manifest:snap.manifest, files:Object.fromEntries(Object.entries(snap.files).filter(([f])=>/\.(json|css|js|html|md)$/.test(f)).map(([f,b])=>[f,Buffer.from(b,'base64').toString()]))}; });
  ipc('list', s => ({ ok: true, plugins: s.list(require('electron').nativeTheme.shouldUseDarkColors), options: copy({ ...s.data, plugins: undefined }), commands: commands(s.P) }), ['shell', 'settings', 'dashboard']);
  ipc('set', (s, p) => s.set(p.id, p.patch)); ipc('configure', (s, p) => s.configure(p.patch));
  ipc('restore-look',(s,p)=>s.restoreLook(p.version));
  ipc('reload', (_s, p) => reload(p.id)); ipc('patch', (s, p) => s.patch(p.id, p.patch));
  ipc('resolve', (s, p) => { if (typeof p.apply !== 'boolean') F.error('choose Apply or Discard'); return s.resolve(p.id, p.apply); });
  ipc('restore', (s, p) => s.restore(p.id, p.version)); ipc('undo', (s, p) => s.undo(p.id));
  ipc('remove', (_s, p) => { if (p.confirmed !== true) F.error('confirm move to Trash'); return remove(p.id); });
  ipc('load', async (_s, p, P) => { let dir = p.folder; if (dir !== undefined && !c.isTest) F.error('use the folder picker'); if (!dir) { const r = await require('electron').dialog.showOpenDialog(c.forProfile(P).win(), { properties: ['openDirectory'], title: 'Load unpacked Epoch plugin' }); if (r.canceled) return { ok: false, error: 'cancelled' }; dir = r.filePaths[0]; } return loadUnpacked(dir); });
  ipc('command', (s,p)=>runCommand(s.P,p.id,p.command), 'shell');
  c.handle('looks:get', (_p, { profile }) => ({ ok: true, ...look(profile, new Date(), require('electron').nativeTheme.shouldUseDarkColors) }), ['shell', 'settings', 'chat', 'ghosts', 'import']);
}
function dispose() { for (const w of watchers.values()) w.close(); watchers.clear(); }
module.exports = { N, isInitialized:()=>!!library, init, of, create, reload, loadUnpacked, remove, look, autoTheme, transition, commands, codeChanged, onChange, register, dispose, entries, _setTrash: fn => { trash = fn; } };
if (require.main === module) {
  const a = require('node:assert/strict'), os = require('node:os'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-plugins-'));
  (async () => { try {
    const profiles = require('./profiles'); await profiles.init(tmp); init(tmp);
    const A = profiles.fallback(), B = { id: 'testbbbb', name: 'other', dir: path.join(tmp, 'Profiles/testbbbb') }; fs.mkdirSync(B.dir);
    const x = of(A), y = of(B); a.equal(x.list().length, 21); a.equal(y.list().length, 21); a.equal(x.data.liveEditing, true);
    a.deepEqual(effective(F.theme({ bg: '#fff', fg: '#111', accent: '#111' }), defaults(), 'constructor', false).tokens, { bg: '#fff', fg: '#111', accent: '#111' }, 'theme ids never inherit colour-map properties');
    for (const material of ['smoked', 'instrument', 'ink', 'phosphor']) a.equal(F.theme(JSON.parse(bytes(x.current('dot-' + material), 'tokens.json'))).tokens.material, material);
    for (const id of ['dot-smoked', 'dot-instrument', 'dot-ink', 'dot-phosphor']) a.equal(x.list().find(p => p.id === id).enabled, true);
    const savedAuto = copy(x.data.auto), date = new Date(2026, 1, 1, 12);
    x.configure({ auto: { mode: 'system', day: 'dot-ink', night: 'dot-smoked', schedule: [] } });
    a.equal(look(A, date, false).theme, 'dot-ink'); a.equal(look(A, date, true).theme, 'dot-smoked');
    x.configure({ auto: savedAuto });
    a.ok(fs.existsSync(path.join(library, '.starters-v6')));
    a.equal(x.data.background, 'hk-street'); a.equal(x.data.transitions.default, 'hk-street'); a.equal(x.state('hk-street').enabled, true); a.equal(transition(A, 'home', 'work'), 'hk-street');
    a.deepEqual(x.current('hk-street').manifest.provides, ['background', 'transition']); a.ok(fs.existsSync(path.join(library, '.starters-v2')));
    // an older profile on the first starters' defaults moves to the street once; a later choice of Road stays
    const C = { id: 'testcccc', name: 'older', dir: path.join(tmp, 'Profiles/testcccc') }; fs.mkdirSync(C.dir); fs.writeFileSync(path.join(C.dir, 'plugins.json'), JSON.stringify({ v: 1, background: 'road', transitions: { default: 'fade', random: [], pairs: {} }, plugins: { 'dot-light': { enabled: false } } }));
    const z = of(C); a.equal(z.data.background, 'hk-street'); a.equal(z.data.transitions.default, 'hk-street'); z.configure({ background: 'road' }); a.equal(create({ profile: C, userData: C.dir }).data.background, 'road');
    for (const id of ['dot-smoked', 'dot-instrument', 'dot-ink', 'dot-phosphor']) a.equal(z.list().find(p => p.id === id).enabled, true);
    a.equal(z.state('dot-light').enabled, false, 'saved starter choices stay');
    // a library seeded by the first starter set gets the street once, and never again after the owner removes it
    const lib2 = path.join(tmp, 'lib2'), keep = library; fs.mkdirSync(path.join(lib2, 'Shared/plugins'), { recursive: true }); fs.writeFileSync(path.join(lib2, 'Shared/plugins/.starters-v1'), '1');
    library = path.join(lib2, 'Shared/plugins'); seed(); a.deepEqual(fs.readdirSync(library).filter(f => !f.startsWith('.')), ['hk-street']); fs.rmSync(path.join(library, 'hk-street'), { recursive: true }); seed(); a.ok(!fs.existsSync(path.join(library, 'hk-street'))); library = keep;
    const lib4 = path.join(tmp, 'lib4/Shared/plugins'), materials = ['dot-smoked', 'dot-instrument', 'dot-ink', 'dot-phosphor']; fs.mkdirSync(lib4, { recursive: true });
    for (const marker of ['.starters-v2', '.starters-v5']) fs.writeFileSync(path.join(lib4, marker), '1');
    x.configure({ theme: 'dot-light' }); const savedTheme = fs.readFileSync(path.join(A.dir, 'plugins.json'), 'utf8');
    library = lib4; seed(); renew(); seedMaterials();
    a.deepEqual(fs.readdirSync(lib4).filter(f => !f.startsWith('.')).sort(), [...materials].sort());
    for (const id of materials) a.deepEqual(F.snapshot(path.join(lib4, id)), starterSnapshot(id));
    a.ok(fs.existsSync(path.join(lib4, '.starters-v6')));
    fs.rmSync(path.join(lib4, 'dot-instrument'), { recursive: true }); seed(); renew(); seedMaterials();
    a.ok(!fs.existsSync(path.join(lib4, 'dot-instrument')), 'removed materials are not copied again');
    a.equal(fs.readFileSync(path.join(A.dir, 'plugins.json'), 'utf8'), savedTheme);
    a.equal(x.data.theme, 'dot-light', 'material seeding preserves the active theme');
    const lib5 = path.join(tmp, 'lib5/Shared/plugins'); fs.mkdirSync(path.join(lib5, 'dot-smoked'), { recursive: true });
    fs.writeFileSync(path.join(lib5, 'dot-smoked/owner.txt'), 'owner content');
    library = lib5; seedMaterials(); seedMaterials(); library = keep;
    a.deepEqual(fs.readdirSync(path.join(lib5, 'dot-smoked')), ['owner.txt']);
    a.equal(fs.readFileSync(path.join(lib5, 'dot-smoked/owner.txt'), 'utf8'), 'owner content');
    const modeLib = path.join(tmp, 'modes/Shared/plugins'); fs.mkdirSync(modeLib, { recursive: true });
    const oldMaterials = {};
    // Recreate the exact historical JSON bytes (before the appended modes property).
    for (const id of materials) {
      const old = starterSnapshot(id), file = old.manifest.entries.theme, value = JSON.parse(bytes(old, file)); delete value.modes;
      old.manifest.author = 'Dot';
      old.files[file] = Buffer.from(JSON.stringify(value, null, 2) + '\n').toString('base64');
      a.ok(earlierMaterial(id, old), 'recognises both shipped releases: ' + id); oldMaterials[id] = old;
      const dest = path.join(modeLib, id); fs.mkdirSync(dest);
      fs.writeFileSync(path.join(dest, 'dot-plugin.json'), JSON.stringify(old.manifest, null, 2) + '\n');
      fs.writeFileSync(path.join(dest, file), bytes(old, file));
    }
    fs.appendFileSync(path.join(modeLib, 'dot-ink/tokens.json'), ' ');
    fs.writeFileSync(path.join(modeLib, 'dot-phosphor/owner.txt'), 'mine');
    library = modeLib; renewModes(); library = keep;
    for (const id of ['dot-smoked', 'dot-instrument']) a.deepEqual(F.snapshot(path.join(modeLib, id)), starterSnapshot(id));
    a.ok(fs.readFileSync(path.join(modeLib, 'dot-ink/tokens.json'), 'utf8').endsWith(' '), 'edited tokens survive renewal');
    a.ok(fs.existsSync(path.join(modeLib, 'dot-phosphor/owner.txt')), 'extra owner files survive renewal');
    a.ok(fs.existsSync(path.join(modeLib, '.starters-v7')));
    fs.rmSync(path.join(modeLib, 'dot-smoked'), { recursive: true }); library = modeLib; renewModes(); library = keep;
    a.ok(!fs.existsSync(path.join(modeLib, 'dot-smoked')), 'renewal runs once');
    const modeProfile = { id: 'modes', dir: path.join(tmp, 'modes-profile') }; fs.mkdirSync(modeProfile.dir);
    const cache = path.join(modeProfile.dir, 'plugin-versions'); fs.mkdirSync(cache);
    for (const id of materials) fs.writeFileSync(path.join(cache, id + '.json'), JSON.stringify({ base: hash(oldMaterials[id]), versions: [{ id: 'old', at: 1, label: 'installed', snapshot: oldMaterials[id] }] }));
    const renewed = create({ profile: modeProfile, userData: modeProfile.dir }); renewed.list();
    for (const id of materials) a.deepEqual(renewed.current(id), starterSnapshot(id), 'untouched cached look renews too');
    renewed.undo('dot-smoked'); renewed.list();
    a.deepEqual(renewed.current('dot-smoked'), oldMaterials['dot-smoked'], 'list does not clobber Undo after renewal');
    renewed.restore('dot-instrument', 'old'); renewed.list();
    a.deepEqual(renewed.current('dot-instrument'), oldMaterials['dot-instrument'], 'list does not clobber Restore after renewal');
    const edited = copy(oldMaterials['dot-ink']); edited.files['tokens.json'] = Buffer.from(bytes(edited, 'tokens.json') + ' ').toString('base64'); // different bytes, valid whitespace
    const inkEdit = renewed.edit('dot-ink'); inkEdit.versions = [{ id: 'mine', at: 2, label: 'mine', snapshot: F.validateSnapshot(edited) }]; inkEdit.base = hash(oldMaterials['dot-ink']);
    renewed.list(); a.deepEqual(renewed.current('dot-ink'), edited, 'edited cached version stays');
    x.configure({ theme: 'dot-dark', mode: 'system', colors: {} });
    for (const theme of ['dot-dark', 'dot-light']) {
      x.configure({ theme }); const classic = JSON.stringify(look(A, date, false));
      const { panelSymbols = {}, ...oldTokens } = JSON.parse(bytes(x.current(theme), 'tokens.json'));
      const expected = { theme, tokens: oldTokens, panelSymbols, skins: [], layout: copy(x.data.layout) };
      a.equal(classic, JSON.stringify(expected), 'Classic look is byte-identical');
      x.configure({ mode: 'dark' }); a.equal(JSON.stringify(look(A, date, true)), classic, 'mode has no effect without variants');
    }
    for (const mode of ['bad', '', null, 1]) a.throws(() => x.configure({ mode }));
    const beforeInvalid = fs.readFileSync(path.join(A.dir, 'plugins.json'), 'utf8'), beforeVersions = copy(x.data.lookVersions);
    for (const patch of [null, undefined, [], '', 1, new Date(), {}, Object.create(null)]) a.throws(() => x.configure(patch), /invalid plugin options/);
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      a.throws(() => x.configure(Object.fromEntries([[key, {}]])), /invalid plugin options/);
      a.throws(() => x.configure({ colors: Object.fromEntries([[key, { main: '#112233' }]]) }), /invalid look colours/);
      a.throws(() => x.configure({ colors: { 'dot-ink': Object.fromEntries([[key, '#112233']]) } }), /invalid look colours/);
    }
    for (const colors of [[], { missing: { main: '#112233' } }, { paper: { main: '#112233' } }, { 'dot-ink': { main: '#abc' } }, { 'dot-ink': { main: 'red' } }, { 'dot-ink': { third: '#112233' } }, { 'dot-ink': null }, Object.fromEntries(Array.from({length:51}, (_, i) => ['theme-'+i, {}]))]) a.throws(() => x.configure({ colors }));
    a.equal(fs.readFileSync(path.join(A.dir, 'plugins.json'), 'utf8'), beforeInvalid, 'invalid options never rewrite plugins.json');
    a.deepEqual(x.data.lookVersions, beforeVersions, 'invalid options never push history');
    const partial = F.theme({ bg: '#000', panel: 'rgba(255,255,255,.1)', menu: 'rgba(255,255,255,.1)', fg: '#fff', muted: '#fff', 'color-scheme': 'dark', modes: { light: {} } });
    const partialLook = effective(partial, { ...defaults(), mode: 'light' }, 'dot-smoked', false).tokens;
    a.equal(partialLook['color-scheme'], 'light', 'partial mode stamps its selected scheme');
    a.equal(partialLook.fg, '#fff', 'low-alpha panel and menu are scored over bg, never as opaque RGB or over pages');
    for (const alpha of [.84, .85]) {
      const theme = F.theme({ bg: '#000', panel: 'rgba(0,0,0,.1)', menu: `rgba(0,0,0,${alpha})`, fg: '#888', modes: { dark: {} } });
      const t = effective(theme, defaults(), 'dot-smoked', true).tokens;
      if (alpha < .85) a.equal(t.fg, '#888', 'low-alpha menus stay on bg');
      else a.ok(Colour.contrast(Colour.parse(t.fg), Colour.over(Colour.parse(t.menu), Colour.parse('#fff'))) >= 4.5, 'floating menus also protect white pages at alpha 0.85');
    }
    a.equal(effective(F.theme({ bg: '#000', 'color-scheme': 'dark', modes: { light: { 'color-scheme': 'dark' } } }), { ...defaults(), mode: 'light' }, 'dot-smoked', false).tokens['color-scheme'], 'dark', 'explicit mode scheme still wins');
    for (const material of ['smoked', 'instrument', 'ink', 'phosphor']) for (const mode of ['light', 'dark']) {
      const theme = 'dot-' + material; x.configure({ theme, mode, colors: {} });
      const base = look(A, date, mode !== 'dark').tokens; a.equal(base['color-scheme'], mode);
      const parsed = F.theme(JSON.parse(bytes(x.current(theme), 'tokens.json')));
      a.equal(base.bg, parsed.modes[mode].bg || parsed.tokens.bg, 'variant merges over base');
      for (const colors of [{}, { [theme]: { main: '#2f6fed', second: '#3b5bdb' } }, { [theme]: { main: '#888888', second: '#EEEEEE' } }, { [theme]: { main: '#111111', second: '#111111' } }]) {
        x.configure({ colors }); const t = look(A, date, true).tokens;
        a.deepEqual(x.list(true).find(entry => entry.id === theme).swatch, { bg:t.bg, fg:t.fg, accent:t.accent, material });
        const surfaces = [Colour.parse(t.bg)];
        for (const key of ['panel','menu']) {
          const surface = Colour.parse(t[key]);
          if (surface[3] === 1) surfaces.push(surface);
          else for (const behind of key === 'menu' && surface[3] >= .85 ? ['#fff', '#000'] : [t.bg]) surfaces.push(Colour.over(surface, Colour.parse(behind)));
        }
        for (const key of ['fg', 'muted', ...(['ink', 'phosphor'].includes(material) ? ['accent'] : [])]) for (const surface of surfaces) a.ok(Colour.contrast(Colour.parse(t[key]), surface) >= 4.5, material + ' ' + mode + ' ' + key);
        if (material === 'ink') for (const key of ['fg', 'soft', 'muted', 'line-strong']) a.equal(t[key], t.accent);
        if (material === 'smoked' && colors[theme]) a.equal(Colour.parse(t.menu)[3], .97, 'menu alpha survives tint');
      }
    }
    x.configure({ theme: 'dot-smoked', mode: 'system', colors: { 'dot-smoked': { main: '#AbCdEf' }, 'dot-ink': {} } });
    a.equal(look(A, date, true).tokens['color-scheme'], 'dark'); a.equal(look(A, date, false).tokens['color-scheme'], 'light');
    a.ok(!Object.hasOwn(x.data.colors, 'dot-ink'), 'empty entry removes that theme');
    const persisted = create({ profile: { id: 'persisted' }, userData: A.dir }); a.equal(persisted.data.mode, 'system'); a.deepEqual(persisted.data.colors, x.data.colors);
    x.configure({ mode: 'light', colors: {} }); x.restoreLook(); a.equal(x.data.mode, 'system'); a.equal(x.data.colors['dot-smoked'].main, '#AbCdEf');
    a.equal(y.data.mode, 'system'); a.deepEqual(y.data.colors, {});
    const legacyDir = path.join(tmp, 'legacy-colours'); fs.mkdirSync(legacyDir);
    fs.writeFileSync(path.join(legacyDir, 'plugins.json'), JSON.stringify({ v: 1, mode: 'dark', colors: { 'dot-ink': { main: '#123456' }, removed: { main: '#654321' } }, lookVersions: [{ id: 'legacy', at: 1, options: { theme: 'dot-dark' } }] }));
    const legacy = create({ profile: { id: 'legacy-colours' }, userData: legacyDir });
    a.deepEqual(legacy.data.colors, { 'dot-ink': { main: '#123456' } }, 'stale saved themes do not discard installed colours');
    legacy.restoreLook('legacy'); a.equal(legacy.data.mode, 'system'); a.deepEqual(legacy.data.colors, {}, 'old look versions reset newer options');
    const dragDir = path.join(tmp, 'colour-drag'); fs.mkdirSync(dragDir);
    const drag = create({ profile: { id: 'colour-drag' }, userData: dragDir }), realNow = Date.now; let clock = 1000;
    try {
      Date.now = () => clock;
      for (let i = 0; i < 20; i++, clock += 100) drag.configure({ colors: { 'dot-smoked': { main: '#' + i.toString(16).padStart(6, '0') } } });
      a.equal(drag.data.colors['dot-smoked'].main, '#000013', 'every drag preview remains live');
      a.equal(drag.data.lookVersions.length, 1, 'a sustained drag keeps one pre-drag version');
      clock += 1000; drag.configure({ colors: { 'dot-smoked': { main: '#123456' } } });
      a.equal(drag.data.lookVersions.length, 2, 'a later colour edit starts another version');
      drag.configure({ mode: 'light' }); drag.configure({ colors: {} });
      a.equal(drag.data.lookVersions.length, 4, 'other options break colour coalescing');
      drag.restoreLook(drag.data.lookVersions[0].id); a.deepEqual(drag.data.colors, {}, 'one restore returns to before the drag');
    } finally { Date.now = realNow; }
    const electronId = require.resolve('electron'), savedElectron = require.cache[electronId];
    try {
      for (const [mode, dark] of [['light', true], ['dark', false], ['system', false], ['system', true]]) {
        require.cache[electronId] = { exports: { nativeTheme: { shouldUseDarkColors: dark } } };
        x.configure({ theme: 'dot-smoked', mode, colors: {} });
        const variant = mode === 'system' ? (dark ? 'dark' : 'light') : mode, other = variant === 'dark' ? 'light' : 'dark';
        const before = JSON.parse(bytes(x.current('dot-smoked'), 'tokens.json'));
        x.patch('dot-smoked', { tokens: { bg: '#dedede' } });
        const after = JSON.parse(bytes(x.current('dot-smoked'), 'tokens.json'));
        a.equal(after.bg, '#dedede'); a.equal(after.modes[variant].bg, Object.hasOwn(before.modes[variant], 'bg') ? '#dedede' : undefined);
        a.deepEqual(after.modes[other], before.modes[other], 'patch preserves the inactive variant');
        a.equal(look(A, date, dark).tokens.bg, '#dedede', 'patch reaches the active variant'); x.undo('dot-smoked');
      }
    } finally { if (savedElectron) require.cache[electronId] = savedElectron; else delete require.cache[electronId]; }
    x.configure({ theme: 'dot-dark', mode: 'system', colors: {} });
    // 46: v3 libraries and untouched cached versions renew; edits, previews and saved settings stay.
    const lib3 = path.join(tmp, 'lib3/Shared/plugins'), starter = id => path.join(__dirname, 'plugin-starters', id); fs.mkdirSync(lib3, { recursive: true });
    const oldFade = F.snapshot(starter('fade')); oldFade.manifest.author = 'Dot';
    oldFade.files['transition.js'] = Buffer.from(bytes(oldFade, 'transition.js').replaceAll('epochPlugin', 'dotPlugin')).toString('base64');
    a.ok(beforeEpoch('fade', oldFade));
    const legacyFade = path.join(tmp, 'old-fade');
    fs.cpSync(starter('fade'), legacyFade, { recursive: true });
    fs.rmSync(path.join(legacyFade, 'epoch-plugin.json'));
    fs.writeFileSync(path.join(legacyFade, 'dot-plugin.json'), JSON.stringify(oldFade.manifest));
    fs.writeFileSync(path.join(legacyFade, 'transition.js'), bytes(oldFade, 'transition.js'));
    a.deepEqual(installedSnapshot(legacyFade, legacyFade), starterSnapshot('fade'));
    a.deepEqual(installedSnapshot(legacyFade, lib3), oldFade, 'unpacked plugin is left alone');
    fs.appendFileSync(path.join(legacyFade, 'transition.js'), '\n// mine');
    a.equal(installedSnapshot(legacyFade, legacyFade).manifest.author, 'Dot', 'edited starter is left alone');
    oldFade.manifest.settings.duration.default = .2;
    oldFade.files['transition.js'] = Buffer.from(bytes(oldFade, 'transition.js').replace('||.1', '||.2')).toString('base64');
    a.ok(earlier('fade', oldFade), 'the real section 44 release is recognised');
    fs.cpSync(starter('fade'), path.join(lib3, 'fade'), { recursive: true });
    fs.rmSync(path.join(lib3, 'fade/epoch-plugin.json'));
    fs.writeFileSync(path.join(lib3, 'fade/dot-plugin.json'), JSON.stringify(oldFade.manifest));
    fs.writeFileSync(path.join(lib3, 'fade/transition.js'), bytes(oldFade, 'transition.js'));
    fs.cpSync(starter('dot-dissolve'), path.join(lib3, 'dot-dissolve'), { recursive: true });
    fs.appendFileSync(path.join(lib3, 'dot-dissolve/transition.js'), '\n// mine'); fs.writeFileSync(path.join(lib3, '.starters-v3'), '1');
    library = lib3; renew(); library = keep;
    a.equal(F.snapshot(path.join(lib3, 'fade')).manifest.settings.duration.default, .1, 'an untouched v3 fade is renewed');
    a.ok(fs.readFileSync(path.join(lib3, 'dot-dissolve/transition.js'), 'utf8').endsWith('// mine'), 'an edited starter is kept'); a.ok(fs.existsSync(path.join(lib3, '.starters-v5')));
    const editFile = path.join(C.dir, 'plugin-versions/fade.json'); fs.mkdirSync(path.dirname(editFile), { recursive: true });
    fs.writeFileSync(editFile, JSON.stringify({ base: hash(oldFade), versions: [{ id: 'old', at: 1, label: 'installed', snapshot: oldFade }] }));
    const update = create({ profile: C, userData: C.dir }); update.list();
    a.equal(update.current('fade').manifest.settings.duration.default, .1, 'the profile runs the renewed code immediately'); a.equal(update.edit('fade').pending, null);
    update.set('fade', { settings: { duration: .7 } }); update.list(); a.equal(update.state('fade').settings.duration, .7, 'saved durations stay');
    const street = fs.readFileSync(path.join(starter('hk-street'), 'street.js'), 'utf8'), num = re => Number(re.exec(street)[1]);
    a.equal(num(/\bEND = ([\d.]+)/), 2.8, 'street flight 2.8 s, whichever sign'); a.ok(!/\bPACE\b/.test(street), 'real seconds, no timeline pace');
    a.equal(num(/RM = \{[^}]*end: ([\d.]+) \}/), 1, 'reduced fade 1 s');
    a.ok(F.snapshot(starter('fade')).manifest.settings.duration.default <= .1 && F.snapshot(starter('dot-dissolve')).manifest.settings.duration.default <= .4);
    a.equal(x.state('road').enabled, true); a.equal(x.state('road').showInBar, false);
    x.set('road', { settings: { speed: 3 } }, { fromRoad: true }); a.equal(x.state('road').settings.speed, 3);
    const road = x.current('road'); a.ok(Buffer.from(road.files['background.html'], 'base64').equals(fs.readFileSync(require('./paths').HOME_FILE)), 'protected road copied byte for byte');
    a.equal(look(A).tokens.bg, '#09090a'); x.configure({ theme: 'dot-light' }); a.equal(look(A).tokens.bg, '#f7f5ef'); a.equal(look(B).tokens.bg, '#09090a');
    x.configure({ layout: { position: 'bottom', autoHide: true, verticalTabs: true, compact: true } }); a.equal(y.data.layout.position, 'top');
    x.set('paper', { enabled: true }); x.configure({ skins: { bar: ['paper'], tabs: ['paper'] } }); a.equal(look(A).skins.length, 2); a.equal(look(B).skins.length, 0);
    x.patch('dot-light', { tokens: { accent: '#cc5522' } }); a.equal(look(A).tokens.accent, '#cc5522'); x.undo('dot-light'); a.equal(look(A).tokens.accent, '#c84f22');
    a.throws(() => x.patch('dot-light', { tokens: { bg: 'url(https://bad.test)' } })); a.throws(() => x.patch('paper', { css: { bar: '.bar {height:0}' } }));
    const before = x.current('fade').files['transition.js']; x.patch('fade', { files: { 'transition.js': 'epochPlugin.ready(); epochPlugin.done();' } });
    a.equal(x.current('fade').files['transition.js'], before); a.ok(x.edit('fade').pending); a.throws(() => x.resolve('fade', true), /preview/);
    x.resolve('fade', false); a.equal(x.current('fade').files['transition.js'], before);
    x.patch('fade', { files: { 'transition.js': 'epochPlugin.done();' } }); x.markPreview('fade'); x.resolve('fade', true); a.notEqual(x.current('fade').files['transition.js'], before); x.undo('fade'); a.equal(x.current('fade').files['transition.js'], before);
    x.configure({ auto: { mode: 'time', day: 'dot-light', night: 'dot-dark', schedule: [] } }); a.equal(autoTheme(x, new Date(2026, 1, 1, 12)), 'dot-light'); a.equal(autoTheme(x, new Date(2026, 1, 1, 23)), 'dot-dark');
    x.configure({ auto: { ...x.data.auto, mode: 'system' } }); a.equal(autoTheme(x, new Date(), true), 'dot-dark'); a.equal(autoTheme(x, new Date(), false), 'dot-light');
    x.configure({ auto: { ...x.data.auto, mode: 'schedule', schedule: [{ at: '07:00', theme: 'dot-light' }, { at: '19:00', theme: 'dot-dark' }] } }); a.equal(autoTheme(x, new Date(2026, 1, 1, 2)), 'dot-dark'); a.equal(autoTheme(x, new Date(2026, 1, 1, 8)), 'dot-light');
    x.configure({ transitions: { default: 'fade', random: ['fade','dot-dissolve'], pairs: { 'home>work': 'dot-dissolve', 'work>home': '' } } }); a.equal(transition(A,'home','work'), 'dot-dissolve'); a.equal(transition(A,'work','home'), null); a.equal(transition(A,'a','b', () => 0), 'fade'); a.equal(transition(A,'a','b', () => .99), 'dot-dissolve');
    const dev = path.join(tmp,'dev'); fs.mkdirSync(dev); const mf = { id:'test-art',name:'Test art',version:'1.0.0',author:'Test',description:'local test',provides:['background'],entries:{background:'art.html'},assets:[],settings:{flag:{type:'boolean',label:'flag',default:false}},capabilities:['interactive'],commands:[{command:'/test-art',description:'set flag',setting:'flag',value:true}] }; fs.writeFileSync(path.join(dev,'epoch-plugin.json'),JSON.stringify(mf)); fs.writeFileSync(path.join(dev,'art.html'),'<head></head><script>epochPlugin.ready()</script>');
    a.equal(loadUnpacked(dev).id,'test-art'); x.set('test-art',{enabled:true, settings:{flag:true}}); a.equal(y.state('test-art').enabled,false); a.equal(y.state('test-art').settings.flag,false); a.equal(x.state('test-art').settings.flag,true);
    a.throws(()=>x.set('test-art',{settings:{flag:1}})); a.throws(()=>x.set('test-art',{sound:true})); a.throws(()=>loadUnpacked(dev));
    const disk = path.join(dev,'art.html'); fs.writeFileSync(disk,'<head></head><p>preview</p>'); reload('test-art'); a.ok(x.edit('test-art').pending); a.ok(!Buffer.from(x.current('test-art').files['art.html'],'base64').toString().includes('preview')); x.resolve('test-art',false);
    const m2={...mf,id:'bad-art',entries:{background:'../escape.html'}}; fs.writeFileSync(path.join(dev,'epoch-plugin.json'),JSON.stringify(m2)); a.throws(()=>F.snapshot(dev),/entry|path/); fs.writeFileSync(path.join(dev,'epoch-plugin.json'),JSON.stringify(mf));
    fs.symlinkSync(require('./paths').HOME_FILE,path.join(dev,'link.html')); fs.writeFileSync(path.join(dev,'epoch-plugin.json'),JSON.stringify({...mf,assets:['link.html']})); a.throws(()=>F.snapshot(dev),/symlink/); fs.writeFileSync(path.join(dev,'epoch-plugin.json'),JSON.stringify(mf));
    const legUser = path.join(tmp, 'legacy-user'); fs.mkdirSync(legUser); fs.writeFileSync(path.join(legUser, 'dot-plugin.json'), JSON.stringify({ ...mf, id: 'legacy-art' })); fs.writeFileSync(path.join(legUser, 'art.html'), '<head></head><script>dotPlugin.ready()</script>');
    a.equal(loadUnpacked(legUser).id, 'legacy-art', 'legacy dot-plugin.json folder loads');
    x.set('legacy-art', { enabled: true }); a.equal(x.state('legacy-art').enabled, true);
    for(let i=0;i<N+2;i++)x.patch('dot-light',{tokens:{accent:'#1122'+i.toString(16).padStart(2,'0')}});
    a.equal(x.edit('dot-light').versions.length,N);x.undo('dot-light');x.undo('dot-light');
    a.equal(JSON.parse(bytes(x.current('dot-light'),'tokens.json')).accent,'#1122'+(N-1).toString(16).padStart(2,'0'),'repeated undo walks back instead of toggling redo');
    a.equal(y.edit('dot-light').versions.length,1,'another profile retains its own history');
    // A new instance reads A's versions and settings, never B's.
    const fresh=create({profile:A,userData:A.dir}); a.equal(fresh.state('test-art').settings.flag,true); a.equal(fresh.data.layout.position,'bottom');
    trash = async dir => fs.renameSync(dir,path.join(tmp,'trashed-test-art')); await remove('test-art'); a.ok(fs.existsSync(path.join(tmp,'trashed-test-art/.unpacked.json'))); a.ok(fs.existsSync(dev));
    for (const s of [fresh, y]) s.configure({ colors: { 'dot-light': { main: '#123456' } } });
    trash = async dir => fs.renameSync(dir, path.join(tmp, 'trashed-theme')); await remove('dot-light');
    for (const s of instances.values()) a.ok(!Object.hasOwn(s.data.colors, 'dot-light'), 'removal clears colours in every profile instance');
    for (const P of [A, B]) a.ok(!Object.hasOwn(JSON.parse(fs.readFileSync(path.join(P.dir, 'plugins.json'))).colors, 'dot-light'), 'removed colours are saved');
    console.log('plugins self-check ok');
  } finally { dispose(); fs.rmSync(tmp,{recursive:true,force:true}); } })().catch(e=>{console.error(e);process.exitCode=1;});
}
