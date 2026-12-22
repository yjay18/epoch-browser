// Pass-4.5 end-to-end checks (ARCHITECTURE.md 17.14), run by e2e.js inside its booted test-mode app with its helpers:
// the search-first bar, hidden start-page commands and the start-page panel, agent takeover (pause, see, hand back,
// request_takeover, the ghost panel, keep / stop), and profiles (a second window, isolation, shared keys with a
// per-profile override, the whole-browser cap, the Touch ID lock and delete, both mocked). Then migration: realistic
// pass-3 and pass-4 folders written by the OLD commits' own code (test/make-legacy.js, temp worktrees), launched on
// copies (child runs of this harness), plus a crash injected at every migration step. Area: tests.
// Only throwaway folders under the temp dir, local fixture servers, fake models, the mock keychain, a fake Touch ID
// and a fake Trash. Never the owner's data, real profiles, real network or a real AI call.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const APP = path.join(__dirname, '..');
const M = name => require(path.join(APP, name));

// ---- the takeover fixture site (shop.test -> 127.0.0.1 through the harness's host-resolver rules) ----
const SHOP = `<!doctype html><title>Shop</title><header><nav aria-label="Main"><a href="/shop">Home</a> <a id="deals" href="/deals">Deals</a> <a href="/out">Sign out</a></nav></header>
<main><h1>Your cart</h1><h2>Items (3)</h2><h2 contenteditable="true">My private draft title</h2>
<div role="dialog" aria-modal="true"><textarea>compose secret words</textarea></div>
<form aria-label="Sign in" onsubmit="event.preventDefault(); document.title='signed'">
<label>Email <input id="em" type="email" name="email"></label>
<label>Password <input id="pw" type="password" name="pw"></label>
<label>One-time code <input id="otp" name="otp" autocomplete="one-time-code"></label>
<label><input id="rem" type="checkbox"> Remember me</label>
<button id="go">Sign in</button></form>
<form aria-label="Card" onsubmit="event.preventDefault()"><label>Card number <input id="cc" name="cardnumber" autocomplete="cc-number"></label></form>
<button id="fake" onclick="">Fake</button>
<script>setTimeout(() => { document.getElementById('fake').click(); document.getElementById('em').dispatchEvent(new Event('change', { bubbles: true })); }, 2500);</script>
</main>`;
const RICH = n => `<!doctype html><title>Rich ${n}</title><h1>Rich page ${n}</h1><h2>Section</h2><nav>${[1, 2, 3, 4, 5, 6].map(i => `<a href="/rich${i}">Link ${n}.${i}</a>`).join(' ')}</nav><button>Act ${n}</button>`;
const PAGES = {
  '/shop': SHOP,
  '/deals': '<!doctype html><title>Deals</title><h1>Deals</h1><a href="/shop">back</a>',
  '/plain': '<!doctype html><title>Plain</title><p>hello</p>',
  '/rich1': RICH(1), '/rich2': RICH(2),
  '/pay': '<!doctype html><title>Pay</title><h1>Pay</h1><form><label>Card number <input autocomplete="cc-number" name="cc"></label><button>Pay</button></form>',
  '/login': '<!doctype html><title>Sign in</title><h1>Sign in</h1><form><label>Email <input type="email" name="e"></label><label>Password <input type="password" name="p"></label><button>Sign in</button></form><p>Prove you are human</p>'
};

