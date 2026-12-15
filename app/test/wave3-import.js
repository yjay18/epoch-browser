// Synthetic browser files and fake Safe Storage only. Never opens Electron, real browser files or the Keychain.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const chromium = require('../importers/chromium'), safari = require('../importers/safari'), importer = require('../importers');
const { fixture, encrypt } = require('../importers/fixture');
const profiles = require('../profiles'), spaces = require('../spaces'), tabs = require('../tabs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-wave3-'));
const safe = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async s => Buffer.from('FAKE:' + Buffer.from(s).toString('base64')),
  decryptStringAsync: async b => { if (!b.toString().startsWith('FAKE:')) throw new Error('fake locked'); return { result: Buffer.from(b.toString().slice(5), 'base64').toString() }; } };
require('electron'); const electron = require.cache[require.resolve('electron')], originalElectron = electron.exports; electron.exports = { safeStorage: safe };
const A = { id: 'aaaaaaaa', name: 'Work', dir: path.join(root, 'A') }, B = { id: 'bbbbbbbb', name: 'Personal', locked: true, dir: path.join(root, 'B') };
fs.mkdirSync(A.dir); fs.mkdirSync(B.dir);
const oldProfiles = { list: profiles.list, get: profiles.get, unlock: profiles.unlock, relock: profiles.relock }, oldSpaces = spaces.of, oldTabs = tabs.of;
let touch = false, relocked = 0, backed = false, installs = [], trashed = [], events = [];
Object.assign(profiles, { list: () => [A, B], get: id => [A, B].find(P => P.id === id), relock: P => { relocked++; oldProfiles.relock(P); } });
profiles._setTouchId(async () => touch);
const cookieJars = new Map();
function session(P) {
  if (!cookieJars.has(P.id)) cookieJars.set(P.id, { rows: new Map(), cookies: {
    async get() { return [...cookieJars.get(P.id).rows.values()]; },
    async set(c) { assert.ok(backed, 'backup completes before a cookie write'); const domain = c.domain || new URL(c.url).hostname; cookieJars.get(P.id).rows.set([domain, c.path, c.name].join('|'), { ...c, domain, hostOnly: !c.domain }); },
    async flushStore() {}
  } });
  return cookieJars.get(P.id);
}
spaces.of = P => ({ defaultId: () => 'home', sessionFor: () => session(P) });
tabs.of = () => ({ currentSpace: () => 'home', openImport: () => 1 });
const handlers = {};
importer.register({ isTest: true, app: { getPath() { throw new Error('test reached a real path'); } },
  handle: (ch, fn, from) => { assert.equal(from, 'shell'); handlers[ch] = fn; },
  forProfile: () => ({ send: (ch, data) => { if (ch === 'import:progress' && data.backup) { assert.ok(fs.existsSync(data.backup)); backed = true; } events.push({ ch, data }); }, prompt: async () => 'cancel' }) });
