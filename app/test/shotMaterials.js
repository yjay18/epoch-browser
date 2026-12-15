// Hidden material captures over local white/dark pages and live-switched Home; no provider or owner data.
'use strict';
const MATERIALS = ['smoked', 'instrument', 'ink', 'phosphor'];
module.exports = async ({ p, profile, until, fit, unfit, shoot, sleep, settle }) => {
  const http = require('node:http'), plugins = require('../plugins').of(profile), store = require('../settings-store').of(profile);
  const H = require('../home-themes');
  const saved = { theme: plugins.data.theme, mode: plugins.data.mode, colors: structuredClone(plugins.data.colors), auto: structuredClone(plugins.data.auto), home: H.of(profile).state, layout: { ...plugins.data.layout }, sidebar: store.get('sidebar') };
  const server = http.createServer((req, res) => {
    const dark = req.url === '/dark';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>${dark ? 'Dark' : 'White'} page</title><style>body{margin:0;background:${dark ? '#101014' : '#fff'};color:${dark ? '#eee' : '#222'};font:16px system-ui}main{margin:70px auto;max-width:640px}h1{font-weight:500}</style><main><h1>Design journal</h1><p>Light, material and the spaces between.</p><button>Delete account</button></main>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port, fitted = new Set();
  // Electron may leave renderer promises pending in hidden/background views.
  const execute = async (wc, code, gesture = false) => {
    let timer;
    try {
      return await Promise.race([wc.executeJavaScript(code, gesture), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('material renderer script timed out')), 2000); })]);
    } finally { clearTimeout(timer); }
  };
  let owner, homeWC, homeThrottling;
  try {
    plugins.configure({ theme: 'dot-dark', auto: { ...saved.auto, mode: 'off' } });
    H.configure(profile, { theme: 'dotted', pinned: 'kinetic', shuffle: false });
    const result = require('../main').newWindow(profile, m => m.create({ url: url + '/white' }));
    if (!result.ok) throw Error('Material shot window did not open');
    owner = require('../profiles').windowOf(profile);
    await owner.shellReady;
    const shell = owner.shellView.webContents, tabs = owner.tabs;
    const S = code => execute(shell, code, true);
    const visible = selector => S(`(e => !!e && !e.hidden && e.getClientRects().length > 0)(document.querySelector(${JSON.stringify(selector)}))`);
    const press = keyCode => { for (const type of ['keyDown', 'keyUp']) shell.sendInputEvent({ type, keyCode }); };
    const close = async () => {
      shell.send('agent:confirm', { id: 'materials-confirm', settled: true });
      // Escape dismisses one surface at a time; wait on the renderer after each queued key.
      for (let i = 0; i < 4; i++) { press('Escape'); await S('true'); }
      await until('material menus closed', async () => !(await S(`['menu','suggest','agent','shieldMenu','tabSearch'].some(id => !document.getElementById(id).hidden)`)));
      await until('material overlay closed', () => owner.shellView.getBounds().height < 800);
      await S('document.activeElement?.blur(); true');
    };
    const capture = async (material, n, what, page, overlay) => {
      await until('material overlay geometry', () => (owner.shellView.getBounds().height === 800) === overlay);
      await fit(shell, owner.shellView.getBounds()); fitted.add(shell);
      await until('material shell fonts', () => S('document.fonts.status === "loaded"'));
      await sleep(settle);
      await shoot(p + `materials-${material}-${n}-${what}-${page}`, [], { on: owner });
    };
    owner.win.setContentSize(1280, 800); store.set('sidebar', { ...saved.sidebar, enabled: false });
    plugins.configure({ layout: { ...saved.layout, verticalTabs: false, position: 'top', compact: false, autoHide: false } });
    owner.win.emit('resize');
    if (!shell.debugger.isAttached()) shell.debugger.attach(); await shell.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }); fitted.add(shell);
    const ids = {};
    for (const page of ['white', 'dark']) {
      const id = ids[page] = tabs.create({ url: url + '/' + page });
      await until('material fixture ' + page, () => { const wc = tabs.wcOf(id); return !wc.isLoading() && wc.getURL() === url + '/' + page && execute(wc, "document.readyState === 'complete'"); });
    }
    const home = tabs.create({ homeDefault: false }); homeWC = tabs.wcOf(home);
    homeThrottling = homeWC.getBackgroundThrottling();
    await until('material Home loaded', () => !homeWC.isLoading() && execute(homeWC, '!!window.EpochThemeHost && !!document.querySelector(".dotted-clock")'));
    const homeLook = async (theme, look) => {
      await until('material Home live look ' + theme, () => execute(homeWC, `document.documentElement.dataset.epochTheme === ${JSON.stringify(theme)} && document.documentElement.dataset.dottedLook === ${JSON.stringify(look)}`));
    };
    const captureHome = async (name, look, theme = name === 'dotlight' ? 'dot-light' : 'dot-' + name) => {
      tabs.activate(home); homeWC.setBackgroundThrottling(false); await close(); await homeLook(theme, look);
      await fit(homeWC, tabs.viewOf(home).getBounds()); fitted.add(homeWC);
      await until('material Home fonts ' + name, () => execute(homeWC, 'document.fonts.status === "loaded"'));
      try {
        // Hidden hosts release their canvas; freeze renders synchronously without animation frames.
        await until('material Home freeze ' + name, () => execute(homeWC, `EpochThemeHost.freeze({ design: 'kinetic', look: document.documentElement.dataset.dottedLook, moment: 'launch', t: 1, shape: 1, state: 'start', time: ${Date.UTC(2026, 10, 5, 14, 22)} })`));
        await until('material Home frozen frame ' + name, () => execute(homeWC, 'window.__frameReady === true && EpochThemeHost.status().mounted && !!document.querySelector(".dotted-clock").textContent'));
        if (await execute(homeWC, 'EpochThemeHost.status().fallback')) throw Error('material Home fallback ' + name);
        await fit(shell, owner.shellView.getBounds()); fitted.add(shell);
        await sleep(settle); await shoot(p + `materials-${name}-7-home`, [], { on: owner });
      } finally { // an active, unthrottled Home keeps drawing its art and starves the shell in the full run
        await execute(homeWC, 'EpochThemeHost.freeze(null)').catch(() => {}); homeWC.setBackgroundThrottling(homeThrottling); tabs.activate(ids.white);
      }
    };
    for (const material of MATERIALS) {
      const native = ['instrument', 'ink'].includes(material) ? 'light' : 'dark', opposite = native === 'dark' ? 'light' : 'dark';
      for (const scenario of [
        { name: material, mode: native, kind: 'native' },
        { name: material + '-mode-' + opposite, mode: opposite, kind: 'mode' },
        { name: material + '-colours', mode: native, kind: 'colours' }
      ]) {
        plugins.configure({ theme: 'dot-dark', mode: 'dark', colors: {} }); await homeLook('dot-dark', 'dark');
        await until('material reset applied', () => S('document.documentElement.dataset.epochTheme === "dot-dark"'));
        const colors = scenario.kind === 'colours' ? { ['dot-' + material]: { main: '#2f6fed', second: '#3b5bdb' } } : {};
        plugins.configure({ theme: 'dot-' + material, mode: scenario.mode, colors });
        try { await until('material applied to shell', () => S(`document.documentElement.dataset.epochMaterial === ${JSON.stringify(material)} && document.documentElement.dataset.epochScheme === ${JSON.stringify(scenario.mode)}`)); }
        catch (e) { // say what the shell and the look store held, so a full-run-only stall can be diagnosed
          const shellState = await S('JSON.stringify({ theme: document.documentElement.dataset.epochTheme, material: document.documentElement.dataset.epochMaterial })').catch(x => 'shell unreachable: ' + x.message);
          let look = ''; try { look = require('../plugins').look(profile, new Date(), require('electron').nativeTheme.shouldUseDarkColors).theme; } catch (x) { look = 'look failed: ' + x.message; }
          throw Error(`${e.message}; shell ${shellState}; stored theme ${plugins.data.theme}; auto ${JSON.stringify(plugins.data.auto)}; look ${look}; enabled ${plugins.state('dot-' + material)?.enabled}`);
        }
        for (const page of scenario.kind === 'colours' ? ['white'] : ['white', 'dark']) {
          tabs.activate(ids[page]);
          await until('material active tab', () => S(`document.querySelector('#tabs .tab[aria-selected="true"] .t')?.textContent === ${JSON.stringify(page === 'white' ? 'White page' : 'Dark page')}`));
          const wc = tabs.wcOf(ids[page]); await fit(wc, tabs.viewOf(ids[page]).getBounds()); fitted.add(wc);
          await close(); if (scenario.kind === 'native') await capture(scenario.name, 1, 'bar', page, false);
          shell.send('ui:focus', { target: 'command', text: '' });
          await until('material command focus', () => S("document.activeElement?.id === 'cmd' && document.activeElement.value === ''"));
          await shell.insertText('/');
          await until('material slash menu', () => visible('#menu'));
          await capture(scenario.name, 2, 'menu', page, true); await close();
          if (scenario.kind === 'colours') continue;
          if (scenario.kind === 'native') {
            shell.send('ui:focus', { target: 'command', text: '' });
            await until('material query focus', () => S("document.activeElement?.id === 'cmd' && document.activeElement.value === ''"));
            await shell.insertText('design journal');
            await until('material suggestions', async () => await visible('#suggest') && await S("document.querySelectorAll('#suggest li').length > 0"));
            await capture(scenario.name, 3, 'suggest', page, true); await close();
          }
          if (scenario.kind === 'native' || page === 'dark') {
            // Exercise the real confirm renderer with a synthetic request; no agent/provider is started.
            shell.send('agent:confirm', { id: 'materials-confirm', action: 'click', target: 'Delete account', reason: 'This action deletes the account.' });
            await until('material confirm', () => visible('#confirm'));
            await capture(scenario.name, 4, 'confirm', page, true); await close();
          }
          if (scenario.kind !== 'native') continue;
          await until('material shield available', () => visible('#blocked'));
          await S("document.getElementById('blocked').click(); true");
          await until('material shield', () => visible('#shieldMenu'));
          await capture(scenario.name, 5, 'shield', page, true); await close();
          shell.send('ui:focus', { target: 'tabs' });
          await until('material tab search', async () => await visible('#tabSearch') && await S("document.querySelectorAll('#tabResults li').length > 0"));
          await capture(scenario.name, 6, 'tabs', page, true); await close();
        }
        if (scenario.kind !== 'colours') await captureHome(scenario.name, scenario.mode, 'dot-' + material);
      }
    }
    plugins.configure({ theme: 'dot-dark', mode: 'dark', colors: {} }); await homeLook('dot-dark', 'dark');
    plugins.configure({ theme: 'dot-light' });
    await until('Epoch light applied to shell', () => S('document.documentElement.dataset.epochTheme === "dot-light"'));
    await captureHome('dotlight', 'light');
    plugins.configure({ theme: 'dot-smoked', mode: 'dark', colors: {} });
    const settings = tabs.openSettings(); tabs.activate(settings); const settingsWC = tabs.wcOf(settings);
    await until('material Settings loaded', () => !settingsWC.isLoading() && execute(settingsWC, 'typeof openSettingsSection === "function"'));
    await until('material Settings Looks', () => execute(settingsWC, `openSettingsSection('looks'); document.getElementById('lookTheme').value === 'dot-smoked' && ['lookMode','lookMain','lookSecond'].every(id => { const e = document.getElementById(id); return !e.hidden && (e.closest('.seg') || e).getClientRects().length > 0; })`));
    await close(); await fit(settingsWC, tabs.viewOf(settings).getBounds()); fitted.add(settingsWC);
    await until('material Settings fonts', () => execute(settingsWC, 'document.fonts.status === "loaded"'));
    await fit(shell, owner.shellView.getBounds()); fitted.add(shell); await sleep(settle);
    await shoot(p + 'materials-settings-looks', [], { on: owner });
  } finally {
    if (homeWC && !homeWC.isDestroyed()) homeWC.setBackgroundThrottling(homeThrottling);
    for (const wc of fitted) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
    if (owner && !owner.win.isDestroyed()) owner.win.close();
    H.configure(profile, { theme: saved.home.theme, pinned: saved.home.pinned, shuffle: saved.home.shuffle });
    plugins.configure({ theme: saved.theme || 'dot-dark', mode: saved.mode, colors: saved.colors, auto: saved.auto, layout: saved.layout }); store.set('sidebar', saved.sidebar);
    server.closeAllConnections?.(); // keep-alive sockets from the pages would hold close() open until the run's timeout
    await new Promise(resolve => server.close(resolve));
  }
};
