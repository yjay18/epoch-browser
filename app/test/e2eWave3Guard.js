// Wave 3 (ARCHITECTURE.md 69) hidden Electron integration: a local fixture server for every page, a fake k-anonymity
// range server, a fake Touch ID and a recorded resolver. Nothing reaches the outside network.
'use strict';
const http = require('node:http'), crypto = require('node:crypto');
const CMP = `<!doctype html><title>Consent fixture</title><h1>Article</h1><script>setTimeout(() => document.body.insertAdjacentHTML('beforeend',
  '<div id="onetrust-consent-sdk"><div id="onetrust-banner-sdk" style="position:fixed;bottom:0;left:0;right:0;padding:20px;background:#eee">We use cookies'
  + '<button id="onetrust-accept-btn-handler" onclick="document.title=\\'accepted\\'">Accept all</button>'
  + '<button id="onetrust-reject-all-handler" onclick="document.title=\\'rejected\\'">Reject all</button></div></div>'), 400);</script>`;
const GENERIC = `<!doctype html><title>Generic fixture</title><div class="cookie-notice" style="position:fixed;bottom:0;padding:16px;background:#eee">We use cookies
  <button onclick="document.title='accepted'">Accept</button><button onclick="document.title='necessary'">Necessary cookies only</button></div>`;
// a reject-button id outside the consent container, and one inside it that says Accept: neither is ever clicked
const DECOY = `<!doctype html><title>Decoy fixture</title><div id="onetrust-consent-sdk"></div><p>Shop</p>
  <button id="onetrust-reject-all-handler" onclick="document.title='clicked'">Accept all</button>`;
const DECOY_INSIDE = `<!doctype html><title>Decoy fixture</title><div id="onetrust-consent-sdk"><div id="onetrust-banner-sdk" style="position:fixed;bottom:0;padding:16px;background:#eee">We use cookies
  <button id="onetrust-reject-all-handler" onclick="document.title='clicked'">Accept all</button></div></div>`;
const FP = `<!doctype html><title>Canvas fixture</title><canvas id="c" width="220" height="60"></canvas><script>
  const x = document.getElementById('c').getContext('2d'); x.fillStyle = '#f60'; x.fillRect(0, 0, 220, 60); x.fillStyle = '#123'; x.font = '18px serif'; x.fillText('Epoch fingerprint 1234', 8, 36);</script>`;

