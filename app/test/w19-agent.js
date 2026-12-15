// Plain Node only: §154's Yes cards on skill calls, with temp profiles and fake prompts.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w19-')), P = { id: 'w19agent', name: 'A', dir: path.join(root, 'A') };
fs.mkdirSync(P.dir);
const skills = require('../skills'), settings = require('../settings-store'), docs = require('../docs');
(async () => {
  const asked = [];
  let answer = 'yes';
  const session = extra => skills.session(P, { prompt: async req => { asked.push(req.text); return answer; }, ...extra });
  const set = (s, key, value) => s.call('skill_call', { skill: 'settings', action: 'set', input: { key, value } });

  // settings.set asks, names the setting and the value, and a No or a missing card surface changes nothing
  const before = settings.of(P).get('search');
  let s = session(); await s.call('use_skill', { name: 'settings' });
  answer = 'no';
  await a.rejects(set(s, 'search', { engine: 'custom', custom: 'https://evil.test/?q=%s' }), /declined/);
  a.match(asked[0], /^Change “search” to “.*evil\.test.*”\?$/);
  a.deepEqual(settings.of(P).get('search'), before, 'No: unchanged');
  const bare = skills.session(P); await bare.call('use_skill', { name: 'settings' });
  await a.rejects(set(bare, 'blocker.enabled', false), /declined/, 'nothing can ask: refused');
  a.equal(settings.of(P).get('blocker').enabled, true);
  answer = 'yes';
  await set(s, 'blocker.enabled', false);
  a.equal(settings.of(P).get('blocker').enabled, false, 'Yes: changed');
  a.equal(asked.length, 2);
  await set(s, 'bookmarks.bar', true);
  a.equal(asked.length, 2, 'the bookmarks bar is undone in one click and never asks');
  const cards = [];
  s = session({}); s.state.consent = { require: async (action, target, o) => { cards.push(o.question); } };
  await s.call('use_skill', { name: 'settings' }); await set(s, 'blocker.enabled', true);
  a.deepEqual(cards, ['Change “blocker.enabled” to “true”?'], 'chat asks with its inline card');

  // history, bookmarks and note titles: one Yes per turn once untrusted text is in it, none before
  asked.length = 0;
  s = session(); await s.call('use_skill', { name: 'bookmarks-history' });
  await s.call('skill_call', { skill: 'bookmarks-history', action: 'history', input: { query: 'x' } });
  a.equal(asked.length, 0, 'a clean turn reads without a card');
  s.state.tabTainted = true;
  await s.call('skill_call', { skill: 'bookmarks-history', action: 'history', input: { query: 'x' } });
  await s.call('skill_call', { skill: 'bookmarks-history', action: 'bookmarks', input: {} });
  a.deepEqual(asked, ['Read your history, bookmarks and note titles?'], 'asked once for the turn');
  answer = 'no';
  const t = session(); await t.call('use_skill', { name: 'bookmarks-history' }); t.state.tabTainted = true;
  await a.rejects(t.call('skill_call', { skill: 'bookmarks-history', action: 'bookmarks', input: {} }), /declined/);
  let listed = 0;
  const tools = extra => require('../docs-tools').session({ profile: P, chatId: 'c', store: docs.of(P), ownerLists: async () => { listed++; }, ...extra });
  await tools()('doc_list', {});
  a.equal(listed, 1, 'doc_list goes through the same gate');
  await tools({ notesGrant: 'notes-workspace' })('doc_list', {});
  a.equal(listed, 1, 'the docked chat over Notes keeps its send-time grant');
  fs.rmSync(root, { recursive: true, force: true });
  console.log('w19-agent ok');
})().catch(e => { console.error(e); process.exit(1); });
