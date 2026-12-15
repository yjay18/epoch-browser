// Phase 58: hidden native overlay views, local responsive pages and temporary profiles only.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, sleep, tabs, loaded, P0, mainExports, invoke }) => {
  const store = require('../settings-store').of(P0), sidebar = require('../sidebar');
  const wr = mainExports.windowOf(P0), saved = store.get('sidebar'), limiter = store.get('limiter'), active = tabs.activeId();
  const server = http.createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><title>Overlay fixture</title><style>body{margin:0}button{position:fixed;right:24px;top:180px}main{display:flex}aside{width:300px}article{flex:1}@media(max-width:899px){article{display:none}}</style><main><aside>Conversations</aside><article id="chat">Chat column</article></main><button id="page">Page action</button><script>window.clicks=0;page.onclick=()=>clicks++;</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`, ids = [];
  const exec = (view, code) => view.webContents.executeJavaScript(code);
  // The hidden test window delivers no synthetic input to a tab's DOM (sendInputEvent and CDP alike, checked during the
  // round-4 integration), so a page click is checked where it passes through Epoch: before-mouse-event sees the mouseDown
  // and no listener prevents it, so the page receives it in a real window.
  let downs = 0, prevented = 0;
  const pageClick = async wc => {
    if (!wc.__clickWatch) {
      wc.__clickWatch = true;
      wc.prependListener('before-mouse-event', (e, m) => { if (m.type !== 'mouseDown') return; downs++; const pd = e.preventDefault.bind(e); e.preventDefault = () => { prevented++; pd(); }; });
    }
    const p = await wc.executeJavaScript(`(r => ({x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2)}))(document.getElementById('page').getBoundingClientRect())`);
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 });
  };
  try {
    const id = tabs.create({ url }); ids.push(id); await loaded(id);
    store.set('sidebar', { enabled: true, panels: [{ id: 'overlayone', name: 'Messages', url, zoom: .8 }, { id: 'overlaytwo', name: 'Mail', url }] });
    await until(() => wr.sidebarView?.getVisible());
    const before = { ...tabs.viewOf(id).getBounds() }, pageZoom = tabs.wcOf(id).getZoomFactor();
    await S(`epoch.sidebar.open('overlayone')`);
    await until(() => wr.panels?.get('overlayone')?.webContents.getURL() === url && !wr.panels.get('overlayone').webContents.isLoading());
    const view = wr.panels.get('overlayone'), wc = view.webContents, bar = wr.panelBar;
    await until(() => !bar.webContents.isLoading() && exec(bar, `typeof sidebarState === 'object' && sidebarState.active === 'overlayone'`));
    check('58 overlay leaves the page bounds unchanged', JSON.stringify(tabs.viewOf(id).getBounds()) === JSON.stringify(before));
    const layers = wr.win.contentView.children;
    check('58 native panel layers sit above the unchanged page', layers.indexOf(view) > layers.indexOf(tabs.viewOf(id)) && layers.indexOf(bar) > layers.indexOf(view) && layers.indexOf(wr.panelDivider) > layers.indexOf(bar));
    check('58 52 px strip anchors the 760 px overlay', !!await until(() => wr.sidebarView.getBounds().width === 52 && view.getBounds().x === 52 && view.getBounds().width === 760));
    check('58 all compact header controls are accessible', await exec(bar, `['panelMore','panelPin','panelClose'].every(id => document.getElementById(id).checkVisibility() && document.getElementById(id).hasAttribute('aria-label')) && document.getElementById('panelPin').getAttribute('aria-pressed') === 'false'`));
    check('motion panel close uses the shared 28 px icon', await exec(bar, `(()=>{const n=document.getElementById('panelClose'),s=getComputedStyle(n);return n.textContent==='×'&&n.getAttribute('aria-label')==='Close'&&n.title==='Close (Esc)'&&s.width==='28px'&&s.height==='28px';})()`));
    await S(`epoch.sidebar.resize(820, false)`);
    check('58 panel zoom gives a responsive chat column room', !!await until(() => wc.getZoomFactor() === .8 && wc.executeJavaScript(`innerWidth >= 900 && getComputedStyle(document.getElementById('chat')).display !== 'none'`)));
    check('65 header offers zoom and reload in the overflow menu', await exec(bar, `!!document.getElementById('panelMore') && !document.getElementById('panelZoomOut')`));
    sidebar.action(wr, 'out');
    check('58 header zoom persists only this panel', !!await until(() => store.get('sidebar').panels[0].zoom === .75 && wc.getZoomFactor() === .75) && store.get('sidebar').panels[1].zoom === 1);
    wc.sendInputEvent({ type: 'keyDown', keyCode: '-', modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] });
    check('58 focused panel shortcut changes only its zoom', !!await until(() => wc.getZoomFactor() === .67) && tabs.wcOf(id).getZoomFactor() === pageZoom);
    await wc.executeJavaScript('window.reloadProof = true');
    sidebar.action(wr, 'reload');
    check('58 header reload reloads panel content', !!await until(() => !wc.isLoading() && wc.executeJavaScript(`window.reloadProof === undefined`)));
    await wc.executeJavaScript('window.reloadProof = true');
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'R', modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] });
    check('58 focused panel reload shortcut reloads content', !!await until(() => !wc.isLoading() && wc.executeJavaScript(`window.reloadProof === undefined`)));
    await exec(bar, `document.getElementById('panelPin').click(); true`);
    await until(() => wr.panelPinned);
    await pageClick(tabs.wcOf(id)); await sleep(150);
    check('58 a pinned overlay stays open on a page click, which reaches the page', !!await until(() => downs === 1) && prevented === 0 && wr.panelId === 'overlayone' && view.getVisible(),
      { panel: wr.panelId, visible: view.getVisible(), downs, prevented });
    tabs.wcOf(id).sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    check('58 Esc closes even a pinned panel from the page', !!await until(() => !wr.panelId && !view.getVisible()));
    await S(`epoch.sidebar.open('overlayone')`); wc.focus();
    // A hidden test window is never the key window, so Electron reports no focused WebContents: stand in for the focus the
    // owner's panel would have, and watch the page get it back.
    const electronWc = require('electron').webContents, realFocused = electronWc.getFocusedWebContents, pageWc = tabs.wcOf(id), realFocus = pageWc.focus;
    let pageFocused = 0;
    electronWc.getFocusedWebContents = () => wc; pageWc.focus = function (...a) { pageFocused++; return realFocus.apply(this, a); };
    try {
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      check('58 closing a focused panel returns typing to the page', !!await until(() => !wr.panelId && pageFocused > 0), { panel: wr.panelId, pageFocused });
    } finally { electronWc.getFocusedWebContents = realFocused; pageWc.focus = realFocus; }
    await S(`epoch.sidebar.open('overlaytwo')`); await S(`epoch.sidebar.open('overlayone')`);
    check('58 widths are remembered independently', !!await until(() => view.getBounds().x === 52 && view.getBounds().width === 820) && store.get('sidebar').panels[1].width === 760 && !wr.panelPinned);
    await pageClick(tabs.wcOf(id));
    check('58 an unpinned overlay hides on a page click, which still reaches the page', !!await until(() => !wr.panelId) && downs === 2 && prevented === 0, { panel: wr.panelId, downs, prevented });
    await S(`epoch.sidebar.open('overlayone')`);
    await exec(wr.sidebarView, `document.querySelector('#panelPins button[aria-label=Messages]').click(); true`);
    await until(() => !wr.panelId);
    check('58 clicking the same strip entry closes it', !wr.panelId);
    await S(`epoch.sidebar.open('${sidebar.PERFORMANCE}')`);
    await until(() => wr.performanceView?.getVisible() && !wr.performanceView.webContents.isLoading());
    const perf = wr.performanceView;
    check('58 Performance is the first strip entry', await exec(wr.sidebarView, `document.getElementById('sidebarStrip').firstElementChild.id === 'performanceOpen'`));
    check('58 Performance shows live dot gauges and steppers', !!await until(() => exec(perf, `document.querySelectorAll('.dot-gauge circle').length === 2 * (epochPerformance.DOTS + 4) && document.querySelectorAll('.dot-gauge circle.lit').length > 0 && /GB/.test(document.getElementById('ramUsage').textContent) && /%/.test(document.getElementById('cpuUsage').textContent) && performanceTimer != null`)));
    await exec(perf, `document.getElementById('ramEnabled').click(); true`);
    await until(() => store.get('limiter').ramGB > 0);
    await exec(perf, `document.querySelector('#ramLimit input').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true})); true`);
    check('58 RAM stepper configures the existing limiter below system capacity', !!await until(() => store.get('limiter').ramGB === require('../shell/performance-choices').ramChoices(require('node:os').totalmem() / 1024 ** 3).at(-1)[0]));
    await exec(perf, `document.getElementById('ramEnabled').click(); true`);
    check('65 RAM switch turns the limiter off independently of the budget', !!await until(() => store.get('limiter').ramGB === 0));
    check('58 web panels cannot invoke new owner actions', (await invoke('sidebar:action', wc, { op: 'pin' })).error === 'forbidden' && (await invoke('sidebar:open', wc, { id: sidebar.PERFORMANCE })).error === 'forbidden' && (await invoke('sidebar:edit', wc, { id: 'overlayone' })).error === 'forbidden' && (await invoke('sidebar:save', wc, {})).error === 'forbidden' && (await invoke('limiter:action', wc, { id, op: 'close' })).error === 'forbidden');
    check('65 Performance has a switch and stepper per limiter and available tab actions', await exec(perf, `['ramEnabled','cpuEnabled','sleepEnabled'].every(id => document.getElementById(id).getAttribute('role') === 'switch') && ['ramLimit','cpuLimit','performanceSleep'].every(id => document.querySelector('#' + id + ' [role=spinbutton]') && document.querySelectorAll('#' + id + ' .performance-arrows button').length === 2) && document.querySelector('#performanceTabs button[aria-label^="Close "]') !== null && !document.querySelector('#performanceTabs button[aria-label^="Sleep "]:disabled')`));
    const custom = tabs.create({ url: url + 'custom' }); ids.push(custom); await loaded(custom);
    await S(`epoch.sidebar.close(); epoch.sidebar.edit({tabId:${custom},url:${JSON.stringify(url + 'custom')}})`);
    await until(() => S(`!document.getElementById('panelEditor').hidden`));
    check('65 editor offers built-in dot glyphs', await S(`document.querySelectorAll('#panelIconPicker button').length >= 8`));
    await S(`document.getElementById('panelEditorName').value='Custom icon'; document.querySelector('#panelIconPicker [data-icon=heart]').click(); document.getElementById('panelColorEnabled').click(); document.getElementById('panelColor').value='#ff6a2b'; document.getElementById('panelEditorForm').requestSubmit(); true`);
    check('65 saving turns the tab into a profile panel', !!await until(() => !tabs.has(custom) && store.get('sidebar').panels.some(p => p.name === 'Custom icon' && p.icon.value === 'heart' && p.color === '#ff6a2b')));
    const customId = store.get('sidebar').panels.find(p => p.name === 'Custom icon').id;
    await S(`epoch.sidebar.edit({id:${JSON.stringify(customId)}})`);
    await until(() => S(`document.getElementById('panelEditorTitle').textContent === 'Edit panel'`));
    await S(`document.getElementById('panelEmoji').value='⭐'; document.getElementById('panelEmoji').dispatchEvent(new Event('input')); document.getElementById('panelEditorForm').requestSubmit(); true`);
    check('65 saved panel icons can be edited later', !!await until(() => store.get('sidebar').panels.find(p => p.id === customId)?.icon.kind === 'emoji'));
    await S(`epoch.sidebar.close()`);
    check('58 closed Performance stops polling: its view is freed (§95)', !!await until(() => !wr.performanceView && (!perf.webContents || perf.webContents.isDestroyed())) && !wr.win.contentView.children.includes(perf));
  } finally {
    await S('epoch.sidebar.close()'); store.set('sidebar', saved); store.set('limiter', limiter);
    for (const id of ids) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(active)) tabs.activate(active);
    await new Promise(resolve => server.close(resolve));
  }
};
