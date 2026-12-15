// Pass-4.6 end-to-end checks (ARCHITECTURE.md 18), run by e2e.js inside its booted test-mode app with its helpers.
// Only local fakes (test/real-keys.js): a fake OpenCode that refuses a request without x-opencode-session exactly as the
// real one does and reports its cost (cost 0, list_cost, allowance, billing "go"); fake pricing pages (a plans-only page,
// then a page with prices); a fake model for the long-task checks. Notifications are only recorded. OWNER: INTEGRATOR.
'use strict';
const path = require('node:path');
const APP = path.join(__dirname, '..');
const M = name => require(path.join(APP, name));

module.exports = async function pass46(h) {
  const { S, check, until, sleep, tabs, agent, W, loaded, F, P0, mainExports, card, answerCard, esc, visible } = h;
  const providers = M('providers'), usage = M('usage'), takeover = M('takeover'), ghost = M('ghost'), keys = M('keys');
  const { fakeServers, MISSING_SESSION } = M('test/real-keys.js');
  const fake = await fakeServers(), FB = fake.base;
  let r;
  const realFetch = globalThis.fetch, fetched = [];
  globalThis.fetch = (u, init) => { // main-process network: only 127.0.0.1
    const url = String(u && u.url ? u.url : u);
    fetched.push(url);
    return new URL(url).hostname === '127.0.0.1' ? realFetch(u, init) : Promise.reject(new TypeError('e2e: no real network'));
  };
  const SET = (await S(`epoch.settings.open()`)).id; await loaded(SET);
  const I = js => W(SET).executeJavaScript(js);
  await I(`openSettingsSection('ai'); openSettingsSection('spending'); openSettingsSection('usage'); true`);
  await until(() => I(`typeof epochInternal === 'object'`));
  const CT = tabs.openChat(); await loaded(CT);
  const D = js => W(CT).executeJavaScript(js, true);
  await until(() => D(`typeof epochChat === 'object' && typeof loadModels === 'function'`));
  // ---------------- 0. the start-page panel marks what the scene shows now, and Show in bar is a switch ----------------
  const home = tabs.homeTab({ create: true });
  tabs.activate(home); await loaded(home);
  await until(() => S(`typeof openStartPanel === 'function'`));
  await S(`run('/start'); true`);
  const pressed = k => S(`[...document.querySelectorAll('#startBody .sp-chip[data-k="${k}"][aria-pressed="true"]')].map(b => b.textContent)`);
  const sceneCar = await W(home).executeJavaScript('S.car');
  check('pass 4.6: the start-page panel marks the scene\'s current car, time and pull (none set by the owner)', !!await until(async () => {
    const [car, time, pull] = [await pressed('car'), await pressed('time'), await pressed('pull')];
    return car.length === 1 && car[0] === sceneCar[0].toUpperCase()+sceneCar.slice(1) && time.length === 1 && pull.length === 1;
  }), { car: await pressed('car'), sceneCar });
  const lay = await S(`({ labels: [...document.querySelectorAll('#startBody .sp-row .l')].map(n => n.textContent), sw: !!document.querySelector('#startBody input.switch[role="switch"][data-k="showInBar"]'),
    chip: !!document.querySelector('#startBody .sp-chip[data-k="showInBar"]'), foot: document.querySelector('#startFoot').textContent,
    pullRow: (r => r && new Set([...r.querySelectorAll('.sp-chip')].map(b => Math.round(b.getBoundingClientRect().top))).size)([...document.querySelectorAll('#startBody .sp-row')].find(r => r.querySelector('.l').textContent === 'Cursor')) })`);
  check('Cursor label, no filler footer, Show in bar switch and one row of cursor choices', lay.labels.includes('Cursor') && !lay.labels.includes('Pull')
    && lay.foot === '' && lay.sw && !lay.chip && lay.pullRow === 1, lay);
  const other = (await S(`epoch.startPage.get()`)).options.car.find(c => c !== sceneCar);
  await S(`epoch.startPage.set('car', ${JSON.stringify(other)})`);
  check('choosing another car moves the mark with the scene', !!await until(async () => JSON.stringify(await pressed('car')) === JSON.stringify([other[0].toUpperCase()+other.slice(1)])), await pressed('car'));
  await S(`epoch.startPage.set('car', null)`);
  check('a reset marks the page\'s own car again (after the home tab reloads)', !!await until(async () => JSON.stringify(await pressed('car')) === JSON.stringify([sceneCar[0].toUpperCase()+sceneCar.slice(1)]), 8000), await pressed('car'));
  esc(); await until(async () => !await visible('#startPanel'));
  await S(`epoch.tabs.activate(${F})`);

  const ocReqs = () => fake.requests.filter(q => q.path.startsWith('/oc/'));
  const sid = q => q.headers['x-opencode-session'];
  try {
    // ---------------- 1. OpenCode: x-opencode-session on every request, one stable id per conversation ----------------
    providers._setBase('opencode', { baseUrl: FB + '/oc/openai/v1', modelsUrl: FB + '/oc/v1/models', messagesUrl: FB + '/oc/anthropic/v1/messages' });
    providers._setBase('commandcode', { baseUrl: FB + '/cc/v1', pricingUrl: FB + '/plans', pricingAlt: FB + '/pricing-limits' });
    await I(`epochInternal.ai.mode('paid')`); await until(() => providers.mode(P0) === 'paid');
    for (const [p, k] of [['opencode', 'oc-fake-'], ['commandcode', 'cc-fake-']]) {
      r = await I(`epochInternal.keys.set(${JSON.stringify(k + 'k'.repeat(30))}, '${p}')`);
      await until(() => ((providers.cache()[p] || {}).at || 0) > 0, 8000);
    }
    const raw = await realFetch(FB + '/oc/openai/v1/chat/completions', { method: 'POST', headers: { authorization: 'Bearer x', 'content-type': 'application/json' }, body: '{"model":"m","messages":[]}' });
    check('pass 4.6: the fake OpenCode answers a request without x-opencode-session with its real 400', raw.status === 400
      && JSON.stringify(await raw.json()) === JSON.stringify(MISSING_SESSION));
    const n0 = ocReqs().length;
    const c1 = await D(`epochChat.send('PONG one', { provider: 'opencode', model: 'plain-model' })`);
    const c2 = await D(`epochChat.send('PONG two', { chatId: ${JSON.stringify(c1.chatId)}, provider: 'opencode', model: 'claude-haiku-5-5' })`);
    const c3 = await D(`epochChat.send('PONG elsewhere', { provider: 'opencode', model: 'plain-model' })`);
    const q = ocReqs().slice(n0);
    check('chat: every OpenCode request carries x-opencode-session, streaming, on both routes', c1.ok && c2.ok && c3.ok && q.length === 3 && q.every(x => /^[0-9a-f-]{36}$/.test(sid(x)) && x.body.stream === true)
      && q[0].path.endsWith('/chat/completions') && q[1].path.endsWith('/messages'), { c1, c2, c3, q: q.map(x => [x.path, sid(x)]) });
    check('one stable id per chat; another chat is another conversation', q.length === 3 && sid(q[0]) === sid(q[1]) && sid(q[2]) !== sid(q[0]));
    check('never sent to another provider', !fake.requests.filter(x => !x.path.startsWith('/oc/')).some(x => sid(x)));
    // ---------------- 2. provider-reported cost: worth = list cost, "plan" when the Go plan paid, allowance in Plans ----------------
    const row = usage.totals({ by: 'chat', id: c1.chatId });
    check('a reply is worth OpenCode\'s list cost and is tagged plan (billed nothing)', c1.plan === true && c1.usd > 0 && row.planUsd === row.usd && Math.abs(row.usd - (c1.usd + c2.usd)) < 1e-9, { c1, row });
    await D(`openChat(${JSON.stringify(c1.chatId)})`);
    check('the chat shows "· plan" per message and on its counter', !!await until(async () => /· plan$/.test(await D(`document.querySelector('#spend').textContent`))
      && (await D(`[...document.querySelectorAll('.msg.ai .meta')].map(n => n.textContent)`)).every(t => / · plan$/.test(t))), await D(`document.querySelector('#spend').textContent`));
    r = await I(`epochInternal.usage.plans()`);
    check('Plans & usage counts the allowance OpenCode reports for its plan', r.ok && r.plans.opencode.reported === true && r.plans.opencode.spent > 0 && r.plans.commandcode.reported === false, r.plans);
    r = await I(`(async () => { await loadPlans(); await loadUsage(); return { plan: [...document.querySelectorAll('#plans .plan')].map(n => n.textContent).join(' | '), spend: document.querySelector('#spendTop').textContent }; })()`);
    check('settings says so: "as the provider reports", spend tagged plan', /OpenCode[\s\S]*as the provider reports/.test(r.plan) && /plan/.test(r.spend), r);
    // /do on OpenCode: one session for the whole task (several calls), the agent panel shows the plan tag
    agent.setProvider(null);
    agent.setGhost(null); // Epoch's /do works in a ghost tab
    r = await I(`epochInternal.ai.setModel('opencode', 'plain-model')`);
    const n1 = ocReqs().length;
    const d1 = await S(`agent('do', 'find the copper kettle')`);
    const dq = ocReqs().slice(n1);
    check('/do: every call of one task carries the same session id', d1.ok && dq.length >= 2 && dq.every(x => sid(x) && sid(x) === sid(dq[0])) && !q.some(x => sid(x) === sid(dq[0])), { d1, n: dq.length });
    check('/do: the result and the agent panel say "· plan"', !!d1.spend && d1.spend.planUsd > 0 && !!await until(() => S(`/· plan/.test(document.querySelector('#agent .out .meta')?.textContent || '')`)), d1.spend);
    await S(`closePanel(); true`);
    // ---------------- 3. free models show only "free" ----------------
    const fr = await D(`epochChat.send('PONG free', { provider: 'opencode', model: 'beam-free' })`);
    await D(`openChat(${JSON.stringify(fr.chatId)})`);
    const fmeta = await until(() => D(`(n => n && !S.live ? n.textContent : null)(document.querySelector('.msg.ai .meta'))`));
    check('a free model\'s reply: "free", never a price', fr.ok && fr.free === true && fr.usd === 0 && / · free$/.test(fmeta) && !/\$/.test(fmeta)
      && (await D(`document.querySelector('#spend').textContent`)) === 'Free', { fr, fmeta });
    const opts = await D(`(async () => { await loadModels(); selectModel('opencode', 'beam-free'); openMenu(); showProvider('opencode');
      const rows = [...document.querySelectorAll('#modelPane li[data-k=m]')].map(li => li.querySelector('.t').textContent + ' · ' + (li.querySelector('.tag')?.textContent || '') + ' · ' + li.title);
      closeMenu(); return rows; })()`);
    check('the chat picker: free models read "free" only; an unknown price is marked estimated', opts.some(t => t.startsWith('beam-free · free · ') && !t.includes('$'))
      && opts.some(t => /^plain-model · ≈\$[\d.]+\/\$[\d.]+ · .* estimated per 1M tokens/.test(t)), opts);
    const rows = await I(`(async () => { await loadProviders(); const d = document.querySelector('.ai-models[data-provider=opencode]');
      d.open = true; await new Promise(r => setTimeout(r, 50));
      return [...d.querySelectorAll('.model')].map(li => ({ id: li.querySelector('.mid').textContent, free: !!li.querySelector('.badge.free'), price: li.querySelector('.price')?.textContent || '', src: li.querySelector('.price')?.title || '' })); })()`);
    const bf = rows.find(x => x.id === 'beam-free'), pm = rows.find(x => x.id === 'plain-model');
    check('settings model list: a free model shows only "free"; an estimate is labelled', !!bf && bf.free && !bf.price && !bf.src && !!pm && /^\$[\d.]+ \/ \$[\d.]+ est\.$/.test(pm.price), rows); // §92: no explanatory tooltip on prices
    // ---------------- 4. price lookup: Command Code's plans-only page yields nothing, so the docs page is read ----------------
    r = await I(`epochInternal.ai.refreshModels('commandcode')`);
    const ccPlain = ((providers.cache().commandcode || {}).models || []).find(m => m.id === 'plain-model') || {};
    check('pricing lookup falls back from the plans-only page to the next one', r.ok && r.lookup && r.lookup.ok && r.lookup.updated >= 1 && r.lookup.source === FB + '/pricing-limits'
      && ccPlain.priceSource === 'pricing-page' && ccPlain.inPrice === 0.5 && ccPlain.source === FB + '/pricing-limits', { lookup: r.lookup, ccPlain });
    check('its ghost tab is gone after', ghost.list().length === 0);

    // ---------------- 5. long tasks: check-ins never pause; the step cap pauses until the owner answers ----------------
    r = await I(`epochInternal.settings.set('agent', { steps: 12, checkIn: 5 })`);
    check('the step cap and check-ins are settings (this profile)', r.ok && r.value.steps === 12 && r.value.checkIn === 5, r);
    r = await I(`epochInternal.settings.set('agent', { steps: 5, checkIn: 5 })`);
    check('a step cap under 10 is refused', r.ok === false && r.error === 'bad-input', r);
    // pass 4.6 review: a check-in never sits in front of a card that asks (the spend cap, a confirm, a takeover request)
    const kindNow = () => S(`document.querySelector('#prompt').hidden ? '' : document.querySelector('#prompt').dataset.kind`);
    const ciP = mainExports.promptIn(P0, { kind: 'checkin', origin: 'Epoch agent', text: 'has taken 30 steps · still working', choices: [{ id: 'continue', label: 'continue' }, { id: 'stop', label: 'stop' }], safe: 'continue' });
    await until(async () => (await kindNow()) === 'checkin', 4000);
    const capAc = new AbortController();
    const capP = mainExports.promptIn(P0, { kind: 'cap', origin: 'Epoch agent', text: 'paused · the next step would pass this task\'s $0.25 spending cap · $0.23 spent',
      choices: [{ id: 'continue', label: 'continue (raise cap)' }, { id: 'stop', label: 'stop' }], safe: 'later' }, { signal: capAc.signal });
    check('pass 4.6 review: a waiting check-in gives way at once to a card that asks', await ciP === 'continue' && !!await until(async () => (await kindNow()) === 'cap', 4000)
      && await S(`document.querySelector('#promptMore').textContent`) === '', await kindNow());
    capAc.abort(); await capP;
    await until(async () => !(await kindNow()), 4000);
    let calls = 0;
    agent.setProvider({ name: 'fake', available: () => true, async complete() { // a little slow, so each check-in card is on screen a while
      calls++; await sleep(50); return { stop_reason: 'tool_use', usage: { inTokens: 50, outTokens: 5 }, content: [{ type: 'tool_use', id: 'z' + calls, name: 'read_page', input: {} }] }; } });
    const nOff = mainExports.notified.length;
    const run = S(`epoch.agent.do('read the page again and again', false, true)`); // Background on: the ghost panel shows it
    const ci = await until(async () => (await kindNow()) === 'checkin' && card(), 8000);
    check('a check-in card every 5 steps: continue / take over / stop', !!ci && /^Check-in\s+Epoch agent Has taken (5|10) steps on “read the page again and again” · .+ so far · still working$/.test(ci.text)
      && JSON.stringify(ci.choices.map(x => x.split(':')[0])) === '["continue","takeover","stop"]', ci);
    check('…and a notification: the agent has taken 5 steps on <task> · $X so far', mainExports.notified.slice(nOff).some(n => n.title === 'Epoch · agent check-in'
      && /^the agent has taken 5 steps on “read the page again and again” · .+ so far$/.test(n.body)), mainExports.notified.slice(nOff));
    const sc = await until(async () => (await kindNow()) === 'steps' && card(), 8000);
    check('a check-in never pauses: the agent went on to the step cap unanswered', !!sc && calls === 12, { calls });
    check('the step cap pauses on a card: continue (+50 steps) / take over / stop', !!sc && /^Step cap\s+Epoch agent Paused · this task reached its 12-step cap · .+ so far$/.test(sc.text)
      && /^continue:Continue \(\+50 steps\)/.test(sc.choices[0]) && JSON.stringify(sc.choices.map(x => x.split(':')[0])) === '["continue","takeover","stop"]', sc);
    await sleep(1200); // kept: proves nothing runs while the card waits
    check('while the card waits, nothing runs', calls === 12, { calls });
    await answerCard('continue');
    const sc2 = await until(async () => (await kindNow()) === 'steps' && card(), 15000);
    check('continue gives 50 more steps, then it pauses again', !!sc2 && calls === 62 && /62-step cap/.test(sc2.text), { calls });
    await S(`epoch.ghosts.open()`);
    const GP = mainExports.windowOf(P0).ghostView.webContents; await until(() => !GP.isLoading());
    const G = js => GP.executeJavaScript(js, true);
    const waitLine = await until(() => G(`(li => li && li.querySelector('.step').textContent)(document.querySelector('#list li'))`).then(t => (t === 'Paused at the step cap · answer in the bar' ? t : null)), 8000);
    check('pass 4.6 review: while the step card waits, the ghost panel says so (not the last step)', !!waitLine, await G(`document.querySelector('#list li .step')?.textContent`));
    await answerCard('takeover');
    const tv = await until(() => takeover.list(P0).find(t => t.state === 'paused' && t.why === 'steps'), 8000);
    await sleep(500);
    check('take over at the step cap pauses the task (why steps); nothing runs', !!tv && calls === 62, { tv, calls });
    check('the strip offers "hand back · +50 steps"', !!await until(() => S(`!document.querySelector('#takeover').hidden && document.querySelector('#handBack').textContent === 'Hand back · +50 steps'`)));
    // the ghost panel while paused: one owner name, "paused · you're driving", hand back first, pause | see, the end actions apart
    const gcard = await until(() => G(`(li => li && /driving/.test(li.querySelector('.step').textContent) ? { kind: li.querySelector('.kind').textContent, owner: li.querySelector('.owner').textContent,
      step: li.querySelector('.step').textContent, hand: li.querySelector('[data-act=hand]').hidden ? '' : li.querySelector('[data-act=hand]').textContent,
      modes: [...li.querySelectorAll('[data-mode]')].map(b => b.dataset.mode + ':' + b.getAttribute('aria-pressed')), ends: [...li.querySelectorAll('.ends button')].map(b => b.textContent),
      note: li.querySelector('.hand input').placeholder, take: li.querySelector('[data-act=take]').hidden } : null)(document.querySelector('#list li'))`), 8000);
    check('ghost panel while paused: the owner once, "paused · you’re driving", hand back first, a pause | see switch, the end actions grouped', !!gcard && gcard.kind === '' && gcard.owner === 'Epoch agent'
      && gcard.step === 'Paused · you’re driving' && gcard.hand === 'Hand back · +50 steps' && gcard.take === true && JSON.stringify(gcard.modes) === '["pause:true","see:false"]'
      && JSON.stringify(gcard.ends) === '["Keep tab, end task","Stop"]', gcard);

    await S(`epoch.takeover.handBack({})`);
    const sc3 = await until(async () => (await kindNow()) === 'steps' && card(), 15000);
    check('hand back adds 50 steps and the task goes on', !!sc3 && calls === 112, { calls });
    await answerCard('stop');
    r = await run;
    check('stop at the step cap ends the task (step-limit)', r.ok === false && r.error === 'step-limit' && calls === 112, r);
    check('every card of the task is gone', !!await until(async () => !(await kindNow())));
  } finally {
    agent.setProvider(agent.providers.anthropic);
    agent.setGhost(false);
    await I(`epochInternal.settings.set('agent', { steps: 100, checkIn: 30 })`).catch(() => {});
    await I(`epochInternal.ai.mode('free')`).catch(() => {});
    for (const id of ['opencode', 'commandcode']) { try { await keys.clear(providers.slotOf(id)); } catch {} providers._setBase(id, null); }
    check('pass 4.6 made no real network call from main', fetched.every(u => new URL(u).hostname === '127.0.0.1'), fetched.filter(u => new URL(u).hostname !== '127.0.0.1'));
    globalThis.fetch = realFetch;
    tabs.close(CT); tabs.close(SET);
    await S(`epoch.tabs.activate(${F})`);
    await fake.close();
  }
};
