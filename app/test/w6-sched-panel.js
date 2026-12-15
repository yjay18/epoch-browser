// Offline shared-editor and IPC checks. All persistence stays in disposable directories.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const R = require('../routines'), Q = require('../schedules-chat'), panel = require('../schedules-panel'), fields = require('../pages/schedule-fields');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w6-panel-')), P = { id: 'panel', dir: root }, store = R.of(P);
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
  a.equal(fields.next({ triggers: [{ kind: 'open' }] }, false), 'When Epoch opens'); a.equal(fields.status('done'), 'Done'); a.equal(fields.cost(.0042), '$0.0042');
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
    constructor(tag = 'div') { this.tagName = tag.toLowerCase(); this.children = []; this.dataset = {}; this.attrs = {}; this.events = {}; this.style = {}; this._value = ''; this._text = ''; this.className = ''; }
    get value() { return this._value; } set value(v) { this._value = String(v); }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); } set textContent(v) { this._text = String(v); this.children = []; }
    get classList() { return { contains: c => this.className.split(' ').includes(c) }; }
    append(...nodes) { nodes.forEach(n => { n.parentNode = this; this.children.push(n); }); }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    remove() { this.parentNode.children = this.parentNode.children.filter(c => c !== this); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k]; }
    focus() { document.activeElement = this; }
    click() { this.onclick?.(); }
    matches(s) { return s.startsWith('#') ? this.id === s.slice(1) : s === '[data-key]' ? !!this.dataset.key : s === '[data-id]' ? !!this.dataset.id : s.startsWith('.') ? this.classList.contains(s.slice(1)) : s === '[role="tab"]' ? this.attrs.role === 'tab' : this.tagName === s; }
    closest(s) { return s.split(',').some(x => this.matches(x)) ? this : this.parentNode?.closest(s) || null; }
    querySelectorAll(s) { return this.children.flatMap(c => [...(s.split(',').some(x => c.matches(x)) ? [c] : []), ...c.querySelectorAll(s)]); }
    querySelector(s) { return this.querySelectorAll(s)[0] || null; }
    addEventListener(k, fn) { const prev = this.events[k]; this.events[k] = prev ? e => { prev(e); fn(e); } : fn; }
    reportValidity() { return true; }
  }
  const html = fs.readFileSync(path.join(__dirname, '../pages/schedules-panel.html'), 'utf8'), nodes = {};
  for (const m of html.matchAll(/<([a-z]+)[^>]*\bid="([^"]+)"/g)) { const n = new Node(m[1]); n.id = m[2]; nodes[n.id] = n; }
  const $ = id => nodes[id], root = $('routineEditor');
  a.equal($('scheduleEnabled'), undefined, 'Enabled is a list switch, not a form field');
  for (const id of ['routineName', 'routineGoal', 'routineTriggers', 'routineTest', 'routineSave', 'scheduleStart']) root.append($(id));
  const limits = $('scheduleLimits'); root.append(limits); for (const id of ['routineMaxSpend', 'routineDailySpend', 'routineMaxSteps', 'routineMaxMinutes']) limits.append($(id));
  for (const id of ['scheduleRunNow', 'scheduleEdit', 'scheduleDelete']) $('scheduleMenu').append($(id));
  for (const id of ['routineMaxSpend', 'routineDailySpend', 'routineMaxSteps', 'routineMaxMinutes']) a.match(html, new RegExp('id="' + id + '"[^>]*placeholder="No limit"'));
  a.doesNotMatch(html.slice(html.indexOf('id="routineMaxSpend"'), html.indexOf('</details>')), /required/, 'every cap may be left empty');
  const listeners = {}, events = {}, history = [{ id: 'run', routine: 'routine-' + 'a'.repeat(36), name: 'Panel fixture', status: 'done', at: 100, cost: .004, summary: '<script>safe text</script>', replays: [] }];
  let r = { ...Q.draft(input), id: history[0].routine, version: 1, clocks: [{ next: Date.now() + 3 * 3600e3 + 1000 }], triggerText: 'Weekdays at 9:00' }, runs = 0, removes = 0, saves = 0, saved;
  const copy = x => structuredClone(x);
  const window = { EpochScheduleFields: fields, scrollTo() {}, epoch: { routines: {
    list: async () => ({ ok: true, routines: r ? [copy(r)] : [], zone: 'Europe/Lisbon', paused: false }), runs: async () => ({ ok: true, runs: copy(history) }),
    test: async () => ({ ok: true }), save: async (value, id, version) => { saves++; saved = value; a.equal(version, r.version); r = { ...r, ...value, version: version + 1 }; return { ok: true, routine: copy(r) }; },
    remove: async () => { removes++; r = null; return { ok: true }; }
  }, schedules: { pause: async (_id, _version, paused) => { r.paused = paused; r.version++; return { ok: true }; }, run: async () => { runs++; return { ok: false, message: 'Execution is off in test mode' }; }, chat: async () => ({ ok: true }) }, sidebar: { close() {} }, on: (name, fn) => { events[name] = fn; } } };
  document = { createElement: tag => new Node(tag), getElementById: $, activeElement: null, addEventListener: (name, fn) => { listeners[name] = fn; } };
  const context = vm.createContext({ window, document, structuredClone, setInterval() {}, URL, Intl });
  for (const file of ['routines-editor.js', 'schedules-panel.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../pages', file), 'utf8'), context);
  await window.EpochSchedules.refresh();
  const row = () => $('scheduleList').querySelector('[data-id]'), key = (k, target) => listeners.keydown({ key: k, target, preventDefault() {} });
  a.ok(row().textContent.includes('Panel fixture')); a.ok(row().textContent.includes('In 4 h · Done'), row().textContent + ': a row reads name, next run and a quiet status');
  a.equal(row().querySelector('input').checked, true);
  // A new schedule: only a goal and when; a daily trigger at the next half hour in the default zone, and closed Limits.
  $('scheduleNew').onclick();
  const t = $('routineTriggers').children[0];
  a.equal(t.querySelector('select').value, 'daily'); a.match(t.querySelector('[data-key]').value, /^([01]\d|2[0-3]):[0-5]\d$/);
  a.equal(t.querySelectorAll('[data-key]')[1].value, 'Europe/Lisbon'); a.equal(t.querySelector('.zone-text').textContent, 'Europe/Lisbon');
  a.equal(limits.open, false); a.equal($('scheduleLimitsText').textContent, ''); a.equal($('scheduleNew').hidden, true, 'one primary action in the form');
  $('scheduleBack').onclick();
  row().querySelector('.schedule-open').onclick(); a.equal($('routineName').value, input.name); a.equal($('routineSave').disabled, true);
  for (const id of ['routineMaxSpend', 'routineDailySpend', 'routineMaxSteps', 'routineMaxMinutes']) a.equal($(id).value, '', 'an empty cap shows an empty field');
  // Name is optional: an empty name is derived from the goal.
  $('routineName').value = ''; $('routineGoal').value = 'Review the fixture. Then report'; root.events.input(); a.equal($('routineSave').disabled, true);
  await $('routineTest').onclick(); a.equal($('routineSave').disabled, false);
  await root.onsubmit({ preventDefault() {} }); a.equal(saves, 1); a.equal($('scheduleStatus').textContent, 'Schedule saved');
  a.equal(saved.name, 'Review the fixture'); a.deepEqual({ ...saved.budgets }, { steps: null, minutes: null, spend: null, daily: null }); a.equal(saved.paused, false);
  $('routineMaxSpend').value = '0.5'; $('routineMaxSteps').value = '40'; root.events.input({ target: $('routineMaxSpend') });
  await $('routineTest').onclick(); await root.onsubmit({ preventDefault() {} }); a.equal(saves, 2); a.deepEqual({ ...saved.budgets }, { steps: 40, minutes: null, spend: 0.5, daily: null });
  a.equal($('scheduleLimitsText').textContent, '$0.50 a run · 40 steps');
  window.EpochSchedules.show('list');
  // The row menu: Run now and Delete both confirm first; Escape returns focus to the menu button.
  const more = () => row().querySelector('.schedule-more');
  more().onclick(); a.equal($('scheduleMenu').hidden, false); a.equal(document.activeElement, $('scheduleRunNow')); a.equal(more().getAttribute('aria-expanded'), 'true');
  $('scheduleRunNow').onclick(); a.equal(runs, 0); a.equal(document.activeElement, $('scheduleCancel')); a.equal($('scheduleMenu').hidden, true);
  a.equal($('scheduleListView').inert, true); key('Escape', $('scheduleCancel'));
  a.equal($('scheduleListView').inert, false); a.equal(document.activeElement, more()); a.equal(runs, 0);
  more().onclick(); key('Escape', $('scheduleRunNow')); a.equal($('scheduleMenu').hidden, true); a.equal(document.activeElement, more());
  more().onclick(); $('scheduleDelete').onclick(); a.equal(removes, 0); $('scheduleCancel').onclick(); a.equal(removes, 0);
  more().onclick(); $('scheduleRunNow').onclick(); await $('scheduleAccept').onclick(); a.equal(runs, 1); a.ok($('scheduleStatus').textContent.includes('test mode'));
  more().onclick(); $('scheduleEdit').onclick(); a.equal($('scheduleDetail').hidden, false); a.equal($('routineGoal').value, 'Review the fixture. Then report');
  window.EpochSchedules.show('list'); const toggle = row().querySelector('input'); toggle.checked = false; await toggle.onchange();
  a.equal(r.paused, true); a.ok($('scheduleList').textContent.includes('Paused'));
  window.EpochSchedules.show('runs'); a.ok($('scheduleRuns').textContent.includes('<script>safe text</script>'));
  const run = $('scheduleRuns').querySelector('.run-open'), detail = $('scheduleRuns').querySelector('.run-detail');
  a.ok(run.textContent.includes('Done') && run.textContent.includes('$0.0040')); a.equal(detail.hidden, true); run.onclick(); a.equal(detail.hidden, false); a.equal(run.getAttribute('aria-expanded'), 'true');
  window.EpochSchedules.show('list'); more().onclick(); $('scheduleDelete').onclick(); await $('scheduleAccept').onclick(); a.equal(removes, 1); a.ok($('scheduleList').textContent.includes('No schedules yet'));
}
async function editor() {
  const elements = Object.fromEntries(['routineTest', 'routineSave'].map(id => [id, { disabled: false }])), listeners = {}, status = {}, window = {};
  const root = { querySelector: s => elements[s.slice(1)], reportValidity: () => true, addEventListener: (name, fn) => { listeners[name] = fn; } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/routines-editor.js'), 'utf8'), { window, document: {} });
  let value = { goal: 'Original' }, resolve, saves = 0;
  const session = window.EpochRoutineEditor.session({ root, status, current: () => ({ id: 'fixture', version: 2 }), value: () => value,
    api: { test: () => new Promise(r => { resolve = r; }), save: async (v, id, version) => { saves++; a.equal(id, 'fixture'); a.equal(version, 2); return { ok: true }; } }, saved() {} });
  const first = elements.routineTest.onclick(); a.equal(session.busy(), true); value = { goal: 'Edited while testing' }; listeners.input(); resolve({ ok: true }); await first; a.equal(elements.routineSave.disabled, true);
  const second = elements.routineTest.onclick(); resolve({ ok: true }); await second; a.equal(elements.routineSave.disabled, false);
  await root.onsubmit({ preventDefault() {} }); a.equal(saves, 1); a.equal(session.busy(), false);
  listeners.change(); await root.onsubmit({ preventDefault() {} }); a.equal(saves, 1);
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { fs.rmSync(root, { recursive: true, force: true }); });
