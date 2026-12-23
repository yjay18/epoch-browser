// The tab pass (ARCHITECTURE.md 27): drag to reorder (the top row and the rail), groups, pinned tabs, tab search, the tab
// and group menus and their actions, mute, Move to new window, split view, incognito, profile isolation and the agent's
// tab commands. It runs in a profile of its own, so the first profile's session checks at the end of e2e.js stay as they
// are. Local fixtures only, every window hidden, menus recorded (never shown), and no sound: a tab is muted before it
// plays a near-silent tone. quitProbe is a child run (e2e.js --tabs-quit-probe) that sets up two windows and quits.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const PAGE = (title, body = '') => `<!doctype html><title>${title}</title><body style="margin:0;font:14px sans-serif"><h1>${title}</h1>${body}`;
// a playing canvas-stream video (no media files): picture in picture needs one
const VIDEO = `<video id=v autoplay muted playsinline width=640 height=360></video><script>
const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d'); let n = 0;
setInterval(() => { g.fillStyle = 'hsl(' + (n++ % 360) + ',80%,50%)'; g.fillRect(0, 0, 320, 180); }, 40);
v.srcObject = c.captureStream(25); v.play().catch(() => {});</script>`;
// Chromium's audio state for real, never heard: the caller mutes the tab first; window.__stop() ends the tone
const TONE = `(() => { const x = new AudioContext(), o = x.createOscillator(), g = x.createGain(); g.gain.value = 0.0005;
  o.connect(g).connect(x.destination); o.start(); window.__stop = () => { o.stop(); return x.close().then(() => true); }; return true; })()`;

function fixture() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), t = u.searchParams.get('t') || u.pathname.slice(1) || 'Page';
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(PAGE(t.replace(/[<&]/g, ''), u.pathname === '/video' ? VIDEO : ''));
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}
const labels = items => items.map(i => (i.type === 'separator' ? '-' : i.label));