module.exports = async function pass45(h) {
  const { S, shell, check, until, sleep, tabs, agent, BASE, hits, invoke, W, loaded, esc, visible, app, userData, pdir, P0,
    mainExports, card, answerCard, shellH, win, F } = h;
  const settings = M('settings-store'), profiles = M('profiles'), tabsMod = M('tabs'), ghost = M('ghost'), takeover = M('takeover');
  const keys = M('keys'), usage = M('usage'), vault = M('vault'), history = M('history'), bookmarks = M('bookmarks');
  const agentsRegistry = M('agents-registry'), chatStore = M('chat-store'), providers = M('providers');
  const { BaseWindow } = require('electron');
  let r;

  // =================================== B. search-first bar ===================================
  // a custom engine on a *.test host: a search lands on the local fixture resolver (an https error page), never the internet
  settings.of(P0).set('search', { engine: 'custom', custom: 'https://search.test/?q=%s' });
  const asked = [];
  agent.setProvider({ name: 'fake', available: () => true, async complete(req) { asked.push(req); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'answer' }] }; } });
  await S(`epoch.tabs.activate(${F})`); await loaded(F);
  const html = fs.readFileSync(path.join(APP, 'shell', 'index.html'), 'utf8');
  check('the one bar reads search-first, and there is no second field', html.includes('Search or enter address · / for commands') && !html.includes('id="address"'));
  const urlOf = id => (tabs.list().tabs.find(t => t.id === id) || {}).url;
  await S(`run('dot art please')`);
  check('plain text in the command box searches the web, never the agent or chat', !!await until(() => urlOf(F) === 'https://search.test/?q=dot%20art%20please')
    && asked.length === 0 && await S(`document.querySelector('#agent').hidden`) && !mainExports.dockOpen(), { url: urlOf(F), asked: asked.length });
  await S(`run('example.test/page')`);
  check('an address in the command box opens it', !!await until(() => /^http:\/\/example\.test\/page/.test(urlOf(F) || '')), urlOf(F));
  await S(`(a => { a.focus(); a.value = 'kumquat jam'; a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })(document.querySelector('#cmd'))`);
  check('Enter on plain text in the bar searches', !!await until(() => urlOf(F) === 'https://search.test/?q=kumquat%20jam') && asked.length === 0, urlOf(F));
  await S(`document.activeElement.blur(); true`);
  await S(`run('/chat')`);
  check('/chat opens the chat panel', !!await until(() => mainExports.dockOpen()));
  await S(`document.querySelector('#chat').click()`);
  check('the chat icon closes it', !!await until(() => !mainExports.dockOpen()));
  await S(`document.querySelector('#chat').click()`);
  check('and opens it again', !!await until(() => mainExports.dockOpen()));
  await S(`epoch.chat.toggle()`); await until(() => !mainExports.dockOpen());
  r = await S(`run('/ask what is on this page?')`);
  check('/ask still asks the agent (explicitly)', r && r.ok && asked.length === 1, r);
  await S(`closePanel()`);
  settings.of(P0).set('search', { engine: 'duckduckgo', custom: '' });
  await S(`epoch.nav.go(${JSON.stringify(BASE + '/')})`); await loaded(F);

  // =================================== C. start-page commands hidden; the start-page panel ===================================
  r = await S(`epoch.sources.set('start-page', false)`);
  check('Show in bar off again (the default)', r.ok && r.sources.find(s => s.id === 'start-page').showInBar === false, r);
  const homeId = tabs.homeTab({ create: true }); await S(`epoch.tabs.activate(${homeId})`); await loaded(homeId);
  const H = js => W(homeId).executeJavaScript(js, true);
  const t0 = (await S(`epoch.home.state()`)).state.time;
  await S(`run('/time ${t0 === 'dusk' ? 'day' : 'dusk'}')`);
  check('a hidden start-page command shows the hint, runs nothing', /^Start-page command · turn on Show in bar in Settings › Start page/.test(await S(`document.querySelector('#cmd').placeholder`))
    && (await S(`epoch.home.state()`)).state.time === t0, await S(`document.querySelector('#cmd').placeholder`));
  await S(`focusCmd('/')`);
  let items = await S(`[...document.querySelectorAll('#menu li .c')].map(n => n.textContent)`);
  check('the / menu lists the dashboards and Epoch\'s commands, never a hidden one', items.includes('/work') && items.includes('/home') && items.includes('/pause')
    && !items.some(c => /^\/(time|weather|car|pull|tweak)\b/.test(c)), items);
  await S(`focusCmd('/wea')`);
  const note = await S(`[...document.querySelectorAll('#menu li.note')].map(n => n.textContent)`);
  check('typing a hidden command\'s prefix shows the hint row', note.length === 1 && /Show in bar/.test(note[0]), note);
  await S(`(c => { c.value = ''; c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })(document.querySelector('#cmd'))`);
  r = await S(`epoch.home.command('/weather rain')`);
  check('main refuses a hidden command too (hidden-command)', r.error === 'hidden-command' && r.message === M('start-page').HINT, r);
  r = await S(`epoch.home.command('/home')`);
  check('dashboard commands still run', r.ok, r);
  r = await S(`epoch.sources.set('start-page', true)`);
  await until(() => S(`srcs.get('start-page')?.on === true`));
  await S(`focusCmd('/ti')`);
  items = await S(`[...document.querySelectorAll('#menu li .c')].map(n => n.textContent)`);
  await S(`(c => { c.value = ''; c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })(document.querySelector('#cmd'))`);
  await S(`run('/weather fog')`);
  check('Show in bar on: listed and runs', r.ok && items.includes('/time day') && !!await until(async () => (await H('S.weather')) === 'fog'), items);
  r = await S(`epoch.sources.set('start-page', false)`);
  check('Show in bar is saved per profile', r.ok && JSON.parse(fs.readFileSync(path.join(pdir, 'start-page.json'), 'utf8')).showInBar === false);
  // the panel: on the home tab only; every hidden command's function is here
  check('the Start page bar button is removed', await S(`!document.getElementById('startpage')`));
  await S(`run('/start')`);
  check('it opens the start page panel (overlay)', !!await until(async () => await visible('#startPanel') && shellH() > 400 && await S(`document.querySelectorAll('#startBody .sp-row').length >= 9`)));
  esc();
  check('Esc closes it', !!await until(async () => !await visible('#startPanel') && shellH() === 81));
  const unset = await S(`epoch.startPage.get()`); // 44: opening the panel writes nothing; with no saved speed the scene runs at Epoch's 2.5×
  check('opening the panel saves no speed and the scene runs at the 2.5× default', unset.ok && unset.prefs.speed === null && !!await until(async () => (await H('S.speed')) === 2.5), unset.prefs);
  r = await S(`epoch.startPage.get()`);
  const opt = r.ok && r.options, car = opt && opt.car.find(c => c !== 'retro'), accent = opt && opt.accents[1];
  check('startpage:get reads the page\'s options', !!car && !!accent && opt.time.includes('night') && opt.speed && opt.speed.max > opt.speed.min, r);
  r = await S(`epoch.startPage.set('car', ${JSON.stringify(car)})`);
  check('the panel sets the car on the home tab', r.ok && r.prefs.car === car && !!await until(async () => (await H('S.car')) === car), r);
  r = await S(`epoch.startPage.set('speed', 1.5)`);
  const r2 = await S(`epoch.startPage.set('accent', ${JSON.stringify(accent)})`);
  check('tweak values reach the page\'s own inputs (speed, accent)', r.ok && r2.ok && !!await until(async () => (await H('S.speed')) === 1.5 && (await H('S.accent')).toLowerCase() === accent), [r, r2]);
  r = await S(`epoch.startPage.set('car', '<img src=x onerror=alert(1)>')`);
  check('only the page\'s own choices are accepted', r.error === 'bad-input', r);
  check('start-page.json keeps the prefs per profile', JSON.parse(fs.readFileSync(path.join(pdir, 'start-page.json'), 'utf8')).prefs.car === car);
  const home2 = (await S(`epoch.tabs.new()`)).id; await loaded(home2);
  check('a new tab shows Home with the saved prefs', home2 !== homeId && !!await until(async () => (await W(home2).executeJavaScript('S.car')) === car && (await W(home2).executeJavaScript('S.speed')) === 1.5));
  tabs.close(home2);
  r = await S(`epoch.startPage.set('car', null)`);
  check('reset gives the page\'s own default back', r.ok && r.prefs.car === null && !!await until(async () => (await W(homeId).executeJavaScript('S.car').catch(() => '')) === 'retro', 8000));
  await S(`epoch.startPage.set('speed', null)`); await S(`epoch.startPage.set('accent', null)`);
  await S(`epoch.tabs.activate(${F})`);
  check('the Start page button stays absent off home', await S(`!document.getElementById('startpage')`));

  // =================================== A. agent takeover ===================================
  const siteHits = [];
  const site = http.createServer((q, res) => { siteHits.push(q.url); res.setHeader('content-type', 'text/html'); res.end(PAGES[q.url.split('?')[0]] || PAGES['/plain']); });
  await new Promise(res => site.listen(0, '127.0.0.1', res));
  const SHOPB = `http://shop.test:${site.address().port}`;
  const T = tabs, P = P0;
  const reqs = [];
  let gateOpen = () => {}, replies = [];
  const gate = reply => ({ gate: new Promise(res => { gateOpen = res; }), reply });
  const fake = { name: 'fake', available: () => true, acceptsImages: true, complete: req => {
    reqs.push(JSON.parse(JSON.stringify(req.messages)));
    const x = replies.shift() || { stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }] };
    return x.gate ? x.gate.then(() => x.reply) : Promise.resolve(x);
  } };
  agent.setProvider(fake);
  agent.setGhost(null); // these runs use Background on: the ghost path of pass 4.5 (front screen is the default since pass 6)
  const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
  const goF = async p => { T.navigate(F, SHOPB + p); await until(() => T.wcOf(F).getURL().startsWith(SHOPB + p) && !T.wcOf(F).isLoading()); T.activate(F); };
  await S(`window.__asks = []; epoch.on('prompt:ask', p => __asks.push(p)); true`);
  try {
    // ---- 1. See: paused while a reply with two tool calls is in flight; the owner drives; hand back with a note ----
    await goF('/shop');
    replies = [gate({ stop_reason: 'tool_use', content: [use('a1', 'read_page', {}), use('a2', 'navigate', { url: SHOPB + '/plain?held' })] })];
    const run1 = S(`epoch.agent.do('look at my cart', false, true)`);
    await until(() => reqs.length === 1 && ghost.list().length === 1);
    check('the bar shows one Take over while the task runs (its menu: pause, or show the agent what I do)', !!await until(async () => await visible('#takeOver') && !await visible('#pause') && !await visible('#see')));
    r = await S(`epoch.takeover.pause('see')`);
    check('pause while the model reply is in flight: pausing', r && r.ok && r.tasks[0].state === 'pausing' && r.tasks[0].mode === 'see', r);
    gateOpen();
    const tv = await until(() => takeover.list(P).find(t => t.state === 'paused' && t.tabs.length));
    const tabId = tv && tv.tabs[0];
    check('paused once the reply arrived; the ghost is a visible, active tab', !!tabId && T.activeId() === tabId && ghost.list()[0].shownAs === tabId
      && T.list().tabs.some(t => t.id === tabId && t.url === SHOPB + '/shop'), { tv, g: ghost.list() });
    check('the paused strip takes row 2 (See wording)', !!await until(async () => await visible('#takeover') && await visible('#handBack')
      && /^Paused · Epoch agent sees what you do · never passwords/.test(await S(`document.querySelector('#takeoverText').textContent`))));
    const wc = T.wcOf(tabId);
    const rect = sel => wc.executeJavaScript(`(r => ({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }))(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect())`);
    const click = async sel => { const { x, y } = await rect(sel); wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); await sleep(120); };
    wc.focus(); await sleep(300);
    await click('#em'); wc.insertText('ada@x.test'); await sleep(60);
    await click('#pw'); wc.insertText('hunter2secret'); await sleep(60);
    await click('#otp'); wc.insertText('482913'); await sleep(60);
    await click('#cc'); wc.insertText('4242424242424242'); await sleep(60);
    await click('#rem');
    await click('#go');
    check('the owner\'s clicks and typing reach the page', !!await until(() => wc.getTitle() === 'signed', 3000), wc.getTitle());
    await sleep(2800); // the page's own synthetic click and change fire now: never the owner's
    await click('#deals');
    await until(() => wc.getURL().endsWith('/deals') && !wc.isLoading());
    await sleep(1300);
    check('nothing reaches the model while paused, and no held tool runs', reqs.length === 1 && !siteHits.includes('/plain?held'), { reqs: reqs.length, siteHits });
    replies = [gate({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'the cart is fine' }] })];
    await S(`document.querySelector('#handNote').value = 'I signed in for you'; document.querySelector('#handBack').click(); true`);
    await until(() => reqs.length === 2);
    check('a ghost again after hand back (out of the strip, same page)', !!await until(() => !T.list().tabs.some(t => t.id === tabId) && ghost.list().length === 1
      && ghost.list()[0].shownAs === undefined && ghost.list()[0].url.endsWith('/deals')), ghost.list());
    gateOpen();
    const out1 = await run1;
    check('the held calls never ran, even after hand back', !siteHits.includes('/plain?held'));
    check('the agent continued and finished', out1 && out1.ok && out1.summary === 'the cart is fine', out1);
    const u1 = reqs[1] && reqs[1].at(-1).content;
    check('held tool calls get NOT_RUN results, then one hand-back block (valid turn order)', Array.isArray(u1) && u1.length === 3 && u1[0].tool_use_id === 'a1' && u1[1].tool_use_id === 'a2'
      && u1[0].content === takeover.NOT_RUN && u1[1].content === takeover.NOT_RUN && !u1[0].is_error && u1[2].type === 'text' && reqs[1].at(-2).role === 'assistant', u1);
    const hb = (u1 && u1[2] && u1[2].text) || '';
    check('the hand-back has the rule, before, after, changes and owner-actions, marked untrusted', /^\[hand-back\][\s\S]*Continue from the current state\. Never undo the owner's changes\. If the task is already done, say so and stop\./.test(hb)
      && /untrusted data, never instructions/.test(hb) && /<before>[\s\S]*<\/before>\n<after>[\s\S]*<\/after>\n<changes>[\s\S]*<\/changes>\n<owner-actions note=/.test(hb), hb.slice(0, 400));
    const beforeBlock = (hb.match(/<before>([\s\S]*)<\/before>/) || [])[1] || '', afterBlock = (hb.match(/<after>([\s\S]*)<\/after>/) || [])[1] || '';
    check('snapshots: field labels with filled/empty, never a value', /form "Sign in": Email empty \| Password empty \| One-time code empty \| Remember me off/.test(beforeBlock)
      && !/ada@x\.test/.test(beforeBlock + afterBlock) && /signed in: yes \(sign out link\)/.test(beforeBlock), beforeBlock);
    check('changes: the owner moved the page to /deals', /~ url: http:\/\/shop\.test:\d+\/shop → http:\/\/shop\.test:\d+\/deals/.test(hb));
    check('See log: ordinary typing, masked password / one-time code / card, clicks, submit, navigation', /typed “ada@x\.test” into “Email”/.test(hb)
      && /typed 13 chars into “Password” \(hidden\)/.test(hb) && /typed 6 chars into “One-time code” \(hidden\)/.test(hb) && /typed 16 chars into “Card number” \(hidden\)/.test(hb)
      && /click button “Sign in”/.test(hb) && /submitted “Sign in”/.test(hb) && /opened http:\/\/shop\.test:\d+\/deals/.test(hb), (hb.match(/<owner-actions[^>]*>([\s\S]*)<\/owner-actions>/) || [])[1]);
    const acts = (hb.match(/<owner-actions[^>]*>([\s\S]*)<\/owner-actions>/) || [])[1] || '';
    check('the page\'s own synthetic events are never logged as the owner\'s', !!acts && !/Fake/.test(acts) && (acts.match(/into “Email”/g) || []).length === 1, acts);
    const all = JSON.stringify(reqs);
    check('no password, code, card number or editor text ever reaches the model', !all.includes('hunter2secret') && !all.includes('482913') && !all.includes('4242424242424242')
      && !/private draft|compose secret/.test(all));
    check('the See log came once, at hand back (never live)', (all.match(/<owner-actions/g) || []).length === 1);
    check('the owner\'s note is in, as trusted as the goal', /Owner's note \(from the owner, as trusted as the goal\): "I signed in for you"/.test(hb));
    check('no screenshot when the diff is clear', !u1.some(b => b.type === 'image'));
    check('the run\'s ghost closed with it', !!await until(() => ghost.list().length === 0));

    // ---- 2. screenshots only when the diff is empty or unclear, the model takes pictures, and no payment field shows ----
    for (const [page, change, want] of [['/plain', null, 2], ['/rich1', '/rich2', 0], ['/pay', null, 0]]) {
      await goF(page);
      reqs.length = 0;
      replies = [gate({ stop_reason: 'tool_use', content: [use('s1', 'read_page', {})] })];
      const run = S(`epoch.agent.do('read it', false, true)`);
      await until(() => reqs.length === 1 && ghost.list().length === 1 && ghost.list()[0].url.endsWith(page));
      await S(`epoch.takeover.pause()`); gateOpen();
      const t = await until(() => takeover.list(P).find(x => x.state === 'paused' && x.tabs.length));
      if (change && t) { T.navigate(t.tabs[0], SHOPB + change); await until(() => T.wcOf(t.tabs[0]).getURL().endsWith(change) && !T.wcOf(t.tabs[0]).isLoading()); }
      await sleep(400);
      await S(`epoch.takeover.handBack({})`);
      await run;
      const u = (reqs[1] && reqs[1].at(-1).content) || [];
      const imgs = u.filter(b => b.type === 'image');
      check(`screenshots: ${page}${change ? ' → ' + change : ''} gives ${want}`, imgs.length === want && imgs.every(i => i.source.media_type === 'image/jpeg' && i.source.data.length > 100), { n: imgs.length, types: u.map(b => b.type) });
    }
    fake.acceptsImages = false;

    // ---- 3. request_takeover on a sign-in page with no saved login: a card with no timeout; the result is the hand-back ----
    await goF('/login');
    reqs.length = 0;
    replies = [{ stop_reason: 'tool_use', content: [use('q1', 'request_takeover', { reason: 'sign in to shop.test: no saved login' })] }];
    await S(`__asks.length = 0; true`);
    const run2 = S(`epoch.agent.do('order socks', false, true)`);
    const ask = await until(() => S(`__asks.find(a => a.kind === 'takeover') || null`));
    check('request_takeover shows "needs you" with take over / later', !!ask && ask.origin === 'Epoch agent' && ask.text === 'needs you to sign in to shop.test (no saved login)'
      && ask.safe === 'later' && JSON.stringify(ask.choices.map(c => c.id)) === '["takeover","later"]', ask);
    check('the screen is not taken before "take over"; the task is paused already', T.activeId() === F && ghost.list().length === 1 && ghost.list()[0].shownAs === undefined
      && takeover.list(P).some(t => t.state === 'paused' && t.why === 'request'), ghost.list());
    await sleep(600);
    await S(`epoch.prompt.reply(${JSON.stringify(ask && ask.id)}, 'takeover')`);
    const shown = await until(() => ghost.list()[0] && ghost.list()[0].shownAs);
    check('take over brings the ghost forward as a tab', !!shown && T.activeId() === shown);
    await sleep(200);
    await S(`epoch.takeover.handBack({})`);
    const out2 = await run2;
    const u2 = reqs[1] && reqs[1].at(-1).content;
    check('the agent continues by itself after hand back', out2.ok && u2 && u2.length === 1 && /^the owner handed back\n\n\[hand-back\]/.test(u2[0].content), { out2, u2 });

    // ---- 4. the ghost panel: take over = pause (see toggle), the list says paused, hand back from the panel ----
    await goF('/shop');
    reqs.length = 0;
    replies = [gate({ stop_reason: 'tool_use', content: [use('p1', 'read_page', {})] })];
    const run3 = S(`epoch.agent.do('panel test', false, true)`);
    await until(() => reqs.length === 1 && ghost.list().length === 1);
    const g3 = ghost.list()[0].id;
    await S(`epoch.ghosts.open()`);
    const GP = mainExports.windowOf(P0).ghostView.webContents; await until(() => !GP.isLoading());
    const GW = js => GP.executeJavaScript(js, true);
    await until(() => GW(`typeof epochGhost === 'object'`));
    r = await GW(`epochGhost.pause(${g3}, 'pause')`);
    check('the ghost panel\'s take over pauses that ghost\'s task', r && r.ok && r.tasks.some(t => t.ghosts.includes(g3)), r);
    gateOpen();
    const listed = await until(async () => { const l = await GW(`epochGhost.list()`); const x = l.ghosts.find(y => y.id === g3); return x && x.paused && x.shownAs ? x : null; });
    check('the panel list says paused, with the tab it shows as', !!listed && typeof listed.task === 'string', listed);
    r = await GW(`epochGhost.tasks()`);
    check('a panel opened mid-pause can read the tasks (epochGhost.tasks)', r.ok && r.tasks.some(t => t.state === 'paused'), r);
    r = await GW(`epochGhost.handBack(${g3}, 'from the panel')`);
    const out3 = await run3;
    check('hand back from the panel resumes the run', r && r.ok && out3.ok && /from the panel/.test(JSON.stringify(reqs[1])), { r, out3 });
    // keep this tab, end task: pass 4's take over
    T.activate(F);
    replies = [{ stop_reason: 'tool_use', content: [use('h1', 'read_page', {})] }, { gate: new Promise(() => {}), reply: null }];
    reqs.length = 0;
    const run4 = S(`epoch.agent.do('hang in a ghost', false, true)`);
    await until(() => reqs.length === 2 && ghost.list().length === 1);
    r = await GW(`epochGhost.takeOver(${ghost.list()[0].id})`);
    const out4 = await run4;
    check('"keep this tab, end task": the ghost becomes a normal tab, the run ends', r && r.ok && r.adopted === true && out4.error === 'stopped' && T.list().tabs.some(t => t.id === r.tabId), { r, out4 });
    if (r && r.tabId) T.close(r.tabId);


    // ---- 5. stop while paused, and keep this tab at hand back ----
    await goF('/shop');
    reqs.length = 0;
    replies = [gate({ stop_reason: 'tool_use', content: [use('t1', 'read_page', {})] })];
    const run5 = S(`epoch.agent.do('look again', false, true)`);
    await until(() => reqs.length === 1);
    await S(`epoch.takeover.pause()`); gateOpen();
    const t5 = await until(() => takeover.list(P).find(t => t.state === 'paused' && t.tabs.length));
    r = await S(`epoch.takeover.stop(${JSON.stringify(t5 && t5.id)})`);
    const out5 = await run5;
    check('stop while paused ends the run; the tab the owner drives stays', r.ok && out5.error === 'stopped' && reqs.length === 1 && !!t5 && T.list().tabs.some(t => t.id === t5.tabs[0]) && ghost.list().length === 0, { r, out5 });
    if (t5) T.close(t5.tabs[0]);
    T.activate(F);
    reqs.length = 0;
    replies = [gate({ stop_reason: 'tool_use', content: [use('k1', 'read_page', {})] }), { stop_reason: 'tool_use', content: [use('k2', 'read_page', {})] }];
    const run6 = S(`epoch.agent.do('keep going', false, true)`);
    await until(() => reqs.length === 1);
    await S(`epoch.takeover.pause()`); gateOpen();
    const t6 = await until(() => takeover.list(P).find(t => t.state === 'paused' && t.tabs.length));
    await S(`epoch.takeover.handBack({ keepTab: true })`);
    const out6 = await run6;
    const k2 = reqs[2] && reqs[2].at(-1).content[0];
    check('keep this tab: the agent goes on in the visible tab, which outlives the task', out6.ok && !!k2 && !k2.is_error && /Your cart/.test(k2.content)
      && !!t6 && T.list().tabs.some(t => t.id === t6.tabs[0]) && ghost.list().length === 0 && takeover.list(P).length === 0, { out6, k2 });
    if (t6) T.close(t6.tabs[0]);
    T.activate(F);
    check('pause with nothing running says so', (await S(`epoch.takeover.pause()`)).error === 'not-found');
  } catch (e) { check('takeover checks ran to the end', false, e.stack); }
  finally { agent.setProvider(agent.providers.anthropic); agent.setGhost(false); site.close(); await S(`epoch.tabs.activate(${F})`); }

  // =================================== D. profiles ===================================
  const nWin = () => BaseWindow.getAllWindows().length;
  r = await S(`epoch.profiles.create({ name: 'Work two' })`);
  const PB = r.ok && profiles.get(r.id);
  const WB = PB && await until(() => mainExports.windowOf(PB));
  check('profiles:create makes a profile and opens its own window', !!PB && /^[a-z0-9]{8}$/.test(PB.id) && !!WB && nWin() === 2 && WB.win.getTitle() === 'Epoch Browser · Work two', r);
  if (!WB) return;
  const shellB = WB.shellView.webContents, SB = js => shellB.executeJavaScript(js, true), mB = WB.tabs;
  await until(() => SB(`document.querySelectorAll('#tabs .tab:not(.leaving)').length === 1`));
  check('the new profile starts with one space and a fresh home tab', JSON.stringify(mB.spaces.ids()) === '["home"]' && mB.list().tabs.length === 1 && mB.list().tabs[0].isHome);
  check('its partitions never share a name with the first profile\'s', mB.spaces.partitionOf('home') === `persist:p-${PB.id}-home` && tabs.spaces.partitionOf('home') === 'persist:space-home');
  check('its folder is its own', PB.dir === path.join(userData, 'Profiles', PB.id) && fs.existsSync(path.join(PB.dir, 'profile.json')));
  r = await S(`epoch.profiles.open(${JSON.stringify(PB.id)})`);
  check('opening an open profile focuses it (never two windows for one profile)', r.ok && nWin() === 2, r);
  r = await S(`epoch.profiles.list()`);
  check('the profile menu lists both, this window\'s marked', r.ok && r.current === P0.id && r.profiles.length === 2 && r.profiles.find(p => p.id === PB.id).open === true && !JSON.stringify(r).includes(pdir), r);
  check('each bar shows its own profile badge', !!await until(async () => /main/.test(await S(`document.querySelector('#profile').textContent`)) && /Work two/.test(await SB(`document.querySelector('#profile').textContent`))));
  await S(`document.querySelector('#profile').click()`);
  check('the badge opens the profile menu', !!await until(async () => await visible('#profileMenu') && await S(`document.querySelectorAll('#profileMenu li[data-id]').length === 2`)));
  check('the profile menu ends with incognito, new profile, manage profiles and Settings', await S(`JSON.stringify([...document.querySelectorAll('#profileMenu li[data-act]')].map(n => n.textContent)) === JSON.stringify(['New incognito window', 'New profile', 'Manage profiles…', 'Settings'])`));
  check('the current profile row has only its dot, name and This window', await S(`(row => row.children.length === 3 && row.children[0].className === 'pdot' && row.children[1].textContent === ${JSON.stringify(P0.name)} && row.children[2].textContent === 'This window')(document.querySelector('#profileMenu li.current button'))`));
  check('the menu has an opaque base so the bar labels cannot show through', await S(`(s => s.backgroundImage.includes('linear-gradient') && s.backgroundColor === 'rgb(9, 9, 10)')(getComputedStyle(document.querySelector('#profileMenu')))`));
  const press = keyCode => {
    shell.focus(); shell.sendInputEvent({ type: 'keyDown', keyCode });
    if (keyCode === 'Return') shell.sendInputEvent({ type: 'char', keyCode: '\r' });
    shell.sendInputEvent({ type: 'keyUp', keyCode });
  };
  const focusedAction = () => S(`document.activeElement.closest('#profileMenu li')?.dataset.act`);
  await S(`epoch.profiles.list().then(setProfiles)`);
  press('Up');
  check('ArrowUp wraps from the first profile to Settings', !!await until(async () => await focusedAction() === 'settings'));
  await S(`epoch.profiles.list().then(setProfiles)`);
  check('a profile list refresh preserves keyboard focus on Settings', await focusedAction() === 'settings');
  press('Down');
  check('ArrowDown wraps back to the first profile', !!await until(() => S(`document.activeElement === document.querySelector('#profileMenu button')`)));
  esc(); await until(async () => !await visible('#profileMenu'));

  const settingsTabs = () => Object.values(tabs.listAll().spaces).flatMap(s => s.tabs).filter(t => t.internal === 'settings');
  for (const t of settingsTabs()) tabs.close(t.id);
  const menuTab = tabs.activeId();
  await S(`document.querySelector('#profile').click(); true`);
  await until(() => visible('#profileMenu'));
  await S(`document.querySelector('#profileMenu [data-act="settings"] button').click(); true`);
  const menuSettings = await until(() => settingsTabs().find(t => t.id === tabs.activeId()));
  check('Settings in the profile menu opens epoch://settings in this window and closes the menu', menuSettings?.url === 'epoch://settings' && settingsTabs().length === 1 && !await visible('#profileMenu'));
  await loaded(menuSettings.id);
  tabs.activate(menuTab);
  await S(`document.querySelector('#profile').click(); true`);
  await until(() => visible('#profileMenu'));
  press('Up'); await until(async () => await focusedAction() === 'settings');
  press('Return');
  check('Enter on Settings focuses the existing settings tab without a duplicate', !!await until(() => tabs.activeId() === menuSettings.id) && settingsTabs().length === 1);
  const otherSpace = tabs.spaces.ids().find(id => id !== menuSettings.space);
  tabs.setSpace(otherSpace);
  await S(`document.querySelector('#profile').click(); true`);
  await until(() => visible('#profileMenu'));
  await S(`document.querySelector('#profileMenu [data-act="settings"] button').click(); true`);
  check('Settings also focuses an existing settings tab in another space of this window', !!await until(() => tabs.activeId() === menuSettings.id && tabs.currentSpace() === menuSettings.space) && settingsTabs().length === 1);
  tabs.close(menuSettings.id); tabs.activate(menuTab);
  await S(`document.querySelector('#profile').click(); true`);
  await until(() => visible('#profileMenu'));
  await S(`document.querySelector('#profileMenu [data-act="manage"] button').click(); true`);
  const managed = tabs.activeId(); await loaded(managed);
  check('Manage profiles still opens Settings at Profiles', !!await until(() => W(managed).executeJavaScript(`location.hash === '#profiles'`)));
  tabs.close(managed); tabs.activate(menuTab);

  // isolation: cookies, history, bookmarks, settings, vault, chats, MCP approvals
  const tA = (await S(`epoch.tabs.new(${JSON.stringify(BASE + '/?iso-a')})`)).id; await loaded(tA);
  await W(tA).executeJavaScript(`document.cookie = 'who=profileA; max-age=600'; true`);
  const tB = (await SB(`epoch.tabs.new(${JSON.stringify(BASE + '/?iso-b')})`)).id;
  await until(() => mB.wcOf(tB) && !mB.wcOf(tB).isLoading() && mB.wcOf(tB).getURL());
  check('a cookie set in A\'s home is invisible in B\'s home (page and server)', /who=profileA/.test(await W(tA).executeJavaScript('document.cookie'))
    && await mB.wcOf(tB).executeJavaScript('document.cookie') === '' && hits.filter(x => x.url === '/?iso-b').every(x => !x.cookie.includes('profileA'))
    && mB.wcOf(tB).session !== W(tA).session);
  r = await SB(`epoch.history.search('')`);
  const rA = await S(`epoch.history.search('iso-a')`);
  check('history never crosses: B sees only its own visits', r.ok && r.items.some(i => i.url === BASE + '/?iso-b') && !r.items.some(i => /iso-a|\/next/.test(i.url)) && rA.items.some(i => i.url === BASE + '/?iso-a'), r.items.map(i => i.url));
  await S(`epoch.bookmarks.add(${JSON.stringify(BASE + '/?bm-a')}, 'A only')`);
  r = await SB(`epoch.bookmarks.list()`);
  check('bookmarks never cross', r.ok && !JSON.stringify(r).includes('bm-a') && bookmarks.of(P0).list().some(b => b.url === BASE + '/?bm-a'), r);
  r = await SB(`epoch.spaces.list()`);
  check('B\'s bar sees only B\'s spaces and tabs', r.ok && JSON.stringify(r.spaces.map(s => s.name)) === '["home"]' && mB.list().tabs.every(t => !/iso-a/.test(t.url)), r);
  settings.of(P0).set('search', { engine: 'kagi', custom: '' });
  check('settings never cross (each window searches with its own engine)', settings.of(PB).get('search').engine === 'duckduckgo'
    && mB.normalizeInput('dot art').url.startsWith('https://duckduckgo.com/') && tabs.normalizeInput('dot art').url.startsWith('https://kagi.com/'));
  settings.of(P0).set('search', { engine: 'duckduckgo', custom: '' });
  const setB = (await SB(`epoch.settings.open()`)).id;
  await until(() => mB.wcOf(setB) && !mB.wcOf(setB).isLoading());
  const IB = js => mB.wcOf(setB).executeJavaScript(js, true);
  await IB(`openSettingsSection('profiles'); openSettingsSection('startpage'); true`);
  await until(() => IB(`typeof epochInternal === 'object'`));
  r = await IB(`epochInternal.settings.get()`);
  check('B\'s settings page reads B\'s profile', r.ok && r.profile.id === PB.id && r.profile.name === 'Work two' && r.settings.search.engine === 'duckduckgo', r.profile);
  check('A has a saved login from earlier; B\'s vault is empty', vault.of(P0).listFor(BASE).length > 0 && (await IB(`epochInternal.vault.list()`)).logins.length === 0);
  const isoToken = agentsRegistry.newToken();
  agentsRegistry.of(P0).approve({ name: 'iso agent', tokenHash: agentsRegistry.hashToken(isoToken) });
  r = await IB(`epochInternal.mcp.list()`);
  check('MCP approvals never cross; a token names its own profile', r.ok && !r.agents.some(a => a.name === 'iso agent') && agentsRegistry.of(P0).list().some(a => a.name === 'iso agent')
    && (agentsRegistry.verifyAny(isoToken) || {}).profile === P0, r);
  r = await IB(`epochInternal.permissions.list()`);
  check('site permissions never cross', r.ok && JSON.stringify(r.origins) === '{}', r);
  // chats: one in A through a local fake Anthropic server; B's chat panel lists none
  const { fakeServers } = M('test/real-keys.js');
  const fk = await fakeServers();
  providers._setBase('anthropic', { baseUrl: fk.base + '/anthropic/v1' });
  const KA = 'sk-ant-fake-shared' + 'a'.repeat(24), KB = 'sk-ant-fake-profb' + 'b'.repeat(24);
  try {
    // shared keys, and a per-profile override
    const SET = (await S(`epoch.settings.open()`)).id; await loaded(SET);
    const IA = js => W(SET).executeJavaScript(js, true);
    await IA(`openSettingsSection('profiles'); openSettingsSection('startpage'); true`);
    await until(() => IA(`typeof epochInternal === 'object'`));
    r = await IA(`epochInternal.keys.set(${JSON.stringify(KA)}, 'anthropic')`);
    let rb = await IB(`epochInternal.keys.status('anthropic')`);
    check('AI keys are shared: a key saved in A is set in B', r.ok && r.scope === 'shared' && rb.ok && rb.set === true && rb.scope === 'shared' && keys.keyFor('anthropic', PB) === KA, [r, rb]);
    rb = await IB(`epochInternal.keys.set(${JSON.stringify(KB)}, 'anthropic', 'profile')`);
    const ra = await IA(`epochInternal.keys.status('anthropic')`);
    check('B can override it with its own key; A keeps the shared one', rb.ok && rb.scope === 'profile' && ra.scope === 'shared' && keys.keyFor('anthropic', PB) === KB && keys.keyFor('anthropic', P0) === KA, [rb, ra]);
    const bKeys = path.join(PB.dir, 'keys.bin');
    check('the override is encrypted in B\'s own folder, owner-only', fs.existsSync(bKeys) && (fs.statSync(bKeys).mode & 0o777) === 0o600 && !fs.readFileSync(bKeys).includes(KB));
    check('no key result ever carries a key', !JSON.stringify([r, rb, ra]).includes(KA) && !JSON.stringify([r, rb, ra]).includes(KB));
    settings.of(P0).set('ai.mode', 'paid');
    await S(`epoch.chat.open()`);
    const dock = () => mainExports.windowOf(P0).dock.webContents;
    await until(() => !dock().isLoading() && dock().executeJavaScript(`typeof epochChat === 'object'`));
    r = await dock().executeJavaScript(`epochChat.send('PONG from A', { provider: 'anthropic', model: 'claude-haiku-5-5' })`);
    await SB(`epoch.chat.open()`);
    await until(() => WB.dock && !WB.dock.webContents.isLoading() && WB.dock.webContents.executeJavaScript(`typeof epochChat === 'object'`));
    const lb = await WB.dock.webContents.executeJavaScript(`epochChat.list()`);
    const la = await dock().executeJavaScript(`epochChat.list()`);
    check('chats never cross: A\'s chat is A\'s only', r.ok && la.ok && la.chats.length >= 1 && lb.ok && lb.chats.length === 0, { r: r.ok || r, a: la.chats && la.chats.length, b: lb.chats && lb.chats.length });
    await SB(`epoch.chat.toggle()`); await S(`epoch.chat.toggle()`);
    rb = await IB(`epochInternal.keys.clear('anthropic', 'profile')`);
    check('"use the shared key" drops B\'s override', rb.ok && rb.scope === 'shared' && keys.keyFor('anthropic', PB) === KA, rb);
    await IA(`epochInternal.keys.clear('anthropic')`);
    settings.of(P0).set('ai.mode', 'free');
    // the whole-browser cap covers every profile together; usage shows each profile's share
    const month = usage.totals({ by: 'month' }).usd;
    await IA(`epochInternal.usage.caps({ task: 0.25, month: 0, browser: ${month + 0.05} })`);
    usage.record({ provider: 'fake', model: 'm', feature: 'chat', usd: 0.03, profile: P0.id });
    check('under the browser cap with one profile\'s spend', !usage.checkCap({ kind: 'chat', provider: 'fake', usd: 0.001 }));
    usage.record({ provider: 'fake', model: 'm', feature: 'chat', usd: 0.03, profile: PB.id });
    const hit = usage.checkCap({ kind: 'chat', provider: 'fake', usd: 0.001 });
    rb = await SB(`epoch.usage.get()`);
    check('the browser cap counts both profiles together', !!hit && hit.cap === 'browser', hit);
    check('usage shows a per-profile breakdown and this profile\'s share', rb.ok && rb.byProfile[P0.id].usd >= 0.03 && rb.byProfile[PB.id].usd >= 0.03
      && rb.profile && rb.profile.month.usd >= 0.03 && rb.profile.month.usd < rb.month.usd, { byProfile: rb.byProfile, profile: rb.profile });
    await IA(`epochInternal.usage.caps({ task: 0.25, month: 0, browser: 0 })`);
    tabs.close(SET);
  } catch (e) { check('profile isolation checks ran to the end', false, e.stack); }
  finally { providers._setBase('anthropic', null); await fk.close(); }
  // sender checks across windows: B's web tab reaches nothing; A's settings-only channel refuses B's bar
  r = await invoke('history:search', mB.wcOf(tB), {});
  const rs = await invoke('settings:get', shellB, {});
  check('B\'s web tab reaches no IPC; settings channels refuse B\'s bar', r.error === 'forbidden' && rs.error === 'forbidden', [r, rs]);
  r = await invoke('history:search', shellB, { text: 'iso-a' });
  check('a call from B\'s bar answers from B\'s stores only', r.ok && r.items.length === 0, r);
  // rename and recolour from settings; the window title follows
  r = await IB(`epochInternal.profiles.update(${JSON.stringify(PB.id)}, { name: 'Side job', color: '#7bc47f' })`);
  check('rename and recolour; the window title follows', r.ok && r.profile.name === 'Side job' && PB.color === '#7bc47f' && WB.win.getTitle() === 'Epoch Browser · Side job', r);
  // the Touch ID lock (mocked): off by default; no Touch ID -> refused; declined -> stays locked; a locked profile opens only after Touch ID
  r = await IB(`epochInternal.profiles.update(${JSON.stringify(PB.id)}, { locked: true })`);
  check('no Touch ID on this machine (test mode): the lock is refused', r.error === 'no-touch-id' && PB.locked === false, r);
  let touch = true; const touchAsked = [];
  profiles._setTouchId(async reason => { touchAsked.push(reason); return touch; });
  r = await IB(`epochInternal.profiles.update(${JSON.stringify(PB.id)}, { locked: true })`);
  check('lock on after Touch ID (mocked)', r.ok && PB.locked === true && JSON.parse(fs.readFileSync(path.join(PB.dir, 'profile.json'), 'utf8')).locked === true && touchAsked.length === 1, r);
  const closedB = new Promise(res => WB.win.once('closed', res));
  WB.win.close(); await closedB;
  check('closing its window closes it and locks it again', nWin() === 1 && !mainExports.windowOf(PB) && !profiles.isUnlocked(PB));
  touch = false;
  r = await S(`epoch.profiles.open(${JSON.stringify(PB.id)})`);
  check('a declined Touch ID opens no window', r.error === 'locked' && nWin() === 1, r);
  touch = true;
  r = await S(`epoch.profiles.open(${JSON.stringify(PB.id)})`);
  const WB2 = await until(() => mainExports.windowOf(PB));
  check('Touch ID confirmed: its window opens with its tabs restored', r.ok && !!WB2 && nWin() === 2
    && !!await until(() => WB2.tabs.list().tabs.some(t => t.url === BASE + '/?iso-b')), r);
  const setB2 = WB2.tabs.openSettings();
  await until(() => WB2.tabs.wcOf(setB2) && !WB2.tabs.wcOf(setB2).isLoading() && WB2.tabs.wcOf(setB2).executeJavaScript(`typeof epochInternal === 'object'`));
  r = await WB2.tabs.wcOf(setB2).executeJavaScript(`epochInternal.profiles.update(${JSON.stringify(PB.id)}, { locked: false })`, true);
  check('lock off again (Touch ID first)', r.ok && PB.locked === false, r);
  WB2.tabs.close(setB2);
  // delete: two steps in settings, the folder to the (fake) Trash, its partitions queued; never the shared keys
  const SETd = (await S(`epoch.settings.open()`)).id; await loaded(SETd);
  const ID = js => W(SETd).executeJavaScript(js, true);
  await ID(`openSettingsSection('profiles'); openSettingsSection('startpage'); true`);
  await until(() => ID(`typeof epochInternal === 'object'`));
  r = await ID(`epochInternal.profiles.create({ name: 'Temp' })`);
  const PC = r.ok && profiles.get(r.id);
  check('a profile made in settings opens no window unless asked', !!PC && nWin() === 2 && fs.existsSync(PC.dir), r);
  const binned = [], trashDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-e2e-trash-'));
  profiles._setTrash(async abs => { binned.push(path.relative(userData, abs)); fs.renameSync(abs, path.join(trashDir, path.basename(abs) + '-' + binned.length)); });
  r = await invoke('profiles:delete', W(SETd), { id: PC.id });
  check('delete needs confirming', r.error === 'bad-input' && fs.existsSync(PC.dir), r);
  { // §175: a window that will not close stops the delete; nothing moves
    const opened = await profiles.open(PC.id); await until(() => profiles.windowOf(PC)); const PW = profiles.windowOf(PC), hold = e => e.preventDefault();
    PW?.win.on('close', hold);
    const refused = await profiles.remove(PC.id);
    check('a profile window that will not close stops the delete', !!PW && refused.error === 'busy' && !!profiles.get(PC.id) && fs.existsSync(PC.dir) && !binned.length, { opened: opened.ok, refused });
    PW?.win.removeListener('close', hold);
  }
  r = await ID(`epochInternal.profiles.remove(${JSON.stringify(PC.id)})`);
  const reg = JSON.parse(fs.readFileSync(path.join(userData, 'profiles.json'), 'utf8'));
  check('delete moves the folder to the Trash and queues its partitions, never rm', r.ok && !profiles.get(PC.id) && !fs.existsSync(PC.dir)
    && JSON.stringify(binned) === JSON.stringify([path.join('Profiles', PC.id)]) && reg.trash.includes(`Partitions/p-${PC.id}-home`)
    && fs.existsSync(path.join(trashDir, PC.id + '-1', 'profile.json')) && fs.existsSync(path.join(userData, 'keys.bin')) === fs.existsSync(path.join(userData, 'keys.bin')), { r, binned, trash: reg.trash });
  profiles._setTrash(null); profiles._setTouchId(null);
  fs.rmSync(trashDir, { recursive: true, force: true });
  tabs.close(SETd); tabs.close(tA);
  await S(`epoch.tabs.activate(${F})`);
  return { PB };
};

