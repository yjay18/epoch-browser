// Supplemental motion frames; synthetic renderer data in the shot run's throwaway profile only.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, base, settle, shell, layout, dir }) => {
  const fs = require('node:fs'), path = require('node:path'), wr = require('../profiles').windowOf(profile), store = require('../plugins').of(profile);
  const settings = require('../settings-store').of(profile), oldBookmarks = settings.get('bookmarks');
  const oldLayout = { ...store.data.layout }, oldSize = wr.win.getContentSize(), previous = tabs.activeId(), frames = [], fitted = new Set();
  const overlayIds = ['menu','suggest','commandPopover','list','agent','startPanel','profileMenu','shieldMenu','takeOverMenu','tabSearch','quickSettings','panelEditor','phonePopover','aiPopover','shortcutSheet'];
  const call = (wc, code) => wc.executeJavaScript(code + ';true');
  const S = code => call(shell, code);
  let fixture, rail;
  async function size(width, height) {
    wr.win.setContentSize(width, height); wr.win.emit('resize');
    await until('motion viewport', () => { const b = wr.win.getContentSize(); return b[0] === width && b[1] === height; });
    await fit(shell, { width, height }); fitted.add(shell);
    if (fixture && tabs.has(fixture)) { await fit(tabs.wcOf(fixture), tabs.viewOf(fixture).getBounds()); fitted.add(tabs.wcOf(fixture)); }
  }
  async function film(name, code, token = '--t-base', wc = shell) {
    await call(wc, `document.documentElement.style.setProperty('--motion-k','12')`);
    const duration = await wc.executeJavaScript(`motionDuration(${JSON.stringify(token)})`);
    if (typeof code === 'function') await code(); else await call(wc, code); const start = Date.now();
    for (const [i, fraction] of [0,.35,.7,1].entries()) {
      const delay = duration * fraction - (Date.now() - start); if (delay > 0) await sleep(delay);
      const file = p + 'mo-shell-' + name + '-f' + (i + 1); await shoot(file); frames.push(file + '.png');
    }
    await call(wc, `document.documentElement.style.setProperty('--motion-k','1')`);
  }
  async function setup(wc) {
    await call(wc, `window.__moSaved={tabs,activeId,groupList,root:document.documentElement.className,term:term.className,bar:bar.className,hidden:[...document.querySelectorAll('[id]')].map(n=>[n,n.hidden]),contents:new Map(),inputs:[...document.querySelectorAll('input,select')].map(n=>[n,n.value,n.checked])};
      window.__moPut=(id,...children)=>{const n=document.getElementById(id);if(!__moSaved.contents.has(n))__moSaved.contents.set(n,[...n.childNodes]);n.replaceChildren(...children)};
      tabs=[{id:99001,title:'Home',isHome:true},{id:99002,title:'Lighthouse keepers',group:99001},{id:99003,title:'Tide tables',group:99001},{id:99004,title:'Harbour radio',audible:true}];activeId=99002;groupList=[{id:99001,name:'Research',color:'#5aa9e6',collapsed:false}];renderTabs();`);
  }
  async function restore(wc) {
    if (!wc || wc.isDestroyed()) return;
    await call(wc, `if(window.__moSaved){document.documentElement.style.setProperty('--motion-k','1');
      document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).forEach(a=>a.finish());
      for(const [n,children]of __moSaved.contents)n.replaceChildren(...children);for(const [n,hidden]of __moSaved.hidden)n.hidden=hidden;
      for(const [n,value,checked]of __moSaved.inputs){n.value=value;n.checked=checked;}
      tabs=__moSaved.tabs;activeId=__moSaved.activeId;groupList=__moSaved.groupList;document.documentElement.className=__moSaved.root;term.className=__moSaved.term;bar.className=__moSaved.bar;
      tabsEl.replaceChildren();tabNodes.clear();labelNodes.clear();renderTabs();syncOverlay();delete window.__moSaved;delete window.__moPut;}`);
  }
  const hide = `for(const id of ${JSON.stringify(overlayIds)}){const n=document.getElementById(id);if(n)n.hidden=true;}syncOverlay();`;
  try {
    fixture = tabs.create({ url: base }); await loaded(fixture); require('../plugin-host').endTransition(profile);
    store.configure({ layout: { ...oldLayout, position: 'top', autoHide: false, verticalTabs: false, compact: false } }); layout();
    await size(1280, 800); await S(`window.dotWave2?.cheat();window.dotWave2?.closeCheat()`);await sleep(200);await setup(shell);
    await S(`
      const makeRows=(prefix)=>Array.from({length:8},(_,i)=>{const n=el('li');n.append(el('span','t',prefix+' '+(i+1)),el('span','u','design.dot.test/notes'));n.setAttribute('role','option');n.setAttribute('aria-selected',String(i===0));return n});
      __moPut('menu',...makeRows('/open'));__moPut('suggest',...makeRows('Design notes'));__moPut('listItems',...makeRows('Saved notes'));__moPut('tabResults',...makeRows('Open tab'));
      __moPut('startBody',...Array.from({length:8},(_,i)=>{const row=el('div','sp-row');row.append(el('span','l','Option '+(i+1)),el('button','sp-chip','Default'));return row}));
      __moPut('profileMenu',...Array.from({length:6},(_,i)=>{const row=el('li');row.append(el('button',null,i?'Profile '+i:'Settings'));return row}));
      const section=el('details');section.open=true;section.append(el('summary',null,'Recent'));for(const name of ['/tabs','/start','/space','/key'])section.append(el('button','command-entry',name));__moPut('commandGroups',section);
      for(const [id,text]of [['agentQ','Summarise these notes'],['agentOut','The design notes are ready for review.'],['listTitle','Reading list'],['shieldDomain','design.dot.test'],['shieldConnection','Connection is secure'],['shieldCount','7 blocked on this page'],['phoneUrl','https://design.dot.test/notes'],['aiQuestion','Rewrite the selected text'],['aiMessage','Draft ready'],['confirmWhat','Open the next page'],['confirmWhy','Continue reviewing the design notes.'],['promptText','design.dot.test wants to show notifications'],['takeoverText','Paused · You have the wheel'],['dl','35% · Notes.pdf'],['spend','$0.02 today'],['zoom','110%']])__moPut(id,document.createTextNode(text));
      __moPut('promptChoices',el('button','btn','Deny'),el('button','btn lead','Allow'));
      const ext=el('button','icon ext');ext.title='Motion fixture extension';ext.append(glyph('g-ext'),el('span','xbadge','7'));__moPut('exts',ext);
      __moPut('mediaChip',el('span','mini-title','Harbour radio'),el('button',null,'Ⅱ'));
      __moPut('aiDraft',document.createTextNode('Thanks for the notes. I will review them this afternoon.'));$('#aiDraft').hidden=false;$('#aiActions').hidden=false;
      $('#panelEditorName').value='Design notes';$('#shieldPrint').hidden=false;$('#shieldBanners').hidden=false;$('#tabQuery').value='';
      ${hide}`);
    await sleep(settle);
    for (const id of overlayIds) {
      if (!await shell.executeJavaScript(`!!document.getElementById('${id}')`)) continue;
      const token = ['list','agent','startPanel','tabSearch','quickSettings','panelEditor','shortcutSheet'].includes(id) ? '--t-slow' : '--t-base';
      await film(id + '-open', `document.getElementById('${id}').hidden=false;${id === 'tabSearch' ? 'placeTabSearch();' : ''}syncOverlay()`, token);
      await film(id + '-close', `document.getElementById('${id}').hidden=true;syncOverlay()`, '--t-quick');
      await sleep(150);
    }
    const barStates = [
      ['focus', `cmd.focus()`, `cmd.blur()`, '--t-base'],
      ['key', `cmd.hidden=true;keyEl.hidden=false;term.classList.add('keymode')`, `keyEl.hidden=true;cmd.hidden=false;term.classList.remove('keymode')`, '--t-quick'],
      ['find', `cmd.hidden=true;findEl.hidden=false;findTools.hidden=false;term.classList.add('findmode')`, `findEl.hidden=true;findTools.hidden=true;cmd.hidden=false;term.classList.remove('findmode')`, '--t-quick'],
      ['prompt', `promptEl.hidden=false;term.classList.add('prompting')`, `promptEl.hidden=true;term.classList.remove('prompting')`, '--t-slow'],
      ['paused', `$('#takeover').hidden=false;term.classList.add('paused')`, `$('#takeover').hidden=true;term.classList.remove('paused')`, '--t-slow'],
      ['chips', `for(const id of ['dl','spend','zoom','pip','blocked'])$('#'+id).hidden=false`, `for(const id of ['dl','spend','zoom','pip','blocked'])$('#'+id).hidden=true`, '--t-base'],
      ['extensions', `extsEl.hidden=false`, `extsEl.hidden=true`, '--t-base'],
      ['media', `$('#mediaChip').hidden=false`, `$('#mediaChip').hidden=true`, '--t-base'],
      ['loading', `bar.classList.add('loading');term.classList.add('busy')`, `bar.classList.remove('loading');term.classList.remove('busy')`, '--t-base'],
      ['confirm', `panel.hidden=false;confirmEl.hidden=false;syncOverlay()`, `confirmEl.hidden=true;panel.hidden=true;syncOverlay()`, '--t-slow']
    ];
    for (const [name, open, close, token] of barStates) { await film(name + '-in', open, token); await film(name + '-out', close, '--t-quick'); }
    async function bookmarkScenes(name) {
      await film(name + 'bookmarks-in', () => settings.set('bookmarks', { ...oldBookmarks, bar: true }), '--t-base');
      await film(name + 'bookmarks-out', () => settings.set('bookmarks', { ...oldBookmarks, bar: false }), '--t-quick');
      await sleep(150);
    }
    await bookmarkScenes('');
    async function tabScenes(wc, name) {
      await film(name + '-insert', `tabs.push({id:99005,title:'New research note'});renderTabs()`, '--t-base', wc);
      await film(name + '-remove', `tabs=tabs.filter(t=>t.id!==99005);renderTabs()`, '--t-quick', wc);
      await film(name + '-active', `activeId=99004;renderTabs()`, '--t-base', wc);
      await film(name + '-reorder', `tabs=[tabs[0],tabs[3],tabs[1],tabs[2]];renderTabs()`, '--t-base', wc);
      await film(name + '-collapse', `groupList[0].collapsed=true;renderTabs()`, '--t-quick', wc);
      await film(name + '-expand', `groupList[0].collapsed=false;renderTabs()`, '--t-base', wc);
      await film(name + '-drag', `(()=>{const n=tabNodes.get(99004),r=n.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;press={n,pointerId:9,x,y};startDrag({pointerId:9,clientX:x+${name === 'rail' ? 0 : 160},clientY:y+${name === 'rail' ? 90 : 0}})})()`, '--t-base', wc);
      await call(wc, `cancelDrag()`); await sleep(200);
    }
    await tabScenes(shell, 'tabs');
    // A full narrow audit, using actual window bounds rather than CSS viewport imitation.
    await size(760, 560);
    for (const id of overlayIds) {
      if (!await shell.executeJavaScript(`!!document.getElementById('${id}')`)) continue;
      await film('narrow-' + id, `document.getElementById('${id}').hidden=false;${id === 'tabSearch' ? 'placeTabSearch();' : ''}syncOverlay()`, '--t-slow');
      await S(`document.getElementById('${id}').hidden=true;syncOverlay()`); await sleep(150);
    }
    for (const [name, open, close, token] of barStates) { await film('narrow-' + name, open, token); await S(close); await sleep(150); }
    await bookmarkScenes('narrow-');
    for (const width of [1024,1440]) { await size(width,480); await film(width + '-command', `$('#commandPopover').hidden=false;syncOverlay()`, '--t-base'); await S(hide); await sleep(150); }
    store.configure({ layout: { ...oldLayout, position: 'bottom', autoHide: false, verticalTabs: false, compact: false } }); layout();
    await size(760,560);
    for (const id of overlayIds) {
      if (!await shell.executeJavaScript(`!!document.getElementById('${id}')`)) continue;
      await film('narrow-bottom-' + id, `document.getElementById('${id}').hidden=false;${id === 'tabSearch' ? 'placeTabSearch();' : ''}syncOverlay()`, '--t-slow');
      await S(`document.getElementById('${id}').hidden=true;syncOverlay()`); await sleep(150);
    }
    await restore(shell);
    store.configure({ layout: { ...oldLayout, position: 'top', verticalTabs: true, autoHide: false, compact: false } }); layout();
    await until('motion rail', () => wr.tabRail && !wr.tabRail.webContents.isLoading()); rail = wr.tabRail.webContents;
    await fit(rail, wr.tabRail.getBounds()); fitted.add(rail); await setup(rail); await sleep(settle);
    await tabScenes(rail, 'rail'); await film('narrow-rail', `activeId=99002;renderTabs()`, '--t-base', rail); await restore(rail);
  } finally {
    await restore(rail).catch(() => {}); await restore(shell).catch(() => {});
    for (const wc of fitted) if (!wc.isDestroyed() && wc.debugger.isAttached()) await unfit(wc).catch(() => {});
    settings.set('bookmarks', oldBookmarks);store.configure({ layout: oldLayout }); layout();
    if (fixture && tabs.has(fixture)) tabs.close(fixture); if (tabs.has(previous)) tabs.activate(previous);
    wr.win.setContentSize(...oldSize); wr.win.emit('resize');
    if (dir) fs.writeFileSync(path.join(dir, p + 'mo-shell-manifest.json'), JSON.stringify({ frames }, null, 2));
  }
};
