// TEST ONLY: a fake Chromium profile tree in a temp dir (Login Data encrypted with a FAKE Safe Storage secret, Bookmarks
// JSON, History SQLite) plus a passwords CSV and a bookmarks HTML export. Self-checks and e2e point the importer here
// instead of the owner's real profiles. Never shipped (exclude from dist). OWNER: IMPORT builder (pass 4).
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

// Chromium on macOS: "v10" + AES-128-CBC, key PBKDF2-SHA1(secret, 'saltysalt', 1003, 16), IV 16 spaces.
function encrypt(text, secret) {
  const key = crypto.pbkdf2Sync(secret, 'saltysalt', 1003, 16, 'sha1');
  const c = crypto.createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
  return Buffer.concat([Buffer.from('v10'), c.update(text, 'utf8'), c.final()]);
}
const micros = ms => (BigInt(ms) + 11644473600000n) * 1000n; // ms since 1970 -> Chromium time (past 2^53)

/** @returns {{root, appSupport, profile, secret, passwords:string[], csvPath, htmlPath, at:number, cleanup():void}} */
function fixture() {
  const at = Date.now();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-fixture-'));
  const appSupport = path.join(root, 'AS');
  const profile = path.join(appSupport, 'BraveSoftware/Brave-Browser/Default');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(path.join(appSupport, 'BraveSoftware/Brave-Browser/Profile 1'));
  fs.mkdirSync(path.join(appSupport, 'BraveSoftware/Brave-Browser/System Profile')); // not a user profile
  fs.mkdirSync(path.join(appSupport, 'Google/Chrome'), { recursive: true });            // a browser with no profile
  const secret = 'ZmFrZS1zYWZlLXN0b3JhZ2U='; // fake, base64-looking like the real ones
  const passwords = ['correct horse 1', 'pässwörd,2'];
  const { DatabaseSync } = require('node:sqlite');

  const ld = new DatabaseSync(path.join(profile, 'Login Data'));
  ld.exec('CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER)');
  const ins = ld.prepare('INSERT INTO logins VALUES (?, ?, ?, ?)');
  ins.run('https://shop.test/login', 'ann', encrypt(passwords[0], secret), 0);
  ins.run('https://mail.test/', 'bob@mail.test', encrypt(passwords[1], secret), 0);
  ins.run('https://other.test/', 'cy', encrypt('elsewhere', 'another-key'), 0); // undecryptable
  ins.run('https://never.test/', '', Buffer.alloc(0), 1);                       // "never save" entry
  ins.run('android://hash@com.example.app/', 'dee', encrypt('x', secret), 0);   // not a web origin
  ld.close();

  fs.writeFileSync(path.join(profile, 'Bookmarks'), JSON.stringify({ version: 1, roots: {
    bookmark_bar: { type: 'folder', name: 'Bookmarks bar', children: [
      { type: 'url', name: 'A site', url: 'https://a.test/' },
      { type: 'folder', name: 'Dev', children: [
        { type: 'url', name: 'Docs', url: 'https://dev.test/docs' },
        { type: 'url', name: 'skip', url: 'ftp://files.test/' }] }] },
    other: { type: 'folder', name: 'Other bookmarks', children: [{ type: 'url', name: 'Other', url: 'https://other.test/' }] }
  } }));
  fs.writeFileSync(path.join(appSupport, 'BraveSoftware/Brave-Browser/Profile 1/Bookmarks'), '{"roots":{}}');

  const h = new DatabaseSync(path.join(profile, 'History'));
  h.exec('CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER, hidden INTEGER)');
  const hi = h.prepare('INSERT INTO urls (url, title, visit_count, last_visit_time, hidden) VALUES (?, ?, ?, ?, ?)');
  hi.run('https://old.test/page', 'Old page', 2, micros(at - 86400000 * 3), 0);
  hi.run('https://news.test/', 'News', 9, micros(at - 60000), 0);
  hi.run('https://hidden.test/', 'Hidden', 1, micros(at), 1);
  hi.run('file:///etc/hosts', 'hosts', 1, micros(at), 0);
  h.close();
  fs.writeFileSync(path.join(profile, 'Cookies'), 'never read'); // the importer must never touch this

  const csvPath = path.join(root, 'passwords.csv');
  fs.writeFileSync(csvPath, 'name,url,username,password,note\nShop,https://shop.test/,ann,"csv,pw",\nBad,notaurl,x,y,\n');
  const htmlPath = path.join(root, 'bookmarks.html');
  fs.writeFileSync(htmlPath, '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<H1>Bookmarks</H1>\n<DL><p>\n<DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bar</H3>\n'
    + '<DL><p>\n<DT><A HREF="https://html.test/one" ADD_DATE="1">One &amp; Two</A>\n</DL><p>\n<DT><A HREF="https://html.test/two">Two</A>\n</DL><p>\n');

  return { root, appSupport, profile, secret, passwords, csvPath, htmlPath, at, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

module.exports = { fixture, encrypt };
