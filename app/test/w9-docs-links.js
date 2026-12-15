// Exercise the real chat reply renderer and its inventory change listener without Electron.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
class Node {
  constructor(tag, cls, text = '') { this.tagName = tag.toUpperCase(); this.className = cls; this.text = text; this.children = []; this.attrs = {}; }
  get textContent() { return this.text + this.children.map(n => n.textContent).join(''); }
  append(...nodes) { this.children.push(...nodes); } replaceChildren(...nodes) { this.children = nodes; } setAttribute(k, v) { this.attrs[k] = v; }
}
module.exports = async (source = fs.readFileSync(require.resolve('../pages/chat'), 'utf8')) => {
  const s = require('../docs').create({ incognito: true }), d = s.add({ title: 'Saved title', markdown: '' }), opened = [];
  const m = { id: 'reply', role: 'assistant', docs: [{ id: d.id, title: d.title }] }, node = new Node('div'), S = { chatId: 'chat', messages: [m] };
  let changed;
  const window = { epochDocs: { list: async () => ({ ok: true, docs: s.list() }), onChange: fn => { changed = fn; } }, EpochChatSchedules: { render: () => [] }, EpochChatConsent: { render: () => [] }, EpochChatSteps: { render: () => null }, EpochChatContext: { render: () => [] } };
  const context = { window, S, document: {}, replyNode: () => node, api: { openLink: (...args) => opened.push(args) }, el: (tag, cls, text) => new Node(tag, cls, text), undoneMemories: new Set(), noteOf: () => '', metaOf: () => '', liveNode: () => null };
  const inventory = source.slice(source.indexOf('let docIds ='), source.indexOf('const $ ='));
  const reply = source.slice(source.indexOf('function fillReply('), source.indexOf('const replyNode ='));
  const ui = vm.runInNewContext(inventory + '\n' + reply + '\n({refreshDocs,fillReply})', context);
  const chip = () => node.children[0].children.find(n => n.className === 'doc-chip');
  await ui.refreshDocs(); a.equal(chip().tagName, 'A'); chip().onclick({ preventDefault() {} }); a.deepEqual(opened, [['epoch://docs/' + d.id, S.chatId]]);
  s.update(d.id, { title: '<Renamed & current>' }); await changed({ id: d.id });
  const failures = [];
  try { a.equal(chip().textContent, '▤ <Renamed & current>', 'live rename uses current inventory title'); a.equal(m.docs[0].title, 'Saved title', 'message metadata stays intact'); }
  catch (e) { failures.push(e); }
  s.remove(d.id); await changed({ id: d.id });
  try { a.ok(chip(), 'deleted doc keeps its chip text'); a.equal(chip().tagName, 'SPAN'); a.equal(chip().textContent, '▤ <Renamed & current>'); a.equal(chip().href, undefined); a.equal(chip().onclick, undefined); a.equal(chip().attrs.role, undefined); a.equal(chip().attrs.tabindex, undefined); }
  catch (e) { failures.push(e); }
  if (failures.length) throw new AggregateError(failures, 'Doc chip regressions');
  m.docs = [{ id: '1111111111111111', title: 'Saved fallback' }]; ui.fillReply(node, m);
  a.equal(chip().textContent, '▤ Saved fallback'); a.equal(chip().tagName, 'SPAN'); a.equal(chip().href, undefined);
};
