// Production-handler regressions for the editor review; Node only, with Chromium-style placeholder/control events.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
function fixture(controller = false) {
  const f = require('./docs-dom-fixture')(), { Node, document, window } = f;
  let renders = 0; window.EpochChatMarkdown = { render(md, options) { renders++; return require('../pages/chat-markdown').render(md, { ...options, document }); } };
  window.addEventListener = window.removeEventListener = () => {};
  const run = file => vm.runInNewContext(fs.readFileSync(require.resolve('../pages/' + file), 'utf8'), { window, document, structuredClone, setTimeout: () => 1, clearTimeout() {} });
  run('docs-block-editor');
  const parent = new Node('main'), root = new Node('article'); parent.append(root);
  let editor, undo;
  if (!controller) {
    undo = new window.EpochDocsBlocks.History({ title: '', markdown: '' });
    editor = window.EpochDocsBlockEditor.mount(root, { docExists: () => true, link() {}, breakGroup: () => undo.breakGroup(), change: group => undo.record({ title: '', markdown: editor.markdown, selection: editor.selection() }, group) });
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
    a.ok(f.window.EpochDocsBlocks.domInline(code).startsWith('`` '));
    a.ok(f.window.EpochDocsBlocks.pasteHTML('<code>' + raw + '</code>').startsWith('`` '));
  },
  async 4() {
    const f = fixture(true); f.run('docs'); let writes = 0, saved, fail = false;
    const doc = { id: 'aaaaaaaaaaaaaaaa', title: 'IME', markdown: '', updatedAt: 1 };
    const api = { list: async () => ({ ok: true, docs: [doc] }), get: async () => ({ ok: true, doc }), onChange: () => () => {}, lock: async () => {}, update: async input => { writes++; saved = input.markdown; return fail ? { ok: false } : { ok: true, doc: { ...doc, markdown: saved, updatedAt: writes + 1 } }; } };
    const host = f.window.EpochDocs.mount(f.parent, api); await host.load(doc.id);
    const body = f.parent.querySelector('.doc-editor'); body.focus();
    body.oncompositionstart(); body.children[0].textContent = '日本'; const text = body.children[0].firstChild;
    f.window.getSelection().setBaseAndExtent(text, 2, text, 2); body.oninput({ target: body, isComposing: true });
    a.equal(host.pending(), true, 'composition is pending before compositionend');
    a.equal(await f.window.EpochDocs.leave(), true); a.equal(writes, 1); a.equal(saved, '日本'); body.oncompositionend(); a.equal(host.markdown, '日本');
    f.window.EpochDocs.resume(); fail = true; body.oncompositionstart(); text.textContent = '日本語'; const live = body.children[0].firstChild; live.textContent = '日本語';
    f.window.getSelection().setBaseAndExtent(live, 3, live, 3); body.oninput({ target: body, isComposing: true });
    a.equal(await f.window.EpochDocs.leave(), false); a.equal(body.contentEditable, 'true'); a.equal(host.markdown, '日本語');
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
    f.key('k', { metaKey: true }); const dialog = f.parent.querySelector('.doc-link-dialog'); dialog.querySelector('input').value = 'https://example.test/a)'; dialog.querySelector('form').onsubmit({ preventDefault() {} });
    f.caret(0, f.root.children[0].textContent.length); f.type('!'); f.editor.set(f.editor.markdown); a.equal(f.root.querySelector('a').getAttribute('href'), 'https://example.test/a)'); a.equal(f.root.children[0].textContent, 'link tail!');
    for (const href of ['https://example.test/a(', 'https://example.test/a(b)c)', 'https://example.test/(a)']) { f.editor.set('[link](' + f.window.EpochDocsBlocks.destination(href) + ')'); a.equal(f.root.querySelector('a').getAttribute('href'), href); }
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
    let synced = 0; const domInline = f.window.EpochDocsBlocks.domInline; f.window.EpochDocsBlocks.domInline = (...args) => { if (args[0] === f.root.children[1] || args[0] === f.root.children[2]) synced++; return domInline(...args); };
    try { f.caret(0, 6); f.type('?'); void f.editor.markdown; a.equal(synced, 0, 'unaffected blocks are never synchronized'); } finally { f.window.EpochDocsBlocks.domInline = domInline; }
  },
  R1() {
    const f = fixture();
    for (const inputType of ['insertText', 'insertReplacementText', 'insertCompositionText']) {
      f.editor.set('Alpha\n\nBeta\n\nGamma'); f.editor.restore({ anchor: { block: 0, offset: 2 }, focus: { block: 2, offset: 2 } });
      let prevented = false;
      f.root.onbeforeinput({ inputType, data: 'X', isComposing: inputType === 'insertCompositionText', cancelable: true, preventDefault() { prevented = true; } });
      if (!prevented) { const first = f.root.children[0]; first.textContent = 'AlXmma'; f.root.children[1].remove(); f.root.children[1].remove(); f.window.getSelection().setBaseAndExtent(first.firstChild, 3, first.firstChild, 3); f.root.oninput({ target: f.root }); }
      a.equal(f.editor.markdown, 'AlXmma'); a.equal(f.root.textContent, 'AlXmma');
    }
    // Non-cancelable native/IME replacement must reconcile even before an input event or save.
    f.editor.set('Alpha\n\nBeta\n\nGamma'); f.editor.restore({ anchor: { block: 0, offset: 2 }, focus: { block: 2, offset: 2 } });
    f.root.onbeforeinput({ inputType: 'insertCompositionText', data: 'X', isComposing: true, cancelable: false, preventDefault() { throw Error('non-cancelable'); } });
    const first = f.root.children[0]; first.textContent = 'AlXmma'; f.root.children[1].remove(); f.root.children[1].remove();
    f.window.getSelection().setBaseAndExtent(first.firstChild, 3, first.firstChild, 3); a.equal(f.editor.markdown, 'AlXmma');
    f.editor.set('Alpha\n\nBeta\n\nGamma\n\n_Untouched_'); f.editor.restore({ anchor: { block: 0, offset: 2 }, focus: { block: 2, offset: 2 } });
    f.root.onbeforeinput({ inputType: 'insertCompositionText', data: 'X', isComposing: true, cancelable: false });
    const surviving = f.root.children[0]; surviving.textContent = 'AlXmma'; f.root.children[1].remove(); f.root.children[1].remove(); f.window.getSelection().setBaseAndExtent(surviving.firstChild, 3, surviving.firstChild, 3);
    a.equal(f.editor.markdown, 'AlXmma\n\n_Untouched_');
    f.editor.set('Alpha\n\nBeta\n\nGamma'); f.editor.restore({ anchor: { block: 0, offset: 2 }, focus: { block: 2, offset: 2 } }); f.root.oncompositionstart(); f.type('X'); f.root.oncompositionend(); a.equal(f.editor.markdown, 'AlXmma');
  },
  R2() {
    const f = fixture();
    for (const mark of ['**', '*', '~~', '`']) for (const table of [false, true]) for (const key of ['Backspace', 'Delete']) {
      const md = mark + 'abcd' + mark; f.editor.set(table ? '| ' + md + ' |\n| --- |\n| other |' : md);
      const cell = table ? { row: 0, col: 0 } : {};
      f.editor.restore({ anchor: { block: 0, offset: 1, ...cell }, focus: { block: 0, offset: 3, ...cell } }); f.key(key);
      a.equal(f.editor.markdown, table ? '| ' + mark + 'ad' + mark + ' |\n| --- |\n| other |' : mark + 'ad' + mark);
      const saved = f.editor.markdown; f.editor.set(saved); a.equal((table ? f.root.querySelector('th') : f.root.children[0]).textContent, 'ad');
    }
    f.editor.set('**abcd**'); f.editor.restore({ anchor: { block: 0, offset: 1 }, focus: { block: 0, offset: 3 } }); f.paste('X'); a.equal(f.editor.markdown, '**aXd**');
    f.editor.set('**ab*cd*ef**'); f.editor.restore({ anchor: { block: 0, offset: 1 }, focus: { block: 0, offset: 5 } }); f.key('Backspace'); a.equal(f.editor.markdown, '**af**');
  },
  R3() {
    const f = fixture(); f.editor.set('---\n\nKeep this text'); f.caret(1, 0); f.key('Backspace'); f.key('Delete');
    a.equal(f.editor.markdown, 'Keep this text'); a.equal(f.root.textContent, 'Keep this text');
    f.editor.set('| A |\n| --- |\n| B |\n\nKeep'); const table = f.root.children[0]; f.window.getSelection().setBaseAndExtent(table, table.childNodes.length, table, table.childNodes.length); f.key('Delete'); a.ok(f.editor.markdown.endsWith('\n\nKeep'));
  },
  async R4() {
    const f = fixture(true); f.run('docs'); const doc = { id: 'aaaaaaaaaaaaaaaa', title: 'History', markdown: 'one', updatedAt: 1 };
    const host = f.window.EpochDocs.mount(f.parent, { list: async () => ({ ok: true, docs: [doc] }), get: async () => ({ ok: true, doc }), onChange: () => () => {}, lock: async () => {} }); await host.load(doc.id);
    const body = f.parent.querySelector('.doc-editor'), text = body.children[0].firstChild; body.focus(); f.window.getSelection().setBaseAndExtent(text, 3, text, 3);
    body.onkeydown({ key: 'Enter', target: body, preventDefault() {}, stopPropagation() {} }); const empty = body.children[1]; empty.textContent = 'two'; f.window.getSelection().setBaseAndExtent(empty.firstChild, 3, empty.firstChild, 3); body.oninput({ target: body });
    f.parent.onkeydown({ key: 'z', metaKey: true, target: body, preventDefault() {}, stopPropagation() {} });
    a.equal(body.children.length, 2); a.equal(body.children[1].textContent, ''); a.equal(f.window.getSelection().anchorNode, body.children[1]);
  },
  R5() {
    const f = fixture(); for (const dispatch of [false, true]) {
      f.editor.set('First\n\nSecond'); f.caret(0, 0); f.type('/task');
      f.caret(1, 3); if (dispatch) f.document.dispatchEvent({ type: 'selectionchange' }); f.key('Enter');
      a.equal(f.editor.markdown, '/taskFirst\n\nSec\n\nond');
    }
    f.editor.set('First'); f.caret(0, 0); f.type('/task'); const choice = f.parent.querySelector('.doc-slash').children[0]; f.caret(0, 1); choice.onclick(); a.equal(f.editor.markdown, '/taskFirst');
  },
  R6() {
    const M = require('../pages/docs-blocks'); let visits = 0;
    M.pasteHTML('<ol><li>'.repeat(12) + '<a href="epoch://docs/aaaaaaaaaaaaaaaa">x</a>' + '</li></ol>'.repeat(12), () => { visits++; return true; }); a.equal(visits, 1, 'each subtree is converted once');
    a.ok(M.pasteHTML('<ol><li>'.repeat(24) + 'x' + '</li></ol>'.repeat(24)).includes('x'));
  },
  R7() {
    const M = require('../pages/docs-blocks');
    for (const text of ['a\n\n\nb', '\n\n a\n\n\nb \n\n', 'a\n```\n\n\nb']) {
      const result = M.pasteHTML('<p>Before</p><pre>' + text + '</pre><p>After</p>');
      a.equal(M.parse(result).blocks.find(b => b.type === 'code').text, text); a.ok(result.startsWith('Before\n\n')); a.ok(result.endsWith('\n\nAfter'));
    }
  },
  L() {
    const f = fixture(); f.editor.set('**Label** tail'); f.editor.restore({ anchor: { block: 0, offset: 0 }, focus: { block: 0, offset: 5 } }); f.key('k', { metaKey: true });
    let d = f.root.querySelector('.doc-link-dialog'); a.ok(d, 'link entry is inside the editor'); a.equal(d.tagName, 'DIV'); a.equal(d.contentEditable, 'false');
    const input = d.querySelector('input'); f.root.onbeforeinput({ target: input, inputType: 'insertParagraph', preventDefault() { throw Error('popover input became a body edit'); } }); f.root.oncompositionstart({ target: input }); a.equal(f.editor.composing, false); input.value = 'javascript:bad()'; d.querySelector('form').onsubmit({ preventDefault() {} }); a.equal(f.root.querySelector('a'), null); a.ok(f.root.contains(d));
    const range = f.document.createRange(); range.selectNodeContents(f.root); f.window.getSelection().removeAllRanges(); f.window.getSelection().addRange(range);
    let copied; f.root.oncopy({ preventDefault() {}, clipboardData: { setData: (_, text) => copied = text } }); a.equal(copied, '**Label** tail', 'popover controls never enter whole-document copy');
    d.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} }); a.equal(f.root.querySelector('.doc-link-dialog'), null); a.equal(f.editor.selection().focus.offset, 5);
    f.key('k', { metaKey: true }); d = f.root.querySelector('.doc-link-dialog'); d.querySelector('input').value = 'https://example.test/notes'; d.querySelector('form').onsubmit({ preventDefault() {} });
    a.equal(f.editor.markdown, '**[Label](https://example.test/notes)** tail'); a.equal(f.root.querySelector('.doc-link-dialog'), null);
    f.key('k', { metaKey: true }); f.editor.freeze(true); a.equal(f.root.querySelector('.doc-link-dialog'), null);
  },
  async C() {
    const f = fixture(true); f.run('docs'); let copied, doc = { id: 'aaaaaaaaaaaaaaaa', title: 'Copy', markdown: '# Heading\n\n**Strong** `code`\n\n- [ ] Task', updatedAt: 1 };
    const host = f.window.EpochDocs.mount(f.parent, { list: async () => ({ ok: true, docs: [doc] }), get: async () => ({ ok: true, doc }), onChange: () => () => {}, lock: async () => {}, update: async p => ({ ok: true, doc: doc = { ...doc, markdown: p.markdown, updatedAt: doc.updatedAt + 1 } }), copy: async (id, markdown) => { a.equal(id, doc.id); copied = markdown; return { ok: true }; } }); await host.load(doc.id);
    const body = f.parent.querySelector('.doc-editor'), box = body.querySelector('input'); box.checked = true; box.onchange(); await host.flush();
    const range = f.document.createRange(); range.selectNodeContents(body); f.window.getSelection().removeAllRanges(); f.window.getSelection().addRange(range);
    let serialized; body.oncopy({ preventDefault() {}, clipboardData: { setData: (_, text) => serialized = text } });
    await f.parent.querySelector('.docs-actions').children[0].onclick(); a.equal(copied, serialized); a.equal(serialized, host.markdown); a.equal(serialized, doc.markdown);
  },
  A() {
    const f = fixture(); f.editor.set(''); f.caret(0, 0); f.type('## '); f.type('Live heading'); a.equal(f.root.querySelector('h2').textContent, 'Live heading', 'native BR placeholder does not become a newline');
    f.key('Enter'); f.type('**Strong** *emphasis* `inline` ~~strike~~');
    for (const tag of ['strong', 'em', 'code', 's']) a.ok(f.root.querySelector(tag));
    f.key('Enter'); f.type('Keyboard formatting');
    const p = f.root.children.at(-1), range = f.document.createRange(); range.selectNodeContents(p); f.window.getSelection().removeAllRanges(); f.window.getSelection().addRange(range);
    for (const k of ['b', 'i', 'e', 'e', 'k']) f.key(k, { metaKey: true });
    const dialog = f.parent.querySelector('.doc-link-dialog'); a.ok(dialog); dialog.querySelector('input').value = 'https://example.test/notes'; dialog.querySelector('form').onsubmit({ preventDefault() {} }); a.equal(f.root.querySelector('a').getAttribute('href'), 'https://example.test/notes'); a.ok(f.editor.markdown.includes('](https://example.test/notes)'));
    // Native ArrowRight collapses a selection to its end before Enter creates the next block.
    const s = f.window.getSelection(); s.setBaseAndExtent(s.focusNode, s.focusOffset, s.focusNode, s.focusOffset); f.document.dispatchEvent({ type: 'selectionchange' });
    f.key('Enter'); f.type('/task'); a.equal(f.parent.querySelector('.doc-slash').textContent, 'Task list'); f.key('Enter'); f.type('Finish');
    a.equal(f.editor.markdown, '## Live heading\n\n**Strong** *emphasis* `inline` ~~strike~~\n\n***[Keyboard formatting](https://example.test/notes)***\n\n- [ ] Finish', 'the formatted link paragraph survives the later edits');
  }
};
(async () => { for (const [id, test] of Object.entries(tests)) { if (process.argv[2] && process.argv[2] !== id) continue; await test(); console.log('w11 regression ' + id + ': passed'); } })().catch(e => { console.error(e); process.exitCode = 1; });
