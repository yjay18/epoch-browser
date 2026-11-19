// Build the bundled Kagi fallback; input is an explicitly supplied upstream JSON file.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { validateTemplate } = require('../site-keywords');
const SOURCE = 'af28e0bd9169fc76ada4db54536e4d72c5350a4a';
const FORMATS = new Set(['url_encode_placeholder', 'url_encode_space_to_plus', 'open_base_path', 'open_snap_domain']);
function build(rows) {
  if (!Array.isArray(rows)) throw new Error('Expected a Kagi bang array');
  const entries = [];
  for (const row of rows) {
    try {
      if (!row || typeof row.u !== 'string' || typeof row.s !== 'string' || !row.s.trim() || typeof row.d !== 'string') continue;
      if (row.fmt !== undefined && (!Array.isArray(row.fmt) || row.fmt.some(f => !FORMATS.has(f)))) continue;
      const template = row.u.replaceAll('{{{s}}}', '%s');
      if (/[{}]/.test(template)) continue;
      validateTemplate(template, true);
      const domain = new URL('https://' + row.d);
      if (domain.username || domain.password || domain.host !== row.d || domain.pathname !== '/' || domain.search || domain.hash || /[\x00-\x20\x7f]/.test(row.d)) continue;
      const triggers = [...new Set([row.t, ...(Array.isArray(row.ts) ? row.ts : [])].filter(t => typeof t === 'string' && /^[^\s!\x00-\x20\x7f]+$/.test(t)).map(t => t.toLowerCase()))];
      if (!triggers.length) continue;
      const entry = [triggers, row.s, template, row.d];
      if (row.fmt?.includes('url_encode_space_to_plus')) entry.push(1);
      entries.push(entry);
    } catch { /* Invalid upstream templates are omitted, never repaired. */ }
  }
  return { source: 'kagisearch/bangs@' + SOURCE, license: 'MIT; see bangs.LICENSE', entries };
}
if (require.main === module) {
  if (process.argv.length !== 3) throw new Error('Usage: node bin/build-bangs.js <path-to-kagi-bangs.json>');
  const result = build(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
  fs.writeFileSync(path.join(__dirname, '../bangs.json'), JSON.stringify(result) + '\n');
  console.log('Built ' + result.entries.length + ' bangs');
}
module.exports = { build };
