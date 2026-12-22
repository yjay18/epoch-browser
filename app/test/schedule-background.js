// All jobs use disposable paths and an injected recorder. Never touch the OS scheduler.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { EventEmitter } = require('node:events');
const R = require('../routines'), F = require('../routine-format'), Q = require('../schedules-chat'), Wake = require('../schedule-wake');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-schedule-'));
const P = { id: 'testing', dir: root, locked: false }, minute = 60000;
const tick = () => new Promise(resolve => setImmediate(resolve));
const trigger = { kind: 'minutes', minutes: 2 };
const draft = { name: 'Reports', goal: 'Read the report', trigger };
const base = Q.draft(draft);

function formats() {
  for (const n of [-1, 0, 0.5, 1441, '5', NaN, Infinity, undefined]) a.throws(() => F.trigger({ kind:'minutes', minutes:n }));
  a.equal(Q.phrase({ ...trigger, minutes:1 }), 'Every minute');
  a.equal(Q.phrase(trigger), 'Every 2 minutes');
  a.equal(F.trigger({ ...trigger, minutes:1440 }).minutes, 1440);
  a.throws(() => F.trigger({ kind:'change', minutes:2, url:'https://example.test/', selector:'main' }));
  a.throws(() => Q.draft({ ...draft, runMode:'wake' }));
  a.throws(() => F.clean({ ...base, runMode:'silent' }));
  a.equal(F.digest(base), F.digest({ ...base, runMode:'ask' }));
  a.equal(new Set(['ask', 'open', 'background', 'wake'].map(runMode => F.digest({ ...base, runMode }))).size, 4);
  const t = Date.now();
  a.equal(F.next(trigger, t + 7 * minute + 543, t), t + 8 * minute);
}
async function clocks() {
  const store = R.create(P), saved = ['ask','open','background','wake'].map(runMode =>
    store.save({ ...base, runMode, name:'Fixture ' + runMode }, undefined, undefined, 'news'));
  const [ask, open, bg, wake] = saved.map(r => store.get(r.id));
  const copy = R.create(P);
  a.deepEqual(saved.map(r => copy.get(r.id).runMode), [undefined,'open','background','wake']);
  a.equal(copy.get(bg.id).space, 'news');
  const start = Date.now();
  for (const r of store.state.routines) r.clocks[0].next = start;
  let now = start, windowOpen = true, paused = false, enabled = true, hold;
  const asks = [], runs = [];
  const deps = { store:() => store, now:() => now, open:() => windowOpen, enabled:() => enabled,
    prefs:() => ({ paused, zone:'UTC' }), update() {}, notify() {}, ask:async (_P,r) => { asks.push(r.id); return false; },
    run:async o => { runs.push(o); if (hold) await hold(o); return { ok:true, summary:'Fixture' }; } };
  const engine = R.runtime(deps);
  await engine.tick(P); await tick();
  a.deepEqual(asks, [ask.id]); a.equal(runs.length, 3);
  a.ok(runs.every(o => o.unattended && o.scheduled && o.background && o.routine && o.scheduleSpace === 'news'));
  a.equal((await engine.start(P, bg.id, { scheduled:true })).error, 'skipped'); // a chat request still asks
  a.deepEqual(asks, [ask.id, bg.id]);
  a.equal(engine.nextBackground(P, true), start + 2 * minute);
  a.equal(engine.nextBackground(P), start + 2 * minute);
  windowOpen = false; engine.profileClosed(P);
  await a.rejects(() => engine.start(P, bg.id, { unattended:true }), /open a saved profile/);
  now = start + 7 * minute + 100;
  await engine.tick(P); await tick(); await engine.tick(P);
  a.equal(runs.length, 5); a.equal(asks.length, 2);
  a.equal(bg.clocks[0].next, start + 8 * minute);
  a.equal(open.clocks[0].next, start + 2 * minute);
  a.ok(store.state.runs.slice(-2).every(r => r.late));
  const cold = R.runtime(deps);
  now = start + 8 * minute;
  await cold.tick(P); await tick();
  a.equal(runs.length, 6); a.equal(store.state.runs.at(-1).routine, wake.id);
  a.equal(cold.nextBackground(P), start + 10 * minute);
  now += 2 * minute;
  for (const flag of ['paused','disabled','locked','incognito']) {
    paused = flag === 'paused'; enabled = flag !== 'disabled'; P.locked = flag === 'locked'; P.incognito = flag === 'incognito';
    a.equal(engine.nextBackground(P), Infinity); await engine.tick(P);
  }
  a.equal(runs.length, 6); P.incognito = false;
  windowOpen = true; ask.paused = wake.paused = true;
  a.equal(engine.nextBackground(P, true), Infinity);
  await engine.tick(P); await tick();
  a.equal(runs.length, 6, 'a time that passed while paused never runs on resume');
  now += 2 * minute;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  hold = async o => { o.onTask({ id:'t' + runs.length }); await o.onGhost({ id:runs.length }); await pending; };
  await engine.tick(P); await tick();
  a.equal(engine.active.size, 2);
  windowOpen = false;
  const kept = engine.profileClosed(P);
  a.deepEqual([...kept.ghosts], [8]); a.deepEqual([...kept.tasks], ['t8']);
  a.ok(runs[6].signal.aborted); a.ok(!runs[7].signal.aborted);
  now += 2 * minute; await engine.tick(P);
  a.equal(runs.length, 8); // no overlap
  paused = true; engine.monitor(); a.ok(runs[7].signal.aborted);
  release(); await tick(); a.equal(engine.active.size, 0);
  a.equal(Wake.deadline({ ...bg, triggers:[{ kind:'change', minutes:5 }], clocks:[{ checked:now }] }, now), now + 5 * minute);
  a.equal(Wake.deadline({ ...bg, triggers:[{ kind:'open' }], clocks:[{ next:null }] }, now), Infinity);
}
// Two schedules due together take turns at the profile's one agent slot; another task's hold is still a skip.
async function turns() {
  const store = R.create({ ...P, dir:path.join(root, 'turns') });
  fs.mkdirSync(path.join(root, 'turns'), { recursive:true });
  const now = Date.now(), order = [];
  for (const name of ['one','two','three']) store.get(store.save({ ...base, runMode:'open', name }).id).clocks[0].next = now;
  let holder = null, asked = '';
  const engine = R.runtime({ store:() => store, now:() => now, open:() => true, enabled:() => true, prefs:() => ({ paused:false, zone:'UTC' }), update() {}, notify() {},
    ask:async (_P, _r, _signal, changed) => { asked = changed; return false; },
    run:async o => {
      if (holder) return { ok:false, error:'busy' };
      holder = o; order.push(store.state.runs.filter(r => r.status === 'waiting').length);
      await tick(); await tick(); holder = null;
      return { ok:true, summary:'Fixture' };
    } });
  await engine.tick(P); for (let i = 0; i < 40 && engine.active.size; i++) await tick();
  a.deepEqual(store.state.runs.map(r => r.status), ['done','done','done']); a.equal(order.length, 3); a.equal(engine.active.size, 0);
  holder = {};
  for (const r of store.state.routines) r.clocks[0].next = now;
  await engine.tick(P); for (let i = 0; i < 40 && engine.active.size; i++) await tick();
  a.deepEqual(store.state.runs.slice(3).map(r => r.status), ['skipped','skipped','skipped']); a.equal(engine.active.size, 0);
  // An outside agent's own values are in the question, and never too long to read there.
  const r = store.save({ ...base, name:'Search', goal:'Find {{query}}', steps:['Find {{query}}'], parameters:[{ name:'query', default:'tides' }] });
  await engine.start(P, r.id, { scheduled:true }); a.equal(asked, '');
  await engine.start(P, r.id, { scheduled:true, parameters:{ query:'flights' } }); a.equal(asked, ' query: flights');
  await a.rejects(() => engine.start(P, r.id, { scheduled:true, parameters:{ query:'x'.repeat(200) } }), /too long to show/);
}
function jobs() {
  const now = Date.UTC(2026, 11, 4, 10, 11, 5);
  for (const platform of ['darwin','win32','linux']) {
    const mac = platform === 'darwin', calls = [];
    const exe = mac ? '/Applications/R&D/Epoch Browser.app/Contents/MacOS/Epoch Browser' : 'C:\\R&D\\Epoch Browser.exe';
    const app = { isPackaged:true, getPath:k => k === 'exe' ? exe : root };
    const opts = { platform, home:root, user:'Test & Owner', uid:606, run:(bin,args) => calls.push({ bin,args }) };
    const waker = Wake.scheduler(app, opts);
    a.ok(!Wake.supported({ isPackaged:false }, platform));
    waker.arm(Infinity, now); a.equal(calls.length, 0);
    waker.arm(now + minute, now);
    if (platform === 'linux') { a.equal(calls.length, 0); continue; }
    a.equal(calls.length, 1);
    const { bin, args } = calls[0];
    const file = mac ? args.at(-1) : args[args.indexOf('/XML') + 1];
    a.ok(file.startsWith(root + path.sep));
    const data = fs.readFileSync(file, mac ? 'utf8' : 'utf16le');
    a.ok(data.includes(Wake.FLAG) && data.includes('R&amp;D'));
    a.ok(!data.includes(P.id) && !data.includes(base.goal));
    if (mac) {
      a.equal(bin, '/bin/launchctl'); a.deepEqual(args.slice(0, 2), ['bootstrap','gui/606']);
      a.ok(data.includes('<key>StartCalendarInterval</key>') && data.includes('Epoch Browser.app</string>'));
    } else {
      a.ok(bin.endsWith('schtasks.exe')); a.equal(args[0], '/Create');
      a.ok(data.includes('InteractiveToken') && data.includes('LeastPrivilege') && data.includes('Test &amp; Owner'));
      a.ok(data.includes('2026-12-04T10:13:00Z'));
    }
    waker.clear(); waker.clear();
    a.equal(calls.length, 2); a.equal(calls[1].args[0], mac ? 'bootout' : '/Delete'); a.ok(!fs.existsSync(file));
    a.throws(() => Wake.scheduler(app, { ...opts, run:() => { throw Error('registration failed'); } }).arm(now, now));
    a.ok(!fs.existsSync(file));
  }
}
async function lifecycle() {
  const app = new EventEmitter(), calls = [];
  app.quit = () => { calls.push('quit'); app.emit('will-quit'); };
  const jobs = { clear:() => calls.push('clear'), arm:at => calls.push(at) };
  const c = { app, profiles:{ list:() => [P], windowOf:() => null, isUnlocked:() => true }, windows:() => [] };
  const engine = { nextBackground:(_, quit) => quit ? 42 : 100, active:new Map(), monitor() {}, tick:async () => calls.push('due') };
  const load = require('../keys').loadProfile;
  require('../keys').loadProfile = async () => calls.push('prepare');
  try {
    const watch = R.watch(c, engine, jobs);
    a.ok(watch.keepAlive()); await watch.wake();
    a.deepEqual(calls, ['clear','prepare','due','quit',42]);
  } finally { require('../keys').loadProfile = load; }
}
(async () => {
  try {
    formats(); await clocks(); await turns(); jobs(); await lifecycle();
    console.log('Schedule checks passed · minute cadence, authority, last window, cold start and isolated OS jobs');
  } finally { fs.rmSync(root, { recursive:true, force:true }); }
})().catch(err => { console.error(err); process.exitCode = 1; });
