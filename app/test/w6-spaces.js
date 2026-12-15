// Offline cookie/store migration and fake-clock sleep checks. Every file lives in a temporary profile.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const merge = require('../space-merge'), sleep = require('../space-sleep'), history = require('../history');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w6-spaces-'));
const P = { id: 'abcd1234', dir: path.join(root, 'Profiles', 'abcd1234') };
fs.mkdirSync(P.dir, { recursive: true });
const cookie = (name, value, extra = {}) => ({ name, value, domain: 'example.test', path: '/', hostOnly: true, secure: true, httpOnly: true, sameSite: 'lax', ...extra });
function jar(list = []) {
  const values = list.map(c => ({ ...c })), sets = [];
  return { values, sets, cookies: { get: async () => values.map(c => ({ ...c })), set: async d => {
    sets.push(d); values.push(cookie(d.name, d.value, { ...d, domain: d.domain || new URL(d.url).hostname, hostOnly: !d.domain }));
  }, flushStore: async () => {} } };
}
async function cookies() {
  const target = jar([cookie('conflict', 'home')]), source = jar([cookie('conflict', 'work'), cookie('host', 'h'),
    cookie('domain', 'd', { domain: '.example.test', hostOnly: false, sameSite: 'no_restriction', expirationDate: 2000 }),
    cookie('expired', 'gone', { expirationDate: 999 }), cookie('path', 'p', { path: '/account' })]);
  assert.equal(await merge.mergeCookies(target, [source], { now: 1000 }), 3);
  assert.equal(merge.cookieDetails(cookie('ipv6', 'v', { domain: '[::1]' }), 1000).url, 'https://[::1]/');
  assert.equal(Object.hasOwn(merge.cookieDetails(cookie('ipv6', 'v', { domain: '[::1]' }), 1000), 'domain'), false);
  assert.equal(target.values.find(c => c.name === 'conflict').value, 'home');
  const host = target.sets.find(c => c.name === 'host'), domain = target.sets.find(c => c.name === 'domain');
  assert.equal(Object.hasOwn(host, 'domain'), false); assert.equal(host.secure, true); assert.equal(host.httpOnly, true); assert.equal(host.sameSite, 'lax');
  assert.equal(domain.domain, '.example.test'); assert.equal(domain.expirationDate, 2000); assert.equal(domain.sameSite, 'no_restriction');
  assert.equal(target.sets.some(c => c.name === 'expired'), false);
  assert.equal(await merge.mergeCookies(target, [source], { now: 1000 }), 0, 'partial runs are idempotent');
  await assert.rejects(merge.mergeCookies(jar(), [source], { now: 1000, cap: 1 }), /limit/);
  const shared = jar(), jars = new Map(), home = merge.legacyPartition(P, 'home'); jars.set(home, shared);
  for (const [name, c] of [[`p-${P.id}-work`, 'work'], [`panel-${P.id}-mail`, 'panel'], [`site-app-${P.id}-` + 'a'.repeat(32), 'app']]) {
    fs.mkdirSync(path.join(root, 'Partitions', name), { recursive: true }); jars.set('persist:' + name, jar([cookie(c, 'kept')]));
  }
  for (const name of ['p-bcde2345-work', 'panel-bcde2345-mail', `p-${P.id}-bad!`]) fs.mkdirSync(path.join(root, 'Partitions', name));
  fs.symlinkSync(path.join(root, 'Partitions', `p-${P.id}-work`), path.join(root, 'Partitions', `p-${P.id}-link`));
  assert.equal(merge.partitions(P, root).length, 3, 'foreign profiles and symlinks are excluded');
  let fail = true, reads = 0, histories = 0;
  const opts = { root, fromPartition: p => { reads++; assert.ok(jars.has(p)); return jars.get(p); }, history: () => { histories++; if (fail) throw Error('crash'); } };
  await assert.rejects(merge.run(P, opts), /crash/); assert.equal(fs.existsSync(path.join(P.dir, merge.FILE)), false);
  fail = false; assert.equal((await merge.run(P, opts)).state, 'merged'); assert.equal(shared.sets.length, 3);
  const before = reads; assert.equal((await merge.run(P, opts)).state, 'done'); assert.equal(reads, before); assert.equal(histories, 2);
  assert.equal(fs.statSync(path.join(P.dir, merge.FILE)).mode & 0o777, 0o600);
  assert.equal(merge.partitions(P, root).length, 3, 'old partitions remain');
  assert.equal((await merge.run({ incognito: true })).state, 'private');
  const retry = { ...P, dir: path.join(root, 'Profiles', 'retry') }; fs.mkdirSync(retry.dir);
  const broken = jar(); broken.cookies.flushStore = async () => { throw Error('flush failed'); };
  await assert.rejects(merge.run(retry, { root, fromPartition: p => p === home ? broken : jars.get(p), history() {} }), /flush failed/);
  assert.equal(fs.existsSync(path.join(retry.dir, merge.FILE)), false);
}
function histories() {
  const file = path.join(P.dir, 'history.json'), now = Date.now();
  fs.writeFileSync(file, JSON.stringify({ v: 1, entries: [
    { url: 'https://example.test/', title: 'A useful title', last: now - 100, count: 2, space: 'work', f: 2 },
    { url: 'https://example.test/', title: 'example.test', last: now, count: 3, space: 'home', f: 3 },
    { url: 'https://other.test/', title: 'Other', last: now - 50, count: 1, space: 'studio' }
  ] }));
  let h = history.create({ userData: P.dir }); h.mergeSpaces();
  assert.equal(h._entries.size, 2); assert.equal(h.search('useful', { space: 'studio' })[0].count, 5);
  assert.equal(h.search('useful')[0].last, now); assert.equal(h.titleOf('home', 'https://example.test/'), 'A useful title');
  assert.ok(h.suggest('example', { space: 'studio' }).some(x => x.url === 'https://example.test/'));
  h.dispose(); h = history.create({ userData: P.dir }); h.mergeSpaces(); assert.equal(h.search('useful')[0].count, 5);
  h.add({ space: 'studio', tabId: 1, url: 'https://example.test/', title: 'New title' });
  assert.equal(h.search('New title', { space: 'home' })[0].count, 6);
  h.clear({ spaces: ['home'] }); assert.equal(h.search('').length, 0); h.dispose();
}
async function sleeping() {
  let now = 0, seq = 0, space = 'home'; const timers = new Map(), calls = [], wc = { isDestroyed: () => false, isDevToolsOpened: () => false };
  const rows = [{ id: 1, space: 'home', wc }, { id: 2, space: 'work', wc }], downloads = new WeakMap(), controlled = new Set();
  const m = { currentSpace: () => space, resourceTabs: () => rows, discard: async (id, safe) => { if (safe()) calls.push(id); return true; } };
  const s = sleep.create(m, { later: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: now + ms }); return id; }, cancel: id => timers.delete(id), controlled: () => controlled, downloads, dirty: async () => false });
  const tick = async ms => { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); await t.fn(); } };
  space = 'work'; s.changed(); await tick(59999); assert.deepEqual(calls, []);
  space = 'home'; s.changed(); await tick(1); assert.deepEqual(calls, [], 'return cancels the sleep');
  space = 'work'; s.changed(); await tick(60000); assert.deepEqual(calls, [1]);
  for (const flag of ['visible', 'pinned', 'split', 'audible', 'mediaPlaying', 'video', 'pip', 'ownerTyping', 'gated', 'lazy', 'sleeping', 'isHome', 'internal', 'loading']) {
    assert.equal(sleep.eligible({ ...rows[0], [flag]: true }, controlled, downloads), false, flag);
  }
  assert.equal(sleep.eligible({ ...rows[0], wc: { ...wc, isDevToolsOpened: () => true } }, controlled), false);
  controlled.add(1); assert.equal(sleep.eligible(rows[0], controlled), false); controlled.clear();
  downloads.set(wc, new Set([{}])); assert.equal(sleep.eligible(rows[0], controlled, downloads), false); downloads.delete(wc);
  rows[0].audible = true; space = 'home'; s.changed(); space = 'work'; s.changed(); await tick(60000); assert.deepEqual(calls, [1], 'audible tabs stay awake');
  rows[0].audible = false; space = 'home'; s.changed(); space = 'work'; s.changed(); s.dispose(); await tick(60000); assert.deepEqual(calls, [1]);
  let release, callback; space = 'home'; const lateCalls = [];
  const late = sleep.create({ ...m, discard: async id => { lateCalls.push(id); } }, { later: fn => { callback = fn; return ++seq; }, cancel() {}, controlled: () => new Set(),
    dirty: () => new Promise(resolve => { release = resolve; }) });
  space = 'work'; late.changed(); const work = callback();
  space = 'home'; late.changed(); space = 'work'; late.changed(); release(false); await work;
  assert.deepEqual(lateCalls, [], 'a stale form probe cannot bypass the new grace period'); late.dispose();

}
async function forms() {
  const vm = require('node:vm'), dirty = controls => vm.runInNewContext(`(${sleep.formDirty})()`, { document: { querySelectorAll: () => controls } });
  assert.equal(dirty([{ tagName: 'INPUT', type: 'text', value: 'draft', defaultValue: '' }]), true);
  assert.equal(dirty([{ tagName: 'TEXTAREA', value: 'draft', defaultValue: 'draft' }]), false);
  assert.equal(dirty([{ tagName: 'INPUT', type: 'checkbox', checked: true, defaultChecked: false }]), true);
  assert.equal(dirty([{ tagName: 'SELECT', options: [{ selected: false, defaultSelected: false }, { selected: true, defaultSelected: false }] }]), true);
  assert.equal(dirty([{ tagName: 'SELECT', options: [{ selected: true, defaultSelected: false }] }]), false, 'a pristine single select has an implicit first option');
  assert.equal(dirty([{ tagName: 'DIV', isContentEditable: true, textContent: 'Unsaved' }]), true);
  assert.equal(dirty([{ tagName: 'INPUT', type: 'file', files: [{}] }]), true);
  assert.equal(dirty([{ tagName: 'INPUT', type: 'hidden', value: 'token', defaultValue: '' }]), false);
  const frame = { executeJavaScript: async () => true }, mainFrame = { framesInSubtree: [] }; mainFrame.framesInSubtree = [mainFrame, frame];
  assert.equal(await sleep.unsaved({ mainFrame, executeJavaScriptInIsolatedWorld: async () => false }), true, 'a dirty child frame protects the tab');
  assert.equal(await sleep.unsaved({ executeJavaScriptInIsolatedWorld: async () => { throw Error('unavailable'); } }), true);
}
async function sessions() {
  const Module = require('node:module'), load = Module._load, jars = new Map(), spaces = require('../spaces'); let hooks = 0;
  Module._load = function (name, ...args) { return name === 'electron' ? { session: { fromPartition: p => { if (!jars.has(p)) jars.set(p, jar()); return jars.get(p); } } } : load.call(this, name, ...args); };
  try {
    const sp = spaces.of(P), id = sp.create('Work'); spaces.onSession((_s, name, p) => { if (p === P) { assert.equal(name, 'home'); hooks++; } });
    assert.equal(sp.sessionFor('home'), sp.sessionFor(id)); assert.equal(hooks, 1); assert.equal(sp.partitionOf(id), `persist:p-${P.id}-home`);
    const other = { id: 'bcde2345', dir: path.join(root, 'Profiles', 'bcde2345') }; fs.mkdirSync(other.dir);
    assert.notEqual(sp.sessionFor(id), spaces.of(other).sessionFor('home'));
    const gone = spaces.forget(P); for (const part of merge.partitions(P, root)) assert.ok(gone.partitions.includes('Partitions/' + part.slice(8)));
    assert.equal(gone.partitions.some(p => p.includes('bcde2345')), false);
  } finally { Module._load = load; }
}
(async () => { try { await cookies(); histories(); await sleeping(); await forms(); await sessions(); console.log('w6 spaces self-check ok'); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
