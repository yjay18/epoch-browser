// Production transcript rendering and persistence, with a tiny DOM and disposable storage only.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const steps = require('../chat-steps'), symbols = require('../data/chat-steps-symbols.json');
class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.attrs = {}; this.style = {}; this.className = ''; this.text = ''; }
  get classList() { return { contains: name => this.className.split(' ').includes(name), add: name => { this.className += ' ' + name; } }; }
  get textContent() { return this.text + this.children.map(n => n.textContent).join(''); }
  set textContent(value) { this.text = value; this.children = []; }
  append(...nodes) { for (const n of nodes) { n.parentNode = this; this.children.push(n); } }
  prepend(node) { this.children.unshift(node); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(name, value) { this.attrs[name] = value; }
  getAttribute(name) { return this.attrs[name]; }
  querySelectorAll(selector) { return this.children.flatMap(n => [...(n.classList.contains(selector.slice(1)) ? [n] : []), ...n.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  focus() { document.activeElement = this; }
}
const input = new Node('textarea'), document = { createElement: tag => new Node(tag), getElementById: () => input };
const window = { EpochChatConsent: { render: () => [] }, EpochToolSteps: steps, epochPanelPresets: require('../pages/panel-presets'), EpochChatContext: { render: () => [el('p', 'context-summary', 'Summary')] }, EpochChatSchedules: { render: () => [el('div', 'schedule-card', 'Schedule')] } };
const el = (tag, cls = '', text, ...nodes) => { const node = document.createElement(tag); node.className = cls; if (text) node.textContent = text; node.append(...nodes); return node; };
const S = { messages: [] };
const context = vm.createContext({ window, document, el, S, md: text => el('span', '', text), noteOf: () => '', metaOf: () => 'Model · 10 tokens', liveNode: () => null, undoneMemories: new Set() });
vm.runInContext(fs.readFileSync(require.resolve('../pages/chat-steps'), 'utf8'), context);
const source = fs.readFileSync(require.resolve('../pages/chat'), 'utf8');
vm.runInContext(source.slice(source.indexOf('function fillReply('), source.indexOf('const replyNode =')), context);
const render = (message, node = el('div', 'msg ai')) => { S.messages = [message]; context.fillReply(node, message); return node; };
const key = (block, value, target = block.querySelector('.tool-steps-toggle')) => block.onkeydown({ key: value, target, preventDefault() {} });
async function main() {
  const message = { id: 'fixture', role: 'assistant', text: 'The answer', stepSymbols: symbols, streaming: true }, events = [];
  const record = steps.recorder(message, rows => events.push(structuredClone(rows)));
  let step = record.begin('use_skill', { name: 'browsing' }); record.finish(step);
  for (let i = 0; i < 10; i++) { step = record.begin('read_page', {}); record.read({ title: 'Article ' + i, url: 'https://news.test/private?token=secret#code' }); record.finish(step); }
  for (let i = 0; i < 2; i++) { step = record.begin('skill_call', { skill: 'browsing', action: 'navigate', input: { url: 'model news ' + i } }); record.finish(step); }
  let node = render(message), block = node.children[0], list = block.querySelector('.tool-steps-list');
  assert.equal(block.className, 'tool-steps mono'); assert.equal(node.children[1].className, 'md');
  assert.equal(node.children.at(-1).className, 'meta mono'); assert.equal(block.dataset.open, 'true');
  assert.equal(list.children.length, 5); assert.equal(list.children[0].textContent, '+9 earlier'); assert.ok(list.children.at(-1).classList.contains('tool-step-current'));
  assert.ok(events.some(rows => rows.at(-1).state === 'running')); assert.ok(!JSON.stringify(message.toolSteps).includes('secret'));
  delete message.streaming; node = render(message, node); block = node.children[0];
  const button = block.querySelector('.tool-steps-toggle');
  assert.equal(button.textContent, '1 skill call · Read 10 pages · 2 searches'); assert.equal(button.attrs['aria-expanded'], 'false');
  button.onclick(); assert.equal(button.attrs['aria-expanded'], 'true');
  assert.equal(block.querySelector('.tool-steps-list').children.length, 13); assert.ok(block.textContent.includes('Read Article 0 · news.test'));
  key(block, 'ArrowDown'); assert.equal(document.activeElement.textContent, 'Used browsing'); key(block, 'End'); assert.equal(document.activeElement.textContent, 'Searched model news 1');
  key(block, 'Escape', document.activeElement); assert.equal(button.attrs['aria-expanded'], 'false'); assert.equal(document.activeElement, button);
  key(block, 'Escape'); assert.equal(document.activeElement, input);
  button.onclick(); assert.equal(render(message, node).children[0], block, 'text updates reuse the disclosure and its state');
  assert.equal(render(message).children[0].dataset.open, 'false', 'reopening never restores expansion');
  const old = render({ id: 'old', text: 'Old answer', pageReads: [{ title: 'Old title', current: true }] });
  assert.equal(old.children[0].dataset.open, 'false'); assert.ok(old.textContent.includes('Read Old title')); assert.ok(!old.textContent.includes('Read this page'));
  const legacy = steps.rows({ widgetSteps: [{ title: 'Weather', text: 'Testing “Weather”…' }, { text: 'Test: 10 rows' }] });
  assert.equal(steps.label(legacy[0]), 'Tested “Weather”: 10 rows');
  assert.equal(steps.fromCall('remember'), null);
  assert.equal(steps.fromCall('type', { into: 'Search', text: 'DO-NOT-STORE' }).title, 'Search');
  assert.equal(steps.summary(steps.clean([steps.fromCall('new_tab', { url: 'model news' })])), '1 search · Opened 1 tab');
  assert.equal(steps.fromCall('new_tab', { url: 'https://example.test/private?token=x' }).host, 'example.test');
  assert.equal(steps.label(steps.clean([{ kind: 'view', title: 'Logo', host: 'example.test' }])[0]), 'Viewed Logo · example.test');
  assert.equal(steps.label(steps.clean([{ kind: 'click', title: '<script>https://example.test/private?q=x</script>' }])[0]), 'Clicked <script>example.test</script>');
  assert.equal(steps.clean([{ kind: 'read', title: 'x'.repeat(200), host: 'https://a.test/path?secret=x', url: 'https://private.test' }])[0].title.length, 120);
  for (const url of ['127.0.0.1:8765/private?secret=x', 'localhost/private', 'example.test:8765/private', 'https://owner:secret@example.test/private']) assert.ok(!steps.text(url).includes('private'), url);
  assert.equal(steps.clean([{ kind: 'forged', title: 'bad' }]).length, 0);
  const widgetMessage = {}, widgets = steps.recorder(widgetMessage, () => {}), widgetStep = widgets.begin('refresh_widgets', {});
  for (const title of ['Weather', 'Games']) { widgets.widget({ phase: 'start', title, testing: false }); widgets.widget({ phase: 'done', count: 10, status: title === 'Games' ? 'error' : 'ok' }); }
  widgets.finish(widgetStep); assert.equal(widgetMessage.toolSteps.length, 2); assert.equal(widgetMessage.toolSteps[1].state, 'error');
  for (const name of ['create_schedule', 'list_schedules', 'pause_schedule', 'resume_schedule', 'delete_schedule', 'run_schedule_now']) assert.equal(steps.fromCall(name, {}).kind, 'schedule');
  for (let i = 0; i < 60; i++) { step = record.begin('read_page', {}); record.read({ title: 'Bounded ' + i, url: 'https://bounded.test/path' }); record.finish(step); }
  assert.equal(message.toolSteps.length, 50); assert.equal(message.toolSteps.at(-1).title, 'Bounded 59');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w6-steps-')), chat = require('../chat-store'); let store, privateStore;
  try {
    const safe = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async s => Buffer.from(s), decryptStringAsync: async b => ({ result: b.toString() }) };
    chat._setDeps({ safe: () => safe, settings: { get: key => key === 'chat.retention' ? 'forever' : undefined } });
    const id = 'abcdef0123456789', fixture = { id, title: 'Steps', at: Date.now(), messages: [message, { id: 'legacy', role: 'assistant', text: 'Old answer', pageReads: [{ title: 'Old title', current: true }] }] };
    fs.writeFileSync(path.join(dir, 'chats.bin'), JSON.stringify({ v: 1, chats: [fixture] }));
    store = chat.create({ userData: dir }); await store.ready;
    const loaded = (await store.getChat(id)).chat.messages[0];
    assert.deepEqual(loaded.toolSteps, message.toolSteps); assert.equal(render(loaded).children[0].dataset.open, 'false');
    await store.rename(id, 'Saved steps'); await store.queue; await store.load();
    assert.deepEqual((await store.getChat(id)).chat.messages[0].toolSteps, loaded.toolSteps);
    assert.ok(render((await store.getChat(id)).chat.messages[1]).textContent.includes('Read Old title'));
    privateStore = chat.create({ profile: { id: 'private-steps', incognito: true }, userData: path.join(dir, 'private') }); await privateStore.ready;
    privateStore._chats().push(fixture); await privateStore.rename(id, 'Private steps'); await privateStore.queue;
    assert.equal(fs.existsSync(path.join(dir, 'private')), false);
  } finally { store?.dispose(); privateStore?.dispose(); chat._setDeps(null); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('w6 steps self-check ok');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
