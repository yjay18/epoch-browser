// Wave 3 (ARCHITECTURE.md 69) Node checks: temporary profile folders, fake WebContents, a fake resolver and a local fake
// range server only. No Electron, Keychain, Touch ID or outside network.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const http = require('node:http'), crypto = require('node:crypto'), { EventEmitter } = require('node:events');
const settings = require('../settings-store'), profiles = require('../profiles');
const dns = require('../secure-dns'), guard = require('../privacy-guard'), https = require('../https-only'), health = require('../password-health');
const { inPage, bannerChoice, BANNERS, cookieBanners } = require('../preload-page');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-wave3-guard-'));
const A = { id: 'a', dir: path.join(dir, 'A') }, B = { id: 'b', dir: path.join(dir, 'B') };
fs.mkdirSync(A.dir); fs.mkdirSync(B.dir);

(async () => {
  try {
    // ---- settings: defaults, validation, the browser-wide DNS key ----
    const handlers = {};
    settings.register({ handle: (ch, fn) => { handlers[ch] = fn; }, app: { getPath: () => dir }, root: dir });
    const S = settings.of(A);
    assert.deepEqual(S.get('fingerprint'), { level: 'standard', off: [] });
    assert.deepEqual(S.get('cookieBanners'), { enabled: true, off: [] });
    assert.deepEqual(S.get('httpsOnly'), { enabled: false, always: [] });
    assert.deepEqual(S.get('dns'), { provider: 'off', nextdns: '', custom: '', strict: false });
    for (const [key, v] of [['fingerprint', { level: 'max' }], ['fingerprint', { off: ['https://x.com/'] }], ['fingerprint', { off: ['www.example.com'] }],
      ['cookieBanners', { enabled: 'yes' }], ['httpsOnly', { always: Array(501).fill('a.com') }], ['dns', { provider: 'nextdns' }], ['dns', { provider: 'nextdns', nextdns: 'abc' }],
      ['dns', { provider: 'custom', custom: 'http://dns.example/q' }], ['dns', { provider: 'custom', custom: 'https://u:p@dns.example/q' }], ['dns', { provider: 'cloudflare', strict: 1 }],
      ['dns', { provider: 'opendns' }], ['passwordHealth', { weekly: 'on' }]]) assert.equal(S.set(key, v).ok, false, `${key} ${JSON.stringify(v)}`);
    assert.deepEqual(S.set('fingerprint', { level: 'strict', off: ['Example.com', 'example.com'] }).value, { level: 'strict', off: ['example.com'] });
    assert.ok(S.set('dns', { provider: 'nextdns', nextdns: 'A1B2C3', strict: true }).ok);
    assert.deepEqual(settings.of(B).get('dns'), { provider: 'nextdns', nextdns: 'a1b2c3', custom: '', strict: true }, 'DNS is browser-wide');
    assert.equal(settings.of(B).get('fingerprint').level, 'standard', 'fingerprinting is per profile');
    assert.ok(!('dns' in JSON.parse(fs.readFileSync(path.join(A.dir, 'settings.json'), 'utf8'))), 'never in a profile\'s file');
    const Pi = { id: 'private-a', incognito: true, parent: A, dir: A.dir };
    assert.equal(settings.create({ profile: Pi }).set('dns', { provider: 'quad9', strict: false }).error, 'incognito', 'a private window cannot change DNS');
    assert.equal(handlers['settings:set']({ key: 'passwordHealth', value: { weekly: true } }, { profile: A }).error, 'forbidden', 'only passwords:weekly (Touch ID) turns the re-check on');
    assert.equal(handlers['settings:set']({ key: 'passwordHealth.weekly', value: true }, { profile: A }).error, 'forbidden');
    assert.equal(S.get('passwordHealth').weekly, false);
    assert.equal(require('../incognito').refuse('passwords:check', { id: 'incognito-x', incognito: true })?.error, 'incognito', 'a private window refuses password checks');

    // ---- secure DNS: what the resolver gets ----
    assert.deepEqual(dns.config({ provider: 'off', nextdns: '', custom: '', strict: true }), { secureDnsMode: 'off' }, 'off ignores strict');
    assert.deepEqual(dns.config({ provider: 'cloudflare', strict: false }), { secureDnsMode: 'automatic', secureDnsServers: ['https://cloudflare-dns.com/dns-query'] });
    assert.deepEqual(dns.config({ provider: 'quad9', strict: true }), { secureDnsMode: 'secure', secureDnsServers: ['https://dns.quad9.net/dns-query'] });
    assert.deepEqual(dns.config({ provider: 'google', strict: false }).secureDnsServers, ['https://dns.google/dns-query{?dns}']);
    assert.deepEqual(dns.config(dns.validate({ provider: 'nextdns', nextdns: 'a1b2c3', custom: '', strict: false })).secureDnsServers, ['https://dns.nextdns.io/a1b2c3']);
    assert.deepEqual(dns.validate({ provider: 'custom', nextdns: '', custom: ' https://doh.example/dns-query{?dns} ', strict: true }).custom, 'https://doh.example/dns-query{?dns}');
    const resolver = [], app = { configureHostResolver: c => resolver.push(c) };
    dns.register({ app });
    assert.deepEqual(resolver.pop(), { secureDnsMode: 'secure', secureDnsServers: ['https://dns.nextdns.io/a1b2c3'] }, 'applied at startup');
    S.set('dns', { provider: 'off', nextdns: '', custom: '', strict: false });
    assert.ok(resolver.length >= 1 && resolver.every(c => c.secureDnsMode === 'off'), 'and on change');

    // ---- fingerprint seed and cookie banners: main's per-frame answer ----
    S.set('fingerprint', { level: 'standard', off: [] }); S.set('cookieBanners', { enabled: true, off: [] });
    const realOf = profiles.ofWebContents;
    profiles.ofWebContents = wc => wc.P || null;
    const wc = (P, url = 'https://www.news.example/a') => { const w = Object.assign(new EventEmitter(), { P, id: Math.random(), isDestroyed: () => false, getURL: () => url, loadURL: async u => { w.loaded = u; } }); return w; };
    const frame = (url, top) => ({ url, top: top ? { url: top } : null, processId: 1, routingId: Math.floor(Math.random() * 1e6) });
    const a1 = guard.forFrame(wc(A), frame('https://www.news.example/a')), a2 = guard.forFrame(wc(A), frame('https://cdn.news.example/x', 'https://www.news.example/b'));
    assert.ok(a1.fp && a1.banners && a1.fp.strict === false && Number.isInteger(a1.fp.seed));
    assert.match(a1.fp.key, /^[0-9a-f]{64}$/);
    assert.equal(a1.fp.key, a2.fp.key, 'the private readback key is stable within a site');
    assert.equal(a1.fp.seed, a2.fp.seed, 'one seed per site: every frame and page of it');
    assert.notEqual(guard.forFrame(wc(A), frame('https://other.example/')).fp.seed, a1.fp.seed, 'another site, another seed');
    assert.notEqual(guard.forFrame(wc(A), frame('https://other.example/')).fp.key, a1.fp.key, 'another site, another readback key');
    assert.notEqual(guard.forFrame(wc(B), frame('https://www.news.example/a')).fp.seed, a1.fp.seed, 'another profile, another seed');
    const blank = guard.forFrame(wc(A), frame('about:blank', 'https://www.news.example/'));
    assert.equal(blank.fp.seed, a1.fp.seed, 'a script-made blank frame is covered too'); assert.equal(blank.banners, false);
    for (const [u, t] of [['file:///app/pages/settings.html'], ['epoch://settings'], ['about:blank'], ['https://x.example/', 'file:///app/pages/start.html'], ['chrome-extension://abc/p.html']]) assert.equal(guard.forFrame(wc(A), frame(u, t)), null, u);
    assert.ok(guard.setSite(A, 'fingerprint', 'https://www.news.example/', false).ok);
    assert.equal(guard.forFrame(wc(A), frame('https://news.example/')).fp, null, 'switched off for the site in the shield');
    assert.deepEqual(guard.siteView(A, wc(A), 'https://news.example/').fingerprint, { available: true, on: false, level: 'standard' });
    guard.setSite(A, 'cookies', 'https://news.example/', false);
    assert.equal(guard.forFrame(wc(A), frame('https://news.example/')), null);
    assert.ok(guard.forFrame(wc(A), frame('https://other.example/')).banners, 'other sites keep both');
    guard.setSite(A, 'fingerprint', 'https://news.example/', true); guard.setSite(A, 'cookies', 'https://news.example/', true);
    assert.deepEqual([S.get('fingerprint').off, S.get('cookieBanners').off], [[], []]);
    assert.equal(guard.setSite(A, 'cookies', 'file:///x', true).ok, false);
    S.set('fingerprint', { level: 'strict', off: [] });
    assert.equal(guard.forFrame(wc(A), frame('https://news.example/')).fp.strict, true);
    S.set('fingerprint', { level: 'off', off: [] }); S.set('cookieBanners', { enabled: false, off: [] });
    assert.equal(guard.forFrame(wc(A), frame('https://news.example/')), null, 'both off');
    assert.equal(guard.siteView(A, wc(A), 'https://news.example/').fingerprint.available, false);
    S.set('fingerprint', { level: 'standard', off: [] }); S.set('cookieBanners', { enabled: true, off: [] });
    // the shield's count: once per frame per page, reset by a new page
    const page = wc(A), f1 = frame('https://www.news.example/a');
    guard.noteBanner(page, f1); guard.noteBanner(page, f1); guard.noteBanner(page, frame('https://cmp.example/'));
    assert.equal(guard.bannerCount(page), 2);
    page.getURL = () => 'https://www.news.example/next';
    assert.equal(guard.bannerCount(page), 0, 'a new page starts again');

    // ---- HTTPS-only ----
    for (const h of ['localhost', 'app.localhost', 'printer.local', 'site.test', 'router', '127.0.0.1', '10.0.0.8', '192.168.1.1', '172.20.1.1', '169.254.1.1', '[::1]', '[fd00::1]']) assert.ok(https.exempt(h), h);
    for (const h of ['example.com', '8.8.8.8', '172.32.0.1', '[2001:db8::1]', 'test.example']) assert.ok(!https.exempt(h), h);
    assert.equal(https.upgradeUrl(A, 'http://example.com/a?b'), null, 'off by default');
    S.set('httpsOnly', { enabled: true, always: [] });
    assert.equal(https.upgradeUrl(A, 'http://example.com/a?b#c'), 'https://example.com/a?b#c');
    assert.equal(https.upgradeUrl(A, 'http://example.com:8080/'), 'https://example.com:8080/', 'a port stays');
    assert.equal(https.upgradeUrl(A, 'http://example.com:80/'), 'https://example.com/');
    for (const u of ['https://example.com/', 'http://localhost:3000/', 'http://site.test/', 'ftp://example.com/', 'junk']) assert.equal(https.upgradeUrl(A, u), null, u);
    assert.equal(https.upgradeUrl(B, 'http://example.com/'), null, 'per profile');
    const tab = wc(A, 'https://start.example/');
    assert.equal(https.beforeRequest(A, { resourceType: 'image', url: 'http://example.com/x.png', webContents: tab }), null, 'main frames only');
    assert.deepEqual(https.beforeRequest(A, { resourceType: 'mainFrame', url: 'http://plain.example/p', webContents: tab }), { redirectURL: 'https://plain.example/p' });
    assert.equal(https.failed(tab, 'https://plain.example/p', -3), null, 'an abort is not a failure');
    assert.equal(https.failed(tab, 'https://elsewhere.example/', -102), null, 'another host failed');
    const bad = https.failed(tab, 'https://plain.example/p', -107);
    assert.ok(bad && bad.url === 'http://plain.example/p' && /^[a-f0-9]{32}$/.test(bad.token));
    assert.equal(https.failed(tab, 'https://plain.example/p', -107), null, 'one warning per upgrade');
    const tabsMod = require('../tabs'), errUrl = tabsMod.errorPageUrl({ kind: 'insecure', code: -107, ...bad });
    assert.ok(errUrl.includes('kind=insecure') && errUrl.includes('token=' + bad.token) && tabsMod.errorOf(errUrl).kind === 'insecure');
    assert.ok(!tabsMod.errorPageUrl({ kind: 'failed', code: -2, url: 'x', token: bad.token }).includes('token'), 'only the insecure page carries a token');
    const action = (name, token, always) => errUrl.split('?')[0] + '?action=' + name + '&token=' + token + (always ? '&always=1' : '');
    const nav = url => { let prevented = false; tab.emit('will-navigate', { url, preventDefault: () => { prevented = true; } }); return prevented; };
    tab.getURL = () => errUrl; tab.loaded = null;
    assert.ok(nav(action('continue', bad.token)) && tab.loaded === null, 'no owner input: nothing happens');
    tab.emit('input-event', {}, { type: 'mouseDown' });
    assert.ok(nav(action('continue', 'f'.repeat(32))) && tab.loaded === null, 'a wrong token: nothing happens');
    nav(action('continue', bad.token));
    assert.equal(tab.loaded, 'http://plain.example/p', 'Continue loads the http page');
    assert.equal(https.upgradeUrl(A, 'http://plain.example/q'), null, 'and the site loads over http this run');
    assert.deepEqual(S.get('httpsOnly').always, [], 'not remembered');
    https._forget(A);
    assert.ok(https.upgradeUrl(A, 'http://plain.example/q'), 'a restart forgets it');
    https.beforeRequest(A, { resourceType: 'mainFrame', url: 'http://plain.example/p', webContents: tab });
    const again = https.failed(tab, 'https://plain.example/p', -107); tab.getURL = () => tabsMod.errorPageUrl({ kind: 'insecure', code: -107, ...again });
    tab.emit('input-event', {}, { type: 'keyDown' }); nav(action('continue', again.token, true));
    assert.deepEqual(S.get('httpsOnly').always, ['plain.example'], 'Always for this site is remembered');
    tab.getURL = () => 'https://start.example/';
    https.beforeRequest(A, { resourceType: 'mainFrame', url: 'http://back.example/', webContents: tab });
    const third = https.failed(tab, 'https://back.example/', -107); tab.getURL = () => tabsMod.errorPageUrl({ kind: 'insecure', code: -107, ...third });
    tab.emit('input-event', {}, { type: 'mouseDown' }); nav(action('back', third.token));
    assert.equal(tab.loaded, 'https://start.example/', 'Back returns to the page before the upgrade');
    assert.equal(nav('https://example.com/'), false, 'ordinary navigations are left alone');
    S.set('httpsOnly', { enabled: false, always: [] });

    // ---- password health ----
    for (const pw of ['123456', 'password', 'Password1!', 'qwerty2024', 'short1A', 'aaaaaaaaaaaaaaaa', 'abcdefghijk', 'lowercaseonlyab', 'monkey!!']) assert.ok(health.weak(pw), pw);
    for (const pw of ['correct horse battery staple', 'Tr0ub4dor&3x', 'vK9#mQ2$wL7!', 'a-much-longer-passphrase-here']) assert.ok(!health.weak(pw), pw);
    const sha = pw => crypto.createHash('sha1').update(pw).digest('hex').toUpperCase();
    const leaked = 'hunter2-but-longer', seen = [];
    let down = false;
    const server = http.createServer((req, res) => {
      seen.push({ url: req.url, padding: req.headers['add-padding'] });
      const m = /^\/range\/([0-9A-F]{5})$/.exec(req.url);
      if (down || !m) { res.writeHead(down ? 503 : 404); return res.end(); }
      // padding rows (count 0) look like hits but never count; one of them is the clean password's own suffix
      const lines = [`${sha(leaked).slice(5)}:42`, `${sha('vK9#mQ2$wL7!').slice(5)}:0`, ...Array.from({ length: 50 }, (_, i) => crypto.createHash('sha1').update('pad' + i).digest('hex').toUpperCase().slice(5) + ':0')];
      res.end(lines.join('\r\n'));
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const from = `http://127.0.0.1:${server.address().port}`;
    const out = await health.breached([leaked, 'vK9#mQ2$wL7!', leaked], { from });
    assert.deepEqual([out.get(leaked), out.get('vK9#mQ2$wL7!')], [true, false], 'a hit counts, padding never does');
    assert.equal(seen.length, 2, 'one request per distinct prefix');
    assert.ok(seen.every(s => s.padding === 'true' && /^\/range\/[0-9A-F]{5}$/.test(s.url)), 'only 5 characters of the hash leave, with padding');
    down = true;
    assert.equal((await health.breached(['x-y-z-1'], { from })).get('x-y-z-1'), null, 'a failed service is "not checked", not "safe"');
    down = false;
    // a fake vault: the passwords stay in this test's memory
    const vault = require('../vault'), realVault = vault.of;
    const logins = [
      { id: '0000000000000001', site: 'mail.example', origin: 'https://mail.example', username: 'me@mail.example', at: 1, pw: leaked },
      { id: '0000000000000002', site: 'shop.example', origin: 'https://shop.example', username: 'me', at: 2, pw: leaked },
      { id: '0000000000000003', site: 'bank.example', origin: 'https://bank.example', username: 'me', at: 3, pw: 'vK9#mQ2$wL7!' },
      { id: '0000000000000004', site: 'old.example', origin: 'http://old.example:8080', username: 'x', at: 4, pw: 'password' }];
    vault.of = () => ({ ready: Promise.resolve(), listFor: () => logins.map(({ pw, ...l }) => l), secret: async id => logins.find(l => l.id === id)?.pw || null });
    health._setBase(from);
    const r = await health.check(A);
    assert.equal(r.checked, 4);
    assert.deepEqual(r.items.map(i => [i.site, i.weak, i.reused, i.breached]), [['mail.example', false, true, true], ['shop.example', false, true, true], ['old.example', true, false, false]]);
    assert.ok(r.items.every(i => Object.keys(i).sort().join() === 'breached,id,reused,site,username,weak'), 'site and username only');
    const file = fs.readFileSync(path.join(A.dir, 'password-health.json'), 'utf8');
    for (const l of logins) for (const secret of [l.pw, sha(l.pw), sha(l.pw).slice(0, 5), sha(l.pw).slice(5)]) assert.ok(!file.toUpperCase().includes(secret.toUpperCase()), 'no password, hash or prefix is stored');
    assert.deepEqual(Object.keys(JSON.parse(file)).sort(), ['at', 'dismissed', 'offline', 'results', 'v']);
    assert.ok(Object.values(JSON.parse(file).results).every(x => Object.keys(x).sort().join() === 'b,r,t,w'));
    assert.equal(fs.statSync(path.join(A.dir, 'password-health.json')).mode & 0o777, 0o600);
    assert.deepEqual((await health.dismiss(A, '0000000000000004')).items.map(i => i.site), ['mail.example', 'shop.example'], 'dismissed');
    logins[0].at = 9; // the owner changed that password since: its old result no longer shows
    assert.deepEqual((await health.view(A)).items.map(i => i.site), ['shop.example']);
    assert.equal((await health.view(B)).at, null, 'per profile');
    assert.equal(health.changeUrl('http://old.example:8080'), 'http://old.example:8080/.well-known/change-password');
    assert.equal(health.changeUrl('javascript:alert(1)'), null);
    vault.of = realVault; server.close();

    // ---- the page side: banner words and the main-world noise ----
    for (const t of ['Reject all', 'Decline', 'Disagree', 'Allow necessary only', 'Only necessary cookies', 'Accept only essential', 'Continue without accepting', 'Do not consent', 'Refuse', 'Alle ablehnen'])
      assert.equal(bannerChoice(t), 'reject', t);
    for (const t of ['Accept all', 'Accept', 'Allow all cookies', 'I agree', 'OK', 'Got it', 'Accept necessary cookies']) assert.equal(bannerChoice(t), 'accept', t);
    for (const t of ['Manage settings', 'More options', '', 'Reject ' + 'x'.repeat(60)]) assert.equal(bannerChoice(t), null, t);
    assert.ok(BANNERS.length >= 8 && BANNERS.every(b => typeof b.hide === 'string' && b.hide));
    const page2 = seed => {
      const g = vm.createContext({});
      vm.runInContext(`class DOMException extends Error {} class Navigator { get hardwareConcurrency() { return 10; } get deviceMemory() { return 8; } } var navigator = new Navigator();
        class ImageData { constructor(w, h) { this.w = w; this.h = h; this.d = new Uint8ClampedArray(w * h * 4).fill(this.colour ?? 255); for (let i = 3; i < this.d.length; i += 4) this.d[i] = 255; } get data() { return this.d; } get width() { return this.w; } get height() { return this.h; } }
        var exported = null;
        class CanvasRenderingContext2D { getImageData(x, y, w, h) { return new ImageData(w, h); } putImageData(img) { exported = img; } drawImage() {} measureText() { return new TextMetrics(); } get font() { return this.f || '10px sans-serif'; } set font(v) { this.f = v; } }
        class OffscreenCanvasRenderingContext2D { getImageData(x, y, w, h) { return new ImageData(w, h); } }
        class TextMetrics { get width() { if (!(this instanceof TextMetrics)) throw new TypeError('Illegal invocation'); return 50; } }
        class HTMLCanvasElement { toDataURL() { return 'data:'; } toBlob(callback) { callback('blob'); } getContext() { return new CanvasRenderingContext2D(); } get width() { return 4; } set width(v) {} get height() { return 4; } set height(v) {} }
        class Document { createElement() { return new HTMLCanvasElement(); } } var document = new Document();
        (${inPage})(${JSON.stringify({ fp: seed == null ? null : { seed, key: crypto.createHash('sha256').update('test-key-' + seed).digest('hex'), strict: false } })});`, g);
      return g;
    };
    const p1 = page2(1), p1b = page2(1), p2 = page2(99), plain = page2(null);
    const hc = g => vm.runInContext('navigator.hardwareConcurrency', g), pixels = g => vm.runInContext('Array.from(new CanvasRenderingContext2D().getImageData(0, 0, 64, 64).data).join()', g);
    assert.ok([2, 4, 8].includes(hc(p1)) && hc(plain) === 10, 'a common CPU count instead of the real one');
    assert.equal(hc(p1), hc(p1b)); assert.equal(pixels(p1), pixels(p1b), 'the same seed reads the same pixels');
    assert.notEqual(pixels(p1), pixels(plain), 'canvas readback gets noise');
    assert.notEqual(pixels(p1), pixels(p2), 'another site, other noise');
    assert.equal(vm.runInContext(`Object.getOwnPropertyDescriptor(Navigator.prototype, 'hardwareConcurrency').get.toString()`, p1), 'function get hardwareConcurrency() { [native code] }');
    assert.equal(vm.runInContext(`CanvasRenderingContext2D.prototype.getImageData.toString()`, p1), 'function getImageData() { [native code] }');
    const widths = g => vm.runInContext(`(c => ['Arial Narrow', 'Futura', 'Comic Neue', 'Optima', 'Papyrus', 'Zapfino'].map(f => { c.font = "16px '" + f + "', monospace"; return c.measureText('mmm').width; }).join())(new CanvasRenderingContext2D())`, g);
    assert.notEqual(widths(p1), widths(plain), 'font probes measure a seeded few as present');
    assert.equal(vm.runInContext(`(c => { c.font = '16px monospace'; return c.measureText('mmm').width; })(new CanvasRenderingContext2D())`, p1), 50, 'a plain measurement is untouched');

    // Security regressions run independently so a baseline run demonstrates every finding.
    const failures = [];
    const security = async (name, fn) => {
      try { await fn(); console.log('guard regression ok · ' + name); }
      catch (e) { failures.push(name); console.error('guard regression failed · ' + name + ': ' + e.message); }
    };
    const button = (text, visible = true) => ({ textContent: text, getAttribute: () => null, checkVisibility: () => visible, getClientRects: () => visible ? [{}] : [], click() { this.clicked = true; } });
    const bannerPage = ({ known = [], generic = [], outside = null, hostname = 'example.com' }) => {
      const css = [];
      const document = { documentElement: {}, readyState: 'complete',
        querySelector: s => known.find(([selector]) => s.includes(selector))?.[1] || (s.includes('reject') ? outside : null),
        querySelectorAll: s => BANNERS.some(r => r.hide === s) ? known.filter(([selector]) => s.includes(selector)).map(([, b]) => b) : s.startsWith('[id*=') ? generic : (outside ? [outside] : []) };
      const g = vm.createContext({ document, location: { hostname }, BANNERS, bannerChoice,
        BANNER_HOSTS: /(^|\.)(consent-pref\.trustarc\.com|privacy-mgmt\.com|sourcepoint\.com|sp-prod\.net)$/,
        GENERIC: '[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], [id*="gdpr" i], [class*="gdpr" i], [aria-label*="cookie" i], [aria-label*="consent" i]',
        BUTTONS: 'button, a, [role="button"], input[type="button"], input[type="submit"]',
        MutationObserver: class { observe() {} disconnect() {} }, setTimeout: () => 1, css });
      vm.runInContext(`(${cookieBanners})(() => {}, s => css.push(s))`, g);
      return css;
    };
    const box = controls => ({ querySelector: () => controls[0] || null, querySelectorAll: () => controls, getClientRects: () => [{}] });
    await security('1 · CMP controls stay inside their container and reject unsafe labels', () => {
      const outside = button('Accept all');
      bannerPage({ known: [['#onetrust-consent-sdk', box([])]], outside });
      assert.ok(!outside.clicked, 'never click an unrelated control outside the CMP');
      for (const label of ['Accept all', 'Reject order', 'Reject', 'Reject all and accept all', 'Manage settings']) {
        const b = button(label); bannerPage({ known: [['#onetrust-consent-sdk', box([b])]] });
        assert.ok(!b.clicked, label);
      }
      const hidden = button('Reject all', false), reject = button('Reject all');
      bannerPage({ known: [['#onetrust-consent-sdk', box([hidden, reject])]] });
      assert.ok(!hidden.clicked && reject.clicked, 'choose a visible rejection control');
      for (const b of [Object.assign(button('Reject all'), { checkVisibility: () => false }),
        Object.assign(button('Reject all'), { disabled: true }),
        Object.assign(button('Reject all'), { getAttribute: key => key === 'aria-label' ? 'Accept all' : null })]) {
        bannerPage({ known: [['#onetrust-consent-sdk', box([b])]] });
        assert.ok(!b.clicked, 'hidden, disabled or conflicting accessible labels never click');
      }
      const shadowReject = button('Only necessary cookies'), shadow = box([shadowReject]);
      const host = box([]); host.shadowRoot = shadow;
      bannerPage({ known: [['#usercentrics-root', host]] });
      assert.ok(shadowReject.clicked, 'recognized shadow-root control still works');
    });
    await security('2 · generic cookie containers and CMP host pages never click actions', () => {
      for (const hostname of ['example.com', 'consent-pref.trustarc.com']) {
        const b = button('Reject order'), recipes = box([b]);
        assert.deepEqual(bannerPage({ generic: [recipes], outside: b, hostname }), [], 'ambiguous containers are untouched');
        assert.ok(!b.clicked, 'no form submission in generic containers');
      }
    });
    await security('3 · canvas noise survives patched builtins and native dimensions', () => {
      const pristine = page2(1), patched = page2(1);
      const expected = pixels(pristine);
      const exportPixels = (g, op) => {
        vm.runInContext(`exported = null; new HTMLCanvasElement().${op}(${op === 'toBlob' ? '() => {}' : ''})`, g);
        return [...vm.runInContext('exported.data', g)];
      };
      const encoded = exportPixels(pristine, 'toDataURL');
      vm.runInContext(`Math.min = () => 0;
        Object.defineProperty(ImageData.prototype, 'width', { get() { return 0; } });
        Object.defineProperty(ImageData.prototype, 'height', { get() { return 0; } });`, patched);
      assert.ok(pixels(patched) === expected, 'page patches cannot disable noise');
      vm.runInContext(`Math.min = () => 1; Math.imul = () => 0; Reflect.apply = () => { throw Error('patched'); };
        Document.prototype.createElement = () => { throw Error('patched'); }; document = null;
        Uint8Array = Uint32Array = Array = WeakMap = () => { throw Error('patched'); };`, patched);
      const raw = g => vm.runInContext(`new CanvasRenderingContext2D().getImageData(0, 0, 64, 64).data`, g);
      assert.deepEqual([...raw(patched)], [...raw(pristine)], 'all readback dependencies are captured');
      assert.deepEqual(exportPixels(patched, 'toDataURL'), encoded, 'encoding uses the captured document and methods');
      assert.deepEqual(exportPixels(patched, 'toBlob'), encoded, 'blob encoding retains noise after page patches');
      assert.deepEqual([...vm.runInContext('new OffscreenCanvasRenderingContext2D().getImageData(0, 0, 64, 64).data', patched)], [...raw(pristine)], 'offscreen readback uses native dimensions too');
      // A solid-colour calibration cannot supply a reusable XOR mask for arbitrary content.
      const masks = [];
      for (const colour of [64, 128]) {
        const g = page2(1);
        vm.runInContext(`ImageData.prototype.colour = ${colour};`, g);
        const d = raw(g); masks.push([...d].map((v, i) => i % 4 === 3 ? 0 : v ^ colour));
        const expected = new Uint8ClampedArray(64 * 64 * 4).fill(colour);
        for (let i = 3; i < expected.length; i += 4) expected[i] = 255;
        const keyed = (...words) => { // SHA-256(key || words), first 32 bits: the preload's own construction
          const message = Buffer.alloc(52); crypto.createHash('sha256').update('test-key-1').digest().copy(message);
          words.forEach((v, i) => message.writeUInt32BE(v >>> 0, 32 + i * 4));
          return crypto.createHash('sha256').update(message).digest().readUInt32BE(0);
        };
        let digest = 0x811c9dc5;
        for (const word of new Uint32Array(expected.buffer)) digest = Math.imul(digest ^ word, 0x01000193);
        digest >>>= 0;
        for (let k = 0; k < 64; k++) { // 4096 pixels: 64 keyed positions
          const p = keyed(3, k, digest, 64, 64) % 4096, i = p * 4;
          const hash = keyed(2, p, (expected[i] << 24) | (expected[i + 1] << 16) | (expected[i + 2] << 8) | expected[i + 3], 64, 64), c = i + hash % 3;
          expected[c] = expected[c] === 0 ? 1 : expected[c] === 255 ? 254 : expected[c] + ((hash & 4) ? 1 : -1);
        }
        assert.deepEqual([...d], [...expected], 'preload hash agrees with Node SHA-256 for every sampled pixel');
      }
      assert.notDeepEqual(masks[0], masks[1], 'noise is keyed by pixel content as well as position');
    });
    await security('4 · TextMetrics native getter cannot expose unadjusted width', () => {
      const g = page2(1);
      assert.equal(vm.runInContext(`(c => {
        const getter = Object.getOwnPropertyDescriptor(TextMetrics.prototype, 'width').get;
        for (const f of ['Arial Narrow', 'Futura', 'Comic Neue', 'Optima', 'Papyrus', 'Zapfino']) {
          c.font = "16px '" + f + "', monospace"; const m = c.measureText('mmm');
          if (m.width !== getter.call(m) || Object.hasOwn(m, 'width')) return false;
        }
        try { getter.call({}); return false; } catch { return true; }
      })(new CanvasRenderingContext2D())`, g), true, 'prototype reads use private adjusted state and retain brand checks');
    });
    await security('5 · invalid breach responses stay unknown and positive warnings survive failures', async () => {
      for (const body of ['', ' ', '<html>unavailable</html>', 'ABC:1', 'A'.repeat(35) + ':NaN', 'A'.repeat(35) + ':-1', 'A'.repeat(35) + ':1\ninvalid']) {
        const r = await health.breached(['private-test-password'], { fetch: async () => ({ ok: true, text: async () => body }) });
        assert.equal(r.get('private-test-password'), null, 'invalid range body stays unknown');
      }
      const P = { id: 'regression-health', dir: path.join(dir, 'health') }; fs.mkdirSync(P.dir);
      const previousVault = vault.of;
      let at = 1;
      vault.of = () => ({ ready: Promise.resolve(), listFor: () => [{ id: '1111111111111111', at, site: 'example.com', username: 'owner' }], secret: async () => leaked });
      try {
        const fetch = async () => ({ ok: true, text: async () => sha(leaked).slice(5) + ':42' });
        assert.equal((await health.check(P, { fetch })).items[0].breached, true);
        const down = async () => { throw Error('offline'); };
        const failed = await health.check(P, { fetch: down });
        assert.equal(failed.offline, true); assert.equal(failed.items[0]?.breached, true, 'keep an unchanged password\'s positive breach');
        at++;
        const unknown = await health.check(P, { fetch: down });
        assert.equal(health.load(P).results['1111111111111111'].b, null, 'a changed password has an explicit unknown result');
        const nodes = new Map(), byId = id => { if (!nodes.has(id)) nodes.set(id, { replaceChildren() {} }); return nodes.get(id); };
        const ui = vm.createContext({ window: { epochInternal: { on() {}, settings: { get: async () => ({ ok: false }) }, passwords: { health: async () => unknown } } }, document: { getElementById: byId, addEventListener() {} } });
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../pages/wave3-guard-settings.js'), 'utf8'), ui);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(byId('pwNone').hidden, true, 'incomplete checks never display No problems found');
        // §457: a vault the Keychain would not open is no clean result
        let state = 'ok';
        const row = { id: '1111111111111111', at, site: 'example.com', username: 'owner' };
        vault.of = () => ({ ready: Promise.resolve(), status: () => state, listFor: () => (state === 'ok' ? [row] : []), secret: async () => leaked });
        assert.deepEqual([(await health.check(P, { fetch })).items.length, (await health.view(P)).offline], [1, false]);
        const before = health.load(P); state = 'locked';
        const locked = await health.check(P, { fetch });
        assert.deepEqual([locked.ok, locked.error], [false, 'locked']); assert.match(locked.message, /nothing was checked/);
        assert.deepEqual(health.load(P), before, 'the last check stays'); assert.equal((await health.view(P)).offline, true, 'nor does the row say No problems found');
      } finally { vault.of = previousVault; }
    });
    await security('6 · HTTPS upgrades follow redirects and end with their navigation', () => {
      S.set('httpsOnly', { enabled: true, always: [] });
      const tab = wc(A, 'https://start.example/');
      const begin = () => https.beforeRequest(A, { resourceType: 'mainFrame', url: 'http://shop.example/start', webContents: tab });
      begin();
      tab.emit('did-redirect-navigation', { url: 'https://shop.example/home', isMainFrame: true, isSameDocument: false });
      tab.getURL = () => 'https://shop.example/home'; tab.emit('did-finish-load');
      assert.equal(https.failed(tab, 'https://shop.example/account', -107), null, 'successful redirects clear the upgrade');
      begin();
      tab.emit('did-redirect-navigation', { url: 'https://checkout.other.example/pay', isMainFrame: true, isSameDocument: false });
      assert.equal(https.failed(tab, 'https://checkout.other.example/pay', -107)?.url, 'http://shop.example/start', 'cross-host redirected failures belong to the upgrade');
      begin();
      tab.emit('did-start-navigation', { url: 'https://shop.example/account', isMainFrame: true, isSameDocument: false });
      assert.equal(https.failed(tab, 'https://shop.example/account', -107), null, 'superseding navigation clears stale upgrades');
      begin();
      tab.emit('did-start-navigation', { url: 'https://shop.example/start', isMainFrame: true, isSameDocument: false });
      assert.equal(https.failed(tab, 'https://shop.example/start', -107), null, 'a new HTTPS navigation to the same URL is also independent');
      begin();
      tab.emit('did-start-navigation', { url: 'https://frame.example/', isMainFrame: false, isSameDocument: false });
      tab.emit('did-redirect-navigation', { url: 'https://frame.example/other', isMainFrame: false, isSameDocument: false });
      assert.ok(https.failed(tab, 'https://shop.example/start', -107), 'subframe navigation cannot alter the upgrade');
      begin(); tab.emit('did-stop-loading');
      assert.equal(https.failed(tab, 'https://shop.example/start', -107), null, 'stopping discards unfinished upgrades');
      begin();
      tab.emit('did-redirect-navigation', {}, 'https://other.example/end', false, true);
      assert.ok(https.failed(tab, 'https://other.example/end', -107), 'legacy positional redirect events work too');
    });
    await security('7 · IPv6 Always persists and failed writes grant a session exception', () => {
      assert.ok(S.set('httpsOnly', { enabled: true, always: ['[2001:db8::1]'] }).ok, 'valid IPv6 site entries');
      assert.equal(https.upgradeUrl(A, 'http://[2001:db8::1]/'), null);
      for (const site of ['[bad::ip]', '[::1]:80', 'example.com:80', 'user@example.com', '[::1]/path']) assert.equal(S.set('httpsOnly', { always: [site] }).ok, false, site);
      S.set('httpsOnly', { enabled: true, always: Array.from({ length: 500 }, (_, i) => `site${i}.example`) });
      const tab = wc(A, 'https://start.example/');
      https.beforeRequest(A, { resourceType: 'mainFrame', url: 'http://full.example/', webContents: tab });
      const bad = https.failed(tab, 'https://full.example/', -107), error = tabsMod.errorPageUrl({ kind: 'insecure', code: -107, ...bad });
      tab.getURL = () => error;
      tab.emit('input-event', {}, { type: 'mouseDown' });
      tab.emit('will-navigate', { url: error.split('?')[0] + '?action=continue&token=' + bad.token + '&always=1', preventDefault() {} });
      assert.equal(tab.loaded, 'http://full.example/');
      assert.equal(https.upgradeUrl(A, tab.loaded), null, 'Continue cannot loop when Always is full');
      assert.equal(S.get('httpsOnly').always.length, 500, 'full stored list stays intact');
      const originalSet = S.set;
      try {
        S.set = () => ({ ok: false, error: 'bad-input', message: 'cannot save' });
        const refused = https.allow(A, 'refused.example', true);
        assert.equal(refused.ok, true); assert.equal(refused.always, false); assert.ok(refused.error, 'return the write failure with session fallback');
        assert.equal(https.upgradeUrl(A, 'http://refused.example/'), null);
        S.set = () => { throw Error('disk full'); };
        assert.equal(https.allow(A, 'disk.example', true).always, false, 'disk failure also falls back');
        assert.equal(https.upgradeUrl(A, 'http://disk.example/'), null);
      } finally { S.set = originalSet; }
    });
    assert.deepEqual(failures, [], 'all seven security regressions pass');

    { // §188: Wi-Fi sign-in: a check page that does not say Success opens the sign-in page in the failed tab, with upgrades paused there
      const H = require('../https-only'), calls = [], ownFetch = globalThis.fetch;
      globalThis.fetch = async (u, o) => { calls.push(o.redirect); return new Response(null, { status: 302 }); };
      try { assert.equal(await H.captive(), true, 'by default it asks through http.js, which can read a redirect'); assert.deepEqual(calls.splice(0), ['manual']); } finally { globalThis.fetch = ownFetch; }
      const fake = (status, body) => ({ url: 'http://portal.test/check', fetch: async u => { calls.push(u); return { status, text: async () => body }; } });
      H.setPortal(fake(200, '<HTML><BODY>Success</BODY></HTML>')); assert.equal(await H.captive(), false);
      assert.equal(await H.captive(), false); assert.equal(calls.length, 1, 'one check per 15 seconds');
      H.setPortal(fake(302, '')); assert.equal(await H.captive(), true, 'a redirect is a sign-in page');
      H.setPortal({ url: 'x', fetch: async () => { throw new Error('offline'); } }); assert.equal(await H.captive(), false, 'offline is not a sign-in page');
      H.setPortal(fake(200, '<html>Hotel Wi-Fi</html>'));
      const ev = {}, loaded = [], wc = { isDestroyed: () => false, on: (n, f) => { ev[n] = f; }, removeListener: () => {}, loadURL: async u => { loaded.push(u); } };
      H.afterFailure(wc, -105, () => true); await new Promise(r => setTimeout(r, 10));
      assert.deepEqual(loaded, ['http://portal.test/check']); assert.ok(H.inPortal(wc));
      assert.equal(H.beforeRequest(A, { resourceType: 'mainFrame', url: 'http://hotel.example/login', webContents: wc }), null, 'no upgrade while signing in');
      H.setPortal(fake(200, 'Success')); ev['did-finish-load'](); await new Promise(r => setTimeout(r, 10));
      assert.ok(!H.inPortal(wc), 'signed in: upgrades come back');
      const wc2 = { ...wc, loadURL: async u => loaded.push('again ' + u) }; H.setPortal(fake(302, '')); H.afterFailure(wc2, -3, () => true); H.afterFailure(wc2, -501, () => true);
      await new Promise(r => setTimeout(r, 10)); assert.equal(loaded.length, 1, 'only connection and certificate errors');
      H.setPortal(null);
    }
    profiles.ofWebContents = realOf;
    console.log('wave 3 guard self-check ok · settings, secure DNS, per-site seeds, banner counts, HTTPS-only links, k-anonymity breach checks and stored booleans');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
})();
