// File import: a passwords CSV and a bookmarks HTML export dropped onto Dot. Pure parsers (no Electron, no disk here —
// the caller reads the file and passes the text). OWNER: IMPORT builder (pass 4). Contract: ARCHITECTURE.md 16.
// Self-check: node importers/files.js
'use strict';

/**
 * Parse a passwords CSV (Chrome/Brave/Edge export: header `name,url,username,password,note`, order tolerant).
 * @returns {{ url:string, username:string, password:string }[]}  password kept in memory only; never logged.
 */
function parsePasswordsCsv(text) {
  const rows = parseCsv(String(text));
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = n => head.indexOf(n);
  const iUrl = col('url'), iUser = col('username'), iPass = col('password');
  if (iUrl < 0 || iUser < 0 || iPass < 0) return [];
  const out = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row.length || row.every(c => c === '')) continue;
    const url = (row[iUrl] || '').trim();
    if (!/^https?:\/\//i.test(url)) continue;
    out.push({ url, username: (row[iUser] || '').trim(), password: row[iPass] || '' });
  }
  return out;
}

/** Minimal RFC-4180-ish CSV (quotes, embedded commas and newlines). @returns {string[][]} */
function parseCsv(text) {
  const rows = [[]]; let field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; }
    else if (c === '"') q = true;
    else if (c === ',') { rows[rows.length - 1].push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; rows[rows.length - 1].push(field); field = ''; rows.push([]); }
    else field += c;
  }
  rows[rows.length - 1].push(field);
  if (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
  return rows;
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
      const href = (/href\s*=\s*"([^"]*)"/i.exec(attrs) || [])[1] || '';
      if (/^https?:\/\//i.test(href)) out.push({ url: href, title: decode(inner.trim()) || href, folder: stack.join('/') });
    }
  }
  return out;
}
const decode = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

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
  console.log('files-import stub self-check ok');
}
