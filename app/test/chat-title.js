'use strict';
const assert = require('node:assert/strict');
const T = require('../chat-title'), cache = require('../prompt-cache');

for (let replies = 0; replies < 8; replies++) {
  const chat = { autoTitle: true, messages: Array.from({ length: replies }, () => ({ role: 'assistant', wire: [{ role: 'assistant' }, { role: 'user' }] })) };
  assert.equal(T.wanted(chat), replies === 0 || replies === 2, 'count replies, not provider/tool rounds');
  assert.equal(T.wanted({ ...chat, renamed: true }), false);
  assert.equal(T.wanted({ ...chat, autoTitle: undefined }), false, 'existing chats retain their titles');
}
const source = [{ role: 'user', content: 'Original question' }], before = JSON.stringify(source);
const anth = T.append(source, true), oa = T.append(source, false);
assert.equal(JSON.stringify(source), before, 'request-only injection never mutates history');
assert.deepEqual(anth[0].content, [{ type: 'text', text: 'Original question' }, { type: 'text', text: T.INSTRUCTION }]);
assert.equal(oa[0].content, 'Original question\n\n' + T.INSTRUCTION);
const image = { type: 'image', source: { type: 'base64', data: 'fixture' } };
assert.deepEqual(T.append([{ role: 'user', content: [image] }], true)[0].content, [image, { type: 'text', text: T.INSTRUCTION }]);
const base = { system: 'Pinned system', tools: [{ name: 'tool', input_schema: {} }], messages: source };
const plain = cache.anthropic(base), titled = cache.anthropic({ ...base, messages: anth });
delete titled.cache_control; // the streaming transport disables automatic caching on transient-title turns
assert.equal(JSON.stringify({ tools: plain.tools, system: plain.system }), JSON.stringify({ tools: titled.tools, system: titled.system }));
assert.ok(!JSON.stringify(titled.messages).includes('cache_control'), 'every message including the title suffix follows the last breakpoint');

function read(chunks) {
  const f = T.filter(); let text = '';
  for (const chunk of chunks) {
    text += f.feed(chunk);
    assert.ok(!text.includes('<dot') && !text.includes('dot-title>'), 'no tag flashes in a streamed prefix');
  }
  const final = f.finish();
  return { text: text + final.text, title: final.title };
}
const response = 'Here is your answer.\n\n<dot-title>“BUILD A TODO LIST!”</dot-title>\n';
for (let n = 0; n <= response.length; n++) assert.deepEqual(read([response.slice(0, n), response.slice(n)]), { text: 'Here is your answer.', title: 'Build a todo list' });
assert.deepEqual(read([...response]), { text: 'Here is your answer.', title: 'Build a todo list' });
assert.deepEqual(read(['Plain ', 'answer\nwith <em>markup</em>.']), { text: 'Plain answer\nwith <em>markup</em>.', title: '' });
for (const trailer of ['<dot-title>Missing close', '<dot-title wrong>Bad title</dot-title>', '<dot-title></dot-title>', '<dot-title>One</dot-title>', '<dot-title>one two three four five six seven</dot-title>', '<dot-title>Bad\ntitle</dot-title>', '<dot-title>Valid title</dot-title> extra', '<dot-t', '<d', '</dot-title>']) {
  assert.deepEqual(read(['Answer\n', ...trailer]), { text: 'Answer', title: '' }, trailer);
}
assert.equal(read(['Answer<dot-title>Inline title</dot-title>']).title, '', 'only an own-line last tag can set a title');
assert.equal(T.clean('  "A CONVERSATION TITLE..."  '), 'A conversation title');
assert.equal(T.clean('«QUOTED TITLE»'), 'Quoted title');
assert.equal(Array.from(T.clean('LONG ' + 'word'.repeat(20))).length, 60);
console.log('chat-title self-check ok');
