// Nine hidden captures in a separate temporary window; no sound, canvases or external actions.
'use strict';
module.exports = async ({ p, profile, win, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), media = require('../media-player'), mediaState = require('../media-state'), profiles = require('../profiles');
  const store = require('../settings-store').of(profile);
  const saved = { theme: plugins.data.theme, layout: { ...plugins.data.layout }, sidebar: store.get('sidebar') }, site = await require('./w6-media-fixture').create();
  const external = require('electron').shell, openExternal = external.openExternal, showItemInFolder = external.showItemInFolder;
  external.openExternal = async () => {}; external.showItemInFolder = () => {};
  const result = require('../main').newWindow(profile, m => m.create({ url: site.url + '/blank' }));
  if (!result.ok) { external.openExternal = openExternal; external.showItemInFolder = showItemInFolder; await site.close(); throw Error('W6 shot window did not open'); }
  const owner = profiles.windowOf(profile), tabs = owner.tabs, fitted = new Set();
  const S = code => owner.shellView.webContents.executeJavaScript(code, true);
  const capture = async name => { await sleep(settle); await shoot(p + 'w6-tabs-' + name, [], { on: owner }); };
  const make = async route => { const id = tabs.create({ url: site.url + route }); await until('W6 fixture ready', () => { const wc = tabs.wcOf(id); return !wc.isLoading() && wc.getURL() === site.url + route && wc.executeJavaScript("document.readyState === 'complete'"); }); return id; };
  try {
    await owner.shellReady; store.set('sidebar', { ...saved.sidebar, enabled: false }); owner.win.setContentSize(...win.getContentSize());
    plugins.configure({ layout: { ...saved.layout, verticalTabs: false, position: 'top', compact: false, autoHide: false } }); owner.win.emit('resize');
    await fit(owner.shellView.webContents, owner.shellView.getBounds()); fitted.add(owner.shellView.webContents);
    const front = await make('/blank'), a = await make('/blank'), b = await make('/blank'), c = await make('/blank');
    tabs.pin(a, true); tabs.activate(front);
    await fit(tabs.wcOf(front), tabs.viewOf(front).getBounds()); fitted.add(tabs.wcOf(front));
    for (const [id, title] of [[a, 'Pinned'], [front, 'Home'], [b, 'Design journal'], [c, 'Reading list']]) await tabs.wcOf(id).executeJavaScript(`document.title=${JSON.stringify(title)};true`);
    for (const mode of ['dark', 'light']) { plugins.configure({ theme: 'dot-' + mode }); await capture('dividers-' + mode); }
    await capture('plus-after-last');
    const group = tabs.group([b, c], { name: 'AI', color: '#ff6a2b' });
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode }); tabs.updateGroup(group, { collapsed: false }); await capture('groups-expanded-' + mode);
      tabs.updateGroup(group, { collapsed: true }); await capture('groups-collapsed-' + mode);
    }
    plugins.configure({ theme: 'dot-dark' });
    const beep = await make('/beep'), bw = tabs.wcOf(beep); bw.setAudioMuted(true); await until('W6 beep ready', () => bw.executeJavaScript('media.readyState >= 2'));
    await bw.executeJavaScript('media.play().then(()=>true)', true); tabs.activate(front); await mediaState.reconcile(bw); await media.refresh(owner);
    if ((await media.state(owner))?.tabId === beep) throw Error('A beep created a player');
    await capture('beep-hidden'); await until('W6 beep ended', () => bw.executeJavaScript('media.ended'));
    const long = await make('/long'), lw = tabs.wcOf(long); lw.setAudioMuted(true); await until('W6 long media ready', () => lw.executeJavaScript('media.readyState >= 2'));
    await lw.executeJavaScript('media.play().then(()=>true)', true); tabs.activate(front);
    await until('W6 long media player', async () => { await mediaState.reconcile(lw); await media.refresh(owner); return (await media.state(owner))?.tabId === long && await S(`!document.querySelector('#term .mini-player')`); });
    await capture('long-media-no-bar-player');
  } finally {
    for (const wc of fitted) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
    owner.win.close(); plugins.configure({ theme: saved.theme, layout: saved.layout }); store.set('sidebar', saved.sidebar);
    external.openExternal = openExternal; external.showItemInFolder = showItemInFolder; await site.close();
  }
};
