// The shared native harness keeps every fixture hidden; no external URLs are allowed to load.
'use strict';
module.exports=async({check,until,tabs,W,loaded,P0,mainExports,invoke,shell,base})=>{
 const fs=require('node:fs'),path=require('node:path'),D=require('../dashboards'),S=require('../source-local'),F=require('../focus'),T=require('../site-time'),K=require('../widget-kit'),L=require('../local-widget-kit'),profiles=require('../profiles');
 const store=D.of(P0),baseline=store.state,wr=mainExports.windowOf(P0),previous=tabs.activeId(),selected=wr.dashboardId,files=['focus.json','captures.json','site-time.json','routines.json'].map(f=>[f,fs.existsSync(path.join(P0.dir,f))?fs.readFileSync(path.join(P0.dir,f)):null]),settings=require('../settings-store').of(P0),savedTime=settings.get('siteTime'),savedSidebar=settings.get('sidebar'),savedBackground=settings.get('backgroundAgent'),savedSchedules=settings.get('schedules'),savedUnread=wr.panelUnread;let tab,web,settingsTab,createdRoutine,question;
 const localPort=new URL(base).port;
 try{
  settings.set('backgroundAgent',{enabled:true});settings.set('schedules',{...savedSchedules,paused:false});
  const d=store.create('Wave four local'),focus=store.add(d.id,{type:'focus',source:{kind:'focus'}}),habit=store.add(d.id,{type:'habit',source:{kind:'owner'},data:{habits:[{name:'Read',days:[]}]}}),capture=store.add(d.id,{type:'capture',source:{kind:'owner'}}),todo=store.add(d.id,{type:'checklist',source:{kind:'owner'},data:{items:[]}}),budget=store.add(d.id,{type:'stat',source:{kind:'epoch',data:'budget'}}),consoleWidget=store.add(d.id,{type:'list',source:{kind:'epoch',data:'routines'}}),panelWidget=store.add(d.id,{type:'list',source:{kind:'epoch',data:'panels'}}),sitesWidget=store.add(d.id,{type:'chart',source:{kind:'epoch',data:'sites'}});
  tab=D.open(P0,d.id).tabId;await loaded(tab);require('../plugin-host').endTransition(P0);const B=code=>W(tab).executeJavaScript(code,true),local=(id,action,value)=>invoke('local-widget:interact',W(tab),{id,action,value});
  check('Local focus idle controls render',!!await until(()=>B(`!!document.querySelector('[aria-label="Focus minutes"]')`)));
  // This HTTP page is loopback. Block localhost and its subdomain without sending either request.
  let r=await local(focus.id,'focus-start',{minutes:25,domains:['localhost'],muteNotifications:true});
  check('Local start focus persists the session',r.ok&&!!F.of(P0).session&&fs.existsSync(path.join(P0.dir,'focus.json')));
  web=tabs.create({url:'http://localhost:'+localPort+'/focus'});await until(()=>tabs.list().tabs.find(x=>x.id===web)?.internal==='focus');
  check('Local blocked navigation shows the focus page',tabs.list().tabs.find(x=>x.id===web)?.internal==='focus'&&await until(()=>W(web).getURL().startsWith(F.PAGE)));
  tabs.navigate(web,'http://sub.localhost:'+localPort+'/focus');web=tabs.activeId();await until(()=>W(web)?.getURL().startsWith(F.PAGE));
  check('Local focus blocks subdomains',F.of(P0).blocks('http://sub.localhost:'+localPort+'/focus')&&tabs.list().tabs.find(x=>x.id===web)?.internal==='focus');
  check('Local focus session survives module restart',F.create(P0).session.endsAt===F.of(P0).session.endsAt);
  // The real page link grants the allowance before returning to the loopback fixture.
  await W(web).executeJavaScript(`document.querySelector('a[data-action="allow"]').click();true`);
  check('Local Allow 5 minutes releases the blocked domain',!!await until(()=>!F.of(P0).blocks('http://sub.localhost:'+localPort+'/focus')));
  r=await local(focus.id,'focus-end');check('Local end focus records an early finish',r.ok&&!F.of(P0).session&&F.of(P0).log.at(-1)?.completed===false);
  tabs.activate(tab);await B('load()');await local(habit.id,'habit-toggle',{index:0,day:L.day(Date.now())});
  check('Local habit toggle persists and updates streak',store.find(habit.id).widget.data.habits[0].days.includes(L.day(Date.now()))&&L.streak(store.find(habit.id).widget.data.habits[0].days).current===1);
  check('Local heatmap exposes 84 labelled dot squares',!!await until(()=>B(`document.querySelectorAll('[data-id="${habit.id}"] .habit-dot').length===84`)));
  await B(`(()=>{const n=document.querySelector('[data-id="${capture.id}"] input');n.value='Keep the exact native capture';n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));})()`);
  check('Local capture input adds owner text',!!await until(()=>S.captures(P0).list(capture.id).some(x=>x.text==='Keep the exact native capture')));let item=S.captures(P0).list(capture.id)[0];
  await until(()=>B(`!!document.querySelector('[data-id="${capture.id}"] .capture-todo summary')`));await B(`document.querySelector('[data-id="${capture.id}"] .capture-todo summary').click();document.querySelector('[data-id="${capture.id}"] .capture-targets button').click();true`);await until(()=>S.captures(P0).list(capture.id).length===0);check('Local capture menu moves to the chosen to-do',store.find(todo.id).widget.data.items[0].text==='Keep the exact native capture'&&S.captures(P0).list(capture.id).length===0);
  await local(capture.id,'capture-add',{text:'Delete native capture'});item=S.captures(P0).list(capture.id)[0];await until(()=>B(`document.querySelector('[data-id="${capture.id}"] .capture-copy')?.textContent.includes('Delete native capture')`));await B(`document.querySelector('[data-id="${capture.id}"] .capture-delete').click();true`);check('Local capture delete removes the item',!!await until(()=>S.captures(P0).list(capture.id).length===0));await until(()=>B(`[...document.querySelectorAll('[data-id="${capture.id}"] button')].some(n=>n.textContent==='Undo delete')`));await B(`[...document.querySelectorAll('[data-id="${capture.id}"] button')].find(n=>n.textContent==='Undo delete').click();true`);check('Local capture Undo restores the deleted row',!!await until(()=>S.captures(P0).list(capture.id).some(x=>x.id===item.id)));await local(capture.id,'capture-delete',{id:item.id});
  // Two valid noisy originals would have overflowed the former snapshot; only Open transfers original pixels.
  const {nativeImage}=require('electron'),pixels=Buffer.alloc(600*600*4);let seed=1;for(let i=0;i<pixels.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;pixels[i]=i%4===3?255:seed>>>24;}
  const original='data:image/png;base64,'+nativeImage.createFromBitmap(pixels,{width:600,height:600}).toPNG().toString('base64'),images=[];
  for(let i=0;i<2;i++){await local(capture.id,'capture-add',{text:'Native image '+i,image:original});images.push(S.captures(P0).list(capture.id).at(-1));}
  await B('load()');const imageSnapshot=S.snapshot(P0,store.find(capture.id).widget);
  check('Local capture thumbnails keep all metadata and Delete visible',imageSnapshot.local.items.length===2&&Buffer.byteLength(JSON.stringify(imageSnapshot.local))<2*1024*1024&&imageSnapshot.local.items.every(x=>x.mime&&x.image?.startsWith('data:image/jpeg;')&&x.image!==original)&&!!await until(()=>B(`document.querySelectorAll('[data-id="${capture.id}"] .capture-row').length===2&&document.querySelectorAll('[data-id="${capture.id}"] .capture-delete[aria-label^="Delete " ]').length===2`)));
  await B(`document.querySelector('[data-id="${capture.id}"] .capture-row button').click();true`);
  check('Local capture Open loads the full original on demand',!!await until(()=>B(`document.querySelector('.capture-preview img')?.naturalWidth===600`)));
  await B(`document.querySelector('.capture-preview button')?.click();true`);for(const x of images)await local(capture.id,'capture-delete',{id:x.id});
  const snapshot=S.snapshot(P0,store.find(budget.id).widget);check('Local budget matches the usage ledger',snapshot.local.spent===require('../usage').report().month.usd&&snapshot.local.cap===require('../usage').caps().browser);
  check('Local budget stat renders its cap progress',!!await until(()=>B(`!!document.querySelector('[data-id="${budget.id}"] progress')&&document.querySelector('[data-id="${budget.id}"] .widget-number').textContent.startsWith('$')`)));
  settings.set('sidebar',{...savedSidebar,enabled:true,panels:[{id:'w4native',name:'Fixture messages',url:base+'/panel',showUnread:true},{id:'w4muted',name:'Muted messages',url:base+'/muted',showUnread:false}]});wr.panelUnread=new Map([['w4native',12],['w4muted',99]]);await B('load()');
  check('Local panels list shows counts and respects mute',!!await until(()=>B(`(()=>{const n=document.querySelector('[data-id="${panelWidget.id}"]');return n?.textContent.includes('Fixture messages')&&n.textContent.includes('12')&&n.textContent.includes('Muted messages')&&!n.textContent.includes('99');})()`)));
  await local(panelWidget.id,'panel-open',{id:'w4native'});check('Local panel row opens its own side panel',wr.panelId==='w4native');
  await wr.panels.get('w4native').webContents.loadURL('http://localhost:'+localPort+'/panel');
  await local(focus.id,'focus-start',{minutes:25,domains:['localhost']});
  check('Local focus closes an already navigated side panel',wr.panelId===null&&!!wr.focusPanel);
  check('Local focus refuses reopening a navigated blocked panel',require('../sidebar').open(wr,'w4native')===false&&wr.panelId===null);
  await local(focus.id,'focus-end');await invoke('sidebar:close',shell,{});tabs.activate(tab);
  let at=Date.now();const tracker=T.create({dir:P0.dir,id:'native-tracker'},{now:()=>at});const sample=v=>{tracker.sample({url:base+'/time',focused:true,active:true,enabled:true,...v});at+=1000;};sample();sample();sample({focused:false});sample();sample({incognito:true});sample();sample({idle:120});check('Local site time counts only focused active non-private time',tracker.week().total===1);tracker.flush();T.of.drop(P0.id);await B('load()');check('Local site-time widget renders domain bars',!!await until(()=>B(`document.querySelectorAll('[data-id="${sitesWidget.id}"] .site-row progress').length===1`)));tracker.clear();T.of.drop(P0.id);
  settingsTab=tabs.openSettings();await loaded(settingsTab);await W(settingsTab).executeJavaScript(`openSettingsSection('privacy');true`);check('Local Privacy exposes the site-time switch',!!await until(()=>W(settingsTab).executeJavaScript(`!!document.getElementById('siteTimeOn')&&document.getElementById('siteTimeOn').getAttribute('role')==='switch'`)));tabs.activate(tab);
  const routine=require('../routines').of(P0).save({name:'Wave four consent',goal:'No runner should start',steps:['Review fixture'],triggers:[]});createdRoutine=routine.id;await B('load()');check('Local routine console renders status and actions',!!await until(()=>B(`(()=>{const n=document.querySelector('[data-id="${consoleWidget.id}"]');return n?.textContent.includes('Wave four consent')&&n.textContent.includes('Run now')&&n.textContent.includes('Retry last failed');})()`)));
  const confirm=require('../agent-confirm'),previousQuestion=confirm.question;let observed=false;
  confirm.question=opts=>{if(opts.body.includes('Wave four consent')){observed=opts.force===true&&opts.buttons===true;queueMicrotask(()=>opts.settle(false));return {close(){}};}return previousQuestion(opts);};question=()=>confirm.question=previousQuestion;
  r=await local(consoleWidget.id,'routine-run',{id:routine.id});check('Local routine Run now waits for scheduled Yes/No confirmation',observed&&r.error==='skipped');question();question=null;
  const watched=store.add(d.id,{type:'stat',source:{kind:'epoch',data:'budget'},data:{value:0},alert:{kind:'above',threshold:10,previous:'0'}}),off=mainExports.notified.length;
  for(const value of [11,12,13,9,11])store.update(watched.id,w=>w.data.value=value);
  check('Local alert fires once per crossing and re-arms',mainExports.notified.slice(off).filter(n=>n.title==='Epoch · '+watched.title).length===2&&!!store.find(watched.id).widget.alert.lastAt);
  check('Local stat alert renders its rule and fired timestamp',!!await until(()=>B(`document.querySelector('[data-id="${watched.id}"] .widget-last-alert')?.textContent.includes('Alert above 10 · fired ')&&!!document.querySelector('[data-id="${watched.id}"] .widget-last-alert time[title]')&&!!document.querySelector('[data-id="${watched.id}"] .local-alert')`)));
  const page=tabs.create({url:base+'/'});await loaded(page);check('Local web page cannot call owner widget actions',!(await invoke('local-widget:interact',W(page),{id:capture.id,action:'capture-add',value:{text:'Untrusted'}})).ok);tabs.close(page);
  const Pi=profiles.ephemeral(P0);try{check('Local private snapshots never read parent local data',[capture,habit,budget,consoleWidget].every(w=>S.snapshot(Pi,w).local.incognito));}finally{profiles.dropEphemeral(Pi);}
 }finally{
  question?.();F.of(P0).end();if(createdRoutine)require('../routines').of(P0).remove(createdRoutine);
  for(const id of [web,settingsTab,tab])if(id&&tabs.has(id))tabs.close(id);
  require('../store').writePrivate(path.join(P0.dir,'dashboards.json'),JSON.stringify({...baseline,layoutVersion:1}));D.of.drop(P0.id);S.captures.drop(P0.id);T.of.drop(P0.id);settings.set('siteTime',savedTime);settings.set('sidebar',savedSidebar);settings.set('backgroundAgent',savedBackground);settings.set('schedules',savedSchedules);wr.panelUnread=savedUnread;
  for(const [name,bytes]of files){const file=path.join(P0.dir,name);if(bytes)require('../store').writePrivate(file,bytes);else fs.rmSync(file,{force:true});}
  wr.dashboardId=selected;if(tabs.has(previous))tabs.activate(previous);D.syncBackground(P0);
 }
};