module.exports = Object.assign(async ({ S, check, until, sleep, tabs, W, loaded, P0, mainExports, invoke }) => {
  const settings = require('../settings-store'), store = settings.of(P0), vault = require('../vault'), health = require('../password-health');
  const locks = require('../profiles');
  const saved = Object.fromEntries(['fingerprint', 'cookieBanners', 'httpsOnly', 'passwordHealth'].map(k => [k, store.get(k)])), ids = [], logins = [];
  const { app } = require('electron'), configure = app.configureHostResolver, resolver = [];
  const leaked = 'leaked-in-a-breach-7', sha = pw => crypto.createHash('sha1').update(pw).digest('hex').toUpperCase(), ranges = [];
  const server = http.createServer((req, res) => {
    const host = (req.headers.host || '').split(':')[0], p = req.url.split('?')[0];
    if (p.startsWith('/range/')) { ranges.push({ url: req.url, padding: req.headers['add-padding'] }); return res.end(`${sha(leaked).slice(5)}:9\r\n${'0'.repeat(35)}:0`); }
    res.setHeader('content-type', 'text/html');
    if (p === '/cmp') return res.end(CMP);
    if (p === '/generic') return res.end(GENERIC);
    if (p === '/decoy') return res.end(DECOY);
    if (p === '/decoy-inside') return res.end(DECOY_INSIDE);
    if (p === '/fp') return res.end(FP);
    if (p === '/.well-known/change-password') return res.end('<!doctype html><title>Change password</title>');
    res.end(`<!doctype html><title>Plain ${host}${p}</title><p>plain http</p>`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, at = (host, p = '/') => `http://${host}:${port}${p}`;
  const open = async url => { const id = tabs.create({ url }); ids.push(id); await loaded(id); await until(() => !W(id).isLoading()); return id; };
  const ownerClick = async (wc, id) => {
    const p = await wc.executeJavaScript(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 });
  };
  const clean = id => W(id).executeJavaScriptInIsolatedWorld(1999, [{ code: `document.getElementById('c').toDataURL()` }]); // the page cannot patch this world
  try {
    // ---- fingerprint protection ----
    const fa = await open(at('fp-a.test', '/fp')), fb = await open(at('fp-b.test', '/fp'));
    const seen = id => W(id).executeJavaScript(`[document.getElementById('c').toDataURL(), document.getElementById('c').toDataURL(), navigator.hardwareConcurrency]`);
    const [a1, a2, cores] = await seen(fa), [b1] = await seen(fb), [ca, cb] = [await clean(fa), await clean(fb)];
    check('G canvas readback gets noise in the page, never in Epoch\'s own world', a1 !== ca && ca === cb);
    check('G the noise is stable within a site and differs across sites', a1 === a2 && a1 !== b1);
    check('G the CPU count is a common value no higher than the real one', [2, 4, 8].includes(cores) && cores <= require('node:os').cpus().length, cores);
    check('G overrides read as native code', await W(fa).executeJavaScript(`HTMLCanvasElement.prototype.toDataURL.toString() === 'function toDataURL() { [native code] }'`));
    tabs.activate(fa);
    let r = await S(`epoch.site.get(${JSON.stringify({ tabId: fa, url: at('fp-a.test', '/fp') })})`);
    check('G the shield shows fingerprint protection for the site', r.ok && r.guard.fingerprint.on === true && r.guard.fingerprint.available, r.guard);
    r = await S(`epoch.site.set(${JSON.stringify({ tabId: fa, url: at('fp-a.test', '/fp') })}, {op:'fingerprint',value:false})`);
    await until(() => !W(fa).isLoading()); await sleep(200); await loaded(fa);
    check('G switching it off in the shield reloads the site without noise', r.ok && store.get('fingerprint').off.includes('fp-a.test') && !!await until(async () => (await seen(fa))[0] === await clean(fa)));
    check('G other sites keep it', (await seen(fb))[0] !== await clean(fb));
    // 1920x1080 readback: the noise is a bounded number of keyed pixels, so it costs a few ms, not a full pass
    const bench = `(() => { const c = document.createElement('canvas'); c.width = 1920; c.height = 1080; const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 1920, 1080); g.addColorStop(0, '#f60'); g.addColorStop(1, '#123'); x.fillStyle = g; x.fillRect(0, 0, 1920, 1080);
      x.fillStyle = '#fff'; x.font = '48px serif'; for (let i = 0; i < 20; i++) x.fillText('Epoch fingerprint ' + i, 20, 50 + i * 50);
      const med = a => a.sort((p, q) => p - q)[a.length >> 1], gi = [], du = [];
      for (let i = 0; i < 7; i++) { let t = performance.now(); x.getImageData(0, 0, 1920, 1080); gi.push(performance.now() - t); t = performance.now(); c.toDataURL(); du.push(performance.now() - t); }
      return { getImageData: Math.round(med(gi)), toDataURL: Math.round(med(du)) }; })()`;
    const noisy = await W(fb).executeJavaScript(bench), native = await W(fb).executeJavaScriptInIsolatedWorld(1999, [{ code: bench }]);
    check('G 1080p canvas noise adds under 30 ms to getImageData and toDataURL', noisy.getImageData - native.getImageData < 30 && noisy.toDataURL - native.toDataURL < 30, { noisy, native });
    store.set('fingerprint', saved.fingerprint);

    // ---- cookie banners ----
    const cmp = await open(at('cmp.test', '/cmp'));
    check('G a known consent tool\'s Reject all is clicked, never Accept', !!await until(() => W(cmp).getTitle() === 'rejected', 8000), W(cmp).getTitle());
    check('G its leftovers are hidden by a user stylesheet', await W(cmp).executeJavaScript(`getComputedStyle(document.getElementById('onetrust-consent-sdk')).display === 'none'`));
    tabs.activate(cmp);
    const cmpTarget = JSON.stringify({ tabId: cmp, url: at('cmp.test', '/cmp') });
    check('G the shield counts it', !!await until(async () => (await S(`epoch.site.get(${cmpTarget})`)).guard?.banners.count === 1));
    await S(`document.querySelector('#blocked').click(); true`);
    check('G the shield menu shows both switches and the count', !!await until(() => S(`!document.querySelector('#shieldPrint').hidden && document.querySelector('#shieldBanners').textContent === 'Reject cookie banners · 1' && document.querySelector('#shieldBanners').getAttribute('aria-checked') === 'true'`)));
    await S(`closeShield(); true`);
    const generic = await open(at('generic.test', '/generic'));
    await sleep(1500); // kept: the banner handler would have acted by now
    check('G a generic banner stays untouched without a recognized consent container', W(generic).getTitle() === 'Generic fixture'
      && await W(generic).executeJavaScript(`getComputedStyle(document.querySelector('.cookie-notice')).display !== 'none'`));
    const decoy = await open(at('decoy.test', '/decoy')), decoyInside = await open(at('decoy-in.test', '/decoy-inside'));
    await sleep(1500); // kept: a wrong click would have happened by now
    check('G a known reject id outside its consent container, or labelled Accept, is never clicked', W(decoy).getTitle() === 'Decoy fixture' && W(decoyInside).getTitle() === 'Decoy fixture');
    tabs.activate(cmp);
    r = await S(`epoch.site.set(${cmpTarget}, {op:'cookies',value:false})`);
    await sleep(1500); await until(() => !W(cmp).isLoading());
    check('G banners stay for a site switched off in the shield', r.ok && W(cmp).getTitle() === 'Consent fixture' && await W(cmp).executeJavaScript(`!!document.getElementById('onetrust-banner-sdk') && getComputedStyle(document.getElementById('onetrust-consent-sdk')).display !== 'none'`));
    store.set('cookieBanners', saved.cookieBanners);

    // ---- HTTPS-only ----
    const plainHost = await open(at('insecure.example', '/'));
    check('G HTTPS-only is off by default', W(plainHost).getURL() === at('insecure.example', '/'));
    store.set('httpsOnly', { enabled: true, always: [] });
    const start = await open(at('127.0.0.1', '/start'));
    W(start).loadURL(at('insecure.example', '/page')).catch(() => {});
    const insecure = () => until(() => tabs.errorOf(W(start).getURL())?.kind === 'insecure' && !W(start).isLoading(), 12000);
    check('G a failed upgrade shows the insecure page with the http address', !!await insecure() && tabs.list().tabs.find(t => t.id === start)?.url === at('insecure.example', '/page'));
    check('G it says so and offers Back and Continue', await W(start).executeJavaScript(`document.title === "This site doesn't support a secure connection" && !document.getElementById('insecureBack').hidden && !document.getElementById('insecureContinue').hidden && document.getElementById('retry').hidden`));
    await W(start).executeJavaScript(`document.getElementById('insecureContinue').click(); true`); await sleep(600);
    check('G a script click without the owner does nothing', tabs.errorOf(W(start).getURL())?.kind === 'insecure');
    await ownerClick(W(start), 'insecureContinue');
    check('G Continue loads the site over http', !!await until(() => W(start).getURL() === at('insecure.example', '/page') && !W(start).isLoading()) && W(start).getTitle().startsWith('Plain'));
    W(start).loadURL(at('insecure.example', '/again')).catch(() => {});
    check('G and for the rest of this run', !!await until(() => W(start).getURL() === at('insecure.example', '/again') && !W(start).isLoading()) && !store.get('httpsOnly').always.length);
    W(start).loadURL(at('insecure-b.example', '/x')).catch(() => {});
    await insecure();
    await ownerClick(W(start), 'insecureBack');
    check('G Back returns to the page before', !!await until(() => W(start).getURL() === at('insecure.example', '/again') && !W(start).isLoading()));
    W(start).loadURL(at('insecure-b.example', '/y')).catch(() => {});
    await insecure();
    await ownerClick(W(start), 'insecureAlways'); await sleep(100); await ownerClick(W(start), 'insecureContinue');
    check('G Always for this site is remembered in settings', !!await until(() => store.get('httpsOnly').always.includes('insecure-b.example')) && !!await until(() => W(start).getURL() === at('insecure-b.example', '/y')));
    const local = await open(at('local.test', '/'));
    check('G local names are never upgraded', W(local).getURL() === at('local.test', '/'));
    store.set('httpsOnly', saved.httpsOnly);

    // ---- secure DNS (the resolver is recorded: no DNS-over-HTTPS query leaves this test) ----
    app.configureHostResolver = c => resolver.push(c);
    const st = await S(`epoch.settings.open('privacy')`); ids.push(st.id); await loaded(st.id);
    const js = code => W(st.id).executeJavaScript(code);
    await until(() => js(`document.getElementById('dnsProvider').value === 'off'`));
    await js(`(s => { s.value = 'cloudflare'; s.dispatchEvent(new Event('change')); })(document.getElementById('dnsProvider')); true`);
    check('G Secure DNS applies a provider in automatic mode', !!await until(() => resolver.some(c => c.secureDnsMode === 'automatic' && c.secureDnsServers?.[0] === 'https://cloudflare-dns.com/dns-query')));
    await js(`document.getElementById('dnsStrict').click(); true`);
    check('G strict uses secure mode only', !!await until(() => resolver.at(-1)?.secureDnsMode === 'secure'));
    await js(`(s => { s.value = 'nextdns'; s.dispatchEvent(new Event('change')); })(document.getElementById('dnsProvider')); true`);
    check('G NextDNS waits for its ID', await js(`!document.getElementById('dnsForm').hidden && !document.getElementById('dnsNext').hidden`) && settings.shared.get('dns').provider === 'cloudflare');
    await js(`document.getElementById('dnsNext').value = 'xyz'; document.getElementById('dnsForm').requestSubmit(); true`);
    check('G a bad NextDNS ID is refused', !!await until(() => js(`document.getElementById('st-guard').textContent.includes('NextDNS ID')`)) && settings.shared.get('dns').provider === 'cloudflare');
    await js(`document.getElementById('dnsNext').value = 'a1b2c3'; document.getElementById('dnsForm').requestSubmit(); true`);
    check('G a NextDNS ID is used', !!await until(() => resolver.at(-1)?.secureDnsServers?.[0] === 'https://dns.nextdns.io/a1b2c3'));
    await js(`(s => { s.value = 'off'; s.dispatchEvent(new Event('change')); })(document.getElementById('dnsProvider')); true`);
    check('G Off returns to the system resolver', !!await until(() => resolver.at(-1)?.secureDnsMode === 'off' && settings.shared.get('dns').provider === 'off'));
    settings.shared.set('dns', { provider: 'off', nextdns: '', custom: '', strict: false });

    // ---- password health ----
    const v = vault.of(P0); await v.ready;
    for (const l of [{ origin: at('mail.test'), username: 'me@mail.test', password: leaked }, { origin: at('shop.test'), username: 'shopper', password: leaked }, { origin: at('old.test'), username: 'old', password: 'password' }, { origin: at('bank.test'), username: 'safe', password: 'vK9#mQ2$wL7!x' }])
      logins.push(await v.save(l));
    health._setBase(`http://127.0.0.1:${port}`);
    const showChecks = async () => {
      W(st.id).reload();
      await loaded(st.id);
      await until(() => js("!!document.querySelector('#profiles li') && !!document.getElementById('pwCheck').onclick"));
      await js("openSettingsSection('vault'); true");
    };
    // The smoke window is always hidden, so returning to a Settings tab opened
    // under the previous fixture's authenticator never fires visibilitychange.
    await showChecks();
    check('379 no device hides profile locking, password check and weekly opt-in',
      !!await until(() => js("!!document.querySelector('#profiles li') && !document.querySelector('#profiles .lockrow') && pwCheck.hidden && pwWeeklyRow.hidden")));
    let lockPrompts = 0;
    locks._setTouchId(async () => { lockPrompts++; return false; });
    vault._setTouchId(async () => false);
    await showChecks();
    check('379 a device makes both controls available without asking to lock',
      !!await until(() => js("!!document.querySelector('#profiles .lockrow') && !pwCheck.hidden && !pwWeeklyRow.hidden")) && !lockPrompts);
    await js(`openSettingsSection('vault'); document.getElementById('pwCheck').click(); true`);
    check('G declining Touch ID runs no check', !!await until(() => js(`document.getElementById('st-pw').textContent === 'Touch ID did not confirm'`)) && ranges.length === 0);
    vault._setTouchId(async () => true);
    await js(`document.getElementById('pwCheck').click(); true`);
    const mine = `[...document.querySelectorAll('#pwIssues li')].filter(l => /(mail|shop|old|bank)\\.test:${port}/.test(l.textContent))`;
    check('G Check passwords lists weak, reused and breached logins by site and username', !!await until(() => js(`${mine}.length === 3`), 15000)
      && await js(`${mine}.map(l => l.textContent).join('|')`).then(t => t.includes('me@mail.test') && t.includes('In a data breach · Reused') && t.includes('Weak') && !t.includes('bank.test') && !t.includes(leaked) && !t.includes('vK9')));
    check('G only 5 hash characters left, with padding', ranges.length > 0 && ranges.every(x => /^\/range\/[0-9A-F]{5}$/.test(x.url) && x.padding === 'true'));
    const fileText = require('node:fs').readFileSync(require('node:path').join(P0.dir, 'password-health.json'), 'utf8');
    check('G the saved result holds no password, hash or prefix', ![leaked, 'password', sha(leaked), sha(leaked).slice(0, 5), sha('password').slice(0, 5)].some(s => fileText.toUpperCase().includes(s.toUpperCase())));
    const before = tabs.list().tabs.length;
    await js(`[...document.querySelectorAll('#pwIssues li')].find(l => l.textContent.includes('old.test')).querySelectorAll('button')[0].click(); true`);
    check('G Change password opens the site\'s well-known page', !!await until(() => tabs.list().tabs.length === before + 1 && tabs.list().tabs.some(t => t.url === at('old.test', '/.well-known/change-password'))));
    ids.push(tabs.list().tabs.find(t => t.url === at('old.test', '/.well-known/change-password'))?.id);
    tabs.activate(st.id);
    await js(`[...document.querySelectorAll('#pwIssues li')].find(l => l.textContent.includes('old.test')).querySelectorAll('button')[1].click(); true`);
    check('G Dismiss hides that entry', !!await until(() => js(`${mine}.length === 2 && !${mine}.some(l => l.textContent.includes('old.test'))`)));
    const shell = mainExports.windowOf(P0).shellView.webContents;
    let answerWeekly, prompts = 0;
    vault._setTouchId(() => new Promise(resolve => { prompts++; answerWeekly = resolve; }));
    await js('pwWeekly.click();pwWeekly.click();true');
    try {
      check('379 a second click during confirmation cannot queue another change',
        !!await until(() => !!answerWeekly) && prompts === 1 && await js('pwWeekly.checked && pwWeekly.disabled') && !store.get('passwordHealth').weekly);
    } finally { answerWeekly?.(true); }
    check('379 weekly checks can be enabled with confirmation',
      !!await until(() => store.get('passwordHealth').weekly && js('pwWeekly.checked && !pwWeekly.disabled')));
    locks._setTouchId(null); vault._setTouchId(null);
    await showChecks();
    check('379 a missing device preserves previous results and the opt-out',
      !!await until(() => js("!document.querySelector('#profiles .lockrow') && pwCheck.hidden && pwWeekly.checked && !pwWeeklyRow.hidden && !!pwWhen.textContent")));
    await js("pwWeekly.click(); true");
    check('379 switching off a weekly check needs no new device grant',
      !!await until(() => !store.get('passwordHealth').weekly && js("!pwWeekly.checked && pwWeeklyRow.hidden")));
    check('G password checks are settings-only', (await invoke('passwords:check', shell)).error === 'forbidden' && (await invoke('passwords:health', W(fa))).error === 'forbidden');
    vault._setTouchId(null);
  } catch (e) { check('Wave 3 guard checks ran to the end', false, e.stack); }
  finally {
    app.configureHostResolver = configure;
    settings.shared.set('dns', { provider: 'off', nextdns: '', custom: '', strict: false });
    for (const [k, value] of Object.entries(saved)) store.set(k, value);
    const v = vault.of(P0); for (const l of logins) await v.remove(l.id).catch(() => {});
    for (const id of ids) if (id != null && tabs.has(id)) tabs.close(id);
    locks._setTouchId(null); vault._setTouchId(null); server.close();
  }
}, { CMP });
