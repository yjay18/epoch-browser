// File import: a passwords CSV and a bookmarks HTML export dropped onto Dot. Pure parsers (no Electron, no disk here —
// the caller reads the file and passes the text). OWNER: IMPORT builder (pass 4). Contract: ARCHITECTURE.md 16.
// Self-check: node importers/files.js
'use strict';

/**
 * Parse a passwords CSV (Chrome/Brave/Edge export: header `name,url,username,password,note`, order tolerant).
 * @returns {{ url:string, username:string, password:string }[]}  password kept in memory only; never logged.
 */
function parsePasswordsCsv(text, { report = false } = {}) {
  const parsed = parseCsv(String(text).replace(/^\uFEFF/, ''), { report: true });
  const rows = parsed.rows;
  const result = { rows: [], total: Math.max(0, rows.slice(1).filter(r => r.some(c => c !== '')).length), rejected: 0, complete: parsed.complete };
  const done = () => report ? result : result.rows;
  if (!rows.length) { result.complete = false; return done(); }
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = n => head.indexOf(n);
  const iUrl = col('url'), iUser = col('username'), iPass = col('password');
  if (iUrl < 0 || iUser < 0 || iPass < 0) { result.complete = false; return done(); }
  const out = result.rows;
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row.length || row.every(c => c === '')) continue;
    const url = (row[iUrl] || '').trim();
    if (!/^https?:\/\//i.test(url) || row.length !== head.length) { result.rejected++; continue; }
    out.push({ url, username: (row[iUser] || '').trim(), password: row[iPass] || '' });
  }
  return done();
}

/** Minimal RFC-4180-ish CSV (quotes, embedded commas and newlines). @returns {string[][]} */
function parseCsv(text, { report = false } = {}) {
  const rows = [[]]; let field = '', q = false, closed = false, complete = true;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else { q = false; closed = true; } } else field += c; }
    else if (c === '"') { if (field || closed) complete = false; q = true; }
    else if (c === ',') { rows[rows.length - 1].push(field); field = ''; closed = false; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; rows[rows.length - 1].push(field); field = ''; rows.push([]); closed = false; }
    else { if (closed) complete = false; field += c; }
  }
  rows[rows.length - 1].push(field);
  if (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
  return report ? { rows, complete: complete && !q } : rows;
}

/**
 * Parse a Netscape bookmarks HTML export into a flat list (folder path kept). No DOM: a tolerant tag scan.
 * @returns {{ url:string, title:string, folder:string }[]}
 */
function parseBookmarksHtml(text) {
  const out = []; const stack = [];
  const re = /<(\/?)(h3|dl|a)\b([^>]*)>([^<]*)/gi; // enough for A (links) and H3 (folder names)
  let m;
  while ((m = re.exec(String(text)))) {
    const [, close, tag, attrs, inner] = m;
    const t = tag.toLowerCase();
    if (t === 'h3' && !close) stack.push(decode(inner.trim()));
    else if (t === 'dl' && close) stack.pop();
    else if (t === 'a' && !close) {
      const href = decode((/href\s*=\s*"([^"]*)"/i.exec(attrs) || [])[1] || ''); // §177: &amp; in an address is &
      if (/^https?:\/\//i.test(href)) out.push({ url: href, title: decode(inner.trim()) || href, folder: stack.join('/') });
    }
  }
  return out;
}
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
// one pass, so "&amp;lt;" stays "&lt;" (no double decoding)
const decode = s => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (m, e) => {
  if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? m;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
});

module.exports = { parsePasswordsCsv, parseBookmarksHtml, parseCsv };

// node importers/files.js : the pure parsers.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const csv = 'name,url,username,password,note\nExample,https://example.com,ann,"p,w\n2",hi\n,http://x.test,bob,secret,\nbad,notaurl,z,z,';
  const pw = parsePasswordsCsv(csv);
  assert.equal(pw.length, 2);
  assert.deepEqual(pw[0], { url: 'https://example.com', username: 'ann', password: 'p,w\n2' });
  assert.equal(pw[1].url, 'http://x.test');
  const html = '<DL><DT><H3>Bar</H3><DL><DT><A HREF="https://a.test/1">One &amp; Two</A><DT><A HREF="ftp://skip">no</A></DL></DL>';
  const bm = parseBookmarksHtml(html);
  assert.equal(bm.length, 1);
  assert.deepEqual(bm[0], { url: 'https://a.test/1', title: 'One & Two', folder: 'Bar' });
  assert.equal(decode('&amp;lt; &#39;x&#x27; &copy;'), "&lt; 'x' &copy;");
  assert.equal(parsePasswordsCsv('\uFEFFurl,username,password\nhttps://b.test,u,p').length, 1);
  assert.deepEqual(parsePasswordsCsv('name,url\nx,https://a.test'), []); // no password column
  assert.equal(parseBookmarksHtml('<DL><DT><A HREF="https://s.test/?q=one&amp;sort=asc">s</A></DL>')[0].url, 'https://s.test/?q=one&sort=asc', 'addresses are decoded like titles (§177)');
  const nested = parseBookmarksHtml('<DL><DT><H3>A</H3><DL><DT><H3>B</H3><DL><DT><A HREF="https://n.test/">n</A></DL><DT><A HREF="https://m.test/">m</A></DL></DL>');
  assert.deepEqual(nested.map(b => b.folder), ['A/B', 'A']);
  console.log('files-import self-check ok');
}
