// Hidden native coverage: only synthetic browser profiles and the e2e harness's throwaway Epoch sessions.
'use strict';
module.exports = async ({ S, check, until, tabs, W, loaded, P0, PB, mainExports, invoke }) => {
  const fx = require('../importers/fixture').fixture(), importer = require('../importers');
  const target = PB || P0, ses = require('../spaces').of(target).sessionFor(require('../tabs').of(target)?.currentSpace() || require('../spaces').of(target).defaultId());
  const before = tabs.activeId(); let ip, inc, tempRoot;
  const targetSettings = require('../settings-store').of(target), keywords = targetSettings.get('siteKeywords');
  await require('../vault').of(target).ready; const vaultBefore = new Set(require('../vault').of(target).listFor('').map(l => l.id));
  try {
    importer._setOverrides({ appSupport: fx.appSupport, safariDir: fx.safariDir, secretProvider: () => fx.secret });
    ip = tabs.openImport(); await loaded(ip);
    await until(() => S('!!window.epochWave3Import'));
    const Q = code => S(`(()=>{const q=s=>epochWave3Import.query(s);${code}})()`);
    await until(() => Q(`return !!q('#browsers .row button')`));
    check('W33 Helium appears in the import picker', await Q(`return q('#browsers').textContent.includes('Helium')`));
    const helium = await S(`epoch.import.preview({browserId:'helium'})`);
    check('W33 Helium reads synthetic bookmarks', helium.samples?.bookmarks?.[0]?.url === 'https://helium-fixture.test/');
    await Q(`q('#browsers .row button').click();return true`);
    await until(() => Q(`return !q('#preview').hidden && q('#pCats').children.length===8`));
    check('W3 cookies and cards default off with the required copy', await Q(`return !q('[data-category="cookies"] input').checked && !q('[data-category="cards"] input').checked && q('[data-category="cookies"]').textContent.includes('Keeps you signed in. Some sites may still ask you to sign in again.')`));
    check('W3 import backing tab has no IPC or agent adapter', await W(ip).executeJavaScript(`typeof epochInternal==='undefined'`) && tabs.pageFor(ip) === null);
    const first = await S(`epoch.import.apply({browserId:'brave',target:${JSON.stringify(target.id)},want:{cookies:true,addresses:true,cards:true,searchEngines:true}})`);
    const cookies = await ses.cookies.get({ domain: 'shop.test' });
    check('W3 cookies actually reach the chosen target session', first.ok && first.imported.cookies === 4 && cookies.filter(c => c.value === fx.cookieValue).length === 4);
    const host = cookies.find(c => c.name === 'host'), domain = cookies.find(c => c.name === 'domain');
    check('W3 native host/domain flags, HTTP-only, secure, sameSite and expiry survive', host?.hostOnly === true && domain?.hostOnly === false && host.secure && host.httpOnly && host.sameSite === 'lax' && host.expirationDate > Date.now() / 1000);
    if (target !== P0) check('W3 target cookies are isolated from the sender', !(await require('../spaces').of(P0).sessionFor(tabs.currentSpace()).cookies.get({ domain: 'shop.test' })).some(c => c.value === fx.cookieValue));
    const second = await S(`epoch.import.apply({browserId:'brave',target:${JSON.stringify(target.id)},want:{cookies:true,addresses:true,cards:true,searchEngines:true}})`);
    check('W3 second run dedupes and overwrites cookie identities', second.ok && second.imported.cookies === 0 && second.updated.cookies === 4 && second.imported.addresses === 0 && second.imported.cards === 0 && second.imported.searchEngines === 0 && (await ses.cookies.get({ domain: 'shop.test' })).filter(c => c.value === fx.cookieValue).length === 4);
    check('W3 previews and reports never expose secrets', ![fx.cookieValue, fx.cardNumber, ...fx.passwords].some(s => JSON.stringify(first).includes(s)) && require('../wallet').of(target).cards().some(c => c.last4 === '4242'));
    const shell = mainExports.windowOf(P0).shellView.webContents;
    check('W3 internal page and web senders cannot invoke import', (await invoke('import:detect', W(ip), {})).error === 'forbidden');
    // Drive the actual summary and counts-only report UI through a second cookie import.
    await Q(`q('#intoProfile').value=${JSON.stringify(target.id)};q('#intoProfile').dispatchEvent(new Event('change'));for(const n of q('#pCats').querySelectorAll('input'))n.checked=false;q('[data-category="cookies"] input').checked=true;q('#pGo').click();return true`);
    check('W3 UI renders per-category summary and backup location', !!await until(() => Q(`return !q('#s-summary').hidden && q('#reportRows').textContent.includes('Updated') && q('#backupPath').textContent.includes('import-backups')`)));
    await require('../incognito').open(P0); const privateP = require('../incognito').childOf(P0); inc = privateP && mainExports.windowOf(privateP);
    if (inc) {
      await until(() => !inc.shellView.webContents.isLoading());
      for (const ch of ['import:detect', 'import:preview', 'import:apply', 'import:files', 'import:copy-report', 'import:trash-csv', 'import:safari-access']) check('W3 private window refuses ' + ch, (await invoke(ch, inc.shellView.webContents, { browserId: 'brave', want: { cookies: true } })).error === 'incognito');
    } else check('W3 private window opens', false);
    check('W3 shell endpoint remains available', (await invoke('import:detect', shell)).ok);
    inc?.win.close(); inc = null;

    // ---- temp copies: owned stale copies go at startup, live ones only exist while their import runs ----
    const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-import-root-'));
    const owned = (p, c) => path.join(tempRoot, `${p}-import-owned-v1-${process.getuid()}-999999-${c.repeat(32)}`), stale = owned('epoch', 'a'), legacyStale = owned('dot', 'c'), foreign = owned('epoch', 'b');
    for (const d of [stale, legacyStale, foreign]) { fs.mkdirSync(d); fs.chmodSync(d, 0o700); }
    fs.writeFileSync(path.join(stale, '.owner'), 'Epoch import copies v1\n', { mode: 0o600 }); fs.writeFileSync(path.join(stale, 'Cookies'), 'left by a crash');
    fs.writeFileSync(path.join(legacyStale, '.owner'), 'Epoch import copies v1\n', { mode: 0o600 }); fs.writeFileSync(path.join(legacyStale, 'Cookies'), 'legacy crash');
    importer.startup({ tempRoot });
    check('W3 startup removes dead import copies (including legacy) and keeps unmarked folders', !fs.existsSync(stale) && !fs.existsSync(legacyStale) && fs.existsSync(foreign));
    const during = [], installs = [], copiesNow = () => fs.readdirSync(tempRoot).filter(n => n.startsWith('epoch-import-owned') && path.join(tempRoot, n) !== foreign);
    importer._setOverrides({ appSupport: fx.appSupport, safariDir: fx.safariDir, secretProvider: () => { during.push(copiesNow().length); return fx.secret; },
      installExtension: async (P, id) => { installs.push([P.id, id]); return { ok: true, already: installs.length > 1 }; } });

    // ---- every category through the page, into the chosen profile ----
    const ui = async () => {
      ip = tabs.openImport(); await loaded(ip); tabs.activate(ip);
      await until(() => Q(`return !!q('#browsers .row button')`));
      await Q(`q('#browsers .row button').click();return true`);
      await until(() => Q(`return !q('#preview').hidden && q('#pCats').children.length===8`));
      await Q(`q('#intoProfile').value=${JSON.stringify(target.id)};q('#intoProfile').dispatchEvent(new Event('change'));for(const n of q('#pCats').querySelectorAll('input'))n.checked=true;q('#pGo').click();return true`);
      await until(() => Q(`return !q('#s-summary').hidden && !q('#pGo').disabled && q('#preview').hidden`), 20000);
      const table = await Q(`return [...q('#reportRows').querySelectorAll('tr')].slice(1).map(r=>[...r.cells].map(c=>c.textContent))`);
      await Q(`q('#importDone').click();return true`);
      check('Done closes the completed Import tab', !!await until(() => !tabs.has(ip)) && tabs.has(before));
      ip = null;
      return Object.fromEntries(table.filter(r => r.length === 5).map(r => [r[0], r.slice(1).map(Number)]));
    };
    const all = await ui();
    const v = require('../vault').of(target), w = require('../wallet').of(target); await v.ready; await w.ready;
    const ann = v.listFor('https://shop.test').find(l => l.username === 'ann'), bob = v.listFor('https://mail.test').find(l => l.username === 'bob@mail.test');
    const marks = require('../bookmarks').of(target).list().map(b => b.url), hist = require('../history').of(target).search('News', { limit: 50 }).map(h => h.url);
    check('W3 the page imports every category into the chosen profile', all.Passwords?.[0] === 2 && all.Bookmarks?.[0] >= 3 && all['History entries']?.[0] >= 2
      && !!ann && await v.secret(ann.id) === fx.passwords[0] && !!bob && await v.secret(bob.id) === fx.passwords[1]
      && ['https://a.test/', 'https://dev.test/docs', 'https://other.test/'].every(u => marks.includes(u)) && !marks.some(u => u.startsWith('ftp:')) && hist.includes('https://news.test/')
      && w.addresses().length >= 1 && w.cards().some(c => c.last4 === '4242') && require('../settings-store').of(target).get('siteKeywords').some(k => k.keyword === 'docs'), all);
    check('W3 only the store extension is offered to the install flow', JSON.stringify(installs) === JSON.stringify([[target.id, fx.extensionId]]), installs);
    check('W3 source copies exist while an import reads them and are gone after', during.length > 0 && during.every(n => n >= 1) && copiesNow().length === 0, during);
    const again = await ui();
    check('W3 importing the same profile again adds nothing', Object.values(again).every(r => r[0] === 0) && again.Passwords?.[2] === 2 && again.Cookies?.[1] >= 4 && v.listFor('https://shop.test').filter(l => l.username === 'ann').length === 1, again);

    // ---- the backup is taken inside the vault's write queue, before the import's own writes ----
    await v.save({ origin: 'https://shop.test', username: 'ann', password: 'owner-old' });
    const pending = v.save({ origin: 'https://shop.test', username: 'ann', password: 'owner-new' }); // not awaited: queued before the import
    const third = await S(`epoch.import.apply({browserId:'brave',sourceProfile:'Default',target:${JSON.stringify(target.id)},want:{logins:true}})`);
    await pending;
    const snap = require('../vault').create({ userData: third.backup }); await snap.ready;
    const snapAnn = snap.listFor('https://shop.test').find(l => l.username === 'ann');
    const mode = p => fs.statSync(p).mode & 0o777;
    check('W3 the backup holds the owner\'s pending save and the import then updates it', third.ok && third.updated.logins === 1 && await v.secret(ann.id) === fx.passwords[0]
      && !!snapAnn && await snap.secret(snapAnn.id) === 'owner-new', third.updated);
    check('W3 the backup lives in the target profile, owner-only', third.backup.startsWith(path.join(target.dir, 'import-backups') + path.sep) && mode(third.backup) === 0o700 && mode(path.join(third.backup, 'vault.bin')) === 0o600);

    // ---- links out of the browser folder are never followed ----
    const fx2 = require('../importers/fixture').fixture(), outside = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-outside-'));
    try {
      const brave = path.join(fx2.appSupport, 'BraveSoftware/Brave-Browser');
      fs.writeFileSync(path.join(outside, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Bar', children: [{ type: 'url', name: 'Outside', url: 'https://outside.test/' }] } } }));
      fs.writeFileSync(path.join(outside, 'manifest.json'), JSON.stringify({ name: 'Outside extension', version: '1.0', manifest_version: 3 }));
      fs.rmSync(path.join(brave, 'Profile 1'), { recursive: true }); fs.symlinkSync(outside, path.join(brave, 'Profile 1'));
      const mf = path.join(fx2.profile, 'Extensions', fx2.extensionId, '1.0_0', 'manifest.json'); fs.rmSync(mf); fs.symlinkSync(path.join(outside, 'manifest.json'), mf);
      importer._setOverrides({ appSupport: fx2.appSupport, secretProvider: () => fx2.secret });
      const found = (await S(`epoch.import.detect()`)).browsers.find(b => b.id === 'brave');
      const linked = await S(`epoch.import.apply({browserId:'brave',sourceProfile:'Profile 1',target:${JSON.stringify(target.id)},want:{bookmarks:true}})`);
      const ext = await S(`epoch.import.apply({browserId:'brave',sourceProfile:'Default',target:${JSON.stringify(target.id)},want:{extensions:true},extensionIds:[${JSON.stringify(fx2.extensionId)}]})`);
      check('W3 a linked profile folder is not offered and cannot be imported', JSON.stringify(found?.profiles) === '["Default"]' && !linked.ok && !require('../bookmarks').of(target).list().some(b => b.url === 'https://outside.test/'), { found, linked });
      check('W3 a linked extension manifest fails that category with a fixed message', ext.ok && ext.failed.extensions >= 1 && ext.imported.extensions === 0 && !JSON.stringify(ext).includes('Outside extension') && installs.length === 2, ext);
      check('W3 refused imports leave no copies behind', copiesNow().length === 0);
    } finally { fx2.cleanup(); fs.rmSync(outside, { recursive: true, force: true }); }

    // ---- quitting mid-import cancels it and removes its copy ----
    let release; const gate = new Promise(r => (release = r));
    importer._setOverrides({ appSupport: fx.appSupport, secretProvider: () => gate.then(() => fx.secret) });
    const slow = S(`epoch.import.apply({browserId:'brave',sourceProfile:'Default',target:${JSON.stringify(target.id)},want:{logins:true}})`);
    const waiting = await until(() => copiesNow().length === 1);
    await importer.shutdown(); release();
    const cancelled = await slow;
    check('W3 shutdown cancels a running import and removes its copy', !!waiting && cancelled.ok === false && cancelled.error === 'cancelled' && copiesNow().length === 0, cancelled);
  } finally {
    inc?.win.close(); if (ip && tabs.has(ip)) tabs.close(ip); if (tabs.has(before)) tabs.activate(before);
    for (const c of await ses.cookies.get({ domain: 'shop.test' })) if (c.value === fx.cookieValue) await ses.cookies.remove('https://shop.test' + c.path, c.name);
    importer._setOverrides({}); fx.cleanup();
    try { importer.startup(); } catch {} // back to the system temp root, accepting imports again
    targetSettings.set('siteKeywords', keywords); // later suites own the target's keywords and logins
    const v = require('../vault').of(target); for (const l of v.listFor('')) if (!vaultBefore.has(l.id)) await v.remove(l.id).catch(() => {});
    if (tempRoot) require('node:fs').rmSync(tempRoot, { recursive: true, force: true });
  }
};
