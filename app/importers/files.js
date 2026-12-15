// File import: a passwords CSV and a bookmarks HTML export dropped onto Epoch. Pure parsers (no Electron, no disk here —
// the caller reads the file and passes the text). OWNER: IMPORT builder (pass 4). Contract: ARCHITECTURE.md 16.
// Self-check: node importers/files.js
'use strict';

/** First usable http(s) address from a cell (Bitwarden separates multiple URIs with commas). */
// 1Password, LastPass and Bitwarden keep a typed address as typed: "example.com/login" means https. A typed host is a
// name whose last label starts with a letter (so "1.2.3" is not read as an IPv4 address) or a four-part IPv4 address.
const TYPED = String.raw`(?:(?:[\p{L}\p{N}-]+\.)+\p{L}[\p{L}\p{N}-]*|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?`;
const TYPED_HOST = new RegExp(`^${TYPED}(?:[/?#]|$)`, 'iu');
// Bitwarden lists several addresses in one cell with commas: split before each address, with a scheme or typed.
const URI_LIST = new RegExp(String.raw`[\r\n]+|,\s*(?=[a-z][a-z0-9+.-]*:\/\/|${TYPED}(?:[/?#,]|$))`, 'iu');

function firstWebUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isOk = c => {
    if (!/^https?:\/\//i.test(c)) return false;
    try { const u = new URL(c); return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname; } catch { return false; }
  };
  const web = c => { c = c.trim(); if (TYPED_HOST.test(c)) c = 'https://' + c; return isOk(c) ? c : ''; };
  const parts = s.split(URI_LIST);
  if (parts.length > 1) return parts.map(web).find(Boolean) || '';
  return web(s) || s.split(',').map(web).find(Boolean) || '';
}

/**
 * Parse a passwords CSV from Chrome/Edge/Brave, Firefox, Safari/Apple Passwords, 1Password, Bitwarden, LastPass or Epoch.
 * Matches headers case-insensitively after trimming; keeps every cell as plain data.
 * @returns {{ url:string, username:string, password:string, totp?:string }[]}  password/totp kept in memory only; never logged.
 */