module.exports = async h => {
  const { S, check, until, sleep, P0, mainExports, invoke, child } = h;
  const profiles = require('../profiles'), split = require('../split'), tabActions = require('../tab-actions');
  const plugins = require('../plugins'), skills = require('../skills'), incognito = require('../incognito'), pip = require('../pip');
  const takeover = require('../takeover'), host = require('../plugin-host'), userData = h.userData;
  const server = await fixture(), port = server.address().port, at = (host, p) => `http://${host}:${port}${p}`;
  const last0 = profiles.lastUsed();
  let r = await S(`epoch.profiles.create({ name: 'Tabs' })`);
  const PT = r && r.ok && profiles.get(r.id), WT = PT && await until(() => mainExports.windowOf(PT));
  check('the tab pass checks run in a profile of their own, in a hidden window', !!WT && !WT.win.isVisible(), r);
  if (!WT) { server.close(); return; }
  plugins.of(PT).configure({ background: 'road', transitions: { default: 'fade', random: [], pairs: {} } }); // a light start page
  require('../home-themes').configure(PT, { theme: 'city' });
  const bar = WT.shellView.webContents, T = js => bar.executeJavaScript(js, true), m = WT.tabs;
  const consoleErr = []; bar.on('console-message', e => { if (/error|refused|violat/i.test(e.message || '')) consoleErr.push(e.message); });
  await WT.shellReady;
  const ids = (mm = m) => mm.list().tabs.filter(t => !t.homeItem).map(t => t.id), st = (id, mm = m) => mm.list().tabs.find(t => t.id === id);
  const wcLoaded = (id, mm = m) => until(() => { const w = mm.wcOf(id); return !!w && !w.isLoading() && w.getURL(); }, 10000);
  const open = async (p, title, { host = '127.0.0.1', mm = m } = {}) => {
    const id = mm.create({ url: at(host, p + (p.includes('?') ? '&' : '?') + 't=' + encodeURIComponent(title)), activate: false });
    await wcLoaded(id, mm); return id;
  };
  // the strip as the bar draws it: a group's label ("g<id>") before its tabs, a hidden (collapsed) tab as "-<id>"
  const domOf = wc => wc.executeJavaScript(`[...document.querySelector('#tabs').children].filter(n => !n.classList.contains('leaving')).map(n => n.classList.contains('glabel') ? 'g' + n.dataset.group : (n.hidden ? '-' : '') + n.dataset.id).join(' ')`, true);
  const want = (mm = m) => { const l = mm.list(), gs = new Map(l.groups.map(g => [g.id, g])), out = []; let lastG = null;
    for (const t of l.tabs) { const g = t.group != null ? gs.get(t.group) : null; if (g && lastG !== g.id) out.push('g' + g.id); lastG = g ? g.id : null; out.push((g && g.collapsed || t.homeItem ? '-' : '') + t.id); }   // §160: the fixed Home keeps a hidden node
    return out.join(' '); };
  const drawn = async (wc = bar, mm = m) => !!await until(async () => (await domOf(wc)) === want(mm) && await wc.executeJavaScript(`!document.getAnimations().some(a => a.playState === 'running' && a.effect?.target?.closest?.('#tabs') && a.effect.getTiming().iterations !== Infinity)`), 5000);
  const rect = (wc, sel) => wc.executeJavaScript(`(r => r && r.width ? { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 } : null)(document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect())`, true);
  const spaceSwitcher = (js = T) => js(`(() => { const b = document.getElementById('space'), s = getComputedStyle(b); return b.tagName === 'BUTTON' && b.title === 'Space · click to switch' && b.getAttribute('aria-haspopup') === 'listbox' && !!b.querySelector('use[href="#g-spaces"]') && !b.querySelector('span') && !!document.getElementById('spaceHome').textContent && s.borderTopWidth === '0px' && s.borderRadius === '0px' && s.backgroundColor === 'rgba(0, 0, 0, 0)' && b.getBoundingClientRect().width > 0; })()`);
  const settle = wc => until(() => wc.executeJavaScript(`(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).forEach(a => a.finish()), !document.querySelector('#tabs').classList.contains('sorting') && !document.querySelector('.tab:not(.leaving).dragging'))`, true), 3000);
  // a real pointer drag (input events into the bar or rail view): a hidden window delivers the moves as the button goes up
  const drag = async (wc, from, to, { steps = 8, esc = false } = {}) => {
    const ev = (type, p, extra) => wc.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), button: 'left', ...extra });
    await settle(wc);
    ev('mouseDown', from, { clickCount: 1 }); await sleep(30);
    for (let k = 1; k <= steps; k++) { ev('mouseMove', { x: from.x + (to.x - from.x) * k / steps, y: from.y + (to.y - from.y) * k / steps }, { modifiers: ['leftbuttondown'] }); await sleep(25); }
    if (esc) { wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' }); await sleep(80); }
    ev('mouseUp', to, { clickCount: 1 }); await sleep(250);
    await settle(wc);
  };
  const click = async (wc, p) => { for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), button: 'left', clickCount: 1 }); await sleep(150); };
  const key = (wc, keyCode) => { wc.sendInputEvent({ type: 'keyDown', keyCode }); wc.sendInputEvent({ type: 'keyUp', keyCode }); };
  const type = (wc, text) => { for (const ch of text) wc.sendInputEvent({ type: 'char', keyCode: ch }); };
  const tabMenu = async (id, X = T) => { const res = await X(`epoch.tabs.menu(${id})`); return res && res.ok ? split._lastMenu() : null; };
  const groupMenu = async (gid, X = T) => { const res = await X(`epoch.groups.menu(${gid})`); return res && res.ok ? tabActions._lastMenu() : null; };
  const item = (menu, label) => (menu || []).find(i => i.label === label);
  const fileHas = (file, s) => { try { return fs.readFileSync(file, 'utf8').includes(s); } catch { return false; } };
  const sessionFile = path.join(PT.dir, 'session.json');
  const extraWindows = [];
  try {
    const H = await open('/ordering-fixture', 'Ordering fixture');
    const A = await open('/a', 'Alpha'), B = await open('/b', 'Bravo'), C = await open('/c', 'Charlie'), D = await open('/d', 'Delta'), E = await open('/e', 'Echo');
    check('new tabs go to the end of the strip, ungrouped and unpinned', JSON.stringify(ids()) === JSON.stringify([H, A, B, C, D, E]) && m.list().groups.length === 0
      && ids().every(id => !st(id).pinned && st(id).group == null), m.list().tabs.map(t => t.title));

    // ================= the tab menu (27.7) and pinned tabs =================
    let menu = await tabMenu(A);
    check('a web tab\'s menu: reload, add to sidebar, install as app, duplicate, snooze, pin, mute, captions, notes, groups, split, move, close (in that order)', JSON.stringify(labels(menu || [])) === JSON.stringify(['Reload', 'Add to sidebar…', 'Install as app…', 'Duplicate', 'Snooze', 'Pin tab', 'Mute tab', '-', 'Live captions', 'Take meeting notes', '-',
      'Add to new group', '-', 'Split with…', '-', 'Move left', 'Move right', 'Move to new window', '-', 'Close tab', 'Close other tabs', 'Close tabs to the right']), labels(menu || []));
    check('its labels are plain text and Move left / right follow the strip', (menu || []).every(i => i.type === 'separator' || (typeof i.label === 'string' && !/[<>]/.test(i.label)))
      && item(menu, 'Move left').enabled === true && item(menu, 'Move right').enabled === true && item(menu, 'Close tabs to the right').enabled === true);
    item(menu, 'Pin tab').click();
    check('Pin tab puts the tab first, pinned', !!await until(() => st(A).pinned === true && ids()[0] === A) && await drawn());
    const pinLook = await T(`(n => ({ w: n.getBoundingClientRect().width, title: getComputedStyle(n.querySelector('.t')).display, x: getComputedStyle(n.querySelector('.x')).display, tip: n.title }))(document.querySelector('#tabs .tab:not(.leaving).pinned:not(.home-item)'))`);
    check('a pinned tab is a compact icon at the start: no title text and no ×, the title in its tooltip', pinLook.w <= 40 && pinLook.title === 'none' && pinLook.x === 'none' && /^Alpha/.test(pinLook.tip), pinLook);
    menu = await tabMenu(A);
    check('a pinned tab\'s menu says Unpin tab and offers no group items', !!item(menu, 'Unpin tab') && !item(menu, 'Add to new group') && !item(menu, 'Add to group'), labels(menu || []));
    // a click on an item of a tab that has gone does nothing
    const gone = await open('/gone', 'Gone'), stale = await tabMenu(gone); m.close(gone);
    const before = JSON.stringify(m.list().tabs.map(t => [t.id, !!t.pinned]));
    let threw = null; try { item(stale, 'Pin tab').click(); item(stale, 'Duplicate').click(); item(stale, 'Close other tabs').click(); } catch (e) { threw = e.message; }
    await sleep(200);
    check('menu clicks for a tab that has gone do nothing', threw === null && JSON.stringify(m.list().tabs.map(t => [t.id, !!t.pinned])) === before, threw);

    // ================= groups from the menu, rename in the label =================
    menu = await tabMenu(B);
    item(menu, 'Add to new group').click();
    const G1 = await until(() => st(B).group);
    const input = await until(() => T(`(i => i && document.activeElement === i ? { v: i.value, max: i.maxLength } : null)(document.querySelector('.glabel[data-group="${G1}"] input'))`));
    check('Add to new group makes an unnamed group of the first free colour and opens its name field', !!G1 && !!input && input.v === '' && input.max === 40
      && JSON.stringify(m.groupOf(G1) && [m.groupOf(G1).name, m.groupOf(G1).color, m.groupOf(G1).tabs]) === JSON.stringify(['', '#ff6a2b', [B]]), { input, g: m.groupOf(G1) });
    type(bar, 'Read'); key(bar, 'Return');
    check('typing a name and Enter renames the group', !!await until(() => m.groupOf(G1).name === 'Read')
      && !!await until(() => T(`!document.querySelector('.glabel input') && document.querySelector('.glabel[data-group="${G1}"] .gn').textContent === 'Read'`)), m.groupOf(G1));
    const lab = await T(`(n => ({ exp: n.getAttribute('aria-expanded'), role: n.getAttribute('role'), gc: n.style.getPropertyValue('--gc'), band: document.querySelector('.tab:not(.leaving)[data-id="${B}"]').style.getPropertyValue('--gc') }))(document.querySelector('.glabel[data-group="${G1}"]'))`);
    check('the label sits before its tabs, expanded, in the group colour; its tabs carry the colour', await drawn() && lab.exp === 'true' && lab.role === 'button' && lab.gc === '#ff6a2b' && lab.band === '#ff6a2b', lab);
    const groupPaint = await T(`(() => { const label = document.querySelector('.glabel[data-group="${G1}"]'), tab = document.querySelector('.tab:not(.leaving)[data-id="${B}"]'), tint = getComputedStyle(tab, '::before'), band = getComputedStyle(tab, '::after'); return { fill: getComputedStyle(label).backgroundColor, ink: getComputedStyle(label).color, height: label.offsetHeight, tint: tint.content, divider: tint.width, border: getComputedStyle(label).borderTopWidth, band: band.height }; })()`);
    check('the space switcher uses a glyph and plain text, distinct from a group', await spaceSwitcher());
    await T(`document.getElementById('space').focus(); true`);
    for (const type of ['keyDown', 'char', 'keyUp']) bar.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Return' }); // a real Enter: a button activates on its char
    check('the space switcher opens with the keyboard', !!await until(() => T(`document.getElementById('space').getAttribute('aria-expanded') === 'true'`)));
    key(bar, 'Escape');
    check('open group labels match tabs; normal surfaces have a thin joined line', groupPaint.fill === 'rgba(0, 0, 0, 0)' && groupPaint.ink !== 'rgb(9, 9, 10)' && groupPaint.height === 32 && groupPaint.border === '1px' && (groupPaint.tint === 'none' || groupPaint.divider === '1px') && groupPaint.band === '2px', groupPaint);

    menu = await tabMenu(C);
    const sub = item(menu, 'Add to group');
    check('Add to group lists the space\'s other groups by name', !!sub && JSON.stringify(sub.submenu.map(i => i.label)) === '["Read"]', labels(menu || []));
    sub.submenu[0].click();
    check('Add to group puts the tab at the group\'s end', !!await until(() => JSON.stringify(m.groupOf(G1).tabs) === JSON.stringify([B, C])) && await drawn());
    menu = await tabMenu(C);
    check('a grouped tab\'s menu offers Remove from group', !!item(menu, 'Remove from group') && !item(menu, 'Add to group'), labels(menu || []));
    // Esc in the name field keeps the old name; a bad colour or name from the bar is refused
    menu = await groupMenu(G1); item(menu, 'Rename…').click();
    await until(() => T(`document.activeElement === document.querySelector('.glabel[data-group="${G1}"] input')`));
    type(bar, 'zzz'); key(bar, 'Escape');
    check('Esc in the name field keeps the old name', !!await until(() => T(`!document.querySelector('.glabel input')`)) && m.groupOf(G1).name === 'Read');
    const bads = await Promise.all([{ group: G1, color: '#123456' }, { group: G1, name: 'a\u0007b' }, { group: G1, collapsed: 'yes' }, { group: 9999, name: 'x' }, { group: G1, name: 'sk-ant-' + 'a'.repeat(30) }].map(p => invoke('groups:update', bar, p)));
    check('groups:update refuses colours outside the palette, control characters, bad flags, unknown groups and pasted keys', bads.map(x => x.error).join() === 'bad-input,bad-input,bad-input,not-found,key-in-text'
      && m.groupOf(G1).name === 'Read' && m.groupOf(G1).color === '#ff6a2b', bads);

    // ================= drag to reorder in the top row (27.5): real pointer input =================
    const rt = async id => rect(bar, `.tab:not(.leaving)[data-id="${id}"]`), rl = async gid => rect(bar, `.glabel[data-group="${gid}"]`);
    // strip: [A*] H [Read: B C] D E
    let a1 = await rt(E), b1 = await rt(B), c1 = await rt(C);
    await drag(bar, { x: a1.cx, y: a1.cy }, { x: (b1.cx + c1.cx) / 2, y: a1.cy });
    check('dragging a tab into a group\'s span joins it at that gap', !!await until(() => JSON.stringify(m.groupOf(G1).tabs) === JSON.stringify([B, E, C])) && st(E).group === G1 && await drawn(), { strip: ids(), g: m.groupOf(G1) });
    c1 = await rt(C);
    await drag(bar, { x: c1.cx, y: c1.cy }, { x: c1.cx + c1.w * 0.75, y: c1.cy });
    check('the group\'s edge tab dragged outward leaves the group in place', !!await until(() => st(C).group == null) && JSON.stringify(ids()) === JSON.stringify([A, H, B, E, C, D]) && await drawn(), { strip: ids(), g: m.groupOf(G1) });
    a1 = await rt(D); const h1 = await rt(H), p1 = await rt(A);
    await drag(bar, { x: a1.cx, y: a1.cy }, { x: p1.x + 2, y: a1.cy }, { steps: 14 });
    check('a tab dragged over the pinned tabs lands first after them', !!await until(() => JSON.stringify(ids()) === JSON.stringify([A, D, H, B, E, C])) && !st(D).pinned && await drawn(), ids());
    a1 = await rt(C); const d1 = await rt(D);
    await drag(bar, { x: a1.cx, y: a1.cy }, { x: d1.cx, y: a1.cy }, { steps: 10, esc: true });
    check('Esc during a drag cancels it: nothing moves', JSON.stringify(ids()) === JSON.stringify([A, D, H, B, E, C]) && await drawn(), ids());
    let g1 = await rl(G1); const cEnd = await rt(C);
    await drag(bar, { x: g1.cx, y: g1.cy }, { x: cEnd.x + cEnd.w - 3, y: g1.cy }, { steps: 12 });
    check('dragging a group\'s label moves the whole group, its order kept', !!await until(() => JSON.stringify(ids()) === JSON.stringify([A, D, H, C, B, E])) && JSON.stringify(m.groupOf(G1).tabs) === JSON.stringify([B, E]) && await drawn(), ids());
    r = await T(`epoch.tabs.act('pin', { id: ${D} })`);
    check('/pin\'s op pins a second tab at the end of the pinned zone', r.ok && !!await until(() => JSON.stringify(ids()) === JSON.stringify([A, D, H, C, B, E])) && st(D).pinned === true, r);
    const pa = await rt(A), pd = await rt(D);
    await drag(bar, { x: pa.cx, y: pa.cy }, { x: pd.x + pd.w * 0.8, y: pa.cy });
    check('pinned tabs reorder among themselves', !!await until(() => JSON.stringify(ids()) === JSON.stringify([D, A, H, C, B, E])) && st(A).pinned && st(D).pinned && await drawn(), ids());
    const hB = await rt(H), pA = await rt(A);
    await drag(bar, { x: hB.cx, y: hB.cy }, { x: pA.cx, y: hB.cy }, { steps: 10 });
    check('an unpinned tab never lands among the pinned ones by dragging', !!await until(() => !st(H).pinned) && ids().indexOf(H) >= 2 && await drawn(), ids());
    check('nothing in the strip is draggable (pointer events only)', await T(`!document.querySelector('[draggable="true"]')`));
    // keyboard alternative: the menu's Move left / Move right
    menu = await tabMenu(C); item(menu, 'Move right').click();
    check('Move right from the menu: next to an expanded group, the tab joins it as its edge tab', !!await until(() => st(C).group === G1) && JSON.stringify(m.groupOf(G1).tabs) === JSON.stringify([C, B, E]), { strip: ids(), g: m.groupOf(G1) });
    menu = await tabMenu(C); item(menu, 'Move left').click();
    check('Move left leaves it again, in place', !!await until(() => st(C).group == null) && JSON.stringify(ids()) === JSON.stringify([D, A, H, C, B, E]), ids());
    menu = await tabMenu(D);
    check('the first pinned tab cannot move left; pins never cross the boundary', item(menu, 'Move left').enabled === false && item(menu, 'Move right').enabled === true);

    // ================= collapse and expand =================
    m.activate(B);
    g1 = await rl(G1); await click(bar, { x: g1.cx, y: g1.cy });
    check('a click on the label collapses the group', !!await until(() => m.groupOf(G1).collapsed === true) && await drawn()
      && await T(`(n => n.getAttribute('aria-expanded') === 'false' && n.querySelector('.gc').textContent === '2')(document.querySelector('.glabel[data-group="${G1}"]'))`), m.groupOf(G1));
    check('collapsing the active tab\'s group shows the nearest tab outside it', m.activeId() === C, m.activeId());
    g1 = await rl(G1); await click(bar, { x: g1.cx, y: g1.cy });
    check('a second click expands it', !!await until(() => m.groupOf(G1).collapsed === false) && await drawn());
    r = await invoke('groups:update', bar, { group: G1, collapsed: true });
    check('groups:update collapses too, and the bar follows', r.ok && r.group.collapsed === true && await drawn(), r);
    const Fx = await open('/foxtrot', 'Foxtrot');
    const f1 = await rt(Fx); g1 = await rl(G1);
    await drag(bar, { x: f1.cx, y: f1.cy }, { x: g1.cx, y: g1.cy }, { steps: 12 });
    check('a tab dropped onto a collapsed group\'s label joins it, at its end', !!await until(() => st(Fx).group === G1) && JSON.stringify(m.groupOf(G1).tabs) === JSON.stringify([B, E, Fx]) && await drawn(), { strip: ids(), g: m.groupOf(G1) });

    // ================= tab search (27.8), across two spaces =================
    r = await invoke('spaces:create', bar, { name: 'Reading' });
    const SP = r && r.space;
    await until(() => m.currentSpace() === SP);
    const N = await open('/notes', 'Notes about lighthouses');
    // a space switch plays the start page's transition, which takes Esc and the focus until it ends (by itself in the app)
    const noTransition = () => until(() => { host.endTransition(PT); return !host.transitions.has(PT.id); });
    m.activate(N); m.setSpace('home'); await until(() => m.currentSpace() === 'home'); await noTransition();
    r = await T(`epoch.tabs.all()`);
    const all1 = r.ok ? r.tabs.length : -1, here = r.ok ? r.tabs.filter(t => t.space === 'home' && !m.list().tabs.find(x => x.id === t.id)?.homeItem).map(t => t.id) : [];
    check('tabs:all: every tab of this window, the current space first in strip order, then the other space', r.ok && JSON.stringify(here) === JSON.stringify(ids())
      && r.tabs.slice(here.length).some(t => t.id === N && t.space === SP && t.spaceLabel === 'Reading' && t.current === false)
      && r.tabs.find(t => t.id === B).group.name === 'Read' && r.tabs.find(t => t.id === A).pinned === true, r.ok ? r.tabs.map(t => [t.id, t.space]) : r);
    r = await T(`run('/tabs')`);
    check('/tabs opens the list with its field focused', r && r.ok && !!await until(() => T(`!document.getElementById('tabSearch').hidden && document.activeElement.id === 'tabQuery' && document.querySelectorAll('#tabResults li[data-id]').length === ${all1}`)));
    check('349 opening tab search starts at the active tab', await T(`tabResults.querySelector('[aria-selected=true]')?.dataset.id==='${m.activeId()}'`));
    type(bar, 'lighthouse');
    check('typing filters as you go: the other space\'s tab, with its space label', !!await until(() => T(`(l => l.length === 1 && l[0].dataset.id === '${N}' && l[0].querySelector('.sp')?.textContent === 'Reading')(document.querySelectorAll('#tabResults li[data-id]'))`)));
    key(bar, 'Return');
    check('Enter switches to that tab, in its space', !!await until(() => m.currentSpace() === SP && m.activeId() === N) && await T(`document.getElementById('tabSearch').hidden`));
    await noTransition();
    await T(`run('/tabs bravo')`);
    check('/tabs <words> opens with them typed: a tab of a collapsed group in another space', !!await until(() => T(`document.getElementById('tabQuery').value === 'bravo' && (l => l.length === 1 && l[0].dataset.id === '${B}' && l[0].querySelector('.g')?.textContent === 'Read')(document.querySelectorAll('#tabResults li[data-id]'))`)));
    key(bar, 'Return');
    check('picking it switches space and expands its group', !!await until(() => m.currentSpace() === 'home' && m.activeId() === B && m.groupOf(G1).collapsed === false) && await drawn(), { space: m.currentSpace(), active: m.activeId(), g: m.groupOf(G1) });
    await noTransition();
    await T(`run('/tabs read')`);
    check('the group name matches too', !!await until(() => T(`[...document.querySelectorAll('#tabResults li[data-id]')].map(l => +l.dataset.id).join() === ${JSON.stringify([B, E, Fx].join())}`)));
    type(bar, ' zzz');
    check('nothing matches: one muted row', !!await until(() => T(`(l => l.length === 1 && !l[0].dataset.id && l[0].textContent === 'No matching tabs')(document.querySelectorAll('#tabResults li'))`)));
    key(bar, 'Escape');
    check('Esc closes it', !!await until(() => T(`document.getElementById('tabSearch').hidden`)));
    const btn = await rect(bar, '#tabSearchBtn'), plus = await rect(bar, '#newtab');
    await click(bar, { x: btn.cx, y: btn.cy });
    check('the button after + opens it too', !!btn && !!plus && btn.x > plus.x && !!await until(() => T(`!document.getElementById('tabSearch').hidden`)));
    key(bar, 'Escape'); await until(() => T(`document.getElementById('tabSearch').hidden`));
    const switchRows = await T(`epoch.omni.suggest('echo')`);
    check('the bar\'s Switch to tab suggestions stay', !!switchRows && switchRows.ok && switchRows.items.some(i => i.kind === 'tab' && i.tabId === E), switchRows);

    // ================= mute: Chromium's audio state (never heard), the speaker, the menu =================
    const V = await open('/video', 'Tone and video');
    r = await T(`epoch.tabs.act('mute', { id: ${V} })`);
    check('mute (before any sound) answers muted', r.ok && r.muted === true && !!await until(() => st(V).muted === true), r);
    await m.wcOf(V).executeJavaScript(TONE, true);
    check('a muted tab playing sound reports both audible and muted', !!await until(() => st(V).audible === true && st(V).muted === true, 8000), st(V));
    const spk = () => T(`(b => b && !b.hidden ? [b.querySelector('use').getAttribute('href'), b.getAttribute('aria-pressed'), b.getAttribute('aria-label')].join(' ') : 'hidden')(document.querySelector('.tab:not(.leaving)[data-id="${V}"] .aud'))`);
    check('the strip shows the muted speaker on it', !!await until(async () => (await spk()) === '#g-muted true Unmute tab'), await spk());
    menu = await tabMenu(V);
    check('its menu says Unmute tab', !!item(menu, 'Unmute tab') && !item(menu, 'Mute tab'), labels(menu || []));
    r = await pip.toggle(PT, V);
    check('with picture in picture the strip shows both marks', !!await until(() => st(V).pip === true) && !!await until(() => T(`(t => !t.querySelector('.pipmark').hidden && !t.querySelector('.aud').hidden)(document.querySelector('.tab:not(.leaving)[data-id="${V}"]'))`)), st(V));
    await pip.toggle(PT, V); await until(() => st(V).pip !== true);
    await m.wcOf(V).executeJavaScript(`window.__stop()`, true);
    check('audible goes when the sound stops; the muted speaker stays', !!await until(() => !st(V).audible, 10000) && (await spk()) === '#g-muted true Unmute tab', st(V));
    let sp = await rect(bar, `.tab:not(.leaving)[data-id="${V}"] .aud`), act0 = m.activeId();
    await click(bar, { x: sp.cx, y: sp.cy });
    check('a click on the muted speaker unmutes, without switching tabs', !!await until(() => !st(V).muted) && m.activeId() === act0 && !!await until(async () => (await spk()) === 'hidden'), st(V));
    m.wcOf(V).emit('audio-state-changed', { audible: true }); // the speaker's own path, with no sound at all
    check('a tab playing sound shows the speaker', !!await until(async () => (await spk()) === '#g-sound false Mute tab'), await spk());
    sp = await rect(bar, `.tab:not(.leaving)[data-id="${V}"] .aud`); await click(bar, { x: sp.cx, y: sp.cy });
    check('a click on it mutes the tab', !!await until(() => st(V).muted === true) && m.activeId() === act0 && !!await until(async () => (await spk()) === '#g-muted true Unmute tab'));
    m.wcOf(V).emit('audio-state-changed', { audible: false });
    // "this tab" is the one the bar shows as active: wait for the bar to hear the switch (tab:active) before the command
    const barShows = id => until(() => T(`document.querySelector('#tabs .tab:not(.leaving)[aria-selected="true"]')?.dataset.id === '${id}'`));
    m.activate(m.homeTab()); await barShows(m.homeTab()); r = await T(`run('/mute')`);
    check('/mute on the start page says only a web page can be muted', r && r.error === 'bad-input', r);
    m.activate(V); await barShows(V); r = await T(`run('/unmute')`);
    check('/unmute acts on this tab', r && r.ok && !!await until(() => !st(V).muted), r);

    // ================= duplicate =================
    m.navigate(B, at('127.0.0.1', '/b2?t=Bravo%20two')); await until(() => m.wcOf(B).getURL().includes('/b2') && !m.wcOf(B).isLoading());
    r = await T(`epoch.tabs.act('duplicate', { id: ${B} })`);
    const B2 = r && r.id;
    check('Duplicate puts the copy right after the tab, in its group, active, with its history', r.ok && ids()[ids().indexOf(B) + 1] === B2 && st(B2).group === G1 && m.activeId() === B2
      && !!await until(() => m.wcOf(B2).getURL().includes('/b2') && !m.wcOf(B2).isLoading()) && m.wcOf(B2).navigationHistory.canGoBack(), { r, strip: ids() });
    r = await T(`epoch.tabs.act('duplicate', { id: ${A} })`);
    check('a duplicated pinned tab is pinned, next to it', r.ok && st(r.id).pinned === true && ids()[ids().indexOf(A) + 1] === r.id, r);
    m.close(r.id);
    const SET = m.openSettings(); await wcLoaded(SET);
    r = await T(`epoch.tabs.act('duplicate', { id: ${SET} })`); menu = await tabMenu(SET);
    check('an Epoch page is not duplicated (one per space): refused, and disabled in its menu', r.error === 'bad-input' && item(menu, 'Duplicate').enabled === false && !item(menu, 'Mute tab'), r);
    m.close(SET);

    // ================= the group menu =================
    menu = await groupMenu(G1);
    check('the group menu: rename, colour, new tab in group, ungroup, close group, move group to new window, collapse', JSON.stringify(labels(menu || [])) === JSON.stringify(['Rename…', 'Colour', 'Ungroup', 'Close group', 'Move group to new window', 'Collapse group']), labels(menu || []));
    const colours = item(menu, 'Colour').submenu;
    check('Colour lists the seven colours by name, the current one checked', JSON.stringify(colours.map(c => c.label)) === '["Orange","Blue","Green","Purple","Yellow","Red","Grey"]' && colours.filter(c => c.checked).map(c => c.label).join() === 'Orange');
    colours.find(c => c.label === 'Blue').click();
    check('picking a colour recolours the label and its tabs', !!await until(() => m.groupOf(G1).color === '#5aa9e6')
      && !!await until(() => T(`document.querySelector('.glabel[data-group="${G1}"]').style.getPropertyValue('--gc') === '#5aa9e6' && document.querySelector('.tab:not(.leaving)[data-id="${B}"]').style.getPropertyValue('--gc') === '#5aa9e6'`)));
    check('the current tab is a plain rounded fill in any group colour (§453)', await T(`(s => s.boxShadow === 'none' && s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.borderTopLeftRadius === '8px' && s.borderBottomLeftRadius === '8px')(getComputedStyle(document.querySelector('.tab:not(.leaving)[aria-selected="true"]')))`));
    check('W1 unpinned tabs use equal widths and faint separators', await T(`(() => {const nodes=[...document.querySelectorAll('.tab:not(.leaving):not(.pinned):not([hidden])')], widths=nodes.map(n=>n.getBoundingClientRect().width);return Math.max(...widths)-Math.min(...widths)<=1 && nodes.slice(0,-1).some(n=>n.classList.contains('separator')&&getComputedStyle(n,'::before').width==='1px');})()`)); // §84: 1 px separators drawn as ::before, hidden beside the active or hovered tab
    check('groups do not offer a Home tab that could join the group', !item(menu, 'New tab in group') && m.groupOf(G1).tabs.length === 4);
    r = await invoke('groups:menu', bar, { group: 4242 });
    check('groups:menu for an unknown group is refused', r.error === 'not-found', r);
    // Remove from group, Ungroup, /ungroup <name>, Close group
    const U1 = await open('/u1', 'Uniform one'), U2 = await open('/u2', 'Uniform two'), U3 = await open('/u3', 'Uniform three');
    const GU = m.group([U1, U2, U3], { name: 'Uniform' }), uOrder = () => ids().filter(x => [U1, U2, U3].includes(x)).join();
    menu = await tabMenu(U2); item(menu, 'Remove from group').click();
    check('Remove from group: a tab from the middle of a group goes to just after it', !!await until(() => st(U2).group == null) && JSON.stringify(m.groupOf(GU).tabs) === JSON.stringify([U1, U3])
      && uOrder() === [U1, U3, U2].join() && await drawn(), { strip: ids(), g: m.groupOf(GU) });
    menu = await groupMenu(GU); item(menu, 'Ungroup').click();
    check('Ungroup: the group is gone, its tabs stay where they are', !!await until(() => !m.groupOf(GU)) && uOrder() === [U1, U3, U2].join() && st(U1).group == null && await drawn());
    const GV = m.group([U1, U3], { name: 'Victor' });
    r = await T(`run('/ungroup victor')`);
    check('/ungroup <name> ungroups that group, any case', r && r.ok && r.count === 2 && !m.groupOf(GV), r);
    const GW = m.group([U1, U3], { name: 'Whiskey' });
    menu = await groupMenu(GW); item(menu, 'Close group').click();
    check('Close group closes every tab of the group', !!await until(() => !ids().includes(U1) && !ids().includes(U3)) && !m.groupOf(GW) && ids().includes(U2), ids());
    m.close(U2);

    // ================= Move to new window (27.3): the live page moves =================
    await m.wcOf(C).executeJavaScript(`window.n = 42; scrollTo(0, 0); true`, true);
    menu = await tabMenu(C);
    check('Move to new window is offered on a tab that is not alone', item(menu, 'Move to new window').enabled === true);
    item(menu, 'Move to new window').click();
    const W2 = await until(() => mainExports.windowsOf(PT)[1]);
    check('Move to new window opens a second window of the same profile, hidden in tests', !!W2 && W2.profile === PT && !W2.win.isVisible() && mainExports.windowsOf(PT).length === 2 && !ids().includes(C));
    if (W2) {
      extraWindows.push(W2);
      await W2.shellReady;
      const C2 = W2.tabs.list().tabs.find(t => t.url.includes('/c'));
      check('the page moved alive: its state survives, in a new tab id', !!C2 && C2.id !== C && (await W2.tabs.wcOf(C2.id).executeJavaScript('window.n', true)) === 42 && W2.tabs.list().tabs.length === 2, W2.tabs.list().tabs.map(t => t.url));
      const B2bar = W2.shellView.webContents, X2 = js => B2bar.executeJavaScript(js, true);
      check('the new window has its own bar with that tab', !!await until(() => X2(`document.querySelectorAll('#tabs .tab:not(.leaving)').length === 2 && document.querySelector('#tabs .tab:not(.leaving):not(.home-item) .t').textContent === 'Charlie'`)));
      r = await X2(`epoch.tabs.all()`);
      const r1 = await T(`epoch.tabs.all()`);
      check('the normal tab list still returns only its own window\'s tabs', r.ok && r.tabs.length === 2 && r.tabs.some(t => t.id === C2.id) && r1.ok && !r1.tabs.some(t => t.id === C2.id), r);
      const activeBefore = m.activeId();
      check('349 cross-window focus requires a displayed result', !(await T(`epoch.tabs.focusResult(${C2.id})`)).ok);
      check('349 a page cannot inventory open windows', (await invoke('tabs:search', W2.tabs.wcOf(C2.id), { open:true })).error==='forbidden');
      await T(`run('/tabs charlie')`);
      check('349 a remote result names the right window and space', !!await until(() => T(`
        document.querySelector('#ts${C2.id} .win')?.textContent==='Window 2' && !!document.querySelector('#ts${C2.id} .sp')?.textContent
      `)));
      await T(`document.getElementById('archivedTabs').click();true`);
      check('349 archive search retains the current words', await T(`tabQuery.value==='charlie' && tabQuery.placeholder==='Search archived tabs'`));
      await T(`document.getElementById('openTabs').click();true`);
      await until(() => T(`!!document.getElementById('ts${C2.id}')`));
      await X2(`epoch.tabs.act('mute')`);
      check('349 a mute in the other window updates open search without taking focus', !!await until(() => T(`
        document.querySelector('#ts${C2.id} [aria-label=Muted]') && !document.getElementById('audioTabs').hidden
      `)) && mainExports.windowOf(PT) === W2);
      await T(`document.getElementById('audioTabs').click();true`);
      check('349 Audio filters the same query to the matching muted tab', await T(`tabQuery.value==='charlie' && document.activeElement===tabQuery &&
        tabResults.children.length===1 && tabResults.firstElementChild.dataset.id==='${C2.id}' && tabResults.scrollWidth<=tabResults.clientWidth`));
      const soundBtn = `document.querySelector('#ts${C2.id} [data-slot=sound]')`;
      const audioKey = await T(`tsRows.find(r=>r.id===${C2.id}).audio?.key`);
      const unmute = {id:C2.id,key:audioKey,op:'unmute'};
      check('359 A result can only be controlled from the bar that displayed it', Number.isSafeInteger(audioKey) &&
        !(await invoke('tabs:audio-result', W2.tabs.wcOf(C2.id), unmute)).ok &&
        !(await invoke('tabs:audio-result', B2bar, unmute)).ok &&
        !(await invoke('tabs:audio-result', bar, {...unmute,key:audioKey+1})).ok && W2.tabs.wcOf(C2.id).isAudioMuted());
      await T('epoch.tabs.all()');
      await X2('epoch.siteStyles.state({tabId:activeId,url:active().url})');
      check('359 Background site-style reads after media updates leave the controlling bar current', mainExports.windowOf(PT)===WT);
      await T(soundBtn + '.click();true');
      const idleRemoved = await until(async () =>
        !W2.tabs.wcOf(C2.id).isAudioMuted() && await T(`tabQuery.value==='charlie' && !tabSearch.hidden && tabResults.querySelector('.empty')?.textContent==='No matching tabs'`));
      check('359 Unmute across windows keeps the search and current page, drops an idle result',
        !!idleRemoved && m.activeId()===activeBefore && mainExports.windowOf(PT)===WT,
        { muted:W2.tabs.wcOf(C2.id).isAudioMuted(), idleRemoved, current:mainExports.windowOf(PT)===WT, same:m.activeId()===activeBefore,
          state:await T(`[tabQuery.value,tabSearch.hidden,tabResults.textContent,document.getElementById('tabAudioNote').textContent]`) });
      await X2(`epoch.tabs.act('mute')`);
      await until(() => T(soundBtn + "?.title==='Unmute'"));
      check('359 An old button cannot unmute a reappearing result', !(await invoke('tabs:audio-result', bar, unmute)).ok && W2.tabs.wcOf(C2.id).isAudioMuted());
      const freshKey = await T(`tsRows.find(r=>r.id===${C2.id}).audio?.key`);
      key(bar,'Return');
      check('349 Enter focuses the existing window without moving the tab or losing page state', !!await until(async () =>
        !WT.tabSearchResults && mainExports.windowOf(PT)===W2 && await T('tabSearch.hidden')) && W2.tabs.activeId()===C2.id &&
        m.activeId()===activeBefore && (await W2.tabs.wcOf(C2.id).executeJavaScript('window.n'))===42);
      check('359 Closing search also revokes the last playback result', !(await invoke('tabs:audio-result', bar, {...unmute,key:freshKey})).ok && W2.tabs.wcOf(C2.id).isAudioMuted());
      check('349 closing search drops the result binding', !(await T(`epoch.tabs.focusResult(${C2.id})`)).ok);
      await X2(`epoch.tabs.act('unmute')`);
      r = await X2(`epoch.tabs.act('move-window')`);
      const m2 = await tabMenu(C2.id, X2);
      check('the only tab of a window cannot move to a new one', r.error === 'bad-input' && r.message === 'this is the only tab in this window' && item(m2, 'Move to new window').enabled === false, r);
      await X2(`run('/move window')`);
      check('the bar says why', !!await until(async () => /only tab in this window/i.test(await X2(`document.getElementById('echo').textContent`))));
      r = await X2(`epoch.tabs.act('mute')`);
      check('calls from the second window\'s bar act on its own tabs', r.ok && W2.tabs.wcOf(C2.id).isAudioMuted() === true && mainExports.windowOf(PT) === W2, r);
      await X2(`epoch.tabs.act('unmute')`);
      await X2(`epoch.ghosts.open()`); await T(`epoch.ghosts.open()`);
      check('each window has its own ghost overlay over its unchanged tab', W2.ghostsOpen && WT.ghostsOpen && W2.ghostView !== WT.ghostView && W2.tabs.activeId() === C2.id && !W2.tabs.list().tabs.some(t => t.internal === 'ghosts'));
      await X2(`epoch.ghosts.open()`);
      check('closing one ghost view leaves the other open', !W2.ghostsOpen && WT.ghostsOpen);
      await T(`epoch.ghosts.open()`);
      check('its tabs are in the profile\'s session, as a second window', !!await until(() => { try { const s = JSON.parse(fs.readFileSync(sessionFile, 'utf8')); return s.windows && s.windows.length === 1 && JSON.stringify(s.windows).includes('/c?t=Charlie'); } catch { return false; } }, 6000));
      const closed = new Promise(res => W2.win.once('closed', res)); W2.win.close(); await closed;
      check('closing it leaves the first window working and current', mainExports.windowsOf(PT).length === 1 && mainExports.windowOf(PT) === WT && (await T(`epoch.tabs.all()`)).ok && profiles.isUnlocked(PT));
      const saved = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
      check('its tabs left the session with it (as in Chrome)', !saved.windows && !JSON.stringify(saved).includes('/c?t=Charlie'), Object.keys(saved));
    }
    // the agent's tab is busy; Move group to new window keeps the group
    const tk = takeover.task({ profile: PT, owner: 'Epoch agent', label: 'Read the notes', tabs: () => [m.pageFor(E)] });
    r = await T(`epoch.tabs.act('move-window', { id: ${E} })`);
    menu = await groupMenu(G1);
    check('a tab the agent is using cannot move to another window', r.error === 'busy' && r.message === 'the agent is using this tab' && item(menu, 'Move group to new window').enabled === false, r);
    tk.end();
    menu = await groupMenu(G1); item(menu, 'Move group to new window').click();
    const W3 = await until(() => mainExports.windowsOf(PT)[1]);
    if (W3) {
      extraWindows.push(W3);
      const l3 = W3.tabs.list();
      check('Move group to new window takes the group along: name, colour, order, expanded', !m.groupOf(G1) && l3.groups.length === 1 && l3.groups[0].name === 'Read' && l3.groups[0].color === '#5aa9e6' && !l3.groups[0].collapsed
        && JSON.stringify(l3.tabs.filter(t => !t.homeItem).map(t => t.title)) === JSON.stringify(['Bravo two', 'Bravo two', 'Echo', 'Foxtrot']) && l3.tabs.filter(t => !t.homeItem).every(t => t.group === l3.groups[0].id) && l3.tabs.filter(t => t.homeItem).length === 1, l3.tabs.map(t => [t.title, t.group]));
      const closed = new Promise(res => W3.win.once('closed', res)); W3.win.close(); await closed;
    } else check('Move group to new window takes the group along: name, colour, order, expanded', false, mainExports.windowsOf(PT).length);

    // ================= split view (25.5) with the strip =================
    const L = await open('/left', 'Left side'), R = await open('/right', 'Right side'), X = await open('/third', 'Third side');
    m.split(L, R); m.activate(L);
    await until(() => T(`!document.getElementById('splitMark').hidden`));
    r = await T(`run('/group')`);
    check('/group alone groups this tab\'s whole split pair', r && r.ok && r.count === 2 && st(L).group != null && st(L).group === st(R).group, r);
    const GS = st(L).group;
    // a third tab dragged below the bar onto the right pane takes that side
    let x1 = await rt(X);
    await until(() => m.viewOf(R).getBounds().x === require('../motion').target(m.viewOf(R)).x);
    const right = m.viewOf(R).getBounds(); // window pixels, as split:update gives the bar
    bar.sendInputEvent({ type: 'mouseDown', x: Math.round(x1.cx), y: Math.round(x1.cy), button: 'left', clickCount: 1 }); await sleep(30);
    const target = { x: right.x + right.width / 2, y: right.y + 200 };
    for (let k = 1; k <= 10; k++) { bar.sendInputEvent({ type: 'mouseMove', x: Math.round(x1.cx + (target.x - x1.cx) * k / 10), y: Math.round(x1.cy + (target.y - x1.cy) * k / 10), button: 'left', modifiers: ['leftbuttondown'] }); await sleep(25); }
    key(bar, 'Shift'); // a hidden window delivers the moves at the next discrete event
    const outline = await until(() => T(`(n => !n.hidden && n.style.left)(document.getElementById('splitDrop'))`), 3000);
    check('dragged below the bar over a split, the pane under the pointer is outlined over the page', outline === right.x + 'px' && WT.shellView.getBounds().height > 200, { outline, right });
    bar.sendInputEvent({ type: 'mouseUp', x: Math.round(target.x), y: Math.round(target.y), button: 'left', clickCount: 1 }); await sleep(250); await settle(bar);
    check('released there, the tab shows on that side; the other side stays', !!await until(() => JSON.stringify(m.splitOf(X)) === JSON.stringify({ left: L, right: X, ratio: 0.5 })) && m.splitOf(R) === null
      && !!await until(() => WT.shellView.getBounds().height < 200), { split: m.splitOf(X), bar: WT.shellView.getBounds() });
    check('the tab that took a grouped split\'s side joins the pair\'s group', st(X).group === GS && st(R).group === GS, [st(X).group, GS]);
    // a pair member dragged across its partner's middle swaps the sides
    x1 = await rt(L); const x2 = await rt(X);
    await drag(bar, { x: x1.cx, y: x1.cy }, { x: x2.cx + x2.w * 0.3, y: x1.cy });
    check('dragging a split member across its partner swaps the sides', !!await until(() => JSON.stringify(m.splitOf(L)) === JSON.stringify({ left: X, right: L, ratio: 0.5 })), m.splitOf(L));
    r = await T(`epoch.tabs.act('split-left', { id: ${L} })`);
    check('split-left puts a member back on the left', r.ok && m.splitOf(L).left === L, r);
    m.unsplit(L);
    r = await T(`epoch.tabs.act('split-right', { id: ${R} })`);
    check('split-right with no split on screen is refused', r.error === 'not-found', r);

    // ================= the agent organises tabs through the commands skill (27.10) =================
    const Y1 = await open('/watch?v=1', 'Cats', { host: 'youtube.test' }), Y2 = await open('/watch?v=2', 'Lofi radio', { host: 'youtube.test' });
    m.activate(H);
    // Owner chat tools use the real manager and Chromium history, without initializing a working page.
    const chatA = await open('/chat-a', 'Chat A'), chatB = await open('/chat-b', 'Chat B'), chatC = await open('/chat-c', 'Chat C');
    const nextHistoryURL = at('127.0.0.1', '/chat-forward');
    m.navigate(chatA, nextHistoryURL);
    await until(() => m.wcOf(chatA).getURL() === nextHistoryURL && !m.wcOf(chatA).isLoading());
    const forwardHistoryURL = at('127.0.0.1', '/chat-next');
    m.navigate(chatA, forwardHistoryURL);
    await until(() => m.wcOf(chatA).getURL() === forwardHistoryURL && !m.wcOf(chatA).isLoading());
    m.wcOf(chatA).navigationHistory.goBack();
    await until(() => m.wcOf(chatA).getURL() === nextHistoryURL && !m.wcOf(chatA).isLoading());
    const chatHistory = { entries: m.wcOf(chatA).navigationHistory.getAllEntries(), index: m.wcOf(chatA).navigationHistory.getActiveIndex() };
    m.pin(chatB, true);
    const pinnedBrowser = require('../agent').browserTools({ profile: PT, goal: 'Close this tab', tabState: () => ({ ownerMessage: 'Close this tab', tabTainted: false }), onStop() {} });
    let protectedTab = false; try { await pinnedBrowser.call('close_tabs', { ids: [chatB] }); } catch (e) { protectedTab = /pinned/.test(e.message); }
    check('chat refuses pinned tabs', protectedTab && m.has(chatB));
    await pinnedBrowser.close(); m.pin(chatB, false);
    const editBefore = m.listAll(), editURLs = editBefore.spaces.home.tabs.filter(t => !t.homeItem).map(t => t.url), editGroups = editBefore.spaces.home.groups;
    const ownerState = { ownerMessage: 'Open, close, group and ungroup these tabs', tabTainted: false };
    const browser = require('../agent').browserTools({ profile: PT, goal: ownerState.ownerMessage, tabState: () => ownerState,
      confirm: async () => { throw new Error('untainted owner tab edit asked first'); }, onStop() {} });
    const listed = await browser.call('list_tabs', {});
    check('chat lists this window’s ids, titles, hosts, groups, pins and available colours', listed.ok && listed.tabs.some(t => t.id === chatA && t.host === '127.0.0.1:' + port && t.pinned === false) && listed.colors.length === 7);
    const openedTab = await browser.call('open_tab', { url: at('127.0.0.1', '/chat-open') });
    let chatGroup = await browser.call('group_tabs', { ids: [chatA, chatB], name: 'Research', color: listed.colors[1].hex });
    check('owner chat opens and groups immediately', m.has(openedTab.id) && chatGroup.ok && m.groupOf(chatGroup.group.id).tabs.length === 2);
    await browser.call('ungroup_tabs', { ids: [chatB] });
    await browser.call('close_tabs', { ids: [chatA] });
    chatGroup = await browser.call('group_tabs', { ids: [chatC], name: 'Close me', color: listed.colors[2].hex });
    await browser.call('close_group', { group: chatGroup.group.id });
    check('owner chat ungroups, closes tabs and closes groups immediately', st(chatB).group == null && !m.has(chatA) && !m.has(chatC));
    await browser.close();
    const undone = browser.tabEdits().undo();
    check('chat Undo restores strip order and all original groups', undone.ok && JSON.stringify(m.listAll().spaces.home.tabs.filter(t => !t.homeItem).map(t => t.url)) === JSON.stringify(editURLs)
      && JSON.stringify(m.listAll().spaces.home.groups) === JSON.stringify(editGroups), undone);
    const reopenedA = m.listAll().spaces.home.tabs.find(t => t.url === nextHistoryURL);
    if (reopenedA) m.activate(reopenedA.id);
    check('chat Undo restores Chromium back/forward history and the current history index', !!reopenedA && !!await until(() => {
      const history = m.wcOf(reopenedA.id).navigationHistory;
      return history.getActiveIndex() === chatHistory.index && JSON.stringify(history.getAllEntries().map(e => [e.url, e.title])) === JSON.stringify(chatHistory.entries.map(e => [e.url, e.title]));
    }));
    const taintedBrowser = require('../agent').browserTools({ profile: PT, goal: 'Read and organise tabs', tabState: () => ({ ownerMessage: 'Read and organise tabs', tabTainted: true }), onStop() {},
      confirm: async req => await mainExports.promptIn(PT, { kind: 'action', origin: 'Epoch chat', text: req.question,
        choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], safe: 'no' }) === 'yes' });
    const taintedClose = taintedBrowser.call('close_tabs', { ids: [reopenedA.id] }).catch(e => e.message);
    const taintedCard = await until(() => [...WT.prompts.values()].find(p => p.ask.kind === 'action'));
    check('a page-tainted chat tab edit asks Yes/No before changing a tab', !!taintedCard && m.has(reopenedA.id) && taintedCard.ask.text === 'Close 1 tab?');
    if (taintedCard) await invoke('prompt:reply', bar, { id: taintedCard.ask.id, choice: 'no' });
    check('No on a tainted tab edit preserves the tab', /declined/.test(await taintedClose) && m.has(reopenedA.id));
    await taintedBrowser.close();
    const s = skills.session(PT);
    await s.call('use_skill', { name: 'commands' });
    const idx = await s.call('skill_call', { skill: 'commands', action: 'index', input: {} });
    const flags = c => (idx.find(x => x.c === c) || {});
    check('outside owner chat the commands skill retains the close confirmation flags', ['/tabs', '/pin', '/unpin', '/mute', '/unmute', '/duplicate', '/group', '/ungroup'].every(c => idx.some(x => x.c === c) && !flags(c).changes)
      && ['/close others', '/close right', '/move window'].every(c => flags(c).changes === true), idx.filter(x => /tab|pin|mute|dup|group|close|window/.test(x.c)).map(x => [x.c, x.changes]));
    const prompts0 = WT.prompts.size;
    r = await s.call('skill_call', { skill: 'commands', action: 'run', input: { command: '/group youtube', source: 'epoch' } });
    const YG = st(Y1).group;
    check('"group my youtube tabs" → /group youtube: both tabs, matched by address, in a group named youtube, with no card', r && r.ok && YG != null && st(Y2).group === YG
      && m.groupOf(YG).name === 'youtube' && WT.prompts.size === prompts0 && !await T(`!document.getElementById('prompt').hidden`), r);
    m.activate(Y1);
    r = await s.call('skill_call', { skill: 'commands', action: 'run', input: { command: '/pin', source: 'epoch' } });
    check('"pin this tab" → /pin pins the current tab', r && r.ok && !!await until(() => st(Y1).pinned === true), r);
    const count = ids().length;
    const closing = s.call('skill_call', { skill: 'commands', action: 'run', input: { command: '/close others', source: 'epoch' } });
    const cardP = await until(() => [...WT.prompts.values()].find(p => p.ask.kind === 'command'));
    check('/close others outside owner chat asks first (a card in this window)', !!cardP && !!await until(() => T(`!document.getElementById('prompt').hidden`)), cardP && cardP.ask);
    if (cardP) await invoke('prompt:reply', bar, { id: cardP.ask.id, choice: 'no' });
    r = await closing;
    check('No closes nothing, and is final', r && r.error === 'declined' && ids().length === count, r);

    // ================= close other tabs / to the right (never pinned ones, never asks) =================
    const pinnedNow = ids().filter(id => st(id).pinned);
    m.activate(Y2);
    menu = await tabMenu(L);
    item(menu, 'Close tabs to the right').click();
    const afterL = ids().slice(ids().indexOf(L) + 1);
    check('Close tabs to the right closes the unpinned tabs after it, and the menu\'s tab is shown', !!await until(() => ids().indexOf(L) === ids().length - 1) && m.activeId() === L
      && pinnedNow.every(id => ids().includes(id)) && afterL.length === 0, ids());
    menu = await tabMenu(L);
    check('then it is disabled', item(menu, 'Close tabs to the right').enabled === false);
    item(menu, 'Close other tabs').click();
    check('Close other tabs keeps the pinned tabs and the menu\'s tab, which is active', !!await until(() => JSON.stringify(ids()) === JSON.stringify([...pinnedNow, L])) && m.activeId() === L, { now: ids(), pinnedNow });
    menu = await tabMenu(L);
    check('then Close other tabs is disabled', item(menu, 'Close other tabs').enabled === false);
    r = await T(`epoch.tabs.act('close-others', { id: ${pinnedNow[0]} })`);
    check('from a pinned tab, Close other tabs closes the unpinned ones only', r.ok && r.closed === 1 && JSON.stringify(ids()) === JSON.stringify(pinnedNow), r);

    // ================= vertical tabs: the rail draws and drags groups on the y axis =================
    const P2a = await open('/r1', 'Rail one'), P2b = await open('/r2', 'Rail two'), P2c = await open('/r3', 'Rail three');
    const GR = m.group([P2a, P2b], { name: 'Rail' });
    const savedLayout = plugins.of(PT).data.layout;
    const wantsCapture = !!process.env.EPOCH_RAIL_CAPTURE_DIR, savedPrefs = WT.viewPrefs.offscreen;
    if (wantsCapture) WT.viewPrefs.offscreen = true;
    try {
      plugins.of(PT).configure({ layout: { ...savedLayout, position: 'top', verticalTabs: true, autoHide: false, compact: false } }); WT.win.emit('resize');
    } finally {
      if (savedPrefs === undefined) delete WT.viewPrefs.offscreen;
      else WT.viewPrefs.offscreen = savedPrefs;
    }
    const rail = await until(() => WT.tabRail && !WT.tabRail.webContents.isLoading() && WT.tabRail.getVisible() && WT.tabRail);
    if (rail) {
      const rw = rail.webContents, RJ = js => rw.executeJavaScript(js, true);
      await until(() => RJ(`document.documentElement.classList.contains('vertical-tabs') && !!document.querySelector('.glabel')`), 6000);
      check('the rail draws pins, group labels and tabs in strip order', await drawn(rw));
      check('the space switcher stays distinct in the rail', await spaceSwitcher(RJ));
      check('rail groups keep normal surfaces and a 2 px vertical line', await RJ(`(() => { const n = document.querySelector('.tab:not(.leaving)[data-group]'), tint = getComputedStyle(n, '::before'), band = getComputedStyle(n, '::after'); return tint.content === 'none' && band.width === '2px' && n.offsetHeight === 34; })()`));
      const geo = await RJ(`(() => { const r = s => document.querySelector(s).getBoundingClientRect(); return { pin: r('.tab:not(.leaving).pinned').width, label: r('.glabel').width, tab: r('.tab:not(.leaving):not(.pinned)').width, btn: !!document.querySelector('#tabSearchBtn') && r('#tabSearchBtn').left >= r('#newtab').right && r('#tabSearchBtn').bottom <= r('#tabs').top }; })()`);
      check('in the rail: pinned icon grid, aligned group labels, full-width tabs and search beside New tab', geo.pin <= 40 && geo.label > geo.pin && Math.abs(geo.label - geo.tab) < 1 && geo.tab > 120 && geo.btn
        && await T(`getComputedStyle(document.getElementById('tabSearchBtn')).display === 'none'`), geo);
      const toggle = () => RJ("document.querySelector('#railToggle').click()");
      check('the collapse arrow appears only in the rail', await RJ("!!document.querySelector('#railToggle').offsetWidth") && await T("!document.querySelector('#railToggle')"));
      const store = plugins.of(PT), oldTheme = store.data.theme;
      async function captureRail(state) {
        const dir = process.env.EPOCH_RAIL_CAPTURE_DIR;
        if (!dir) return;
        fs.mkdirSync(dir, { recursive: true });
        const { width, height } = rail.getBounds();
        rw.debugger.attach();
        try {
          // Offscreen views paint at window size unless fitted to their native bounds.
          await rw.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false });
          for (const theme of ['dot-dark', 'dot-light']) {
            store.configure({ theme });
            if (!await until(() => RJ('document.documentElement.dataset.epochTheme === ' + JSON.stringify(theme)))) throw Error('Rail theme failed to load');
            await sleep(250); // Allow the hidden offscreen view to paint the new theme.
            const image = await rw.capturePage(undefined, { stayHidden: true });
            if (image.isEmpty()) throw Error('Empty rail capture');
            fs.writeFileSync(path.join(dir, theme + '-' + state + '.png'), image.toPNG());
          }
        } finally {
          await rw.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
          rw.debugger.detach();
          store.configure({ theme: oldTheme });
        }
      }
      await captureRail('expanded');
      await toggle();
      const boundsMatch = width => rail.getBounds().width === width && m.viewOf(m.activeId()).getBounds().x === rail.getBounds().x + width;
      check('collapse resizes the rail and page and saves the profile choice', !!await until(() => boundsMatch(72)) && require('../settings-store').of(PT).get('tabRail').collapsed);
      check('collapsed tabs keep their tooltip and hide title and close', await RJ(`(() => { const t = document.querySelector('.tab:not(.pinned):not([hidden]):not(.leaving)'); return !!t.title && t.offsetWidth === 32 && !t.querySelector('.t').offsetWidth && !t.querySelector('.x').offsetWidth; })()`));
      await captureRail('collapsed');
      mainExports.newWindow(PT, mm => mm.create());
      const peer = mainExports.windowsOf(PT)[1];
      check('another window starts collapsed', !!await until(() => peer?.tabRail?.getBounds().width === 72));
      await toggle();
      check('expanding restores both windows', !!await until(() => boundsMatch(232) && peer?.tabRail?.getBounds().width === 232));
      if (peer) { const closed = new Promise(resolve => peer.win.once('closed', resolve)); peer.win.close(); await closed; }
      const rc = await rect(rw, `.tab:not(.leaving)[data-id="${P2c}"]`), ra = await rect(rw, `.tab:not(.leaving)[data-id="${P2a}"]`), rb = await rect(rw, `.tab:not(.leaving)[data-id="${P2b}"]`);
      await drag(rw, { x: rc.cx, y: rc.cy }, { x: rc.cx, y: (ra.cy + rb.cy) / 2 });
      check('a vertical drag in the rail joins a group at that gap', !!await until(() => JSON.stringify(m.groupOf(GR).tabs) === JSON.stringify([P2a, P2c, P2b])) && await drawn(rw), m.groupOf(GR));
      await toggle();
      await until(() => boundsMatch(72));
      menu = await groupMenu(GR, RJ); item(menu, 'Rename…').click();
      check('with vertical tabs, Rename… opens the field in the rail, not in the bar', !!await until(() => RJ(`document.activeElement === document.querySelector('.glabel[data-group="${GR}"] input')`)) && await T(`!document.querySelector('.glabel input')`) && boundsMatch(232));
      type(rw, 'Rail two'); key(rw, 'Return'); // the old name is selected: typing replaces it
      check('and Enter there saves the name', !!await until(() => m.groupOf(GR).name === 'Rail two'), m.groupOf(GR));
      const rbtn = await rect(rw, '#tabSearchBtn'); await click(rw, { x: rbtn.cx, y: rbtn.cy });
      check('the rail\'s search button opens tab search in the bar', !!await until(() => T(`!document.getElementById('tabSearch').hidden`)));
      key(bar, 'Escape');
    } else check('the rail draws pins, group labels and tabs in strip order', false, 'no rail');
    plugins.of(PT).configure({ layout: { ...savedLayout, position: 'bottom', verticalTabs: false, autoHide: false } }); WT.win.emit('resize');
    check('the bottom bar keeps the space switcher clickable and distinct', !!await until(() => spaceSwitcher()));
    plugins.of(PT).configure({ layout: savedLayout }); WT.win.emit('resize');
    await until(() => !WT.tabRail || !WT.tabRail.getVisible());

    // ================= the other profile never sees these groups =================
    const P0bar = mainExports.windowsOf(P0)[0].shellView.webContents;
    r = await Promise.all([invoke('groups:update', P0bar, { group: GR, name: 'mine' }), invoke('tabs:move', P0bar, { id: P2a, index: 0 }), invoke('groups:menu', P0bar, { group: GR })]);
    check('another profile\'s window can neither see nor touch these groups and tabs', r.map(x => x.error).join() === 'not-found,no-tab,not-found' && m.groupOf(GR).name === 'Rail two'
      && !mainExports.windowsOf(P0)[0].tabs.list().groups.some(g => g.id === GR) && await S(`!document.querySelector('.glabel[data-group="${GR}"]')`), r);

    // ================= incognito: groups and pins work, nothing is saved, no other window =================
    await incognito.open(PT);
    const Pi = incognito.childOf(PT), IW = Pi && mainExports.windowOf(Pi);
    if (IW) {
      extraWindows.push(IW);
      await IW.shellReady;
      const I = js => IW.shellView.webContents.executeJavaScript(js, true), mi = IW.tabs;
      check('incognito hides the ghost button with AI off', !!await until(() => I(`document.querySelector('#ghosts').hidden`)));
      const off = await I(`epoch.ghosts.open()`); check('incognito refuses the ghost view with AI off', off.error === 'incognito' && !IW.ghostsOpen);
      await I(`epoch.incognito.setAi(true)`); await I(`epoch.ghosts.open()`);
      check('incognito hosts its ghost view in its own UI session', IW.ghostsOpen && IW.ghostView.webContents.session === incognito.uiSession(Pi));
      await I(`epoch.incognito.setAi(false)`);
      check('turning AI off closes the incognito ghost view', !IW.ghostsOpen && !!await until(() => I(`document.querySelector('#ghosts').hidden`)));
      const i1 = await open('/hush1', 'Hush one', { host: 'quiet-incog.test', mm: mi }), i2 = await open('/hush2', 'Hush two', { host: 'quiet-incog.test', mm: mi });
      const regular = await T('epoch.tabs.search(true)'), privateList = await I('epoch.tabs.search(true)');
      check('349 search in either direction excludes the other privacy context', regular.ok && regular.tabs.length > 0 &&
        !regular.tabs.some(t => t.id===i1 || t.id===i2 || t.url.includes('quiet-incog')) && privateList.ok &&
        privateList.tabs.some(t=>t.id===i1) && privateList.tabs.every(t=>mi.has(t.id) && !t.otherWindow));
      check('349 private search hides Archive and refuses cross-window actions', await I('tsArchiveBtn.hidden') &&
        (await I(`epoch.tabs.focusResult(${m.activeId()})`)).error==='incognito');
      await I('epoch.tabs.search(false)'); await T('epoch.tabs.search(false)');
      r = await I(`epoch.tabs.act('group', { id: ${i1}, text: 'quiet-incog' })`);
      const r2 = await I(`epoch.tabs.act('pin', { id: ${i2} })`);
      check('groups and pins work in an incognito window', r.ok && r.count === 2 && r2.ok && mi.list().tabs[1].id === i2 && mi.list().tabs[1].pinned && mi.groupOf(r.group.id).name === 'quiet-incog', r);
      await I(`epoch.groups.update(${r.group.id}, { name: 'Hushgroup' })`);
      r = await I(`epoch.tabs.act('move-window', { id: ${i1} })`);
      menu = await tabMenu(i1, I);
      check('Move to new window is refused there and not in its menu', r.error === 'incognito' && !item(menu, 'Move to new window'), r);
      await sleep(1700); // longer than a save delay
      const closed = new Promise(res => IW.win.once('closed', res)); IW.win.close(); await closed; await sleep(600);
      const leaks = fs.readdirSync(userData, { recursive: true }).map(String).filter(f => { try { const b = fs.readFileSync(path.join(userData, f)); return b.includes('Hushgroup') || b.includes('quiet-incog'); } catch { return false; } });
      check('nothing of its groups, pins or tabs reaches any file', !leaks.length, leaks);
    } else check('groups and pins work in an incognito window', false, 'no incognito window');

    // ================= the session file: pins, groups and order, never titles or mute =================
    m.setMuted(P2a, true);
    WT.win.emit('resize'); m.refresh();
    const ok = await until(() => { try { const s2 = JSON.parse(fs.readFileSync(sessionFile, 'utf8')); return s2.spaces.home.groups && s2.spaces.home.groups.some(g => g.name === 'Rail two') && s2; } catch { return null; } }, 6000);
    const homeS = ok && ok.spaces.home;
    check('the session keeps pins, groups (index, name, colour, collapsed) and order, but never mute or audio', !!homeS && homeS.tabs.filter(t => t.pinned === true).length === pinnedNow.length
      && homeS.tabs.filter(t => t.group === 0).length === 3 && JSON.stringify(homeS.groups) === JSON.stringify([{ name: 'Rail two', color: m.groupOf(GR).color, collapsed: false }])
      && JSON.stringify(homeS.tabs.map(t => t.url)) === JSON.stringify(m.listAll().spaces.home.tabs.filter(t => !t.homeItem).map(t => t.url)) // the strip's order, as dragged
      && !/muted|audible/.test(JSON.stringify(ok)) && // 52: titles and sanitized history are stored now
      (fs.statSync(sessionFile).mode & 0o777) === 0o600, ok);
    m.setMuted(P2a, false);

    // ================= a quit with two windows, then a relaunch (child runs on their own throwaway folder) =================
    const qdir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-e2e-tabs-'));
    try {
      const q = await child(['e2e.js', '--tabs-quit-probe'], { EPOCH_TEST_USER_DATA: qdir, EPOCH_TABS_BASE: at('127.0.0.1', '') }, 90000);
      let qo = null; try { qo = JSON.parse(q.out.trim().split('\n').pop()); } catch {}
      check('the quit child sets up pins, a collapsed group, an order and a second window', !!qo && qo.ok && qo.windows === 2, qo || q.err.slice(-600));
      const qfile = path.join(qdir, 'Profiles', 'default', 'session.json');
      let saved = null; try { saved = JSON.parse(fs.readFileSync(qfile, 'utf8')); } catch {}
      const sh = saved && saved.spaces && saved.spaces.home, strip = x => String(x).replace(/^http:\/\/127\.0\.0\.1:\d+/, '');
      check('quitting saves both windows once, in one file: pins, groups, order and the second window', !!sh && JSON.stringify(sh.tabs.map(t => [strip(t.url), !!t.pinned, t.group ?? null]))
        === JSON.stringify([['/q/a', true, null], ['/q/e', false, null], ['/q/b', false, null], ['/q/c', false, 0], ['/q/d', false, 0]])
        && JSON.stringify(sh.groups) === JSON.stringify([{ name: 'Saved', color: '#5aa9e6', collapsed: true }]) && Array.isArray(saved.windows) && saved.windows.length === 1
        && JSON.stringify(saved.windows[0]).includes('/q/f') && !/(?:"muted"|"pageState"|"serializedPageState")/.test(JSON.stringify(saved)), saved);
      const back = await child(['e2e.js', '--relaunch-probe', '--profile=default'], { EPOCH_TEST_USER_DATA: qdir }, 60000);
      let bo = null; try { bo = JSON.parse(back.out.trim().split('\n').pop()); } catch {}
      const lh = bo && bo.layout && bo.layout.home;
      check('a relaunch restores regular order after fixed Home, the pins and the collapsed group', !!lh && JSON.stringify(lh.tabs.map(t => [strip(t.url), t.pinned, t.group]))
        === JSON.stringify([['epoch://home', true, null], ['/q/a', true, null], ['/q/e', false, null], ['/q/b', false, null], ['/q/c', false, 'Saved'], ['/q/d', false, 'Saved']])
        && JSON.stringify(lh.groups) === JSON.stringify([{ name: 'Saved', color: '#5aa9e6', collapsed: true }]) && strip((bo.spaces.home.find(t => t.active) || {}).url) === '/q/b', bo || back.err.slice(-600));
      const o1 = bo && bo.others && bo.others[0] && bo.others[0].home;
      check('and the second window, with its group', !!o1 && bo.others.length === 1 && o1.tabs.some(t => strip(t.url) === '/q/f' && t.group === 'Moved') && bo.windows === 2, bo && bo.others);
    } finally { fs.rmSync(qdir, { recursive: true, force: true }); }
    check('no console errors in the tab pass bar', !consoleErr.length, consoleErr);
  } finally {
    for (const X of extraWindows) { try { if (!X.win.isDestroyed()) { const c = new Promise(res => X.win.once('closed', res)); X.win.close(); await c; } } catch {} }
    for (const t of takeover.list(PT)) { try { takeover.stop(PT, t.id); } catch {} }
    // this profile's window closes (it saves) and the first profile is the last used again, as before this suite
    try { const c = new Promise(res => WT.win.once('closed', res)); WT.win.close(); await c; } catch {}
    if (last0) profiles.setLast(last0);
    server.close();
  }
};

