// Tracker/ad blocking from the bundled data/blocklist.txt (no network fetch). First-party requests are never blocked.
// OWNER: SAFETY builder. Contract: ARCHITECTURE.md 14.5. The only module allowed to use ses.webRequest.
const fs = require('node:fs');
const P = require('./paths');
const { siteOf } = require('./agent'); // pure

/** Parse the list file: one lower-case domain per line, '#' comments and blank lines ignored. @returns {Set<string>} */
function parseList(text) {
  const set = new Set();
  for (const raw of String(text).split('\n')) {
    const d = raw.replace(/#.*/, '').trim().toLowerCase();
    if (d) set.add(d);
  }
  return set;
}

/**
 * Pure: should a request to reqUrl, made by a page at topUrl, be blocked?
 * False when disabled, when the top site is an exception, or when the request is first-party; true when the request
 * host or any parent domain with at least 2 labels is listed.
 * @param {string} reqUrl @param {string} topUrl
 * @param {{list: Set<string>, enabled: boolean, exceptions: string[]}} opts
 */
function shouldBlock(reqUrl, topUrl, { list, enabled, exceptions = [] } = {}) {
  if (!enabled || !list || !list.size) return false;
  let host;
  try { host = new URL(reqUrl).hostname.toLowerCase().replace(/\.$/, ''); } catch { return false; }
  const top = siteOf(topUrl);
  if (top && exceptions.includes(top)) return false;
  const req = siteOf(String(reqUrl).replace(/^ws(s?):/i, 'http$1:')); // siteOf knows only http(s)
  if (!req || req === top) return false;
  const labels = host.split('.');
  for (let i = 0; i <= labels.length - 2; i++) if (list.has(labels.slice(i).join('.'))) return true;
  return false;
}

const cfgs = new Map(); // profile id -> its 'blocker' setting (read once, refreshed on change: requests are many)
const cfgOf = Pr => {
  const settings = require('./settings-store'), k = Pr ? Pr.id : '';
  if (!cfgs.has(k)) cfgs.set(k, Pr ? settings.of(Pr).get('blocker') : settings.get('blocker'));
  return cfgs.get(k);
};
/** pass D1 (25.8): TabState.blocking for an http(s) page of P: false when blocking is off or its site is an exception. Cheap. */
function blockingFor(Pr, url) {
  const site = siteOf(url), c = cfgOf(Pr);
  return !!c.enabled && !(site && c.exceptions.includes(site));
}
/** pass D1 (25.8): cosmetic filtering per tab (tabs onWebContents). ADBLOCK builds it; the domain list has none. */
function watch(_Pr, _tabId, _wc) {}

/** Session hook (webRequest.onBeforeRequest, each session with its own profile's settings), IPC (shell): blocker:toggle-site. */
function register(ctx) {
  const settings = require('./settings-store'), tabs = require('./tabs'), spaces = require('./spaces');
  let list = new Set();
  try { list = parseList(fs.readFileSync(P.BLOCKLIST_FILE, 'utf8')); }
  catch (e) { process.stderr.write(`blocklist not loaded: ${e.code || 'error'}\n`); }
  if (settings.onAnyChange) settings.onAnyChange((Pr, key) => { if (key === 'blocker') { cfgs.delete(Pr.id); const m = tabs.of(Pr); if (m) m.refresh(); } });

  spaces.onSession((ses, _space, Pr) => ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, cb) => {
    if (d.resourceType === 'mainFrame') return cb({});
    let top = '';
    try { top = d.webContents && !d.webContents.isDestroyed() ? d.webContents.getURL() : ''; } catch {}
    const cfg = cfgOf(Pr);
    if (shouldBlock(d.url, top || d.referrer || '', { list, enabled: cfg.enabled, exceptions: cfg.exceptions })) {
      if (d.webContentsId != null) tabs.noteBlocked(d.webContentsId);
      return cb({ cancel: true });
    }
    cb({});
  }));

  // Flip blocking for the active tab's site (an exception means nothing is blocked there), then reload it.
  ctx.handle('blocker:toggle-site', (_p, { profile } = {}) => {
    const m = profile ? tabs.of(profile) : tabs, store = profile ? settings.of(profile) : settings;
    const id = m ? m.activeId() : null, wc = id == null ? null : m.wcOf(id);
    const site = siteOf(wc ? wc.getURL() : '');
    if (!site) return { ok: false, error: 'no-page', message: 'open a web page first' };
    const cur = store.get('blocker'), excepted = cur.exceptions.includes(site);
    // with blocking off everywhere, a per-site flip would change nothing anyone can see: say so instead
    if (!cur.enabled) return { ok: false, error: 'blocking-off', message: 'blocking is off in settings' };
    const exceptions = excepted ? cur.exceptions.filter(s => s !== site) : [...cur.exceptions, site];
    const r = store.set('blocker', { ...cur, exceptions });
    if (!r.ok) return r;
    cfgs.delete(profile ? profile.id : '');
    const cfg = store.get('blocker');
    m.reload(id);
    return { ok: true, site, blocking: cfg.enabled && excepted };
  });
  // pass D1 (25.8): the filter lists' state and a manual update; stubs over the domain list until ADBLOCK lands
  ctx.handle('blocker:status', () => ({ ok: true, source: 'domains', updatedAt: null, nextCheck: null, rules: list.size,
    lists: [{ id: 'dot-domains', name: 'Dot tracker list', rules: list.size }] }), ['shell', 'settings']);
  ctx.handle('blocker:update', () => ({ ok: false, error: 'internal', message: 'filter list updates are coming in pass D1' }), 'settings');
}

