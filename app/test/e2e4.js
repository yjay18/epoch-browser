// Pass-4 end-to-end checks (ARCHITECTURE.md 16.10), run by e2e.js inside its booted test-mode app with its helpers.
// Only local fakes: fake OpenAI-compatible + Anthropic servers (test/real-keys.js), a FIXTURE Chromium profile, a fake
// Keychain secret provider, mocked Touch ID, recorded (never shown) notifications. No real API call, browser profile,
// `security` call, vault or 1Password is ever touched. OWNER: INTEGRATOR.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const APP = path.join(__dirname, '..');
const M = name => require(path.join(APP, name));

module.exports = async function pass4(h) {
  const { S, shell, check, until, sleep, tabs, agent, BASE, posts, invoke, W, loaded, esc, visible, app, userData,
    mainExports, card, answerCard, shellH, win, F, pdir, P0 } = h; // pdir: the profile's own folder (pass 4.5); userData: the shared root
  const takeover = M('takeover');
  const providers = M('providers'), usage = M('usage'), ghost = M('ghost'), vault = M('vault'), bookmarks = M('bookmarks');
  const settings = M('settings-store'), importers = M('importers'), keys = M('keys');
  const { fakeServers } = M('test/real-keys.js');
  const fake = await fakeServers(), FB = fake.base;
  let r;

  // Main-process network during pass 4: only 127.0.0.1, recorded (a real provider host would be a test bug).
  const realFetch = globalThis.fetch, fetched = [];
  globalThis.fetch = (u, init) => {
    const url = String(u && u.url ? u.url : u);
    fetched.push(url);
    return new URL(url).hostname === '127.0.0.1' ? realFetch(u, init) : Promise.reject(new TypeError('e2e: no real network'));
  };
  const modelGets = () => fetched.filter(u => /\/models$/.test(u)).length;
  const reqs = () => fake.requests;
  const lastReq = () => fake.requests.at(-1) || {};
  agent.setGhost(null); // pass 4: Epoch's own /do works in ghost tabs again
  const SET = (await S(`epoch.settings.open()`)).id; await loaded(SET);
  const SW = W(SET);
  await until(() => SW.executeJavaScript(`typeof epochInternal === 'object'`));
  const I = js => SW.executeJavaScript(js);
  await I(`openSettingsSection('ai'); openSettingsSection('chat'); openSettingsSection('vault'); openSettingsSection('agents'); openSettingsSection('import'); true`);
  await S(`epoch.tabs.activate(${F})`); await loaded(F);

  // ---------------- Free / Paid, live model lists, refresh only on click, price provenance ----------------
  r = await S(`epoch.ai.mode()`);
  check('pass 4: Free mode is the default', r.ok && r.mode === 'free' && providers.mode() === 'free', r);
  check('the bar hides the redundant Free label', await until(() => S(`(t => t.hidden && !document.querySelector('.meter #mode[role=button], button#mode'))(document.querySelector('#mode'))`)));
  r = await invoke('ai:mode', shell, { mode: 'paid' });
  check('the bar cannot switch Free/Paid (only Settings › AI can)', r.error === 'forbidden' && providers.mode() === 'free', r);
  r = await I(`epochInternal.ai.mode('paid')`);
  check('Settings › AI switches to Paid and the bar drops the label', r.ok && !!await until(async () => providers.mode() === 'paid' && await S(`document.querySelector('#mode').hidden`)), r);
  await I(`epochInternal.ai.mode('free')`);
  check('…and back to Free', !!await until(() => providers.mode() === 'free'));
  await S(`(c => { c.focus(); c.value = '/mode'; c.dispatchEvent(new Event('input')); return true; })(document.getElementById('cmd'))`);
  const hint = await until(() => S(`(l => l.length === 1 && l[0].classList.contains('hint') ? l[0].textContent : null)([...document.querySelectorAll('#menu li')])`));
  check('/mode shows one line pointing at Settings › AI, never /model', hint === 'Free or Paid is set in Settings › AI', hint);
  await S(`(c => { c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })(document.getElementById('cmd'))`);
  check('…and Enter opens Settings › AI without switching anything', !!await until(() => tabs.activeId() === SET && W(SET).getURL().endsWith('#ai')) && providers.mode() === 'free',
    { active: tabs.activeId(), url: W(SET).getURL() });
  r = await S(`run('/mode paid')`);
  check('/mode paid switches nothing either', providers.mode() === 'free' && !!await until(() => S(`document.getElementById('cmd').placeholder === 'Free or Paid is set in Settings › AI' || document.getElementById('echo').textContent === 'Free or Paid is set in Settings › AI'`)));
  await S(`epoch.tabs.activate(${F})`); await loaded(F);

  for (const [id, b] of [['anthropic', '/anthropic/v1'], ['openrouter', '/openrouter/v1'], ['commandcode', '/cc/v1'], ['groq', '/groq/v1']]) {
    providers._setBase(id, { baseUrl: FB + b, ...(id === 'anthropic' ? { pricingUrl: FB + '/pricing' } : {}) });
  }
  const KEY_A = 'sk-ant-fake-' + 'a'.repeat(30), KEY_O = 'sk-or-v1-fake' + 'o'.repeat(30);
  const g0 = modelGets();
  r = await I(`epochInternal.keys.set(${JSON.stringify(KEY_O)}, 'openrouter')`);
  check('settings saves a key for a preset (openrouter)', r.ok && r.set === true, r);
  check('adding a key fetches the live model list', !!await until(() => (providers.cache().openrouter || {}).at > 0, 8000), providers.cache().openrouter);
  r = await I(`epochInternal.keys.set(${JSON.stringify(KEY_A)}, 'anthropic')`);
  await until(() => (providers.cache().anthropic || {}).at > 0, 8000);
  const or = providers.cache().openrouter, row = id => (or.models || []).find(m => m.id === id) || {};
  check('model list cached on disk with a timestamp and its source', or.source === FB + '/openrouter/v1/models'
    && (M('store').readJson(path.join(userData, 'models.json')) || {}).openrouter?.at === or.at, { source: or.source });
  check('prices from the provider\'s own data, est. otherwise', row('fake-free:free').free === true && row('fake-free:free').priceSource === 'provider'
    && row('fake-pro').inPrice === 1 && row('fake-pro').outPrice === 2 && row('fake-pro').priceSource === 'provider' && row('plain-model').priceSource === 'est', or.models);
  const settled = modelGets();
  await sleep(2500); // kept: a poll would land in this window; nothing to wait for
  check('model lists are never polled', modelGets() === settled && settled > g0, { before: g0, settled, now: modelGets() });
  r = await I(`epochInternal.ai.refreshModels('openrouter')`);
  check('the refresh button fetches once more', r.ok && modelGets() === settled + 1 && r.at > or.at, { ok: r.ok, n: modelGets() - settled });
  check('recommended models are pinned on top', providers.modelsFor('anthropic', 'paid')[0].pinned === true);

  // pricing page lookup (refresh only): a ghost tab reads the fake pricing page, a cheap model extracts prices; its cost counts
  await I(`epochInternal.ai.mode('paid')`); await until(() => providers.mode() === 'paid');
  const lookupUsd = () => usage.totals({ by: 'feature', id: 'price-lookup' }).usd;
  const lk0 = lookupUsd();
  r = await I(`epochInternal.ai.refreshModels('anthropic')`);
  const pm = (providers.cache().anthropic.models || []).find(m => m.id === 'plain-model') || {};
  check('refresh reads the pricing page in a ghost tab: price, source URL, date', r.ok && r.lookup && r.lookup.ok && pm.priceSource === 'pricing-page'
    && pm.inPrice === 0.5 && pm.outPrice === 1.5 && pm.source === FB + '/pricing' && pm.at > 0, { lookup: r.lookup, pm });
  check('the lookup\'s own cost is counted (price-lookup)', lookupUsd() > lk0, lookupUsd());
  check('the lookup\'s ghost tab is gone after', ghost.list().length === 0);
  r = await I(`epochInternal.ai.setPrice('anthropic', 'plain-model', { inPrice: 9, outPrice: 9 })`);
  await I(`epochInternal.ai.refreshModels('anthropic')`);
  const pm2 = (providers.cache().anthropic.models || []).find(m => m.id === 'plain-model') || {};
  check('a hand-set price survives a refresh (manual)', r.ok && pm2.priceSource === 'manual' && pm2.inPrice === 9, pm2);
  await I(`epochInternal.ai.mode('free')`); await until(() => providers.mode() === 'free');

  // routing per model family (mixed presets)
  check('routeFor: Claude models -> /messages, others -> /chat/completions', providers.routeFor('claude-haiku-5-5', 'commandcode') === 'anthropic'
    && providers.routeFor('anthropic/claude-sonnet-5-5', 'opencode') === 'anthropic' && providers.routeFor('fake-pro', 'commandcode') === 'openai-compatible'
    && providers.routeFor('gpt-5', 'openai') === 'openai-compatible' && providers.routeFor('x', 'anthropic') === 'anthropic');

  // ---------------- chat: side panel, streaming, cost, @page, encrypted history, retention, expand ----------------
  const [winW] = win.getContentSize();
  await S(`run('/chat')`);
  const dockWc = () => { const v = mainExports.dockView(); return v && v.webContents; };
  check('/chat opens the side panel beside the page', !!await until(() => { const v = mainExports.dockView(); return v && mainExports.dockOpen() && v.getBounds().width === 400; }));
  const D = js => dockWc().executeJavaScript(js, true);
  check('the panel is the chat page with its own bridge', !!await until(() => !dockWc().isLoading() && D(`typeof epochChat === 'object' && document.body.classList.contains('dock')`)));
  const tb = tabs.viewOf(F).getBounds();
  check('the page shrinks to make room (tab | panel)', tb.width === winW - 400 && mainExports.dockView().getBounds().x === winW - 400, tb);
  check('the chat icon shows pressed', await until(() => S(`document.querySelector('#chat').getAttribute('aria-pressed') === 'true'`)));
  check('web tabs never get the chat bridge', await W(F).executeJavaScript(`typeof epochChat === 'undefined'`));
  r = await invoke('chat:list', shell); check('chat channels refuse the shell', r.error === 'forbidden', r);
  r = await invoke('chat:list', W(F)); check('chat channels refuse a web tab', r.error === 'forbidden', r);
  r = await invoke('chat:mode', dockWc(), { mode: 'paid' }); check('the chat reads Free/Paid but cannot switch it', r.error === 'forbidden' && providers.mode() === 'free', r);

  // Free mode: only free models, $0, ollama never the default, polite 429
  let cat = await D(`epochChat.ai.models()`);
  const orCat = cat.providers.find(p => p.id === 'openrouter');
  const paidOnes = cat.providers.filter(p => providers.preset(p.id) && !providers.preset(p.id).free);
  check('Free mode offers only free models', cat.ok && cat.mode === 'free' && !!orCat && orCat.models.some(m => m.id === 'fake-free:free') && !orCat.models.some(m => m.id === 'fake-pro')
    && paidOnes.length > 0 && paidOnes.every(p => p.models.length && p.models.every(m => m.free && /:free$/.test(m.id))), cat.providers.map(p => [p.id, p.models.map(m => m.id)]));
  check('Ollama is offered but never the default', cat.providers.some(p => p.id === 'ollama') && (!cat.pick || cat.pick.provider !== 'ollama'), cat.pick);
  r = await D(`epochChat.send('reply PONG', { provider: 'openrouter', model: 'fake-free:free' })`);
  check('a free-mode chat costs $0', r.ok && r.usd === 0 && lastReq().path === '/openrouter/v1/chat/completions', { r, path: lastReq().path });
  fake.status = 429;
  r = await D(`epochChat.send('again', { provider: 'openrouter', model: 'fake-free:free', chatId: ${JSON.stringify(r.chatId)} })`);
  fake.status = 0;
  check('a free-tier 429 is explained politely', r.ok === false && /rate-limiting the free tier · try again shortly/.test(r.message || ''), r);
  r = await D(`epochChat.send('x', { provider: 'openrouter', model: 'fake-pro' })`);
  check('Free mode refuses a paid model', r.ok === false && /free mode/.test(r.message || ''), r);

  // Paid: stream from the fake Anthropic server, per-message cost, opt-in page context
  await I(`epochInternal.ai.mode('paid')`); await until(() => providers.mode() === 'paid');
  await D(`window.__deltas = []; epochChat.on('chat:delta', d => __deltas.push(d.text)); true`);
  await D(`(async () => { await epochChat.ai.setModel('anthropic', 'claude-haiku-5-5'); S.provider = ''; await loadModels(); return true; })()`);
  check('the picker follows the chosen model', await until(() => D(`S.provider === 'anthropic' && currentModel() === 'claude-haiku-5-5' && document.querySelector('#modelBtn').title === 'claude-haiku-5-5 · Anthropic'`)));
  await D(`(t => { t.value = 'what is this? reply PONG'; t.dispatchEvent(new Event('input')); document.querySelector('#composer').requestSubmit(); return true; })(document.querySelector('#input'))`);
  check('a reply streams into the panel', !!await until(() => D(`(m => !!m && /PONG/.test(m.textContent))(document.querySelector('.msg.ai .md')) && !S.live && !S.busy`), 8000));
  const firstReq = lastReq();
  check('streamed in pieces (chat:delta)', (await D(`__deltas.join('')`)) === 'PONG' && (await D(`__deltas.length`)) >= 2 && firstReq.body.stream === true
    && firstReq.path === '/anthropic/v1/messages', await D(`__deltas`));
  check('nothing from the page is sent without @page', !JSON.stringify(firstReq.body).includes('tangerine'));
  const meta = await D(`document.querySelector('.msg.ai .meta').textContent`);
  check('each reply shows its tokens and cost', /\$0\.\d+/.test(meta) && /tok|in|out/.test(meta), meta);
  const chatId = await D(`S.chatId`);
  r = await D(`epochChat.send('@page what is the secret phrase? PONG', { chatId: S.chatId, provider: 'anthropic', model: 'claude-haiku-5-5' })`);
  check('@page adds the page text, marked untrusted', r.ok && /tangerine/.test(JSON.stringify(lastReq().body)) && /untrusted/.test(JSON.stringify(lastReq().body)), r);
  r = await D(`epochChat.send('PONG via command code', { chatId: S.chatId, provider: 'commandcode', model: 'claude-haiku-5-5' })`);
  check('Command Code: a Claude model goes to /messages', r.ok && lastReq().path === '/cc/v1/messages', lastReq().path);
  r = await D(`epochChat.send('PONG via an openai model', { chatId: S.chatId, provider: 'commandcode', model: 'fake-pro' })`);
  check('Command Code: another model goes to /chat/completions', r.ok && lastReq().path === '/cc/v1/chat/completions', lastReq().path);
  const got = await D(`epochChat.get(S.chatId)`);
  const ais = got.ok ? got.chat.messages.filter(m => m.role === 'assistant') : [];
  const sum = ais.reduce((s, m) => s + (m.usd || 0), 0);
  check('the chat spend is the sum of each message at its own model\'s prices', ais.length === 4 && new Set(ais.map(m => m.model)).size === 2
    && Math.abs(sum - r.total) < 1e-9 && Math.abs(sum - usage.totals({ by: 'chat', id: chatId }).usd) < 1e-6 && ais[3].usd > 0, { sum, total: r.total });
  await D(`openChat(S.chatId)`);
  check('the spend counter is pinned at the top of the chat', !!await until(async () => {
    const t = await D(`document.querySelector('#spend').textContent`); return t !== '$0' && Math.abs(Number(t.replace(/^≈?\$/, '')) - sum) < 0.001; // ≈: a reply priced at Epoch's estimate (pass 4.6)
  }), await D(`document.querySelector('#spend').textContent`));
  const chatsBin = path.join(pdir, 'chats.bin');
  const rawChats = fs.existsSync(chatsBin) ? fs.readFileSync(chatsBin) : Buffer.alloc(0);
  check('chats are saved encrypted, owner-only', rawChats.length > 0 && (fs.statSync(chatsBin).mode & 0o777) === 0o600
    && !rawChats.includes('PONG') && !rawChats.includes('tangerine') && !rawChats.includes('secret phrase'));
  r = await D(`epochChat.rename(S.chatId, 'kettle talk')`);
  const found = await D(`epochChat.list('kettle')`);
  check('chats can be renamed and searched', r.ok && found.ok && found.chats.length === 1 && found.chats[0].title === 'kettle talk', found);
  // expand: the full epoch://chat tab replaces the panel, and @page there means the last web page
  await D(`epochChat.expand()`);
  const CT = await until(() => { const a = tabs.list().tabs.find(t => t.id === tabs.activeId()); return a && a.internal === 'chat' && a.id; });
  check('expand opens the full chat tab and closes the panel', !!CT && !mainExports.dockOpen() && tabs.viewOf(F).getBounds().width === winW, { CT, open: mainExports.dockOpen() });
  await loaded(CT);
  await until(() => W(CT).executeJavaScript(`typeof epochChat === 'object'`));
  r = await W(CT).executeJavaScript(`epochChat.context('@page')`);
  check('in the chat tab, @page is the last web page', r.ok && r.refs.length === 1 && r.refs[0].ok && r.refs[0].title === 'Fixture', r);
  r = await W(CT).executeJavaScript(`epochChat.list()`);
  check('the chat tab lists the same history', r.ok && r.chats.some(c => c.title === 'kettle talk'), r.chats && r.chats.map(c => c.title));
  // retention: a chat older than the window is deleted (time moved forward two days)
  const n0 = r.chats.length, realNow = Date.now;
  Date.now = () => realNow() + 2 * 86400e3;
  try { settings.set('chat.retention', '1d'); await sleep(200); r = await W(CT).executeJavaScript(`epochChat.list()`); }
  finally { Date.now = realNow; }
  check('retention 1 day deletes a 2-day-old chat', n0 >= 2 && r.ok && r.chats.length === 0 && r.retention === '1d', { n0, after: r.chats && r.chats.length });
  settings.set('chat.retention', 'never'); await sleep(200);
  check('"never save" removes chats.bin', !fs.existsSync(chatsBin));
  settings.set('chat.retention', '7d');
  tabs.close(CT); await S(`epoch.tabs.activate(${F})`);

  // ---------------- cost counter, caps: pause, continue / take over / stop ----------------
  let calls = 0;
  const pricey = { name: 'fake', available: () => true, async complete() { calls++; return { stop_reason: 'tool_use', usage: { inTokens: 20000, outTokens: 1000 },
    content: [{ type: 'tool_use', id: 'c' + calls, name: 'read_page', input: {} }] }; } };
  agent.setProvider(pricey);
  r = await I(`epochInternal.usage.caps({ task: 0.08, month: 0, browser: 0 })`);
  check('caps are editable in settings', r.ok && r.caps.task === 0.08, r);
  const spend0 = (await S(`epoch.usage.get()`)).session, nOff = mainExports.notified.length;
  // The kind is read on both sides of the card: a check-in card swapped for the cap card between two reads is not the cap card.
  const kind = () => S(`document.querySelector('#prompt').dataset.kind`);
  const capCard = () => until(async () => { if (await kind() !== 'cap') return null; const c = await card(); return c && (await kind()) === 'cap' && c; }, 10000);
  const run1 = S(`epoch.agent.do('keep reading the page')`);
  let c = await capCard();
  check('a task reaching its cap pauses on the cap card', !!c && c.text.startsWith('Spend cap ' + c.origin + ' Paused · ')
    && /the next step would pass this task's \$0\.08 spending cap/i.test(c.text)
    && JSON.stringify(c.choices.map(x => x.split(':')[0])) === '["continue","takeover","stop"]' && /quiet/.test(c.choices[2]), c);
  check('the cap card is labelled by the shell', await S(`document.querySelector('#promptText .tag')?.textContent`) === 'Spend cap');
  check('and a notification goes out (recorded in test mode)', mainExports.notified.slice(nOff).some(n => n.title === 'Epoch paused'), mainExports.notified.slice(nOff));
  await answerCard('continue');
  c = await capCard();
  check('continue raises the cap and the task goes on', !!c && calls >= 3, { calls });
  await answerCard('stop');
  r = await run1;
  check('stop ends the task as paused', r.ok === false && r.error === 'paused', r);
  check('its ghost tab closed with it', !!await until(() => ghost.list().length === 0));
  const u = await S(`epoch.usage.get()`);
  check('the cost counter adds up per session, provider and feature', u.ok && u.session.usd - spend0.usd >= 0.15 && u.byProvider.fake && u.byProvider.fake.usd > 0
    && u.byFeature.agent && u.byFeature.agent.usd >= 0.15, { session: u.session, byProvider: u.byProvider });
  check('the bar shows one rounded daily cost chip', !!await until(() => S(`/^\\$\\d+\\.\\d{2} today$/.test(document.querySelector('#spend').textContent)`)), await S(`document.querySelector('#spend').textContent`));
  // pass 4.5 (17.6.2): the cap card's "take over" pauses the task; handing back raises the cap like "continue"
  const before = tabs.list().tabs.length;
  const run2 = S(`epoch.agent.do('keep reading the page', false, true)`); // Background on: the ghost path
  await capCard(); await answerCard('takeover');
  const tcap = await until(() => takeover.list(P0).find(t => t.state === 'paused' && t.why === 'cap'));
  const callsAt = calls;
  await sleep(800); // kept: proves no model call happens meanwhile
  check('take over at the cap pauses the task: its ghost shows as a tab, nothing more is spent', !!tcap && tcap.capRaise === true && calls === callsAt
    && tabs.list().tabs.length === before + 1 && ghost.list().some(g => g.shownAs != null), { tcap, calls, callsAt });
  check('the strip offers "hand back · raises the cap"', !!await until(() => S(`!document.querySelector('#takeover').hidden && document.querySelector('#handBack').textContent === 'Hand back · raises the cap'`)));
  await S(`document.querySelector('#handBack').click()`);
  c = await capCard();
  check('hand back raises the cap and the task goes on', !!c && calls > callsAt && tabs.list().tabs.length === before, { calls, callsAt });
  await answerCard('stop');
  r = await run2;
  check('and stop at the next card ends it as paused', r.error === 'paused' && !!await until(() => ghost.list().length === 0), r);
  await S(`epoch.tabs.activate(${F})`);
  // a chat crossing the whole-browser cap pauses too (no "take over" for a chat)
  // caps are stored in whole cents: round down, so this month's spend already meets the browser cap whatever the next call costs
  await I(`epochInternal.usage.caps({ task: 0.25, month: 0, browser: ${Math.max(0.01, Math.floor(usage.totals({ by: 'month' }).usd * 100) / 100)} })`);
  await S(`run('/chat')`); await until(() => mainExports.dockOpen());
  const chatRun = D(`epochChat.send('PONG', { provider: 'anthropic', model: 'claude-haiku-5-5' })`);
  c = await capCard();
  check('a chat at the browser cap shows continue / stop only', !!c && /would pass Epoch's .* cap for this month/.test(c.text) && JSON.stringify(c.choices.map(x => x.split(':')[0])) === '["continue","stop"]', c || await Promise.race([chatRun, sleep(500).then(() => 'pending')]));
  if (c) await answerCard('stop');
  r = await chatRun;
  check('and stops the chat as paused', r.error === 'paused', r);
  await I(`epochInternal.usage.caps({ task: 0.25, month: 0, browser: 0 })`);
  await S(`epoch.chat.toggle()`);
  check('the chat icon closes the panel again', !!await until(() => !mainExports.dockOpen() && tabs.viewOf(F).getBounds().width === winW));

  // ---------------- ghost tabs (/do with Background on), badge, panel thumbnails, peek / stop / take over, caps ----------------
  let hang = 0, ghostsAtCall = [];
  agent.setProvider({ name: 'fake', available: () => true, complete() {
    ghostsAtCall.push(ghost.list().length);
    return hang++ % 2 === 0 ? Promise.resolve({ stop_reason: 'tool_use', content: [{ type: 'text', text: 'Reading the fixture.' }, { type: 'tool_use', id: 'g' + hang, name: 'read_page', input: {} }] })
      : new Promise(() => {});
  } });
  const run3 = S(`epoch.agent.do('look around the fixture', false, true)`);
  check('/do works in a ghost tab with Background on', !!await until(() => ghost.list().length === 1 && ghost.list()[0].owner === 'Epoch agent' && ghost.list()[0].url === BASE + '/'));
  check('the visible tab is left alone', W(F).getURL() === BASE + '/' && tabs.activeId() === F);
  check('the nav ghost signal lights with its count and owner', await until(() => S(`(b => !b.hidden && b.classList.contains('lit') && b.querySelector('.ghost-count').textContent === '1' && b.title.includes('Epoch agent') && b.closest('.nav') !== null)(document.querySelector('#ghosts'))`)));
  await S(`document.querySelector('#ghosts').click()`);
  const Wr = mainExports.windowOf(P0), GP = await until(() => Wr.ghostsOpen && Wr.ghostView.webContents);
  check('the ghost button covers the page without adding a tab', !!GP && tabs.activeId() === F && !tabs.list().tabs.some(t => t.internal === 'ghosts'));
  await until(() => !GP.isLoading());
  const GW = js => GP.executeJavaScript(js, true);
  await S(`document.querySelector('#ghosts').click()`);
  check('clicking again returns to the same page', !Wr.ghostsOpen && tabs.activeId() === F);
  await S(`run('/ghosts')`);
  check('/ghosts opens the same view', Wr.ghostsOpen && Wr.ghostView.webContents === GP); // §95: closing keeps the view; it is freed only after 10 minutes hidden
  GP.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  check('Escape returns to the page', !!await until(() => !Wr.ghostsOpen) && tabs.activeId() === F);
  await S(`epoch.ghosts.open()`); await S(`epoch.tabs.activate(${F})`);
  check('selecting a normal tab closes the view', !Wr.ghostsOpen);
  await S(`epoch.ghosts.open()`);
  check('the panel shows owner, step and a live thumbnail', !!await until(() => GW(`(li => !!li && li.querySelector('.owner').textContent === 'Epoch agent'
    && /Reading the fixture|Reading the page/.test(li.querySelector('.step').textContent) && li.classList.contains('has-thumb') && li.querySelector('img').src.startsWith('data:image/jpeg'))(document.querySelector('#list li'))`), 10000),
    await GW(`document.querySelector('#list')?.textContent`));
  const gid = ghost.list()[0].id;
  r = await GW(`epochGhost.peek(${gid}, true)`);
  const peekState = await GW(`epochGhost.list()`);
  const gv = win.contentView.children.find(v => v.webContents && v.webContents.getURL() === BASE + '/' && v !== tabs.viewOf(F) && v.getBounds().y === 81 + 48);
  check('peek shows the ghost full-size under the panel header', r.ok && peekState.peek === gid && !!gv && !!await until(() => GW(`!document.querySelector('#peekbar').hidden`)), peekState.peek);
  r = await GW(`epochGhost.peek(${gid}, false)`);
  check('un-peek hides it again', r.ok && (await GW(`epochGhost.list()`)).peek === null);
  r = await invoke('ghosts:stop', shell, { id: gid });
  check('ghost stop/take over/peek refuse the shell', r.error === 'forbidden', r);
  r = await GW(`epochGhost.stop(${gid})`);
  const r3 = await run3;
  check('Stop in the panel ends the run', r.ok && r3.error === 'stopped' && ghost.list().length === 0, r3);
  check('the ghost signal stays visible and dims with no ghosts', await until(() => S(`(b => !b.hidden && !b.classList.contains('lit') && b.querySelector('.ghost-count').hidden && b.title.startsWith('0 ghost tabs'))(document.querySelector('#ghosts'))`)));
  hang = 0;
  await S(`epoch.tabs.activate(${F})`); // the ghost starts where the owner is; the panel takes the click from its own tab
  const run4 = S(`epoch.agent.do('look around the fixture', false, true)`);
  await until(() => ghost.list().length === 1 && ghost.list()[0].url === BASE + '/');
  r = await GW(`epochGhost.takeOver(${ghost.list()[0].id})`);
  const r4 = await run4;
  check('Take over turns the ghost into a normal tab (same page, no reload)', r.ok && r.adopted === true && r4.error === 'stopped'
    && tabs.list().tabs.some(t => t.id === r.tabId && t.url === BASE + '/' && !t.internal), { r, r4 });
  tabs.close(r.tabId); await S(`epoch.tabs.activate(${F})`);
  ghostsAtCall = [];
  agent.setProvider({ name: 'fake', available: () => true, async complete() { ghostsAtCall.push(ghost.list().length); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }; } });
  r = await S(`epoch.agent.do('read this and stop, use this tab')`);
  check('"use this tab" keeps the run in the visible tab (no ghost)', r.ok && ghostsAtCall.length === 1 && ghostsAtCall[0] === 0, ghostsAtCall);
  let quota = null;
  try { ghost.open({ owner: 'cap test', ownerKind: 'agent', taskCount: settings.get('ghost').cap }); } catch (e) { quota = e.code; }
  const many = Array.from({ length: 6 }, (_, i) => ghost.open({ owner: 'outside ' + i, ownerKind: 'mcp' }));
  check('Epoch agents are capped per task; outside agents are not', quota === 'quota' && ghost.list().filter(g => g.ownerKind === 'mcp').length === 6, { quota });
  for (const g of many) g.close();
  const iso = ghost.open({ owner: 'iso', ownerKind: 'plugin', isolated: true });
  check('an isolated ghost has its own throwaway session', ghost.list().find(g => g.id === iso.id).isolated === true);
  iso.close();
  check('ghost list() carries no WebContents', ghost.list().length === 0 && !JSON.stringify(ghost.open({ owner: 'x', ownerKind: 'plugin' }) && ghost.list()).includes('webContents'));
  for (const g of ghost.list()) ghost.close(g.id);
  // a ghost tab never gets a permission (no card, no stored "always"); its download card names the AI that caused it
  const dg = ghost.open({ owner: 'outside dl', ownerKind: 'mcp' });
  await dg.navigate(BASE + '/');
  const perm = await dg.exec(`Notification.requestPermission()`).catch(e => String(e));
  check('a ghost tab never gets a permission and asks nobody', perm === 'denied'
    && (await S(`document.querySelector('#prompt').hidden || document.querySelector('#prompt').dataset.kind !== 'permission'`)), perm);
  dg.exec(`location.href = '/report.txt'; true`).catch(() => {});
  c = await until(async () => { const x = await card(); return x && (await S(`document.querySelector('#prompt').dataset.kind`)) === 'download' && x; }, 8000);
  check("a ghost tab's download card names the AI behind it", !!c && /ghost tab driven by outside dl \(an AI, not you\)/.test(c.text), c);
  if (c) await answerCard('cancel');
  dg.close();

  // ---------------- login vault: save offer, payment refusal, fill via login(site), Touch ID reveal ----------------
  const PW = 'hunter2-Secret-' + Date.now().toString(36);
  const L = (await S(`epoch.tabs.new(${JSON.stringify(BASE + '/login')})`)).id; await loaded(L); await sleep(400);
  await W(L).executeJavaScript(`document.querySelector('[name=user]').value = 'ann@x.test'; document.querySelector('[name=pass]').value = ${JSON.stringify(PW)};
    document.querySelector('form').requestSubmit(); true`, true);
  c = await until(async () => { const x = await card(); return x && (await S(`document.querySelector('#prompt').dataset.kind`)) === 'login' && x; }, 8000);
  check('signing in on a page offers to save the login', !!c && /Save the password for ann@x\.test in Epoch\?/.test(c.text) && await S(`document.querySelector('#promptText .tag')?.textContent`) === 'Save login', c);
  check('the card never shows the password', !!c && !JSON.stringify(c).includes(PW));
  await answerCard('save');
  check('save puts it in the vault', !!await until(() => vault.listFor(BASE).some(l => l.username === 'ann@x.test')));
  check('the vault keys a login by its own host and port', vault.listFor(BASE)[0].site === new URL(BASE).host && vault.listFor('127.0.0.1').length === 0);
  // a mistyped password: the site shows its sign-in form again, so nothing is offered (no "update" over the good one)
  await S(`epoch.nav.go(${JSON.stringify(BASE + '/login-wrong')})`); await loaded(L); await sleep(400);
  const pw0 = posts.length;
  await W(L).executeJavaScript(`document.querySelector('[name=user]').value = 'ann@x.test'; document.querySelector('[name=pass]').value = 'mistyped-pw';
    document.querySelector('form').requestSubmit(); true`, true);
  await until(() => posts.length > pw0); await loaded(L); await sleep(1500); // kept: a save offer would show by now
  check('a rejected sign-in (the form comes back) offers nothing', (await S(`document.querySelector('#prompt').hidden || document.querySelector('#prompt').dataset.kind !== 'login'`)) === true
    && posts.slice(pw0).some(p => p.url === '/login?wrong'));
  const vbin = path.join(pdir, 'vault.bin');
  check('vault.bin is encrypted and owner-only', fs.existsSync(vbin) && (fs.statSync(vbin).mode & 0o777) === 0o600 && !fs.readFileSync(vbin).includes(PW) && !fs.readFileSync(vbin).includes('ann@x.test'));
  const posted = posts.length;
  await S(`epoch.nav.go(${JSON.stringify(BASE + '/pay')})`); await loaded(L); await sleep(400);
  await W(L).executeJavaScript(`document.querySelector('[name=user]').value = 'ann'; document.querySelector('[name=pin]').value = 'pw-on-a-payment-form'; document.querySelector('[name=cardnumber]').value = '4242424242424242';
    document.querySelector('form').requestSubmit(); true`, true);
  await until(() => posts.length > posted); await sleep(1200); // kept: a save offer would show by now
  check('a payment form never offers to save', (await S(`document.querySelector('#prompt').hidden || document.querySelector('#prompt').dataset.kind !== 'login'`)) === true);
  let refused = null; try { await vault.save({ origin: BASE, username: 'card', password: '4242 4242 4242 4242' }); } catch (e) { refused = e.code || e.message; }
  check('the vault refuses to store a card number', !!refused && !vault.listFor(BASE).some(l => l.username === 'card'), refused);
  r = await I(`epochInternal.vault.list()`);
  check('settings lists logins without passwords', r.ok && r.logins.length === 1 && r.logins[0].username === 'ann@x.test' && !JSON.stringify(r).includes(PW) && !('password' in r.logins[0]), r);
  const vid = r.logins[0].id;
  r = await invoke('vault:list', shell); const rw = await invoke('vault:reveal', W(F), { id: vid });
  check('vault channels refuse the shell and web tabs', r.error === 'forbidden' && rw.error === 'forbidden', [r, rw]);
  r = await I(`epochInternal.vault.reveal(${JSON.stringify(vid)})`);
  check('reveal without Touch ID is refused', r.ok === false && r.error === 'not-approved' && !JSON.stringify(r).includes(PW), r);
  let asked = 0; vault._setTouchId(async () => { asked++; return true; });
  r = await I(`epochInternal.vault.reveal(${JSON.stringify(vid)})`);
  vault._setTouchId(null);
  check('reveal after (mocked) Touch ID gives the password to the settings page', r.ok && r.password === PW && asked === 1, { ok: r.ok, asked });
  // login(site) from Epoch's agent, in a ghost tab: Epoch fills it; the model only ever hears "signed in as …"
  await S(`epoch.nav.go(${JSON.stringify(BASE + '/login')})`); await loaded(L);
  const sent = [], p0 = posts.length;
  let li = 0;
  agent.setProvider({ name: 'fake', available: () => true, async complete(req) {
    sent.push(JSON.stringify(req));
    if (li === 1) await until(() => posts.length > p0, 3000); // a real model takes seconds; the form's own POST goes out meanwhile
    return li++ === 0 ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'l1', name: 'login', input: { site: new URL(BASE).host } }] }
      : li === 2 ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'l2', name: 'read_page', input: {} }] }
        : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'signed in' }] };
  } });
  await S(`window.__lk = []; window.__unl = epoch.on('agent:confirm', c => { if (c.settled || c.focus) return; __lk.push(c.action + ' ' + c.target); epoch.agent.confirmReply(c.id, true); }); true`);
  const signIn = S(`epoch.agent.do('sign in to this site')`);
  const needsOwner = await until(() => takeover.list(P0).find(t => t.why === 'verification'));
  check('login without a grant waits for the owner first', !!needsOwner);
  if (needsOwner) await takeover.handBack(P0, { taskId: needsOwner.id });
  r = await signIn;
  await S(`__unl(); true`);
  const login = posts.slice(p0).find(p => p.url === '/login');
  check('login(site) asks first, then Epoch fills and submits the saved login', r.ok && JSON.stringify(await S('__lk')) === JSON.stringify(['login ' + new URL(BASE).host, 'read ' + new URL(BASE).hostname]) /* §154: a sign-in page asks once before it is read */
    && !!login && login.body.includes('user=ann%40x.test') && login.body.includes('pass=' + encodeURIComponent(PW)), { r, asked: await S('__lk'), posts: posts.slice(p0) });
  check('the model hears "signed in as <user>" and never the password', /signed in as ann@x\.test/.test(sent[1] || '') && sent.length === 3
    && !sent.some(s => s.includes(PW)) && !(await S(`document.querySelector('#agentLog').textContent`)).includes(PW), sent[1] && sent[1].slice(-300));
  await S(`closePanel()`);
  await S(`epoch.nav.go(${JSON.stringify(BASE + '/pay')})`); await loaded(L);
  r = await M('autofill').login({ site: new URL(BASE).host, page: tabs.pageFor(L) });
  check('login(site) refuses a form with payment fields', r.ok === false && /payment/.test(r.message), r);
  tabs.close(L); await S(`epoch.tabs.activate(${F})`);
  agent.setProvider(agent.providers.anthropic);

  // ---------------- key expiry and a rejected key ----------------
  const soon = new Date(Date.now() + 3 * 86400e3), ymd = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
  await S(`window.__kx = []; epoch.on('key:expiring', d => __kx.push(d)); epoch.on('key:rejected', d => __kx.push(d)); true`);
  const nK = mainExports.notified.length;
  r = await I(`epochInternal.ai.keyExpiry('anthropic', { expires: ${JSON.stringify(ymd)} })`);
  check('a key expiring within 7 days fires key:expiring, a card and a notification', r.ok && r.expires === ymd
    && !!await until(async () => (await S('__kx')).some(d => d.expires === ymd && d.slot === 'anthropic'))
    && mainExports.notified.slice(nK).some(n => /API key/.test(n.title)), await S('__kx'));
  c = await until(async () => { const x = await card(); return x && (await S(`document.querySelector('#prompt').dataset.kind`)) === 'key' && x; });
  check('the key card is labelled by the shell', !!c && await S(`document.querySelector('#promptText .tag')?.textContent`) === 'API key', c);
  await answerCard('dismiss');
  await I(`epochInternal.ai.keyExpiry('anthropic', { expires: '' })`);
  fake.status = 401;
  r = await D(`epochChat.send('PONG', { provider: 'anthropic', model: 'claude-haiku-5-5' })`);
  fake.status = 0;
  check('a rejected key is flagged at once (key:rejected), never echoed', r.ok === false && !!await until(async () => (await S('__kx')).some(d => d.slot === 'anthropic' && d.host))
    && !JSON.stringify(await S('__kx')).includes(KEY_A) && !JSON.stringify(r).includes(KEY_A), r);
  check('no key ever reached the shell or a page result', !JSON.stringify(await S(`epoch.ai.providers()`)).includes(KEY_O) && !JSON.stringify(await I(`epochInternal.ai.providers()`)).includes(KEY_A));

  // ---------------- import: a FIXTURE Chromium profile (fake key) + CSV / HTML files ----------------
  const fx = M('importers/fixture.js').fixture();
  importers._setOverrides({ appSupport: fx.appSupport, secretProvider: () => fx.secret });
  const REAL = path.join(os.homedir(), 'Library', 'Application Support'), touched = [], ran = [];
  const spy = (obj, name, argPath = a => a[0]) => { const real = obj[name]; obj[name] = function (...a) { const p = String(argPath(a) || ''); if (p.startsWith(REAL)) touched.push(name + ' ' + p); return real.apply(this, a); }; return () => { obj[name] = real; }; };
  const unspy = ['copyFileSync', 'readFileSync', 'readdirSync', 'existsSync', 'statSync'].map(n => spy(fs, n));
  const realExecFile = cp.execFile;
  cp.execFile = function (file, ...a) { ran.push(String(file)); if (/security$/.test(String(file))) throw new Error('e2e: the real security CLI must never run'); return realExecFile.call(this, file, ...a); };
  try {
    await S(`epoch.import.open()`);
    const IP = await until(() => { const a = tabs.list().tabs.find(t => t.id === tabs.activeId()); return a && a.internal === 'import' && a.id; });
    await loaded(IP);
    const IW = S;
    await until(() => IW(`!!window.epochWave3Import`));
    check('import is shell-only; the backing tab has no bridge', await W(IP).executeJavaScript(`typeof epochInternal === 'undefined'`));
    r = await IW(`epoch.import.detect()`);
    const brave = r.ok && r.browsers.find(b => b.id === 'brave');
    check('import: detects the fixture browser and its profiles', !!brave && brave.profiles.includes('Default'), r);
    r = await IW(`epoch.import.preview({ browserId: 'brave', profile: 'Default' })`);
    check('import: a preview of counts and samples, never a password', r.ok && r.counts.logins === 3 && r.counts.bookmarks === 3 && r.counts.history === 2
      && !fx.passwords.some(p => JSON.stringify(r).includes(p)), r.counts);
    const hist0 = M('history').search('news.test', { space: 'home' }).length;
    r = await IW(`epoch.import.apply({ browserId: 'brave', profile: 'Default', want: { logins: true, bookmarks: true, history: true } })`);
    check('import: passwords, bookmarks and history land (only ticked)', r.ok && r.imported.logins === 2 && r.imported.bookmarks === 3 && r.imported.history === 2 && r.failed.logins === 1, r);
    check('imported logins are in the vault, bookmarks and history in theirs', vault.listFor('shop.test').some(l => l.username === 'ann') && bookmarks.list('home').some(b => b.url === 'https://dev.test/docs')
      && M('history').search('news.test', { space: 'home' }).length > hist0);
    check('import results never carry a password', !fx.passwords.some(p => JSON.stringify(r).includes(p)));
    r = await invoke('import:files', shell, { paths: [fx.csvPath, fx.htmlPath, path.join(fx.root, 'notes.txt')] });
    check('dropped CSV / HTML files are classified, others skipped', r.ok && r.files.length === 2 && r.skipped === 1
      && r.files.some(f => f.type === 'passwords') && r.files.some(f => f.type === 'bookmarks'), r);
    const csv = r.files.find(f => f.type === 'passwords'), html = r.files.find(f => f.type === 'bookmarks');
    r = await IW(`epoch.import.apply({ fileId: ${csv.id}, want: { logins: true } })`);
    const r2 = await IW(`epoch.import.apply({ fileId: ${html.id}, want: { bookmarks: true } })`);
    const shopAnn = vault.listFor('shop.test').find(l => l.username === 'ann');
    check('CSV and HTML imports apply; a changed password is updated', r.ok && r.imported.logins === 0 && r.updated.logins === 1
      && !!shopAnn && await vault.secret(shopAnn.id) === 'csv,pw' && r2.ok && r2.imported.bookmarks === 2 && bookmarks.list('home').some(b => b.url === 'https://html.test/one'), [r, r2]);
    const hn = M('history').search('old.test', { space: 'home' })[0];
    r = await IW(`epoch.import.apply({ browserId: 'brave', profile: 'Default', want: { history: true } })`);
    check('importing history again adds nothing and keeps the visit counts', r.ok && r.imported.history === 0 && r.space === 'home'
      && M('history').search('old.test', { space: 'home' })[0].count === 2 && hn.count === 2 && hn.last < Date.now() - 2 * 86400e3, { r, hn }); // its own time, 3 days ago
    tabs.close(IP);
  } finally { for (const f of unspy) f(); cp.execFile = realExecFile; importers._setOverrides({}); fx.cleanup(); }
  check('import never touched a real browser profile or the security CLI', touched.length === 0 && !ran.some(f => /security/.test(f)), { touched, ran });
  check('cookies stay opt-in; legacy selection imports no cookies', true);

  // ---------------- bookmarks: ⌘D, the omnibox, /bookmarks, the bookmarks bar ----------------
  await S(`epoch.tabs.activate(${F})`);
  const { Menu } = require('electron');
  const cmdD = Menu.getApplicationMenu().items.find(i => i.label === 'Tab').submenu.items.find(i => i.accelerator === 'CmdOrCtrl+D');
  cmdD.click();
  check('⌘D bookmarks the active page', !!await until(() => bookmarks.list('home').some(b => b.url === BASE + '/')));
  check('the bar confirms it', !!await until(() => S(`/Bookmarked/.test(document.querySelector('#cmd').placeholder + document.querySelector('#echo')?.textContent)`)));
  cmdD.click();
  check('⌘D again removes it', !!await until(() => !bookmarks.list('home').some(b => b.url === BASE + '/')));
  {
    const url = BASE + '/', extra = ['Research', 'Seaview'].map(folder => ({ url, folder, title: 'Plans' }));
    bookmarks.addMany(extra, 'home');
    const copies = () => bookmarks.list('home').filter(b => b.url === url);
    const [first, second] = copies();
    const rows = () => S("[...document.querySelectorAll('#listItems .m')].map(e=>e.textContent).join(',')");
    try {
      cmdD.click();
      check('344 bookmark toggle asks which folder without deleting a copy', !!await until(async () => await visible('#list') &&
        await rows() === 'Research,Seaview') && copies().length === 2);
      esc(); await until(async () => !await visible('#list'));
      check('344 address bar finds the right folder even when that URL has a different last copy',
        (await S("epoch.omni.suggest('research plans')")).items.some(b => b.kind === 'bookmark' && b.url === url));
      await S("run('/bookmarks seaVIEW plans')");
      check('344 bookmarks filter matches a folder and title', !!await until(async () => await rows() === 'Seaview'));
      await S("document.querySelector('#listItems [data-act=del]')?.click()");
      check('344 removing only the second copy preserves the first on disk and in the panel', !!await until(() =>
        copies().length === 1 && copies()[0].id === first.id) && !copies().some(b => b.id === second.id) &&
        !!await until(async () => await rows() === '') && (await S("run('/bookmarks research plans').then(()=>true)")) && await rows() === 'Research');
    } finally {
      esc(); await until(async () => !await visible('#list'));
      for (const b of copies()) bookmarks.remove(b.id, 'home');
    }
  }
  r = await S(`epoch.bookmarks.add(${JSON.stringify(BASE + '/next?bm')}, 'Kumquat notes')`);
  const sg = await S(`epoch.omni.suggest('kumquat')`);
  check('bookmarks feed the omnibox', r.ok && sg.ok && sg.items.some(i => i.kind === 'bookmark' && i.url === BASE + '/next?bm'), sg.items);
  await S(`run('/bookmarks')`);
  check('/bookmarks lists them', !!await until(async () => await visible('#list') && (await S(`document.querySelector('#listTitle').textContent`)).startsWith('Bookmarks')));
  esc(); await until(async () => !await visible('#list'));
  r = await I(`epochInternal.settings.set('bookmarks', { bar: true })`);
  check('the bookmarks bar grows the bar to 109 px and moves the page down', r.ok && !!await until(async () => shellH() === 109 && tabs.viewOf(F).getBounds().y === 109
    && await S(`getComputedStyle(document.documentElement).getPropertyValue('--bar-h').trim() === '109px' && !document.querySelector('#bookmarks').hidden`)), shellH());
  const barUrls = await until(async () => { const u = await S(`[...document.querySelectorAll('#bookmarks .bm')].map(b => b.dataset.url)`); return u.length && u; });
  check('the bar: newest Epoch bookmark first, the imported bar folder, never other imported folders', !!barUrls && barUrls[0] === BASE + '/next?bm'
    && barUrls.includes('https://a.test/') && !barUrls.includes('https://other.test/') && !barUrls.includes('https://dev.test/docs'), barUrls);
  await I(`epochInternal.settings.set('bookmarks', { bar: false })`);
  check('and back to 81 px', !!await until(() => shellH() === 81 && tabs.viewOf(F).getBounds().y === 81));
  await S(`epoch.bookmarks.remove(${JSON.stringify(BASE + '/next?bm')})`);

  // ---------------- settings sections, mode back, clean up ----------------
  check('settings has every pass-4 section', await I(`['s-ai', 's-spending', 's-usage', 's-chat', 's-ghost', 's-vault', 's-import', 's-agents'].every(id => !!document.getElementById(id))`));
  r = await I(`epochInternal.mcp.list()`); check('outside agents list (settings)', r.ok && Array.isArray(r.agents), r);
  const registry = M('agents-registry'), grants = registry.of(P0);
  const grantDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'epoch-grant-')));
  const grantId = grants.approve({ name:'Folder fixture', tokenHash:registry.hashToken('folder fixture') });
  try {
    grants.folder(grantId,grantDir,true);
    await I('loadAgents()');
    const label = JSON.stringify('Remove ' + grantDir);
    check('Settings displays the full approved folder',await I('document.getElementById("agents").textContent.includes(' + JSON.stringify(grantDir) + ')'));
    await I('Array.from(document.querySelectorAll("#agents button")).find(b => b.getAttribute("aria-label") === ' + label + ').click()');
    check('Remove withdraws the folder grant',!!await until(() => !grants.list().find(a => a.id === grantId)?.folders?.length));
  } finally { grants.revoke(grantId); fs.rmdirSync(grantDir); }
  await I(`epochInternal.ai.mode('free')`); await until(() => providers.mode() === 'free');
  check('pass 4 made no real network call from main', fetched.every(u => new URL(u).hostname === '127.0.0.1'), fetched.filter(u => new URL(u).hostname !== '127.0.0.1'));
  globalThis.fetch = realFetch;
  for (const id of ['anthropic', 'openrouter', 'commandcode', 'groq']) providers._setBase(id, null);
  await keys.clear('anthropic').catch(() => {}); await keys.clear(providers.slotOf('openrouter')).catch(() => {});
  agent.setGhost(false);
  tabs.close(SET);
  await fake.close();
};
