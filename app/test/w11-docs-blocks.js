// Lossless blocks, conversions, inert HTML paste and document undo; Node only.
'use strict';
const a = require('node:assert/strict'), M = require('../pages/docs-blocks');
const fixtures = [
  '', '\n\n', ' \r\n\t\r', 'Plain paragraph\nwith a soft break.\n\nNext paragraph.\n',
  '# One\n\n## Two\n\n### Three\n', '# Closed #\n## Two ##\n', '**Bold** *italic* `code` ~~deleted~~ [link](https://example.test) ![image](https://image.test/x)',
  '- First\n  - Nested\n    1. Deep\n  - [ ] Task\n- [x] Done\n', '1. First\n2. Second\n\n* Other marker\n+ Another marker',
  '> Quote\n> Second line\n\n---\n\n***', '```js\nconst x = 1;\n\nconsole.log(x);\n```\n', '~~~~ text\na ``` fence\n~~~~\r\n',
  '| A | B |\n| :--- | ---: |\n| one \\| two | `a|b` |\n| **bold** | [url](https://example.test) |\n',
  'A | B\n--- | ---\nx | y', '<script>alert(1)</script>\r\n\r\n[ref]: https://example.test "Title"\r\n',
  'Title\n=====\n\n#### Unsupported heading\n\n::: custom\nretained\n:::\n', '\tindented\n    code\n\n$$\nx + y\n$$',
  '- First\n  continuation\n\n> > nested quote\n\n```unclosed\nanything\r\n',
  '| A | B |\n| --- | --- |\n| malformed |\n', '---\nfrontmatter: unknown\n---\n\n[^id]: footnote\n\n![x](data:bad)'
];
for (const text of fixtures) {
  const first = M.parse(text); a.equal(M.serialize(first), text, 'untouched source is byte exact: ' + JSON.stringify(text));
  a.deepEqual(M.parse(M.serialize(first)), first, 'parse/serialize/parse stable');
}
const all = M.parse('# A\n## B\n### C\n- A\n  - [ ] B\n1. C\n> Q\n```js\ncode\n```\n---\n| A | B |\n| --- | --- |\n| a | b |\n\nplain\n\n<div>raw</div>');
a.deepEqual(all.blocks.map(b => b.type), ['heading','heading','heading','list','task','list','quote','code','rule','table','paragraph','raw']);
a.equal(all.blocks[4].indent, 2); a.equal(all.blocks[5].marker, '1.');
for (const [text, expected] of [['# ', 'heading'], ['## ', 'heading'], ['### ', 'heading'], ['- ', 'list'], ['* ', 'list'], ['1. ', 'list'], ['[] ', 'task'], ['[ ] ', 'task'], ['> ', 'quote'], ['```', 'code'], ['---', 'rule']]) a.equal(M.shortcut(text).type, expected);
a.equal(M.shortcut('##\u00a0').type, 'heading', 'Chromium trailing NBSP still converts');
for (const text of ['#### ', ' # ', 'foo ', '2. ', '-x ', '```js']) a.equal(M.shortcut(text), null);
for (const b of all.blocks) {
  if ('text' in b) b.text += ' changed';
  else b.rows[1][0] += ' changed';
  const result = M.serialize(all); a.equal(M.serialize(M.parse(result)), result, 'edited block canonical output remains stable');
}
const source = 'Paragraph\r\n\r\n<div strange="&">\r\n  UNKNOWN\r\n</div>\r\n\r\n## Last\r\n', modified = M.parse(source);
modified.blocks[0].text = 'Edited'; a.ok(M.serialize(modified).includes('<div strange="&">\r\n  UNKNOWN\r\n</div>'), 'editing another block preserves unknown bytes');
const raw = M.parse('```\n```\n'); raw.blocks[0].text = '```\n````'; a.match(M.serialize(raw), /^`````\n/);
const table = M.parse('| A | B |\n| --- | --- |'); table.blocks[0].rows[0][0] = 'x|y'; a.match(M.serialize(table), /x\\\|y/);
const paste = M.pasteHTML('<h2>Title</h2><p><b>Bold</b> and <i>italic</i> <code>a`b</code></p><ul><li>one<ul><li>nested</li></ul></li></ul><table><tr><th>A</th><th>B</th></tr><tr><td>x</td><td>y</td></tr></table>');
a.match(paste, /## Title/); a.match(paste, /\*\*Bold\*\*/); a.match(paste, /\*italic\*/); a.match(paste, /`` a`b ``/); a.match(paste, /  - nested/); a.match(paste, /\| A \| B \|/);
const hostile = M.pasteHTML('<p onclick="run()">Safe &amp; &#x1f642;</p><script>secret()</script><style>@import "https://bad.test";</style><iframe src="https://bad.test">bad</iframe><svg onload="run()"><a>bad</a></svg><img src="https://image.test/a" onerror="run()" alt="Picture"><a href="javascript:run()">unsafe</a><a href="https://example.test/a">safe</a><a href="epoch://docs/aaaaaaaaaaaaaaaa">doc</a>');
a.match(hostile, /Safe & 🙂/); a.match(hostile, /!\[Picture\]\(https:\/\/image.test\/a\)/); a.match(hostile, /\[safe\]\(https:\/\/example.test\/a\)/); a.ok(!/secret|@import|iframe|svg|javascript|onerror|epoch:\/\//.test(hostile));
a.equal(M.pasteHTML('<a href="epoch://docs/aaaaaaaaaaaaaaaa">doc</a>', () => true), '[doc](epoch://docs/aaaaaaaaaaaaaaaa)');
for (const url of ['javascript:run()', 'data:text/html,x', 'file:///tmp/a', 'epoch://settings', 'https://x.test/\nonerror=x']) a.equal(M.safeUrl(url), null);
a.equal(M.safeUrl('epoch://docs/aaaaaaaaaaaaaaaa', () => false), null);
let seed = 37; const chars = 'ab\r\n *-_|#`[]<>\\';
for (let t = 0; t < 600; t++) { let text = ''; for (let i = 0; i < 140; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; text += chars[seed % chars.length]; } a.equal(M.serialize(M.parse(text)), text); }
const h = new M.History({ title: 'A', markdown: '' }); h.record({ title: 'A', markdown: 'a' }, 'typing', 1000); h.record({ title: 'A', markdown: 'ab' }, 'typing', 1100); h.record({ title: 'B', markdown: 'ab' }, 'title', 1200);
a.deepEqual(h.undo(), { title: 'A', markdown: 'ab' }); a.deepEqual(h.undo(), { title: 'A', markdown: '' }); a.deepEqual(h.redo(), { title: 'A', markdown: 'ab' }); h.record({ title: 'A', markdown: 'new' }, 'paste'); a.equal(h.redo(), null);
console.log('w11-docs-blocks: lossless blocks, shortcuts, paste and undo passed');
