// The production DOM parser, every streaming prefix, and offline adversarial inputs.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const markdown = require('../pages/chat-markdown'), fixtures = require('./fixtures/w6-markdown.json');
class Node {
  constructor(tag = '#text', text = '') { this.tagName = tag.toUpperCase(); this.childNodes = []; this.attrs = {}; this.dataset = {}; this.text = text; this.className = ''; }
  set innerHTML(_) { throw new Error('HTML insertion is forbidden'); }
  set textContent(value) { this.text = String(value); this.childNodes = []; }
  get textContent() { return this.text + this.childNodes.map(n => n.textContent).join(''); }
  get firstChild() { return this.childNodes[0]; }
  get lastChild() { return this.childNodes.at(-1); }
  append(...nodes) { for (const node of nodes) { if (node.tagName === '#FRAGMENT') { this.append(...node.childNodes.slice()); continue; } node.remove(); node.parentNode = this; this.childNodes.push(node); } }
  remove() { if (this.parentNode) this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1); this.parentNode = null; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  addEventListener(name, handler) { this['on' + name] = handler; }
}
const document = { createElement: tag => new Node(tag), createTextNode: text => new Node('#text', text), createDocumentFragment: () => new Node('#fragment') };
const all = (node, tag) => node.childNodes.flatMap(n => [...(n.tagName === tag.toUpperCase() ? [n] : []), ...all(n, tag)]);
const render = (source, streaming = false) => markdown.render(source, { document, streaming });
const snapshot = n => ({ tag: n.tagName, text: n.text, cls: n.className, attrs: n.attrs, href: n.href, checked: n.checked, children: n.childNodes.map(snapshot) });
function validate(tree) {
  const allowed = new Set('#FRAGMENT #TEXT P H1 H2 H3 H4 HR BLOCKQUOTE UL OL LI INPUT DIV TABLE THEAD TBODY TR TH TD PRE CODE EM STRONG S BR A'.split(' '));
  const seen = new Set(), pending = [tree];
  while (pending.length) {
    const node = pending.pop(); assert.ok(!seen.has(node), 'tree has no cycles or reused nodes'); seen.add(node); assert.ok(allowed.has(node.tagName), node.tagName);
    for (const child of node.childNodes) { assert.equal(child.parentNode, node); pending.push(child); }
    for (const key of Object.keys(node.attrs)) assert.ok(['aria-label', 'scope', 'role'].includes(key), key);
    if (node.tagName === 'A') { assert.ok(/^https?:\/\//.test(node.href)); assert.equal(node.target, '_blank'); assert.equal(node.rel, 'noopener noreferrer'); }
    if (node.tagName === 'INPUT') { assert.equal(node.type, 'checkbox'); assert.equal(node.disabled, true); }
  }
}
for (const [name, source] of Object.entries(fixtures)) {
  const complete = render(source); validate(complete);
  for (let i = 0; i <= source.length; i++) validate(render(source.slice(0, i), true));
  assert.deepEqual(snapshot(render(source)), snapshot(complete), name + ' final parse is independent of chunks');
}
const owner = render(fixtures.owner), table = all(owner, 'table')[0];
assert.equal(all(table, 'thead').length, 1); assert.equal(all(table, 'tbody').length, 1); assert.equal(all(table, 'th').length, 3); assert.equal(all(table, 'td').length, 6);
assert.equal(all(table, 'th')[1].textContent, 'Terra @ effort max');
const strong = all(owner, 'strong').find(n => n.textContent.startsWith('max effort'));
assert.equal(all(strong, 'em')[0].textContent, 'standard-mode'); assert.ok(!owner.textContent.includes('**'));
const emphasis = render(fixtures.emphasis);
assert.ok(all(emphasis, 'em').some(n => all(n, 'strong').length)); assert.ok(all(emphasis, 'strong').some(n => all(n, 'em').length));
assert.equal(all(emphasis, 'strong').length, 7); assert.equal(all(emphasis, 'em').length, 6); assert.equal(all(emphasis, 's').length, 1);
assert.ok(emphasis.textContent.includes('snake_case and word__part__word'));
const mixed = render('**foo*bar** and *foo**bar*');
assert.equal(all(mixed, 'strong')[0].textContent, 'foo*bar'); assert.equal(all(mixed, 'em')[0].textContent, 'foo**bar');
assert.equal(all(render('- One\n\n- Two'), 'ul').length, 1, 'blank lines keep list siblings together');
assert.deepEqual(all(render('- [ ]\n- [x]'), 'input').map(n => n.checked), [false, true]);
assert.equal(all(render('**https://example.test**'), 'a').length, 1);
const aligned = render(fixtures.table);
assert.deepEqual(all(aligned, 'th').map(n => n.className), ['align-left', 'align-center', 'align-right']);
assert.equal(all(aligned, 'code')[0].textContent, 'a|b'); assert.equal(all(aligned, 'a').length, 1);
const tasks = render(fixtures.tasks);
assert.deepEqual(all(tasks, 'input').map(n => n.checked), [false, true, true]); assert.equal(all(tasks, 'ul').length, 2); assert.equal(all(tasks, 'ol').length, 1);
for (const item of all(tasks, 'li').filter(n => n.className === 'task-item')) {
  assert.equal(item.firstChild.tagName, 'INPUT');
  assert.equal(item.childNodes[1].tagName, '#TEXT', 'task label stays inline after its checkbox');
}
const markdownCss = fs.readFileSync(require.resolve('../pages/chat-markdown.css'), 'utf8');
const taskStyle = markdownCss.match(/\.md \.task-item > input\s*\{([^}]+)\}/)[1];
assert.match(taskStyle, /display:\s*inline-grid\s*;/, 'task checkbox keeps the LED grid inline');
assert.match(taskStyle, /padding:\s*0\s*;/, 'task checkbox overrides Docs text-field padding');
assert.match(taskStyle, /vertical-align:\s*middle\s*;/);
assert.match(taskStyle, /margin:\s*0 7px 0 -20px\s*;/, 'task labels keep their list indent and checkbox gap');
for (const page of ['docs', 'notes-panel', 'chat']) {
  assert.ok(fs.readFileSync(require.resolve('../pages/' + page + '.html'), 'utf8').includes('href="chat-markdown.css"'), page + ' uses shared task styles');
}
const blocks = render(fixtures.blocks);
for (let i = 1; i <= 4; i++) assert.equal(all(blocks, 'h' + i).length, 1);
assert.equal(all(blocks, 'blockquote').length, 1); assert.equal(all(blocks, 'hr').length, 1); assert.equal(all(blocks, 'br').length, 1);
assert.equal(all(blocks, 'ol')[0].start, 3);
const code = render(fixtures.code);
assert.equal(all(code, 'pre').length, 2); assert.equal(all(code, 'code')[0].textContent, 'inline *code*');
assert.equal(all(render(fixtures.links), 'a').length, 4); assert.equal(all(render(fixtures.xss), 'a').length, 0);
assert.equal(all(render('<https://example.test/**path**>'), 'a')[0].textContent, 'https://example.test/**path**');
assert.equal(render(fixtures.xss).textContent, fixtures.xss);
assert.equal(all(render(fixtures.unclosedFence), 'pre').length, 0); assert.equal(render(fixtures.unclosedFence).textContent, fixtures.unclosedFence);
assert.equal(all(render(fixtures.table, true), 'table').length, 0); assert.equal(all(render(fixtures.table + '\n', true), 'table').length, 1);
assert.equal(all(render(fixtures.unfinished, true), 'table').length, 0);
assert.equal(render('| **Header** | Other |\n|-', true).textContent, '| **Header** | Other |\n|-');
assert.equal(all(render('A | B\n- | -\nx | y'), 'table').length, 1);
for (const url of ['javascript:alert(1)', 'data:text/html,x', '//example.test', 'https://', 'https://a.test/\nonerror=x']) assert.equal(markdown.safeUrl(url), null);
const calls = [], copies = [];
markdown.render('[Epoch](https://example.test)\n\n```js\noriginal **code**\n```', { document, link: (text, url) => { calls.push(url); return document.createElement('a'); }, codeBlock: (lang, text) => { copies.push({ lang, text }); return document.createElement('div'); } });
assert.deepEqual(calls, ['https://example.test/']); assert.deepEqual(copies, [{ lang: 'js', text: 'original **code**' }]);
// The shared chat path passes streaming state and retains the original message text.
const chatSource = fs.readFileSync(require.resolve('../pages/chat'), 'utf8'), html = fs.readFileSync(require.resolve('../pages/chat.html'), 'utf8');
assert.ok(html.indexOf('src="chat-markdown.js"') < html.indexOf('src="chat.js"'));
assert.ok(chatSource.includes('md(text.slice(from), !!m.streaming)')); assert.ok(!chatSource.includes('requestAnimationFrame'));
const opened = [], timers = [];
const actionContext = vm.createContext({ document, S: { chatId: null }, el: (tag, cls, text, ...children) => { const node = document.createElement(tag); node.className = cls || ''; if (text != null) node.textContent = text; node.append(...children); return node; }, button: (text, cls, label, handler) => { const node = document.createElement('button'); node.textContent = text; node.onclick = handler; return node; }, api: { openLink: url => { opened.push(url); return Promise.resolve({ ok: true }); } }, call: p => p, navigator: { clipboard: { writeText: text => copies.push(text) } }, setTimeout: fn => timers.push(fn) });
vm.runInContext(chatSource.slice(chatSource.indexOf('function link('), chatSource.indexOf('function md(')), actionContext);
const actions = markdown.render('[Epoch](https://example.test)\n\n```js\noriginal **code**\n```', { document, link: actionContext.link, codeBlock: actionContext.codeBlock });
all(actions, 'a')[0].onclick({ preventDefault() {} });
const copyFinished = all(actions, 'button')[0].onclick();
assert.deepEqual(opened, ['https://example.test/']); assert.equal(copies.at(-1), 'original **code**');
let pending, painted = 0;
const paint = vm.runInNewContext(chatSource.slice(chatSource.indexOf('let frame ='), chatSource.indexOf('// ---------- the sidebar')) + ';paintLive', { setTimeout: fn => { pending = fn; return 1; }, S: { live: { messageId: 'reply' }, messages: [{ id: 'reply' }] }, replyNode: () => ({}), near: () => false, fillReply: () => painted++ });
paint(); paint(); pending(); assert.equal(painted, 1, 'hidden replies paint with a coalesced timer');
// Work remains linear on long unmatched markers, brackets, fences and table rows.
const start = performance.now();
for (const source of ['<'.repeat(65536), '['.repeat(65536), '*a '.repeat(16000), '`'.repeat(65536), '*'.repeat(32000) + 'x' + '*'.repeat(32000), ' '.repeat(64000) + 'x', '# a' + ' '.repeat(64000) + 'x', 'https://('.repeat(6500), '| A | B |\n|---|---|\n' + '| x | y |\n'.repeat(6000)]) validate(render(source, true));
assert.ok(performance.now() - start < 5000, '64k replies render without pathological rescanning');
let seed = 7;
const alphabet = '*_~`[]()<>!|\\\n abc123';
for (let i = 0; i < 500; i++) {
  let text = '';
  for (let j = 0; j < 80; j++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; text += alphabet[seed % alphabet.length]; }
  validate(render(text)); validate(render(text, true));
}
copyFinished.then(() => {
  assert.equal(all(actions, 'button')[0].textContent, 'Copied'); timers[0]();
  assert.equal(all(actions, 'button')[0].textContent, 'Copy');
  console.log('w6 markdown self-check ok · fixtures, all prefixes, safe DOM, streaming and 64k inputs');
}).catch(e => { console.error(e); process.exitCode = 1; });
