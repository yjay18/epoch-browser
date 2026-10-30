// Main only. Safari's protected files are read from disposable copies; no Keychain access.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { query, isWeb } = require('./chromium');
const FDA = 'Dot needs Full Disk Access to read Safari';
async function read({ safariDir, want = {} }) {
  if (!safariDir) throw Object.assign(new Error('Safari is not available'), { code: 'not-found' });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-import-safari-'));
  try {
    for (const [cat, file] of [['bookmarks', 'Bookmarks.plist'], ['history', 'History.db']]) {
      if (!want[cat]) continue;
      for (const suffix of ['', '-wal', '-journal']) {
        try { await fs.promises.copyFile(path.join(safariDir, file + suffix), path.join(tmp, file + suffix)); }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
    }
    const out = { bookmarks: [], history: [], failed: 0, skipped: 0 };
    if (want.bookmarks && fs.existsSync(path.join(tmp, 'Bookmarks.plist'))) {
      const file = path.join(tmp, 'Bookmarks.plist'), b = fs.readFileSync(file);
      // plist parses XML; macOS plutil converts the disposable binary copy, never the source.
      const xml = b.subarray(0, 8).toString() === 'bplist00' ? await new Promise((resolve, reject) => require('node:child_process').execFile('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', file], { maxBuffer: 32 * 1024 * 1024 }, (e, stdout) => e ? reject(e) : resolve(stdout))) : b.toString();
      function walk(n, folder = '') {
        if (!n || out.bookmarks.length >= 10000) return;
        if (isWeb(n.URLString)) out.bookmarks.push({ url: n.URLString, title: n.URIDictionary?.title || n.Title || '', folder });
        for (const child of n.Children || []) walk(child, [folder, n.Title].filter(Boolean).join('/'));
      }
      walk(require('plist').parse(xml));
    }
    if (want.history) {
      const file = path.join(tmp, 'History.db'), columns = await query(file, 'PRAGMA table_info(history_visits)');
      const title = columns.some(r => r.name === 'title') ? 'v.title' : "''";
      out.history = (await query(file, `SELECT i.url,i.visit_count,${title} AS title,MAX(v.visit_time)*1000+978307200000 AS last FROM history_items i JOIN history_visits v ON v.history_item=i.id GROUP BY i.id ORDER BY last DESC LIMIT 50000`))
        .filter(r => isWeb(r.url)).map(r => ({ url: r.url, title: r.title || '', count: r.visit_count, last: r.last }));
    }
    return out;
  } catch (e) { if (['EACCES', 'EPERM'].includes(e.code)) throw Object.assign(new Error(FDA), { code: 'full-disk-access' }); throw e; }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
async function preview(args) {
  const counts = {}, errors = {}, samples = {};
  for (const cat of ['bookmarks', 'history']) {
    try { const r = await read({ ...args, want: { [cat]: true } }); counts[cat] = r[cat].length; samples[cat] = r[cat].slice(0, 5); }
    catch (e) { counts[cat] = 0; errors[cat] = e.code === 'full-disk-access' ? FDA : 'This category could not be read'; }
  }
  return { counts, errors, samples };
}
module.exports = { read, preview, FDA };
