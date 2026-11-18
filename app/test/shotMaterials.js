// Forty-eight hidden material captures over local white/dark pages; no provider or owner data.
'use strict';
const MATERIALS = ['smoked', 'instrument', 'ink', 'phosphor'];
module.exports = async ({ p, profile, until, fit, unfit, shoot, sleep, settle }) => {
  const http = require('node:http'), plugins = require('../plugins').of(profile), store = require('../settings-store').of(profile);
  const saved = { theme: plugins.data.theme, layout: { ...plugins.data.layout }, sidebar: store.get('sidebar') };
  const server = http.createServer((req, res) => {
    const dark = req.url === '/dark';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>${dark ? 'Dark' : 'White'} page</title><style>body{margin:0;background:${dark ? '#101014' : '#fff'};color:${dark ? '#eee' : '#222'};font:16px system-ui}main{margin:70px auto;max-width:640px}h1{font-weight:500}</style><main><h1>Design journal</h1><p>Light, material and the spaces between.</p><button>Delete account</button></main>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port, fitted = new Set();
  let owner;
  try {
    const result = require('../main').newWindow(profile, m => m.create({ url: url + '/white' }));
    if (!result.ok) throw Error('Material shot window did not open');
    owner = require('../profiles').windowOf(profile);
    await owner.shellReady;
    const shell = owner.shellView.webContents, tabs = owner.tabs;
    const S = code => shell.executeJavaScript(code, true);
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
      await S('document.fonts.ready.then(() => true)');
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
      await until('material fixture ' + page, () => { const wc = tabs.wcOf(id); return !wc.isLoading() && wc.getURL() === url + '/' + page && wc.executeJavaScript("document.readyState === 'complete'"); });
    }
    for (const material of MATERIALS) {
      plugins.configure({ theme: 'dot-' + material });
      await until('material applied to shell', () => S(`document.documentElement.dataset.dotMaterial === ${JSON.stringify(material)}`));
      for (const page of ['white', 'dark']) {
        tabs.activate(ids[page]);
        await until('material active tab', () => S(`document.querySelector('#tabs .tab[aria-selected="true"] .t')?.textContent === ${JSON.stringify(page === 'white' ? 'White page' : 'Dark page')}`));
        const wc = tabs.wcOf(ids[page]); await fit(wc, tabs.viewOf(ids[page]).getBounds()); fitted.add(wc);
        await close(); await capture(material, 1, 'bar', page, false);
        shell.send('ui:focus', { target: 'command', text: '' });
        await until('material command focus', () => S("document.activeElement?.id === 'cmd' && document.activeElement.value === ''"));
        await shell.insertText('/');
        await until('material slash menu', () => visible('#menu'));
        await capture(material, 2, 'menu', page, true); await close();
        shell.send('ui:focus', { target: 'command', text: '' });
        await until('material query focus', () => S("document.activeElement?.id === 'cmd' && document.activeElement.value === ''"));
        await shell.insertText('design journal');
        await until('material suggestions', async () => await visible('#suggest') && await S("document.querySelectorAll('#suggest li').length > 0"));
        await capture(material, 3, 'suggest', page, true); await close();
        // Exercise the real confirm renderer with a synthetic request; no agent/provider is started.
        shell.send('agent:confirm', { id: 'materials-confirm', action: 'click', target: 'Delete account', reason: 'This action deletes the account.' });
        await until('material confirm', () => visible('#confirm'));
        await capture(material, 4, 'confirm', page, true); await close();
        await until('material shield available', () => visible('#blocked'));
        await S("document.getElementById('blocked').click(); true");
        await until('material shield', () => visible('#shieldMenu'));
        await capture(material, 5, 'shield', page, true); await close();
        shell.send('ui:focus', { target: 'tabs' });
        await until('material tab search', async () => await visible('#tabSearch') && await S("document.querySelectorAll('#tabResults li').length > 0"));
        await capture(material, 6, 'tabs', page, true); await close();
      }
    }
  } finally {
    for (const wc of fitted) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
    if (owner && !owner.win.isDestroyed()) owner.win.close();
    plugins.configure({ theme: saved.theme || 'dot-dark', layout: saved.layout }); store.set('sidebar', saved.sidebar);
    await new Promise(resolve => server.close(resolve));
  }
};
