// Clear browsing data: history, cookies and site storage, cache; of the sender's whole profile (17.9).
// Settings page only, confirmed there. OWNER: SAFETY builder; per profile since pass 4.5. Contract: ARCHITECTURE.md 14.5.
const spaces = require('./spaces');

/**
 * Validates a privacy:clear payload against one profile's space ids.
 * @returns {{history:boolean, cookies:boolean, cache:boolean, names:string[], all:boolean}|null}
 */
function parse({ history = false, cookies = false, cache = false, downloads = false, spaces: which, confirmed } = {}, ids = spaces.NAMES) {
  if (confirmed !== true || ![history, cookies, cache, downloads].every(v => typeof v === 'boolean') || !(history || cookies || cache || downloads)) return null;
  if (which === 'all') return { history, cookies, cache, ...(downloads ? { downloads } : {}), names: [...ids], all: true };
  if (!Array.isArray(which) || !which.length || which.length > ids.length || !which.every(n => typeof n === 'string' && ids.includes(n))) return null;
  return { history, cookies, cache, ...(downloads ? { downloads } : {}), names: [...new Set(which)], all: false };
}

/** IPC (settings): privacy:clear, on the sender's profile: its history, its spaces' sessions. */
function register(ctx) {
  ctx.handle('privacy:clear', async (p, { profile } = {}) => {
    const sp = spaces.of(profile), r = parse(p, sp.ids());
    if (!r) return { ok: false, error: 'bad-input', message: 'choose what to clear, then confirm' };
    if (r.history) {
      // Commit the profile's main history file first. On refusal, change
      // nothing else and let Settings explain why the visits are still there.
      if (require('./history').of(profile).clear({}) === false)
        return { ok:false, error:'write', message:'Could not clear history · check saved data and try again' };
      ctx.historyChanged?.(profile, true);
      // 155: the other places that keep visited addresses or page text go with it
      const nav = require('./nav-extras');
      if (nav.of.has(profile.id)) nav.of(profile).clearClosed();
      require('./resume').of(profile).clear(); require('./archived-tabs').of(profile).clear(); await require('./recall').of(profile).clear();
      require('./highlights').of(profile).clear(); // §179
    }
    if (r.downloads) require('./downloads').of(profile).clear();
    if (r.history || r.cookies) require('./backup').clearImports(profile); // a pre-import snapshot copies both
    for (const ses of new Set(r.names.map(name => sp.sessionFor(name)))) {
      if (r.cookies) { await ses.clearStorageData(); await ses.clearAuthCache(); require('./streaming').forget(ses); } // every storage type, and the client-hint opt-ins (30)
      if (r.cache) await ses.clearCache();
    }
    return { ok: true, cleared: { history: r.history, cookies: r.cookies, cache: r.cache, ...(r.downloads ? { downloads: true } : {}) }, spaces: r.names };
  }, 'settings');
}

/** Only the current page's session and origin; no cookie values cross into a renderer. */
async function siteData(wc, origin) {
  const cookies = await wc.session.cookies.get({ url: origin });
  let bytes = null;
  if (!wc.debugger.isAttached()) {
    let attached = false, timer;
    try {
      wc.debugger.attach('1.3'); attached = true;
      const r = await Promise.race([wc.debugger.sendCommand('Storage.getUsageAndQuota', { origin }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('quota timeout')), 1500); })]);
      bytes = r.usage;
    } catch {} finally { clearTimeout(timer); if (attached && wc.debugger.isAttached()) wc.debugger.detach(); }
  }
  const cookieBytes = cookies.reduce((n, c) => n + Buffer.byteLength(c.name + c.value), 0);
  return { cookies: cookies.length, bytes: bytes == null ? null : bytes + cookieBytes };
}
async function clearSite(ses, origin) {
  if (!/^https?:$/.test(new URL(origin).protocol)) throw new Error('not a web origin');
  await ses.clearData({ origins: [origin], dataTypes: ['cookies', 'cache', 'fileSystems', 'indexedDB', 'localStorage', 'serviceWorkers', 'webSQL', 'backgroundFetch'] });
  require('./streaming').forget(ses);
}

module.exports = { register, parse, siteData, clearSite };

