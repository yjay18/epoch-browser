// Main only. Safari's protected files are read from disposable copies; no Keychain access.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { query, isWeb, MAX, limitRows } = require('./chromium');
const copies = require('./temp-copies'), { sourcePath } = require('./source-path');
const FDA = 'Epoch needs Full Disk Access to read Safari';
function read(args) { return copies.run(() => readSource(args)); }
async function readSource({ safariDir, want = {} }) {
  if (!safariDir) throw Object.assign(new Error('Safari is not available'), { code: 'not-found' });
  const tmp = copies.create();
  try {
    sourcePath(safariDir);
    for (const [cat, file] of [['bookmarks', 'Bookmarks.plist'], ['history', 'History.db']]) {
      if (!want[cat]) continue;
      for (const suffix of ['', '-wal', '-journal']) {
        try { copies.check(); const source = sourcePath(safariDir, file + suffix); if (source) { await fs.promises.copyFile(source, path.join(tmp, file + suffix)); await fs.promises.chmod(path.join(tmp, file + suffix), 0o600); } }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
    }
    const out = { bookmarks: [], history: [], failed: 0, skipped: 0 };
    if (want.bookmarks && fs.existsSync(path.join(tmp, 'Bookmarks.plist'))) {
      const file = path.join(tmp, 'Bookmarks.plist'), b = fs.readFileSync(file);
      // macOS plutil converts the disposable binary copy, never the source.
      const xml = b.subarray(0, 8).toString() === 'bplist00' ? await new Promise((resolve, reject) => require('node:child_process').execFile('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', file], { maxBuffer: 32 * 1024 * 1024, signal: copies.signal() }, (e, stdout) => e ? reject(e) : resolve(stdout))) : b.toString();
      function walk(n, folder = '') {
        if (!n || out.bookmarks.length > MAX.bookmarks) return;
        if (isWeb(n.URLString)) out.bookmarks.push({ url: n.URLString, title: n.URIDictionary?.title || n.Title || '', folder });
        for (const child of n.Children || []) walk(child, [folder, n.Title].filter(Boolean).join('/'));
      }
      walk(parsePlist(xml));
      limitRows(out.bookmarks, 'bookmarks', out);
    }
    if (want.history) {
      const file = path.join(tmp, 'History.db'), columns = await query(file, 'PRAGMA table_info(history_visits)');
      const title = columns.some(r => r.name === 'title') ? 'v.title' : "''";
      const rows = await query(file, `SELECT i.url,i.visit_count,${title} AS title,MAX(v.visit_time)*1000+978307200000 AS last FROM history_items i JOIN history_visits v ON v.history_item=i.id GROUP BY i.id ORDER BY last DESC LIMIT ${MAX.history + 1}`);
      out.history = limitRows(rows, 'history', out).filter(r => isWeb(r.url)).map(r => ({ url: r.url, title: r.title || '', count: r.visit_count, last: r.last }));
    }
    return out;
  } catch (e) { copies.check(); if (['EACCES', 'EPERM'].includes(e.code)) throw Object.assign(new Error(FDA), { code: 'full-disk-access' }); throw new Error('Safari data could not be read'); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
// plist's public parser installs logging diagnostics. Decode the bookmark plist from a silent DOM instead.
function parsePlist(xml) {
  const invalid = () => { throw new Error('Safari bookmarks could not be read'); };
  const { DOMParser } = require(require('../paths').PACKAGED ? path.join(process.resourcesPath, 'site-app-libs/node_modules/@xmldom/xmldom') : '@xmldom/xmldom');
  try {
    const doc = new DOMParser({ errorHandler: { warning: invalid, error: invalid, fatalError: invalid } }).parseFromString(xml, 'application/xml');
    const children = node => Array.from(node.childNodes || []).filter(n => n.nodeType === 1);
    function value(node) {
      const nodes = children(node);
      switch (node.nodeName) {
        case 'plist': if (nodes.length !== 1) return invalid(); return value(nodes[0]);
        case 'dict': {
          const out = {};
          if (nodes.length % 2) return invalid();
          for (let i = 0; i < nodes.length; i += 2) {
            const key = nodes[i].textContent;
            if (nodes[i].nodeName !== 'key' || key === '__proto__') return invalid();
            Object.defineProperty(out, key, { value: value(nodes[i + 1]), enumerable: true, configurable: true, writable: true });
          }
          return out;
        }
        case 'array': return nodes.map(value);
        case 'string': case 'key': return node.textContent;
        case 'integer': case 'real': return Number(node.textContent);
        case 'true': return true;
        case 'false': return false;
        case 'data': return Buffer.from(node.textContent.replace(/\s/g, ''), 'base64');
        case 'date': return new Date(node.textContent);
        default: return invalid();
      }
    }
    if (doc.documentElement?.nodeName !== 'plist') return invalid();
    return value(doc.documentElement);
  } catch { return invalid(); }
}
async function preview(args) {
  const counts = {}, errors = {}, samples = {}, limited = {};
  for (const cat of ['bookmarks', 'history']) {
    try { const r = await read({ ...args, want: { [cat]: true } }); counts[cat] = r[cat].length;
      if (r.limited?.[cat]) limited[cat] = r.limited[cat];
      samples[cat] = (cat === 'history' ? require('../pages/import-samples').distinct(r[cat]) : r[cat]).slice(0, 5); }
    catch (e) { counts[cat] = 0; errors[cat] = e.code === 'full-disk-access' ? FDA : 'This category could not be read'; }
  }
  return { counts, errors, samples, limited };
}
module.exports = { read, preview, FDA };
