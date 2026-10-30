// Hidden native coverage: only synthetic browser profiles and the e2e harness's throwaway Dot sessions.
'use strict';
module.exports = async ({ S, check, until, tabs, W, loaded, P0, PB, mainExports, invoke }) => {
  const fx = require('../importers/fixture').fixture(), importer = require('../importers');
  const target = PB || P0, ses = require('../spaces').of(target).sessionFor(require('../tabs').of(target)?.currentSpace() || require('../spaces').of(target).defaultId());
  const before = tabs.activeId(); let ip, inc;
  try {
    importer._setOverrides({ appSupport: fx.appSupport, safariDir: fx.safariDir, secretProvider: () => fx.secret });
    ip = tabs.openImport(); await loaded(ip);
    await until(() => S('!!window.dotWave3Import'));
    const Q = code => S(`(()=>{const q=s=>dotWave3Import.query(s);${code}})()`);
    await until(() => Q(`return !!q('#browsers .row button')`));
    await Q(`q('#browsers .row button').click();return true`);
    await until(() => Q(`return !q('#preview').hidden && q('#pCats').children.length===8`));
    check('W3 cookies and cards default off with the required copy', await Q(`return !q('[data-category="cookies"] input').checked && !q('[data-category="cards"] input').checked && q('[data-category="cookies"]').textContent.includes('Keeps you signed in. Some sites may still ask you to sign in again.')`));
    check('W3 import backing tab has no IPC or agent adapter', await W(ip).executeJavaScript(`typeof dotInternal==='undefined'`) && tabs.pageFor(ip) === null);
    const first = await S(`dot.import.apply({browserId:'brave',target:${JSON.stringify(target.id)},want:{cookies:true,addresses:true,cards:true,searchEngines:true}})`);
    const cookies = await ses.cookies.get({ domain: 'shop.test' });
    check('W3 cookies actually reach the chosen target session', first.ok && first.imported.cookies === 4 && cookies.filter(c => c.value === fx.cookieValue).length === 4);
    const host = cookies.find(c => c.name === 'host'), domain = cookies.find(c => c.name === 'domain');
    check('W3 native host/domain flags, HTTP-only, secure, sameSite and expiry survive', host?.hostOnly === true && domain?.hostOnly === false && host.secure && host.httpOnly && host.sameSite === 'lax' && host.expirationDate > Date.now() / 1000);
    if (target !== P0) check('W3 target cookies are isolated from the sender', !(await require('../spaces').of(P0).sessionFor(tabs.currentSpace()).cookies.get({ domain: 'shop.test' })).some(c => c.value === fx.cookieValue));
    const second = await S(`dot.import.apply({browserId:'brave',target:${JSON.stringify(target.id)},want:{cookies:true,addresses:true,cards:true,searchEngines:true}})`);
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
  } finally {
    inc?.win.close(); if (ip && tabs.has(ip)) tabs.close(ip); if (tabs.has(before)) tabs.activate(before);
    for (const c of await ses.cookies.get({ domain: 'shop.test' })) if (c.value === fx.cookieValue) await ses.cookies.remove('https://shop.test' + c.path, c.name);
    importer._setOverrides({}); fx.cleanup();
  }
};
