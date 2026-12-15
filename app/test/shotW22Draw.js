// Four captures of the whiteboard (§161): a diagram nested deep inside a shape, the canvas with a selection, a note
// showing a drawing, and the board beside the chat with the model's edit waiting for Keep or Undo.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const docs = require('../docs'), drawings = require('../drawings'), core = require('../pages/draw-core'), board = require('../board-tools'), store = docs.of(profile), plugins = require('../plugins').of(profile), looks = require('../looks');
  const chat = require('../chat-store').of(profile), settings = require('../settings-store').of(profile), W = require('../profiles').windowOf(profile), MAIN = drawings.MAIN, chatId = 'd2d2d2d2d2d2d2d2';
  const saved = { theme: plugins.data.theme, active: tabs.activeId(), ratio: settings.get('chatViewerRatio') }, fitted = [], opened = []; let note, fig;
  let seed = 22; const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const key = (wc, keyCode, modifiers = []) => { for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode, modifiers }); };
  // §225: scene readiness precedes the rAF paint; hidden captures need frames enabled even without input.
  const open = async id => { const tab = docs.openDrawing(W, id).tabId; opened.push(tab); await loaded(tab); const wc = tabs.wcOf(tab); wc.setBackgroundThrottling(false); await until('W22 board ready', () => wc.executeJavaScript('window.__drawReady === true')); await fit(wc, tabs.viewOf(tab).getBounds()); fitted.push(wc); wc.focus(); await wc.executeJavaScript("document.querySelector('.draw-canvas').focus(); true"); return { tab, wc }; };
  const flow = { add: [
    { ref: 'cart', type: 'rect', x: 0, y: 0, w: 150, h: 70, text: 'Cart' }, { ref: 'ask', type: 'diamond', x: 250, y: -15, w: 190, h: 100, text: 'Signed in?', stroke: 'accent' }, { ref: 'pay', type: 'pill', x: 540, y: 0, w: 150, h: 70, text: 'Pay', fill: 'tint' },
    { ref: 'sign', type: 'rect', x: 270, y: 190, w: 150, h: 70, text: 'Sign in', stroke: 'muted', dash: 'dashed' }, { ref: 'orders', type: 'cylinder', x: 560, y: 180, w: 110, h: 90, text: 'Orders', stroke: 'blue' },
    { type: 'frame', x: -50, y: -80, w: 800, h: 400, text: 'Checkout' }, { type: 'sticky', x: 800, y: -60, w: 150, h: 150, text: 'Guest path\nnext sprint', stroke: 'accent' },
    { type: 'arrow', from: 'cart', to: 'ask', route: 'elbow' }, { type: 'arrow', from: 'ask', to: 'pay', route: 'elbow', text: 'yes' }, { type: 'arrow', from: 'ask', to: 'sign', route: 'elbow', text: 'no', stroke: 'muted' }, { type: 'arrow', from: 'pay', to: 'orders', route: 'curve', stroke: 'blue' }] };
  try {
    plugins.configure({ theme: 'dot-dark' });
    // the canvas: a flow, with a whole smaller flow inside "Sign in"
    const made = board.edit(core.scene({ v: 2, elements: [] }), flow, rand).scene, sign = made.elements.find(e => e.text === 'Sign in'), ask = made.elements.find(e => e.text === 'Signed in?');
    const inner = core.flowElements(core.flow('Email -> Code -> Verified?\nVerified? -> Done'), { stroke: 'ink', width: 2, rough: 1 }, .01, { x: 0, y: 0 }, undefined, rand), ib = core.union(inner);
    const nested = inner.map(e => core.translate(e, sign.x + sign.w / 2 - ib.w / 2 - ib.x, sign.y + sign.h * .8 - ib.h / 2 - ib.y)), nb = core.union(nested);
    const first = store.drawings.main(); store.drawings.save(MAIN, { ...made, elements: [...made.elements, ...nested], camera: core.fit(nb, 1100, 700, .7) }, first.updatedAt);
    const { wc } = await open(MAIN), D = code => wc.executeJavaScript(code);
    await until('W22 dark Look', () => D("document.documentElement.dataset.epochTheme === 'dot-dark'"));
    await until('W22 inside Sign in', async () => { const s = await D('window.EpochDraw.state()'); return s.zoom > 20 && s.crumbs.at(-1) === 'Sign in'; }); await sleep(settle); await shoot(p + 'w22-draw-nested-dark');
    key(wc, '1', ['shift']);
    await until('W22 whole canvas', async () => (await D('window.EpochDraw.state()')).zoom < 2 && !(await D('window.EpochDraw.state()')).crumbs.length); await sleep(700);
    const at = await D(`(() => { const s = window.EpochDraw.state(), c = document.querySelector('.draw-canvas'); return [Math.round((${ask.x + ask.w / 2} - s.camera.x) * s.zoom + c.clientWidth / 2), Math.round((${ask.y + ask.h / 2} - s.camera.y) * s.zoom + c.clientHeight / 2)]; })()`);
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
    await until('W22 selection bar', () => D("window.EpochDraw.state().selected.length === 1 && !document.querySelector('.draw-context').hidden && document.querySelector('.draw-context').dataset.away === 'false'"));
    const toggleLibrary = () => D("document.querySelector('.draw-tool[aria-label=Library]').click(); true");
    await toggleLibrary();
    // Library previews use srcset. Wait for loaded thumbnails, including on high-density displays.
    await until('W22 library', () => D(`Array.from(document.querySelectorAll('.draw-library:not([hidden]) .draw-lib-item img'))
      .filter(img => img.complete && img.naturalWidth > 0 && img.naturalHeight > 0 && img.getClientRects().length).length >= 3`));
    await sleep(settle); await shoot(p + 'w22-draw-canvas-dark');
    await toggleLibrary();
    key(wc, 'Escape'); await D('window.EpochDocs.leave()');
    // the model's edit on the board beside the chat
    await chat.ready;
    chat._chats().unshift({ id: chatId, title: 'Checkout flow', at: Date.now(), createdAt: Date.now(), provider: '', model: '', messages: [
      { id: 'draw-user', role: 'user', text: 'Add the guest path to my checkout flow.', at: Date.now() },
      { id: 'draw-reply', role: 'assistant', text: 'Added a guest path from the sign-in question to payment.', at: Date.now() }] });
    settings.set('chatViewerRatio', .6);
    const chatTab = tabs.create({ url: require('../tabs').CHAT_URL }); opened.push(chatTab); await loaded(chatTab); const cwc = tabs.wcOf(chatTab), C = code => cwc.executeJavaScript(code);
    await until('W22 chat renderer', () => C("typeof viewer!=='undefined'&&!!viewer&&!!window.EpochDrawBoard"));
    await fit(cwc, tabs.viewOf(chatTab).getBounds()); fitted.push(cwc); await C(`openChat('${chatId}').then(()=>true)`);
    await board.session({ profile, consent: { ask: async () => true }, shown: () => true })('board_edit', { add: [{ ref: 'guest', type: 'rect', x: 270, y: -190, w: 150, h: 70, text: 'Guest checkout', stroke: 'green' }, { type: 'arrow', from: ask.id, to: 'guest', route: 'elbow', stroke: 'green', text: 'guest' }, { type: 'arrow', from: 'guest', to: made.elements.find(e => e.text === 'Pay').id, route: 'elbow', stroke: 'green' }] });
    require('../chat-viewer').session(profile, chatId, W, cwc).board(MAIN);
    await until('W22 board beside the chat', () => C("document.body.classList.contains('viewer-open') && !!document.querySelector('#viewerContent .viewer-board .draw-canvas') && document.querySelector('#viewerContent .draw-draft')?.hidden === false && document.querySelector('#viewerContent .draw-zoom-value').textContent !== ''"));
    await sleep(settle + 600); await shoot(p + 'w22-draw-chat-dark');
    await C("[...document.querySelectorAll('#viewerContent .draw-draft button')].find(b => b.textContent === 'Keep').click(); true"); await until('W22 draft kept', () => !docs.hasDraft(profile, MAIN));
    // a note that shows a drawing: the drawing's own page makes the picture when it saves
    plugins.configure({ theme: 'dot-light' });
    fig = store.drawings.add(); store.drawings.save(fig.id, board.edit(core.scene({ v: 2, elements: [] }), { add: flow.add.filter(a => !['frame', 'sticky'].includes(a.type)) }, rand).scene, fig.updatedAt);
    const drawn = await open(fig.id); key(drawn.wc, 'a', ['meta']); key(drawn.wc, 'Right'); key(drawn.wc, 'Left');
    await until('W22 note picture', () => /^epoch-asset:/.test(store.drawings.get(fig.id).preview || ''), 15000); await drawn.wc.executeJavaScript('window.EpochDocs.leave()');
    note = store.add({ title: 'Checkout redesign', markdown: '## Flow\n\nThe signed-out path sends people to sign in before they can pay.\n\n![](epoch-draw:' + fig.id + ')\n\nNext: test the guest path.\n' });
    const noteTab = docs.open(W, note.id).tabId; opened.push(noteTab); await loaded(noteTab); const nwc = tabs.wcOf(noteTab); await fit(nwc, tabs.viewOf(noteTab).getBounds()); fitted.push(nwc); await looks.apply(nwc, profile, 'docs');
    await until('W22 note figure', () => nwc.executeJavaScript("document.documentElement.dataset.epochTheme === 'dot-light' && !!document.querySelector('.doc-drawing img')?.src.startsWith('data:image/png;base64,') && document.querySelector('.doc-drawing img').naturalWidth > 0"));
    await sleep(settle); await shoot(p + 'w22-draw-note-light');
    // §181: the Boards canvas with a tab card (snapshot), a Notes page, a drawing and clipped words, in a frame
    { const { nativeImage } = require('electron'), n = 480 * 270, px = Buffer.alloc(n * 4);
      for (let i = 0; i < n; i++) { const x = i % 480, y = Math.floor(i / 480), sea = y > 150; px[i * 4] = sea ? 150 + x / 8 : 235; px[i * 4 + 1] = sea ? 120 + y / 6 : 214; px[i * 4 + 2] = sea ? 60 : 196; px[i * 4 + 3] = 255; }
      const shot = require('../docs-assets').put(profile, nativeImage.createFromBitmap(px, { width: 480, height: 270 }).toPNG()), B = drawings.BOARDS, b = store.drawings.boards();
      const card = (x, y, h, data) => ({ id: core.id(), type: 'card', x, y, w: 240, h, stroke: 'ink', width: 1, rough: 0, seed: 1, card: data });
      store.drawings.save(B, { v: 2, elements: [
        { id: core.id(), type: 'frame', x: -30, y: -50, w: 840, h: 480, stroke: 'muted', width: 1, rough: 0, seed: 1, text: 'Lisbon trip', size: 14 },
        card(0, 0, 210, { kind: 'link', url: 'https://harbour.example/rooms', title: 'Harbour hotel · rooms by the sea', sub: 'harbour.example', shot }),
        card(270, 0, 110, { kind: 'note', id: note.id, title: 'Checkout redesign', sub: 'The signed-out path sends people to sign in before they can pay.' }),
        card(270, 140, 210, { kind: 'draw', id: fig.id, title: 'Checkout flow', sub: 'Drawing', shot: store.drawings.get(fig.id).preview }),
        card(540, 0, 110, { kind: 'clip', url: 'https://guide.example/tram', title: 'Tram 28 guide', sub: 'Board at Martim Moniz before nine to get a seat by the window.' })], camera: { x: 390, y: 190, z: 1.1 } }, b.updatedAt);
      const { wc: bwc } = await open(B); await until('W22 board cards', () => bwc.executeJavaScript("document.title === 'Boards' && window.EpochDraw.state().count === 5"));
      const edges = store.drawings.get(B).scene.elements.map(e => [e.x + e.w / 2, e.y]);
      await until('W22 frame and four cards painted', () => bwc.executeJavaScript(`(() => {
        const c = document.querySelector('.draw-canvas'), ctx = c.getContext('2d'), s = window.EpochDraw.state(), r = devicePixelRatio || 1;
        if (c.width !== Math.round(c.clientWidth * r) || c.height !== Math.round(c.clientHeight * r)) return false;
        return ${JSON.stringify(edges)}.every(([x, y]) => {
          const px = Math.round(((x - s.camera.x) * s.zoom + c.clientWidth / 2) * r), py = Math.round(((y - s.camera.y) * s.zoom + c.clientHeight / 2) * r);
          const d = ctx.getImageData(px - 8, py - 3, 16, 6).data;
          return d.some((v, i) => i % 4 === 0 && d[i + 3] > 0 && Math.min(v, d[i + 1], d[i + 2]) < 240);
        });
      })()`));
      await sleep(settle + 400); await shoot(p + 'w22-draw-board-light');
      const cleared = store.drawings.get(B); store.drawings.save(B, { v: 2, elements: [] }, cleared.updatedAt); }
  } finally {
    for (const wc of fitted) if (!wc.isDestroyed()) { await wc.executeJavaScript('document.activeElement?.blur();true').catch(() => {}); await unfit(wc).catch(() => {}); }
    for (const tab of opened) if (tabs.has(tab)) { tabs.close(tab, { quiet: true }); await until('W22 tab closed', () => !tabs.has(tab)); }
    try { await chat.remove(chatId); } catch {}
    if (note && store.has(note.id)) { store.remove(note.id); store.hardDelete(note.id); }
    if (fig && store.drawings.has(fig.id)) store.drawings.remove(fig.id);
    try { docs.boardDraft(profile, MAIN, 'keep'); const d = store.drawings.get(MAIN); store.drawings.save(MAIN, { v: 2, elements: [] }, d.updatedAt); } catch {}
    settings.set('chatViewerRatio', saved.ratio); plugins.configure({ theme: saved.theme });
    if (tabs.has(saved.active)) tabs.activate(saved.active);
  }
};
