// Per-profile encrypted replay frames. Nothing, including an index, is written for incognito.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { writePrivate } = require('./store');
const RETENTIONS = { off: 0, '1h': 3600e3, '1d': 86400e3, '7d': 7 * 86400e3 };
const RUN_CAP = 40 * 1024 * 1024, TOTAL_CAP = 200 * 1024 * 1024, MAX_FRAMES = 7200;
const ID = /^\d{13}-[a-f0-9-]{36}$/;
const stores = new Map(), recorders = new Set();
// A return path belongs to the in-memory reply (or command receipt). Never
// serialize recording IDs into conversation history or a model request.
const byResult = new WeakMap();
async function associate(P, result, ghost) {
  const store = P && !P.incognito && stores.get(P.id);
  if (!store || !result) return;
  const id = await ghost.replayId?.();
  if (!id || !store.active(id)) return;
  let link = byResult.get(result);
  if (!link) byResult.set(result, link = { store, ids: new Set() });
  if (link.store === store) link.ids.add(id);
}
function recordings(result, P) {
  const link = byResult.get(result);
  if (!link || (P && (P.incognito || stores.get(P.id) !== link.store))) return [];
  return [...link.ids].filter(link.store.recorded);
}
let testSafe = null;
function testEncryption() {
  const key = crypto.randomBytes(32);
  return { isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async text => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv); const data = Buffer.concat([c.update(text, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), data]); },
    decryptStringAsync: async data => { const c = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12)); c.setAuthTag(data.subarray(12, 28)); return { result: Buffer.concat([c.update(data.subarray(28)), c.final()]).toString() }; } };
}
const label = s => require('./takeover').secretText(String(s || '')) ? 'Agent step' : String(s || '').replace(/\s+/g, ' ').trim().slice(0, 200);
function sweep(P, at=Date.now()) {
  if(P.incognito||!P.dir)return;
  let retention='1d';
  try {const file=path.join(P.dir,'settings.json');if(fs.statSync(file).size<256*1024)retention=JSON.parse(fs.readFileSync(file,'utf8')).ghost?.replay||retention;}catch{}
  const duration=RETENTIONS[retention]??RETENTIONS['1d'],root=path.join(P.dir,'replays');
  if(!fs.existsSync(root))return;
  for(const ent of fs.readdirSync(root,{withFileTypes:true}))if(ent.isDirectory()&&ID.test(ent.name)&&(!duration||at-Number(ent.name.slice(0,13))>duration))fs.rmSync(path.join(root,ent.name),{recursive:true,force:true});
}
function create(P, { safe = () => testSafe || require('electron').safeStorage, prefs = () => require('./settings-store').of(P).get('ghost'), now = Date.now, runCap = RUN_CAP, totalCap = TOTAL_CAP } = {}) {
  const root = !P.incognito && P.dir ? path.join(P.dir, 'replays') : null, runs = new Map();
  let chain = Promise.resolve();
  const serial = fn => { const next = chain.then(fn); chain = next.catch(() => {}); return next; };
  const duration = () => RETENTIONS[prefs().replay ?? '1d'] ?? RETENTIONS['1d'];
  const dir = id => path.join(root, id);
  const remove = id => { runs.delete(id); fs.rmSync(dir(id), { recursive: true, force: true }); };
  const seal = async (file, value) => { const s = safe(); if (!await s.isAsyncEncryptionAvailable()) throw Error('Replay storage is locked'); const bytes = await s.encryptStringAsync(JSON.stringify(value)); writePrivate(file, bytes); return bytes.length; };
  const open = async file => {if(fs.statSync(file).size>6*1024*1024)throw Error('Replay file too large');return JSON.parse((await safe().decryptStringAsync(fs.readFileSync(file))).result);};
  const save = r => seal(path.join(dir(r.id), 'run.bin'), { ...r, live: false });
  function expired() {
    if (!root) return;
    for(const r of runs.values())if(!duration()||now()-r.at>duration())remove(r.id);
    if(!fs.existsSync(root))return;
    for (const ent of fs.readdirSync(root, { withFileTypes: true })) if (ent.isDirectory() && ID.test(ent.name) && (!duration() || now() - Number(ent.name.slice(0, 13)) > duration())) remove(ent.name);
  }
  const ready = serial(async () => {
    if (!root) return; expired();
    if (!fs.existsSync(root)) return;
    for (const ent of fs.readdirSync(root, { withFileTypes: true })) if (ent.isDirectory() && ID.test(ent.name)) {
      try { const r = await open(path.join(dir(ent.name), 'run.bin')); if (r.id === ent.name && Array.isArray(r.frames) && r.frames.length <= MAX_FRAMES) runs.set(r.id, { ...r, live: false }); } catch {} // locked or incomplete runs stay untouched
    }
  });
  const bytes = r => r.frames.reduce((n, f) => n + f.bytes, 0);
  async function trim() {
    for (const r of runs.values()) {
      let changed = false;
      while (r.frames.length && (bytes(r) + (fs.existsSync(path.join(dir(r.id),'run.bin')) ? fs.statSync(path.join(dir(r.id),'run.bin')).size : 0) > runCap || r.frames.length > MAX_FRAMES)) { const f = r.frames.shift(); fs.rmSync(path.join(dir(r.id), f.n + '.bin'), { force: true }); changed = true; }
      if (changed) await save(r);
    }
    // Include manifests, incomplete frames and runs whose Keychain is currently locked in the physical budget.
    const files = [];
    if (root && fs.existsSync(root)) for (const ent of fs.readdirSync(root, { withFileTypes: true })) if (ent.isDirectory() && ID.test(ent.name)) {
      for (const f of fs.readdirSync(dir(ent.name), { withFileTypes: true })) if (f.isFile()) {
        const file = path.join(dir(ent.name), f.name), st = fs.statSync(file); files.push({ file, id: ent.name, size: st.size, at: st.mtimeMs, n: /^\d+\.bin$/.test(f.name) ? Number(f.name.slice(0, -4)) : null });
      }
    }
    let total = files.reduce((n, f) => n + f.size, 0);
    for (const f of files.filter(f => f.n !== null).sort((a, b) => a.id.localeCompare(b.id) || a.n - b.n)) {
      if (total <= totalCap) break;
      fs.rmSync(f.file, { force: true }); total -= f.size;
      const r = runs.get(f.id); if (r) { r.frames = r.frames.filter(x => x.n !== f.n); await save(r); }
    }
    // Manifests and orphaned/locked runs cannot grow past the overall budget either.
    for (const f of files.sort((a, b) => a.id.localeCompare(b.id))) if (total > totalCap && fs.existsSync(dir(f.id))) { const all = files.filter(x => x.id === f.id && fs.existsSync(x.file)); remove(f.id); total -= all.reduce((n, x) => n + x.size, 0); }
    const empty = [...runs.values()].filter(r => !r.live && !r.frames.length);
    for (const r of empty) remove(r.id);
  }
  const store = {
    profile: P, ready,
    get enabled() { return !!root && !!duration(); },
    active: id => !!duration() && runs.has(id),
    recorded(id) {
      const run = runs.get(id), keep = duration();
      return !!(keep && run?.frames.length && now() - run.at <= keep);
    },
    start: owner => serial(async () => {
      if (!root || !duration()) return null;
      expired(); const r = { id: now() + '-' + crypto.randomUUID(), at: now(), owner: label(owner), live: true, next: 0, frames: [] };
      fs.mkdirSync(dir(r.id), { recursive: true, mode: 0o700 });
      try { await save(r); runs.set(r.id, r); await trim(); return runs.has(r.id)?r.id:null; } catch { fs.rmSync(dir(r.id), { recursive: true, force: true }); return null; }
    }),
    append: (id, data, step = '') => serial(async () => {
      expired(); const r = runs.get(id); if (!r || !duration() || !r.live || typeof data !== 'string' || data.length > 4 * 1024 * 1024) return false;
      const hash = crypto.createHash('sha256').update(data).digest('hex');
      if (!step && r.frames.at(-1)?.hash === hash) return false;
      const n = r.next++, file = path.join(dir(id), n + '.bin');
      const size = await seal(file, { data });
      r.frames.push({ n, at: now(), step: label(step), hash, bytes: size });
      await save(r); await trim(); return true;
    }),
    end: id => serial(async () => { const r = runs.get(id); if (r) { r.live = false; await save(r); } }),
    purge: () => serial(async () => { if (root) { expired(); await trim(); } }),
    list: () => serial(async () => { if (!root) return []; expired(); return [...runs.values()].sort((a, b) => b.at - a.at).map(r => ({ id: r.id, at: r.at, owner: r.owner, live: r.live, frames: r.frames.map(({ n, at, step }) => ({ n, at, step })) })); }),
    frame: (id, n) => serial(async () => {
      if (!root || !ID.test(id) || !Number.isInteger(n)) return null; expired();
      if (!runs.get(id)?.frames.some(f => f.n === n)) return null;
      try { const r = await open(path.join(dir(id), n + '.bin')); return typeof r.data === 'string' ? 'data:image/jpeg;base64,' + r.data : null; } catch { return null; }
    })
  };
  return store;
}
function of(P) {
  if (!stores.has(P.id)) {
    const s = create(P); stores.set(P.id, s);
    require('./settings-store').of(P).onChange(key => { if (key === 'ghost') s.purge().catch(() => {}); });
  }
  return stores.get(P.id);
}
function start(P, wc, owner, ghostId, agents = () => true) { // agents(): false while the owner drives the page
  if (!P || P.incognito) return { step() {}, wake() {}, end() {} };
  const s = of(P), id = s.start(owner); let ended = false, wait = 500, timer, queue = Promise.resolve();
  const sample = async text => {
    const run = await id;
    if (!run || ended || !agents() || wc.isDestroyed() || !s.active(run)) return;
    try {
      const image = await require('./page-capture').capture(wc);
      if (ended || !agents() || wc.isDestroyed()) return;
      const out = image.getSize().width > 1280 ? image.resize({ width: 1280 }) : image;
      return await s.append(run, out.toJPEG(60).toString('base64'), text);
    } catch {} // unreadable pages never get an unmasked fallback
  };
  // §448: twice a second while the page changes or the agent acts. A still page is looked at half as often each time,
  // down to every 8 s, and looking takes at most a fifth of the time.
  const next = () => { clearTimeout(timer); if (!ended) { timer = setTimeout(look, wait); timer.unref?.(); } };
  const look = () => { queue = queue.then(async () => { const from = Date.now(), fresh = await sample(''); wait = Math.max(fresh ? 500 : Math.min(8000, wait * 2), 4 * (Date.now() - from)); next(); }); };
  const wake = () => { wait = 500; next(); };
  wake();
  const r = { id, store: s, ghostId, run: null, wake, step(text) { if (!ended) { queue = queue.then(() => sample(label(text))); wake(); } },
    end() { if (ended) return; ended = true; clearTimeout(timer); recorders.delete(r); queue.finally(async () => { const run = await id; if (run) await s.end(run); }).catch(() => {}); } };
  recorders.add(r);
  id.then(run => { if (run) r.run = run; else r.end(); }, () => r.end());
  return r;
}
function register(c) {
  if (c.isTest) testSafe = testEncryption();
  // Retention changes delete at once, also for profiles whose replay store this session never opened.
  for (const P of c.profiles.list()) sweep(P);
  require('./settings-store').onAnyChange((P, key) => { if (key === 'ghost') sweep(P); });
  c.handle('replays:list', async (_p, { profile }) => {
    if (profile.incognito) return { ok: true, off: true, runs: [] };
    const store = of(profile), runs = await store.list();
    if (!store.enabled) return { ok: true, off: true, runs: [] };
    // The association lives only in this process and only on the viewer's copy.
    // Never persist a reusable tab ID or send recording IDs to pages or agents.
    const live = new Map();
    for (const r of recorders) if (r.store === store && r.run && Number.isInteger(r.ghostId)) live.set(r.run, r.ghostId);
    for (const run of runs) if (run.live && live.has(run.id)) run.ghostId = live.get(run.id);
    return { ok: true, runs };
  }, 'ghosts');
  c.handle('replays:frame', async ({ id, n }, { profile }) => ({ ok: true, image: profile.incognito || typeof id !== 'string' ? null : await of(profile).frame(id, n) }), 'ghosts');
  const timer = setInterval(() => { for(const P of c.profiles.list())sweep(P);for (const s of stores.values()) if(c.profiles.isUnlocked(s.profile))s.purge().catch(() => {}); }, 3600e3); timer.unref();
  c.app?.on('will-quit', () => { clearInterval(timer); for (const r of recorders) r.end(); });
}
module.exports = { sweep, create, of, start, register, associate, recordings, RETENTIONS, RUN_CAP, TOTAL_CAP };
if (require.main === module) {
  (async () => {
    const assert = require('node:assert/strict'), os = require('node:os'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-replay-'));
    let time = 1800000000000, retention = '1d';
    const safe = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async s => Buffer.from('SEALED:' + Buffer.from(s).toString('base64')), decryptStringAsync: async b => ({ result: Buffer.from(b.toString().slice(7), 'base64').toString() }) };
    const opts = { safe: () => safe, now: () => time, prefs: () => ({ replay: retention }), runCap: 3000, totalCap: 7000 };
    try {
      const P = { id: 'A', dir: tmp }, s = create(P, opts), id = await s.start('Epoch agent');
      stores.set(P.id, s);
      const result = {}, link = { replayId: async () => id };
      await associate(P, result, link);
      assert.deepEqual(recordings(result, P), [], 'an empty recording gets no shortcut');
      assert.ok(id); assert.ok(await s.append(id, 'first', 'Open page')); assert.equal(await s.append(id, 'first'), false);
      await associate(P, result, link);
      assert.deepEqual(recordings(result, P), [id], 'one link per recorded tab');
      assert.deepEqual(recordings(result, { id: 'different' }), []);
      assert.deepEqual(recordings(result, { ...P, incognito: true }), []);
      assert.deepEqual(recordings({ ...result }, P), [], 'no serialized result can reopen a task');
      assert.equal(JSON.stringify(result), '{}');
      time += 500; assert.ok(await s.append(id, 'first', 'Read page'));
      const list = await s.list(); assert.equal(list[0].frames.length, 2); assert.equal(list[0].live, true);
      assert.equal(await s.frame(id, 0), 'data:image/jpeg;base64,first'); assert.equal(await s.frame('../escape', 0), null);
      assert.equal(fs.statSync(path.join(tmp, 'replays', id, '0.bin')).mode & 0o777, 0o600);
      assert.ok(!fs.readFileSync(path.join(tmp, 'replays', id, 'run.bin'), 'utf8').includes('Open page'));
      const again = create(P, opts); await again.ready; assert.equal((await again.list())[0].live, false);
      for (let i = 0; i < 20; i++) { time += 500; await s.append(id, 'frame' + i + 'x'.repeat(200)); }
      assert.ok((await s.list())[0].frames.length < 20); assert.equal(await s.frame(id, 0), null);
      const B = create({ id: 'B', dir: path.join(tmp, 'B') }, opts); assert.deepEqual(await B.list(), []); assert.equal(await B.frame(id, 1), null);
      const incog = create({ id: 'I', incognito: true, dir: '/must-not-touch' }, { safe: () => { throw Error('Keychain touched'); } });
      assert.equal(await incog.start('x'), null); assert.deepEqual(await incog.list(), []);
      retention = 'off'; assert.deepEqual(recordings(result, P), []);
      await s.purge(); assert.deepEqual(await s.list(), []);
      retention = '1d'; { // a still page is looked at less and less; a step, a new page or a change brings it back
        const { mock } = require('node:test'), pageCapture = require('./page-capture'), real = pageCapture.capture; let looks = 0, page = 'still';
        const image = { getSize: () => ({ width: 800 }), toJPEG: () => Buffer.from(page === 'moving' ? 'frame' + looks : page) };
        pageCapture.capture = async () => { looks++; return image; }; mock.timers.enable({ apis: ['setTimeout', 'Date'], now: time });
        const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(setImmediate); }, pass = async ms => { looks = 0; for (let t = 0; t < ms; t += 250) { mock.timers.tick(250); await settle(); } return looks; };
        try {
          let agents = true; const r = start(P, { isDestroyed: () => false }, 'Codex', 1, () => agents); await settle();
          assert.ok(await pass(16000) <= 7); assert.ok(await pass(60000) <= 8, 'an idle agent tab costs next to nothing');
          r.step('Click Save'); await settle(); assert.ok(looks > 0 && await pass(1000) >= 1);
          page = 'moving'; await pass(8000); assert.ok(await pass(10000) >= 15, 'a page that moves keeps its two pictures a second');
          page = 'still'; await pass(60000); r.wake(); assert.ok(await pass(1000) >= 1);
          agents = false; page = 'moving'; r.step('Sign in'); assert.equal(await pass(20000), 0, '§457: no picture while the owner has the tab');
          agents = true; assert.ok(await pass(20000) >= 1, 'handed back: it goes on');
          r.end(); await settle(); assert.equal(await pass(20000), 0);
        } finally { mock.timers.reset(); pageCapture.capture = real; }
      }
      stores.delete(P.id);
      retention = '1h'; const expired = await s.start('x'); time += 3600e3 + 1; fs.writeFileSync(path.join(tmp,'settings.json'),JSON.stringify({ghost:{replay:'1h'}}));sweep(P,time);assert.ok(!fs.existsSync(path.join(tmp,'replays',expired)),'launch cleanup needs no unlocked profile or Keychain');await s.purge();assert.deepEqual(await s.list(),[]);
      console.log('replays self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