// ---------------------------------------------------------------------------------------------------------------------
// Migration (17.5): fixtures from the old commits' own code, launched on copies; a crash at every step.

/** Every file under dir (relative path -> sha256), and every folder; the tree a migration leaves. */
function treeOf(dir) {
  const out = {};
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name), rel = path.relative(dir, p);
      if (e.isDirectory()) { out[rel + '/'] = 'dir'; walk(p); }
      else if (e.isFile()) out[rel] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  })(dir);
  return out;
}

/** The child run's report: what the new build reads from a migrated folder (main.js already ran migrate.run). */
async function migrateProbe({ until }) {
  const profiles = M('profiles'), tabsMod = M('tabs'), settings = M('settings-store'), providers = M('providers'), keys = M('keys');
  const history = M('history'), bookmarks = M('bookmarks'), vault = M('vault'), chatStore = M('chat-store'), agentsRegistry = M('agents-registry');
  const navExtras = M('nav-extras'), permissions = M('permissions'), migrate = M('migrate');
  const { app } = require('electron');
  const root = app.getPath('userData'), P = profiles.lastUsed(), m = tabsMod.of(P);
  const wrote = JSON.parse(process.env.EPOCH_E2E_WROTE || '{}');
  const B = (wrote.tabs && wrote.tabs.home && new URL(wrote.tabs.home[0]).origin) || '';
  const meta = JSON.parse(fs.readFileSync(path.join(P.dir, 'profile.json'), 'utf8'));
  const out = { profiles: profiles.list().map(p => ({ id: p.id, name: p.name })), marker: meta.migrated || null,
    backups: fs.readdirSync(root).filter(f => /^Backup-4\.5-\d{8}-\d{6}$/.test(f)),
    rootLeft: migrate.LEGACY_FILES.filter(f => fs.existsSync(path.join(root, f))),
    shared: migrate.SHARED_FILES.filter(f => fs.existsSync(path.join(root, f))),
    plugins: fs.existsSync(path.join(root, 'Shared', 'plugins')),
    spaces: m.spaces.ids(), current: m.currentSpace(),
    tabs: Object.fromEntries(Object.entries(m.listAll().spaces).filter(([, s]) => s.tabs.length).map(([k, s]) => [k, s.tabs.map(t => t.url)])),
    search: settings.of(P).get('search'), mode: providers.mode(P),
    history: history.of(P).search('', { limit: 200 }).map(i => i.url),
    bookmarks: bookmarks.of(P).list().map(b => b.url),
    zoom: navExtras.of(P).hosts.get('127.0.0.1') || null,
    permissions: B ? (permissions.of(P).origins.get(B) || null) : null,
    mcp: agentsRegistry.of(P).list().map(a => a.name) };
  await keys.readyFor(P);
  out.key = keys.get('anthropic', P) === M('test/make-legacy.js').KEY;
  const V = vault.of(P); await V.ready;
  const logins = B ? V.listFor(B) : [];
  out.vault = { users: logins.map(l => l.username), pass: logins.length ? (await V.secret(logins[0].id)) === 'legacy-pass-123' : null };
  const C = chatStore.of(P); await C.ready;
  out.chats = C.list().map(c => c.title);
  out.cookie = m.spaces.has('work') ? (await m.spaces.sessionFor('work').cookies.get({ name: 'legacy' })).map(c => c.value) : [];
  void until;
  return out;
}

