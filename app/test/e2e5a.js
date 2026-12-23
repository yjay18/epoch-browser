// Real-view tests for pass 5a. All files/profiles/providers are fakes.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
module.exports = async h => {
  const { S, shell, check, until, sleep, tabs, agent, W, loaded, F, P0, PB, mainExports, invoke, BASE, hits } = h;
  const plugins = require('../plugins'), host = require('../plugin-host'), profiles = require('../profiles'), usage = require('../usage');
  const oldAI = require('../settings-store').of(P0).get('ai');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-e2e-plugins-')), store = plugins.of(P0), saved = JSON.parse(JSON.stringify(store.data));
  const win = mainExports.windowOf(P0), SET = tabs.openSettings(); await loaded(SET);
  const I = js => W(SET).executeJavaScript(js), css = (wc,k) => wc.executeJavaScript(`getComputedStyle(document.documentElement).getPropertyValue(${JSON.stringify('--'+k)}).trim()`);
  await I(`openSettingsSection('looks'); openSettingsSection('plugins'); true`);
  const autoControls = () => I(`(() => {
    const mode = document.querySelector('#lookAuto'), dayNight = document.querySelector('#lookDayNight'), schedule = document.querySelector('#lookScheduleControls'), toggle = document.querySelector('#lookAutoHide');
    return { mode: mode?.value ?? null, dayNightHidden: dayNight?.hidden ?? null, scheduleHidden: schedule?.hidden ?? null, radius: toggle ? getComputedStyle(toggle).borderRadius : null, half: toggle ? parseFloat(getComputedStyle(toggle).height) / 2 + 'px' : null };
  })()`).catch(e => ({ error: e.message }));
  const m = { id: 'fixture-art', name: 'Fixture art', version: '1.0.0', author: '<img src=x>', description: '<script>hostile text</script>', provides: ['theme','skin','background','transition'], entries: {theme:'tokens.json',skin:Object.fromEntries(['bar','tabs','search','chat','ghosts','settings','cards'].map(k=>[k,k+'.css'])),background:'art.html',transition:'transition.html'},assets:['transition.js'], settings:{ flag:{type:'boolean',label:'<b>flag</b>',default:false},seconds:{type:'number',label:'seconds',min:.1,max:10,step:.1,default:.2} },capabilities:['interactive','scene','sound'],commands:[{command:'/fixture-art',description:'turn on the flag',setting:'flag',value:true}] };
  const write = (f,s) => fs.writeFileSync(path.join(root,f),s);
  const html = '<!doctype html><head><title>Fixture art</title></head><body><p>local art</p><script>window.pluginContexts=[];epochPlugin.onContext(c=>{pluginContexts.push(c);window.pluginContext=c;});epochPlugin.ready();</script></body>';
  write('epoch-plugin.json',JSON.stringify(m));write('tokens.json',fs.readFileSync(path.join(__dirname,'../plugin-starters/dot-dark/tokens.json')));for(const surface of Object.keys(m.entries.skin))write(surface+'.css','.probe { color: #123456; }');write('art.html',html);write('transition.html','<!doctype html><head></head><body><canvas></canvas><script src="transition.js"></script></body>');write('transition.js',"let started=false;epochPlugin.onContext(c=>{window.pluginContext=c;if(!started){started=true;setTimeout(()=>epochPlugin.done(),c.settings.seconds*1000)}});epochPlugin.ready();");
  await S(`closePanel(); epoch.ui.overlay(false)`);
  let chatServer, preview;
  try {
    let r = await invoke('plugins:load',W(F),{folder:root});check('plugins: web sender cannot load a package',r.error==='forbidden');
    write('epoch-plugin.json',JSON.stringify({...m,capabilities:['network']}));r=await invoke('plugins:load',W(SET),{folder:root});check('plugins: unknown capabilities rejected with a reason',!r.ok && /capability/.test(r.message));
    write('epoch-plugin.json',JSON.stringify({...m,entries:{...m.entries,background:'../road.html'}}));r=await invoke('plugins:load',W(SET),{folder:root});check('plugins: traversal manifest rejected',!r.ok && /entry|path/.test(r.message));
    write('epoch-plugin.json',JSON.stringify(m));fs.symlinkSync(path.join(__dirname,'../main.js'),path.join(root,'escape.js'));write('epoch-plugin.json',JSON.stringify({...m,assets:[...m.assets,'escape.js']}));r=await invoke('plugins:load',W(SET),{folder:root});check('plugins: symlink assets rejected',!r.ok && /symlink/.test(r.message));write('epoch-plugin.json',JSON.stringify(m));
    r=await invoke('plugins:load',W(SET),{folder:root});check('plugins: local package loads into the shared library',r.ok && fs.existsSync(path.join(mainExports.windowOf(P0).profile.dir,'../../Shared/plugins/fixture-art/.unpacked.json')),r);
    r=await I(`epochInternal.plugins.set('fixture-art',{enabled:true})`);check('plugins: enabled per profile',r.ok && store.state(m.id).enabled && (!PB || !plugins.of(PB).state(m.id).enabled));
    await until(()=>S(`pluginCmds.some(c=>c.c==='/fixture-art')`));r=await S(`run('/fixture-art')`);check('plugin commands hidden from execution and menu by default',!store.state(m.id).settings.flag && !await S(`commands().some(c=>c.c==='/fixture-art')`));
    await I(`epochInternal.plugins.set('fixture-art',{showInBar:true})`);await until(()=>S(`commands().some(c=>c.c==='/fixture-art')`));await S(`run('/fixture-art')`);check('Show in bar enables a validated plugin setting command',store.state(m.id).settings.flag);
    await I(`epochInternal.plugins.configure({theme:'fixture-art',background:'fixture-art'})`);
    const home=tabs.homeTab({create:true});tabs.activate(home);await loaded(home);await until(()=>W(home).executeJavaScript(`!!window.pluginContext`));const hw=W(home);
    const preferences=hw.getLastWebPreferences();check('plugin view: sandbox, isolation, no Node, no preload, separate renderer',preferences.sandbox && preferences.contextIsolation && !preferences.nodeIntegration && !preferences.preload && hw.getProcessId()!==shell.getProcessId());
    r=await hw.executeJavaScript(`({require:typeof require,process:typeof process,ipc:typeof ipcRenderer,dot:typeof epoch,internal:typeof epochInternal,context:pluginContext})`);
    check('hostile plugin has no Node, IPC or browser bridges',r.require==='undefined'&&r.process==='undefined'&&r.ipc==='undefined'&&r.dot==='undefined'&&r.internal==='undefined');
    check('plugin context is only scene names, profile name and its own settings',r.context.profile===P0.name&&r.context.settings.flag===true&&!JSON.stringify(r.context).match(/history|vault|keys|cookies|Profiles\//));
    check('plugin sound starts muted',hw.isAudioMuted());await I(`epochInternal.plugins.set('fixture-art',{sound:true})`);check('requested sound can be enabled by the owner',!hw.isAudioMuted());await I(`epochInternal.plugins.set('fixture-art',{sound:false})`);check('sound can be silenced again',hw.isAudioMuted());
    await I(`epochInternal.plugins.set('fixture-art',{settings:{flag:false}})`);check('onContext/settings receive live profile plugin settings',!!await until(()=>hw.executeJavaScript(`pluginContext.settings.flag===false && epochPlugin.settings().flag===false && dotPlugin === epochPlugin && typeof epochPlugin.onSettings==='function'`)));await I(`epochInternal.plugins.set('fixture-art',{settings:{flag:true}})`);
    await hw.executeJavaScript(`window.pluginClicks=0;document.addEventListener('click',()=>pluginClicks++);true`);
    const click=()=>{for(const type of ['mouseDown','mouseUp'])hw.sendInputEvent({type,x:20,y:20,button:'left',clickCount:1});};click();await sleep(200);const clicks=await hw.executeJavaScript('pluginClicks');await I(`epochInternal.plugins.set('fixture-art',{interactive:false})`);click();await sleep(200);check('interactive features are stopped by native input interception',clicks>0&&await hw.executeJavaScript('pluginClicks')===clicks);await I(`epochInternal.plugins.set('fixture-art',{interactive:true})`);
    const beforeHits=hits.length;
    r=await hw.executeJavaScript(`Promise.all(${JSON.stringify([BASE+'/plugin-exfil','file:///etc/passwd','dot-plugin://road/background.html','dot-plugin://fixture-art/../../Profiles/default/history.json'])}.map(async u=>{try{const r=await fetch(u);return r.ok}catch{return false}}))`);
    await sleep(200);check('hostile plugin cannot fetch network, files, another plugin or profile',r.every(x=>!x)&&hits.length===beforeHits,r);
    r=await invoke('plugins:list',hw);check('plugin cannot invoke trusted IPC even when directly forged',r.error==='forbidden');
    let cross=false;try{cross=(await hw.session.fetch('dot-plugin://road/background.html')).ok}catch{}check('protocol session refuses another plugin origin',!cross);
    if(PB){const other=host.make(PB,m.id,'background');await other.view.webContents.loadURL(other.url);await other.view.webContents.executeJavaScript(`localStorage.setItem('plugin-isolation','B')`);check('same plugin in another profile has a separate memory session',other.view.webContents.session!==hw.session && await hw.executeJavaScript(`localStorage.getItem('plugin-isolation')`)!=='B');other.close();}
    check('any background gets the core dashboard bridge',!!(await tabs.homeState(home)).commands.find(c=>c.c==='/work'));await tabs.homeRun(home,'/work');check('generic background epochRun/epochState work',(await tabs.homeState(home)).dashboard==='work');
    const homeRenderer=W(home);tabs.navigate(home,BASE+'/next?plugin-history');const web=tabs.activeId();await loaded(web);check('plugin Home navigation opens a website and retains Home',web!==home&&W(home)===homeRenderer&&W(web).getURL()===BASE+'/next?plugin-history');tabs.navigate(web,BASE+'/next?plugin-forward');await loaded(web);tabs.back(web);await until(()=>W(web).getURL()===BASE+'/next?plugin-history'&&!W(web).isLoading());check('regular website Back retains its own history',W(web).getURL()===BASE+'/next?plugin-history');tabs.forward(web);await until(()=>W(web).getURL()===BASE+'/next?plugin-forward'&&!W(web).isLoading());check('regular website Forward leaves plugin Home intact',W(web).getURL()===BASE+'/next?plugin-forward'&&W(home)===homeRenderer);tabs.close(web);tabs.activate(home);
    const CT=tabs.openChat(),GT=tabs.openGhosts(),IT=tabs.openImport();for(const id of [SET,CT,GT,IT])await loaded(id);
    const newTokens=JSON.parse(fs.readFileSync(path.join(root,'tokens.json')));newTokens.accent='#d57031';write('tokens.json',JSON.stringify(newTokens));
    check('debounced unpacked token edits apply live',!!await until(async()=>await css(shell,'accent')==='#d57031'));
    check('theme tokens reach settings, chat tab, ghosts and import',!!await until(async()=>{for(const id of [SET,CT,GT,IT])if(await css(W(id),'accent')!=='#d57031')return false;return true;}));
    await S(`epoch.chat.open()`);const dock=mainExports.windowOf(P0).dock;await until(()=>!dock.webContents.isLoading());check('theme reaches docked chat',!!await until(async()=>await css(dock.webContents,'accent')==='#d57031'));
    await I(`epochInternal.plugins.configure({skins:{bar:['fixture-art'],tabs:['fixture-art'],search:['fixture-art'],chat:['fixture-art'],ghosts:['fixture-art'],settings:['fixture-art'],cards:['fixture-art']}})`);
    for(const id of [SET,CT,GT,IT])await W(id).executeJavaScript(`const probe=document.createElement('div');probe.className='probe';document.body.append(probe);true`);
    check('skins apply to each selected internal surface',!!await until(async()=>{for(const id of [SET,CT,GT,IT]){if(id===IT)continue;if(await W(id).executeJavaScript(`getComputedStyle(document.querySelector('.probe')).color`)!=='rgb(18, 52, 86)')return false;}return true;}));
    r=await I(`epochInternal.plugins.patch('fixture-art',{css:{bar:'.bar { position: fixed; height: 0; }'}})`);check('skin geometry changes rejected',!r.ok && /layout/.test(r.message));
    await I(`epochInternal.plugins.patch('fixture-art',{css:{bar:'.bar { color: #123456; }',tabs:'.tab { color: #234567; }'}})`);
    check('skin rules are scoped to their shell surfaces',!!await until(()=>S(`getComputedStyle(document.querySelector('.bar')).color==='rgb(18, 52, 86)' && getComputedStyle(document.querySelector('.tab:not(.leaving)')).color==='rgb(35, 69, 103)' && getComputedStyle(document.body).color!=='rgb(18, 52, 86)'`)));
    tabs.activate(SET); // epoch://import (opened last) is painted in the shell over the page area, which fills the window (71)
    const baseLayout={position:'bottom',autoHide:false,verticalTabs:true,compact:false};await I(`epochInternal.plugins.configure({layout:${JSON.stringify(baseLayout)}})`);
    check('side tabs keep a 45px toolbar for when it is needed and move the idle address out of it', !!await until(()=>win.barH===45 && S(`document.querySelector('.row1').contains(document.querySelector('.row2')) && !document.querySelector('#addressFloat').hidden && !document.querySelector('#urlView').offsetWidth`)));
    check('side tabs reserve a side rail and leave the page the whole height, bottom bar or not',!!await until(()=>win.shellView.getBounds().y===win.win.getContentSize()[1] && tabs.viewOf(tabs.activeId()).getBounds().x===232 && tabs.viewOf(tabs.activeId()).getBounds().height===win.win.getContentSize()[1] && win.tabRail?.getBounds().width===232),{shell:win.shellView.getBounds(),size:win.win.getContentSize(),barH:win.barH,view:tabs.viewOf(tabs.activeId())?.getBounds(),rail:win.tabRail?.getBounds(),active:tabs.list().tabs.find(t=>t.id===tabs.activeId())?.url});
    const rail=win.tabRail.webContents;check('vertical tab list keeps activation behavior',!!await until(()=>rail.executeJavaScript(`document.querySelectorAll('#tabs .tab:not(.leaving)').length>0`)));await rail.executeJavaScript(`epoch.tabs.activate(${home})`);check('vertical tabs activate the same tab ids',tabs.activeId()===home);
    await I(`epochInternal.plugins.configure({layout:${JSON.stringify({...baseLayout,verticalTabs:false})}})`);check('bottom bar moves native bounds',!!await until(()=>win.shellView.getBounds().y===win.win.getContentSize()[1]-win.barH && win.shellView.getBounds().height===win.barH && tabs.viewOf(tabs.activeId()).getBounds().x===0),win.shellView.getBounds());
    await I(`epochInternal.plugins.configure({layout:${JSON.stringify({...baseLayout,verticalTabs:false,autoHide:true})}})`);await S(`epoch.ui.revealBar(false)`);check('auto-hide leaves an edge target',!!await until(()=>win.shellView.getBounds().height===4),win.shellView.getBounds());await S(`epoch.ui.revealBar(true)`);check('bar can be revealed without a new shortcut',win.shellView.getBounds().height===win.barH);
    await I(`epochInternal.plugins.configure({layout:{position:'top',autoHide:false,verticalTabs:false,compact:true}})`);check('compact mode sizes the bar and content together',!!await until(()=>win.barH===72 && tabs.viewOf(tabs.activeId()).getBounds().y===72));check('horizontal layout restores the address after the tab row',await S(`document.querySelector('.row1').nextElementSibling.classList.contains('row2')`));{const probe=tabs.create({regular:true,activate:false});check('compact tabs fit their row',!!await until(()=>S(`document.querySelector('.row1').offsetHeight===34 && document.querySelector('.tab:not(.leaving):not([hidden])')?.offsetHeight===32`)));tabs.close(probe,{quiet:true});}if(process.platform==='darwin')check('compact traffic lights follow the shorter row',win.win.getWindowButtonPosition().y===11);await I(`epochInternal.plugins.configure({layout:${JSON.stringify(saved.layout)}})`);
    // Code changes remain invisible until a rendered preview is explicitly applied.
    const old=store.current(m.id).files['art.html'];write('art.html',html.replace('local art','new code preview'));check('hot code edit is staged',!!await until(()=>!!store.edit(m.id).pending));check('running background retains the old code',store.current(m.id).files['art.html']===old);
    r=await I(`epochInternal.plugins.resolve('fixture-art',true)`);check('Apply requires opening the code preview first',!r.ok&&/preview/.test(r.message));
    await I(`epochInternal.plugins.preview('fixture-art')`);preview=host.previews.get(P0.id);await until(()=>preview && !preview.view.webContents.isLoading());await until(()=>store.edit(m.id).previewed);check('code preview uses another sandboxed view',preview.view.webContents!==W(home) && await preview.view.webContents.executeJavaScript(`document.body.textContent.includes('new code preview')`));await S(`epoch.plugins.resolvePreview(false)`);check('Discard keeps the old code',store.current(m.id).files['art.html']===old&&!store.edit(m.id).pending);
    const patchResult=await I(`epochInternal.plugins.patch('fixture-art',{files:{'art.html':${JSON.stringify(html.replace('local art','applied code'))}}})`);
    const previewResult=await I(`epochInternal.plugins.preview('fixture-art')`);
    const previewReady=!!await until(()=>store.edit(m.id).previewed);
    const versionCount=store.edit(m.id).versions.length, previousVersion=store.edit(m.id).versions.at(-1)?.id, applyResult=await S(`epoch.plugins.resolvePreview(true)`);
    let observed;
    const applied=!!await until(async()=>{
      const wc=W(home), edit=store.edit(m.id);
      observed={applyResult,patchResult,previewResult,previewReady,versionCount,versions:edit.versions.length,previousVersion,latestVersion:edit.versions.at(-1)?.id,latestLabel:edit.versions.at(-1)?.label,pending:!!edit.pending,previewOpen:host.previews.has(P0.id),codeChanged:store.current(m.id).files['art.html']!==old,url:wc.getURL(),loading:wc.isLoading()};
      observed.body=await wc.executeJavaScript('document.body?.textContent').catch(e=>String(e));
      return applyResult?.ok && observed.latestVersion!==previousVersion && observed.latestLabel==='applied preview' && observed.codeChanged && observed.body?.includes('applied code');
    });
    check('Apply creates a version and updates the background',applied,observed);
    await I(`epochInternal.plugins.undo('fixture-art')`);check('one-click undo restores code',store.current(m.id).files['art.html']===old);
    // Transitions: pair override, a random set, done, both skip paths, crash and a genuine main-process 10s deadline.
    store.configure({transitions:{default:'fade',random:['fade','dot-dissolve'],pairs:{'a>b':'fixture-art','b>a':''}}});check('transition pair beats default and random',plugins.transition(P0,'a','b')===m.id && plugins.transition(P0,'b','a')===null);check('random transition mix selects the configured set',plugins.transition(P0,'x','y',()=>0)==='fade'&&plugins.transition(P0,'x','y',()=>.99)==='dot-dissolve');
    const originalSpace=tabs.currentSpace(), target=tabs.spaces.ids().find(id=>id!==originalSpace);store.configure({transitions:{default:'fade',random:[],pairs:{}}});tabs.setSpace(target);check('real space switches run a transition and reveal their destination',tabs.currentSpace()===target&&host.transitions.has(P0.id));await S(`epoch.transition.skip()`);tabs.setSpace(originalSpace);host.endTransition(P0);store.configure({transitions:{default:'fade',random:['fade','dot-dissolve'],pairs:{'a>b':'fixture-art','b>a':''}}});
    let tr=host.startTransition(P0,'a','b');await until(()=>tr.view.webContents.executeJavaScript(`!!window.pluginContext`));r=await tr.view.webContents.executeJavaScript('pluginContext');check('transition gets from, to and the scene context',r.from==='a'&&r.to==='b'&&r.profile===P0.name&&r.settings.flag);check('transition done reveals the destination',!!await until(()=>!host.transitions.has(P0.id)));
    store.set(m.id,{settings:{seconds:10}});tr=host.startTransition(P0,'a','b');tr.view.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});check('Esc always skips a transition',!!await until(()=>!host.transitions.has(P0.id)));
    tr = host.startTransition(P0, 'a', 'b');
    check('a different window cannot skip the running transition', !host.endTransition(P0, 'bar', {}) && host.transitions.get(P0.id) === tr);
    const command = await invoke('ui:focus-bar', shell, { target: 'command', text: '/vis' });
    check('the transition ends as soon as the bar accepts a command', command.ok && !host.transitions.has(P0.id) &&
      !!await until(() => S("!transitionActive && document.activeElement === cmd && cmd.value === '/vis' && !menu.hidden")));
    shell.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    shell.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    check('the first Escape dismisses the command menu', !!await until(() => S("menu.hidden && document.activeElement !== cmd")));
    tr=host.startTransition(P0,'a','b');await S(`document.querySelector('#skipTransition').click()`);check('trusted skip button ends a transition',!!await until(()=>!host.transitions.has(P0.id)));
    tr=host.startTransition(P0,'a','b');await until(()=>!tr.view.webContents.isLoading());tr.view.webContents.forcefullyCrashRenderer();check('crashed transition still shows the destination',!!await until(()=>!host.transitions.has(P0.id)));
    store.patch(m.id,{files:{'transition.js':'while(true) {}'}});await I(`epochInternal.plugins.preview('fixture-art')`);await until(()=>store.edit(m.id).previewed);await S(`epoch.plugins.resolvePreview(true)`);
    const began=Date.now(),destination=tabs.activeId();host.startTransition(P0,'a','b');const ended=await until(()=>!host.transitions.has(P0.id),13000);check('hung plugin ends at hard 10s timeout with destination intact',ended&&Date.now()-began>=9800&&Date.now()-began<13000&&tabs.activeId()===destination);store.undo(m.id);
    // Core theme switching is evaluated live against local time and the existing macOS appearance.
    store.configure({auto:{mode:'time',day:'dot-light',night:'dot-dark',schedule:[]}});check('time-of-day theme switching',plugins.look(P0,new Date(2026,1,1,12),false).theme==='dot-light'&&plugins.look(P0,new Date(2026,1,1,23),false).theme==='dot-dark');
    let autoDetail;
    const timeControls = await until(async () => { autoDetail = await autoControls(); return autoDetail.mode === 'time' && autoDetail.dayNightHidden === false && autoDetail.scheduleHidden === true; });
    check('automatic theme settings show only the applicable controls', !!timeControls, autoDetail);
    store.configure({auto:{mode:'system',day:'dot-light',night:'dot-dark',schedule:[]}});check('macOS light and dark theme mapping',plugins.look(P0,new Date(),false).theme==='dot-light'&&plugins.look(P0,new Date(),true).theme==='dot-dark');
    store.configure({auto:{mode:'schedule',day:'dot-light',night:'dot-dark',schedule:[{at:'00:00',theme:'dot-light'}]}});check('schedule switches the rendered shell live',!!await until(()=>S(`document.documentElement.dataset.epochTheme==='dot-light'`)));
    const scheduleControls = await until(async () => { autoDetail = await autoControls(); return autoDetail.mode === 'schedule' && autoDetail.dayNightHidden === true && autoDetail.scheduleHidden === false && autoDetail.radius === autoDetail.half; });
    check('schedule mode shows its editor and keeps switches pill-shaped', !!scheduleControls, autoDetail);
    store.configure({auto:{...saved.auto,mode:'off'},theme:m.id});
    // §227: each material starter stamps its material on the shell, whose material stylesheets loaded
    for (const material of ['smoked','instrument','ink','phosphor']) { store.configure({theme:'dot-'+material}); check('the '+material+' starter stamps its material on the shell', !!await until(()=>S(`document.documentElement.dataset.epochMaterial===${JSON.stringify(material)}&&[...document.styleSheets].some(s=>s.href&&s.href.endsWith('materials/${material}.css'))`))); }
    store.configure({theme:'dot-dark'}); check('a theme without a material is classic', !!await until(()=>S(`document.documentElement.dataset.epochMaterial==='classic'`)));
    // §233: variants and colour controls through the installed Settings bridge and live shell.
    const appearance = require('electron').nativeTheme, savedAppearance = appearance.themeSource;
    try {
      store.configure({ theme: 'dot-smoked', mode: 'light', colors: {} });
      check('Smoked light stamps its scheme and light surface live', !!await until(async () => await S(`document.documentElement.dataset.epochScheme==='light'`) && await css(shell, 'bg') === '#efeeea'));
      store.configure({ mode: 'system' });
      for (const scheme of ['dark', 'light']) {
        appearance.themeSource = scheme;
        require('../looks').refresh(P0);
        check('Match Mac follows the faked ' + scheme + ' appearance', !!await until(() => S(`document.documentElement.dataset.epochScheme===${JSON.stringify(scheme)}`)));
      }
      store.configure({ theme: 'dot-phosphor', mode: 'dark', colors: {} });
      const stock = plugins.look(P0, new Date(), true).tokens.accent;
      await I(`epochInternal.plugins.configure({colors:{'dot-phosphor':{main:'#2f6fed'}}})`);
      const custom = plugins.look(P0, new Date(), true).tokens.accent;
      check('Phosphor owner main colour reaches the shell', custom !== stock && !!await until(async () => await css(shell, 'accent') === custom));
      check('material Settings exposes Mode and colour pickers', !!await until(() => I(`['lookMode','lookMain','lookSecond','lookReset'].every(id=>!document.getElementById(id).hidden)`)));
      await I(`document.getElementById('lookReset').click(); true`);
      check('Reset colours restores the stock accent and removes its override', !!await until(async () => !store.data.colors['dot-phosphor'] && await css(shell, 'accent') === stock));
      store.configure({ theme: 'dot-dark' });
      check('Classic hides Mode and all colour controls', !!await until(() => I(`['lookMode','lookMain','lookSecond','lookReset'].every(id=>document.getElementById(id).hidden)`)));
    } finally {
      appearance.themeSource = savedAppearance;
      store.configure({ theme: m.id, mode: saved.mode, colors: saved.colors });
    }
    const count=usage.totals({by:'feature',id:'look'}).calls;agent.setProvider({name:'look-fake',available:()=>true,complete:async()=>({stop_reason:'end_turn',content:[{type:'text',text:'{"tokens":{"accent":"#bd7137"}}'}],usage:{inTokens:50,outTokens:10}})});
    r=await S(`run('/look a warm quiet accent')`);check('/look applies a validated live edit and records provider usage',r.ok && usage.totals({by:'feature',id:'look'}).calls===count+1 && !!await until(async()=>await css(shell,'accent')==='#bd7137'));store.undo(m.id);
    let step=0;agent.setProvider({name:'look-tool-fake',available:()=>true,complete:async()=>step++?{stop_reason:'end_turn',content:[{type:'text',text:'Updated.'}]}:{stop_reason:'tool_use',content:[{type:'tool_use',id:'look-tool',name:'change_look',input:{id:m.id,patch:'{"tokens":{"accent":"#ba6532"}}'}}]}});
    r=await agent.run({goal:'change the look use this tab',page:tabs.pageFor(F),inTab:true,profile:P0,log:()=>{},confirm:async()=>false});check('agent change_look tool uses the same validated path',r.ok&&plugins.look(P0).tokens.accent==='#ba6532');
    // Chat's real SSE tool path, on a loopback fake, on the selected profile only.
    chatServer=http.createServer((req,res)=>{req.resume();req.on('end',()=>{res.writeHead(200,{'content-type':'text/event-stream'});const arg=JSON.stringify({id:m.id,patch:'{"tokens":{"accent":"#a65e36"}}'});res.end('data: '+JSON.stringify({choices:[{delta:{tool_calls:[{index:0,function:{name:'change_look',arguments:arg}}]},finish_reason:'tool_calls'}]})+'\n\ndata: '+JSON.stringify({choices:[],usage:{prompt_tokens:40,completion_tokens:20}})+'\n\ndata: [DONE]\n\n');});});await new Promise(resolve=>chatServer.listen(0,'127.0.0.1',resolve));
    await I(`epochInternal.ai.mode('paid')`);await I(`epochInternal.ai.setModel('openai-compatible','look-model','http://127.0.0.1:${chatServer.address().port}/v1')`);r=await W(CT).executeJavaScript(`epochChat.send('change the look to a muted orange',{provider:'custom',model:'look-model'})`);check('chat change_look tool applies from real fake SSE',r.ok&&plugins.look(P0).tokens.accent==='#a65e36');
    store.configure({liveEditing:false});const v=store.edit(m.id).versions.length;r=await S(`run('/look red')`);check('AI live editing toggle blocks edits',!r.ok&&store.edit(m.id).versions.length===v);store.configure({liveEditing:true});
    await I(`epochInternal.plugins.set('fixture-art',{settings:{flag:false}})`);const version=store.edit(m.id).versions.at(-2).id;await I(`epochInternal.plugins.restore('fixture-art',${JSON.stringify(version)})`);check('any retained plugin version can be restored',store.edit(m.id).versions.at(-1).label.startsWith('restored'));
    check('plugin text stays literal in Settings',await I(`!![...document.querySelectorAll('#pluginLibrary p')].find(e=>e.textContent.includes('<script>hostile text</script>')) && !document.querySelector('#pluginLibrary img')`));
    if(PB)check('enabled flags, settings, look edits and versions stay per profile',!plugins.of(PB).state(m.id).enabled&&!plugins.of(PB).state(m.id).settings.flag&&plugins.of(PB).current(m.id).files['tokens.json']!==store.current(m.id).files['tokens.json']);
    // Road settings still use the original bridge and saved tweak inputs.
    store.configure({background:'road'});tabs.activate(home);await loaded(home);
    // Load completion precedes onHomeReady's async option/current reads; the previous background's cache is still valid data.
    const roadScene=`typeof dotRun==='function' && typeof dotState==='function' && typeof S==='object'`;
    const roadReady=await until(async()=>{
      const wc=W(home);if(!wc.getURL().startsWith('dot-plugin://road/')||wc.isLoading()||!await wc.executeJavaScript(roadScene))return false;
      const scene=await wc.executeJavaScript(`({car:S.car,cars:dotState().commands.filter(c=>c.c.startsWith('/car ')).map(c=>c.c.slice(5))})`);
      r=await S(`epoch.startPage.get()`);
      return r.ok&&r.current?.car===scene.car&&JSON.stringify(r.options?.car)===JSON.stringify(scene.cars);
    },15000);
    check('Road options and current values belong to the loaded scene',!!roadReady,r);
    if(!roadReady)throw new Error('Road options did not reach the loaded scene');
    const choices=store.current('road').manifest.settings.car.enum;
    const car=r.options.car.find(x=>x!==r.current.car&&choices.includes(x));
    const setR=await I(`epochInternal.plugins.set('road',{settings:{car:${JSON.stringify(car)}}})`);
    check('wrapped Road plugin settings drive its unchanged dotRun/dotState scene',setR.ok&&!!await until(async()=>{
      const applied=await S(`epoch.startPage.get()`);
      return applied.prefs.car===car&&applied.current?.car===car&&W(home).executeJavaScript(`${roadScene} && S.car===${JSON.stringify(car)}`);
    },15000),{car,setR,current:r.current,scene:await W(home).executeJavaScript('typeof S==="object"?S.car:null').catch(e=>String(e))});
    await I(`epochInternal.plugins.configure({background:''})`);check('disabling the background shows a core home with working commands',!!await until(()=>W(home).executeJavaScript(`typeof epochState==='function' && !document.querySelector('canvas')`)));
    store.configure({background:'fixture-art'});await until(()=>W(home).getURL().startsWith('dot-plugin://fixture-art/')&&!W(home).isLoading());W(home).forcefullyCrashRenderer();check('a crashed background falls back to a working core home',!!await until(()=>W(home).getURL().includes('/pages/start.html')&&!W(home).isLoading()));
    store.configure({background:'fixture-art'});await until(()=>W(home).getURL().startsWith('dot-plugin://fixture-art/'));
    r=await I(`epochInternal.plugins.remove('fixture-art')`);check('removing an active background returns to a working core home',r.ok&&!!await until(()=>W(home).getURL().includes('/pages/start.html')));check('remove moves library metadata to fake Trash and leaves unpacked source intact',!plugins.entries.has(m.id)&&fs.existsSync(root)&&fs.readdirSync(path.join(profiles.windowOf(P0).profile.dir,'../../plugin-test-trash')).some(x=>x.startsWith(m.id)));
    for(const id of [CT,GT,IT])tabs.close(id);
  } finally {
    host.endTransition(P0);host.closePreview(P0);agent.setProvider(null);if(chatServer)await new Promise(resolve=>chatServer.close(resolve));
    require('../settings-store').of(P0).set('ai',oldAI);
    Object.assign(store.data,saved);store.save();require('../looks').refresh(P0);tabs.refreshBackgrounds();
    if(plugins.entries.has(m.id))await plugins.remove(m.id);fs.rmSync(root,{recursive:true,force:true});
    tabs.activate(F);if(!W(SET)?.isDestroyed())tabs.close(SET);if(mainExports.windowOf(P0).dockOpen)await S(`epoch.chat.toggle()`);
  }
};
