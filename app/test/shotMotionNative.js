// Local native-view transitions. The parent owns the hidden, disposable profile and compositor.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, base, shell, win, layout, setDock, dockView, setGhosts, ghostView }) => {
  const motion = require('../motion'), nav = require('../navigation'), sidebar = require('../sidebar'), plugins = require('../plugins');
  const settings = require('../settings-store').of(profile), W = require('../profiles').windowOf(profile);
  const saved = { scale: motion.scale, film: motion.film, shellAttached: shell.debugger.isAttached(), shellMotion: await shell.executeJavaScript(`document.documentElement.style.getPropertyValue('--motion-k')`), sidebar: settings.get('sidebar'), layout: { ...plugins.of(profile).data.layout }, size: win.getContentSize(), active: tabs.activeId(), dock: W.dockOpen, ghosts: W.ghostsOpen };
  const made = [], fitted = new Set(), sizes = new Map();
  const fitView = async v => {
    if (!v || v.webContents.isDestroyed()) return;
    const wc = v.webContents;
    if (fitted.has(wc) && wc !== shell) await unfit(wc);
    const b = motion.target(v); await fit(wc, b); fitted.add(wc); sizes.set(wc, [b.width, b.height]);
  };
  // Offscreen capture must reflow at the same boundary as the native page, never scale its old bitmap to fit.
  const fitPage = async () => {
    const v = tabs.viewOf(tabs.activeId()), wc = v.webContents, b = v.getBounds(), old = sizes.get(wc);
    if (!old || old[0] !== b.width || old[1] !== b.height) {
      if (!wc.debugger.isAttached()) wc.debugger.attach();
      await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: b.width, height: b.height, deviceScaleFactor: 0, mobile: false });
      fitted.add(wc); sizes.set(wc, [b.width, b.height]);
      await sleep(35);
    }
  };
  const k = async value => {
    motion.scale = value;
    for (const wc of [shell, ...fitted]) if (!wc.isDestroyed()) await wc.executeJavaScript(`document.documentElement.style.setProperty('--motion-k', '${value}');true`);
  };
  const configure = value => { plugins.of(profile).configure({ layout: { ...saved.layout, position: 'top', compact: false, autoHide: false, verticalTabs: false, ...value } }); };
  const views = () => [
    ...tabs.list().tabs.map(t => tabs.viewOf(t.id)).filter(v => v !== tabs.viewOf(tabs.activeId())),W.sidebarView, W.panelFrame, W.panelBar, W.panelDivider, W.panels?.get('motionlocal'), W.performanceView, W.tabRail, dockView(), ghostView(), nav.state(W).chrome, nav.state(W).peek?.view].filter(v => v?.webContents && !v.webContents.isDestroyed() && v.getVisible());
  const sequence = async (name, trigger, ms, extra = []) => {
    motion.film = true;
    await k(12); const start = performance.now(); trigger();
    for (const [i, fraction] of [0, .35, .7, 1].entries()) {
      await sleep(Math.max(0, start + ms * 12 * fraction - performance.now()));
      if (i === 3) await motion.settled();
      await fitPage();
      const file = p + 'mo-' + name + '-f' + (i + 1);
      // an exit's last frame may capture a view already removed from the window: film without it
      try { await shoot(file, [...new Set([...views(), ...extra.filter(v => !v.webContents?.isDestroyed?.())])]); }
      catch (e) { if (!/empty capture|without a page/.test(e.message)) throw e; console.log('motion frame', file, e.message); await shoot(file, views()).catch(err => console.log('motion frame skipped', file, err.message)); }
    }
    await motion.settled(); motion.film = saved.film; await k(1);
  };
  const narrow = async (name, open, close) => {
    await k(0); win.setContentSize(760, 560); layout(); open(); await motion.settled();
    await until('motion ' + name + ' narrow views loaded', () => views().every(v => !v.webContents.isLoading()));
    for (const v of [W.shellView, tabs.viewOf(tabs.activeId()), ...views()]) await fitView(v);
    await shoot(p + 'mo-' + name + '-narrow-open', views()); close(); await motion.settled();
    win.setContentSize(...saved.size); layout();
    for (const v of [W.shellView, tabs.viewOf(tabs.activeId()), ...views()]) await fitView(v);
  };
  try {
    await k(0); setDock(false); setGhosts(false); nav.close(W); configure({});
    settings.set('sidebar', { enabled: true, panels: [{ id: 'motionlocal', name: 'Reading panel', url: base, width: 760, zoom: 1 }] }); layout();
    const page = tabs.create({ url: base }), other = tabs.create({ url: base + '?motion-other' }); made.push(page, other);
    await loaded(page); await loaded(other); tabs.activate(page); await fitView(tabs.viewOf(page));

    setDock(true); await until('motion dock loaded', () => !dockView().webContents.isLoading()); await fitView(dockView()); setDock(false);
    await sequence('dock-enter', () => setDock(true), 240);
    await sequence('dock-exit', () => setDock(false), 160);
    await narrow('dock', () => setDock(true), () => setDock(false));

    sidebar.open(W, 'motionlocal'); layout();
    await until('motion panel loaded', () => !W.panels.get('motionlocal').webContents.isLoading() && !W.panelBar.webContents.isLoading() && !W.panelFrame.webContents.isLoading());
    for (const v of views()) await fitView(v); sidebar.close(W);
    await sequence('panel-enter', () => { sidebar.open(W, 'motionlocal'); layout(); }, 240);
    await sequence('panel-exit', () => sidebar.close(W), 160);
    await narrow('panel', () => { sidebar.open(W, 'motionlocal'); layout(); }, () => sidebar.close(W));

    // Warm the reusable shadow frame and retain the loaded preview for filming its entry.
    nav.peekLink(tabs, base + '?motion-peek');
    await until('motion peek loaded', () => !nav.state(W).peek.view.webContents.isLoading() && !nav.state(W).chrome.webContents.isLoading());
    const preview = nav.state(W).peek.view, frame = nav.state(W).chrome;
    await fitView(frame); await fitView(preview);
    motion.place(win, frame, motion.target(frame), false); motion.place(win, preview, motion.target(preview), false);
    await sequence('peek-enter', () => nav.layout(W), 240, [preview]);
    await sequence('peek-exit', () => nav.close(W), 160, [preview]);
    await narrow('peek', () => nav.peekLink(tabs, base + '?motion-narrow-peek'), () => nav.close(W));

    setGhosts(true); await until('motion ghosts loaded', () => !ghostView().webContents.isLoading()); await fitView(ghostView()); setGhosts(false);
    await sequence('ghost-enter', () => setGhosts(true), 240);
    await sequence('ghost-exit', () => setGhosts(false), 160);
    await narrow('ghost', () => setGhosts(true), () => setGhosts(false));

    configure({ verticalTabs: true }); await until('motion rail loaded', () => W.tabRail && !W.tabRail.webContents.isLoading()); await fitView(W.tabRail); configure({});
    await sequence('rail-enter', () => configure({ verticalTabs: true }), 240);
    await sequence('rail-exit', () => configure({}), 160);
    await narrow('rail', () => configure({ verticalTabs: true }), () => configure({}));

    // Pane sizes change once. Only the small position offset is filmed.
    tabs.split(page, other); tabs.activate(page); await fitView(tabs.viewOf(page)); await fitView(tabs.viewOf(other)); tabs.unsplit(page); tabs.activate(page);
    await sequence('split-enter', () => tabs.split(page, other), 170, [tabs.viewOf(other)]);
    await sequence('split-swap', () => tabs.swapSplit(page), 170, [tabs.viewOf(other)]);
    await sequence('split-exit', () => tabs.unsplit(page), 170);
    await narrow('split', () => { tabs.split(page, other); tabs.activate(page); }, () => tabs.unsplit(page));
  } finally {
    motion.film = saved.film; await k(0); motion.snap(win); nav.close(W, false, false); sidebar.close(W); setDock(false); setGhosts(false);
    for (const wc of fitted) if (!wc.isDestroyed()) {
      await wc.executeJavaScript(`document.documentElement.style.setProperty('--motion-k','1');true`).catch(() => {});
      if (wc === shell && saved.shellAttached) await wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride'); else await unfit(wc).catch(() => {});
    }
    for (const id of made) if (tabs.has(id)) tabs.close(id, { quiet: true });
    settings.set('sidebar', saved.sidebar); plugins.of(profile).configure({ layout: saved.layout }); win.setContentSize(...saved.size); layout();
    if (tabs.has(saved.active)) tabs.activate(saved.active); setDock(saved.dock); setGhosts(saved.ghosts);
    await shell.executeJavaScript(`document.documentElement.style.setProperty('--motion-k',${JSON.stringify(saved.shellMotion)});true`); motion.scale = saved.scale;
  }
};
