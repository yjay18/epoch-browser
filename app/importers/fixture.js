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
  return Buffer.concat([Buffer.from('v10'), c.update(text), c.final()]);
}
const micros = ms => (BigInt(ms) + 11644473600000n) * 1000n; // ms since 1970 -> Chromium time (past 2^53)

/** @returns {{root, appSupport, profile, secret, passwords:string[], csvPath, htmlPath, at:number, cleanup():void}} */
function fixture({ cookieVersion = 24, large = false, extensionStates = false, repeatedHistory = false } = {}) {
  const at = Date.now();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-fixture-'));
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
  fs.writeFileSync(path.join(appSupport, 'BraveSoftware/Brave-Browser/Profile 1/Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Work', children: [{ type: 'url', name: 'Work bookmark', url: 'https://work-profile.test/' }] } } }));

  const helium = path.join(appSupport, 'net.imput.helium/Default');
  fs.mkdirSync(helium, { recursive: true });
  fs.copyFileSync(path.join(profile, 'Login Data'), path.join(helium, 'Login Data'));
  fs.writeFileSync(path.join(helium, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Helium', children: [{ type: 'url', name: 'Helium fixture', url: 'https://helium-fixture.test/' }] } } }));

  const h = new DatabaseSync(path.join(profile, 'History'));
  h.exec('CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER, hidden INTEGER)');
  const hi = h.prepare('INSERT INTO urls (url, title, visit_count, last_visit_time, hidden) VALUES (?, ?, ?, ?, ?)');
  hi.run('https://old.test/page', 'Old page', 2, micros(at - 86400000 * 3), 0);
  hi.run('https://news.test/', 'News', 9, micros(at - 60000), 0);
  hi.run('https://hidden.test/', 'Hidden', 1, micros(at), 1);
  hi.run('file:///etc/hosts', 'hosts', 1, micros(at), 0);
  if (repeatedHistory) {
    for (let i = 0; i < 6; i++) hi.run(i < 2 ? 'https://news.test/' : 'https://news.test/page/' + i, 'News', 1, micros(at - i * 1000), 0);
    hi.run('https://news.test/another', 'Another page', 1, micros(at - 30000), 0);
  }
  h.close();
  fs.writeFileSync(path.join(appSupport, 'BraveSoftware/Brave-Browser/Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Personal' }, 'Profile 1': { name: 'Work' } } } }));
  fs.mkdirSync(path.join(profile, 'Network'));
  const cookies = new DatabaseSync(path.join(profile, cookieVersion >= 24 ? 'Network/Cookies' : 'Cookies'));
  cookies.exec(`CREATE TABLE meta(key TEXT,value TEXT); INSERT INTO meta VALUES ('version','${cookieVersion}');
    CREATE TABLE cookies(host_key TEXT,name TEXT,value TEXT,encrypted_value BLOB,path TEXT,expires_utc INTEGER,is_secure INTEGER,is_httponly INTEGER,samesite INTEGER,has_expires INTEGER,is_persistent INTEGER,source_scheme INTEGER,top_frame_site_key TEXT)`);
  const ci = cookies.prepare('INSERT INTO cookies VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const cookieValue = 'fixture-cookie-secret';
  function cookie(host, name, { secure = 1, path: cp = '/', expires = at + 86400000, session = false, badHash = false } = {}) {
    const payload = cookieVersion >= 24 ? Buffer.concat([crypto.createHash('sha256').update(badHash ? 'wrong.test' : host).digest(), Buffer.from(cookieValue)]) : Buffer.from(cookieValue);
    ci.run(host, name, '', encrypt(payload, secret), cp, micros(expires), secure, 1, 1, session ? 0 : 1, session ? 0 : 1, secure ? 2 : 1, '');
  }
  cookie('shop.test', 'host'); cookie('.shop.test', 'domain'); cookie('shop.test', '__Host-valid'); cookie('shop.test', '__Secure-valid');
  cookie('shop.test', 'session', { session: true }); cookie('shop.test', 'expired', { expires: at - 1000 });
  cookie('.shop.test', '__Host-invalid'); cookie('shop.test', '__Secure-invalid', { secure: 0 }); cookie('https://bad.test', 'malformed');
  if (cookieVersion >= 24) cookie('shop.test', 'wrong-hash', { badHash: true });
  if (large) for (let i = 0; i < 11000; i++) cookie('large.test', 'cookie' + i);
  cookies.close();
  const web = new DatabaseSync(path.join(profile, 'Web Data'));
  web.exec(`CREATE TABLE autofill_profiles(guid TEXT,company_name TEXT,street_address TEXT,city TEXT,state TEXT,zipcode TEXT,country_code TEXT);
    CREATE TABLE autofill_profile_names(guid TEXT,first_name TEXT,middle_name TEXT,last_name TEXT,full_name TEXT);
    CREATE TABLE autofill_profile_emails(guid TEXT,email TEXT); CREATE TABLE autofill_profile_phones(guid TEXT,number TEXT);
    CREATE TABLE credit_cards(guid TEXT,name_on_card TEXT,expiration_month INTEGER,expiration_year INTEGER,card_number_encrypted BLOB,nickname TEXT);
    CREATE TABLE keywords(keyword TEXT,url TEXT);`);
  web.prepare('INSERT INTO autofill_profiles VALUES (?,?,?,?,?,?,?)').run('address1', 'Fixture Studio', '1 Example Street\\nFlat 2'.replace('\\n', '\n'), 'Lisbon', '', '1100', 'PT');
  web.exec("INSERT INTO autofill_profile_names VALUES ('address1','Ann','','Lee','Ann Lee'); INSERT INTO autofill_profile_emails VALUES ('address1','ann@example.test'); INSERT INTO autofill_profile_phones VALUES ('address1','+353 1234');");
  const cardNumber = '4242424242424242';
  web.prepare('INSERT INTO credit_cards VALUES (?,?,?,?,?,?)').run('card1', 'Ann Lee', 12, 2030, encrypt(cardNumber, secret), 'Fixture');
  const kw = web.prepare('INSERT INTO keywords VALUES (?,?)');
  for (const row of [['docs','https://docs.test/search?q={searchTerms}'], ['yt','https://evil.test/{searchTerms}'], ['/new','https://x.test/{searchTerms}'], ['unsafe','http://x.test/{searchTerms}']]) kw.run(...row);
  web.close();
  const extensionId = 'a'.repeat(32), unpackedId = 'b'.repeat(32);
  for (const id of [extensionId, unpackedId]) { fs.mkdirSync(path.join(profile, 'Extensions', id, '1.0_0'), { recursive: true }); fs.writeFileSync(path.join(profile, 'Extensions', id, '1.0_0/manifest.json'), JSON.stringify({ name: id === extensionId ? 'Fixture extension' : 'Unpacked fixture', version: '1.0', manifest_version: 3 })); }
  const prefs = { [extensionId]: { from_webstore: true }, [unpackedId]: { from_webstore: false, state: 1 } }, secure = { [extensionId]: { disable_reasons: [] } };
  if (extensionStates) {
    for (const [letter, state] of Object.entries({ c: { disable_reasons: [1] }, d: { disable_reasons: 1 }, e: { state: 0 }, f: { disable_reasons: 0 }, g: { disable_reasons: 1 }, h: { state: 1 } })) {
      const id = letter.repeat(32), dir = path.join(profile, 'Extensions', id, '1.0_0');
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ name: 'Fixture ' + letter, version: '1.0', manifest_version: 3 }));
      prefs[id] = { from_webstore: true, ...state };
    }
    secure['g'.repeat(32)] = { disable_reasons: [] };
    secure['h'.repeat(32)] = { disable_reasons: [1] };
  }
  fs.writeFileSync(path.join(profile, 'Preferences'), JSON.stringify({ extensions: { settings: prefs } }));
  fs.writeFileSync(path.join(profile, 'Secure Preferences'), JSON.stringify({ extensions: { settings: secure } }));
  fs.mkdirSync(path.join(profile, 'Extensions', extensionId, '1.0_0/_locales/en'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'Extensions', extensionId, '1.0_0/manifest.json'), JSON.stringify({ name: '__MSG_ExtName__', default_locale: 'en', version: '1.0', manifest_version: 3 }));
  fs.writeFileSync(path.join(profile, 'Extensions', extensionId, '1.0_0/_locales/en/messages.json'), JSON.stringify({ extname: { message: 'Fixture extension' } }));
  const safariDir = path.join(root, 'Safari'); fs.mkdirSync(safariDir);
  const safariBookmarks = { Title: 'Bookmarks', Children: [{ Title: 'Favourites', Children: [{ WebBookmarkType: 'WebBookmarkTypeLeaf', URLString: 'https://safari.test/', URIDictionary: { title: 'Safari fixture' } }] }] };
  fs.writeFileSync(path.join(safariDir, 'Bookmarks.plist'), require('plist').build(safariBookmarks));
  // Produce a binary plist with the installed macOS tool, operating only on this synthetic fixture.
  if (process.platform === 'darwin') require('node:child_process').execFileSync('/usr/bin/plutil', ['-convert', 'binary1', path.join(safariDir, 'Bookmarks.plist')]);
  const sh = new DatabaseSync(path.join(safariDir, 'History.db'));
  sh.exec('CREATE TABLE history_items(id INTEGER PRIMARY KEY,url TEXT,visit_count INTEGER); CREATE TABLE history_visits(history_item INTEGER,visit_time REAL,title TEXT)');
  sh.exec("INSERT INTO history_items VALUES (1,'https://safari-history.test/',4)");
  sh.prepare('INSERT INTO history_visits VALUES (?,?,?)').run(1, (at - 978307200000) / 1000, 'Safari history fixture'); sh.close();
  if (large) {
    const db = new DatabaseSync(path.join(profile, 'History')), put = db.prepare('INSERT INTO urls (url,title,visit_count,last_visit_time,hidden) VALUES (?,?,?,?,?)');
    db.exec('BEGIN'); for (let i = 0; i < 50000; i++) put.run('https://large.test/' + i, 'Fixture ' + i, 1, micros(at - i), 0); db.exec('COMMIT'); db.close();
    const db2 = new DatabaseSync(path.join(profile, 'Login Data')), put2 = db2.prepare('INSERT INTO logins VALUES (?,?,?,0)'); db2.exec('BEGIN');
    for (let i = 0; i < 3000; i++) put2.run('https://large.test', 'user' + i, encrypt('fixture-password', secret)); db2.exec('COMMIT'); db2.close();
  }


  const csvPath = path.join(root, 'passwords.csv');
  fs.writeFileSync(csvPath, 'name,url,username,password,note\nShop,https://shop.test/,ann,"csv,pw",\nBad,notaurl,x,y,\n');
  const htmlPath = path.join(root, 'bookmarks.html');
  fs.writeFileSync(htmlPath, '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<H1>Bookmarks</H1>\n<DL><p>\n<DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bar</H3>\n'
    + '<DL><p>\n<DT><A HREF="https://html.test/one" ADD_DATE="1">One &amp; Two</A>\n</DL><p>\n<DT><A HREF="https://html.test/two">Two</A>\n</DL><p>\n');

  return { root, appSupport, profile, secret, passwords, heliumSecretProvider(service, account) {
    if (service !== 'Helium Storage Key' || account !== 'Helium') throw new Error('Wrong fixture Helium Keychain identity');
    return secret;
  }, csvPath, htmlPath, at, safariDir, cookieValue, cardNumber, extensionId, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

module.exports = { fixture, encrypt };
