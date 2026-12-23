// Phase A integration: hidden windows, local HTTP fixtures, throwaway profiles and no real permission grants.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, sleep, tabs, W, loaded, P0, PB, mainExports, invoke, visible }) => {
  const settings = require('../settings-store'), sidebar = require('../sidebar'), plugins = require('../plugins');
  const store = settings.of(P0), saved = Object.fromEntries(['sidebar', 'limiter', 'teaching', 'backgroundAgent', 'agentSites'].map(k => [k, store.get(k)]));
  const Wr = mainExports.windowOf(P0), active = tabs.activeId(), layoutSaved = { ...plugins.of(P0).data.layout }, ids = [];
  let inc, incSettings;
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><title>Phase A ${req.url}</title><meta name="viewport" content="width=device-width, initial-scale=1"><body><h1>Panel and tab fixture</h1><input id="field"><script>localStorage.setItem('phaseA','kept');</script></body>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const permissionStore = require('../permissions').of(P0), permissionFile = require('node:path').join(P0.dir, 'permissions.json');
  const onDisk = () => require('../store').readJson(permissionFile)?.origins?.[base];
  async function refusePermissionWrite(run) {
    const disk = require('../store'), original = disk.writePrivate;
    try {
      disk.writePrivate = (file,...args) => file === permissionFile ? false : original(file,...args);
      await run();
    } finally { disk.writePrivate = original; }
  }
  const make = async slug => { const id = tabs.create({ url: base + slug }); ids.push(id); await loaded(id); return id; };
  try {
    const first = await make('/one'), second = await make('/two'); tabs.activate(first);
    check('A reload is at the left and the dot-art shield at the right', await S(`(t => t.firstElementChild.id === 'reload' && t.querySelector('#blocked').compareDocumentPosition(t.querySelector('#cmd')) & Node.DOCUMENT_POSITION_PRECEDING)(document.querySelector('#term'))`)
      && await S(`document.querySelector('#blocked use').getAttribute('href') === '#g-shield'`));
    await S(`document.querySelector('#blocked').click(); true`);
    check('A shield uses the overlay and exposes permissions, zoom, data and safety', !!await until(() => S(`!document.querySelector('#shieldMenu').hidden && document.querySelectorAll('#sitePermissions select').length === 0 && document.querySelector('#siteAllPermissions').textContent === 'All permissions…' && document.querySelector('#shieldDomain').textContent === new URL(active().url).host && document.querySelector('#siteSafe').textContent === 'Safe Browsing · On'`)) && Wr.overlayOpen);
    const target = { tabId: first, url: base + '/one' };
    let r = await S(`epoch.site.set(${JSON.stringify(target)}, {op:'permission',permission:'notifications',value:'deny'})`);
    check('A permission edits use the existing store', r.ok && require('../permissions').of(P0).origins.get(base)?.notifications === 'deny', r);
    await loaded(first);
    await S("closeShield();document.querySelector('#blocked').click();true");
    const shell = Wr.shellView.webContents;
    shell.sendInputEvent({ type:'keyDown', keyCode:'Right' });
    shell.sendInputEvent({ type:'keyUp', keyCode:'Right' });
    check('405 Arrow keys move from Page to Access and expose a saved block before the site asks again',
      !!await until(() => S("document.activeElement.id === 'siteAccessTab' && document.activeElement.getAttribute('aria-selected')==='true' && document.querySelector('#sitePage').hidden && document.querySelector('#sitePermissions select[data-permission=notifications]')?.value==='deny'")) &&
      !require('../permissions').usedFor(W(first),base).includes('notifications'));
    const choose = value => S("(()=>{const s=document.querySelector('#sitePermissions select[data-permission=notifications]');s.value='"+value+"';s.dispatchEvent(new Event('change'));return true})()");
    await refusePermissionWrite(async () => {
      await choose('allow');
      check('406 Refused allow restores the previous block in Access', !!await until(() => S("document.getElementById('siteMessage').textContent.includes('No new access') && document.querySelector('#sitePermissions select')?.value==='deny'")) &&
        permissionStore.origins.get(base)?.notifications==='deny' && onDisk()?.notifications==='deny');
      await choose('ask');
      check('406 Ask applies for the session and exposes Retry save', !!await until(() => S("document.getElementById('siteSavePermissions').checkVisibility() && !document.getElementById('siteSavePermissions').disabled")) &&
        !permissionStore.origins.has(base) && onDisk()?.notifications==='deny');
    });
    await S("document.getElementById('siteSavePermissions').click();true");
    check('406 A retry persists the choice without the refused allowance', !!await until(() => S("!document.getElementById('sitePending').checkVisibility() && !document.getElementById('siteClear').disabled")) &&
      !permissionStore.pending.has(base) && !onDisk());
    r = await S(`epoch.site.set(${JSON.stringify(target)}, {op:'zoom',value:'in'})`);
    check('A zoom uses nav-extras and resets', r.ok && W(first).getZoomFactor() > 1);
    await S(`epoch.site.set(${JSON.stringify(target)}, {op:'zoom',value:'reset'})`);
    r = await S(`epoch.site.set(${JSON.stringify(target)}, {op:'clear'})`);
    check('A site clearing requires confirmation in main', !r.ok && await W(first).executeJavaScript(`localStorage.getItem('phaseA') === 'kept'`));
    await W(first).session.cookies.set({ url: base, name: 'phaseA-clear', value: 'local-only' });
    const otherOrigin = base.replace('127.0.0.1', 'localhost');
    await W(first).session.cookies.set({ url: otherOrigin, name: 'phaseA-keep', value: 'local-only' });
    await S(`document.querySelector('#siteClear').click(); true`);
    check('A site clearing opens with Cancel focused and the site in view', await S("document.activeElement.id==='siteClearNo' && document.getElementById('shieldDomain').checkVisibility() && !document.getElementById('siteAgent').checkVisibility() && !document.getElementById('shieldReadingSave').checkVisibility()"));
    shell.sendInputEvent({ type:'keyDown', keyCode:'Escape' });
    shell.sendInputEvent({ type:'keyUp', keyCode:'Escape' });
    check('405 Escape keeps the site data and returns keyboard focus to the button on Access', !!await until(() => S("document.activeElement.id==='siteClear' && document.querySelector('#siteClearConfirm').hidden && !shieldMenu.hidden")) &&
      (await W(first).session.cookies.get({ url:base, name:'phaseA-clear' })).length===1);
    await S("document.getElementById('siteClear').click(); true");
    await S(`document.querySelector('#siteClearYes').click(); true`);
    check('A confirmed clearing removes this site cookies and keeps another host', !!await until(async () => !(await W(first).session.cookies.get({ url: base, name: 'phaseA-clear' })).length)
      && (await W(first).session.cookies.get({ url: otherOrigin, name: 'phaseA-keep' })).length === 1);
    await loaded(first);
    tabs.activate(second);
    r = await S(`epoch.site.set(${JSON.stringify(target)}, {op:'clear',confirmed:true})`);
    check('A a stale shield cannot clear another tab', !r.ok);
    check('A web pages cannot invoke site or limiter IPC', (await invoke('site:set', W(second), { ...target, op: 'agent', value: 'never' })).error === 'forbidden'
      && (await invoke('limiter:status', W(second))).error === 'forbidden');
    tabs.activate(first); await S(`closeShield(); run('/sidebar')`);
    check('A /sidebar enables the initially optional strip', !!await until(() => Wr.sidebarView?.getVisible()) && store.get('sidebar').enabled);
    check('A row 1 has a sidebar button beside chat', await S(`document.querySelector('#sidebarToggle').nextElementSibling.id === 'chat' && document.querySelector('#sidebarToggle').title === 'Sidebar  ⌘⇧S' && document.querySelector('#sidebarToggle').getAttribute('aria-pressed') === 'true'`));
    await S(`document.querySelector('#sidebarToggle').click(); true`);
    check('A sidebar button closes the strip and clears pressed', !!await until(() => !store.get('sidebar').enabled && S(`document.querySelector('#sidebarToggle').getAttribute('aria-pressed') === 'false'`)));
    await S(`document.querySelector('#sidebarToggle').click(); true`);
    await until(() => store.get('sidebar').enabled);
    const menu = require('electron').Menu.getApplicationMenu(), accelerators = menu.items.flatMap(i => i.submenu?.items || []);
    check('A sidebar has one unclashed shortcut', accelerators.filter(i => i.accelerator === 'CmdOrCtrl+Shift+S').length === 1);
    store.set('sidebar', { enabled: true, width: 400, panels: [{ id: 'fixture', name: 'Messages', url: base + '/panel' }] });
    r = await S(`epoch.sidebar.open('fixture')`);
    check('A panel opens in a separate sandboxed view beside the page', r.ok && !!await until(() => Wr.panels?.get('fixture')?.webContents.getURL() === base + '/panel'));
    const panel = Wr.panels.get('fixture'), wc = panel.webContents;
    await until(() => !wc.isLoading());
    check('A panels share tab security and Chrome hints without an Epoch API', await wc.executeJavaScript(`typeof epoch === 'undefined' && typeof require === 'undefined' && !/Electron|Epoch\\//.test(navigator.userAgent) && !!navigator.userAgentData`)
      && wc.getLastWebPreferences().sandbox && wc.getLastWebPreferences().contextIsolation && !wc.getLastWebPreferences().nodeIntegration);
    check('A panels never enter tabs, page adapters or MCP targets', require('../tabs').managerOf(wc) === null && tabs.idOf(wc) === null
      && (await invoke('site:get', wc, target)).error === 'forbidden');
    const handle = Wr.panelDivider.webContents;
    await until(() => !handle.isLoading() && handle.executeJavaScript(`document.documentElement.dataset.surface === 'panelresize'`));
    const resize = code => handle.executeJavaScript(code);
    await resize(`document.getElementById('panelResize').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight',bubbles:true})); true`);
    check('panels: the divider supports keyboard resizing and saves only this profile', !!await until(() => store.get('sidebar').panels[0].width === 780 && panel.getBounds().width === 780), { saved: store.get('sidebar').panels[0].width, bounds: panel.getBounds() });
    await resize(`dispatchEvent(new MouseEvent('dblclick')); true`);
    check('panels: double-click resets the width and removes the slider', !!await until(() => store.get('sidebar').panels[0].width === 760) && await resize(`!document.getElementById('panelWidth')`));
    check('panels: web pages cannot resize owner chrome', (await invoke('sidebar:resize', wc, { width: 600 })).error === 'forbidden');
    await wc.session.cookies.set({ url: base, name: 'phaseA-panel', value: 'test-only', expirationDate: Date.now() / 1000 + 3600 });
    check('A panel cookies are shared with tabs and isolated from other profiles', (await W(first).session.cookies.get({ name: 'phaseA-panel' })).length === 1
      && (!PB || !(await sidebar.sessionFor(PB, 'fixture').cookies.get({ name: 'phaseA-panel' })).length));
    await S(`epoch.sidebar.close()`); await S(`epoch.sidebar.open('fixture')`);
    check('A closing and reopening keeps the panel session', Wr.panels.get('fixture') === panel && (await wc.session.cookies.get({ name: 'phaseA-panel' })).length === 1);
    check('A panels use the persistent profile session', wc.session === require('../spaces').of(P0).sessionFor(tabs.currentSpace()));
    plugins.of(P0).configure({ layout: { position: 'top', verticalTabs: true, autoHide: false, compact: false } });
    check('A sidebar sits between the side tabs and the page', !!await until(() => Wr.tabRail?.getVisible() && Wr.tabRail.getBounds().x === 0 && Wr.sidebarView.getBounds().x === 232 && panel.getBounds().x === 284));
    const inRail = js => Wr.tabRail.webContents.executeJavaScript(js, true);
    await until(() => inRail(`!!document.querySelector('.rail-foot #sidebarToggle')`).catch(() => false));
    await inRail(`document.querySelector('#sidebarToggle').click(); true`);
    check('A sidebar button works in the side tabs', !!await until(() => !store.get('sidebar').enabled && tabs.viewOf(tabs.activeId()).getBounds().x === 232));
    await inRail(`document.querySelector('#sidebarToggle').click(); true`);
    await until(() => store.get('sidebar').enabled); await S(`epoch.sidebar.open('fixture')`);
    plugins.of(P0).configure({ layout: { position: 'bottom', verticalTabs: false, autoHide: false, compact: false } });
    await S(`document.querySelector('#sidebarToggle').click(); true`);
    check('A sidebar button works in the bottom bar', !!await until(() => !store.get('sidebar').enabled && S(`document.documentElement.classList.contains('bar-bottom') && document.querySelector('#sidebarToggle').getBoundingClientRect().width > 0`)));
    await S(`document.querySelector('#sidebarToggle').click(); true`); await until(() => store.get('sidebar').enabled);
    plugins.of(P0).configure({ layout: { position: 'top', verticalTabs: true, autoHide: false, compact: false } });
    await S(`epoch.sidebar.open('fixture')`);
    tabs.split(first, second);
    check('A split panes keep their frame under the overlay', !!await until(() => Wr.tabs.viewOf(first).getBounds().x === 284 && Wr.tabs.viewOf(second).getBounds().x > Wr.tabs.viewOf(first).getBounds().x));
    tabs.unsplit(first); tabs.activate(first); // leaving the split shows its other side; the checks below act on first with second hidden
    mainExports.toggleFullScreen(P0, true);
    check('A sidebar and panel survive macOS full screen layout', Wr.sidebarView.getVisible() && panel.getVisible());
    mainExports.toggleFullScreen(P0, false);
    await S(`epoch.sidebar.close(); epoch.sidebar.quick()`);
    check('A quick settings links to Performance and keeps Phase B controls', !!await until(() => S(`!document.querySelector('#quickSettings').hidden && !!window.epochQuickSettings && !!document.querySelector('#quickPerformance')`))
      && await S(`!document.querySelector('#quickReader').hidden && !document.querySelector('#quickTranslate').hidden`));
    check('65 quick settings has purpose groups, switches and one panel link', await S(`document.querySelectorAll('#quickSettings fieldset').length === 3 && document.querySelectorAll('#quickSettings input[type=checkbox]:not([role=switch])').length === 0 && document.getElementById('readingLanguage').tagName === 'SELECT' && document.getElementById('quickManage').textContent === 'Manage panels' && !document.getElementById('panelPresets')`));
    check('motion quick settings keeps reading actions with the page without dimming', await S(`document.getElementById('quickReadingSave').closest('fieldset').id==='quickPage' && !document.body.classList.contains('dimmed') && ['bookmarkFolder','readingLanguage'].every(id=>document.getElementById(id).hidden && document.getElementById(id+'Button').getAttribute('aria-haspopup')==='listbox')`));
    await S(`document.getElementById('quickManage').click(); true`);
    const panelSettings = tabs.activeId(), ps = tabs.wcOf(panelSettings);
    await until(() => ps.executeJavaScript(`!!document.querySelector('#sidebarPresets button')`));
    await ps.executeJavaScript(`openSettingsSection('sidebar'); true`);
    check('A panel management shows five named presets with Custom collapsed', await ps.executeJavaScript(`document.querySelectorAll('#sidebarPresets button').length === 5 && !document.querySelector('#sidebarCustom').open`));
    store.set('sidebar', { ...store.get('sidebar'), panels: [...store.get('sidebar').panels, { id: 'addedpreset', name: 'Instagram', url: 'https://www.instagram.com/' }] });
    check('A an existing preset is marked Added', !!await until(() => ps.executeJavaScript(`document.querySelector('#sidebarPresets button[data-url="https://www.instagram.com/"]').disabled && document.querySelector('#sidebarPresets button[data-url="https://www.instagram.com/"] small').textContent === 'Added'`)));
    await ps.executeJavaScript(`document.querySelector('#sidebarCustom').open = true; document.querySelector('#sidebarName').value = 'Local panel'; document.querySelector('#sidebarUrl').value = ${JSON.stringify(base + '/custom-panel')}; document.querySelector('#sidebarAdd').requestSubmit(); true`);
    check('A Custom still adds a local web panel', !!await until(() => store.get('sidebar').panels.some(p => p.name === 'Local panel')));
    tabs.close(panelSettings); tabs.activate(first);
    await S(`epoch.sidebar.close(); epoch.sidebar.quick()`);
    await until(() => S(`!document.querySelector('#quickSettings').hidden`));
    await S(`document.querySelector('#quickTeach').click(); true`);
    check('A teaching is stored only in this profile', !!await until(() => store.get('teaching').recording) && (!PB || settings.of(PB).get('teaching').recording === false));
    await S(`document.querySelector('#quickBookmark').click(); true`);
    check('A Add bookmark works', !!await until(() => require('../bookmarks').of(P0).list(tabs.currentSpace()).some(b => b.url === base + '/one')));
    // An offscreen view (screenshot mode) drops to 5 fps; an onscreen one, as here, gets Chromium's background throttling.
    const off = W(second).isOffscreen(), frameRate = W(second).getFrameRate(), throttling = W(second).getBackgroundThrottling();
    if (!off) W(second).setBackgroundThrottling(false);
    const throttled = () => off ? W(second).getFrameRate() === 5 : W(second).getBackgroundThrottling();
    await S(`document.querySelector('#quickPerformance').click(); true`);
    await until(() => Wr.performanceView?.getVisible());
    await until(() => Wr.performanceView.webContents.executeJavaScript(`typeof resourceState === 'object' && !!resourceState`));
    await Wr.performanceView.webContents.executeJavaScript(`if (!document.getElementById('cpuEnabled').checked) document.getElementById('cpuEnabled').click(); true`);
    check('A the CPU toggle throttles an eligible hidden view', !!await until(() => store.get('limiter').cpu && throttled()));
    await Wr.performanceView.webContents.executeJavaScript(`document.querySelector('#cpuLimit [role=spinbutton]').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true})); true`);
    check('A the CPU stepper saves High through the existing limiter', !!await until(() => store.get('limiter').cpu === 3));
    tabs.activate(second);
    check('A foreground activation restores frame rate', off ? W(second).getFrameRate() === frameRate : !W(second).getBackgroundThrottling());
    if (!off) W(second).setBackgroundThrottling(throttling);
    store.set('limiter', saved.limiter); tabs.activate(first);
    await S(`epoch.sidebar.close(); epoch.sidebar.quick()`);
    await until(() => S(`!document.querySelector('#quickSettings').hidden`));
    permissionStore.remember(base, ['notifications'], 'deny');
    await S(`document.querySelector('#quickManage').click(); true`);
    const manage = await until(() => tabs.list().tabs.find(t => t.id === tabs.activeId() && t.internal === 'settings'));
    check('A Manage opens the sidebar settings', !!manage);
    if (manage) {
      await loaded(manage.id);
      const admin = code => W(manage.id).executeJavaScript(code, true);
      const find = label => "[...document.querySelectorAll('#perms button')].find(b=>b.getAttribute('aria-label')===" + JSON.stringify(label + base) + ")";
      const revoke = find('Forget notifications for '), retry = find('Retry permission changes for ');
      await until(() => admin('!!' + revoke));
      await admin("(()=>{const header=document.querySelector('#h-permissions button');if(header.getAttribute('aria-expanded')!=='true')header.click();return true})()");
      await refusePermissionWrite(async () => {
        await admin(revoke + '.click();true');
        check('406 Settings keeps a failed revocation visible after the last choice is removed', !!await until(() => admin(retry + '?.checkVisibility()')) &&
          !permissionStore.origins.has(base) && onDisk()?.notifications==='deny');
      });
      await admin(retry + '.click();true');
      check('406 Settings retries without reviving an old grant', !!await until(() => admin('!' + retry + " && document.getElementById('st-permissions').textContent.includes('saved')")) && !onDisk());
      tabs.close(manage.id, { quiet: true }); tabs.activate(first);
    }
    await S(`epochPhaseA.closeQuick(); true`);
    const old = W(second); await old.executeJavaScript(`history.pushState({},'', '/two-next'); true`); await sleep(50);
    const history = old.navigationHistory.getAllEntries();
    check('A active tabs cannot sleep', await tabs.discard(first) === false);
    check('A background tabs sleep and retain their strip entry', await tabs.discard(second) && !!tabs.list().tabs.find(t => t.id === second)?.sleeping && old.isDestroyed() && tabs.activeId() === first);
    check('A sleeping tabs have a quiet visual state', !!await until(() => S(`document.querySelector('.tab:not(.leaving)[data-id="${second}"]')?.classList.contains('sleeping')`)));
    tabs.activate(second); await until(() => W(second).getURL() === base + '/two-next' && !W(second).isLoading());
    check('A waking restores navigation history', W(second).navigationHistory.getAllEntries().length === history.length && W(second).navigationHistory.canGoBack());
    tabs.activate(second);
    // A real unload handler is vetoed silently. Input activation is native, not page-script attestation.
    W(second).sendInputEvent({ type: 'mouseDown', x: 10, y: 10, button: 'left', clickCount: 1 });
    W(second).sendInputEvent({ type: 'mouseUp', x: 10, y: 10, button: 'left', clickCount: 1 });
    await W(second).executeJavaScript(`onbeforeunload = e => { e.preventDefault(); e.returnValue = ''; }; true`, true);
    tabs.activate(first);
    check('A beforeunload protects unsaved changes without a Leave sheet', await tabs.discard(second) === false && !W(second).isDestroyed());
    await W(second).executeJavaScript(`onbeforeunload = null; true`);
    const home = tabs.homeTab({ create: true }); tabs.activate(home);
    check('A the start page has no shield', !!await until(() => S(`document.querySelector('#blocked').hidden`)));
    incSettings = settings.of(P0).get('sidebar');
    const opened = await require('../incognito').open(P0); inc = mainExports.windowOf(require('../incognito').childOf(P0));
    if (opened.ok && inc) {
      const I = js => inc.shellView.webContents.executeJavaScript(js);
      await until(() => I("typeof epoch?.sidebar?.state === 'function'"));
      check('A incognito has no panels and cannot enable persistence', !(await I('epoch.sidebar.state()')).enabled && (await I('epoch.sidebar.toggle()')).error === 'incognito'
        && (await I(`epoch.sidebar.open('fixture')`)).error === 'incognito' && (await I(`epoch.sidebar.action('pin')`)).error === 'incognito' && JSON.stringify(store.get('sidebar')) === JSON.stringify(incSettings));
    } else check('A incognito fixture opened', false, opened);
  } finally {
    if (inc?.win && !inc.win.isDestroyed()) inc.win.close();
    await S(`epochPhaseA.closeQuick(); closeShield(); true`);
    for (const [k, v] of Object.entries(saved)) store.set(k, v);
    plugins.of(P0).configure({ layout: layoutSaved });
    for (const id of ids) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(active)) tabs.activate(active);
    const permissions = require('../permissions').of(P0); permissions.origins.delete(base); permissions.save();
    require('../bookmarks').of(P0).remove(base + '/one', tabs.currentSpace());
    server.close();
  }
};
