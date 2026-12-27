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
// §457: a time that passed while paused is gone the moment schedules resume, not only if a check came in between; and
// a computer whose clock is set back keeps checking, and keeps its minute, hour and page schedules.
async function resumed() {
  const at = Date.now(), store = R.create({ ...P, dir:path.join(root, 'resumed') });
  fs.mkdirSync(path.join(root, 'resumed'), { recursive:true });
  const hourly = store.get(store.save({ ...base, name:'Hourly', runMode:'open', triggers:[{ kind:'hours', hours:1 }] }).id);
  const page = store.get(store.save({ ...base, name:'Page', runMode:'open', triggers:[{ kind:'change', minutes:5, url:'https://example.test/', selector:'main' }] }).id);
  const minutes = store.get(store.save({ ...base, name:'Minutes', runMode:'open' }).id);
  let now = at, paused = false, runs = 0, looks = 0;
  const engine = R.runtime({ store:() => store, now:() => now, open:() => true, enabled:() => true, prefs:() => ({ paused, zone:'UTC' }), update() {}, notify() {},
    change:async () => { looks++; return ''; }, run:async () => { runs++; return { ok:true, summary:'Fixture' }; } });
  minutes.clocks[0].next = at + 1000; hourly.clocks[0].next = at + 1000;
  await engine.tick(P); paused = true; engine.switched(P); now += 5000; paused = false; engine.switched(P); // paused and resumed between two checks
  await engine.tick(P); await tick(); a.equal(runs, 0, 'the time that passed is not run');
  now = minutes.clocks[0].next; engine.switched(P); await engine.tick(P); await tick(); a.equal(runs, 1, 'a change of settings alone drops nothing');
  now -= 30 * 86400e3; looks = 0; await engine.tick(P); await tick();
  a.ok(minutes.clocks[0].next - now <= 2 * minute && hourly.clocks[0].next - now <= 3600e3); a.equal(looks, 1); a.equal(page.clocks[0].checked, now);
  { // with no window open, the time everything waits for is put right, and stored
    const Pc = { ...P, id:'closed', dir:path.join(root, 'closed') }; fs.mkdirSync(Pc.dir, { recursive:true });
    const shut = R.create(Pc), wake = shut.get(shut.save({ ...base, name:'Wake', runMode:'wake' }).id);
    wake.clocks[0].next = now + 30 * 86400e3; shut.flush();
    const closed = R.runtime({ store:() => shut, now:() => now, open:() => false, enabled:() => true, prefs:() => ({ paused:false, zone:'UTC' }), update() {}, notify() {}, change:async () => '' });
    a.ok(closed.nextBackground(Pc, true) <= now + 2 * minute && closed.nextBackground(Pc) === wake.clocks[0].next);
    a.equal(R.create(Pc).get(wake.id).clocks[0].next, wake.clocks[0].next);
    const look = shut.get(shut.save({ ...base, name:'Look', runMode:'wake', triggers:[{ kind:'change', minutes:5, url:'https://example.test/', selector:'main' }] }).id);
    look.clocks[0].checked = now + 86400e3; a.equal(closed.nextBackground(Pc), now); look.clocks[0].checked = now; a.equal(closed.nextBackground(Pc), wake.clocks[0].next);
  }
  // one schedule, by its own switch
  const Q1 = { ...P, id:'switch', dir:path.join(root, 'switch') }; fs.mkdirSync(Q1.dir, { recursive:true });
  const one = R.of(Q1).get(R.of(Q1).save({ ...base, name:'One' }).id);
  R.pause(Q1, one.id, true); one.clocks[0].next = Date.now() - 1000; R.pause(Q1, one.id, false); a.ok(one.clocks[0].next > Date.now());
  // the watcher itself
  const real = { set:global.setInterval, date:Date.now }, app = new EventEmitter(); let beat, ticks = 0, run = 100;
  global.setInterval = fn => { beat = fn; return { unref() {} }; }; performance.now = () => run;
  try {
    R.watch({ app, profiles:{ list:() => [P], windowOf:() => ({}), isUnlocked:() => true }, windows:() => [{}] }, { active:new Map(), monitor() {}, nextBackground:() => Infinity, tick:async () => { ticks++; } }, null);
    beat(); await tick(); a.equal(ticks, 1);
    Date.now = () => real.date() - 86400e3; run += 5000; beat(); await tick(); a.equal(ticks, 1); run += 5000; beat(); await tick(); a.equal(ticks, 2);
  } finally { global.setInterval = real.set; Date.now = real.date; delete performance.now; app.emit('will-quit'); }
}
// §457: a schedule is saved, paused or deleted only once that is on disk. A run's own notes stay in memory.
function refused() {
  const dir = path.join(root, 'refused'), file = path.join(dir, 'routines.json'), files = require('../store'), Px = { ...P, id:'refused', dir };
  fs.mkdirSync(dir, { recursive:true });
  const s = R.of(Px), kept = s.get(s.save({ ...base, name:'Kept' }).id); s.save({ ...base, name:'Last' }); s.state.charges[kept.id] = { '2026-12-27':1 };
  const was = JSON.stringify(s.state), disk = fs.readFileSync(file, 'utf8');
  files.leaveAlone(file);
  for (const go of [() => s.save({ ...base, name:'New' }), () => s.save({ ...base, name:'Changed' }, kept.id, kept.version), () => R.remove(Px, kept.id), () => R.pause(Px, kept.id, true)]) {
    a.throws(go, /not saved/); a.equal(JSON.stringify(s.state), was); a.equal(fs.readFileSync(file, 'utf8'), disk);
  }
  s.flush(); a.equal(fs.readFileSync(file, 'utf8'), disk);
  a.ok(files.readJson(file)); R.remove(Px, kept.id); a.deepEqual(R.create(Px).state.routines.map(r => r.name), ['Last']);
}
(async () => {
  try {
    formats(); await clocks(); await turns(); jobs(); await lifecycle(); await resumed(); refused();
    console.log('Schedule checks passed · minute cadence, authority, last window, cold start and isolated OS jobs');
  } finally { fs.rmSync(root, { recursive:true, force:true }); }
})().catch(err => { console.error(err); process.exitCode = 1; });