/**
 * Child run (e2e.js --tabs-quit-probe, its own throwaway folder): a pinned tab, a tab dragged before home, a collapsed
 * group, a muted tab and a tab moved to a second window that groups it there; then the caller quits for real.
 */
module.exports.quitProbe = async ({ mainExports, until, base }) => {
  const tabActions = require('../tab-actions');
  const W1 = mainExports.firstWindow(), P = W1.profile, m = W1.tabs;
  const H = m.list().tabs[0].id;
  const [a, b, c, d, e, f] = ['a', 'b', 'c', 'd', 'e', 'f'].map(n => m.create({ url: `${base}/q/${n}`, activate: false }));
  await until(() => [a, b, c, d, e, f].every(id => { const w = m.wcOf(id); return !!w && !w.isLoading() && !!w.getURL(); }), 15000);
  m.pin(a, true);
  m.move(e, 2); // after fixed Home and the pinned page
  m.group([c, d], { name: 'Saved', color: '#5aa9e6', collapsed: true });
  m.activate(b); m.setMuted(b, true); // mute is never saved
  const moved = await tabActions.act(P, m, 'move-window', { id: f });
  const W2 = mainExports.windowsOf(P)[1];
  if (W2) { await W2.shellReady; W2.tabs.group(W2.tabs.list().tabs.filter(t => t.url.endsWith('/q/f')).map(t => t.id), { name: 'Moved' }); }
  return { moved, home: H, windows: mainExports.windowsOf(P).length };
};
