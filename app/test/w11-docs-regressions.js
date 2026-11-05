// Production-handler regressions for the editor review; Node only, with Chromium-style placeholder/control events.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
function fixture(controller = false) {
  const f = require('./docs-dom-fixture')(), { Node, document, window } = f;
  let renders = 0; window.DotChatMarkdown = { render(md, options) { renders++; return require('../pages/chat-markdown').render(md, { ...options, document }); } };
  window.addEventListener = window.removeEventListener = () => {};
  const run = file => vm.runInNewContext(fs.readFileSync(require.resolve('../pages/' + file), 'utf8'), { window, document, structuredClone, setTimeout: () => 1, clearTimeout() {} });
  run('docs-block-editor');
  const parent = new Node('main'), root = new Node('article'); parent.append(root);
  let editor, undo;
  if (!controller) {
    undo = new window.DotDocsBlocks.History({ title: '', markdown: '' });
    editor = window.DotDocsBlockEditor.mount(root, { docExists: () => true, link() {}, breakGroup: () => undo.breakGroup(), change: group => undo.record({ title: '', markdown: editor.markdown, selection: editor.selection() }, group) });
  }
  const key = (key, extra = {}) => root.onkeydown({ key, target: root, preventDefault() {}, stopPropagation() {}, ...extra });
  const caret = (block, offset, extra = {}) => editor.restore({ block, offset, ...extra });
  const paste = text => root.onpaste({ preventDefault() {}, clipboardData: { getData: type => type === 'text/plain' ? text : '' } });
  const type = text => {
    const range = window.getSelection().getRangeAt(0); range.extractContents(); const node = document.createTextNode(text); range.insertNode(node);
    window.getSelection().setBaseAndExtent(node, text.length, node, text.length); root.oninput({ target: root, inputType: 'insertText' });
  };
  return { ...f, parent, root, run, editor, undo, key, caret, paste, type, get renders() { return renders; } };
}
const tests = {
  1() {
    const f = fixture();
    for (const [source, offset, expected] of [['- [x] Parent\n  - Child', 2, '- [x] PaXrent\n  - Child'], ['## Heading', 2, '## HeXading'], ['> Quote', 2, '> QuXote'], ['1. Item', 2, '1. ItXem']]) {
      f.editor.set(source); f.caret(0, offset); f.paste('X'); a.equal(f.editor.markdown, expected);
    }
    f.editor.set('- [x] Parent'); f.caret(0, 2); f.paste('# X'); a.equal(f.editor.markdown, '- [x] Pa# Xrent');
  },
  2() {
    const f = fixture();
    for (const source of ['a \\*literal\\* b', 'a \\<tag\\> b', 'a \\[literal\\] b', 'a \\\\ b']) {
      f.editor.set(source); const text = f.root.children[0].textContent; f.caret(0, text.length); f.type('!'); a.equal(f.editor.markdown, source + '!');
      f.editor.set(f.editor.markdown); a.equal(f.root.children[0].textContent, text + '!');
    }
    f.editor.set('a \\*literal\\* b'); const node = f.root.children[0].firstChild; node.textContent = 'a *litXeral* b';
    f.window.getSelection().setBaseAndExtent(node, 7, node, 7); f.root.oninput({ target: f.root }); a.equal(f.editor.markdown, 'a \\*litXeral\\* b');
  },
  3() {
    const f = fixture(), raw = 'a`'.repeat(150000); f.editor.set('~~~\n' + raw + '\n~~~'); f.caret(0, raw.length); f.type('!'); a.ok(f.editor.markdown.startsWith('```\n'));
    const code = f.document.createElement('code'); code.textContent = raw;
    a.ok(f.window.DotDocsBlocks.domInline(code).startsWith('`` '));
    a.ok(f.window.DotDocsBlocks.pasteHTML('<code>' + raw + '</code>').startsWith('`` '));
  },
  async 4() {
    const f = fixture(true); f.run('docs'); let writes = 0, saved, fail = false;
    const doc = { id: 'aaaaaaaaaaaaaaaa', title: 'IME', markdown: '', updatedAt: 1 };
    const api = { list: async () => ({ ok: true, docs: [doc] }), get: async () => ({ ok: true, doc }), onChange: () => () => {}, lock: async () => {}, update: async input => { writes++; saved = input.markdown; return fail ? { ok: false } : { ok: true, doc: { ...doc, markdown: saved, updatedAt: writes + 1 } }; } };
    const host = f.window.DotDocs.mount(f.parent, api); await host.load(doc.id);
    const body = f.parent.querySelector('.doc-editor'); body.focus();
    body.oncompositionstart(); body.children[0].textContent = '日本'; const text = body.children[0].firstChild;
    f.window.getSelection().setBaseAndExtent(text, 2, text, 2); body.oninput({ target: body, isComposing: true });
    a.equal(host.pending(), true, 'composition is pending before compositionend');
    a.equal(await f.window.DotDocs.leave(), true); a.equal(writes, 1); a.equal(saved, '日本'); body.oncompositionend(); a.equal(host.markdown, '日本');
    f.window.DotDocs.resume(); fail = true; body.oncompositionstart(); text.textContent = '日本語'; const live = body.children[0].firstChild; live.textContent = '日本語';
    f.window.getSelection().setBaseAndExtent(live, 3, live, 3); body.oninput({ target: body, isComposing: true });
    a.equal(await f.window.DotDocs.leave(), false); a.equal(body.contentEditable, 'true'); a.equal(host.markdown, '日本語');
    fail = false; body.oncompositionstart(); live.textContent = '途中'; f.window.getSelection().setBaseAndExtent(live, 2, live, 2); body.oninput({ target: body, isComposing: true });
    await host.flush(); a.equal(host.pending(), true, 'autosave cannot end a native composition'); live.textContent = '途中の続き'; f.window.getSelection().setBaseAndExtent(live, 5, live, 5); body.oninput({ target: body, isComposing: true });
    body.oncompositionend(); await host.flush(); a.equal(saved, '途中の続き'); a.equal(host.pending(), false);
  },
  5() {
    const f = fixture(); for (const source of ['| A |\n| --- |\n| B |', '---', '- One\n  - Two\n\n---']) { f.editor.set(source); f.caret(0, 0); f.key('a', { metaKey: true }); f.key('Backspace'); a.equal(f.editor.markdown, ''); }
  },
  6() {
    const f = fixture(); f.editor.set('prefix a* suffix'); f.caret(0, 7); f.type('*'); a.equal(f.root.querySelector('em').textContent, 'a'); a.equal(f.editor.selection().focus.offset, 7);
  },
  7() {
    const f = fixture(); f.editor.set('`  padded  ` tail'); const before = f.root.querySelector('code').textContent; f.caret(0, f.root.children[0].textContent.length); f.type('!'); f.editor.set(f.editor.markdown); a.equal(f.root.querySelector('code').textContent, before);
  },
  8() {
    const f = fixture(); for (const source of ['\n\nHello\n', '```js\nx\n```\n', '\r\nHello\r\n', '\n\n']) { f.editor.set(''); f.caret(0, 0); f.paste(source); a.equal(f.editor.markdown, source); }
    f.editor.set('Before\n\nAfter'); f.caret(0, 6); f.paste('\n\nHello\n'); a.equal(f.editor.markdown, 'Before\n\nHello\n\n\nAfter');
  },
  9() {
    const f = fixture(); f.editor.set('link tail'); f.editor.restore({ anchor: { block: 0, offset: 0 }, focus: { block: 0, offset: 4 } });
    // Use an element range just as native selection of the rendered label does.
    const text = f.root.children[0].firstChild; f.window.getSelection().setBaseAndExtent(text, 0, text, 4);
    f.key('k', { metaKey: true }); const dialog = f.parent.querySelector('dialog'); dialog.querySelector('input').value = 'https://example.test/a)'; dialog.querySelector('form').onsubmit({ preventDefault() {} });
    f.caret(0, f.root.children[0].textContent.length); f.type('!'); f.editor.set(f.editor.markdown); a.equal(f.root.querySelector('a').getAttribute('href'), 'https://example.test/a)'); a.equal(f.root.children[0].textContent, 'link tail!');
    for (const href of ['https://example.test/a(', 'https://example.test/a(b)c)', 'https://example.test/(a)']) { f.editor.set('[link](' + f.window.DotDocsBlocks.destination(href) + ')'); a.equal(f.root.querySelector('a').getAttribute('href'), href); }
  },
  10() {
    const f = fixture(); f.editor.set('- [ ] Task'); const box = f.root.querySelector('input'); f.caret(0, 0); box.checked = true; f.root.oninput({ target: box }); box.onchange(); a.equal(f.editor.markdown, '- [x] Task'); a.equal(f.root.querySelector('input').checked, true);
  },
  11() {
    const f = fixture(); f.editor.set('One\n\nTwo'); f.caret(0, 3); f.type('!');
    f.window.getSelection().setBaseAndExtent(f.root.children[1].firstChild, 3, f.root.children[1].firstChild, 3); f.document.dispatchEvent({ type: 'selectionchange' }); f.type('?'); a.equal(f.undo.undo().markdown, 'One!\n\nTwo');
    f.editor.set('abc'); f.caret(0, 3); f.type('d'); f.window.getSelection().setBaseAndExtent(f.root.children[0].firstChild, 0, f.root.children[0].firstChild, 0); f.document.dispatchEvent({ type: 'selectionchange' }); f.type('X'); a.equal(f.undo.undo().markdown, 'abcd');
  },
  12() {
    const f = fixture(); f.editor.set('a'.repeat(1000000)); const block = f.root.children[0], text = block.firstChild, renders = f.renders; f.caret(0, 999999); f.type('!'); a.equal(f.root.children[0], block); a.equal(block.firstChild, text); a.equal(f.renders, renders, 'plain typing does not render a scratch or replacement block');
    f.editor.set('First\n\n**Second**\n\nLast'); const unaffected = f.root.children[1], last = f.root.children[2]; f.caret(0, 5); f.type('!'); a.equal(f.root.children[1], unaffected); a.equal(f.root.children[2], last);
    f.editor.set('- Parent *x\n  - Child'); const child = f.root.querySelector('[data-block="1"]'); f.caret(0, 9); f.type('*'); a.equal(f.root.querySelector('[data-block="1"]'), child, 'parent inline conversion retains its nested list');
    f.editor.set('| A | B |\n| --- | --- |\n| x | y |'); const table = f.root.children[0], otherCell = f.root.querySelectorAll('td')[1]; f.caret(0, 1, { row: 1, col: 0 }); f.type(' **bold**'); a.equal(f.root.children[0], table); a.equal(f.root.querySelectorAll('td')[1], otherCell); a.ok(f.root.querySelector('strong'));
    f.editor.set('First\n\n**Second**\n\nLast');
    let synced = 0; const domInline = f.window.DotDocsBlocks.domInline; f.window.DotDocsBlocks.domInline = (...args) => { if (args[0] === f.root.children[1] || args[0] === f.root.children[2]) synced++; return domInline(...args); };
    try { f.caret(0, 6); f.type('?'); void f.editor.markdown; a.equal(synced, 0, 'unaffected blocks are never synchronized'); } finally { f.window.DotDocsBlocks.domInline = domInline; }
  },
  A() {
    const f = fixture(); f.editor.set(''); f.caret(0, 0); f.type('## '); f.type('Live heading'); a.equal(f.root.querySelector('h2').textContent, 'Live heading', 'native BR placeholder does not become a newline');
    f.key('Enter'); f.type('**Strong** *emphasis* `inline` ~~strike~~');
    for (const tag of ['strong', 'em', 'code', 's']) a.ok(f.root.querySelector(tag));
    f.key('Enter'); f.type('Keyboard formatting');
    const p = f.root.children.at(-1), range = f.document.createRange(); range.selectNodeContents(p); f.window.getSelection().removeAllRanges(); f.window.getSelection().addRange(range);
    for (const k of ['b', 'i', 'e', 'e', 'k']) f.key(k, { metaKey: true });
    const dialog = f.parent.querySelector('dialog'); a.ok(dialog); dialog.querySelector('input').value = 'https://example.test/notes'; dialog.querySelector('form').onsubmit({ preventDefault() {} }); a.equal(f.root.querySelector('a').getAttribute('href'), 'https://example.test/notes');
    // Native ArrowRight collapses a selection to its end before Enter creates the next block.
    const s = f.window.getSelection(); s.setBaseAndExtent(s.focusNode, s.focusOffset, s.focusNode, s.focusOffset); f.document.dispatchEvent({ type: 'selectionchange' });
    f.key('Enter'); f.type('/task'); a.equal(f.parent.querySelector('.doc-slash').textContent, 'Task list'); f.key('Enter'); f.type('Finish'); a.ok(f.editor.markdown.endsWith('\n\n- [ ] Finish'));
  }
};
(async () => { for (const [id, test] of Object.entries(tests)) { if (process.argv[2] && process.argv[2] !== id) continue; await test(); console.log('w11 regression ' + id + ': passed'); } })().catch(e => { console.error(e); process.exitCode = 1; });