module.exports = { shouldBlock, parseList, register, blockingFor, watch };

// `node blocker.js`: assert-based self-check (no Electron).
if (require.main === module) {
  const assert = require('node:assert');
  const list = parseList(fs.readFileSync(P.BLOCKLIST_FILE, 'utf8'));
  const on = { list, enabled: true, exceptions: [] };
  const top = 'https://news.example.org/story';

  // the bundled list: a few hundred well-formed, lower-case domains, no duplicates
  const lines = fs.readFileSync(P.BLOCKLIST_FILE, 'utf8').split('\n').map(l => l.replace(/#.*/, '').trim()).filter(Boolean);
  assert.strictEqual(lines.length, list.size, 'duplicate domains in blocklist.txt');
  assert.ok(list.size >= 200 && list.size <= 1000, `list size ${list.size}`);
  for (const d of list) assert.ok(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d), `bad line: ${d}`);
  assert.deepStrictEqual([...parseList('# c\n\n  Ads.Example.COM  # note\nx.test\n')], ['ads.example.com', 'x.test']);

  // listed hosts and their subdomains are blocked from a third-party page, over http(s) and ws(s)
  for (const u of ['https://www.google-analytics.com/g/collect', 'https://stats.g.doubleclick.net/x', 'http://doubleclick.net/',
    'https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'https://static.hotjar.com/c/hotjar.js', 'wss://ws.hotjar.com/api',
    'https://bat.bing.com/bat.js', 'https://snap.licdn.com/li.lms-analytics/insight.min.js', 'https://DOUBLECLICK.NET./x']) {
    assert.strictEqual(shouldBlock(u, top, on), true, u);
  }
  // never: the platforms, CDNs, logins, payments and captchas next to listed hosts (no parent-domain or label leaks)
  for (const h of ['google.com', 'www.google.com', 'accounts.google.com', 'apis.google.com', 'gstatic.com', 'fonts.googleapis.com',
    'imasdk.googleapis.com', 'youtube.com', 'i.ytimg.com', 'facebook.com', 'connect.facebook.net', 'static.xx.fbcdn.net',
    'appleid.apple.com', 'login.microsoftonline.com', 'bing.com', 'www.bing.com', 'github.com', 'avatars.githubusercontent.com',
    'cdnjs.cloudflare.com', 'challenges.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com', 'a248.e.akamai.net', 'x.akamaized.net',
    'foo.fastly.net', 'd1.cloudfront.net', 's3.amazonaws.com', 'js.stripe.com', 'm.stripe.network', 'www.paypal.com',
    'www.paypalobjects.com', 'assets.braintreegateway.com', 'checkoutshopper-live.adyen.com', 'x.klarnacdn.net', 'dev-1.okta.com',
    'tenant.auth0.com', 'www.recaptcha.net', 'js.hcaptcha.com', 'twitter.com', 'x.com', 'abs.twimg.com', 'www.linkedin.com',
    'static.licdn.com', 'www.pinterest.com', 'www.reddit.com', 'www.redditstatic.com', 'i0.wp.com', 'wordpress.com',
    'cdn.shopify.com', 'www.amazon.com', 'm.media-amazon.com', 's.yimg.com', 'www.yahoo.com', 'www.baidu.com', 'yandex.ru',
    'mail.ru', 'www.tiktok.com', 'www.snapchat.com', 'js.hsforms.net', 'app-ab12.marketo.com', 'go.pardot.com', 'unity3d.com',
    'cdn.optimizely.com', 'tags.tiqcdn.com', 'assets.adobedtm.com', 'cdn.segment.io.example', 'news.example.org']) {
    assert.strictEqual(shouldBlock(`https://${h}/x.js`, top, on), false, h);
  }
  // first-party is never blocked: a listed company's own site, and a tracker subdomain of the page's own site
  assert.strictEqual(shouldBlock('https://www.google-analytics.com/x', 'https://analytics.google-analytics.com/', on), false);
  assert.strictEqual(shouldBlock('https://pixel.wp.com/g.gif', 'https://wordpress.wp.com/post', on), false);
  assert.strictEqual(shouldBlock('https://pixel.wp.com/g.gif', 'https://blog.example.com/', on), true);
  // off, excepted top site, unknown top (blocked: a listed host is never first-party to nothing), junk input
  assert.strictEqual(shouldBlock('https://doubleclick.net/', top, { ...on, enabled: false }), false);
  assert.strictEqual(shouldBlock('https://doubleclick.net/', top, { ...on, exceptions: ['example.org'] }), false);
  assert.strictEqual(shouldBlock('https://doubleclick.net/', 'https://other.example.net/', { ...on, exceptions: ['example.org'] }), true);
  assert.strictEqual(shouldBlock('https://doubleclick.net/', '', on), true);
  assert.strictEqual(shouldBlock('not a url', top, on), false);
  assert.strictEqual(shouldBlock('https://doubleclick.net/', top, { list: new Set(), enabled: true }), false);
  assert.strictEqual(shouldBlock('https://doubleclick.net/', top), false);
  assert.strictEqual(shouldBlock('http://127.0.0.1:8080/x', top, on), false);

  // toggle-site with fake settings and tabs (no Electron): adds, then removes the exception, reloads each time
  const settings = require('./settings-store'), tabs = require('./tabs'), spaces = require('./spaces');
  let stored = { enabled: true, exceptions: [] }, reloads = 0, url = 'https://www.example.co.uk/a';
  Object.assign(settings, { get: () => JSON.parse(JSON.stringify(stored)), set: (k, v) => { stored = v; return { ok: true, value: v }; }, onChange: () => () => {} });
  Object.assign(tabs, { activeId: () => 1, wcOf: () => ({ getURL: () => url }), reload: () => { reloads++; return true; } });
  spaces.onSession = () => {};
  const h = {};
  register({ handle: (ch, fn) => { h[ch] = fn; } });
  assert.deepStrictEqual(h['blocker:toggle-site']({}), { ok: true, site: 'example.co.uk', blocking: false });
  assert.deepStrictEqual(stored.exceptions, ['example.co.uk']);
  assert.deepStrictEqual(h['blocker:toggle-site']({}), { ok: true, site: 'example.co.uk', blocking: true });
  assert.deepStrictEqual(stored.exceptions, []);
  assert.strictEqual(reloads, 2);
  url = 'file:///x/road.html';
  assert.strictEqual(h['blocker:toggle-site']({}).error, 'no-page');
  url = 'https://www.example.co.uk/a'; stored = { enabled: false, exceptions: [] };
  assert.deepStrictEqual(h['blocker:toggle-site']({}), { ok: false, error: 'blocking-off', message: 'blocking is off in settings' });
  assert.deepStrictEqual(stored.exceptions, []); assert.strictEqual(reloads, 2, 'nothing flipped, nothing reloaded');
  // pass D1: TabState.blocking (no profile: the deprecated module-level settings)
  stored = { enabled: true, exceptions: ['example.co.uk'] }; cfgs.clear();
  assert.deepStrictEqual([blockingFor(null, 'https://www.example.co.uk/a'), blockingFor(null, 'https://other.test/')], [false, true]);
  stored = { enabled: false, exceptions: [] }; cfgs.clear();
  assert.strictEqual(blockingFor(null, 'https://other.test/'), false);
  assert.strictEqual(h['blocker:status']({}).ok, true);
  console.log(`blocker self-check ok (${list.size} domains)`);
}
