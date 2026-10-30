// Synthetic browser files and fake Safe Storage only. Never opens Electron, real browser files or the Keychain.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const chromium = require('../importers/chromium'), safari = require('../importers/safari'), importer = require('../importers');
const { fixture, encrypt } = require('../importers/fixture');
const profiles = require('../profiles'), spaces = require('../spaces'), tabs = require('../tabs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-wave3-'));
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
  for (const obj of [fs, fs.promises]) for (const name of ['readFileSync', 'readFile', 'copyFileSync', 'copyFile', 'readdirSync', 'readdir', 'statSync', 'stat', 'access', 'existsSync']) {
    if (!obj[name]) continue; const original = obj[name]; originals.push(() => { obj[name] = original; });
    obj[name] = function (...args) { if (name.includes('copy')) assert.ok(!String(args[0]).includes('/Extensions/'), 'extension files must never be copied'); assert.ok(!args.slice(0, name.includes('copy') ? 2 : 1).some(forbidden), 'test attempted real browser/Dot access'); return original.apply(this, args); };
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
    const preview = await call('import:preview', { browserId: 'brave' });
    const workPreview = await call('import:preview', { browserId: 'brave', sourceProfile: 'Profile 1' });
    assert.equal(workPreview.counts.bookmarks, 1); assert.equal(workPreview.samples.bookmarks[0].url, 'https://work-profile.test/');
    const cardPreview = await call('import:preview', { browserId: 'brave', includeCardLast4: true });
    assert.deepEqual(cardPreview.samples.cards, [{ last4: '4242' }]); assert.ok(!JSON.stringify(cardPreview).includes(fx.cardNumber));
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
    const v = vault.listFor('shop.test')[0]; await vault.save({ ...v, password: 'Changed in Dot' });
    const second = await call('import:apply', { browserId: 'brave', target: B.id, want: { ...want, extensions: false } });
    assert.equal(second.imported.logins, 0); assert.equal(second.updated.logins, 1); assert.equal(second.skipped.logins, 1);
    assert.equal(await vault.secret(v.id), fx.passwords[0]); assert.equal(second.imported.cookies, 0); assert.equal(second.updated.cookies, 4);
    for (const cat of ['bookmarks', 'history', 'addresses', 'cards', 'searchEngines']) assert.equal(second.imported[cat], 0, cat + ' is idempotent');
    assert.equal(second.updated.history, 0); assert.equal(second.skipped.history, 2);
    assert.ok(fs.existsSync(path.join(second.backup, 'vault.bin')), 'safety copy contains existing encrypted vault');
    assert.ok(!fs.readFileSync(path.join(second.backup, 'vault.bin')).includes('Changed in Dot'));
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
    const csv = await call('import:files', { paths: [fx.csvPath, fx.htmlPath, '/tmp/unsupported.txt'] }); assert.equal(csv.skipped, 1);
    assert.equal((await call('import:apply', { fileId: csv.files[0].id, want: { logins: true } }, B)).error, 'not-found', 'drops belong only to their sender');
    const csvResult = await call('import:apply', { fileId: csv.files[0].id, want: { logins: true }, target: B.id });
    assert.equal(csvResult.updated.logins, 1); assert.equal(csvResult.trashFileId, csv.files[0].id); assert.deepEqual(trashed, []);
    await call('import:trash-csv', { fileId: csvResult.trashFileId }); assert.deepEqual(trashed, [fx.csvPath]);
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
      const written = await call('import:apply', { browserId: 'brave', want: { logins: true, history: true, cookies: true } });
      assert.ok(written.imported.logins >= 3000); assert.equal(written.imported.cookies, 11004);
      assert.ok(events.some(e => e.data.category === 'cookies' && e.data.done > 10000));
      assert.ok(events.some(e => e.data.category === 'history' && e.data.done === 50000));
    } finally { big.cleanup(); }

    await require('./wave3-ui')();
    console.log('wave3-import self-check ok (v23/v24 cookies, WAL, all categories, backup, dedupe, isolation, private, large fixtures)');
  } finally {
    for (const undo of originals) undo(); cp.execFile = realExec; importer._setOverrides({}); fx.cleanup(); v23.cleanup();
    for (const P of [A, B]) for (const mod of ['history', 'bookmarks', 'vault', 'wallet', 'settings-store']) require('../' + mod).of.drop?.(P.id);
    profiles._setTouchId(null); Object.assign(profiles, oldProfiles); spaces.of = oldSpaces; tabs.of = oldTabs; electron.exports = originalElectron; fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
