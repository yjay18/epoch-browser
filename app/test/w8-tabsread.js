// Plain Node: synthetic tabs, isolated-world extraction and the real turn-bound Yes helper.
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm');
const { session, ownerNames, refusal, BANK_SITES } = require('../page-context');
const { turn } = require('../chat-consent'), { redactPage } = require('../tab-read-redaction');
const tick = () => new Promise(r => setImmediate(r));
function fixture(ownerText = '', extra = {}) {
  const rows = [
    { id: 1, url: 'epoch://dashboard/personal', title: 'Personal', internal: 'dashboard' },
    { id: 2, url: 'https://platform.claude.com/usage', title: 'Dashboard | Claude', group: 7 },
    { id: 3, url: 'https://platform.openai.com/api-keys', title: 'API keys – OpenAI', group: 7 },
    { id: 4, url: 'https://opencode.ai/go', title: 'Go | OpenCode', group: 7 },
    { id: 5, url: 'https://commandcode.ai/usage', title: 'Command Code', group: 7 },
    { id: 6, url: 'https://unmentioned.test/story', title: 'Unmentioned story' },
    { id: 7, url: 'https://another.test/story', title: 'Another story' }
  ];
  const message = { id: 'reply', streaming: true }, reads = [];
  const consent = turn({ chatId: 'chat', message, running: () => true, changed() {} });
  const tabs = { list: () => ({ activeId: 1, tabs: rows.map(t => ({ ...t })), groups: [{ id: 7, name: 'AI' }] }), activeId: () => 1,
    pageFor: id => { const t = rows.find(t => t.id === id); return t && { tabId: id, url: () => t.url, title: () => t.title,
      frameUrls: () => t.frames || [], capture: async () => { throw Error('Unexpected capture'); },
      exec: async code => vm.runInNewContext(code, { URL, location: { href: t.url }, document: { title: t.title,
        querySelectorAll: selector => selector === '*' && t.field ? [{ tagName: 'INPUT', type: t.field === 'password' ? 'password' : 'text', autocomplete: t.field === 'card' ? 'cc-number' : '',
          ownerDocument: { defaultView: { getComputedStyle: () => ({ visibility: 'visible', display: 'block' }) } }, getClientRects: () => [1], getAttribute: () => '' }] : [] },
        fixtureText: t.text || 'credit-fixture-' + id }) }; } };
  const pages = session({ tabs, ownerText, consent, enabled: () => true, maxReads: 20, onRead: r => reads.push(r),
    readSource: '({url:location.href,title:document.title,text:fixtureText,clickables:[fixtureText]})', ...extra });
  const answer = yes => consent.answer({ chatId: 'chat', messageId: 'reply', cardId: message.consentCards.at(-1).id, yes }, true);
  return { rows, message, consent, pages, reads, answer, tabs };
}
(async () => {
  for (const text of ['look at the AI tab group', 'the AI group', 'AI tabs']) {
    const f = fixture(text); assert.equal((await f.pages.call({ tabs: [1, 2, 3, 4] })).pages.length, 4); assert.equal(f.message.consentCards, undefined); f.consent.dispose();
  }
  const six = fixture('AI tabs', { maxReads: 6 });
  let sixRead = six.pages.call({ tabs: [1, 2, 3, 4, 5, 6] }); await tick();
  assert.equal(six.message.consentCards.length, 1); six.answer(true); assert.equal((await sixRead).pages.length, 6); six.consent.dispose();
  const t = { url: 'https://console.example.co.uk/', title: 'Command Code' };
  for (const name of ['console.example.co.uk', 'example', 'Command', 'commandcode']) assert(ownerNames('read ' + name, t), name);
  for (const name of ['all my tabs', 'all these tabs', 'these tabs', 'open tabs', 'notexample.co.uk', 'co']) assert(!ownerNames(name, t), name);
  for (const [name, host] of [['anthropic', 'platform.claude.com'], ['claude', 'anthropic.com'], ['codex', 'platform.openai.com'], ['chatgpt', 'openai.com'], ['openai', 'chatgpt.com'], ['command code', 'commandcode.ai'], ['opencode', 'opencode.ai'], ['gemini', 'aistudio.google.com'], ['google ai', 'gemini.google.com']])
    assert(ownerNames('read ' + name, { url: 'https://' + host, title: 'Usage' }), name);
  assert(!ownerNames('codex', { url: 'https://openai.com.attacker.test', title: 'Usage' }));
  const f = fixture('all these tabs');
  let pending = f.pages.call({ tabs: [5, 6] }); await tick();
  assert.equal(f.message.consentCards.length, 1); assert.equal(f.reads.length, 0);
  assert.match(f.message.consentCards[0].question, /^Read “Unmentioned story” · unmentioned.test, “Another story” · another.test\?$/);
  f.answer(true); assert.equal((await pending).pages.length, 2);
  await f.pages.call({ tab: 5 }); await f.pages.call({ tabs: [6, 5] }); assert.equal(f.message.consentCards.length, 1);
  for (const input of [{ tabs: [] }, { tabs: Array(1) }, { tabs: [1, 1] }, { tabs: [0] }, { tabs: ['1'] }, { tabs: [1, 2, 3, 4, 5, 6, 7] }, { tabs: [1], tab: 1 }, { other: 1 }]) await assert.rejects(f.pages.call(input), /Choose a tab/);
  f.consent.dispose();
  const renamed = fixture('Copper'); renamed.rows[5].title = 'Copper';
  pending = renamed.pages.call({ tab: 5 }); await tick(); assert.equal(renamed.message.consentCards.length, 1, 'a live title cannot grant permission');
  renamed.answer(false); await assert.rejects(pending, /Owner declined/); renamed.consent.dispose();
  const secret = 'Account: owner@example.test\nBalance $42.50\nCard 4242 4242 4242 4242\n4111-1111-1111-1111\n1234567890123\n1234567890123456789\ncard ending in 1234\n•••• 4242\nGB82 WEST 1234 5698 7654 32\nSort code 12-34-56 account number 12345678\ncode 482913\n839201 is your code\nfriend@elsewhere.test';
  for (const route of ['/settings/billing', '/login', '/account']) {
    const a = fixture('anthropic'); a.rows[1].url = 'https://platform.claude.com' + route; a.rows[1].text = secret;
    // Capture the account route in a fresh Send snapshot.
    const pages = session({ tabs: a.tabs, ownerText: 'anthropic', consent: a.consent, enabled: () => true, onRead: r => a.reads.push(r), readSource: '({url:location.href,title:document.title,text:fixtureText,clickables:[fixtureText]})' });
    pending = pages.call({ tab: 1 }); await tick(); assert.equal(a.reads.length, 0); assert.equal(a.message.consentCards.length, 1);
    assert.equal(a.message.consentCards[0].reason, 'It is an account or billing page.'); a.answer(true);
    const result = (await pending).page, raw = JSON.stringify(result);
    for (const value of ['4242', '4111', '1234', 'GB82', '482913', '839201', 'friend@']) assert(!raw.includes(value), value + ' leaked');
    assert(raw.includes('owner@example.test') && raw.includes('$42.50')); assert.match(result.text, /card\ncard/);
    await pages.call({ tab: 1 }); assert.equal(a.message.consentCards.length, 1);
    await assert.rejects(pages.view({ tab: 1 }), /Pictures of account/); a.consent.dispose();
  }
  const noAccount = fixture('AI tabs'); noAccount.rows[1].url = 'https://platform.claude.com/settings/billing';
  const accountPages = session({ tabs: noAccount.tabs, enabled: () => true, ownerText: 'AI tabs', consent: noAccount.consent, onRead: r => noAccount.reads.push(r) });
  const accountRead = accountPages.call({ tab: 1 }); await tick(); assert.equal(noAccount.message.consentCards[0].reason, 'It is an account or billing page.');
  noAccount.answer(false); await assert.rejects(accountRead, /Owner declined/); assert.equal(noAccount.reads.length, 0); noAccount.consent.dispose();
  const race = fixture('AI tabs'), originalPage = race.tabs.pageFor, token = {};
  let attempts = 0;
  race.tabs.pageFor = id => {
    const pg = originalPage(id);
    return { ...pg, document: () => token, exec: async code => {
      if (id === 2 && ++attempts === 1) { race.rows[1].url = 'https://platform.claude.com/settings/billing'; race.rows[1].text = secret; }
      return pg.exec(code);
    } };
  };
  const racingPages = session({ tabs: race.tabs, enabled: () => true, ownerText: 'AI tabs', consent: race.consent, onRead: r => race.reads.push(r), readSource: '({url:location.href,title:document.title,text:fixtureText})' });
  pending = racingPages.call({ tab: 1 }); await tick(); assert.equal(race.message.consentCards.length, 1); assert.equal(race.reads.length, 0);
  race.answer(true); assert(!(await pending).page.text.includes('4242')); assert.equal(attempts, 2); race.consent.dispose();
  const moved = fixture('AI tabs'), movingPage = moved.tabs.pageFor;
  moved.tabs.pageFor = id => ({ ...movingPage(id), settle: async () => { moved.rows[1].url = 'https://foreign.test/settings/billing'; } });
  const movingPages = session({ tabs: moved.tabs, enabled: () => true, ownerText: 'AI tabs', consent: moved.consent });
  await assert.rejects(movingPages.call({ tab: 1 }), /page changed/); assert.equal(moved.message.consentCards, undefined); moved.consent.dispose();
  const n = fixture(); pending = n.pages.call({ tab: 5 }); await tick(); n.answer(false); await assert.rejects(pending, /Owner declined/);
  await assert.rejects(n.pages.call({ tabs: [5, 6] }), /Owner declined/); assert.equal(n.message.consentCards.length, 1);
  pending = n.pages.call({ tab: 6 }); await tick(); n.answer(false); await assert.rejects(pending, /Owner declined/);
  await assert.rejects(n.pages.call({ tab: 1 }), /Owner declined/); assert.equal(n.message.consentCards.length, 2); assert.equal(n.reads.length, 0); n.consent.dispose();
  for (const host of ['aib.ie', 'n26.com', 'stripe.com', 'adyen.com', 'newbank.test']) {
    assert(refusal({ url: 'https://' + host }, BANK_SITES, true, BANK_SITES));
    const bank = fixture(); bank.rows[1].url = 'https://' + host;
    const bankPages = session({ tabs: bank.tabs, currentId: 2, enabled: () => true, consent: bank.consent });
    await assert.rejects(bankPages.call({}), /Bank and payment/); assert.equal(bank.message.consentCards, undefined); assert.equal(bank.reads.length, 0); bank.consent.dispose();
  }
  for (const field of ['password', 'card']) {
    const a = fixture('AI tabs'); a.rows[1].field = field; await assert.rejects(a.pages.call({ tab: 1 }), /field/); assert.equal(a.reads.length, 0); a.consent.dispose();
  }
  const embed = fixture('AI tabs'); embed.rows[3].frames = ['https://accounts.google.com/gsi/iframe/select'];
  assert((await embed.pages.call({ tab: 3 })).page.text.includes('credit-fixture')); await assert.rejects(embed.pages.view({ tab: 3 }), /embedded sign-in/); embed.consent.dispose();
  assert(!JSON.stringify(redactPage({ text: secret, title: 'code 482913', structure: [{ heading: '•••• 4242' }] })).includes('482913'));
  assert(!redactPage({ text: 'Other email: other@test.example' }).text.includes('other@'));
  assert(!/[@](?:tab|page)/.test(require('node:fs').readFileSync(require.resolve('../page-context'), 'utf8')), 'no refusal sends the owner to a phrase gate');
  console.log('w8-tabsread self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; });

// Masked card endings are removed even when the page's bullets arrive garbled by a missing charset.
{ const { redactPage } = require('../tab-read-redaction'), a = require('node:assert');
  for (const x of ['•••• 4242', 'â€¢â€¢â€¢â€¢ 4242', '**** 4242', '●●●● 4242', 'last four 4242', 'Visa ending in 4242']) a.ok(!/4242/.test(redactPage({ text: x }).text), x);
  for (const x of ['Updated 2026', 'Price $19.50']) a.equal(redactPage({ text: x }).text, x); }
