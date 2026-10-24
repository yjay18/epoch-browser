// Clear browsing data: history, cookies and site storage, cache; per space or all. Settings page only, confirmed there.
// OWNER: SAFETY builder. Contract: ARCHITECTURE.md 14.5.
const spaces = require('./spaces');

/** Validates a privacy:clear payload. @returns {{history:boolean, cookies:boolean, cache:boolean, names:string[], all:boolean}|null} */
function parse({ history = false, cookies = false, cache = false, spaces: which, confirmed } = {}) {
  if (confirmed !== true || ![history, cookies, cache].every(v => typeof v === 'boolean') || !(history || cookies || cache)) return null;
  if (which === 'all') return { history, cookies, cache, names: [...spaces.NAMES], all: true };
  if (!Array.isArray(which) || !which.length || which.length > spaces.NAMES.length || !which.every(spaces.isSpace)) return null;
  return { history, cookies, cache, names: [...new Set(which)], all: false };
}

/** IPC (settings): privacy:clear. */
function register(ctx) {
  ctx.handle('privacy:clear', async p => {
    const r = parse(p);
    if (!r) return { ok: false, error: 'bad-input', message: 'choose what to clear, then confirm' };
    if (r.history) require('./history').clear(r.all ? {} : { spaces: r.names }); // all: also entries of spaces that no longer exist
    for (const name of r.names) {
      const ses = spaces.sessionFor(name);
      if (r.cookies) { await ses.clearStorageData(); await ses.clearAuthCache(); } // every storage type
      if (r.cache) await ses.clearCache();
    }
    return { ok: true, cleared: { history: r.history, cookies: r.cookies, cache: r.cache }, spaces: r.names };
  }, 'settings');
}

module.exports = { register, parse };

// `node privacy.js`: assert-based self-check of the payload rules and the clearing calls (fake sessions, no Electron).
if (require.main === module) {
  const assert = require('node:assert');
  assert.deepStrictEqual(parse({ history: true, spaces: 'all', confirmed: true }).names, ['home', 'work', 'personal', 'studio']);
  assert.deepStrictEqual(parse({ cookies: true, spaces: ['work', 'work'], confirmed: true }).names, ['work']);
  for (const p of [{ history: true, spaces: 'all' }, { history: true, spaces: 'all', confirmed: 'yes' }, { spaces: 'all', confirmed: true },
    { history: 1, spaces: 'all', confirmed: true }, { history: true, spaces: [], confirmed: true }, { history: true, spaces: ['nope'], confirmed: true },
    { history: true, spaces: 'work', confirmed: true }, { history: true, confirmed: true }, {}]) assert.strictEqual(parse(p), null, JSON.stringify(p));
  const calls = [], h = {};
  const fake = name => ({ clearStorageData: async () => calls.push(name + ':storage'), clearAuthCache: async () => calls.push(name + ':auth'),
    clearCache: async () => calls.push(name + ':cache') });
  spaces.sessionFor = fake;
  require('./history').clear = o => calls.push('history:' + JSON.stringify(o));
  register({ handle: (ch, fn, from) => { assert.strictEqual(from, 'settings'); h[ch] = fn; } });
  (async () => {
    assert.deepStrictEqual(await h['privacy:clear']({ history: true, cookies: true, spaces: ['work'], confirmed: true }),
      { ok: true, cleared: { history: true, cookies: true, cache: false }, spaces: ['work'] });
    assert.deepStrictEqual(calls.splice(0), ['history:{"spaces":["work"]}', 'work:storage', 'work:auth']);
    await h['privacy:clear']({ history: true, cache: true, spaces: 'all', confirmed: true });
    assert.deepStrictEqual(calls.splice(0), ['history:{}', 'home:cache', 'work:cache', 'personal:cache', 'studio:cache']);
    assert.strictEqual((await h['privacy:clear']({ cookies: true, spaces: 'all' })).error, 'bad-input');
    assert.deepStrictEqual(calls, []);
    console.log('privacy self-check ok');
  })().catch(e => { console.error(e); process.exit(1); });
}
