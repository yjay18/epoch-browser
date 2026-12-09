// Bounded JSON Schema subset, shared by package validation and calls at the core API boundary.
'use strict';
const APIS = Object.freeze([
  'routines.run',
  'read_page',
  'devtools_console',
  'devtools_network',
  'devtools_inspect',
  'devtools_eval',
  'devtools_cdp',
  'navigate',
  'click',
  'type',
  'new_tab',
  'list_tabs',
  'open_tab',
  'close_tabs',
  'group_tabs',
  'ungroup_tabs',
  'close_group',
  'request_takeover',
  'use_background',
  'install_extension',
  'login',
  'change_look',
  'looks.context',
  'site_styles.context',
  'site_styles.apply',
  'site_styles.reader',
  'site_styles.translate',
  'settings.get',
  'settings.set',
  'widget-types.create',
  'dashboards.list',
  'dashboards.create',
  'dashboards.edit',
  'dashboards.inspect',
  'create_widget',
  'watch.list',
  'watch.refresh',
  'bookmarks.list',
  'history.search',
  'lab.request',
  'lab.files',
  'lab.read',
  'lab.write',
  'lab.run',
  'lab.network',
  'lab.export',
  'lab.widget',
  'commands.index',
  'commands.run',
  'switch_tab',
  'show_tabs',
  'dashboards.set_widget_design',
  'dashboards.set_dashboard_design'
]);
const bad = text => {
  throw Object.assign(new Error(text), { code: 'bad-input' });
};
const plain = x =>
  !!x &&
  typeof x === 'object' &&
  !Array.isArray(x) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(x));
function schema(s, depth = 0) {
  if (
    !plain(s) ||
    depth > 8 ||
    Object.keys(s).some(
      k =>
        ![
          'type',
          'description',
          'properties',
          'required',
          'additionalProperties',
          'items',
          'enum',
          'minimum',
          'maximum',
          'maxLength',
          'maxItems'
        ].includes(k)
    )
  )
    bad('unsupported skill input schema');
  if (
    s.type !== undefined &&
    !['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'].includes(s.type)
  )
    bad('invalid schema type');
  if (s.description !== undefined && (typeof s.description !== 'string' || s.description.length > 1000))
    bad('invalid schema description');
  if (s.type === 'object') {
    if (
      !plain(s.properties) ||
      Object.keys(s.properties).length > 32 ||
      !Array.isArray(s.required) ||
      s.required.some(k => !Object.hasOwn(s.properties, k)) ||
      s.additionalProperties !== false
    )
      bad('skill objects must declare their properties');
    for (const [k, v] of Object.entries(s.properties)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(k) || ['constructor', 'prototype'].includes(k))
        bad('invalid schema property');
      schema(v, depth + 1);
    }
  }
  if (s.type === 'array') schema(s.items, depth + 1);
  if (
    s.enum !== undefined &&
    (!Array.isArray(s.enum) ||
      s.enum.length > 40 ||
      s.enum.some(v => v !== null && !['string', 'number', 'boolean'].includes(typeof v)))
  )
    bad('invalid schema enum');
  for (const k of ['minimum', 'maximum', 'maxLength', 'maxItems'])
    if (s[k] !== undefined && !Number.isFinite(s[k])) bad('invalid schema bound');
  return s;
}
function validate(s, v, depth = 0, at = 'input') {
  if (depth > 12) bad('skill input is too deep');
  const type = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
  if (s.type && (s.type === 'integer' ? !Number.isSafeInteger(v) : s.type !== type))
    bad(`wrong skill input type · ${at} must be ${s.type === 'array' || s.type === 'object' || s.type === 'integer' ? 'an' : 'a'} ${s.type}, not ${type}`);
  if (s.enum && !s.enum.includes(v)) bad('unknown skill input choice');
  if (typeof v === 'string' && v.length > (s.maxLength ?? 65536)) bad('skill text is too long');
  if (
    typeof v === 'number' &&
    (!Number.isFinite(v) || v < (s.minimum ?? -Infinity) || v > (s.maximum ?? Infinity))
  )
    bad('invalid skill number');
  if (type === 'object') {
    if (!plain(v)) bad('invalid skill object');
    if (s.type === 'object') {
      if (
        Object.keys(v).some(k => !Object.hasOwn(s.properties, k)) ||
        s.required.some(k => !Object.hasOwn(v, k))
      )
        // name the expected fields: a model that guessed {target} or {submit} corrects itself on the next call
        bad(`undeclared or missing skill input · expected {${Object.keys(s.properties).map(k => k + (s.required.includes(k) ? '' : '?')).join(', ')}}`);
      for (const [k, x] of Object.entries(v)) validate(s.properties[k], x, depth + 1, at + '.' + k);
    }
  }
  if (type === 'array') {
    if (v.length > (s.maxItems ?? 1000)) bad('too many skill items');
    if (s.items) for (const x of v) validate(s.items, x, depth + 1, at + '[]');
  }
  return v;
}
function entry(e) {
  if (
    !plain(e) ||
    Object.keys(e).sort().join() !== 'actions,apis,instructions' ||
    typeof e.instructions !== 'string' ||
    !require('./plugin-format').fileName(e.instructions) ||
    !e.instructions.endsWith('.md')
  )
    bad('invalid skill entry');
  if (
    !Array.isArray(e.apis) ||
    e.apis.length > APIS.length ||
    new Set(e.apis).size !== e.apis.length ||
    e.apis.some(a => !APIS.includes(a))
  )
    bad('unknown skill API');
  if (
    !Array.isArray(e.actions) ||
    !e.actions.length ||
    e.actions.length > 32 ||
    new Set(e.actions.map(a => a.name)).size !== e.actions.length
  )
    bad('invalid skill actions');
  for (const a of e.actions) {
    if (
      !plain(a) ||
      Object.keys(a).sort().join() !== 'api,description,input_schema,name' ||
      !/^[a-z][a-z0-9_]{0,47}$/.test(a.name) ||
      typeof a.description !== 'string' ||
      a.description.length > 1000 ||
      !e.apis.includes(a.api)
    )
      bad('skill action calls an undeclared API');
    schema(a.input_schema);
  }
  return e;
}
module.exports = { plain, APIS, entry, schema, validate, bad };
