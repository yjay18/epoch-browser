// Fake pages and throwaway profiles only; no Electron, provider or external app.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const F = require('../site-style-format'), styles = require('../site-styles'), Q = require('../chat-consent'), profiles = require('../profiles');
(async () => {
  for (const text of ['/restyle', '/restyle bigger text', '/restyle bigger text without the video poster', "/restyle don't hide the controls", ' /RESTYLE\nmore spacing ']) assert.equal(F.requested(text), true, text);
  for (const text of ['/restyles', '/restyle-this', 'Explain /restyle', 'Do not /restyle', '"/restyle"', '`/restyle`']) assert.equal(F.restyleCommand(text), false, text);
  assert.equal(F.requested('Do not restyle this page'), false);
  const row = require('../command-list').at(-1); assert.equal(row.c, '/restyle'); assert.equal(row.secret, true); assert.equal(row.opt, 'change');
  const commands = require('../command-sources'); let ran = 0;
  commands.add({ id: 'restyle-fixture', showInBar: () => true, setShowInBar() {}, commands: () => [{ c: '/restyle', opt: 'change' }], run: () => { ran++; } });
  try { await assert.rejects(commands.run({}, { source: 'restyle-fixture', command: '/restyle bigger text' }), /owner-only/); assert.equal(ran, 0); }
  finally { commands.remove('restyle-fixture'); }
  const shell = fs.readFileSync(require.resolve('../shell/shell'), 'utf8');
  const args = vm.runInNewContext(shell.match(/const WITH_ARGS = (.+);/)[1]); assert.equal(args.exec('/restyle bigger text without a poster')[2], 'bigger text without a poster');
  const handler = vm.runInNewContext('(' + shell.match(/'\/restyle': (.+)\n/)[1] + ')', { call: async r => ({ ok: true, text: r }), echo() {}, errText: r => r.message, epoch: { chat: { ask: text => text } } });
  assert.equal((await handler('')).text, '/restyle'); assert.equal((await handler('bigger text')).text, '/restyle bigger text');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w7-restyle-'));
  let dispose, privateP;
  try {
    profiles.register({ isTest: true, userData: dir, root: dir, handle() {} }); await profiles.init(dir);
    const P = profiles.fallback(), wc = new EventEmitter(); let url = 'https://example.test/story', active = 1, fields = [], blocked = false, afterExec, inserted;
    wc.getURL = () => url; wc.getTitle = () => 'Story'; wc.isDestroyed = () => false;
    wc.insertCSS = async css => { inserted = css; return 'restyle-key'; }; wc.removeInsertedCSS = async () => { inserted = null; };
    const pg = { safety() { if (blocked) throw Error('Blocked page'); }, frameUrls: () => [], exec: async code => {
      const result = vm.runInNewContext(code, { URL, location: { href: url }, document: { title: 'Story', querySelectorAll: () => fields } });
      afterExec?.(); return result;
    } };
    const m = { wcOf: () => wc, pageFor: () => pg, activeId: () => active, list: () => ({ activeId: active, tabs: [{ id: 1, url, title: 'Story' }] }) };
    dispose = styles.watch(P, 1, wc, () => {}, m);
    const make = (text, profile = P) => {
      const message = { id: 'reply', streaming: true }, consent = Q.turn({ chatId: 'chat', message, running: () => true, changed() {} });
      const tool = styles.ownerTurn(profile, { m, t: { id: 1, url }, text, state: { ownerMessage: text, tabTainted: true }, consent, read: async () => ({ page: { title: 'Story' } }) });
      return { message, consent, tool };
    };
    for (const text of ['/restyle', '/restyle bigger text', '/restyle bigger text without the video poster', "/restyle don't hide the controls"]) {
      const x = make(text);
      try {
        assert.equal((await x.tool('context')).host, 'example.test');
        assert.equal((await x.tool('apply', { css: 'body{font-size:22px}' })).ok, true);
        assert.ok(inserted.includes('font-size:22px!important')); assert.equal(x.message.consentCards, undefined);
        assert.equal(fs.existsSync(path.join(P.dir, 'site-styles.json')), false);
        await styles.of(P).resolve('example.test', 'undo');
      } finally { x.consent.dispose(); }
    }
    for (const next of ['https://example.test/login', 'https://example.test/checkout', 'https://accounts.google.com/']) {
      url = next; const x = make('/restyle');
      try { await assert.rejects(x.tool('context'), /unavailable/); assert.equal(x.message.consentCards, undefined); }
      finally { x.consent.dispose(); }
    }
    const chat = require('../chat-store'); let c;
    chat._setDeps({ tabs: m, keys: { ready: Promise.resolve(), get: () => 'fixture' }, settings: require('../settings-store').create({}), safe: () => ({}) });
    try {
      c = chat.create({ profile: P, userData: dir }); await c.ready;
      const r = await c.send({ text: '/restyle bigger text' }, m);
      assert.equal(r.ok, false); assert.match(r.message, /unavailable/); assert.equal(c._chats().length, 0);
    } finally { c?.dispose(); chat._setDeps(null); }
    url = 'https://example.test/story';
    for (const unsafe of ['password', 'cc-number', 'blocked', 'background', 'switch']) {
      fields = unsafe === 'password' || unsafe === 'cc-number' ? [{ tagName: 'INPUT', type: unsafe, autocomplete: unsafe, ownerDocument: { defaultView: { getComputedStyle: () => ({}) } }, getClientRects: () => [], getAttribute: () => '' }] : [];
      blocked = unsafe === 'blocked'; active = unsafe === 'background' ? 2 : 1; afterExec = unsafe === 'switch' ? () => { active = 2; } : null;
      const x = make('/restyle without a poster');
      try { await assert.rejects(x.tool('apply', { css: 'body{color:red}' }), /unavailable|Blocked|changed/); assert.equal(x.message.consentCards, undefined); }
      finally { x.consent.dispose(); }
    }
    fields = []; blocked = false; active = 1; afterExec = null;
    await assert.rejects(styles.guard(P, m, { id: 1, url: 'epoch://settings', internal: 'settings' }, undefined, true), /Open a web page/);
    privateP = profiles.ephemeral(P); const x = make('/restyle bigger text', privateP);
    try {
      const pending = x.tool('context'); await new Promise(r => setImmediate(r));
      assert.equal(x.message.consentCards[0].question, 'Restyle example.test in this private session?');
      x.consent.answer({ chatId: 'chat', messageId: 'reply', cardId: x.message.consentCards[0].id, yes: true }, true);
      await pending; assert.equal(styles.of(privateP).privateConfirmed, true);
      assert.equal(fs.existsSync(path.join(privateP.dir, 'site-styles.json')), false);
    } finally { x.consent.dispose(); }
  } finally { dispose?.(); if (privateP) profiles.dropEphemeral(privateP); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('w7 restyle self-check ok · explicit fast path, bar routing, front page, hard limits, private confirmation and owner-only dispatch');
})().catch(e => { console.error(e); process.exitCode = 1; });
