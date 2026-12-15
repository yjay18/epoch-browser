// The tab pass review fixes: each check reproduces one finding of the pass's security and real-use reviews and shows it
// fixed. A profile of its own (deleted at the end, with two windows open: one of the findings), local fixtures only, every
// window hidden, menus and cards never shown for real, no sound (the speaker is driven by a faked audio state).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const PNG = () => require('electron').nativeImage.createFromBitmap(Buffer.alloc(16 * 16 * 4, 180), { width: 16, height: 16 }).toPNG();
function fixture() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), t = (u.searchParams.get('t') || u.pathname.slice(1) || 'Page').replace(/[<&]/g, '');
    if (u.pathname === '/fav.png') { res.setHeader('content-type', 'image/png'); return res.end(PNG()); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><title>${t}</title>${u.pathname === '/fav' ? '<link rel="icon" href="/fav.png">' : ''}<h1>${t}</h1>`);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

module.exports = async h => {
  const { S, check, until, sleep, mainExports, invoke } = h;
  const profiles = require('../profiles'), tabsMod = require('../tabs'), navExtras = require('../nav-extras'), skills = require('../skills');
  const { webContents } = require('electron');
  const server = await fixture(), port = server.address().port, at = p => `http://127.0.0.1:${port}${encodeURI(p)}`;
  const last0 = profiles.lastUsed();
  let r = await S(`epoch.profiles.create({ name: 'Tab fixes' })`);
  const PF = r && r.ok && profiles.get(r.id), W1 = PF && await until(() => mainExports.windowOf(PF));
  check('the review-fix checks run in a profile of their own, in a hidden window', !!W1 && !W1.win.isVisible(), r);
  if (!W1) { server.close(); return; }
  require('../plugins').of(PF).configure({ background: 'road', transitions: { default: 'fade', random: [], pairs: {} } });
  require('../home-themes').configure(PF, { theme: 'city' });
  await W1.shellReady;
  const bar = W1.shellView.webContents, T = js => bar.executeJavaScript(js, true), m = W1.tabs;
  const ids = () => m.list().tabs.map(t => t.id), st = id => m.list().tabs.find(t => t.id === id), urls = () => m.list().tabs.map(t => t.url);
  const loaded = id => until(() => { const w = m.wcOf(id); return !!w && !w.isLoading() && w.getURL(); }, 10000);
  const open = async (p, { wait = true } = {}) => { const id = m.create({ url: at(p), activate: false }); if (wait) await loaded(id); return id; };
  const lazy = p => m.create({ url: at(p), activate: false, lazy: true }); // as session restore makes them: loads when first shown
  const rect = sel => T(`(r => r && r.width ? { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2, r: r.right } : null)(document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect())`);
  const key = (wc, keyCode) => { wc.sendInputEvent({ type: 'keyDown', keyCode }); wc.sendInputEvent({ type: 'keyUp', keyCode }); };
  const type = (wc, text) => { for (const ch of text) wc.sendInputEvent({ type: 'char', keyCode: ch }); };
  const barShows = id => until(() => T(`document.querySelector('#tabs .tab:not(.leaving)[aria-selected="true"]')?.dataset.id === '${id}'`)); // "this tab" for a command
  const drawn = () => until(() => T(`document.querySelectorAll('#tabs .tab:not(.leaving)').length === ${m.list().tabs.length}`), 5000);
  const H = ids()[0];
  try {
    // ---------- security 4: a favicon in the strip is never a native drag source ----------
    const F = await open('/fav?t=Fav');
    const fav = await until(() => T(`(i => i && { drag: i.draggable, css: getComputedStyle(i).webkitUserDrag })(document.querySelector('.tab:not(.leaving)[data-id="${F}"] .ico img'))`), 8000);
    const blocked = await T(`(e => (document.querySelector('.tab:not(.leaving)[data-id="${F}"] .ico img').dispatchEvent(e), e.defaultPrevented))(new DragEvent('dragstart', { bubbles: true, cancelable: true }))`).catch(() => null);
    check('a tab\'s favicon is not draggable and a drag start in the strip is cancelled (nothing is dragged out of Epoch)', !!fav && fav.drag === false && fav.css === 'none' && blocked === true, { fav, blocked });

    // ---------- security 3: a muted tab stays muted across a trip to the start page and back ----------
    const V = await open('/v?t=Video');
    m.activate(V); r = await T(`epoch.tabs.act('mute', { id: ${V} })`);
    const wc0 = m.wcOf(V);
    m.navigate(V, tabsMod.HOME_URL);
    await until(() => m.activeId() === m.homeTab()); await sleep(300);
    m.activate(V);
    check('a muted tab keeps its renderer and mute across a Home visit', r.ok && m.wcOf(V) === wc0 && wc0.isAudioMuted() === true && st(V).muted === true);


    // ---------- real use 7: a restored tab shows its last title before it loads (history keeps it) ----------
    const L1 = await open('/lh?t=Notes about lighthouses'); m.close(L1);
    const L2 = lazy('/lh?t=Notes about lighthouses');
    await drawn();
    r = await T(`epoch.tabs.all()`);
    check('a restored tab not loaded yet is titled from history: tab search and /group find it by title', !m.wcOf(L2).getURL() && st(L2).title === 'Notes about lighthouses'
      && r.ok && r.tabs.some(t => t.id === L2 && t.title === 'Notes about lighthouses') && await T(`document.querySelector('.tab:not(.leaving)[data-id="${L2}"] .t').textContent === 'Notes about lighthouses'`), st(L2));
    m.close(L2);

    // ---------- real use 1: more than 50 tabs in a space are all saved ----------
    const many = Array.from({ length: 58 }, (_, i) => lazy(`/p${i}?t=Page ${i}`));
    const G = m.group(many.slice(50, 54), { name: 'Late' });
    const sessionFile = path.join(PF.dir, 'session.json');
    const expectedSaved = m.list().tabs.filter(t => !t.homeItem).length;
    const saved = await until(() => { try { const s = JSON.parse(fs.readFileSync(sessionFile, 'utf8')).spaces.home; return s.tabs.length === expectedSaved && s; } catch { return null; } }, 8000);
    check('a space with 60 tabs saves every one, its late group too (the cap was 50)', !!saved && saved.tabs.some(t => t.url.endsWith('/p57?t=Page%2057')) && (saved.groups || []).some(g => g.name === 'Late')
      && saved.tabs.filter(t => t.group === 0).length === 4, saved && { n: saved.tabs.length, groups: saved.groups });

    // ---------- real use 6: a long top row keeps its pins in sight, scrolls with a mouse wheel and says it holds more ----------
    m.pin(many[0], true); m.pin(many[1], true);
    m.activate(many[57]); await drawn(); await sleep(200);
    const strip0 = await T(`(s => ({ left: s.scrollLeft, more: s.classList.contains('more-start') && getComputedStyle(s).maskImage !== 'none' }))(document.getElementById('tabs'))`);
    const sr = await rect('#tabs'), pinR = await rect(`.tab:not(.leaving)[data-id="${many[1]}"]`);
    check('scrolled to its end, the strip fades at its start and the pinned tabs stay in sight there', strip0.left > 500 && strip0.more && !!pinR && pinR.x >= sr.x && pinR.r <= sr.x + 32 * m.list().tabs.filter(t => t.pinned).length + 16, { strip0, pinR, sr });
    bar.sendInputEvent({ type: 'mouseWheel', x: Math.round(sr.cx), y: Math.round(sr.cy), deltaX: 0, deltaY: 300, wheelTicksY: -3, canScroll: true });
    bar.sendInputEvent({ type: 'mouseWheel', x: Math.round(sr.cx), y: Math.round(sr.cy), deltaX: 0, deltaY: -600, wheelTicksY: 6, canScroll: true });
    key(bar, 'Shift'); // a hidden window delivers input at the next discrete event
    check('a vertical mouse wheel over the top row scrolls it sideways', !!await until(async () => (await T(`document.getElementById('tabs').scrollLeft`)) < strip0.left - 100, 3000));

    // Keep the same active id throughout. The area available for tabs also
    // contracts when the controls on either side change without a resize event.
    const activeStrip = () => T(`(() => {
      const strip = document.getElementById('tabs'), r = strip.getBoundingClientRect();
      const tab = strip.querySelector('.tab[aria-selected="true"]'), b = tab.getBoundingClientRect();
      const fixed = getComputedStyle(strip.querySelector('.tab.pinned:not([hidden])')).position === 'sticky';
      return { fixed, width: r.width, left: b.left - r.left, right: r.right - b.right,
        hit: document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('.tab') === tab };
    })()`);
    // The hidden fixture normally stops painting. Let Chromium deliver the
    // real ResizeObserver callback for the two layouts under test.
    const throttle = bar.getBackgroundThrottling();
    try {
      bar.setBackgroundThrottling(false);
      await T("document.getElementById('tabs').style.maxWidth = '124px'");
      check('A compact strip exposes the active tab instead of covering it with pins', !!await until(async () => {
        const s = await activeStrip();
        return !s.fixed && s.width === 124 && s.left >= -1 && s.right >= -1 && s.hit;
      }) && m.activeId() === many[57], await activeStrip());
      await T("document.getElementById('tabs').style.removeProperty('max-width')");
      check('Pins stick again with space for a full tab', !!await until(async () => {
        const s = await activeStrip();
        return s.fixed && s.left >= 63 && s.right >= -1 && s.hit;
      }), await activeStrip());
    } finally {
      await T("document.getElementById('tabs').style.removeProperty('max-width')");
      bar.setBackgroundThrottling(throttle);
    }

    // ---------- real use 12: a narrow tab: no × spilling into the next one, and room for the speaker on the shown one ----------
    // §63 raised the narrowest tab to 112 px so the × keeps a 28 px target; a tab at that floor is the narrow case
    const nar = many[30], nw = m.wcOf(nar);
    nw.emit('audio-state-changed', { audible: true }); m.refresh();
    await until(() => T(`!document.querySelector('.tab:not(.leaving)[data-id="${nar}"] .aud').hidden`));
    const narrow = await T(`(n => { const r = n.getBoundingClientRect(), x = n.querySelector('.x'), a = n.querySelector('.aud').getBoundingClientRect(); return { w: r.width, x: getComputedStyle(x).display, audIn: a.right <= r.right + 0.5 }; })(document.querySelector('.tab:not(.leaving)[data-id="${nar}"]'))`);
    m.activate(nar); await sleep(200);
    const shownN = await T(`(n => { const r = n.getBoundingClientRect(), x = n.querySelector('.x').getBoundingClientRect(); return { w: r.width, xIn: x.right <= r.right + 0.5 }; })(document.querySelector('.tab:not(.leaving)[data-id="${nar}"]'))`);
    check('a narrow tab playing sound keeps its speaker inside it and hides its × until shown; shown, both fit', narrow.w <= 112 && narrow.x === 'none' && narrow.audIn && shownN.xIn && shownN.w >= 88, { narrow, shownN });
    nw.emit('audio-state-changed', { audible: false }); m.refresh();

    // ---------- real use 5: a dragged tab held at the strip's end keeps the strip scrolling ----------
    m.activate(many[57]); await drawn(); await sleep(200);
    await T(`document.getElementById('tabs').scrollLeft = 1e6`); await sleep(150);
    const lastR = await rect(`.tab:not(.leaving)[data-id="${many[57]}"]`), sr2 = await rect('#tabs'), before = ids().indexOf(many[57]);
    const ev = (t, x, y, extra) => bar.sendInputEvent({ type: t, x: Math.round(x), y: Math.round(y), button: 'left', ...extra });
    const edgeX = sr2.x + 80 + 6; // just past the pins, inside the strip's start
    ev('mouseDown', lastR.cx, lastR.cy, { clickCount: 1 }); await sleep(30);
    for (let k = 1; k <= 16; k++) { ev('mouseMove', lastR.cx + (edgeX - lastR.cx) * k / 16, lastR.cy, { modifiers: ['leftbuttondown'] }); await sleep(16); }
    key(bar, 'Shift'); await sleep(150);
    const s0 = await T(`document.getElementById('tabs').scrollLeft`);
    // a still pointer sends no events: the strip scrolls on by itself (a hidden window runs its timer about once a second)
    await until(async () => (await T(`document.getElementById('tabs').scrollLeft`)) < s0 - 4, 5000);
    const s1 = await T(`document.getElementById('tabs').scrollLeft`), stillDragging = await T(`!!document.querySelector('.tab:not(.leaving).dragging')`);
    ev('mouseUp', edgeX, lastR.cy, { clickCount: 1 }); key(bar, 'Shift'); await sleep(400);
    await until(() => T(`!document.querySelector('.tab:not(.leaving).dragging') && !document.getElementById('tabs').classList.contains('sorting')`), 3000);
    check('holding a dragged tab at the strip\'s start keeps it scrolling, and the tab lands further along', stillDragging && s1 < s0 - 4 && ids().indexOf(many[57]) < before, { s0, s1, before, after: ids().indexOf(many[57]) });

    // ---------- real use 2: Close other tabs and Close group come back with one ⌘⇧T, in place and grouped ----------
    const keepId = many[20], order0 = urls(), gName = m.groupOf(G).name, gColor = m.groupOf(G).color, gCount = m.groupOf(G).tabs.length; // the drag above may have dropped a tab into the group
    r = await T(`epoch.tabs.act('close-others', { id: ${keepId} })`);
    const left = ids().length;
    const R1 = navExtras.reopen(PF);
    await drawn();
    const back1 = m.list(), g1 = back1.groups.find(g => g.name === gName);
    check('Close other tabs (over 25 of them) comes back with one ⌘⇧T: every tab, in its place, its group named and coloured', r.ok && r.closed > 50 && left === 4 && m.list().tabs.filter(t => t.homeItem).length === 1 && R1 != null
      && JSON.stringify(urls()) === JSON.stringify(order0) && !!g1 && g1.color === gColor && back1.tabs.filter(t => t.group === g1.id).length === gCount && m.activeId() === keepId,
      { closed: r.closed, left, diff: urls().map((u, k) => (u === order0[k] ? null : [k, u, order0[k]])).filter(Boolean).slice(0, 4), groups: back1.groups, active: [m.activeId(), keepId], R1: R1 != null, gColor, inG: g1 && back1.tabs.filter(t => t.group === g1.id).length });
    const g1tabs = m.groupOf(g1.id).tabs.slice(), order1 = urls();
    m.close(g1tabs[0]); // ⌘⇧T would bring this one back on its own first
    const order2 = urls();
    closeGroup(PF, m, g1.id);
    await until(() => !m.groupOf(g1.id));
    navExtras.reopen(PF); await drawn();
    const g2 = m.list().groups.find(g => g.name === gName);
    check('Close group comes back with one ⌘⇧T as the group, named, in its place', !!g2 && JSON.stringify(urls()) === JSON.stringify(order2) && m.groupOf(g2.id).tabs.length === gCount - 1, { g2, order1: order1.length, now: urls().length, order2: order2.length, inG2: g2 && m.groupOf(g2.id).tabs.length });

    // ---------- real use 9 and security 7: outside owner chat the counted close preview remains; empty close asks nothing ----------
    for (const x of ids()) if (x !== H && x !== V && x !== F && !st(x).pinned) m.close(x);
    await drawn();
    const A1 = await open('/a1?t=Article one'), A2 = await open('/a2?t=Article two'), A3 = await open('/a3?t=Article three');
    m.activate(A3); await barShows(A3);
    await invoke('tabs:all', bar); // this window is the current one when the task starts
    const s = skills.session(PF, { goal: 'tidy my tabs' });
    await s.call('use_skill', { name: 'commands' });
    const runCmd = command => s.call('skill_call', { skill: 'commands', action: 'run', input: { command, source: 'epoch' } });
    const prompts0 = W1.prompts.size;
    r = await runCmd('/close right');
    check('/close right with nothing to its right answers at once, with no card', r && r.ok && W1.prompts.size === prompts0 && ids().includes(A3), r);
    const closing = runCmd('/close others');
    const card = await until(() => [...W1.prompts.values()].find(p => p.ask.kind === 'command'));
    const others = m.list().tabs.filter(t => !t.pinned && t.id !== A3).length;
    check('the /close others card says how many tabs close and what stays', !!card && card.ask.text === `Close ${others} other tabs? This tab (127.0.0.1:${port}) and pinned tabs stay.`, card && card.ask.text);
    if (card) await invoke('prompt:reply', bar, { id: card.ask.id, choice: 'no' });
    await closing;

    // ---------- real use 3: Move to new window is the owner's own (the agent's own tab was always "busy") ----------
    let threw = null;
    try { r = await runCmd('/move window'); } catch (e) { threw = e.message; }
    check('the agent cannot run /move window (the owner\'s own, like /incognito): refused at once, no card, no window', threw === 'this command is owner-only'
      && W1.prompts.size === prompts0 && mainExports.windowsOf(PF).length === 1, { threw, r });

    // ---------- security 5: a task's commands stay in the window it started in ----------
    r = await T(`epoch.tabs.act('move-window', { id: ${A1} })`);
    const W2 = await until(() => mainExports.windowsOf(PF)[1]);
    if (W2) {
      await W2.shellReady;
      await W2.shellView.webContents.executeJavaScript(`epoch.tabs.all()`, true); // the owner is in the second window now
      const was = mainExports.windowOf(PF) === W2;
      m.activate(A2); await barShows(A2);
      r = await runCmd('/pin');
      const a2 = W2.tabs.list().tabs.find(t => !t.homeItem);
      check('a task\'s /pin acts on the window it started in, even after the owner moved to another window', was && r && r.ok && !!await until(() => st(A2) && st(A2).pinned === true) && !a2.pinned, { was, r, other: a2 });
    } else check('a task\'s /pin acts on the window it started in, even after the owner moved to another window', false, r);

    // ---------- real use 4: a tab dropped on a split's left pane takes that side; the staying side keeps its group ----------
    const SL = await open('/sl?t=Left'), SR = await open('/sr?t=Right'), SX = await open('/sx?t=Incoming');
    const GS = m.group([SL], { name: 'Pair' }); m.split(SL, SR); m.activate(SL);
    await until(() => st(SR).group === GS);
    r = await T(`epoch.tabs.act('split-left', { id: ${SX} })`);
    check('a tab dropped on the left pane of a grouped pair: it takes that side and the group, the right side stays as it was', r.ok && JSON.stringify(m.splitOf(SX)) === JSON.stringify({ left: SX, right: SR, ratio: 0.5 })
      && st(SR).group === GS && st(SX).group === GS && st(SL).group === GS && ids().indexOf(SR) === ids().indexOf(SX) + 1, { r, split: m.splitOf(SX), groups: [st(SL).group, st(SR).group, st(SX).group], GS });
    m.unsplit(SX);

    // ---------- real use 10: the shown tab dropped on a collapsed group's label is tucked away; the group stays collapsed ----------
    const C1 = await open('/c1?t=Cee one'), C2 = await open('/c2?t=Cee two'), D1 = await open('/d1?t=Dropped');
    const GC = m.group([C1, C2], { name: 'Shut' }); m.updateGroup(GC, { collapsed: true });
    m.activate(D1); await drawn();
    r = await invoke('tabs:move', bar, { id: D1, index: ids().indexOf(C2) + 1, group: GC });
    check('the shown tab dropped onto a collapsed group joins it and the group stays collapsed (a tab outside shows)', r.ok && st(D1).group === GC && m.groupOf(GC).collapsed === true && m.activeId() !== D1
      && st(m.activeId()).group !== GC, { r, g: m.groupOf(GC), active: m.activeId() });

    // ---------- real use 8: a half-typed group name survives a tab before the group closing ----------
    const B0 = await open('/b0?t=Before'), R1a = await open('/ra?t=Res one');
    const GR = m.group([R1a]);
    await until(() => T(`!!document.querySelector('.glabel[data-group="${GR}"]')`));
    await invoke('tabs:all', bar); // this window is current: the rename goes to its bar
    W1.shellView.webContents.send('tabs:edit-group', { group: GR });
    await until(() => T(`document.activeElement === document.querySelector('.glabel[data-group="${GR}"] input')`));
    type(bar, 'Rese'); await sleep(150);
    m.close(B0); await sleep(300);
    const still = await T(`document.activeElement === document.querySelector('.glabel[data-group="${GR}"] input')`);
    type(bar, 'arch'); key(bar, 'Return');
    check('a group name being typed survives a tab before the group closing', still && !!await until(() => m.groupOf(GR).name === 'Research'), { still, name: m.groupOf(GR).name });

    // ---------- bidi controls never reach a group name (security 6) ----------
    r = await invoke('groups:update', bar, { group: GR, name: 'Work ‮gnikn‬' });
    check('a group name with bidi controls or line separators is refused', r.error === 'bad-input' && m.groupOf(GR).name === 'Research', r);

    // ---------- §311: multi-tab drag, multi-Epoch launching, cross-window tab tear-off & window melding ----------
    {
      // Close W2 from earlier test so we start cleanly with 1 window on PF
      for (const X of mainExports.windowsOf(PF).slice(1)) {
        const closed = new Promise(res => X.win.once('closed', res)); X.win.close(); await closed;
      }
      // 1. File -> New window (⌘N), /new window, and second-instance --new-window launch multiple Epoch windows
      const fileMenu = require('electron').Menu.getApplicationMenu()?.items.find(i => i.label === 'File')?.submenu.items || [];
      const newWinItem = fileMenu.find(i => i.label === 'New window');
      check('311 File -> New window exists with CmdOrCtrl+N shortcut', !!newWinItem && newWinItem.accelerator === 'CmdOrCtrl+N', newWinItem?.accelerator);
      const nwRes = await T(`epoch.windows.new()`);
      const NW1 = await until(() => mainExports.windowsOf(PF)[1]);
      check('311 epoch.windows.new opens a second Epoch window for the profile', nwRes.ok && !!NW1 && mainExports.windowsOf(PF).length === 2, { nwRes, count: mainExports.windowsOf(PF).length });
      if (NW1) await NW1.shellReady;
      require('electron').app.emit('second-instance', {}, [process.execPath, '--profile=' + PF.id, '--new-window'], process.cwd());
      const NW2 = await until(() => mainExports.windowsOf(PF)[2]);
      check('311 second-instance --new-window launches another Epoch window', !!NW2 && mainExports.windowsOf(PF).length === 3, mainExports.windowsOf(PF).length);
      for (const X of [NW2, NW1].filter(Boolean)) {
        const closed = new Promise(res => X.win.once('closed', res)); X.win.close(); await closed;
      }
      await until(() => mainExports.windowsOf(PF).length === 1);

      // 2. Multi-tab reorder via tabs:move-many moves non-contiguous picked tabs together cleanly
      const M1 = await open('/m1?t=Multi1'), M2 = await open('/m2?t=Multi2'), M3 = await open('/m3?t=Multi3'), M4 = await open('/m4?t=Multi4');
      await drawn();
      const idxM4 = ids().indexOf(M4);
      const mvRes = await T(`epoch.tabs.moveMany([${M1}, ${M3}], ${idxM4})`);
      const orderAfter = [M1, M2, M3, M4].map(id => ids().indexOf(id));
      check('311 tabs:move-many gathers and moves multi-selected tabs together', mvRes.ok && orderAfter[1] < orderAfter[0] && orderAfter[0] + 1 === orderAfter[2], { mvRes, orderAfter });

      // 3. Cross-window tab tear-off (drag out -> new Epoch window) preserves live DOM & JS state
      await m.wcOf(M1).executeJavaScript(`window.__epochKeep = 'alive-311'; true`);
      const wb1 = W1.win.getBounds();
      // Pick screen point well outside W1 and P0's window so tear-off spawns a new Epoch window
      const tearX = wb1.x + wb1.width + 260, tearY = wb1.y + 180;
      const captureDir = path.resolve(__dirname, '../../.render/tabdrag-312');
      fs.mkdirSync(captureDir, { recursive: true });
      const shot = async (name, wc) => {
        wc.debugger.attach();
        try {
          await wc.debugger.sendCommand('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
          const { data } = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true });
          fs.writeFileSync(path.join(captureDir, name + '.png'), Buffer.from(data, 'base64'));
          return 'data:image/png;base64,' + data;
        } finally { wc.debugger.detach(); }
      };
      const lift = () => T(`epoch.tabs.dragMove({ ids: [${M1}], screenX: ${tearX}, screenY: ${tearY} })`);
      m.activate(M1); await drawn();
      const { BaseWindow } = require('electron');
      const ignore = BaseWindow.prototype.setIgnoreMouseEvents;
      let transparentPanel;
      BaseWindow.prototype.setIgnoreMouseEvents = function (value, ...args) {
        if (value) transparentPanel = this;
        return ignore.call(this, value, ...args);
      };
      try { await lift(); } finally { BaseWindow.prototype.setIgnoreMouseEvents = ignore; }
      const ghost = mainExports.testDragGhost();
      check('312 hidden lift creates a nonfocusable, nonfullscreenable panel', ghost && ghost.win === transparentPanel && !ghost.win.isVisible() && !ghost.win.isFocusable() && !ghost.win.isFullScreenable());
      await ghost.ready;
      check('312 lift includes a thumbnail', await until(() => ghost.view.webContents.executeJavaScript('thumb.complete && thumb.naturalWidth > 0'), 700));
      await lift();
      await shot('lifted-card', ghost.view.webContents);
      check('312 heartbeat expiry destroys the panel', await until(() => ghost.win.isDestroyed(), 2500));
      await lift();
      await T('epoch.tabs.dragCancel()');
      check('312 explicit cancel removes the panel', !mainExports.testDragGhost());
      await lift();
      const tearRes = await T(`epoch.tabs.dragEnd({ ids: [${M1}, ${M3}], screenX: ${tearX}, screenY: ${tearY} })`);
      check('312 drop removes the panel', !mainExports.testDragGhost());
      const WT = await until(() => mainExports.windowsOf(PF)[1]);
      if (WT) await WT.shellReady;
      const wtTabs = WT ? WT.tabs.list().tabs.filter(t => !t.homeItem) : [];
      const keptM1 = wtTabs.find(t => t.url.includes('/m1'));
      const jsState = keptM1 ? await WT.tabs.wcOf(keptM1.id).executeJavaScript('window.__epochKeep') : null;
      check('311 dragging picked tabs out tears them off into a new Epoch window preserving live JS state',
        tearRes.ok && tearRes.mode === 'detach' && !!WT && wtTabs.length === 2 && !m.has(M1) && !m.has(M3) && jsState === 'alive-311',
        { tearRes, wtLen: wtTabs.length, jsState });

      // 4. Cross-window tab meld (drag in -> hover indicator + merge into target window at exact slot + close emptied source window!)
      if (WT && keptM1) {
        const keptM3 = wtTabs.find(t => t.url.includes('/m3'));
        const WTJ = js => WT.shellView.webContents.executeJavaScript(js, true);
        // Position W1 cleanly and compute screen point right over M2 in W1's top tab strip
        const m2Rect = await T(`(() => { const r = document.querySelector('.tab[data-id="${M2}"]').getBoundingClientRect(); return { x: r.left + 4, y: r.top + r.height / 2 }; })()`);
        const b1 = W1.win.getBounds();
        const dropX = Math.round(b1.x + m2Rect.x), dropY = Math.round(b1.y + m2Rect.y);
        for (const w of [WT, W1]) {
          const original = w.win.isFullScreen;
          w.win.isFullScreen = () => true;
          try {
            const hover = await WTJ(`epoch.tabs.dragMove({ ids: [${keptM1.id}], screenX: ${dropX}, screenY: ${dropY} })`);
            check('312 full-screen ' + (w === WT ? 'source' : 'target') + ' excludes meld', hover.mode === 'detach');
          } finally { w.win.isFullScreen = original; await WTJ('epoch.tabs.dragCancel()'); }
        }
        // Hover preview activates .meld-target and visible #dropIndicator on W1
        const hoverRes = await WTJ(`epoch.tabs.dragMove({ ids: [${keptM1.id}], screenX: ${dropX}, screenY: ${dropY} })`);
        const previewShown = await until(() => T(`document.getElementById('tabs').classList.contains('meld-target') && !document.getElementById('dropIndicator').hidden`), 3000);
        check('311 dragging a tab over another Epoch window shows live meld drop indicator', hoverRes.ok && hoverRes.mode === 'meld' && !!previewShown, hoverRes);

        const pill = mainExports.testDragGhost();
        await pill.ready;
        const pillOrigin = pill.win.getBounds();
        const layers = [await shot('meld-gap', bar), await shot('meld-pill', pill.view.webContents)];
        // Hidden windows have independent compositor surfaces. Reassemble their native positions.
        const combined = await T(`(async () => {
          const [strip, pill] = await Promise.all(${JSON.stringify(layers)}.map(async src => {
            const image = new Image(); image.src = src; await image.decode(); return image;
          }));
          const canvas = document.createElement('canvas');
          canvas.width = strip.width; canvas.height = strip.height;
          const ctx = canvas.getContext('2d'), scale = strip.width / innerWidth;
          ctx.drawImage(strip, 0, 0);
          ctx.drawImage(pill, ${pillOrigin.x - b1.x} * scale, ${pillOrigin.y - b1.y} * scale);
          return canvas.toDataURL();
        })()`);
        fs.writeFileSync(path.join(captureDir, 'meld.png'), Buffer.from(combined.split(',')[1], 'base64'));
        // Drop first tab (M1) into W1 -> melds live WebContentsView, keeps JS state, WT stays open with M3
        const meld1 = await WTJ(`epoch.tabs.dragEnd({ ids: [${keptM1.id}], screenX: ${dropX}, screenY: ${dropY} })`);
        const meldedM1 = await until(() => m.list().tabs.find(t => t.url.includes('/m1')));
        const keptAlive = meldedM1 ? await m.wcOf(meldedM1.id).executeJavaScript('window.__epochKeep') : null;
        const previewCleared = await until(() => T(`!document.getElementById('tabs').classList.contains('meld-target') && document.getElementById('dropIndicator').hidden`), 3000);
        check('311 dropping a tab into another Epoch window melds its live view at the slot and clears indicator',
          meld1.ok && meld1.mode === 'meld' && !!meldedM1 && keptAlive === 'alive-311' && !!previewCleared && mainExports.windowsOf(PF).length === 2,
          { meld1, keptAlive, wins: mainExports.windowsOf(PF).length });

        // Sole tab of WT dragged into empty desktop space repositions WT instead of failing
        const priorBounds = WT.win.getBounds();
        await WTJ(`epoch.tabs.dragMove({ ids: [${keptM3.id}], screenX: ${wb1.x + 30}, screenY: ${wb1.y + 240} })`);
        const moved = WT.win.getBounds();
        check('312 sole tab moves before release', moved.x !== priorBounds.x || moved.y !== priorBounds.y);
        const repoRes = await WTJ(`epoch.tabs.dragEnd({ ids: [${keptM3.id}], screenX: ${tearX + 40}, screenY: ${tearY + 40} })`);
        check('311 dragging the sole tab of a window into empty space repositions that window', repoRes.ok && repoRes.mode === 'reposition' && mainExports.windowsOf(PF).length === 2, repoRes);

        // Drop last remaining tab (M3) from WT into W1 -> melds M3 AND closes the emptied WT window!
        const wtClosed = new Promise(res => WT.win.once('closed', res));
        // The successful drop destroys WT's renderer. Observe the reply at the IPC handler so
        // it cannot race with disposal of the frame we just asked Epoch to close.
        const meld2 = await invoke('tabs:drag-end', WT.shellView.webContents, { ids: [keptM3.id], x: dropX, y: dropY });
        await wtClosed;
        check('311 melding the last tab of a window into another Epoch window closes the emptied source window',
          meld2.ok && meld2.mode === 'meld' && meld2.closedSource === true && mainExports.windowsOf(PF).length === 1 && m.list().tabs.some(t => t.url.includes('/m3')),
          { meld2, wins: mainExports.windowsOf(PF).length });

        // 5. Real pointer pull-down drag past the strip threshold tears a tab off into a brand-new Epoch window!
        m.activate(M4); await drawn();
        await T(`document.querySelector('.tab[data-id="${M4}"]')?.scrollIntoView({ behavior: 'instant', inline: 'center' }); true`);
        await sleep(60);
        // A drop or cancellation can scroll the strip. Reacquire the actual hit target
        // before each press instead of using a coordinate from four interactions ago.
        const locateM4 = () => until(() => T(`(() => {
          const el = document.querySelector('.tab[data-id="${M4}"]');
          if (!el) return false;
          const r = el.getBoundingClientRect(), x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
          if (!el.contains(document.elementFromPoint(x, y))) { el.scrollIntoView({ behavior:'instant', inline:'center' }); return false; }
          return { x, y, innerW: innerWidth, innerH: innerHeight };
        })()`));
        for (const reason of ['Escape', 'lost capture', 'return']) {
          const m4Rect = await locateM4();
          check('312 pointer targets M4 before ' + reason, !!m4Rect, m4Rect);
          bar.sendInputEvent({ type: 'mouseDown', x: m4Rect.x, y: m4Rect.y, button: 'left', clickCount: 1 });
          await sleep(40);
          for (const dy of [10, 26, 46, 70, 120]) {
            bar.sendInputEvent({ type: 'mouseMove', x: m4Rect.x + 12, y: m4Rect.y + dy, button: 'left', modifiers: ['leftbuttondown'] });
            await sleep(30);
          }
          // Hidden Chromium can coalesce native moves until release. Deliver the held
          // position to the captured pointer before inspecting the intermediate frame.
          const heldMove = (y, x = m4Rect.x + 12) => T(`document.querySelector('#tabs').dispatchEvent(new PointerEvent('pointermove', {
            bubbles:true, pointerId:1, buttons:1, clientX:${x}, clientY:${y}, screenX:${wb1.x+x}, screenY:${wb1.y+y} }))`);
          await heldMove(m4Rect.y + 120);
          const lifted = !!(await until(() => mainExports.testDragGhost(), 500));
          const sourceOrder = ids();
          if (reason === 'Escape') key(bar, 'Escape');
          if (reason === 'lost capture') await T("document.querySelector('#tabs').dispatchEvent(new Event('lostpointercapture'))");
          if (reason === 'return') {
            bar.sendInputEvent({ type: 'mouseMove', x: m4Rect.x, y: m4Rect.y, button: 'left', modifiers: ['leftbuttondown'] });
            await heldMove(m4Rect.y, m4Rect.x);
            await until(() => !mainExports.testDragGhost());
            await shot('source-gap', bar);
          }
          bar.sendInputEvent({ type: 'mouseUp', x: m4Rect.x, y: m4Rect.y, button: 'left', clickCount: 1 });
          check('312 panel removed after ' + reason, lifted && await until(() => !mainExports.testDragGhost()) && ids().join() === sourceOrder.join(), { lifted, held: m.has(M4), ghost: !!mainExports.testDragGhost() });
          await sleep(100);
        }
        const m4Rect = await locateM4();
        check('311 pointer targets M4 before detach', !!m4Rect, m4Rect);
        bar.sendInputEvent({ type: 'mouseDown', x: m4Rect.x, y: m4Rect.y, button: 'left', clickCount: 1 });
        await sleep(40);
        for (const yOff of [10, 26, 46, 70, 120]) {
          bar.sendInputEvent({ type: 'mouseMove', x: m4Rect.x + 12, y: m4Rect.y + yOff, button: 'left', modifiers: ['leftbuttondown'] });
          await sleep(30);
        }
        bar.sendInputEvent({ type: 'mouseUp', x: m4Rect.x + 12, y: m4Rect.y + 120, button: 'left', clickCount: 1 });
        const WP = await until(() => mainExports.windowsOf(PF)[1], 5000);
        check('311 real pointer drag below the tab strip tears the tab off into a new Epoch window', !!WP && WP.win.isClosable() && WP.win.isFocusable() && !m.has(M4) && WP.tabs.list().tabs.some(t => t.url.includes('/m4')), { wins: mainExports.windowsOf(PF).length, hasM4: m.has(M4), m4Rect, moved: WP?.tabs.list().tabs.map(t => t.url.split('/').pop()) });
      }
    }

    // ---------- security 1: deleting a profile with two windows closes both; none of its pages live on ----------
    const mine = () => webContents.getAllWebContents().filter(w => !w.isDestroyed() && profiles.ofWebContents(w) === PF).length;
    const live0 = mine(), n0 = mainExports.windowsOf(PF).length;
    if (mainExports.windowsOf(PF).length > 1) {
      const current = m.list().tabs.find(t => !t.homeItem);
      await T(`epoch.tabs.dragMove({ ids: [${current.id}], screenX: 12000, screenY: 12000 })`);
    }
    const closingGhost = mainExports.testDragGhost();
    r = await profiles.remove(PF.id);
    check('312 closing the source destroys its preview', !!closingGhost && closingGhost.win.isDestroyed());
    const gone = await until(() => mainExports.windowsOf(PF).length === 0 && mine() === 0, 8000);
    check('deleting a profile with two windows closes both, and none of its pages keep running', n0 === 2 && live0 > 0 && r.ok && !!gone && !profiles.get(PF.id),
      { n0, live0, r, left: mainExports.windowsOf(PF).length, pages: mine() });
  } finally {
    for (const X of mainExports.windowsOf(PF)) { try { if (!X.win.isDestroyed()) { const c = new Promise(res => X.win.once('closed', res)); X.win.close(); await c; } } catch {} }
    if (profiles.get(PF.id)) { try { await profiles.remove(PF.id); } catch {} }
    if (last0 && profiles.get(last0.id)) profiles.setLast(profiles.get(last0.id));
    server.close();
  }
};

/** Close group from its menu, as the owner clicks it. */
function closeGroup(P, m, gid) {
  const item = require('../tab-actions').groupMenuItems(m, gid, P).find(i => i.label === 'Close group');
  if (item) item.click();
}
