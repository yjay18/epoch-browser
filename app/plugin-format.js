// Untrusted plugin packages and AI patches meet the same small, deliberately restrictive grammar.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ID = /^[a-z][a-z0-9-]{0,47}$/;
const SLOTS = ['theme', 'skin', 'background', 'transition', 'skill'];
const SURFACES = ['bar', 'tabs', 'search', 'chat', 'ghosts', 'settings', 'cards'];
const TOKENS = { bg: 'color', fg: 'color', muted: 'color', soft: 'color', line: 'color', 'line-strong': 'color', hover: 'color', menu: 'color', panel: 'color', accent: 'color', warn: 'color', sans: 'font', mono: 'font', 'font-weight': 'weight', radius: 'radius', spacing: 'spacing', motion: 'motion', 'bar-height': 'bar', 'color-scheme': 'scheme', material: 'material' };
const error = message => { throw Object.assign(new Error(message), { code: 'bad-input' }); };
const plain = x => !!x && typeof x === 'object' && !Array.isArray(x) && [Object.prototype, null].includes(Object.getPrototypeOf(x));
function keys(x, allowed, label) { if (!plain(x) || Object.keys(x).some(k => !allowed.includes(k))) error('invalid ' + label + ' fields'); }
function text(x, max, label) { if (typeof x !== 'string' || !x.trim() || x.length > max || /[\x00-\x1f]/.test(x)) error('invalid ' + label); return x; }
function fileName(s) { return typeof s === 'string' && s.length < 200 && !s.startsWith('/') && s.split('/').every(x => /^[a-zA-Z0-9_.-]+$/.test(x) && x !== '.' && x !== '..') && !s.startsWith('__epoch_') && !s.startsWith('__dot_'); }
function manifestFile(root) {
  const base = fs.realpathSync(root);
  return fs.lstatSync(path.join(base, 'epoch-plugin.json'), { throwIfNoEntry: false }) ? 'epoch-plugin.json' : 'dot-plugin.json';
}
function safeFile(root, name) {
  if (!fileName(name)) error('invalid plugin file path');
  const base = fs.realpathSync(root), target = path.join(base, name);
  let p = base;
  for (const part of name.split('/')) { p = path.join(p, part); if (fs.lstatSync(p).isSymbolicLink()) error('symlinks are not allowed'); }
  const real = fs.realpathSync(target), rel = path.relative(base, real);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.statSync(real).isFile()) error('plugin file escapes its folder');
  return real;
}
function color(v) {
  if (/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(v)) return true;
  const m=/^(rgb|rgba|hsl|hsla)\(([^()]*)\)$/.exec(v); if(!m)return false;
  const p=m[2].split(',').map(x=>x.trim()), alpha=m[1].endsWith('a'),hsl=m[1].startsWith('hsl');
  return p.length===(alpha?4:3) && p.every((s,i)=>{
    if(!/^\d*\.?\d+%?$/.test(s))return false;const n=parseFloat(s),percent=s.endsWith('%');
    return i===3 ? n<=(percent?100:1) : hsl ? i===0 ? !percent&&n<=360 : percent&&n<=100 : n<=(percent?100:255);
  });
}
const PANEL_IDS = ['whatsapp', 'linkedin', 'x', 'instagram', 'messenger'];
function panelSymbols(value) {
  keys(value, PANEL_IDS, 'panel symbols');
  const out = {};
  for (const [id, dots] of Object.entries(value)) {
    if (!Array.isArray(dots) || !dots.length || dots.length > 196) error('invalid panel symbol size');
    const seen = new Set();
    out[id] = dots.map(d => {
      if (!Array.isArray(d) || d.length !== 3 || !d.slice(0, 2).every(n => Number.isInteger(n) && n >= 0 && n <= 13) ||
          typeof d[2] !== 'string' || !(/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(d[2]) || TOKENS[d[2]] === 'color') || seen.has(d[0] + ',' + d[1])) error('invalid panel symbol dot');
      seen.add(d[0] + ',' + d[1]); return [...d];
    });
  }
  return out;
}
function theme(value) {
  if (!plain(value)) error('invalid theme');
  const { panelSymbols: symbols = {}, modes = {}, ...rest } = value;
  keys(modes, ['light', 'dark'], 'theme modes');
  return { tokens: tokens(rest), modes: Object.fromEntries(Object.entries(modes).map(([mode, set]) => [mode, tokens(set)])), panelSymbols: panelSymbols(symbols) };
}
function tokens(value) {
  if (!plain(value) || Object.keys(value).length > Object.keys(TOKENS).length) error('invalid theme tokens');
  for (const [k, v] of Object.entries(value)) {
    const t = TOKENS[k];
    if (!t || typeof v !== 'string' || v.length > 160) error('unknown token or wrong value type: ' + k);
    const ok = t === 'color' ? color(v)
      : t === 'weight' ? /^(?:[1-8]\d{2}|900|normal|bold)$/.test(v)
      : t === 'font' ? /^(?:"[\w -]+"|'[\w -]+'|-?[a-zA-Z_][\w -]*)(?:,\s*(?:"[\w -]+"|'[\w -]+'|-?[a-zA-Z_][\w -]*))*$/.test(v)
      : t === 'scheme' ? ['dark', 'light'].includes(v)
      : t === 'material' ? ['classic', 'smoked', 'instrument', 'ink', 'phosphor'].includes(v)
      : t === 'motion' ? /^(0|\d{1,3}(ms)|[01](\.\d+)?s)$/.test(v)
      : /^\d{1,3}px$/.test(v) && (t === 'bar' ? +v.slice(0, -2) >= 72 && +v.slice(0, -2) <= 128 : +v.slice(0, -2) <= (t === 'radius' ? 24 : 32));
    if (!ok) error('invalid token value: ' + k);
  }
  return { ...value };
}
// A skin decorates; geometry, visibility, pointer routing and app drag regions belong to core.
const DECOR = new Set(['color', 'background', 'background-color', 'border-color', 'border-top-color', 'border-bottom-color', 'border-left-color', 'border-right-color', 'border-style', 'border-radius', 'box-shadow', 'text-shadow', 'font-family', 'font-weight', 'font-style', 'letter-spacing', 'text-transform', 'text-decoration', 'outline-color', 'accent-color', 'caret-color']);
function css(value) {
  if (typeof value !== 'string' || value.length > 24000 || /[\\@<>\x00-\x08]|\/\*|url\s*\(|image-set\s*\(|expression\s*\(|!\s*important|var\s*\(|attr\s*\(/i.test(value)) error('skin CSS contains a forbidden construct (imports, URLs and escapes are not allowed)');
  const rules = []; let rest = value.trim();
  while (rest) {
    const m = /^([^{}]+)\{([^{}]*)\}\s*/.exec(rest);
    if (!m) error('invalid skin CSS rule');
    const selectors = m[1].trim().split(',').map(s => s.trim());
    if (selectors.some(s => !s || s.length > 160 || !/^[a-zA-Z0-9_#.\s>+~:\-\[\]="']+$/.test(s) || /:has|:root|\b(html|body)\b/i.test(s))) error('invalid skin selector');
    const declarations = m[2].split(';').map(s => s.trim()).filter(Boolean).map(d => {
      const at = d.indexOf(':'), k = d.slice(0, at).trim(), v = d.slice(at + 1).trim();
      if (at < 1 || !DECOR.has(k) || !v || v.length > 200 || /[{}]|(?:https?|file|data):/i.test(v)) error('skin cannot change layout: ' + k);
      return k + ':' + v;
    }).join(';');
    rules.push({ selectors, declarations }); rest = rest.slice(m[0].length);
  }
  return rules;
}
function schema(s) {
  if (!plain(s) || Object.keys(s).length > 32) error('invalid settings schema');
  for (const [k, v] of Object.entries(s)) {
    if (!/^[a-z][a-zA-Z0-9]{0,31}$/.test(k) || ['constructor','prototype'].includes(k)) error('invalid setting name');
    keys(v, ['type', 'label', 'default', 'enum', 'min', 'max', 'step'], 'setting'); text(v.label, 80, 'setting label');
    if (!['boolean', 'number', 'string'].includes(v.type)) error('invalid setting type');
    if (v.type !== 'number' && ['min','max','step'].some(k=>Object.hasOwn(v,k))) error('ranges require a number setting');
    if (v.enum !== undefined && (!Array.isArray(v.enum) || !v.enum.length || v.enum.length > 40 || v.enum.some(x => typeof x !== v.type || typeof x === 'string' && (x.length > 100 || /[\x00-\x1f]/.test(x))))) error('invalid setting choices');
    if (v.type === 'number' && (![v.min, v.max, v.step].every(Number.isFinite) || v.max <= v.min || v.step <= 0 || v.step > v.max - v.min)) error('invalid setting range');
    setting(v, v.default);
  }
  return s;
}
function setting(s, v) {
  if (typeof v !== s.type || s.enum && !s.enum.includes(v) || s.type === 'number' && (!Number.isFinite(v) || v < s.min || v > s.max || Math.abs((v - s.min) / s.step - Math.round((v - s.min) / s.step)) > 1e-6) || s.type === 'string' && (v.length > 500 || /[\x00-\x1f]/.test(v))) error('invalid plugin setting value');
  return v;
}
function manifest(m) {
  keys(m, ['id', 'name', 'version', 'author', 'description', 'provides', 'entries', 'assets', 'settings', 'commands', 'capabilities', 'widgetTypes'], 'manifest');
  if (!ID.test(m.id)) error('id must be a lower-case slug');
  for (const [k, max] of [['name', 80], ['author', 120], ['description', 400]]) text(m[k], max, k);
  if (!/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/.test(m.version)) error('version must be semver');
  if (!Array.isArray(m.provides) || !m.provides.length || new Set(m.provides).size !== m.provides.length || m.provides.some(x => !SLOTS.includes(x))) error('unknown or duplicate slot');
  keys(m.entries, SLOTS, 'entries');
  if (Object.keys(m.entries).length !== m.provides.length) error('entries must match provides');
  for (const slot of m.provides) {
    if (slot === 'skill') require('./skill-format').entry(m.entries.skill);
    else if (slot === 'skin') { keys(m.entries.skin, SURFACES, 'skin surfaces'); const names=Object.values(m.entries.skin); if (!names.length || names.some(x => !fileName(x) || !x.endsWith('.css')) || new Set(names).size!==names.length) error('skin entries must use a separate CSS file per surface'); }
    else if (!fileName(m.entries[slot]) || !m.entries[slot].endsWith(slot === 'theme' ? '.json' : '.html')) error('invalid entry for ' + slot);
  }
  if (!Array.isArray(m.assets) || m.assets.length > 256 || m.assets.some(x => !fileName(x)) || new Set(m.assets).size !== m.assets.length) error('invalid assets');
  schema(m.settings);
  if (!Array.isArray(m.capabilities) || new Set(m.capabilities).size !== m.capabilities.length || m.capabilities.some(x => !['sound', 'interactive', 'scene'].includes(x))) error('unknown capability (network is not supported)');
  if (m.commands !== undefined) {
    if (!Array.isArray(m.commands) || m.commands.length > 40) error('invalid commands');
    for (const c of m.commands) { keys(c, ['command', 'description', 'setting', 'value'], 'command'); if (!/^\/[a-z][a-z0-9-]*(?: [a-z0-9-]+)*$/.test(c.command) || c.command.length > 100) error('invalid command'); text(c.description, 120, 'command description'); if (!Object.hasOwn(m.settings, c.setting)) error('command must set a declared setting'); setting(m.settings[c.setting], c.value); }
  }
  if(m.widgetTypes!==undefined){if(!Array.isArray(m.widgetTypes)||m.widgetTypes.length>20)error('invalid widget types');const ids=new Set();for(const t of m.widgetTypes){require('./widget-types').definition(t);if(ids.has(t.id))error('duplicate widget type');ids.add(t.id);}}
  return JSON.parse(JSON.stringify(m));
}
function files(m) { return [...new Set([...m.provides.flatMap(k => k === 'skill' ? [m.entries.skill.instructions] : k === 'skin' ? Object.values(m.entries.skin) : [m.entries[k]]), ...m.assets])]; }
function snapshot(root) {
  const mf = safeFile(root, manifestFile(root)); if (fs.statSync(mf).size > 65536) error('manifest is too large');
  const m = manifest(JSON.parse(fs.readFileSync(mf, 'utf8'))), data = {}; let size = 0;
  for (const name of files(m)) { const p = safeFile(root, name), n = fs.statSync(p).size; if (n > 8 * 1024 * 1024 || (size += n) > 24 * 1024 * 1024) error('plugin exceeds size limit'); data[name] = fs.readFileSync(p).toString('base64'); }
  return validateSnapshot({ manifest: m, files: data });
}
function validateSnapshot(s) {
  const m = manifest(s.manifest), allowed = files(m);
  if (!plain(s.files) || Object.keys(s.files).length !== allowed.length || Object.keys(s.files).some(k => !allowed.includes(k))) error('snapshot files do not match manifest');
  let bytes = 0;
  for (const k of allowed) { const v = s.files[k]; if (typeof v !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(v) || (bytes += Buffer.byteLength(v, 'base64')) > 24 * 1024 * 1024) error('invalid snapshot file'); }
  if (m.provides.includes('skill') && Buffer.byteLength(s.files[m.entries.skill.instructions], 'base64') > 24000) error('skill instructions are too long');
  if (m.provides.includes('theme')) theme(JSON.parse(Buffer.from(s.files[m.entries.theme], 'base64').toString()));
  if (m.provides.includes('skin')) for (const f of Object.values(m.entries.skin)) css(Buffer.from(s.files[f], 'base64').toString());
  return { manifest: m, files: { ...s.files } };
}
module.exports = { ID, SLOTS, SURFACES, TOKENS, PANEL_IDS, panelSymbols, theme, plain, error, fileName, manifestFile, safeFile, tokens, css, schema, setting, manifest, files, snapshot, validateSnapshot };
if (require.main === module) {
  const a = require('node:assert/strict'), os = require('node:os');
  a.deepEqual(tokens({ accent: '#ff6a2b', 'bar-height': '89px' }), { accent: '#ff6a2b', 'bar-height': '89px' });
  for (const material of ['classic', 'smoked', 'instrument', 'ink', 'phosphor']) a.deepEqual(tokens({ material }), { material });
  for (const material of ['glass', '', 'Smoked', 1]) a.throws(() => tokens({ material }));
  for (const v of [{ secret: 'red' }, { bg: 'url(https://evil.test)' }, { radius: '999px' }]) a.throws(() => tokens(v));
  a.deepEqual(theme({ fg: '#fff', panelSymbols: { x: [[2, 3, 'fg']] } }).panelSymbols.x, [[2, 3, 'fg']]);
  for (const symbols of [{ unknown: [[1, 1, '#fff']] }, { x: '<svg/>' }, { x: [] }, { x: Array(197).fill([1, 1, '#fff']) }, ...[[14, 0, '#fff'], [1.5, 0, '#fff'], [1, 1, 'url(x)'], [1, 1, 'sans'], [1, 1, '#fff', 'extra']].map(d => ({ x: [d] })), { x: [[1, 1, '#fff'], [1, 1, 'fg']] }]) a.throws(() => panelSymbols(symbols));
  a.deepEqual(theme({ fg: '#fff' }), { tokens: { fg: '#fff' }, modes: {}, panelSymbols: {} });
  a.deepEqual(theme({ modes: { light: { bg: '#fff', 'color-scheme': 'light' }, dark: {} } }).modes.dark, {});
  for (const modes of [{ light: { bg: 'url(x)' } }, { dark: { modes: {} } }, { light: { panelSymbols: {} } }, { other: {} }, []]) a.throws(() => theme({ modes }));
  a.equal(css('.tab { color: #eee; border-radius: 8px }').length, 1);
  for (const v of ['body {color:red}', '.x {position:fixed}', '@import "x";', '.x {background:url(x)}', '.x {color:var(--x)}', '.x{color:red!important}', '.x{c\\6flor:red}']) a.throws(() => css(v));
  a.ok(!fileName('../x') && !fileName('x/../y') && !fileName('/tmp/x') && !fileName('__epoch_bridge__.js') && !fileName('__dot_bridge__.js'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-pf-'));
  try {
    const m = { id: 'p-one', name: 'One', version: '1.0.0', author: 'Test', description: 'desc', provides: ['theme'], entries: { theme: 't.json' }, assets: [], settings: {}, capabilities: [] };
    const leg = path.join(tmp, 'leg'); fs.mkdirSync(leg);
    fs.writeFileSync(path.join(leg, 'dot-plugin.json'), JSON.stringify(m));
    fs.writeFileSync(path.join(leg, 't.json'), '{}');
    a.equal(snapshot(leg).manifest.id, 'p-one', 'legacy dot-plugin.json loads when epoch-plugin.json absent');
    fs.writeFileSync(path.join(leg, 'epoch-plugin.json'), JSON.stringify({ ...m, id: 'p-new' }));
    a.equal(snapshot(leg).manifest.id, 'p-new', 'epoch-plugin.json takes precedence over dot-plugin.json');
    const sym = path.join(tmp, 'sym'); fs.mkdirSync(sym);
    fs.writeFileSync(path.join(sym, 'dot-plugin.json'), JSON.stringify(m));
    fs.writeFileSync(path.join(sym, 't.json'), '{}');
    fs.symlinkSync(path.join(sym, 'dot-plugin.json'), path.join(sym, 'epoch-plugin.json'));
    a.throws(() => snapshot(sym), /symlink/, 'symlinked epoch-plugin.json is rejected rather than falling back');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log('plugin-format self-check ok');
}
