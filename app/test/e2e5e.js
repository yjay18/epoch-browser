// Pass 5e (ARCHITECTURE.md 23): the bar's suggestions in the real shell. The throwaway profile, the local fixture
// server and fixture hosts only; the system clipboard is never touched (a paste is a synthetic paste input event).
'use strict';
module.exports = async h => {
  const { S, shell, check, until, sleep, tabs, W, loaded, P0, PB, BASE, esc, visible } = h;
  const history = require('../history'), H = history.of(P0);
  const press = (keyCode, modifiers = []) => { shell.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); shell.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); };
  const type = text => { for (const ch of text) shell.sendInputEvent({ type: 'char', keyCode: ch }); };
  const bar = () => S(`(c => ({ value: c.value, start: c.selectionStart, end: c.selectionEnd, focused: document.activeElement === c,
    rows: [...document.querySelectorAll('#suggest li')].map(l => ({ kind: l.dataset.kind, sel: l.getAttribute('aria-selected') === 'true',
      t: l.querySelector('.t').textContent, u: l.querySelector('.u').textContent, sw: l.querySelector('.sw')?.textContent || '' })) }))(document.getElementById('cmd'))`);
  const barUntil = async (fn, ms) => (await until(async () => { const b = await bar(); return fn(b) && b; }, ms)) || await bar();
  const urlOf = id => (tabs.list().tabs.find(t => t.id === id) || {}).url;
  const focusBar = async () => { shell.send('ui:focus', { target: 'address' }); await until(async () => (await bar()).focused); };
  const leave = async () => { esc(); await until(async () => !(await bar()).focused); await S('document.activeElement.blur(); true'); };
  const host = BASE.replace('http://', ''), Z = BASE + '/next?q=zephyr-';
  let web = null, other = null, blank = null, emulating = false;
  try {
    await S('closePanel(); closeList(); setAskMode(false); document.activeElement.blur(); true');
    shell.focus();
    // the test window is never the key window: emulate focus so the bar gets focus and blur, as shot.js does
    if (!shell.debugger.isAttached()) { shell.debugger.attach(); emulating = true; }
    await shell.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    web = tabs.create({ url: BASE + '/next?suggest' }); await loaded(web);

    // ============ frecency: typed beats clicked, recency decays, bookmarks are boosted ============
    await S(`dot.nav.go(${JSON.stringify(Z + 'typed')})`); await until(() => urlOf(web) === Z + 'typed'); await loaded(web);
    for (let i = 0; i < 2; i++) { // two link visits (a page's own navigation, not the bar)
      await W(web).executeJavaScript(`location.href = ${JSON.stringify(Z + 'clicked')}; true`);
      await until(() => !W(web).isLoading() && W(web).getURL() === Z + 'clicked'); await sleep(150);
      if (!i) { await W(web).executeJavaScript(`location.href = '/next?suggest'; true`); await until(() => !W(web).isLoading() && W(web).getURL() === BASE + '/next?suggest'); }
    }
    H.importMany([{ url: Z + 'old', title: 'Old zephyr', count: 30, last: Date.now() - 200 * 86400000 }], 'home');
    const rec = u => H._entries.get('home\n' + u) || {};
    check('5e a bar visit weighs 4, a link click 1', Math.abs(rec(Z + 'typed').f - 4) < 0.01 && Math.abs(rec(Z + 'clicked').f - 2) < 0.01, [rec(Z + 'typed').f, rec(Z + 'clicked').f]);
    let r = await S(`dot.omni.suggest('zephyr')`);
    const order = r.ok ? r.items.filter(i => i.kind !== 'search').map(i => i.url) : [];
    check('5e one typed visit beats two clicks, and 30 visits 200 days ago rank last', r.ok && r.items[0].kind === 'search'
      && JSON.stringify(order) === JSON.stringify([Z + 'typed', Z + 'clicked', Z + 'old']), r.items);
    await S(`dot.bookmarks.add(${JSON.stringify(Z + 'clicked')}, 'Zephyr bookmark')`);
    r = await S(`dot.omni.suggest('zephyr')`);
    const bm = r.ok ? r.items.filter(i => i.kind !== 'search') : [];
    check('5e a bookmark is boosted above the typed page, shown with its own title', bm[0] && bm[0].kind === 'bookmark' && bm[0].url === Z + 'clicked' && bm[0].title === 'Zephyr bookmark', r.items);

    // ============ inline completion: host prefix, keep typing, Backspace, Delete, Enter ============
    await focusBar(); type('127.0.0');
    let b = await barUntil(x => x.value === host && x.rows[0]?.sel);
    check('5e typing the start of a visited host completes it inline, the rest selected', b.value === host && b.start === 7 && b.end === host.length
      && b.rows[0].kind === 'url' && b.rows[0].sel && b.rows[0].u === host, b);
    type('.1');
    b = await barUntil(x => x.value === host && x.start === 9);
    check('5e typing on keeps the completion and filters', b.value === host && b.start === 9 && b.end === host.length, b);
    press('Backspace');
    b = await barUntil(x => x.value === '127.0.0.1' && x.rows[0]?.t === '127.0.0.1');
    check('5e Backspace removes the completion; what was typed comes first, nothing highlighted', b.value === '127.0.0.1' && b.start === 9 && b.end === 9
      && b.rows[0].kind === 'url' && b.rows[0].t === '127.0.0.1' && b.rows[1]?.u === host, b);
    type(':');
    b = await barUntil(x => x.value === host && x.rows[0]?.sel);
    press('Delete');
    b = await barUntil(x => x.value === '127.0.0.1:' && !x.rows.some(r => r.sel));
    check('5e Delete removes it too', b.value === '127.0.0.1:' && b.end === 10, b);
    type(host.slice(10, 11));
    await barUntil(x => x.value === host && x.rows[0]?.sel);
    press('Return');
    check('5e Enter opens the completed site', !!await until(() => urlOf(web) === BASE + '/', 8000), urlOf(web));
    await until(async () => !(await bar()).focused);

    // a paste never completes; nor does text with spaces
    await focusBar();
    await S(`(c => { c.value = '127.0.0'; c.setSelectionRange(7, 7); c.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true })); return true; })(document.getElementById('cmd'))`);
    b = await barUntil(x => x.rows.length > 1);
    check('5e a pasted start of a host is never completed', b.value === '127.0.0' && !b.rows.some(r => r.sel) && b.rows[0].kind === 'search', b);
    await S(`document.getElementById('cmd').select(); true`); type('127 0');
    b = await barUntil(x => x.value === '127 0' && x.rows.length);
    await sleep(200); b = await bar();
    check('5e text with spaces is never completed', b.value === '127 0' && !b.rows.some(r => r.sel) && b.rows[0].kind === 'search', b);
    await leave();

    // ============ open tabs: Switch to tab, never the active one ============
    other = tabs.create({ url: BASE + '/next?q=quokka-tab', activate: false }); await loaded(other);
    tabs.activate(web); await until(() => tabs.activeId() === web);
    await focusBar(); type('quokka');
    b = await barUntil(x => x.rows.some(r => r.kind === 'tab'));
    const ti = b.rows.findIndex(r => r.kind === 'tab');
    check('5e an open tab shows as Switch to tab', ti > 0 && b.rows[ti].sw === 'Switch to tab' && b.rows.filter(r => r.u === host + '/next?q=quokka-tab').length === 1, b.rows);
    for (let i = 0; i <= ti; i++) press('Down');
    await barUntil(x => x.rows[ti]?.sel);
    press('Return');
    check('5e Enter on it switches to that tab', !!await until(() => tabs.activeId() === other), tabs.activeId());
    await until(async () => !(await bar()).focused);
    r = await S(`dot.omni.suggest('quokka')`);
    check('5e the active tab is never offered as Switch to tab', r.ok && !r.items.some(i => i.kind === 'tab') && r.items.some(i => i.kind === 'history'), r.items);
    tabs.activate(web); await until(() => tabs.activeId() === web);

    // ============ Shift+Delete forgets a history row ============
    await focusBar(); type('zephyr');
    b = await barUntil(x => x.rows.some(r => r.u === host + '/next?q=zephyr-old'));
    const oi = b.rows.findIndex(r => r.u === host + '/next?q=zephyr-old');
    for (let i = 0; i <= oi; i++) press('Down');
    await barUntil(x => x.rows[oi]?.sel);
    press('Delete', ['shift']);
    b = await barUntil(x => !x.rows.some(r => r.u === host + '/next?q=zephyr-old'));
    check('5e Shift+Delete removes the highlighted history row and its history entry', !b.rows.some(r => r.u === host + '/next?q=zephyr-old')
      && b.value === 'zephyr' && !!await until(() => !H._entries.has('home\n' + Z + 'old')), b.rows);
    await leave();

    // ============ an empty bar: the most visited sites ============
    await S('newTab(); true');
    blank = await until(() => { const t = tabs.list().tabs.find(x => x.id === tabs.activeId()); return t && t.id !== web && t.id !== other && t.id; });
    // the new tab takes focus from the bar, then the bar takes it back, empty: wait for that list, not the one typed before
    b = await barUntil(x => x.focused && x.value === '' && x.rows.length > 0 && x.rows.every(r => r.kind === 'history'));
    check('5e focusing an empty bar shows the most visited sites, one per site', b.value === '' && b.rows.length > 0 && b.rows.length <= 8 && b.rows.every(r => r.kind === 'history')
      && new Set(b.rows.map(r => r.u.split('/')[0])).size === b.rows.length && b.rows[0].u.startsWith(host), b.rows);
    await leave();
    if (blank) { tabs.close(blank); blank = null; }
    tabs.activate(web); await until(() => tabs.activeId() === web);

    // ============ Ask mode: addresses get suggestions, sentences none ============
    await S('setAskMode(true); true');
    await focusBar(); await S(`document.getElementById('cmd').select(); true`); type('kumquat soup');
    await until(async () => (await bar()).value === 'kumquat soup'); await sleep(300);
    check('5e Ask: a sentence gets no suggestions', !await visible('#suggest'));
    await S(`document.getElementById('cmd').select(); true`); type('127.0.0.1');
    b = await barUntil(x => x.rows.length > 0);
    check('5e Ask: a typed address still gets its suggestions', b.rows.length > 0 && await visible('#suggest'), b);
    await leave();
    await S('setAskMode(false); true');

    // ============ imported history, profile isolation, speed in Electron's own V8 ============
    r = await S(`dot.omni.suggest('news')`);
    check('5e history imported from another browser completes and ranks', r.ok && r.items[0] && r.items[0].complete === true && r.items[0].url === 'https://news.test/' && r.items[0].inline === 'news.test', r.items);
    if (PB) {
      const mine = H.suggest('zephyr', { space: 'home' }).filter(i => i.kind !== 'search').map(i => i.url), theirs = [...history.of(PB).suggest('zephyr', { space: 'home' }), ...history.of(PB).suggest('quokka', { space: 'home' })].filter(i => i.kind !== 'search').map(i => i.url);
      check('5e another profile never sees these pages', mine.some(u => /zephyr/.test(u)) && !theirs.some(u => /zephyr|quokka/.test(u)), { mine, theirs, PB: PB.id });
    }
    const B = history.create({}), now = Date.now(), big = [];
    for (let i = 0; i < 50000; i++) big.push({ url: `https://site${i % 4000}.example${i % 7}.com/section/${i}/article-${i}`, title: `Article ${i} about topic ${i % 97}`, count: 1 + (i % 9), last: now - (i % 365) * 86400000 });
    B.importMany(big, 'home');
    const times = {};
    for (const q of ['e', 'site12', 'topic 42', '']) {
      const t = [];
      for (let i = 0; i < 6; i++) { const t0 = performance.now(); B.suggest(q, { space: 'home' }); t.push(performance.now() - t0); }
      times[q] = +Math.min(...t.slice(1)).toFixed(2);
    }
    B.dispose();
    check('5e 50 000 pages: each list is ready inside one frame', Object.values(times).every(ms => ms < 16), times);
  } finally {
    await S('setAskMode(false); document.activeElement.blur(); true').catch(() => {});
    await S(`dot.bookmarks.remove(${JSON.stringify(Z + 'clicked')})`).catch(() => {});
    for (const id of [other, blank]) if (id) tabs.close(id);
    if (web) tabs.close(web);
    if (emulating) { try { shell.debugger.detach(); } catch {} }
  }
};