const call = (ch, payload = {}, P = A) => handlers[ch](payload, { from: 'shell', profile: P });
const want = Object.fromEntries(chromium.CATEGORIES.map(c => [c, true]));
const digest = folder => {
  const out = {};
  function walk(dir) { for (const d of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, d.name); if (d.isDirectory()) walk(f); else out[path.relative(folder, f)] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } }
  walk(folder); return out;
};
(async () => {
  const fx = fixture(), v23 = fixture({ cookieVersion: 23 });
  const originals = [], cp = require('node:child_process'), realExec = cp.execFile;
  // A regression that falls back to a real path or security CLI fails before the OS sees it.
  const forbidden = p => typeof p === 'string' && (p.startsWith(path.join(os.homedir(), 'Library/Application Support')) || p.startsWith(path.join(os.homedir(), 'Library/Safari')));
  for (const obj of [fs, fs.promises]) for (const name of ['readFileSync', 'readFile', 'copyFileSync', 'copyFile', 'readdirSync', 'readdir', 'statSync', 'stat', 'access', 'existsSync', 'lstatSync', 'realpathSync', 'openSync', 'open']) {
    if (!obj[name]) continue; const original = obj[name]; originals.push(() => { obj[name] = original; });
    obj[name] = function (...args) { if (name.includes('copy')) assert.ok(!String(args[0]).includes('/Extensions/'), 'extension files must never be copied'); assert.ok(!args.slice(0, name.includes('copy') ? 2 : 1).some(forbidden), 'test attempted real browser/Epoch access'); return original.apply(this, args); };
  }
  cp.execFile = function (bin, ...args) { assert.ok(!bin.endsWith('/security'), 'test attempted real Keychain'); return realExec.call(this, bin, ...args); };
  try {
    importer._setOverrides({}); assert.deepEqual((await call('import:detect')).browsers, []);
    await assert.rejects(call('import:preview', { browserId: 'chrome' }), { code: 'not-found' });
    const config = { appSupport: fx.appSupport, safariDir: fx.safariDir, secretProvider: () => fx.secret,
      installExtension: async (P, id) => { installs.push({ P, id }); return { ok: true }; }, trashItem: async file => { trashed.push(file); } };
    importer._setOverrides(config);
    // Opera's single-profile root and GX's regular Chromium layout, with named profiles.
    const operaRoot = path.join(v23.appSupport, 'com.operasoftware.Opera'); fs.mkdirSync(operaRoot); fs.writeFileSync(path.join(operaRoot, 'Bookmarks'), '{"roots":{}}');
    const gxRoot = path.join(v23.appSupport, 'com.operasoftware.OperaGX'); fs.mkdirSync(path.join(gxRoot, 'Default'), { recursive: true }); fs.mkdirSync(path.join(gxRoot, 'Person Three'));
    for (const p of ['Default', 'Person Three']) fs.writeFileSync(path.join(gxRoot, p, 'Bookmarks'), '{"roots":{}}');
    fs.writeFileSync(path.join(gxRoot, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'GX home' }, 'Person Three': { name: 'GX work' } } } }));
    const opera = chromium.detect(v23.appSupport);
    assert.equal(opera.find(b => b.id === 'opera').profiles[0], 'Default'); assert.equal(chromium.profileDir('opera', { appSupport: v23.appSupport }), operaRoot);
    assert.deepEqual(opera.find(b => b.id === 'operagx').profiles, ['Default', 'Person Three']); assert.equal(opera.find(b => b.id === 'operagx').profileNames['Person Three'], 'GX work');
    const original = digest(fx.appSupport), originalSafari = digest(fx.safariDir);
    const detected = await call('import:detect');
    assert.equal(detected.browsers[0].profileNames.Default, 'Personal'); assert.equal(detected.browsers[0].profileNames['Profile 1'], 'Work');
    assert.equal(detected.browsers.find(b => b.id === 'helium').name, 'Helium');
    const helium = await call('import:preview', { browserId: 'helium' });
    assert.equal(helium.samples.bookmarks[0].url, 'https://helium-fixture.test/');
    const heliumLogins = await chromium.read({ browserId: 'helium', appSupport: fx.appSupport, want: { logins: true }, secretProvider: fx.heliumSecretProvider });
    assert.equal(heliumLogins.logins[0].password, fx.passwords[0]);
    const preview = await call('import:preview', { browserId: 'brave' });
    const workPreview = await call('import:preview', { browserId: 'brave', sourceProfile: 'Profile 1' });
    assert.equal(workPreview.counts.bookmarks, 1); assert.equal(workPreview.samples.bookmarks[0].url, 'https://work-profile.test/');
    const cardPreview = await call('import:preview', { browserId: 'brave', includeCardLast4: true });
    assert.deepEqual(cardPreview.samples.cards, [{ last4: '4242', expMonth: 12, expYear: 2030 }]); assert.ok(!JSON.stringify(cardPreview).includes(fx.cardNumber));
    assert.equal(preview.counts.cookies, 6); assert.equal(preview.counts.cards, 1); assert.equal(preview.counts.addresses, 1);
    assert.deepEqual(preview.samples.searchEngines, [{ keyword: 'docs', template: 'https://docs.test/search?q=%s' }]);
    assert.deepEqual(preview.samples.extensions, [{ id: fx.extensionId, name: 'Fixture extension', enabled: true }]);
    for (const secret of [...fx.passwords, fx.cookieValue, fx.cardNumber]) assert.ok(!JSON.stringify(preview).includes(secret));
    const read23 = await chromium.read({ browserId: 'brave', profilePath: v23.profile, secretProvider: () => v23.secret, want: { cookies: true } });
    assert.equal(read23.cookies.length, 4); assert.ok(read23.cookies.every(c => c.value === v23.cookieValue));
    const read24 = await chromium.read({ browserId: 'brave', profilePath: fx.profile, secretProvider: () => fx.secret, want: { cookies: true, sessionCookies: true } });
    assert.equal(read24.cookies.length, 5); assert.equal(read24.failed, 1); assert.equal(read24.skipped, 4);
    assert.ok(!('domain' in read24.cookies.find(c => c.name === 'host'))); assert.equal(read24.cookies.find(c => c.name === 'domain').domain, '.shop.test');
    assert.ok(!('expirationDate' in read24.cookies.find(c => c.name === 'session')));
    const denied = await call('import:apply', { browserId: 'brave', target: B.id, want }); assert.equal(denied.error, 'locked');
    assert.ok(!fs.existsSync(path.join(B.dir, 'import-backups')), 'Touch ID before backup'); touch = true;
    const all = await call('import:apply', { browserId: 'brave', target: B.id, want, extensionIds: [fx.extensionId] });
    assert.equal(all.imported.cookies, 4); assert.equal(all.imported.logins, 2); assert.equal(all.failed.logins, 1); assert.equal(all.failed.cookies, 1);
    assert.equal(all.skipped.searchEngines, 3); assert.equal(all.imported.cards, 1); assert.equal(all.imported.addresses, 1); assert.equal(all.imported.searchEngines, 1); assert.equal(all.imported.extensions, 1);
    assert.equal(installs.length, 1); assert.equal(installs[0].P, B); assert.equal(relocked, 1);
    assert.equal((await session(A).cookies.get()).length, 0); assert.equal((await session(B).cookies.get()).length, 4);
    const wallet = require('../wallet').of(B), vault = require('../vault').of(B);
    assert.equal(wallet.cards()[0].last4, '4242'); assert.equal(wallet.addresses()[0].name, 'Ann Lee');
    assert.equal(wallet.addresses()[0].street.length, 2);
    const sealedWallet = fs.readFileSync(path.join(B.dir, 'autofill.bin'));
    assert.ok(!sealedWallet.includes(fx.cardNumber));
    const v = vault.listFor('shop.test')[0]; await vault.save({ ...v, password: 'Changed in Epoch' });
    const second = await call('import:apply', { browserId: 'brave', target: B.id, want: { ...want, extensions: false } });
    assert.equal(second.imported.logins, 0); assert.equal(second.updated.logins, 1); assert.equal(second.skipped.logins, 1);
    assert.equal(await vault.secret(v.id), fx.passwords[0]); assert.equal(second.imported.cookies, 0); assert.equal(second.updated.cookies, 4);
    for (const cat of ['bookmarks', 'history', 'addresses', 'cards', 'searchEngines']) assert.equal(second.imported[cat], 0, cat + ' is idempotent');
    assert.equal(second.updated.history, 0); assert.equal(second.skipped.history, 2);
    assert.ok(fs.existsSync(path.join(second.backup, 'vault.bin')), 'safety copy contains existing encrypted vault');
    assert.ok(!fs.readFileSync(path.join(second.backup, 'vault.bin')).includes('Changed in Epoch'));
    const marks = require('../bookmarks').of(B);
    assert.equal(marks.addMany([{ url: 'https://a.test/', folder: 'Another folder' }], 'home').added, 1);
    assert.equal(marks.addMany([{ url: 'https://a.test/', folder: 'Another folder' }], 'home').skipped, 1);
    const history = require('../history').of(B), beforeHistory = history.search('old.test')[0];
    await call('import:apply', { browserId: 'brave', target: B.id, want: { history: true } });
    assert.equal(history.search('old.test')[0].count, beforeHistory.count); assert.equal(history.search('old.test')[0].last, beforeHistory.last);
    // Backup errors stop all category writes; no safety snapshot is silently skipped.
    const originalCopy = fs.promises.copyFile, beforeWallet = fs.readFileSync(path.join(B.dir, 'autofill.bin'));
    fs.promises.copyFile = async function (from, to) { if (String(to).includes('/import-backups/')) throw new Error('fixture disk full'); return originalCopy.call(this, from, to); };
    try { await assert.rejects(call('import:apply', { browserId: 'brave', target: B.id, want: { cards: true } }), /fixture disk full/); }
    finally { fs.promises.copyFile = originalCopy; }
    assert.deepEqual(fs.readFileSync(path.join(B.dir, 'autofill.bin')), beforeWallet);
    // Keychain denial and a broken category leave bookmarks/history independently importable.
    importer._setOverrides({ ...config, secretProvider: () => null });
    const blocked = await call('import:apply', { browserId: 'brave', want: { logins: true, bookmarks: true, history: true, cookies: true, cards: true } });
    assert.equal(blocked.failed.logins, 1); assert.equal(blocked.imported.bookmarks, 3); assert.equal(blocked.imported.history, 2);
    assert.ok(!JSON.stringify(blocked).includes(fx.cookieValue));
    const bookmarkFile = path.join(fx.profile, 'Bookmarks'), bookmarkBytes = fs.readFileSync(bookmarkFile); fs.writeFileSync(bookmarkFile, '{broken');
    const partial = await call('import:apply', { browserId: 'brave', want: { bookmarks: true, history: true } });
    assert.equal(partial.failed.bookmarks, 1); assert.equal(partial.updated.history, 0); assert.equal(partial.skipped.history, 2); fs.writeFileSync(bookmarkFile, bookmarkBytes);
    importer._setOverrides(config);
    const sf = await call('import:preview', { browserId: 'safari' }); assert.equal(sf.counts.bookmarks, 1); assert.equal(sf.counts.history, 1);
    const sr = await call('import:apply', { browserId: 'safari', want: { bookmarks: true, history: true } }); assert.equal(sr.imported.bookmarks, 1); assert.equal(sr.imported.history, 1);
    // TCC refusal is a fixed message and retains other category results.
    const copy = fs.promises.copyFile;
    fs.promises.copyFile = async function (from, ...args) { if (from === path.join(fx.safariDir, 'Bookmarks.plist')) throw Object.assign(new Error('private data'), { code: 'EPERM' }); return copy.call(this, from, ...args); };
    try { const p = await safari.preview({ safariDir: fx.safariDir }); assert.equal(p.errors.bookmarks, safari.FDA); assert.equal(p.counts.history, 1); } finally { fs.promises.copyFile = copy; }
    const [concurrent, busy] = await Promise.all([call('import:apply', { browserId: 'brave', want: { history: true } }), call('import:apply', { browserId: 'brave', want: { history: true } })]);
    assert.ok(concurrent.ok); assert.equal(busy.error, 'busy');
    assert.equal((await call('import:apply', { browserId: 'brave', want: {}, target: B.id })).error, 'bad-input');
    assert.equal((await call('import:apply', { browserId: 'brave', want: { history: true }, target: 'not-a-profile' })).error, 'not-found');
    await assert.rejects(call('import:preview', { browserId: 'brave', sourceProfile: '../../outside' }), { code: 'bad-input' });
    const mixed = await call('import:files', { paths: [fx.csvPath] });
    const mixedResult = await call('import:apply', { fileId: mixed.files[0].id, want: { logins: true }, target: B.id });
    assert.equal(mixedResult.failed.logins, 1); assert.equal(mixedResult.trashFileId, undefined);
    assert.equal((await call('import:trash-csv', { fileId: mixed.files[0].id })).ok, false);
    const cleanCsv = path.join(root, 'clean.csv'); fs.writeFileSync(cleanCsv, 'url,username,password\nhttps://shop.test/,ann,clean-password');
    const csv = await call('import:files', { paths: [cleanCsv, fx.htmlPath, '/tmp/unsupported.txt'] }); assert.equal(csv.skipped, 1);
    const oversizeExport = path.join(root, 'too-large.html');
    fs.writeFileSync(oversizeExport, ''); fs.truncateSync(oversizeExport, 20 * 1024 * 1024 + 1);
    const mixedFiles = await call('import:files', { paths: [fx.htmlPath, oversizeExport, path.join(root, 'gone.htm'), path.join(root, 'other.dat')] });
    assert.equal(mixedFiles.files.length, 1);
    assert.equal(mixedFiles.skipped, 3);
    assert.deepEqual(mixedFiles.issues, [{ name:'too-large.html',reason:'too-large' }, { name:'gone.htm',reason:'read' }, { name:'other.dat',reason:'format' }]);
    assert.ok(!JSON.stringify(mixedFiles.issues).includes(root), 'no source path or raw read error in file issues');
    assert.equal((await call('import:apply', { fileId: csv.files[0].id, want: { logins: true } }, B)).error, 'not-found', 'drops belong only to their sender');
    const csvResult = await call('import:apply', { fileId: csv.files[0].id, want: { logins: true }, target: B.id });
    assert.equal(csvResult.updated.logins, 1); assert.equal(csvResult.trashFileId, csv.files[0].id); assert.deepEqual(trashed, []);
    assert.equal('totp' in csvResult.imported, false, 'no one-time code counts when CSV had none');
    assert.ok(!importer.countsReport(csvResult).includes('One-time codes'));
    await call('import:trash-csv', { fileId: csvResult.trashFileId }); assert.deepEqual(trashed, [cleanCsv]);
    // Multi-app CSVs with valid otpauth://, bare base32, and invalid TOTP (login still imports, summary counts one-time codes)
    const totpCsv = path.join(root, 'apple-op.csv');
    const SECRET_URI = 'JBSWY3DPEHPK3PXP', SECRET_BARE = 'GEZDGNBVGY3TQOJQ';
    fs.writeFileSync(totpCsv, [
      'Title,Website,Username,Password,OTPAuth,Notes',
      `Alpha,https://totp-uri.test,u1,pw-uri,otpauth://totp/Alpha?secret=${SECRET_URI},`,
      `Beta,https://totp-bare.test,u2,pw-bare,${SECRET_BARE},`,
      'Gamma,https://totp-bad.test,u3,pw-bad,not-a-valid-totp,'
    ].join('\n'));
    const totpAdded = await call('import:files', { paths: [totpCsv] });
    assert.ok(!JSON.stringify(totpAdded).includes(SECRET_URI) && !JSON.stringify(totpAdded).includes(SECRET_BARE), 'TOTP secrets never enter preview');
    const totpRes = await call('import:apply', { fileId: totpAdded.files[0].id, want: { logins: true }, target: B.id });
    assert.equal(totpRes.imported.logins, 3, 'invalid TOTP still imports its login');
    assert.equal(totpRes.imported.totp, 2); assert.equal(totpRes.skipped.totp, 1);
    assert.equal(totpRes.trashFileId, undefined, 'invalid TOTP withholds Trash offer');
    assert.ok(!JSON.stringify(totpRes).includes(SECRET_URI) && !JSON.stringify(totpRes).includes(SECRET_BARE));
    assert.ok(importer.countsReport(totpRes).includes('One-time codes: imported 2, updated 0, skipped 1, failed 0'));
    const bVault = require('../vault').of(B);
    assert.match((await bVault.code(bVault.listFor('totp-uri.test')[0].id)).code, /^\d{6}$/);
    assert.match((await bVault.code(bVault.listFor('totp-bare.test')[0].id)).code, /^\d{6}$/);
    assert.equal(await bVault.code(bVault.listFor('totp-bad.test')[0].id), null);
    // Clean Bitwarden CSV (login rows + multi-URI + bare TOTP) confirms and offers Trash when all rows are logins
    const bwCsv = path.join(root, 'bitwarden.csv');
    fs.writeFileSync(bwCsv, 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,BW,,,,"https://bw1.test, https://bw2.test",bwu,bwpw,' + SECRET_BARE);
    const bwAdded = await call('import:files', { paths: [bwCsv] });
    const bwRes = await call('import:apply', { fileId: bwAdded.files[0].id, want: { logins: true }, target: B.id });
    assert.equal(bwRes.imported.logins, 1); assert.equal(bwRes.imported.totp, 1); assert.equal(bwRes.trashFileId, bwAdded.files[0].id);
    assert.equal(bVault.listFor('bw1.test').length, 1);
    assert.equal(bVault.listFor('bw2.test').length, 0);
    await call('import:copy-report', { ...all, stolen: fx.cookieValue });
    const report = importer.countsReport({ ...all, stolen: fx.cookieValue, backup: 'owner-data' });
    assert.ok(!report.includes(fx.cookieValue) && !report.includes('owner-data'));
    assert.ok(report.includes('Cookies: imported 4, updated 0, skipped 5, failed 1'));
    const privateP = { id: 'private', incognito: true, parent: A };
    for (const channel of Object.keys(handlers)) assert.equal((await call(channel, {}, privateP)).error, 'incognito', channel);
    assert.deepEqual(digest(fx.appSupport), original, 'source profile files never modified'); assert.deepEqual(digest(fx.safariDir), originalSafari);
    assert.ok(events.some(e => e.data.category === 'cookies' && e.data.done > 0));
    let services = [];
    const comet = await chromium.read({ browserId: 'comet', profilePath: fx.profile, want: { logins: true }, secretProvider: name => { services.push(name); return name === 'Perplexity Safe Storage' ? fx.secret : null; } });
    assert.equal(comet.logins.length, 2); assert.deepEqual(services, ['Comet Safe Storage', 'Perplexity Safe Storage']);
    // SQLite WAL data is read only from its snapshot. Keep the synthetic connection open to retain its WAL.
    const wal = new DatabaseSync(path.join(fx.profile, 'Network/Cookies')); wal.exec('PRAGMA journal_mode=WAL');
    wal.prepare('UPDATE cookies SET encrypted_value=? WHERE name=?').run(encrypt(Buffer.concat([crypto.createHash('sha256').update('shop.test').digest(), Buffer.from('wal-cookie')]), fx.secret), 'host');
    const walBefore = fs.readFileSync(path.join(fx.profile, 'Network/Cookies-wal'));
    try { const r = await chromium.read({ browserId: 'brave', profilePath: fx.profile, want: { cookies: true }, secretProvider: () => fx.secret }); assert.equal(r.cookies.find(c => c.name === 'host').value, 'wal-cookie'); assert.deepEqual(fs.readFileSync(path.join(fx.profile, 'Network/Cookies-wal')), walBefore); } finally { wal.close(); }
    // All supported generations of Chrome's address schema are synthetic here.
    const modern = new DatabaseSync(path.join(v23.profile, 'Web Data'));
    modern.exec('DROP TABLE autofill_profiles; CREATE TABLE address_type_tokens(guid TEXT,type INTEGER,value TEXT)');
    const token = modern.prepare('INSERT INTO address_type_tokens VALUES (?,?,?)');
    for (const [type, value] of [[7, 'Modern Fixture'], [77, '2 Modern Street'], [33, 'Lisbon'], [36, 'PT'], [9, 'modern@example.test']]) token.run('modern', type, value);
    modern.close();
    const address = await chromium.read({ browserId: 'brave', profilePath: v23.profile, want: { addresses: true } });
    assert.equal(address.addresses[0].name, 'Modern Fixture'); assert.deepEqual(address.addresses[0].street, ['2 Modern Street']);
    const big = fixture({ large: true });
    try {
      let turns = 0; const timer = setInterval(() => turns++, 0);
      const r = await chromium.read({ browserId: 'brave', profilePath: big.profile, want: { history: true, logins: true, cookies: true }, secretProvider: () => big.secret }); clearInterval(timer);
      assert.equal(r.history.length, 50000); assert.equal(r.logins.length, 3002); assert.equal(r.cookies.length, 11004); assert.ok(turns > 10, 'large reads yield to main event loop');
      importer._setOverrides({ ...config, appSupport: big.appSupport, secretProvider: () => big.secret });
      assert.deepEqual(r.limited, { history: 50000 });
      const saved = path.join(big.profile, 'Bookmarks');
      const children = Array.from({length: 10000}, (_,i)=>({type:'url',name:'Fixture',url:'https://large.test/'+i}));
      const writeBookmarks = () => fs.writeFileSync(saved, JSON.stringify({roots:{bookmark_bar:{children}}}));
      writeBookmarks();
      const exact = await chromium.read({ browserId:'brave', profilePath:big.profile, want:{bookmarks:true} });
      assert.equal(exact.bookmarks.length, 10000); assert.equal(exact.limited, undefined);
      children.push({type:'url',name:'Overflow',url:'https://large.test/extra'}); writeBookmarks();
      const capped = await call('import:preview',{browserId:'brave'});
      assert.deepEqual(capped.limited, {bookmarks:10000,history:50000});
      assert.equal(capped.counts.bookmarks,10000);
      const written = await call('import:apply', { browserId: 'brave', want: { logins: true, history: true, cookies: true } });
      assert.deepEqual(written.limited, {history:50000}, 'only selected categories appear in the report');
      assert.match(importer.countsReport(written), /History: .*partial \(limit 50000\)/);
      assert.ok(!importer.countsReport({ ...written, limited:{history:'fake-path'} }).includes('fake-path'));
      assert.ok(written.imported.logins >= 3000); assert.equal(written.imported.cookies, 11004);
      assert.ok(events.some(e => e.data.category === 'cookies' && e.data.done > 10000));
      assert.ok(events.some(e => e.data.category === 'history' && e.data.done === 50000));
      const other = new DatabaseSync(path.join(big.profile, 'Login Data'));
      try {
        const n = Number(other.prepare('SELECT count(*) AS n FROM logins WHERE blacklisted_by_user=0').get().n);
        const insert = other.prepare("INSERT INTO logins VALUES ('https://capacity.test/', '', X'', 0)");
        other.exec('BEGIN'); for (let i=n; i<=10000; i++) insert.run(); other.exec('COMMIT');
      } finally { other.close(); }
      const previewOnly = await chromium.read({browserId:'brave',profilePath:big.profile,preview:true,want:{logins:true}});
      assert.equal(previewOnly.limited.logins,10000); assert.ok(previewOnly.logins.length <= 10000);
      const sfFile = path.join(big.safariDir, 'Bookmarks.plist');
      fs.writeFileSync(sfFile,require('plist').build({Children:children.map(r=>({URLString:r.url}))}));
      const sfLimit = await safari.preview({safariDir:big.safariDir});
      assert.equal(sfLimit.counts.bookmarks,10000); assert.deepEqual(sfLimit.limited,{bookmarks:10000});
    } finally { big.cleanup(); }

    const securityTimeout = setTimeout(() => { throw new Error('Importer security self-check timed out'); }, 30000);
    const failures = [];
    const check = async (name, fn) => { try { await fn(); } catch (e) { failures.push(new Error(name, { cause: e })); } };
    const turn = () => new Promise(resolve => setImmediate(resolve));
    const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
    await check('1: snapshot and import serialize vault/wallet writes', async () => {
      importer._setOverrides(config);
      const vault = require('../vault').of(A), wallet = require('../wallet').of(A); await Promise.all([vault.ready, wallet.ready]);
      const encrypt = safe.encryptStringAsync, entered = deferred(), release = deferred();
      safe.encryptStringAsync = async text => { if (text.includes('owner-pending-save')) { entered.resolve(); await release.promise; } return encrypt(text); };
      let saving, walletSaving, applying, result;
      try {
        saving = vault.save({ origin: 'https://shop.test', username: 'ann', password: 'owner-pending-save' }); await entered.promise;
        walletSaving = wallet.saveAddress({ name: 'Owner pending wallet' });
        const before = events.length; applying = call('import:apply', { browserId: 'brave', want: { logins: true } });
        await new Promise(resolve => setTimeout(resolve, 50));
        assert.ok(!events.slice(before).some(e => e.data.backup), 'snapshot must wait for queued owner save');
      } finally { release.resolve(); safe.encryptStringAsync = encrypt; await saving; await walletSaving; if (applying) result = await applying; }
      const old = JSON.parse((await safe.decryptStringAsync(fs.readFileSync(path.join(result.backup, 'vault.bin')))).result);
      assert.ok(old.logins.some(l => l.password === 'owner-pending-save'), 'overwritten owner password survives in snapshot');
      const oldWallet = JSON.parse((await safe.decryptStringAsync(fs.readFileSync(path.join(result.backup, 'autofill.bin')))).result);
      assert.ok(oldWallet.addresses.some(a => a.name === 'Owner pending wallet'), 'queued wallet save survives in snapshot');
      const gate = deferred(), unlock = deferred();
      importer._setOverrides({ ...config, secretProvider: async () => { gate.resolve(); await unlock.promise; return fx.secret; } });
      applying = call('import:apply', { browserId: 'brave', want: { logins: true } }); await gate.promise;
      let vaultDone = false, walletDone = false;
      const owner = vault.save({ origin: 'https://after.test', password: 'owner-after-import' }).then(() => { vaultDone = true; });
      const address = wallet.saveAddress({ name: 'Owner after import' }).then(() => { walletDone = true; });
      try { await turn(); await turn(); assert.ok(!vaultDone && !walletDone, 'owner writes wait through import'); }
      finally { unlock.resolve(); await applying; await Promise.all([owner, address]); importer._setOverrides(config); }
    });
    await check('2: linked source components cannot escape browser root', async () => {
      const linked = fixture(), outside = path.join(root, 'outside'); fs.mkdirSync(outside);
      try {
        const browserRoot = path.dirname(linked.profile), externalProfile = path.join(outside, 'Profile'); fs.mkdirSync(externalProfile);
        fs.writeFileSync(path.join(externalProfile, 'Bookmarks'), '{"roots":{}}'); fs.symlinkSync(externalProfile, path.join(browserRoot, 'Profile 9'));
        fs.writeFileSync(path.join(browserRoot, 'Local State'), JSON.stringify({ profile: { info_cache: { 'Profile 9': { name: 'linked' } } } }));
        assert.ok(!chromium.detect(linked.appSupport).find(b => b.id === 'brave')?.profiles.includes('Profile 9'));
        await assert.rejects(chromium.read({ browserId: 'brave', appSupport: linked.appSupport, profile: 'Profile 9', want: { bookmarks: true } }));
        const extRoot = path.join(linked.profile, 'Extensions', linked.extensionId), version = fs.readdirSync(extRoot)[0];
        fs.writeFileSync(path.join(extRoot, '.DS_Store'), 'fixture directory metadata');
        const inventory = await chromium.read({ browserId: 'brave', profilePath: linked.profile, want: { extensions: true } });
        assert.equal(inventory.extensions.length, 1);
        const probes = [ ['History', { history: true }], ['History-wal', { history: true }], ['History-journal', { history: true }],
          ['Network', { cookies: true }], ['Preferences', { extensions: true }], ['Secure Preferences', { extensions: true }],
          [`Extensions/${linked.extensionId}`, { extensions: true }], [`Extensions/${linked.extensionId}/${version}`, { extensions: true }],
          [`Extensions/${linked.extensionId}/${version}/manifest.json`, { extensions: true }] ];
        for (const [name, want] of probes) {
          const from = path.join(linked.profile, name), saved = from + '.original', existed = fs.existsSync(from);
          if (existed) fs.renameSync(from, saved);
          const dest = path.join(outside, crypto.randomBytes(4).toString('hex'));
          if (existed && fs.statSync(saved).isDirectory()) fs.mkdirSync(dest); else fs.writeFileSync(dest, '{}');
          fs.symlinkSync(dest, from);
          try { await assert.rejects(chromium.read({ browserId: 'brave', profilePath: linked.profile, want, preview: true }), undefined, name); }
          finally { fs.unlinkSync(from); if (existed) fs.renameSync(saved, from); }
        }
        // Local State and localized extension names are metadata sources too.
        const state = path.join(browserRoot, 'Local State'); fs.unlinkSync(state); fs.symlinkSync(path.join(externalProfile, 'Bookmarks'), state);
        assert.ok(!chromium.detect(linked.appSupport).some(b => b.id === 'brave'));
        const manifest = path.join(extRoot, version, 'manifest.json'), locale = path.join(extRoot, version, '_locales/en');
        fs.mkdirSync(locale, { recursive: true }); fs.writeFileSync(manifest, JSON.stringify({ name: '__MSG_name__', default_locale: 'en', version: '1', manifest_version: 3 }));
        fs.unlinkSync(path.join(locale, 'messages.json')); fs.symlinkSync(path.join(externalProfile, 'Bookmarks'), path.join(locale, 'messages.json'));
        await assert.rejects(chromium.read({ browserId: 'brave', profilePath: linked.profile, want: { extensions: true } }));
      } finally { linked.cleanup(); }
    });
    await check('3: Trash requires all CSV records confirmed saved', async () => {
      importer._setOverrides(config);
      const samples = ['url,username,password\nhttps://reject.test,u,4242424242424242',
        'url,username,password\nhttps://reject.test,u,' + 'x'.repeat(1025), '', 'url,username,password\n',
        'url,username,password\nhttps://good.test,u,good\nnot-a-url,u,lost',
        'url,username,password\nhttps://good.test,u,good\nhttps://other.test,u,"unfinished',
        'url,username,password\nhttps://conflict.test,u,one\nhttps://conflict.test,u,two'];
      for (let i = 0; i < samples.length; i++) {
        const file = path.join(root, `rejected-${i}.csv`); fs.writeFileSync(file, samples[i]);
        const added = await call('import:files', { paths: [file] }), id = added.files[0].id;
        const result = await call('import:apply', { fileId: id, want: { logins: true } });
        assert.equal(result.trashFileId, undefined, `unconfirmed CSV ${i}`);
        assert.equal((await call('import:trash-csv', { fileId: id })).ok, false);
      }
      const v = require('../vault').create();
      const full = Array.from({ length: 10000 }, (_, i) => ({ origin: `https://capacity-${i}.test`, password: 'synthetic' }));
      await v.importMany(full);
      const capacity = await v.importMany([{ origin: 'https://capacity-overflow.test', password: 'unsaved' }]);
      assert.equal(capacity.rejected, 1); assert.equal(capacity.confirmed, 0);
      const capacityCsv = path.join(root, 'capacity.csv'); fs.writeFileSync(capacityCsv, 'url,username,password\nhttps://capacity-overflow.test,u,unsaved');
      const capacityFile = (await call('import:files', { paths: [capacityCsv] })).files[0].id;
      const vaultModule = require('../vault'), originalOf = vaultModule.of; vaultModule.of = () => v;
      try {
        const result = await call('import:apply', { fileId: capacityFile, want: { logins: true } });
        assert.equal(result.failed.logins, 1); assert.equal(result.skipped.logins, 0); assert.equal(result.trashFileId, undefined);
        assert.equal((await call('import:trash-csv', { fileId: capacityFile })).ok, false);
      } finally { vaultModule.of = originalOf; }
      const duplicate = await v.importMany(full.slice(0, 1)); assert.equal(duplicate.confirmed, 1); assert.equal(duplicate.rejected, 0);
      const file = path.join(root, 'duplicate.csv'); fs.writeFileSync(file, 'url,username,password\nhttps://good.test,u,good');
      const added = await call('import:files', { paths: [file] }), id = added.files[0].id;
      let result = await call('import:apply', { fileId: id, want: { logins: true } }); assert.equal(result.trashFileId, id);
      result = await call('import:apply', { fileId: id, want: { logins: true } }); assert.equal(result.skipped.logins, 1); assert.equal(result.trashFileId, id);
      fs.appendFileSync(file, '\nhttps://lost.test,u,4242424242424242'); assert.equal((await call('import:trash-csv', { fileId: id })).ok, false);
      await call('import:apply', { fileId: id, want: { logins: true } }); assert.equal((await call('import:trash-csv', { fileId: id })).ok, false);
      // A preview of the changed file while the vault write is pending must not lend its digest to the earlier import.
      const raced = path.join(root, 'raced.csv'); fs.writeFileSync(raced, 'url,username,password\nhttps://race.test,u,first');
      const racedId = (await call('import:files', { paths: [raced] })).files[0].id, fresh = require('../vault').create(), slow = Object.create(fresh);
      let reached, release; const atWrite = new Promise(r => { reached = r; }), gate = new Promise(r => { release = r; });
      slow.importMany = async rows => { reached(); await gate; return fresh.importMany(rows); };
      vaultModule.of = () => slow;
      try {
        const pending = call('import:apply', { fileId: racedId, want: { logins: true } });
        await atWrite; fs.appendFileSync(raced, '\nhttps://kept-only-on-disk.test,u,second');
        assert.equal((await call('import:preview', { fileId: racedId })).counts.logins, 2);
        release(); assert.equal((await pending).trashFileId, racedId);
        assert.equal((await call('import:trash-csv', { fileId: racedId })).ok, false, 'the file on disk is not the text that was imported');
      } finally { vaultModule.of = originalOf; }
    });
    await check('4: Safari XML diagnostics never contain source data', async () => {
      const dir = path.join(root, 'malformed-safari'); fs.mkdirSync(dir);
      const token = 'SYNTHETIC_OWNER_TOKEN'; fs.writeFileSync(path.join(dir, 'Bookmarks.plist'), `<plist><dict><key>Title</key><string>&${token};</string></dict></plist>`);
      const write = process.stderr.write, logs = []; process.stderr.write = text => { logs.push(String(text)); return true; };
      try {
        let error; try { await safari.read({ safariDir: dir, want: { bookmarks: true } }); } catch (e) { error = e; }
        assert.deepEqual(logs, [], 'XML diagnostics must never echo source content');
        assert.equal(error?.message, 'Safari data could not be read');
      }
      finally { process.stderr.write = write; }
    });
    await check('5: shutdown cancels imports and startup removes only owned stale copies', async () => {
      const tempRoot = path.join(root, 'import-temps'); fs.mkdirSync(tempRoot);
      const uid = process.getuid?.() ?? 0, prefix = `epoch-import-owned-v1-${uid}-`, legacyPrefix = `dot-import-owned-v1-${uid}-`;
      const stale = path.join(tempRoot, prefix + '2147483647-' + 'a'.repeat(32)); fs.mkdirSync(stale, { mode: 0o700 });
      fs.writeFileSync(path.join(stale, '.owner'), 'Epoch import copies v1\n', { mode: 0o600 }); fs.writeFileSync(path.join(stale, 'History'), 'private fixture');
      const legacyStale = path.join(tempRoot, legacyPrefix + '2147483647-' + 'd'.repeat(32)); fs.mkdirSync(legacyStale, { mode: 0o700 });
      fs.writeFileSync(path.join(legacyStale, '.owner'), 'Epoch import copies v1\n', { mode: 0o600 });
      const other = path.join(tempRoot, 'epoch-import-unrelated'); fs.mkdirSync(other);
      const unmarked = path.join(tempRoot, prefix + '2147483647-' + 'b'.repeat(32)); fs.mkdirSync(unmarked, { mode: 0o700 });
      const link = path.join(tempRoot, prefix + '2147483647-' + 'c'.repeat(32)); fs.symlinkSync(other, link);
      fs.symlinkSync(other, path.join(stale, 'nested-link'));
      importer.startup?.({ tempRoot });
      assert.ok(!fs.existsSync(stale) && !fs.existsSync(legacyStale), 'startup removes current and legacy stale owned copies');
      assert.ok(fs.existsSync(other) && fs.existsSync(unmarked) && fs.lstatSync(link).isSymbolicLink());
      const entered = deferred(), release = deferred();
      importer._setOverrides({ ...config, secretProvider: async () => { entered.resolve(); await release.promise; return fx.secret; } });
      const applying = call('import:apply', { browserId: 'brave', want: { logins: true } }); await entered.promise;
      try {
        await importer.shutdown(); assert.equal((await applying).error, 'cancelled');
        assert.equal(fs.readdirSync(tempRoot).length, 3, 'copies removed while Keychain is still pending');
        assert.equal((await call('import:apply', { browserId: 'brave', want: { history: true } })).error, 'cancelled');
      } finally { release.resolve(); await applying; importer._setOverrides(config); }
      // Readers and previews, including Safari, use the same shutdown boundary.
      importer.startup({ tempRoot });
      const started = deferred(), copyRelease = deferred(), copy = fs.promises.copyFile;
      fs.promises.copyFile = async (...args) => { await copy(...args); started.resolve(); await copyRelease.promise; };
      const reading = safari.read({ safariDir: fx.safariDir, want: { bookmarks: true } }).then(() => null, e => e);
      await started.promise; const shutdown = importer.shutdown(); copyRelease.resolve();
      try { await shutdown; assert.ok(await reading); assert.equal(fs.readdirSync(tempRoot).length, 3); }
      finally { fs.promises.copyFile = copy; }
    });
    clearTimeout(securityTimeout);
    if (failures.length) throw new AggregateError(failures, 'Importer security regressions');

    await require('./wave3-ui')();
    console.log('wave3-import self-check ok (v23/v24 cookies, WAL, all categories, backup, dedupe, isolation, private, large fixtures, five security regressions)');
  } finally {
    for (const undo of originals) undo(); cp.execFile = realExec; importer._setOverrides({}); fx.cleanup(); v23.cleanup();
    for (const P of [A, B]) for (const mod of ['history', 'bookmarks', 'vault', 'wallet', 'settings-store']) require('../' + mod).of.drop?.(P.id);
    profiles._setTouchId(null); Object.assign(profiles, oldProfiles); spaces.of = oldSpaces; tabs.of = oldTabs; electron.exports = originalElectron; fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(e => { console.error(require('node:util').inspect(e, { depth: 8 })); process.exitCode = 1; });
