// Offline shared-editor and IPC checks. All persistence stays in disposable directories.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const R = require('../routines'), Q = require('../schedules-chat'), panel = require('../schedules-panel'), fields = require('../pages/schedule-fields');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-w6-panel-')), P = { id: 'panel', dir: root }, store = R.of(P);
const input = { name: 'Panel fixture', goal: 'Check the fixture', startUrl: 'https://example.test/path', trigger: { kind: 'weekday', time: '09:00', zone: 'Europe/Lisbon' } };
async function main() {
  const draft = Q.draft(input), r = store.save(draft), version = r.version, clocks = structuredClone(r.clocks);
  const change = fields.value(r, { ...r, name: 'Edited fixture', goal: 'Review the fixture', startUrl: 'https://second.test/page' });
  a.equal(fields.start(r), input.startUrl); a.equal(change.steps[0], 'Open https://second.test/page'); a.equal(change.steps[1], 'Review the fixture');
  a.deepEqual(require('../routine-format').clean(change).sites, ['https://second.test']);
  const advanced = { ...r, steps: [r.steps[0], 'Custom step'], checks: ['Check the count'], parameters: [{ name: 'query', default: 'orders' }] };
  const preserved = fields.value(advanced, { ...advanced, startUrl: '', goal: 'New goal' });
  a.deepEqual(preserved.steps, ['Custom step']); a.deepEqual(preserved.checks, advanced.checks); a.deepEqual(preserved.parameters, advanced.parameters);
  a.equal(fields.start({ steps: ['Open https://[broken'] }), '');
  a.throws(() => require('../routine-format').clean(fields.value(r, { ...r, startUrl: 'file:///tmp/private' })));
  a.equal(fields.next({ clocks: [{ next: 10800000 }] }, false, 0), 'in 3 h'); a.equal(fields.next(r, true), 'Paused');
  a.equal(fields.next({ triggers: [{ kind: 'open' }] }, false), 'When Dot opens'); a.equal(fields.status('done'), 'Done'); a.equal(fields.cost(.0042), '$0.0042');
  let updates = 0, notifications = 0;
  const handlers = {}, c = { isTest: true, handle: (name, fn, from) => { handlers[name] = { fn, from }; }, forProfile: () => ({ send() { updates++; }, sendToAll() {}, sendTo() {}, notify() { notifications++; } }) };
  R.register(c);
  for (const channel of ['routines:list', 'routines:test', 'routines:save', 'routines:delete', 'routines:runs']) a.ok(handlers[channel].from.includes('schedules'));
  for (const channel of ['schedules:pause', 'schedules:run-now', 'schedules:replay', 'schedules:chat']) a.equal(handlers[channel].from, 'schedules');
  const call = (name, p, profile = P) => handlers[name].fn(p, { profile, from: 'schedules' });
  a.throws(() => call('schedules:pause', { id: r.id, version, paused: 'yes' }));
  a.throws(() => call('schedules:pause', { id: r.id, version, paused: true, grants: ['*'] }));
  call('schedules:pause', { id: r.id, version, paused: true }); a.equal(store.get(r.id).paused, true); a.deepEqual(store.get(r.id).clocks, clocks);
  a.throws(() => call('schedules:pause', { id: r.id, version, paused: false }), /changed/);
  a.throws(() => call('schedules:run-now', { id: r.id, version: version + 1, confirmed: false }), /Confirm/);
  a.throws(() => call('schedules:run-now', { id: r.id, version: version + 1, confirmed: true }), /test mode/); a.equal(store.state.runs.length, 0);
  a.throws(() => call('routines:delete', { id: r.id, version: version + 1 }), /Confirm/); a.ok(store.get(r.id));
  a.throws(() => call('routines:delete', { id: r.id, version, confirmed: true }), /changed/);
  a.throws(() => call('routines:save', { value: change, id: r.id, version: version + 1 }), /test this draft/);
  const agent = require('../agent'), oldRun = agent.run, profiles = require('../profiles'), windowOf = profiles.windowOf;
  try {
    profiles.windowOf = () => ({});
    agent.run = async opts => { a.equal(opts.dryRun, true); a.equal(opts.routine, true); return { ok: true, summary: 'Fixture done', spend: { usd: 0 } }; };
    a.equal((await call('routines:test', { value: change })).ok, true);
    a.throws(() => call('routines:save', { value: { ...change, goal: 'Another goal' }, id: r.id, version: version + 1 }), /test this draft/);
    const saved = call('routines:save', { value: change, id: r.id, version: version + 1 }); a.equal(saved.routine.name, change.name);
    a.equal((handlers['routines:list'].fn({}, { profile: P })).routines[0].name, change.name);
  } finally { agent.run = oldRun; profiles.windowOf = windowOf; }
  const Pi = { id: 'private', dir: path.join(root, 'never-created'), incognito: true };
  for (const channel of ['schedules:pause', 'schedules:run-now']) a.throws(() => call(channel, { id: r.id, version, paused: true, confirmed: true }, Pi));
  a.throws(() => panel.open(c, { profile: Pi })); a.equal(fs.existsSync(Pi.dir), false);
  await a.rejects(() => call('schedules:replay', { run: 'unknown', id: '../wrong' }));
  const count = store.state.runs.length; call('routines:delete', { id: r.id, version: store.get(r.id).version, confirmed: true }); a.equal(store.state.routines.length, 0); a.equal(store.state.runs.length, count);
  a.equal(notifications, 0); a.ok(updates > 0);
  await editor();
  await renderer();
  console.log('w6 schedules panel self-check ok · shared exact-test save, stale revisions, caps, pause clocks and private refusal');
}
async function renderer() {
  let document;
  class Node {
    constructor(tag = 'div') { this.tagName = tag.toLowerCase(); this.children = []; this.dataset = {}; this.attrs = {}; this.events = {}; this._value = ''; this._text = ''; this.className = ''; }
    get value() { return this._value; } set value(v) { this._value = String(v); }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); } set textContent(v) { this._text = String(v); this.children = []; }
    get classList() { return { contains: c => this.className.split(' ').includes(c) }; }
    append(...nodes) { nodes.forEach(n => { n.parentNode = this; this.children.push(n); }); }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    remove() { this.parentNode.children = this.parentNode.children.filter(c => c !== this); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k]; }
    focus() { document.activeElement = this; }
    matches(s) { return s.startsWith('#') ? this.id === s.slice(1) : s === '[data-key]' ? !!this.dataset.key : s === '[data-id]' ? !!this.dataset.id : s.startsWith('.') ? this.classList.contains(s.slice(1)) : s === '[role="tab"]' ? this.attrs.role === 'tab' : this.tagName === s; }
    closest(s) { return s.split(',').some(x => this.matches(x)) ? this : this.parentNode?.closest(s) || null; }
    querySelectorAll(s) { return this.children.flatMap(c => [...(s.split(',').some(x => c.matches(x)) ? [c] : []), ...c.querySelectorAll(s)]); }
    querySelector(s) { return this.querySelectorAll(s)[0] || null; }
    addEventListener(k, fn) { this.events[k] = fn; }
    reportValidity() { return true; }
  }
  const html = fs.readFileSync(path.join(__dirname, '../pages/schedules-panel.html'), 'utf8'), nodes = {};
  for (const m of html.matchAll(/<([a-z]+)[^>]*\bid="([^"]+)"/g)) { const n = new Node(m[1]); n.id = m[2]; nodes[n.id] = n; }
  const $ = id => nodes[id], root = $('routineEditor');
  for (const id of ['routineName', 'routineGoal', 'routineMaxSpend', 'routineDailySpend', 'routineMaxSteps', 'routineMaxMinutes', 'routineTriggers', 'routineTest', 'routineSave', 'scheduleEnabled', 'scheduleStart']) root.append($(id));
  const listeners = {}, events = {}, history = [{ id: 'run', routine: 'routine-' + 'a'.repeat(36), name: 'Panel fixture', status: 'done', at: 100, cost: .004, summary: '<script>safe text</script>', replays: [] }];
  let r = { ...Q.draft(input), id: history[0].routine, version: 1, clocks: [], triggerText: 'Weekdays at 9:00' }, runs = 0, removes = 0, saves = 0;
  const copy = x => structuredClone(x);
  const window = { DotScheduleFields: fields, dot: { routines: {
    list: async () => ({ ok: true, routines: r ? [copy(r)] : [], zone: 'Europe/Lisbon', paused: false }), runs: async () => ({ ok: true, runs: copy(history) }),
    test: async () => ({ ok: true }), save: async (value, id, version) => { saves++; a.equal(version, r.version); r = { ...r, ...value, version: version + 1 }; return { ok: true, routine: copy(r) }; },
    remove: async () => { removes++; r = null; return { ok: true }; }
  }, schedules: { pause: async (_id, _version, paused) => { r.paused = paused; r.version++; return { ok: true }; }, run: async () => { runs++; return { ok: false, message: 'Execution is off in test mode' }; }, chat: async () => ({ ok: true }) }, sidebar: { close() {} }, on: (name, fn) => { events[name] = fn; } } };
  document = { createElement: tag => new Node(tag), getElementById: $, activeElement: null, addEventListener: (name, fn) => { listeners[name] = fn; } };
  const context = vm.createContext({ window, document, structuredClone, setInterval() {}, URL });
  for (const file of ['routines-editor.js', 'schedules-panel.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../pages', file), 'utf8'), context);
  await window.DotSchedules.refresh();
  a.ok($('scheduleList').textContent.includes('Weekdays at 9:00')); a.ok($('scheduleList').textContent.includes('Done · $0.0040'));
  $('scheduleList').querySelector('button').onclick(); a.equal($('routineName').value, input.name); a.equal($('routineSave').disabled, true);
  $('scheduleRunNow').onclick(); a.equal(runs, 0); a.equal(document.activeElement, $('scheduleCancel'));
  a.equal(root.inert, true); listeners.keydown({ key: 'Escape', target: $('scheduleCancel'), preventDefault() {} });
  a.equal(root.inert, false); a.equal(document.activeElement, $('scheduleRunNow')); a.equal(runs, 0);
  $('scheduleDelete').onclick(); a.equal(removes, 0); $('scheduleCancel').onclick(); a.equal(removes, 0);
  await $('routineTest').onclick(); a.equal($('routineSave').disabled, false);
  $('routineName').value = 'Edited from sidebar'; root.events.input(); a.equal($('routineSave').disabled, true);
  await $('routineTest').onclick(); await root.onsubmit({ preventDefault() {} }); a.equal(saves, 1); a.equal($('scheduleStatus').textContent, 'Schedule saved');
  $('scheduleRunNow').onclick(); await $('scheduleAccept').onclick(); a.equal(runs, 1); a.ok($('scheduleStatus').textContent.includes('test mode'));
  window.DotSchedules.show('list'); const toggle = $('scheduleList').querySelector('input'); toggle.checked = false; await toggle.onchange();
  a.equal(r.paused, true); a.ok($('scheduleList').textContent.includes('Paused'));
  window.DotSchedules.show('runs'); a.ok($('scheduleRuns').textContent.includes('<script>safe text</script>'));
}
async function editor() {
  const elements = Object.fromEntries(['routineTest', 'routineSave'].map(id => [id, { disabled: false }])), listeners = {}, status = {}, window = {};
  const root = { querySelector: s => elements[s.slice(1)], reportValidity: () => true, addEventListener: (name, fn) => { listeners[name] = fn; } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/routines-editor.js'), 'utf8'), { window, document: {} });
  let value = { goal: 'Original' }, resolve, saves = 0;
  const session = window.DotRoutineEditor.session({ root, status, current: () => ({ id: 'fixture', version: 2 }), value: () => value,
    api: { test: () => new Promise(r => { resolve = r; }), save: async (v, id, version) => { saves++; a.equal(id, 'fixture'); a.equal(version, 2); return { ok: true }; } }, saved() {} });
  const first = elements.routineTest.onclick(); a.equal(session.busy(), true); value = { goal: 'Edited while testing' }; listeners.input(); resolve({ ok: true }); await first; a.equal(elements.routineSave.disabled, true);
  const second = elements.routineTest.onclick(); resolve({ ok: true }); await second; a.equal(elements.routineSave.disabled, false);
  await root.onsubmit({ preventDefault() {} }); a.equal(saves, 1); a.equal(session.busy(), false);
  listeners.change(); await root.onsubmit({ preventDefault() {} }); a.equal(saves, 1);
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { fs.rmSync(root, { recursive: true, force: true }); });
