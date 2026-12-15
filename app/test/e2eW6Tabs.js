// Hidden windows, generated loopback audio and fake external actions; no owner data or sound.
'use strict';
module.exports = async ({ S: rootS, check, until, mainExports, invoke }) => {
  const profiles = require('../profiles'), last = profiles.lastUsed();
  const made = await rootS("epoch.profiles.create({ name: 'W6 tabs' })");
  const P0 = made?.ok && profiles.get(made.id), owner = P0 && await until(() => mainExports.windowOf(P0));
  if (!owner) throw Error('W6 fixture profile did not open');
  await owner.shellReady;
  const tabs = owner.tabs, S = code => owner.shellView.webContents.executeJavaScript(code, true);
  const loaded = id => until(() => { const wc = tabs.wcOf(id); return wc && !wc.isLoading() && wc.getURL().startsWith('http://127.0.0.1:'); });
  const media = require('../media-player'), mediaState = require('../media-state'), plugins = require('../plugins').of(P0), store = require('../settings-store').of(P0);
  const site = await require('./w6-media-fixture').create(), saved = { sidebar: store.get('sidebar'), theme: plugins.data.theme, layout: { ...plugins.data.layout } };
  const external = require('electron').shell, openExternal = external.openExternal, showItemInFolder = external.showItemInFolder;
  external.openExternal = async () => {}; external.showItemInFolder = () => {};
  const ids = [], previous = tabs.activeId();
  const make = async route => { const id = tabs.create({ url: site.url + route }); ids.push(id); await loaded(id); return id; };
  const drawn = id => until(() => S(`!!document.querySelector('.tab:not(.leaving)[data-id="${id}"]')`));
  try {
    store.set('sidebar', { ...saved.sidebar, enabled: false }); plugins.configure({ layout: { ...saved.layout, verticalTabs: false } });
    const front = await make('/blank'), beep = await make('/beep'), wc = tabs.wcOf(beep); wc.setAudioMuted(true);
    await until(() => wc.executeJavaScript('media.readyState >= 2')); await wc.executeJavaScript('media.play().then(()=>true)', true); tabs.activate(front);
    await mediaState.reconcile(wc); await media.refresh(owner);
    check('W6 one-second beep never creates a mini-player', (await media.state(owner))?.tabId !== beep && !tabs.resourceTabs().find(t => t.id === beep).mediaPlaying);
    await until(() => wc.executeJavaScript('media.ended')); await mediaState.reconcile(wc);
    check('W6 ended beep cannot block tab sleeping', !tabs.resourceTabs().find(t => t.id === beep).mediaPlaying && (await media.state(owner))?.tabId !== beep);
    const long = await make('/long'), lw = tabs.wcOf(long); lw.setAudioMuted(true); await until(() => lw.executeJavaScript('media.readyState >= 2'));
    await lw.executeJavaScript('media.play().then(()=>true)', true); tabs.activate(front);
    check('W6 long media remains available to the player', !!await until(async () => { await mediaState.reconcile(lw); await media.refresh(owner); return (await media.state(owner))?.tabId === long; }));
    await until(() => lw.executeJavaScript('media.currentTime > 0')); await lw.executeJavaScript('media.pause();true'); await mediaState.reconcile(lw);
    check('W6 paused long media remains available', (await media.state(owner))?.paused === true && tabs.resourceTabs().find(t => t.id === long).mediaPlaying);
    check('W6 media channels refuse a page and a subframe', (await invoke('media:state', lw)).error === 'forbidden' && (await require('electron').ipcMain._invokeHandlers.get('media:action')({ sender: owner.shellView.webContents, senderFrame: {} }, { tabId: long, op: 'go' })).ok === false);
    await lw.executeJavaScript("window.intro = new Audio(media.src); document.body.prepend(intro); media.loop=true; true");
    const other = await make('/other'), ow = tabs.wcOf(other);
    ow.setAudioMuted(true);
    await ow.executeJavaScript("document.title='Second player';media.loop=true;media.play().then(()=>true)", true);
    tabs.activate(front);
    await until(async () => { await mediaState.reconcile(ow); return media.tabPlayback(owner,other)==='playing'; });
    await S("openTabSearch();true");
    await until(() => S("!tsAudioBtn.hidden"));
    await S("tsAudioBtn.click();true");
    const uiPlayer = id => "document.querySelector('#ts" + id + " [data-slot=playback]')";
    const lp = uiPlayer(long), op = uiPlayer(other);
    check('359 Audio shows paused and playing pages independently of the sidebar candidate',
      !!await until(() => S(lp + "?.title==='Play' && " + op + "?.title==='Pause' && tabResults.getAttribute('role')==='grid'")) &&
      media.candidate(owner)?.source.tabId===other);
    await S(lp + ".focus(); " + lp + ".click();true");
    check('359 Play resumes the right element, keeps keyboard focus and leaves the other tab and current page alone',
      !!await until(() => S(lp + "?.title==='Pause' && document.activeElement===" + lp)) &&
      await lw.executeJavaScript('!media.paused && intro.paused') && await ow.executeJavaScript('!media.paused') && tabs.activeId()===front);
    await S("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));true");
    check('359 Arrow down follows playback controls without activating a result', await S("document.activeElement===" + op) && tabs.activeId()===front);
    await S(op + ".click();true");
    check('359 Pause targets only the requested player and does not jump to the tab',
      !!await until(() => S(op + "?.title==='Play' && document.activeElement===" + op)) &&
      await lw.executeJavaScript('!media.paused && intro.paused') && await ow.executeJavaScript('media.paused') && tabs.activeId()===front);
    const oldAudio = await S("tsRows.find(r=>r.id===" + other + ").audio.key");
    const replay = () => S("epoch.tabs.audioResult(" + other + "," + oldAudio + ",'play')");
    ow.reload();
    check('359 Old Play is invalid during and after a same-address reload', !(await replay()).ok &&
      !!await until(() => ow.executeJavaScript('media.paused && media.currentTime===0').catch(()=>false)) && !(await replay()).ok);
    await S("closeTabSearch();true"); tabs.close(other);
    check('359 Sidebar toggle pauses then resumes the same element ahead of an unused preview',
      (await media.action(owner,{tabId:long,op:'toggle'})).ok && await lw.executeJavaScript('media.paused') &&
      (await media.action(owner,{tabId:long,op:'toggle'})).ok && await lw.executeJavaScript('!media.paused && intro.paused'));
    await lw.executeJavaScript('media.pause();media.loop=false;intro.remove();true');
    await lw.executeJavaScript('media.currentTime=media.duration;true'); await mediaState.reconcile(lw);
    const g = tabs.group([beep, long], { name: 'AI', color: '#ff6a2b' }); tabs.pin(front, true); await drawn(long);
    for (const theme of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + theme }); await S('document.fonts.ready.then(()=>true)');
      check('W6 ' + theme + ' tabs use straight dividers and normal group surfaces', await S(`(() => { const n=document.querySelector('.tab[data-id="${beep}"]'), a=document.querySelector('.tab[data-id="${front}"]'); return getComputedStyle(n).borderRightColor === 'rgba(0, 0, 0, 0)' && getComputedStyle(n,'::after').height === '2px' && getComputedStyle(a).borderTopRightRadius === '8px'; })()`));
      tabs.activate(long); await drawn(long);
      check('W7 ' + theme + ' group line is continuous and selected tabs keep normal borders', !!await until(() => S(`(() => {
        const label=document.querySelector('.glabel[data-group="${g}"]'), nodes=[label,...document.querySelectorAll('.tab:not(.leaving)[data-group="${g}"]')];
        const lines=nodes.map(n=>{const r=n.getBoundingClientRect(), c=getComputedStyle(n), a=getComputedStyle(n,'::after');return {left:r.left+parseFloat(c.borderLeftWidth)+parseFloat(a.left),right:r.right-parseFloat(c.borderRightWidth)-parseFloat(a.right),bottom:r.bottom-parseFloat(c.borderBottomWidth)-parseFloat(a.bottom),height:a.height};});
        const active=getComputedStyle(nodes.at(-1)), probe=document.createElement('div');probe.className='tab';probe.setAttribute('aria-selected','true');document.body.append(probe);const shadow=getComputedStyle(probe).boxShadow;probe.remove();
        return nodes.length===3 && nodes.every(n=>n.offsetHeight===32) && lines.every((l,i)=>l.height==='2px' && Math.abs(l.bottom-lines[0].bottom)<.1 && (!i || Math.abs(l.left-lines[i-1].right)<.1)) && Math.abs(lines[0].left-label.getBoundingClientRect().left)<.1 && Math.abs(lines.at(-1).right-nodes.at(-1).getBoundingClientRect().right)<.1 && ['Top','Right','Bottom','Left'].every(side=>active['border'+side+'Color']==='rgba(0, 0, 0, 0)') && active.outlineStyle==='none' && active.boxShadow===shadow;
      })()`)));
      await S(`document.querySelector('.glabel[data-group="${g}"]').click();true`);
      check('W6 clicking the group name collapses it', !!await until(() => tabs.groupOf(g)?.collapsed === true));
      check('W6 ' + theme + ' collapsed pill shows its count', !!await until(() => S(`document.querySelector('.glabel[data-group="${g}"] .gc')?.textContent === '2'`)));
      tabs.updateGroup(g, { collapsed: false }); await drawn(long);
    }
    check('W6 plus follows the last tab while the list stays at the far edge', await S(`(() => { const last=[...document.querySelectorAll('#tabs > .tab:not([hidden]):not(.leaving)')].at(-1).getBoundingClientRect(), plus=document.getElementById('newtab').getBoundingClientRect(), list=document.getElementById('tabSearchBtn').getBoundingClientRect(); return plus.left >= last.right-1 && plus.left-last.right < 12 && list.left > plus.right; })()`));
    const old = new Set(tabs.list().tabs.map(t => t.id)); await S('document.getElementById("newtab").click();true');
    check('W6 relocated plus opens a new Home tab and focuses the bar', !!await until(() => !old.has(tabs.activeId()) && tabs.list().tabs.length === old.size + 1 && tabs.list().tabs.find(t => t.id === tabs.activeId())?.isHome && S("document.activeElement.id === 'cmd'")));
    tabs.close(tabs.activeId()); tabs.activate(tabs.homeTab()); // §160: the earlier Home selection, for the checks below
    for (let i = 0; i < 12; i++) await make('/blank');
    check('W6 plus stays beside the scroll viewport under overflow', !!await until(() => S(`(() => { const strip=document.getElementById('tabs'), r=strip.getBoundingClientRect(), plus=document.getElementById('newtab').getBoundingClientRect(); return strip.scrollWidth>strip.clientWidth && Math.abs(plus.left-r.right)<12 && plus.right<=innerWidth; })()`)));
    plugins.configure({ layout: { ...saved.layout, position: 'top', verticalTabs: true, autoHide: false, compact: false } }); owner.win.emit('resize');
    const rail = await until(() => owner.tabRail && !owner.tabRail.webContents.isLoading() && owner.tabRail);
    check('W6 rail keeps aligned labels and thin group lines', !!rail && !!await until(() => rail.webContents.executeJavaScript(`(() => { const n=document.querySelector('.glabel'), t=document.querySelector('.tab[data-group]'); return !!n && !!t && getComputedStyle(n).height==='34px' && getComputedStyle(t,'::after').width==='2px' && getComputedStyle(t,'::before').content==='none'; })()`)));
    check('W7 rail group line joins each row without doubled ends', await rail.webContents.executeJavaScript(`(() => {
      const nodes=[document.querySelector('.glabel[data-group="${g}"]'),...document.querySelectorAll('.tab:not(.leaving)[data-group="${g}"]')];
      const lines=nodes.map(n=>{const r=n.getBoundingClientRect(),c=getComputedStyle(n),a=getComputedStyle(n,'::after');return {left:r.left+parseFloat(c.borderLeftWidth)+parseFloat(a.left),top:r.top+parseFloat(c.borderTopWidth)+parseFloat(a.top),bottom:r.bottom-parseFloat(c.borderBottomWidth)-parseFloat(a.bottom),width:a.width};});
      return lines.length===3 && lines.every((l,i)=>l.width==='2px'&&Math.abs(l.left-lines[0].left)<.1&&(!i||Math.abs(l.top-lines[i-1].bottom)<.1))&&Math.abs(lines.at(-1).bottom-nodes.at(-1).getBoundingClientRect().bottom)<.1;
    })()`));
  } finally {
    external.openExternal = openExternal; external.showItemInFolder = showItemInFolder;
    plugins.configure({ theme: saved.theme, layout: saved.layout }); store.set('sidebar', saved.sidebar);
    for (const id of ids.reverse()) if (tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous); owner.win.close(); if (last) profiles.setLast(last); await site.close();
  }
};