// `node privacy.js`: assert-based self-check of the payload rules and the clearing calls (fake sessions, no Electron).
if (require.main === module) {
  const assert = require('node:assert');
  assert.deepStrictEqual(parse({ history: true, spaces: 'all', confirmed: true }).names, ['home', 'work', 'personal', 'studio']);
  assert.deepStrictEqual(parse({ cookies: true, spaces: ['work', 'work'], confirmed: true }).names, ['work']);
  assert.deepStrictEqual(parse({ cookies: true, spaces: ['s1234567'], confirmed: true }, ['home', 's1234567']).names, ['s1234567']);
  for (const p of [{ history: true, spaces: 'all' }, { history: true, spaces: 'all', confirmed: 'yes' }, { spaces: 'all', confirmed: true },
    { history: 1, spaces: 'all', confirmed: true }, { history: true, spaces: [], confirmed: true }, { history: true, spaces: ['nope'], confirmed: true },
    { history: true, spaces: 'work', confirmed: true }, { history: true, confirmed: true }, {}]) assert.strictEqual(parse(p), null, JSON.stringify(p));
  assert.strictEqual(parse({ cookies: true, spaces: ['work'], confirmed: true }, ['home']), null, 'another profile\'s space');
  const calls = [], h = {};
  const fake = name => ({ clearStorageData: async () => calls.push(name + ':storage'), clearAuthCache: async () => calls.push(name + ':auth'),
    clearCache: async () => calls.push(name + ':cache') });
  const A = { id: 'a' }, B = { id: 'b' };
  require('./streaming').forget = () => calls.push('hints:forget'); // pass Streaming (30): the client-hint opt-ins go with site data
  spaces.of = P => ({ ids: () => (P === A ? ['home', 'work', 'personal', 'studio'] : ['home']), sessionFor: n => fake(P.id + '/' + n) });
  require('./history').of = P => ({ clear: o => calls.push(P.id + ' history:' + JSON.stringify(o)) });
  for (const name of ['resume', 'archived-tabs', 'recall']) require('./' + name).of = P => ({ clear: () => { calls.push(P.id + ' ' + name); } });
  require('./backup').clearImports = P => calls.push(P.id + ' imports');
  register({ handle: (ch, fn, from) => { assert.strictEqual(from, 'settings'); h[ch] = fn; } });
  (async () => {
    const nav = require('./nav-extras');
    const close = (P, i) => nav.onClosed({ url:'https://closed.invalid/'+i, space:'home', at:i }, P);
    const old = close(A,0), other = close(B,1);
    for (let i=1;i<=30;i++) close(A,i); // the old token is no longer in the stack
    assert(!nav.of(A).closed.includes(old));
    assert.equal((await h['privacy:clear']({history:true,spaces:'all'},{profile:A})).error,'bad-input');
    assert(!old.lifetime.cleared && nav.of(A).closed.length);
    assert.deepStrictEqual(await h['privacy:clear']({ history: true, cookies: true, spaces: ['work'], confirmed: true }, { profile: A }),
      { ok: true, cleared: { history: true, cookies: true, cache: false }, spaces: ['work'] });
    assert.deepStrictEqual(calls.splice(0), ['a history:{}', 'a resume', 'a archived-tabs', 'a recall', 'a imports', 'a/work:storage', 'a/work:auth', 'hints:forget']);
    assert.equal(nav.of(A).closed.length,0);
    assert(old.lifetime.cleared && !other.lifetime.cleared);
    const fresh = close(A,31); assert(!fresh.lifetime.cleared);
    await h['privacy:clear']({ history: true, cache: true, spaces: 'all', confirmed: true }, { profile: A });
    assert(fresh.lifetime.cleared && !other.lifetime.cleared);
    assert.deepStrictEqual(calls.splice(0), ['a history:{}', 'a resume', 'a archived-tabs', 'a recall', 'a imports', 'a/home:cache', 'a/work:cache', 'a/personal:cache', 'a/studio:cache']);
    await h['privacy:clear']({ cookies: true, spaces: 'all', confirmed: true }, { profile: B });
    assert.deepEqual(nav.of(B).closed,[other]);
    assert.deepStrictEqual(calls.splice(0), ['b imports', 'b/home:storage', 'b/home:auth', 'hints:forget'], 'only B\'s own spaces');
    assert.strictEqual((await h['privacy:clear']({ cookies: true, spaces: 'all' }, { profile: A })).error, 'bad-input');
    assert.deepStrictEqual(calls, []);
    console.log('privacy self-check ok');
  })().catch(e => { console.error(e); process.exit(1); });
}
