// Offline schedule tools, exact owner approvals and the real chat dispatcher, with disposable profile paths.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const Q = require('../schedules-chat'), R = require('../routines'), F = require('../routine-format');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w6-sched-')), P = { id: 'w6-sched', dir: root };
const input = { name: 'Fixture check', goal: 'Check the example fixture', trigger: { kind: 'weekday', time: '09:00', zone: 'Europe/Lisbon' }, startUrl: 'https://example.test/' };
async function main() {
  const store = R.of(P); let runs = 0, updates = 0;
  const service = Q.create(P, { store: () => store, run: async () => { runs++; }, isTest: () => true, update: () => { updates++; } });
  const defaults = F.clean({ name: 'Defaults', goal: 'Check', steps: ['Check'] }).budgets;
  a.deepEqual(Q.draft(input).budgets, defaults);
  // §164: a chat draft with no caps has no per-schedule limits, and says so on its card.
  a.deepEqual(defaults, { steps: null, minutes: null, spend: null, daily: null }); a.equal(Q.capsText(Q.draft(input).budgets), 'No limits');
  a.deepEqual(Q.draft({ ...input, caps: { daily: 3, minutes: 5 } }).budgets, { steps: null, minutes: 5, spend: null, daily: 3 });
  a.equal(Q.capsText(Q.draft({ ...input, caps: { daily: 3, minutes: 5 } }).budgets), 'Up to $3 a day · 5 minutes');
  a.equal(Q.capsText({ spend: null, daily: null, steps: 12, minutes: null }), '12 steps');
  a.equal(Q.phrase(input.trigger), 'Every weekday at 9:00 · Europe/Lisbon');
  for (const [t, label] of [[{ kind: 'open' }, 'When this profile opens'], [{ kind: 'hours', hours: 1 }, 'Every 1 hour'], [{ kind: 'hours', hours: 3 }, 'Every 3 hours'], [{ kind: 'daily', time: '00:05', zone: 'UTC' }, 'Every day at 0:05 · UTC'], [{ kind: 'weekly', time: '18:00', zone: 'Europe/Lisbon', day: 0 }, 'Every Sunday at 18:00 · Europe/Lisbon']]) a.equal(Q.phrase(t), label);
  a.equal(Q.phrase({ kind: 'change', url: 'https://example.test', selector: '#value', minutes: 5 }), 'When https://example.test/ changes · #value · Check every 5 minutes');
  a.equal(Q.capsText({ spend: .2, daily: 1, steps: 5, minutes: 2 }), 'Up to $0.20 a run, $1 a day · 5 steps · 2 minutes');
  a.ok(Q.capsText({ spend: .204, daily: 1, steps: 5, minutes: 2 }).includes('$0.204 a run'), 'the approval never understates a fractional-cent cap');
  a.equal(Q.NOTE, undefined, 'schedule cards carry no helper note');
  for (const patch of [{ name: '' }, { goal: '' }, { name: 'Bad\nname' }, { startUrl: 'file:///tmp/private' }, { startUrl: 'https://owner:secret@example.test' }, { permissions: ['*'] }, { grants: { away: true } }, { caps: { spend: 101 } }, { caps: { steps: 1.5 } }, { caps: { unattended: true } }, { trigger: { kind: 'weekday', time: '9:00', zone: 'Europe/Lisbon' } }, { trigger: { kind: 'weekday', time: '09:00', zone: 'bad/zone' } }, { trigger: { kind: 'weekly', time: '09:00', zone: 'UTC', day: 1.5 } }, { trigger: { kind: 'change', url: 'https://example.test', selector: '', minutes: 5 } }, { trigger: { kind: 'change', url: 'https://example.test', selector: '#v', minutes: 4 } }, { trigger: { kind: 'hours', hours: 0 } }, { trigger: { kind: 'open', permissions: ['*'] } }]) a.throws(() => Q.draft({ ...input, ...patch }));
  const turn = (name, value = {}, state = {}) => {
    const message = { id: 'mtest' }, chatId = '0123456789abcdef';
    const result = service.call(name, value, { chatId, message, state });
    return { message, result, approval: accept => ({ chatId, messageId: message.id, token: message.scheduleCards[0].token, accept }) };
  };
  let turn1 = turn('create_schedule', input);
  a.equal(turn1.result.status, 'awaiting owner confirmation'); a.equal(store.state.routines.length, 0); a.equal(fs.existsSync(path.join(root, 'routines.json')), false);
  a.ok(!JSON.stringify(turn1.result).includes('token'), 'the model never sees approval tokens');
  a.equal(turn1.message.scheduleCards[0].tainted, false);
  await a.rejects(() => service.confirm({ ...turn1.approval(true), caps: { spend: 100 } }, turn1.message));
  await a.rejects(() => service.confirm({ ...turn1.approval(true), chatId: 'fedcba9876543210' }, turn1.message));
  turn1.message.streaming = true; await a.rejects(() => service.confirm(turn1.approval(true), turn1.message)); delete turn1.message.streaming;
  await service.confirm(turn1.approval(false), turn1.message); a.equal(store.state.routines.length, 0);
  await a.rejects(() => service.confirm(turn1.approval(true), turn1.message));
  turn1 = turn('create_schedule', input, { tabTainted: true }); a.equal(turn1.message.scheduleCards[0].tainted, true); a.ok(Q.TAINT === 'From page content');
  await service.confirm(turn1.approval(true), turn1.message); a.equal(store.state.routines.length, 1);
  const saved = store.state.routines[0], clocks = JSON.stringify(saved.clocks); a.deepEqual(saved.budgets, defaults); a.equal(saved.permissions, undefined); a.equal(saved.sites[0], 'https://example.test');
  a.equal(fs.statSync(path.join(root, 'routines.json')).mode & 0o777, 0o600);
  await a.rejects(() => service.confirm(turn1.approval(true), turn1.message), /expired/);
  a.equal(turn('list_schedules').result.schedules[0].id, saved.id);
  for (const name of ['pause_schedule', 'resume_schedule', 'delete_schedule', 'run_schedule_now']) {
    a.throws(() => turn(name, { id: '../wrong' })); a.throws(() => turn(name, { id: saved.id, permissions: ['*'] }));
  }
  const originalVersion = saved.version;
  let op = turn('pause_schedule', { id: saved.id }); a.equal(saved.paused, false); await service.confirm(op.approval(true), op.message); a.equal(saved.paused, true); a.equal(saved.version, originalVersion + 1); a.throws(() => store.save(Q.draft(input), saved.id, originalVersion), /changed/);
  op = turn('resume_schedule', { id: saved.id }); await service.confirm(op.approval(true), op.message); a.equal(saved.paused, false); a.equal(JSON.stringify(saved.clocks), clocks);
  saved.failures = 3; saved.paused = true; op = turn('resume_schedule', { id: saved.id }); await a.rejects(() => service.confirm(op.approval(true), op.message), /test and save/); a.equal(saved.paused, true); saved.failures = 0;
  op = turn('run_schedule_now', { id: saved.id }); await a.rejects(() => service.confirm(op.approval(true), op.message), /test mode/); a.equal(runs, 0);
  const live = Q.create(P, { store: () => store, run: async () => { runs++; return { ok: false, error: 'paused' }; } });
  const message = { id: 'mrun' }; live.call('run_schedule_now', { id: saved.id }, { chatId: 'run', message, state: {} }); a.equal(runs, 0); await live.confirm({ chatId: 'run', messageId: message.id, token: message.scheduleCards[0].token, accept: true }, message); a.equal(runs, 1); await new Promise(r => setImmediate(r)); a.equal(message.scheduleCards[0].error, 'Schedules are paused');
  op = turn('delete_schedule', { id: saved.id }); await service.confirm(op.approval(false), op.message); a.equal(store.state.routines.length, 1);
  op = turn('delete_schedule', { id: saved.id }); saved.goal = 'Changed'; await a.rejects(() => service.confirm(op.approval(true), op.message), /changed/); a.equal(store.state.routines.length, 1);
  op = turn('delete_schedule', { id: saved.id }); await service.confirm(op.approval(true), op.message); a.equal(store.state.routines.length, 0); a.ok(updates >= 4);
  const late = turn('create_schedule', input); service.finish(late.message, { viewTainted: true }); a.equal(late.message.scheduleCards[0].tainted, true);
  service.clear(); await a.rejects(() => service.confirm(late.approval(true), late.message), /expired/);
  const stopped = turn('create_schedule', input); service.finish(stopped.message, {}, true); await a.rejects(() => service.confirm(stopped.approval(true), stopped.message), /expired/);
  const privateDir = path.join(root, 'private'), privateService = Q.create({ id: 'private', dir: privateDir, incognito: true });
  a.throws(() => privateService.call('create_schedule', input, { message: {}, state: {} }), /private/);
  await a.rejects(() => privateService.confirm({}, {}), /private/); a.equal(fs.existsSync(privateDir), false);
  a.ok(require('../incognito').OFF_CHANNELS.includes('schedules:'));
  const handlers = {}, interval = global.setInterval; let timers = 0;
  try { global.setInterval = () => { timers++; a.fail('test modes must not start a scheduler'); }; R.register({ isTest: true, handle: (name, fn, from) => { handlers[name] = { fn, from }; } }); } finally { global.setInterval = interval; }
  a.equal(timers, 0); a.deepEqual(handlers['schedules:open'].from, ['settings', 'ghosts', 'shell', 'chat']);
  await renderer();
  await chatDispatch();
  console.log('w6 schedules self-check ok');
}
async function renderer() {
  const vm = require('node:vm'); let calls = 0, focused;
  class Node {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.style = {}; this.textContent = ''; this.value = ''; }
    append(...nodes) { this.children.push(...nodes); }
    setAttribute(k, v) { this[k] = v; }
    focus() { focused = this; document.activeElement = this; }
    setSelectionRange() {}
    dispatchEvent() {}
    querySelectorAll(selector) { return this.children.flatMap(n => [n, ...n.querySelectorAll(selector)]).filter(n => n.tagName === 'BUTTON' && (!selector.includes(':disabled') || !n.disabled)); }
  }
  const nodes = Object.fromEntries(['input', 'scheduleThis', 'attachmentMenu', 'addAttachment'].map(k => [k, new Node('div')]));
  const document = { createElement: tag => new Node(tag), getElementById: id => nodes[id], activeElement: null };
  const window = { epochPanelPresets: { addMasks() {}, symbol: () => '<svg></svg>' }, epochChat: { schedule: async () => { calls++; return { ok: true }; } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/chat-schedules.js'), 'utf8'), { window, document, CSS: { escape: x => x }, Event: class {} });
  const value = Q.draft(input), message = { id: 'm', scheduleCards: [{ token: 'a'.repeat(48), action: 'create_schedule', name: '<script>untrusted</script>', goal: value.goal, trigger: Q.phrase(value.triggers[0]), caps: Q.capsText(value.budgets), tainted: true, status: 'pending', symbols: Q.SYMBOLS }] };
  const [box] = window.EpochChatSchedules.render(message, 'chat'), buttons = box.querySelectorAll('button');
  a.equal(buttons[0].textContent, 'Save schedule'); a.equal(buttons[1].textContent, 'Cancel');
  a.ok(box.children.some(n => n.textContent === Q.TAINT));
  a.ok(!box.children.some(n => n.className === 'schedule-note'));
  for (const text of [value.goal, Q.phrase(value.triggers[0]), Q.capsText(value.budgets)]) a.ok(box.children.some(n => n.textContent === text));
  a.equal(box.children[0].children[1].textContent, '<script>untrusted</script>', 'model text is only textContent');
  await buttons[0].onclick({ isTrusted: false }); a.equal(calls, 0);
  buttons[0].focus(); box.onkeydown({ key: 'ArrowRight', preventDefault() {} }); a.equal(focused, buttons[1]);
  box.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} }); a.equal(focused, nodes.input);
  await buttons[0].onclick({ isTrusted: true }); a.equal(calls, 1); a.equal(focused, nodes.input);
  nodes.input.value = 'Check the fixture'; nodes.scheduleThis.onclick(); a.equal(nodes.input.value, 'Schedule: Check the fixture');
  nodes.scheduleThis.onclick(); a.equal(nodes.input.value, 'Schedule: Check the fixture');
}
async function chatDispatch() {
  const chat = require('../chat-store'), providers = require('../providers'), agent = require('../agent');
  const settings = require('../settings-store').create({}); settings.set('ai', { provider: 'openrouter', model: 'deepseek-fixture', mode: 'paid' });
  const fetch = globalThis.fetch, browser = agent.browserTools; let step = 0, c;
  const safe = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async s => Buffer.from(s), decryptStringAsync: async b => ({ result: b.toString() }) };
  try {
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body); a.ok(body.tools.some(t => t.function.name === 'create_schedule'));
      const delta = step++ === 0 ? { tool_calls: [{ index: 0, id: 'draft', function: { name: 'create_schedule', arguments: JSON.stringify(input) } }] } : { content: 'Review the schedule below.' };
      return new Response('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: step === 1 ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10 } }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    };
    agent.browserTools = () => ({ tabs: () => [], close() {}, tabCommand() {} });
    chat._setDeps({ settings, keys: { ready: Promise.resolve(), get: () => 'fixture' }, providers, agent: { READ_PAGE_JS: '' }, tabs: { list: () => ({ tabs: [] }), activeId: () => null }, safe: () => safe, usage: { capGate: async () => 'ok', record() {} } });
    chat.register({ isTest: true, handle() {}, sendTo() {} });
    c = chat.create({ profile: P, userData: root }); await c.ready;
    const result = await c.send({ text: 'Schedule: check the fixture every weekday at 9', provider: 'openrouter', model: 'deepseek-fixture' });
    a.equal(result.ok, true, JSON.stringify(result));
    const reply = (await c.getChat(result.chatId)).chat.messages.at(-1); a.equal(reply.scheduleCards.length, 1); a.equal(R.of(P).state.routines.length, 0);
    await c.queue; a.ok(!fs.readFileSync(path.join(root, 'chats.bin'), 'utf8').includes('scheduleCards'), 'draft cards and tokens are not persisted');
    await c.confirmSchedule({ chatId: result.chatId, messageId: reply.id, token: reply.scheduleCards[0].token, accept: true }); a.equal(R.of(P).state.routines.length, 1);
    a.equal((await c.getChat(result.chatId)).chat.messages.at(-1).scheduleCards[0].status, 'saved');
  } finally { if (c) { await c.queue; c.dispose(); } agent.browserTools = browser; chat._setDeps(null); globalThis.fetch = fetch; }
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { fs.rmSync(root, { recursive: true, force: true }); });