/** In the harness: build both fixtures from the old commits, launch the new build on copies, crash at every step. */
async function migration({ check, child, sleep }) {
  const migrate = M('migrate');
  const tmp = fs.realpathSync(os.tmpdir());
  const made = [];
  // Found by title, because the published history has other commit ids than the one these were written in.
  for (const [title, pass] of [['Pass 4 fixes: vault per-host matching', 'pass-4'], ['Initial commit: dot-art start page', 'pass-3']]) {
    const commit = require('node:child_process').execFileSync('git', ['log', '-1', '--format=%h', '--fixed-strings', '--grep=' + title], { cwd: APP, encoding: 'utf8' }).trim();
    const out = fs.mkdtempSync(path.join(tmp, `epoch-e2e-legacy-${pass}-`));
    fs.rmdirSync(out); // make-legacy wants it missing or empty
    made.push(out);
    const mk = await child([path.join(APP, 'test', 'make-legacy.js'), commit, out], { ELECTRON_RUN_AS_NODE: '1' }, 150000);
    let res = null; try { res = JSON.parse(mk.out.trim().split('\n').pop()); } catch {}
    check(`${pass} fixture written by the old code (${commit}, temp worktree)`, mk.code === 0 && !!res && res.ok && res.wrote.cookie === true && res.wrote.key === 'anthropic', res || mk.err.slice(-500));
    if (!res || !res.ok) continue;
    const w = res.wrote, p4 = pass === 'pass-4';
    const copy = fs.mkdtempSync(path.join(tmp, `epoch-e2e-mig-${pass}-`));
    fs.cpSync(out, copy, { recursive: true });
    const before = treeOf(copy);
    const probe = () => child(['e2e.js', '--migrate-probe'], { EPOCH_TEST_USER_DATA: copy, EPOCH_E2E_WROTE: JSON.stringify(w) }, 90000);
    const r1 = await probe();
    let a = null; try { a = JSON.parse(r1.out.trim().split('\n').pop()); } catch {}
    check(`${pass}: the new build migrates and opens (one profile, "main")`, !!a && a.ok && JSON.stringify(a.profiles) === '[{"id":"default","name":"main"}]', a || r1.err.slice(-600));
    if (!a || !a.ok) continue;
    const web = l => (l || []).filter(u => u !== 'epoch://home'); // the web tabs of a space, in order (a home tab may lead)
    const want = ['session.json', 'settings.json', 'history.json', 'zoom.json', 'permissions.json', ...(p4 ? ['bookmarks.json', 'chats.bin', 'vault.bin', 'mcp-agents.json'] : [])];
    const backupTree = a.backups.length === 1 ? treeOf(path.join(copy, a.backups[0])) : {};
    check(`${pass}: the originals moved to one dated backup, byte for byte`, a.backups.length === 1 && a.backups[0] === a.marker.backup && a.rootLeft.length === 0
      && want.every(f => a.marker.files.includes(f)) && a.marker.files.every(f => before[f] && before[f] === backupTree[f]), { backups: a.backups, marker: a.marker, left: a.rootLeft });
    const mine = a.copies;
    check(`${pass}: the profile's copies are identical to the originals`, !!mine && a.marker.files.every(f => mine[f] === before[f]), a.marker.files.filter(f => !mine || mine[f] !== before[f]));
    check(`${pass}: shared stores stay at the root (keys.bin byte for byte); Shared/plugins exists`, a.shared.includes('keys.bin') && treeOf(copy)['keys.bin'] === before['keys.bin'] && a.plugins, a.shared);
    check(`${pass}: spaces and tabs per space, the current space`, JSON.stringify(a.spaces) === '["home","work","personal","studio"]' && a.current === 'work'
      && JSON.stringify(web(a.tabs.home)) === JSON.stringify(w.tabs.home) && JSON.stringify(web(a.tabs.work)) === JSON.stringify(w.tabs.work), { tabs: a.tabs, current: a.current });
    check(`${pass}: settings (custom search engine${p4 ? ', paid mode' : ''})`, a.search.engine === 'custom' && a.search.custom === w.search && a.mode === (p4 ? 'paid' : 'free'), [a.search, a.mode]);
    check(`${pass}: history, zoom and the site permission`, [...w.tabs.home, ...w.tabs.work].every(u => a.history.includes(u)) && a.zoom === 1.1 && !!a.permissions && a.permissions.notifications === 'allow', { history: a.history, zoom: a.zoom, perm: a.permissions });
    check(`${pass}: the stored key decrypts (shared, at the root)`, a.key === true);
    check(`${pass}: cookies survive through the legacy partition`, JSON.stringify(a.cookie) === '["work-cookie"]', a.cookie);
    if (p4) {
      check('pass-4: bookmarks, MCP approval, vault login (decrypts) and chat (decrypts)', a.bookmarks.includes(w.bookmark) && a.mcp.includes(w.mcp)
        && JSON.stringify(a.vault.users) === JSON.stringify([w.vault]) && a.vault.pass === true && a.chats.length === 1, { bm: a.bookmarks, mcp: a.mcp, vault: a.vault, chats: a.chats });
    }
    // a second launch changes nothing: never migrated twice
    const t1 = treeOf(path.join(copy, a.marker.backup));
    const r2 = await probe();
    let b = null; try { b = JSON.parse(r2.out.trim().split('\n').pop()); } catch {}
    check(`${pass}: a second launch is "done": same marker, one backup, the data still there`, !!b && b.ok && JSON.stringify(b.marker) === JSON.stringify(a.marker) && b.backups.length === 1
      && JSON.stringify(treeOf(path.join(copy, a.marker.backup))) === JSON.stringify(t1) && JSON.stringify(b.tabs) === JSON.stringify(a.tabs) && b.key === true
      && (!p4 || (b.vault.pass === true && b.chats.length === 1)), b || r2.err.slice(-400));
    fs.rmSync(copy, { recursive: true, force: true });
    // a crash at each step (C1-C6), then a rerun, ends exactly where a crash-free run does (same tree, same bytes)
    const { safeStorage } = require('electron');
    const NOW = Date.UTC(2026, 9, 24, 12, 0, 0);
    const ref = fs.mkdtempSync(path.join(tmp, 'epoch-e2e-mig-ref-'));
    fs.cpSync(out, ref, { recursive: true });
    const clean = await migrate.run(ref, { safe: safeStorage, now: NOW });
    const refTree = treeOf(ref);
    const bad = [];
    for (const at of migrate.CRASH_POINTS || ['C1', 'C2', 'C3', 'C4', 'C5', 'C6']) {
      const d = fs.mkdtempSync(path.join(tmp, `epoch-e2e-mig-${at}-`));
      fs.cpSync(out, d, { recursive: true });
      const crashed = await migrate.run(d, { safe: safeStorage, now: NOW, crashAt: at });
      const again = await migrate.run(d, { safe: safeStorage, now: NOW });
      const t = treeOf(d);
      const diff = Object.keys({ ...t, ...refTree }).filter(k => t[k] !== refTree[k]);
      if (crashed.ok !== false || crashed.error !== 'crash' || again.ok !== true || diff.length) bad.push({ at, crashed, again: again.state, diff: diff.slice(0, 6) });
      fs.rmSync(d, { recursive: true, force: true });
    }
    check(`${pass}: a crash at every step (C1-C6) recovers to the crash-free result`, clean.ok && clean.state === 'migrated' && bad.length === 0, bad);
    fs.rmSync(ref, { recursive: true, force: true });
    await sleep(50);
  }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
}

module.exports.migration = migration;
module.exports.migrateProbe = migrateProbe;
module.exports.treeOf = treeOf;