function parsePasswordsCsv(text, { report = false } = {}) {
  const parsed = parseCsv(String(text).replace(/^\uFEFF/, ''), { report: true });
  const rows = parsed.rows;
  const result = { rows: [], total: Math.max(0, rows.slice(1).filter(r => r.some(c => c !== '')).length), rejected: 0, skipped: 0, complete: parsed.complete };
  const done = () => report ? result : result.rows;
  if (!rows.length) { result.complete = false; return done(); }
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = (...names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
  const iUrl = col('url', 'website', 'login_uri');
  const iUser = col('username', 'login_username');
  const iPass = col('password', 'login_password');
  const iTotp = col('otpauth', 'login_totp', 'totp');
  const iType = col('type');
  const isBitwarden = head.includes('login_uri') || head.includes('login_username') || head.includes('login_password');
  const isLastPass = head.includes('grouping') && head.includes('extra');
  if (iUrl < 0 || iUser < 0 || iPass < 0) { result.complete = false; return done(); }
  const out = result.rows;
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row.length || row.every(c => c === '')) continue;
    if (row.length !== head.length) { result.rejected++; continue; }
    if (isBitwarden && iType >= 0 && (row[iType] || '').trim().toLowerCase() !== 'login') { result.skipped++; continue; }
    if (isLastPass && (row[iUrl] || '').trim().toLowerCase() === 'http://sn') { result.skipped++; continue; } // a LastPass secure note
    const url = firstWebUrl(row[iUrl]);
    if (!url) { result.rejected++; continue; }
    const totp = iTotp >= 0 ? (row[iTotp] || '').trim() : '';
    out.push({ url, username: (row[iUser] || '').trim(), password: row[iPass] || '', ...(totp ? { totp } : {}) });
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

  // Wider CSV header sets: Firefox, Safari/Apple Passwords, 1Password, Epoch export, Bitwarden, LastPass
  {
    const ff = parsePasswordsCsv('url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged\nhttps://ff.test,fuser,fpw,,https://ff.test,{g},1,2,3');
    assert.deepEqual(ff, [{ url: 'https://ff.test', username: 'fuser', password: 'fpw' }]);
    const apple = parsePasswordsCsv(' Title , URL , Username , Password , Notes , OTPAuth \nShop,https://apple.test,auser,apw,,otpauth://totp/Shop?secret=JBSWY3DPEHPK3PXP');
    assert.deepEqual(apple, [{ url: 'https://apple.test', username: 'auser', password: 'apw', totp: 'otpauth://totp/Shop?secret=JBSWY3DPEHPK3PXP' }]);
    const op = parsePasswordsCsv('Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nMail,https://op.test,ouser,opw,JBSWY3DPEHPK3PXP,false,false,,');
    assert.deepEqual(op, [{ url: 'https://op.test', username: 'ouser', password: 'opw', totp: 'JBSWY3DPEHPK3PXP' }]);
    const epoch = parsePasswordsCsv('Title,Website,Username,Password,OTPAuth,Notes\nepoch.test,https://epoch.test,duser,dpw,otpauth://totp/epoch.test?secret=JBSWY3DPEHPK3PXP,');
    assert.deepEqual(epoch, [{ url: 'https://epoch.test', username: 'duser', password: 'dpw', totp: 'otpauth://totp/epoch.test?secret=JBSWY3DPEHPK3PXP' }]);
    const bw = parsePasswordsCsv(
      'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n' +
      ',,login,Multi,,,,"https://first.test/login, https://second.test/login",buser,bpw,JBSWY3DPEHPK3PXP\n' +
      ',,login,AppFirst,,,,"androidapp://com.foo,https://fallback.test/in",b2,bpw2,\n' +
      ',,note,SecretNote,hello,,,,,,\n' +
      ',,login,NoUrl,,,,notaurl,b3,bpw3,',
      { report: true }
    );
    assert.equal(bw.rows.length, 2);
    assert.equal(bw.skipped, 1, 'Bitwarden non-login row is skipped');
    assert.equal(bw.rejected, 1, 'row without usable http(s) address is counted as rejected');
    assert.deepEqual(bw.rows[0], { url: 'https://first.test/login', username: 'buser', password: 'bpw', totp: 'JBSWY3DPEHPK3PXP' });
    assert.deepEqual(bw.rows[1], { url: 'https://fallback.test/in', username: 'b2', password: 'bpw2' });
    const lp = parsePasswordsCsv('url,username,password,totp,extra,name,grouping,fav\nhttps://lp.test/path?a=1,2,luser,lpw,JBSWY3DPEHPK3PXP,,LP,,0');
    assert.equal(lp.length, 0, 'unquoted comma breaks column count as expected');
    const lpQ = parsePasswordsCsv('url,username,password,totp,extra,name,grouping,fav\n"https://lp.test/path?a=1,2",luser,lpw,JBSWY3DPEHPK3PXP,,LP,,0\nhttps://lp2.test,"=cmd|x","<b>pw</b>","=bad",,,Work,0');
    assert.deepEqual(lpQ[0], { url: 'https://lp.test/path?a=1,2', username: 'luser', password: 'lpw', totp: 'JBSWY3DPEHPK3PXP' });
    assert.deepEqual(lpQ[1], { url: 'https://lp2.test', username: '=cmd|x', password: '<b>pw</b>', totp: '=bad' }, 'CSV cells stay plain data');
    const lpReal = parsePasswordsCsv('url,username,password,totp,extra,name,grouping,fav\nhttp://sn,,,,"NoteType:Bank Account\nBank Name:x",Bank,,0\nexample.com/login,luser,lpw,,,Typed,,0\nshop.test:8443,suser,spw,,,Port,,0', { report: true });
    assert.equal(lpReal.skipped, 1, 'a LastPass secure note is skipped, not failed');
    assert.equal(lpReal.rejected, 0);
    assert.deepEqual(lpReal.rows.map(r => r.url), ['https://example.com/login', 'https://shop.test:8443'], 'a typed address without a scheme means https');
    assert.equal(parsePasswordsCsv('url,username,password\nhtts:/broken.url,u,p\nLanguage:en-GB,u,p\nmailto:a@b.test,u,p\nuser@b.test,u,p\nlocalhost,u,p\n1.2.3,u,p\nv2.0,u,p', { report: true }).rejected, 7, 'only host-like text gains https');
    assert.deepEqual(parsePasswordsCsv('url,username,password\n192.168.1.1,u,p\nmünchen.example/login,u,p').map(r => r.url), ['https://192.168.1.1', 'https://münchen.example/login'], 'IPv4 and international typed hosts');
    const bwMixed = parsePasswordsCsv('folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,Mixed,,,,"androidapp://org.example.app,portal.example,https://later.example",u,p,\n,,login,Intranet,,,,http://sn,u,p,');
    assert.deepEqual(bwMixed.map(r => r.url), ['https://portal.example', 'http://sn'], 'the first web address in a mixed list; "http://sn" is a LastPass note only in a LastPass file');
  }
  console.log('files-import self-check ok');
}
