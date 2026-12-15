// Lane A logic and production block handlers: no Electron, real profiles or network.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm'), { EventEmitter } = require('node:events');
const T = require('../pages/docs-editor-tools'), M = require('../pages/docs-blocks'), markdown = require('../pages/chat-markdown');
const { Node, document, window } = require('./docs-dom-fixture')();
window.EpochChatMarkdown = { render: (md, opts) => markdown.render(md, { ...opts, document }) };
vm.runInNewContext(fs.readFileSync(require.resolve('../pages/docs-block-editor'), 'utf8'), { window, document, structuredClone });
const parent = new Node('main'), root = new Node('article'); parent.append(root); let changes = 0;
const editor = window.EpochDocsBlockEditor.mount(root, { change: () => changes++, docExists: () => false, link() {} });
const select = (start, end, block = 0) => editor.restore({ anchor: { block, offset: start }, focus: { block, offset: end } });
for (const [key, shiftKey, tag, source] of [['b', false, 'strong', '**word**'], ['i', false, 'em', '*word*'], ['x', true, 's', '~~word~~'], ['e', false, 'code', '`word`'], ['h', true, 'mark', '==word==']]) {
  editor.set('word'); select(0, 4); const event = { key, shiftKey, metaKey: true, target: root, preventDefault() {}, stopPropagation() {} }; root.onkeydown(event); a.ok(root.querySelector(tag)); a.equal(editor.markdown, source); select(0, 4); root.onkeydown(event); a.equal(editor.markdown, 'word', 'mark toggles off');
}
editor.set('**word**'); select(1, 3); editor.format('strong'); a.equal(editor.markdown, '**w**or**d**', 'removing a mark changes only the selected text');
editor.set('one\n\ntwo'); editor.restore({ anchor: { block: 0, offset: 0 }, focus: { block: 1, offset: 3 } }); editor.format('mark'); a.equal(editor.markdown, '==one==\n\n==two=='); editor.restore({ anchor: { block: 0, offset: 0 }, focus: { block: 1, offset: 3 } }); editor.format('mark'); a.equal(editor.markdown, 'one\n\ntwo');
for (const [tag, delimiter] of [['mark', '=='], ['s', '~~'], ['strong', '**'], ['em', '*']]) {
  editor.set(delimiter + 'one' + delimiter + '\n\ntwo');
  editor.restore({ anchor: { block: 0, offset: 0 }, focus: { block: 1, offset: 3 } }); editor.format(tag);
  a.equal(editor.markdown, delimiter + 'one' + delimiter + '\n\n' + delimiter + 'two' + delimiter, 'mixed selection wraps each ' + tag + ' once');
  a.deepEqual(root.querySelectorAll(tag).map(n => n.textContent), ['one', 'two']);
  editor.set(delimiter + 'one' + delimiter + ' two');
  const paragraph = root.querySelector('[data-block="0"]'); window.getSelection().setBaseAndExtent(paragraph, 0, paragraph, paragraph.childNodes.length); editor.format(tag);
  a.equal(editor.markdown, delimiter + 'one two' + delimiter, 'mixed inline selection removes nested ' + tag + ' wrappers');
}
editor.set('==outer **bold**== and `==code==` and \\=\\=literal\\=\\='); a.equal(root.querySelector('mark').textContent, 'outer bold'); a.equal(root.querySelectorAll('mark').length, 1); a.equal(editor.markdown, '==outer **bold**== and `==code==` and \\=\\=literal\\=\\=');
a.equal(M.pasteHTML('<mark>safe</mark><img src="https://no.test/x">'), '==safe==![](https://no.test/x)');
a.equal(M.pasteHTML('<p>==literal==</p>'), '\\=\\=literal\\=\\=');
const source = '  ## Keep heading ##\r\n\r\nOne _untouched_ target **target** [keep](https://keep.test)\r\n\r\n```js\r\nconst target = "target";\r\n```\r\n\r\n- Parent target\r\n  - Child target\r\n\r\n<raw>target</raw>\r\n';
editor.set(source); const found = T.find(editor.entries(), 'target'); a.equal(found.length, 7); const before = changes;
a.equal(editor.replaceMatches(found, 'value'), true); a.equal(changes, before + 1, 'replace all emits one document history edit');
a.ok(editor.markdown.startsWith('  ## Keep heading ##\r\n\r\nOne _untouched_ value **value** [keep](https://keep.test)\r\n\r\n')); a.ok(editor.markdown.includes('  - Child value')); a.ok(editor.markdown.endsWith('<raw>value</raw>\r\n')); a.equal(editor.markdown, source.replaceAll('target', 'value'), 'unchanged Markdown bytes survive replacements inside code and lists');
for (const source of ['  ## target target ##\r\n', '> target\r\n> target\r\n', '+   target\r\n', '- [X]   target\r\n', '~~~python\r\ntarget\r\n~~~\r\n']) { editor.set(source); editor.replaceMatches(T.find(editor.entries(), 'target'), 'new'); a.equal(editor.markdown, source.replaceAll('target', 'new')); }
editor.set('An _untouched_ link [old target](https://site.test) and target.'); editor.replaceMatches(T.find(editor.entries(), 'target'), 'new'); a.equal(editor.markdown, 'An _untouched_ link [old new](https://site.test) and new.');
editor.set('target target'); const original = editor.markdown; const h = new M.History({ title: 'Note', markdown: original }); editor.replaceMatches(T.find(editor.entries(), 'target'), '**literal**'); h.record({ title: 'Note', markdown: editor.markdown }, 'replace'); a.equal(editor.markdown, '\\*\\*literal\\*\\* \\*\\*literal\\*\\*'); a.equal(h.undo().markdown, original); a.equal(h.redo().markdown, editor.markdown);
editor.set(' | First  | Second   |\r\n | :---- | ----:  |\r\n | target | target    |\r\n'); editor.replaceMatches(T.find(editor.entries(), 'target'), 'new'); a.equal(editor.markdown, ' | First  | Second   |\r\n | :---- | ----:  |\r\n | new | new    |\r\n');
editor.set('| First | Second |\n| --- | --- |\n| target | target |'); editor.replaceMatches(T.find(editor.entries(), 'target'), 'new'); a.match(editor.markdown, /\| new \| new \|/);
for (const replacement of ['new', '|', '*']) {
  const source = ' | First  | Second |\r\n | :---- | ----: |\r\n | a\\|target target | safe |\r\n';
  editor.set(source); editor.replaceMatches(T.find(editor.entries(), 'target'), replacement);
  const expected = source.replaceAll('target', replacement === '|' ? '\\|' : replacement === '*' ? '\\*' : replacement);
  a.equal(editor.markdown, expected, 'replacement preserves escaped cell pipes before keeping source');
  editor.set(editor.markdown); a.equal(editor.state.blocks[0].type, 'table');
  a.equal(editor.entries()[2].text, 'a|' + replacement + ' ' + replacement);
}
for (const replacement of ['*', '`', '==', ' **literal** ']) {
  editor.set('Keep _this_ and `target target`.'); editor.replaceMatches(T.find(editor.entries(), 'target'), replacement);
  a.equal(editor.markdown, 'Keep _this_ and ' + M.codeSpan(replacement + ' ' + replacement) + '.', 'inline code replacements are literal and delimiters stay valid');
  editor.set(editor.markdown); a.equal(root.querySelector('code').textContent, replacement + ' ' + replacement);
}
editor.set('target **target**'); editor.replaceMatches(T.find(editor.entries(), 'target target'), '*'); a.equal(editor.markdown, '\\*', 'cross-wrapper replacement still escapes prose');
editor.set('TARGET target a.b a*b İx target'); a.equal(T.find(editor.entries(), 'target').length, 3); a.equal(T.find(editor.entries(), 'target', true).length, 2); a.equal(T.find(editor.entries(), 'a.b').length, 1); a.equal(T.find(editor.entries(), 'a*b').length, 1); a.equal(T.find(editor.entries(), '').length, 0); a.equal(T.find(editor.entries(), 'x')[0].start, 23);
a.equal(T.words("Hello, world! Don't re-enter 42."), 5); a.equal(T.words(''), 0); a.equal(T.words('日本語 café Привет'), 3); a.equal(T.countLabel(412), '412 words · 2 min');
for (const [lang, code, kind] of [['js', 'const n = 12; // hello', 'comment'], ['ts', 'interface X { value: string }', 'keyword'], ['json', '{"value": 12, "ok": true}', 'number'], ['python', 'def f():\n  return "safe" # comment', 'comment'], ['css', 'body { color: "red"; width: 12px; }', 'property'], ['html', '<p class="x">text</p><!-- inert -->', 'keyword'], ['shell', 'echo "$HOME" # comment', 'string']]) { const tokens = T.tokenize(code, lang); a.ok(tokens.some(t => t.kind === kind), lang); a.ok(tokens.every(t => t.start >= 0 && t.end <= code.length && t.start < t.end)); }
a.deepEqual(T.tokenize('plain text', 'unknown'), []); a.equal(T.tokenize('"return // inert"', 'js').length, 1); a.ok(T.tokenize('a { color: #fff; width: 12px; }', 'css').some(t => t.kind === 'number'));
for (const lang of ['js', 'ts']) {
  const code = 'const n = Math.ceil(item.value - 220); if (n) run("safe"); const text = `hello ${n}`; // quiet';
  const tokens = T.tokenize(code, lang), values = kind => tokens.filter(t => t.kind === kind).map(t => code.slice(t.start, t.end));
  a.deepEqual(values('function'), ['ceil', 'run']); a.deepEqual(values('property'), ['value']);
  a.deepEqual(values('string'), ['"safe"', '`hello ${n}`']); a.deepEqual(values('number'), ['220']);
  a.ok(values('keyword').includes('if')); a.deepEqual(values('comment'), ['// quiet']);
  a.ok(tokens.every(t => !/[();.]/.test(code.slice(t.start, t.end)) || t.kind === 'string'), 'punctuation stays plain');
}
for (const [lang, code, expected] of [
  ['python', 'def greet(user):\n  print(user.name, "hello") # quiet', { greet: 'function', print: 'function', name: 'property', '"hello"': 'string', '# quiet': 'comment' }],
  ['json', '{"title": "hello", "count": 12, "ok": true}', { '"title"': 'property', '"hello"': 'string', '12': 'number', true: 'keyword' }],
  ['css', 'a { font-family: "Geist"; width: calc(12px); } /* quiet */', { 'font-family': 'property', '"Geist"': 'string', calc: 'function', '12': 'number', '/* quiet */': 'comment' }],
  ['html', '<p data-name="hello">text</p><!-- quiet -->', { p: 'keyword', 'data-name': 'property', '"hello"': 'string', '<!-- quiet -->': 'comment' }],
  ['shell', 'curl "$HOME" $FILE 12 # quiet', { curl: 'function', '"$HOME"': 'string', '$FILE': 'property', '12': 'number', '# quiet': 'comment' }]
]) {
  const tokens = T.tokenize(code, lang);
  for (const [value, kind] of Object.entries(expected)) a.ok(tokens.some(t => t.kind === kind && code.slice(t.start, t.end) === value), lang + ' ' + value + ' is ' + kind);
}
// Both Look palettes must remain readable on the existing composited code backgrounds.
const css = fs.readFileSync(require.resolve('../pages/docs.css'), 'utf8');
const luminance = hex => {
  const rgb = hex.slice(1).match(/../g).map(c => parseInt(c, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
};
for (const kind of ['keyword', 'string', 'number', 'function', 'property', 'comment']) {
  const [, light, dark] = css.match(new RegExp('--doc-code-' + kind + ': light-dark\\((#[a-f0-9]{6}), (#[a-f0-9]{6})\\)'));
  for (const [fg, bg] of [[light, '#eceae3'], [dark, '#1a1a1a']]) {
    const values = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
    a.ok((values[0] + .05) / (values[1] + .05) >= 4.5, kind + ' ' + fg + ' contrast on ' + bg);
  }
}
async function nativeFindRoute() {
  const source = fs.readFileSync(require.resolve('../main'), 'utf8'), start = source.indexOf('async function focusShell('), end = source.indexOf('// ---- one-time key import', start);
  let focused, handled = true, sameFocus = true, queried = 0, shellFocus = 0, sent = 0;
  const installed = { isDestroyed: () => false, isFocused: () => sameFocus, executeJavaScript: async code => { a.equal(code, 'window.EpochDocs?.findFocused() === true'); queried++; return handled; } };
  const shell = { isDestroyed: () => false, focus: () => shellFocus++ }, W = { profile:{id:'notes'}, tabs: { internalContents: name => name === 'docs' ? [installed] : [] }, shellView: { webContents: shell } };
  let transitions = 0;
  const pluginHost = { endTransition(profile, reason, owner) {
    a.equal(profile, W.profile); a.equal(reason, 'bar'); a.equal(owner, W); transitions++;
  } };
  const route = vm.runInNewContext(source.slice(start, end) + '\nfocusShell', { pluginHost, require: name => { a.equal(name, 'electron'); return { webContents: { getFocusedWebContents: () => focused } }; }, endPageFs() {}, layout() {}, send: () => sent++ });
  focused = installed; await route(W, 'find'); a.equal(queried, 1); a.equal(shellFocus, 0, 'native Find stays in the focused note');
  handled = false; await route(W, 'find'); a.equal(shellFocus, 1, 'a Notes tree without a focused note uses normal find'); a.equal(sent, 1);
  focused = { isDestroyed: () => false }; await route(W, 'find'); a.equal(queried, 2, 'web content cannot receive the document entry point'); a.equal(shellFocus, 2);
  focused = installed; sameFocus = false; await route(W, 'find'); a.equal(shellFocus, 2, 'late handoff cannot move focus after the owner leaves');
  W.notesView = { webContents: installed }; W.tabs.internalContents = () => []; handled = true; sameFocus = true; await route(W, 'find'); a.equal(queried, 4, 'native Notes panel uses the same focused handoff');
  a.equal(transitions, 2, 'only a Find that reached the bar takes over a transition in this window');
}

async function toolsUI() {
  const timers = new Map(); let timerId = 0;
  const win = document.defaultView = Object.assign(window, { innerWidth: 1000, innerHeight: 800, setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, getComputedStyle: () => ({ overflowY: 'visible' }), CSS: { highlights: new Map() }, Highlight: class extends Set {}, MutationObserver: class { observe() {} disconnect() {} }, addEventListener() {}, removeEventListener() {} });
  let selectionRect = { top: 300, bottom: 320, left: 460, width: 100 }, columnRect = { top: 200, bottom: 750, left: 450, right: 950 }, hostRect = { top: 0, bottom: 800, left: 400, right: 980 };
  const createRange = document.createRange; document.createRange = () => { const r = createRange(); r.getBoundingClientRect = () => selectionRect; return r; };
  Object.defineProperty(Node.prototype, 'ownerDocument', { configurable: true, get: () => document });
  Object.defineProperty(Node.prototype, 'offsetWidth', { configurable: true, get: () => 300 }); Object.defineProperty(Node.prototype, 'offsetHeight', { configurable: true, get: () => 32 });
  Node.prototype.before = function(n) { const p = this.parentNode, i = p.childNodes.indexOf(this); n.remove(); p.childNodes.splice(i, 0, n); n.parentNode = p; };
  Node.prototype.scrollIntoView = function() { this.scrolled = true; };
  const host = new Node('main'), title = new Node('input'), body = new Node('article'); host.append(title, body);
  host.getBoundingClientRect = () => hostRect; body.getBoundingClientRect = () => columnRect;
  let commits = 0; const block = window.EpochDocsBlockEditor.mount(body, { change: () => commits++, link() {}, docExists: () => false });
  const ui = T.mount(host, body, block, title); block.set('hello target target\n\n```js\nconst n = 42;\n```'); block.restore({ anchor: { block: 0, offset: 0 }, focus: { block: 0, offset: 5 } });
  const tick = () => { const work = [...timers.values()]; timers.clear(); work.forEach(fn => fn()); };
  const event = (key, target = body, extra = {}) => ({ key, target, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {}, ...extra });
  tick(); tick(); const bar = host.querySelector('.doc-format-bar'); a.equal(bar.hidden, false); a.equal(bar.style.top, '260px'); a.equal(host.querySelector('.doc-word-count').textContent, '1 word · 1 min'); a.ok(win.CSS.highlights.get('doc-number').size);
  a.equal(bar.style.left, '450px', 'toolbar cannot cover the sidebar or editor gutter'); a.equal(bar.style.maxWidth, '500px');
  selectionRect = { top: 10, bottom: 30, left: 940, width: 10 }; document.dispatchEvent({ type: 'selectionchange' });
  a.equal(bar.style.top, '38px', 'toolbar flips below when there is no space above'); a.equal(bar.style.left, '650px', 'right edge stays inside the column');
  hostRect = { top: 0, bottom: 800, left: 500, right: 850 }; columnRect = { top: 0, bottom: 750, left: 490, right: 900 };
  document.dispatchEvent({ type: 'selectionchange' }); a.equal(bar.style.maxWidth, '350px'); a.equal(bar.style.left, '550px', 'panel width also bounds the toolbar');
  win.getComputedStyle = () => ({ overflowY: 'auto', overflowX: 'hidden' }); hostRect.bottom = 60;
  document.dispatchEvent({ type: 'selectionchange' }); a.equal(bar.hidden, true, 'hide when neither side fits without covering the selection');
  hostRect.bottom = 800; win.getComputedStyle = () => ({ overflowY: 'visible' }); selectionRect = { top: 300, bottom: 320, left: 520, width: 100 };
  document.dispatchEvent({ type: 'selectionchange' });
  const tab = event('Tab'); host.onkeydown(tab); a.equal(tab.prevented, true); a.equal(document.activeElement.textContent, 'Bold');
  document.activeElement.onclick(); a.equal(block.markdown, '**hello** target target\n\n```js\nconst n = 42;\n```', 'keyboard-reached toolbar restores and formats its saved selection'); a.equal(commits, 1);
  block.set('hello target target\n\n```js\nconst n = 42;\n```'); block.restore({ anchor: { block: 0, offset: 1 }, focus: { block: 0, offset: 5 } }); document.dispatchEvent({ type: 'selectionchange' }); tick(); host.onkeydown(event('Tab'));
  host.onkeydown(event('Escape', document.activeElement)); a.equal(bar.hidden, true); a.equal(document.activeElement, body);
  ui.openFind(true); a.equal(host.querySelector('.doc-replace-row').hidden, false); const q = host.querySelector('.doc-find-query'); q.value = 'target'; q.oninput(); a.equal(host.querySelector('.doc-find-count').textContent, '1 of 2'); a.equal(win.CSS.highlights.get('doc-find').size, 2);
  host.onkeydown(event('Enter', q)); a.equal(host.querySelector('.doc-find-count').textContent, '2 of 2'); host.onkeydown(event('Enter', q, { shiftKey: true })); a.equal(host.querySelector('.doc-find-count').textContent, '1 of 2');
  host.querySelector('.doc-find-replacement').value = 'new'; host.querySelectorAll('button').find(n => n.textContent === 'Replace all').onclick(); a.equal(block.markdown, 'hello new new\n\n```js\nconst n = 42;\n```'); a.equal(commits, 2);
  host.onkeydown(event('Escape', q)); a.equal(host.querySelector('.doc-find-bar').hidden, true); a.equal(document.activeElement, body); a.equal(win.CSS.highlights.get('doc-find').size, 0);
  await Promise.resolve(); ui.dispose(); block.dispose(); document.createRange = createRange; timers.clear();
}

// Old records need no tool state migration, and the existing IPC remains the only save boundary.
(async () => {
  await nativeFindRoute();
  await toolsUI();
  const docs = require('../docs'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w16a-')), P = { id: 'w16a', dir };
  try {
    const s = docs.create(P), d = s.add({ title: 'Legacy', markdown: '==safe==\r\n\r\n```js\r\nconst x = 1;\r\n```' });
    const old = { ...d }; delete old.folderId; delete old.order; delete old.placementVersion; fs.writeFileSync(path.join(dir, 'docs', d.id + '.json'), JSON.stringify(old));
    a.equal(docs.create(P).get(d.id).markdown, old.markdown); a.equal(docs.create(P).get(d.id).folderId, null);
    const handlers = new Map(); docs.register({ handle: (name, fn, from) => handlers.set(name, { fn, from }), windows: () => [] });
    const meta = { profile: P, sender: new EventEmitter() }, get = await handlers.get('docs:get').fn({ id: d.id }, meta);
    const update = input => handlers.get('docs:update').fn(input, meta);
    for (const input of [{ id: d.id, markdown: null }, { id: d.id, markdown: 'x'.repeat(docs.MAX_MARKDOWN + 1) }, { id: d.id, markdown: 'Safe', highlight: true }, { id: '../x', markdown: 'Safe' }]) a.equal((await update(input)).ok, false);
    a.equal((await update({ id: d.id, markdown: '==updated==', expected: get.doc.updatedAt })).ok, true); a.equal((await update({ id: d.id, markdown: 'stale', expected: get.doc.updatedAt })).error, 'conflict');
    a.deepEqual(handlers.get('docs:update').from, ['docs', 'chat', 'notes-panel']);
    for (const file of ['docs.html', 'notes-panel.html', 'chat.html']) a.match(fs.readFileSync(path.join(__dirname, '../pages', file), 'utf8'), /docs-editor-tools\.js/);
    a.equal(require('./e2e-suites').SUITES.find(s => s.name === 'notes16a').file, 'e2eW16NotesA.js');
    console.log('w16-notes-a: marks, lossless replacements, one-step undo, find, counts, offline tokens, legacy records and IPC passed');
  } finally { editor.dispose(); docs.of.drop(P.id); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
