// Pass 5d (ARCHITECTURE.md 22): the one bar, the chat model button, the one-time key import. Fixtures, fakes and the
// throwaway profile only: the key files are written to a temp folder here, never the owner's own.
'use strict';
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
module.exports = async h => {
  const { S, shell, check, until, sleep, tabs, W, loaded, P0, mainExports, card, answerCard, BASE, esc, visible } = h;
  const keys = require('../keys'), providers = require('../providers'), settings = require('../settings-store').of(P0);
  const { dialog } = require('electron');
  const savedSearch = settings.get('search'), savedMode = providers.mode(P0), savedDialog = dialog.showOpenDialog;
  const press = key => { shell.sendInputEvent({ type: 'keyDown', keyCode: key }); shell.sendInputEvent({ type: 'keyUp', keyCode: key }); };
  const type = text => { for (const ch of text) shell.sendInputEvent({ type: 'char', keyCode: ch }); };
  const click = async (x, y) => {
    shell.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    shell.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await sleep(120);
  };
  const bar = () => S(`(c => ({ value: c.value, focused: document.activeElement === c, start: c.selectionStart, end: c.selectionEnd,
    idle: document.getElementById('term').classList.contains('url-idle'), view: document.getElementById('urlView').textContent,
    host: document.querySelector('#urlView .h')?.textContent || '', placeholder: c.placeholder, ask: askMode }))(document.getElementById('cmd'))`);
  const urlOf = id => (tabs.list().tabs.find(t => t.id === id) || {}).url;
  let web = null, set = null, chatTab = null, dir = null, emulating = false;
  const slots = ['anthropic', 'opencode', 'commandcode', 'groq', 'openrouter'].map(id => providers.slotOf(id));
  slots.push('elevenlabs');
  const savedKeys = slots.map(s => keys.get(s));
  try {
    await S('closePanel(); closeList(); setAskMode(false); document.activeElement.blur(); true');
    settings.set('search', { engine: 'custom', custom: 'https://search.test/?q=%s' });
    shell.focus();
    // the test window is never the key window, so the bar would get no focus or blur events: emulate focus, as shot.js does
    if (!shell.debugger.isAttached()) { shell.debugger.attach(); emulating = true; }
    await shell.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });

    // ============ the one bar ============
    const html = fs.readFileSync(path.join(__dirname, '..', 'shell', 'index.html'), 'utf8');
    check('5d one bar: no address field in row 1', !html.includes('id="address"') && await S(`!document.querySelector('#address') && !document.querySelector('.row1 input')`));
    web = tabs.create({ url: BASE + '/next?bar' }); await loaded(web);
    const url = BASE + '/next?bar', host = new URL(BASE).host;
    let b = await until(async () => { const x = await bar(); return x.value === url && x.idle && x; });
    check('5d idle bar shows the full URL with the host emphasised', !!b && !b.focused && b.view === url && b.host === host, b);
    const geo = await S(`(() => { const a = document.getElementById('cmd').getBoundingClientRect(), v = document.getElementById('urlView').getBoundingClientRect();
      return { dl: Math.abs(a.left - v.left), dw: Math.abs(a.width - v.width), dt: Math.abs(a.top - v.top), color: getComputedStyle(document.getElementById('cmd')).color }; })()`);
    check('5d the address is drawn exactly over the field (which keeps the value)', geo.dl <= 1 && geo.dw <= 1 && geo.dt <= 1 && geo.color === 'rgba(0, 0, 0, 0)', geo);
    set = tabs.openSettings(); await loaded(set);
    check('5d an Epoch page reads as epoch://settings', !!await until(async () => (await bar()).value === 'epoch://settings'), await bar());
    tabs.close(set); set = null;
    const homeId = (tabs.list().tabs.find(t => t.isHome) || {}).id;
    if (homeId) {
      tabs.activate(homeId);
      b = await until(async () => { const x = await bar(); return x.value === '' && x; });
      check('5d the start page leaves the bar empty with the search placeholder', !!b && !b.idle && /^Search or enter address · \/ for commands$/.test(b.placeholder), b);
    }
    tabs.activate(web);
    await until(async () => (await bar()).value === url);

    const modeLeft = await S(`document.getElementById('barMode').getBoundingClientRect().left`);
    const meterSaved = await S(`({spend,mode})`);
    await S(`takeUsage({today:{usd:0.0163,planUsd:0.0112},session:{usd:0.0163}});true`);
    check('W1 meter is one daily chip with a detailed native tooltip', await S(`$('#spend').textContent==='$0.02 today' && !$('#spend').hidden && $('#mode').hidden && $('#spend').title.includes('plan') && $('#spend').getAttribute('aria-label').includes('usage details')`));
    await S(`takeUsage({today:{usd:0},session:{usd:0}});true`);
    check('W1 zero spend hides the cost chip', await S(`$('#spend').hidden`));
    await S(`spend=${JSON.stringify(meterSaved.spend)};mode=${JSON.stringify(meterSaved.mode)};renderMeter();true`);
    check('W1 compact icons have 28px targets and both glyph representations', await S(`['back','forward','barMode','sidebarToggle','chat','commandButton'].every(id=>{const b=document.getElementById(id),r=b.getBoundingClientRect();return r.width>=28 && r.height>=28 && !!b.title;}) && !!document.querySelector('#g-shield .glyph-dots circle') && getComputedStyle(document.querySelector('#g-shield .glyph-stroke')).strokeWidth==='1.5px'`));
    // click: the whole URL selected; a second click: the caret where it lands
    const at = await S(`(r => ({ x: Math.round(r.left + 60), y: Math.round(r.top + r.height / 2), x2: Math.round(r.left + 12) }))(document.getElementById('cmd').getBoundingClientRect())`);
    await click(at.x, at.y);
    b = await bar();
    check('W1 focusing the address keeps the mode icon in place',await S(`document.getElementById('barMode').getBoundingClientRect().left===${modeLeft} && document.getElementById('reload').getBoundingClientRect().width===28`));
    check('5d a click into the bar selects the whole URL', b.focused && b.start === 0 && b.end === url.length && !b.idle, b);
    await sleep(400);
    await click(at.x2, at.y);
    b = await bar();
    check('5d a second click places the caret', b.focused && b.start === b.end && b.start < url.length && b.value === url, b);
    // Esc puts the address back and lets go
    await S(`document.getElementById('cmd').select(); true`); type('zzz');
    await until(async () => (await bar()).value === 'zzz');
    esc();
    b = await until(async () => { const x = await bar(); return !x.focused && x.value === url && x.idle && x; });
    check('5d Esc restores the URL and blurs', !!b, await bar());
    // blur without submitting restores it too
    await click(at.x, at.y); type('half typed');
    await until(async () => (await bar()).value === 'half typed');
    await S(`document.getElementById('cmd').blur(); true`);
    check('5d blur without submitting restores the URL', (await bar()).value === url);
    // A native view can temporarily lose activation while "/" raises its menu. The DOM field still owns the edit.
    await S("focusCmd('/'); true");
    await shell.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false });
    const away = await S("({ editing: document.activeElement === cmd, blurred: !document.hasFocus(), menu: !menu.hidden, value: cmd.value })");
    await shell.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    b = await bar();
    check('5d window deactivation keeps the slash and caret for the next key',
      away.editing && away.blurred && away.menu && away.value === '/' && b.value === '/' && b.start === 1 && b.end === 1, { away, b });
    type('vis');
    check('5d typing after reactivation continues the same command', !!await until(() => S("cmd.value === '/vis' && !menu.hidden")));
    await click(at.x, await S("innerHeight - 15"));
    check('5d a click outside the command list dismisses it and restores the address',
      !!await until(async () => (await bar()).value === url && await S('menu.hidden && document.activeElement !== cmd')), await bar());
    // type to search: the typed words replace the URL, suggestions hang below, Enter searches and the bar lets go
    await click(at.x, at.y); type('kumquat');
    check('5d typing replaces the selected URL', (await until(async () => (await bar()).value === 'kumquat')) && true);
    check('5d suggestions hang under the bar while typing', !!await until(() => visible('#suggest')) && await S(`document.getElementById('cmd').getAttribute('aria-expanded') === 'true'`));
    press('Return');
    check('5d Enter searches the words', !!await until(() => urlOf(web) === 'https://search.test/?q=kumquat', 8000), urlOf(web));
    b = await until(async () => { const x = await bar(); return x.value === 'https://search.test/?q=kumquat' && !x.focused && x; });
    check('5d after a search the bar shows the new address, idle', !!b && b.idle && b.host === 'search.test', await bar());
    await S(`epoch.nav.go(${JSON.stringify(url)})`); await until(async () => (await bar()).value === url, 8000);
    // a blocked address keeps its text and focus, so it can be fixed; the reason shows beside it
    await click(at.x, at.y); type('file://remote-host/etc/passwd'); press('Return');
    b = await until(async () => { const x = await bar(); return x.focused && x.value === 'file://remote-host/etc/passwd' && await S(`document.getElementById('echo').offsetWidth > 0`) && x; });
    const said = await S(`document.getElementById('echo').textContent`);
    check('5d a blocked address stays in the bar, focused, with the reason beside it', !!b && /^Blocked/.test(said) && urlOf(web) === url, { b, said });
    esc(); await until(async () => !(await bar()).focused);

    // "/" opens the commands from an idle bar; ⌘L selects the whole address
    await S(`document.activeElement.blur(); true`);
    shell.sendInputEvent({ type: 'keyDown', keyCode: '/' }); shell.sendInputEvent({ type: 'char', keyCode: '/' }); shell.sendInputEvent({ type: 'keyUp', keyCode: '/' });
    check('5d "/" opens the command menu from the idle bar', !!await until(async () => { const x = await bar(); return x.focused && x.value === '/' && await visible('#menu'); }), await bar());
    esc(); await until(async () => !(await bar()).focused && await S(`document.getElementById('menu').hidden`));
    check('5d Esc from the menu brings the URL back', (await bar()).value === url);
    shell.send('ui:focus', { target: 'address' });
    b = await until(async () => { const x = await bar(); return x.focused && x && x; });
    check('5d ⌘L focuses the bar with the whole URL selected', !!b && b.value === url && b.start === 0 && b.end === url.length, b);
    esc(); await until(async () => !(await bar()).focused);

    // the Ask icon: an empty "Ask Epoch…" prompt; idle, the URL stays and the icon stays accent; again: back to Search
    await S(`document.getElementById('barMode').click(); true`);
    b = await until(async () => { const x = await bar(); return x.ask && x.focused && x; });
    check('5d the Ask icon clears the bar to an empty Ask Epoch… prompt', !!b && b.value === '' && b.placeholder === 'Ask Epoch…', b);
    await S(`document.getElementById('cmd').blur(); true`);
    b = await bar();
    // a hidden test window runs no transitions, so the icon is read with its colour transition off
    const tint = await S(`(() => { const p = document.createElement('span'), i = document.getElementById('barMode'); p.style.color = 'var(--accent)'; document.body.append(p);
      i.style.transition = 'none'; const want = getComputedStyle(p).color, icon = getComputedStyle(i).color; p.remove(); i.style.transition = '';
      return { want, icon, pressed: i.getAttribute('aria-pressed') }; })()`);
    check('5d in Ask mode the idle bar still shows the URL, with the accent icon', b.ask && b.value === url && b.idle && tint.icon === tint.want && tint.pressed === 'true', { b, tint });
    await click(at.x, at.y);
    b = await bar();
    check('5d focusing in Ask mode gives an empty prompt again', b.ask && b.focused && b.value === '' && b.placeholder === 'Ask Epoch…', b);
    await S(`document.getElementById('cmd').blur(); true`);
    shell.send('ui:focus', { target: 'address' });
    b = await until(async () => { const x = await bar(); return x.focused && x; });
    check('5d ⌘L in Ask mode still selects the URL', !!b && b.ask && b.value === url && b.end === url.length, b);
    await S(`document.getElementById('barMode').click(); true`);
    b = await bar();
    check('5d the icon again returns to Search with the URL selected', !b.ask && b.focused && b.value === url && b.start === 0 && b.end === url.length, b);
    esc(); await until(async () => !(await bar()).focused);

    // ============ chat composer: one model button ============
    if (!keys.get(providers.slotOf('openrouter'))) await keys.set('sk-or-v1-e2e-' + 'r'.repeat(30), providers.slotOf('openrouter')); // a fake key: some provider is usable
    await S(`epoch.chat.open()`);
    const dockWc = () => mainExports.windowOf(P0).dock.webContents, D = js => dockWc().executeJavaScript(js, true);
    await until(() => !dockWc().isLoading() && D(`typeof openMenu === 'function' && !!S.cat`));
    await D(`loadModels().then(() => true)`);
    check('5d chat has no Free/Paid, provider select or model-id field', await D(`!document.querySelector('#modeSw') && !document.querySelector('select#provider') && !document.querySelector('#other') && !!document.querySelector('#modelBtn')`));
    const rowGeo = js => js(`(() => { const row = document.querySelector('#composer .row');
      const kids = [...row.children].filter(n => n.id !== 'modelMenu' && n.getClientRects().length && !n.classList.contains('grow'));
      const rs = kids.map(n => n.getBoundingClientRect()), mid = r => r.top + r.height / 2;
      const input = document.getElementById('input').getBoundingClientRect();
      const btn = document.querySelector('#modelBtn .mn');
      return { w: innerWidth, oneRow: rs.every(r => Math.abs(mid(r) - mid(rs[0])) < 1.5), h: Math.round(row.getBoundingClientRect().height), overflow: row.scrollWidth > row.clientWidth + 1,
        belowInput: row.getBoundingClientRect().top >= input.bottom - 1, ids: kids.map(n => n.id || n.className), label: document.getElementById('modelBtn').textContent, cut: btn.scrollWidth > btn.clientWidth, title: document.getElementById('modelBtn').title }; })()`);
    let g = await rowGeo(D);
    // round 4 (59): + on the left, the model on the right; with an empty box and no dictation (test mode) there is no action button
    check('5d side-panel composer: one row under the input, nothing wraps or overflows', g.w <= 420 && g.oneRow && g.h <= 36 && !g.overflow && g.belowInput
      && JSON.stringify(g.ids) === JSON.stringify(['addAttachment', 'modelBtn']), g);
    check('5d a long model name is cut with an ellipsis and named in full in the tooltip', !g.cut || /·/.test(g.title), g);
    // open, provider → model, by mouse
    await D(`document.getElementById('modelBtn').click(); true`);
    let m = await until(() => D(`(menu => menu.hidden ? null : { provs: [...document.querySelectorAll('#provPane li[data-k=p]')].map(li => li.dataset.id),
      focused: document.activeElement?.dataset?.k, models: document.querySelectorAll('#modelPane li[data-k=m]').length })(document.getElementById('modelMenu'))`));
    const cat = await D(`epochChat.ai.models()`);
    const favFirst = cat.providers.some(p => p.keySet && p.id !== 'custom' && p.models.some(x => x.recommended)) ? ['favourites'] : []; // §435
    check('5d the model menu lists Favourites, then only providers with a key, focused on the current one', !!m && m.focused === 'p' && m.provs.length > 0
      && JSON.stringify(m.provs) === JSON.stringify([...favFirst, ...cat.providers.filter(p => p.keySet).map(p => p.id)]), { m, keyed: cat.providers.filter(p => p.keySet).map(p => p.id) });
    const target = cat.providers.find(p => p.keySet && p.models.length > 1 && p.id !== (cat.pick || {}).provider) || cat.providers.find(p => p.keySet && p.models.length);
    if (!target) throw new Error('no provider with a key and models in the fixture catalog: ' + JSON.stringify(cat.providers.map(p => [p.id, p.keySet, p.models.length])));
    await D(`document.querySelector('#provPane li[data-id=${JSON.stringify(target.id)}]').dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); true`);
    const shownModels = await D(`[...document.querySelectorAll('#modelPane li[data-k=m]')].map(li => li.dataset.id)`);
    check('5d hovering a provider shows its models', JSON.stringify([...shownModels].sort()) === JSON.stringify(target.models.map(x => x.id).sort()), { shownModels, want: target.models.map(x => x.id) });
    const pickId = target.models.at(-1).id;
    await D(`document.querySelector('#modelPane li[data-id=${JSON.stringify(pickId)}]').click(); true`);
    m = await D(`({ hidden: document.getElementById('modelMenu').hidden, p: S.provider, m: S.model, label: document.querySelector('#modelBtn .mn').textContent, focus: document.activeElement.id })`);
    check('5d picking a model closes the menu and the button names it', m.hidden && m.p === target.id && m.m === pickId && m.label === pickId.replace(/^.*\//, '') && m.focus === 'input', m);
    check('5d the pick is remembered', !!await until(async () => { const c = await D(`epochChat.ai.models()`); return c.pick && c.pick.provider === target.id && c.pick.model === pickId; }));
    // the keyboard: ↓ opens, ↓ moves, → into the models, Enter picks, Esc closes back onto the button
    const key = k => D(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true })); true`);
    await D(`document.getElementById('modelBtn').focus(); true`); await key('ArrowDown');
    check('5d ↓ on the button opens the menu on the current provider', await until(() => D(`!document.getElementById('modelMenu').hidden && document.activeElement.dataset.id === S.provider`)));
    await key('ArrowRight');
    const onModel = await until(() => D(`document.activeElement.dataset.k === 'm' || document.activeElement.id === 'modelFilter' ? (document.activeElement.dataset.id || 'filter') : null`));
    check('5d → moves into the models (the current one, or the search box when the list is long)', !!onModel, onModel);
    if (onModel === 'filter') await key('ArrowDown'); else { await key('Home'); }
    const first = await D(`document.activeElement.dataset.id`);
    await key('Enter');
    check('5d Enter picks the focused model', !!await until(() => D(`document.getElementById('modelMenu').hidden && S.model === ${JSON.stringify(first)}`)), first);
    await D(`document.getElementById('modelBtn').focus(); true`); await key('ArrowDown'); await until(() => D(`!document.getElementById('modelMenu').hidden`));
    await key('Escape');
    check('5d Esc closes the menu and returns to the button', !!await until(() => D(`document.getElementById('modelMenu').hidden && document.activeElement.id === 'modelBtn'`)));
    // §435: F stars the focused model; Favourites lists every keyed provider's starred models; a lit star unstars
    const starred = async (prov, id) => !!(await D(`epochChat.ai.models()`)).providers.find(p => p.id === prov)?.models.find(x => x.id === id)?.recommended;
    const rowSel = (prov, id) => JSON.stringify(`#modelPane li[data-prov="${prov}"][data-id="${id}"]`);
    await D(`document.getElementById('modelBtn').click(); true`); await until(() => D(`!document.getElementById('modelMenu').hidden`));
    await D(`document.querySelector('#provPane li[data-id=${JSON.stringify(target.id)}]').dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); true`);
    const plainId = await D(`[...document.querySelectorAll('#modelPane li[data-k=m]')].find(li => li.querySelector('.star') && !li.querySelector('.star.on'))?.dataset.id || null`);
    if (!plainId) throw new Error('no unstarred model to star in ' + target.id);
    await D(`document.querySelector(${rowSel(target.id, plainId)}).focus(); true`); await key('f');
    check('5d F stars the focused model and keeps the focus on it', !!await until(() => D(`(li => !!li?.querySelector('.star.on') && document.activeElement === li && li.getAttribute('aria-description') === 'Favourite')(document.querySelector(${rowSel(target.id, plainId)}))`))
      && !!await until(() => starred(target.id, plainId)), plainId);
    await D(`document.querySelector('#provPane li[data-id="favourites"]').dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); true`);
    const favRows = await D(`[...document.querySelectorAll('#modelPane li[data-k=m]')].map(li => [li.dataset.prov, li.dataset.id, li.querySelector('.tag')?.textContent || ''])`);
    const favWant = (await D(`epochChat.ai.models()`)).providers.filter(p => p.keySet && p.id !== 'custom').flatMap(p => p.models.filter(x => x.recommended).map(x => p.id + ' ' + x.id));
    check('5d Favourites lists the starred models of every keyed provider, named by provider', favRows.some(([p, id, tag]) => p === target.id && id === plainId && tag === target.label)
      && JSON.stringify(favRows.map(([p, id]) => p + ' ' + id).sort()) === JSON.stringify(favWant.sort()), { favRows, favWant });
    await D(`document.querySelector(${rowSel(target.id, plainId)} + ' .star').click(); true`);
    check('5d a lit star unstars the model; the menu stays open and the pick unchanged', !!await until(async () => !await starred(target.id, plainId)
      && await D(`!document.querySelector(${rowSel(target.id, plainId)} + ' .star.on') && !document.getElementById('modelMenu').hidden && S.model === ${JSON.stringify(first)}`)), plainId);
    await D(`document.getElementById('modelBtn').click(); true`);
    check('5d the button closes the menu again', !!await until(() => D(`document.getElementById('modelMenu').hidden`)));
    // follows Settings › AI Free/Paid: no switch here, the catalog reloads when the setting changes
    const other = savedMode === 'free' ? 'paid' : 'free';
    providers.setMode(P0, other);
    check('5d the chat follows the Settings Free/Paid choice', !!await until(() => D(`S.cat && S.cat.mode === ${JSON.stringify(other)}`)));
    if (other === 'free') check('5d in Free mode the menu offers only free models', await D(`S.cat.providers.every(p => p.models.every(x => x.free))`));
    providers.setMode(P0, savedMode); await until(() => D(`S.cat && S.cat.mode === ${JSON.stringify(savedMode)}`));
    // no provider with a key: the button reads "Add a key" and opens Settings › AI
    await D(`S.cat = { ok: true, mode: 'free', pick: null, providers: [{ id: 'ollama', label: 'Ollama (local)', free: true, local: true, keySet: true, models: [] }] }; S.provider = ''; S.model = ''; renderPick(); true`);
    check('5d with no key the model button reads "Add a key"', await D(`document.querySelector('#modelBtn .mn').textContent === 'Add a key' && document.getElementById('modelBtn').classList.contains('nokey') && !document.getElementById('status').textContent`));
    const before = tabs.list().tabs.length;
    await D(`document.getElementById('modelBtn').click(); true`);
    const st = await until(() => { const t = tabs.list().tabs.find(x => x.internal === 'settings'); return t && t; });
    check('5d …and opens Settings › AI', !!st && await until(() => W(st.id).getURL().endsWith('#ai')) && await D(`document.getElementById('modelMenu').hidden`), { st, before });
    if (st) tabs.close(st.id);
    await D(`loadModels().then(() => true)`);
    // the full chat tab: the same one row
    chatTab = tabs.openChat(); await loaded(chatTab);
    const T = js => W(chatTab).executeJavaScript(js, true);
    await until(() => T(`typeof openMenu === 'function' && !!S.cat`));
    g = await rowGeo(T);
    check('5d chat tab composer: one compact row with the empty input', g.oneRow && g.h <= 36 && !g.overflow && await T("$('composer').getBoundingClientRect().height<=64"), g);
    tabs.close(chatTab); chatTab = null;
    tabs.activate(web);

    // ============ one-time key import ============
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-e2e-keys-'));
    const KA = 'sk-ant-e2e-' + 'a'.repeat(32), KO = 'oc-e2e-' + 'o'.repeat(32), KC = 'cc-e2e-' + 'c'.repeat(32), KG = 'gsk_e2e' + 'g'.repeat(32);
    const KE = 'synthetic-elevenlabs-import-fixture';
    const values = [KA, KO, KC, KG, KE];
    const good = path.join(dir, 'fixture.env'), groq = path.join(dir, 'groq.env'), big = path.join(dir, 'big.env'), junk = path.join(dir, 'junk.env'), none = path.join(dir, 'none.env');
    fs.writeFileSync(good, `# fixture\nANTHROPIC_API_KEY=${KA}\nexport OPENCODE_API_KEY="${KO}"\nCOMMANDCODE_API_KEY='${KC}'\nXI_API_KEY=${KE}\nNOT_OURS=${'z'.repeat(40)}\n`);
    fs.writeFileSync(groq, `GROQ_API_KEY=${KG}\n`);
    fs.writeFileSync(big, `ANTHROPIC_API_KEY=${KA}\n` + '#'.repeat(70 * 1024));
    fs.writeFileSync(junk, JSON.stringify({ ANTHROPIC_API_KEY: KA }));
    fs.writeFileSync(none, 'PATH=/usr/bin\nHOME=/tmp\n');
    const goodBytes = fs.readFileSync(good);
    // everything the import could leak through: main's stdout/stderr, the bar's and the pages' consoles, IPC results, prompt payloads
    const out = [], realOut = process.stdout.write, realErr = process.stderr.write;
    const tap = on => { if (on) { process.stdout.write = (s, ...a) => (out.push(String(s)), realOut.call(process.stdout, s, ...a)); process.stderr.write = (s, ...a) => (out.push(String(s)), realErr.call(process.stderr, s, ...a)); }
      else { process.stdout.write = realOut; process.stderr.write = realErr; } };
    const consoleLog = []; const onConsole = (e, ...a) => consoleLog.push(JSON.stringify([e && e.message, ...a]));
    shell.on('console-message', onConsole);
    await S(`window.__keyAsks = []; epoch.on('prompt:ask', p => __keyAsks.push(JSON.stringify(p))); true`);
    set = tabs.openSettings(); await loaded(set);
    const SW = W(set); SW.on('console-message', onConsole);
    await SW.executeJavaScript(`openSettingsSection('ai'); true`);
    await until(() => SW.executeJavaScript(`!!document.getElementById('importKeys')`));
    check('5d Settings › AI has an "Import keys from a file…" button', await SW.executeJavaScript(`document.getElementById('importKeys').textContent === 'Import keys from a file…'`));
    let picked = [];
    dialog.showOpenDialog = async (_w, o) => { picked.push(o && o.properties); return { canceled: false, filePaths: [good] }; };
    // 1. cancel: nothing is saved
    tap(true);
    let pending = SW.executeJavaScript(`epochInternal.keys.importFile()`);
    let c = await until(() => card());
    tap(false);
    check('5d the import card names only the providers, never a value', !!c && /Import keys for Anthropic, OpenCode, Command Code and ElevenLabs\? They are encrypted with your Mac's keychain/.test(c.text)
      && c.origin === 'fixture.env' && c.choices.some(x => x.startsWith('import:Import')) && c.choices.some(x => x.startsWith('cancel:Cancel')) && !values.some(v => c.text.includes(v)), c);
    check('5d the native picker chose the file (the page sends no path)', picked.length === 1 && Array.isArray(picked[0]) && picked[0].includes('openFile'));
    const before1 = slots.map(s => keys.get(s));
    tap(true); await answerCard('cancel'); let r = await pending; tap(false);
    check('5d Cancel imports nothing', r.ok === false && r.error === 'cancelled' && JSON.stringify(slots.map(s => keys.get(s))) === JSON.stringify(before1), r);
    // 2. import, from the page's own button: saved like typed keys (shared), the model lists refresh, a short confirmation, the file untouched
    const changed = []; const offChange = keys.onChange((slot, isSet, P) => changed.push([slot, isSet, P ? P.id : null]));
    tap(true);
    await SW.executeJavaScript(`document.getElementById('importKeys').click(); true`);
    c = await until(() => card());
    const waiting = await SW.executeJavaScript(`document.getElementById('st-prov').textContent`);
    await answerCard('import');
    await until(() => keys.get(providers.slotOf('commandcode')) === KC && SW.executeJavaScript(`!document.getElementById('importKeys').disabled`));
    tap(false); offChange();
    check('5d Import saves the keys for those providers', keys.get(providers.slotOf('anthropic')) === KA && keys.get(providers.slotOf('opencode')) === KO
      && keys.get(providers.slotOf('commandcode')) === KC && /confirm in the bar/.test(waiting), { waiting });
    check('5d …the same way as typing them (shared by every profile, the change hook fires per slot)', changed.length === 4 && changed.every(x => x[1] === true && x[2] === null)
      && ['anthropic', 'opencode', 'commandcode'].every(id => keys.scopeOf(providers.slotOf(id), P0) === 'shared'), changed);
    check('5d the settings page confirms it in its own words', !!await until(() => SW.executeJavaScript(`/^✓ Keys saved for Anthropic, OpenCode, Command Code and ElevenLabs/.test(document.getElementById('st-prov').textContent)`)),
      await SW.executeJavaScript(`document.getElementById('st-prov').textContent`));
    check('5d ElevenLabs uses its existing slot', keys.get('elevenlabs', P0) === KE);
    await SW.executeJavaScript("openSettingsSection('visualizer'); true");
    check('5d Visualizer shows the imported key status with an empty field', !!await until(() => SW.executeJavaScript(`(() => {
      const field = document.querySelector('#visualizer-elevenlabs-key');
      return field?.placeholder === 'Key saved' && field.value === '';
    })()`)));
    await SW.executeJavaScript("openSettingsSection('ai'); true");
    check('5d the chat picker sees the new keys', !!await until(() => D(`S.cat.providers.some(p => p.id === 'commandcode' && p.keySet)`)));
    check('5d the keys file is left untouched', fs.readFileSync(good).equals(goodBytes));
    // 3. refusals: too big, not a keys file, nothing we know; none of them shows a card or a value
    for (const [file, name, want] of [[big, 'over 64 KB', /64 KB/], [junk, 'not .env', /not in \.env format/], [none, 'no known names', /no known API keys/]]) {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      tap(true); r = await SW.executeJavaScript(`epochInternal.keys.importFile()`); tap(false);
      check(`5d a file that is ${name} is refused without a card`, r.ok === false && want.test(r.message || '') && !await visible('#prompt') && !values.some(v => JSON.stringify(r).includes(v)), r);
    }
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    r = await SW.executeJavaScript(`epochInternal.keys.importFile()`);
    check('5d closing the picker does nothing', r.ok === false && r.error === 'cancelled', r);
    const pageText = await SW.executeJavaScript(`document.documentElement.outerHTML + [...document.querySelectorAll('input')].map(i => i.value).join('|')`);
    check('5d the settings page never holds a value', !values.some(v => pageText.includes(v)));
    // 4. the launch flag, through the running app's second-instance forwarding: the same card, then one short card
    check('5d --import-keys reads the path after the flag, also reordered or as =path', mainExports.importArg(['/a/Epoch', '--import-keys', 'k.env'], '/tmp/x') === path.join('/tmp/x', 'k.env')
      && mainExports.importArg(['/a/Epoch', '--import-keys', '--allow-file-access-from-files', '.', '/abs/k.env']) === '/abs/k.env'
      && mainExports.importArg(['/a/Epoch', '--import-keys=~/dot-fixture-never-read.env']) === path.join(os.homedir(), 'dot-fixture-never-read.env')
      && mainExports.importArg(['/a/Epoch', '--import-keys']) === '' && mainExports.importArg(['/a/Epoch']) === null);
    tap(true);
    require('electron').app.emit('second-instance', {}, [process.execPath, '--profile=' + P0.id, '--import-keys', 'groq.env'], dir);
    c = await until(() => card(), 8000);
    check('5d a second launch with --import-keys asks in the bar first', !!c && /Import keys for Groq\?/.test(c.text) && c.origin === 'groq.env', c);
    await answerCard('import');
    c = await until(async () => { const x = await card(); return x && /Keys saved for Groq/.test(x.text) && x; });
    check('5d …then says what it did', !!c && /the file was left as it was/.test(c.text) && keys.get(providers.slotOf('groq')) === KG, c);
    await answerCard('ok');
    r = await mainExports.importKeys(P0, big);
    c = await until(() => card());
    check('5d a refused flag import says why in one card', r.ok === false && !!c && /Keys not imported · that file is over 64 KB/.test(c.text), c);
    await answerCard('ok');
    tap(false);
    await until(async () => !await card());
    const asks = await S(`__keyAsks.join('\\n')`);
    const leaked = values.filter(v => out.join('').includes(v) || consoleLog.join('').includes(v) || asks.includes(v));
    check('5d no key value in logs, consoles, card payloads or IPC results', leaked.length === 0 && asks.length > 0, { leaked: leaked.length, asks: asks.length });
    const plain = [];
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile() && fs.statSync(p).size < 4e6) { const t = fs.readFileSync(p); if (values.some(v => t.includes(v))) plain.push(path.relative(h.app.getPath('userData'), p)); } } };
    try { walk(h.app.getPath('userData')); } catch {}
    check('5d no file in Epoch\'s data holds a key in plain text', plain.length === 0, plain);
    shell.removeListener('console-message', onConsole);
  } finally {
    dialog.showOpenDialog = savedDialog;
    try { await shell.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false }); if (emulating) shell.debugger.detach(); } catch {}
    settings.set('search', savedSearch);
    providers.setMode(P0, savedMode);
    for (const [i, s] of slots.entries()) { try { if (savedKeys[i]) await keys.set(savedKeys[i], s); else await keys.clear(s); } catch {} }
    for (const p of [...mainExports.windowOf(P0).prompts.values()]) if (p.ask.kind === 'key') p.finish(p.ask.safe);
    if (set) tabs.close(set);
    if (chatTab) tabs.close(chatTab);
    if (web) tabs.close(web);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    await S(`setAskMode(false); document.activeElement.blur(); true`).catch(() => {});
  }
};
