// Plain Node, temporary profiles and an explicit clock; no Electron or network.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const C = require('../lab-cleanup'), W = require('../lab-workspace'), S = require('../settings-store');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w7-labclean-')), DAY = 86400e3;
let at = 1800000000000, serial = 0;
const make = () => { const dir = path.join(tmp, 'profile-' + ++serial); fs.mkdirSync(dir); return { id: 'labclean-' + serial, dir }; };
const save = (P, file, data) => fs.writeFileSync(path.join(P.dir, file), JSON.stringify(data));
const workspace = (P, name, age = 100) => {
  const root = W.folder(P, name); W.write(root, 'value.txt', name);
  const date = new Date(at - age * DAY); fs.utimesSync(path.join(root, 'value.txt'), date, date);
  C.touch(P, name, at - age * DAY); return root;
};
(async () => {
try {
  for (const [retention, duration] of Object.entries(C.RETENTIONS)) {
    const P = make(), old = workspace(P, 'old'), young = workspace(P, 'young', retention === 'never' ? 1 : duration / DAY - 1);
    save(P, 'settings.json', { lab: { retention } }); C.sweep(P, at);
    assert.equal(fs.existsSync(old), retention === 'never', retention);
    assert.ok(fs.existsSync(young));
  }
  const defaultP = make(); workspace(defaultP, 'old'); C.sweep(defaultP, at); assert.ok(!fs.existsSync(path.join(defaultP.dir, 'Workspaces/old')));
  const P = make(), kind = C.typeWorkspace('totals');
  for (const n of ['widget', 'backed', kind, 'routine', 'schedule', 'running', 'unused']) workspace(P, n);
  save(P, 'dashboards.json', { dashboards: [{ name: 'Board', widgets: [{ title: 'Totals', computed: { workspace: 'widget' } }, { title: 'Lab values', source: { kind: 'lab', workspace: 'backed' } }] }] });
  save(P, 'widget-types.json', { types: [{ id: 'totals', name: 'Totals type' }], approved: {} });
  save(P, 'routines.json', { routines: [{ name: 'Read files', goal: 'Read routine workspace', steps: [] }, { name: 'Daily summary', workspace: 'schedule', triggers: [{ kind: 'daily' }] }] });
  const lab = require('../lab'), job = { profile: P.id, workspace: 'running', status: 'running' }; lab.jobs.set('fixture', job);
  C.sweep(P, at);
  for (const n of ['widget', 'backed', kind, 'routine', 'schedule', 'running']) {
    assert.ok(fs.existsSync(path.join(P.dir, 'Workspaces', n)), n);
    assert.throws(() => C.remove(P, n), /in use/);
  }
  assert.ok(!fs.existsSync(path.join(P.dir, 'Workspaces/unused')));
  assert.deepEqual(C.list(P).find(r => r.name === 'schedule').uses, ['Daily summary']);
  job.status = 'paused'; C.sweep(P, at); assert.ok(fs.existsSync(path.join(P.dir, 'Workspaces/running')));
  lab.jobs.delete('fixture');
  const processes = require('../lab-processes'), available = processes.available;
  processes.available = () => false;
  try { C.sweep(P, at); assert.throws(() => C.remove(P, 'running'), /in use/); } finally { processes.available = available; }
  lab.active.set(P.id, { workspace: 'running' });
  try { assert.throws(() => C.remove(P, 'running'), /in use/); } finally { lab.active.delete(P.id); }
  C.touch(P, 'running', at); C.sweep(P, at); assert.ok(fs.existsSync(path.join(P.dir, 'Workspaces/running')));
  C.remove(P, 'running'); assert.ok(!fs.existsSync(path.join(P.dir, 'Workspaces/running')));
  const J = make(), runRoot = workspace(J, 'job'), runNow = Date.now;
  let complete;
  lab._setDeps({ isOpen: () => true, code: () => new Promise(resolve => { complete = resolve; }) });
  try {
    Date.now = () => at;
    const pending = lab.run(J, { workspace: 'job', layer: 'javascript', code: 'return 1' }, { lab: true, taskId: 'fixture' });
    assert.equal(C.list(J)[0].lastUsed, at, 'run start updates usage');
    assert.throws(() => C.remove(J, 'job'), /in use/);
    await Promise.resolve(); at += 1000; complete({ ok: true, result: 1 }); await pending;
    assert.equal(C.list(J)[0].lastUsed, at, 'run completion updates usage');
    W.write(runRoot, 'widget.js', 'return {value: 1, label: "Total"}');
    const widget = { type: 'stat', computed: { workspace: 'job', script: 'widget.js', layer: 'javascript', digest: require('node:crypto').createHash('sha256').update(W.read(runRoot, 'widget.js')).digest('hex') } };
    lab._setDeps({ isOpen: () => true, code: async () => ({ ok: true, result: { value: 1, label: 'Total' } }) });
    C.touch(J, 'job', at - 40 * DAY); await lab.refresh(J, widget); assert.equal(C.list(J)[0].lastUsed, at, 'widget refresh updates usage');
    C.touch(J, 'job', at - 40 * DAY); await assert.rejects(() => lab.refresh(J, { ...widget, computed: { ...widget.computed, digest: '0'.repeat(64) } }));
    assert.equal(C.list(J)[0].lastUsed, at, 'a failed refresh that reads the script also counts');
  } finally { Date.now = runNow; lab._setDeps(null); }
  const F = make(), old = workspace(F, 'old'), recent = workspace(F, 'recent', 1);
  fs.unlinkSync(path.join(F.dir, C.INDEX)); C.sweep(F, at);
  assert.ok(!fs.existsSync(old)); assert.ok(fs.existsSync(recent), 'legacy newest-file mtime');
  const nested = path.join(recent, 'nested'); fs.mkdirSync(nested); fs.writeFileSync(path.join(nested, 'fresh.txt'), 'fresh');
  fs.utimesSync(path.join(nested, 'fresh.txt'), new Date(at), new Date(at));
  assert.equal(C.list(F)[0].lastUsed, at);
  C.touch(F, 'recent', at - 40 * DAY); W.write(recent, 'update.txt', 'write');
  assert.ok(C.list(F)[0].lastUsed >= Date.now() - 1000, 'writes update usage');
  C.routineUsed(F, { goal: 'Read recent workspace' }, at); assert.equal(C.list(F)[0].lastUsed, at);
  assert.equal(fs.statSync(path.join(F.dir, C.INDEX)).mode & 0o777, 0o600);
  const L = make(), safe = workspace(L, 'safe'), outside = path.join(tmp, 'outside'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'keep'), 'keep');
  fs.symlinkSync(outside, path.join(L.dir, 'Workspaces/link')); fs.symlinkSync(outside, path.join(safe, 'link'));
  C.sweep(L, at); assert.ok(fs.existsSync(path.join(outside, 'keep'))); assert.ok(fs.existsSync(safe));
  assert.throws(() => C.remove(L, 'safe'), /in use/); assert.throws(() => C.remove(L, 'link'), /in use/);
  for (const n of ['../outside', '/tmp', 'safe/child', '', undefined, null, 7]) assert.throws(() => C.remove(L, n));
  fs.unlinkSync(path.join(safe, 'link')); fs.linkSync(path.join(outside, 'keep'), path.join(safe, 'hard'));
  assert.throws(() => C.remove(L, 'safe'), /in use/);
  const B = make(); fs.symlinkSync(outside, path.join(B.dir, 'Workspaces')); assert.throws(() => C.list(B), /links/); C.sweep(B, at); assert.ok(fs.existsSync(path.join(outside, 'keep')));
  const corrupt = make(); workspace(corrupt, 'keep'); save(corrupt, C.INDEX, { v: 1, used: { keep: 'bad' } }); C.sweep(corrupt, at); assert.ok(fs.existsSync(path.join(corrupt.dir, 'Workspaces/keep')));
  save(corrupt, C.INDEX, { v: 1, used: {} }); fs.writeFileSync(path.join(corrupt.dir, 'dashboards.json'), '{'); C.sweep(corrupt, at); assert.ok(fs.existsSync(path.join(corrupt.dir, 'Workspaces/keep')));
  const prefP = make(), settings = S.create({ profile: prefP, userData: prefP.dir });
  assert.deepEqual(settings.get('lab'), { retention: '30d' });
  for (const retention of Object.keys(C.RETENTIONS)) assert.ok(settings.set('lab', { retention }).ok);
  for (const value of [null, {}, { retention: 30 }, { retention: ['7d'] }, { retention: '1d' }, { retention: 'toString' }, { retention: '7d', extra: true }]) assert.equal(settings.set('lab', value).ok, false);
  const I = { id: 'incognito-fixture', dir: path.join(tmp, 'never-created'), incognito: true };
  assert.equal(require('../incognito').refuse('lab-workspaces:list', I).error, 'incognito');
  assert.equal(require('../incognito').refuse('lab-workspaces:delete', I).error, 'incognito');
  C.touch(I, 'main', at); C.sweep(I, at); assert.deepEqual(C.list(I), []); assert.throws(() => W.folder(I)); assert.throws(() => C.remove(I, 'main')); assert.ok(!fs.existsSync(I.dir));
  const startup = make(); workspace(startup, 'expired');
  const handlers = new Map(), events = {}, profiles = [prefP, startup], app = { on: (n, fn) => { events[n] = fn; } };
  workspace(prefP, 'old'); settings.set('lab', { retention: 'never' });
  const realNow = Date.now, interval = global.setInterval, clear = global.clearInterval; let daily, unref = false, cleared = false;
  Date.now = () => at; global.setInterval = (fn, ms) => { assert.equal(ms, DAY); daily = fn; return { unref() { unref = true; } }; }; global.clearInterval = () => { cleared = true; };
  try {
  C.register({ profiles: { list: () => profiles }, app, handle: (name, fn, scope) => { assert.equal(scope, 'settings'); handlers.set(name, fn); } });
  const list = handlers.get('lab-workspaces:list'), remove = handlers.get('lab-workspaces:delete');
  assert.ok(list({}, { profile: prefP }).ok); assert.throws(() => list({ profile: 'other' }, { profile: prefP }));
  assert.throws(() => remove({ name: 'old', confirmed: false }, { profile: prefP }));
  assert.throws(() => remove({ name: undefined, confirmed: true }, { profile: prefP }));
  assert.throws(() => remove({ name: 'old', confirmed: true, path: outside }, { profile: prefP }));
  assert.ok(unref, 'daily timer is unrefed');
  assert.ok(!fs.existsSync(path.join(startup.dir, 'Workspaces/expired')), 'startup sweeps unopened profiles');
  settings.set('lab', { retention: '7d' }); assert.ok(!fs.existsSync(path.join(prefP.dir, 'Workspaces/old')), 'setting changes sweep immediately');
  workspace(prefP, 'daily'); daily(); assert.ok(!fs.existsSync(path.join(prefP.dir, 'Workspaces/daily')), 'daily sweep');
  events['before-quit'](); assert.ok(cleared);
  } finally { Date.now = realNow; global.setInterval = interval; global.clearInterval = clear; }
  console.log('w7-labclean self-check ok');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
