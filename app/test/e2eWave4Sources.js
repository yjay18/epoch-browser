// Hidden Electron integration. All accounts point at local HTTPS/TLS fixtures; no owner data or real services.
'use strict';
module.exports=async({check,until,tabs,W,loaded,P0,mainExports,invoke})=>{
 const fs=require('node:fs'),path=require('node:path'),A=require('../accounts'),D=require('../dashboards'),keys=require('../keys'),sources=require('../source-accounts'),profiles=require('../profiles');
 const fx=await require('./source-account-fixture')(),oldOf=A.of,boardStore=D.of(P0),baseline=boardStore.state,win=mainExports.windowOf(P0),selected=win.dashboardId,selectedName=win.dashboardName,previous=tabs.activeId(),file=path.join(P0.dir,'accounts.json'),saved=fs.existsSync(file)?fs.readFileSync(file):null,made=[];let privateWindow;
 const settingsStore=require('../settings-store').of(P0),chatModule=require('../chat-store'),chat=chatModule.of(P0),savedAi=settingsStore.get('ai'),savedPick=chat.catalog().pick,modelRequests=[],guardHits=[];let chatId;
 const modelServer=require('node:http').createServer((req,res)=>{if(req.url.startsWith('/guard')){guardHits.push(req.url);if(req.url==='/guard-redirect')res.writeHead(302,{location:'/guard-target'});else res.writeHead(200,{'content-type':'text/plain'});res.end('Fixture');return;}let raw='';req.on('data',b=>raw+=b);req.on('end',()=>{modelRequests.push(JSON.parse(raw));res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta:{content:'Fixture widgets are connected.'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');});});
 await new Promise(resolve=>modelServer.listen(0,'127.0.0.1',resolve));
 const update=()=>{for(const w of mainExports.windowsOf(P0))for(const space of Object.values(w.tabs.listAll().spaces))for(const tab of space.tabs){const wc=w.tabs.wcOf(tab.id);if(wc&&!wc.isDestroyed())wc.send('dashboards:update',{});}};
 if(saved)require('../store').writePrivate(file,JSON.stringify({v:1,accounts:[]}));
 const store=A.create({profile:P0,userData:P0.dir,sendToAll:update},fx.options);A.of=p=>p===P0?store:oldOf(p);
 try{
  const guardURL='http://127.0.0.1:'+modelServer.address().port,seen=[];
  const read=route=>globalThis.fetch(guardURL+route,{redirect:'manual',signal:AbortSignal.timeout(5000),validateIP:ip=>{seen.push(ip);return !!require('node:net').isIP(ip||'')&&!A.privateHost(ip);}});
  let refused=false;try{await read('/guard-body');}catch{refused=true;}
  check('Sources Chromium rejects the actual private response IP',refused&&seen.length>0&&seen.every(ip=>!!require('node:net').isIP(ip||'')&&A.privateHost(ip)),seen);
  seen.length=0;refused=false;try{await read('/guard-redirect');}catch{refused=true;}
  check('Sources Chromium rejects a private redirect hop without following',refused&&seen.length>0&&seen.every(ip=>!!require('node:net').isIP(ip||'')&&A.privateHost(ip))&&!guardHits.includes('/guard-target'),seen);
  seen.length=0;const permitted=await globalThis.fetch(guardURL+'/guard-allowed',{redirect:'manual',signal:AbortSignal.timeout(5000),validateIP:ip=>{seen.push(ip);return !!require('node:net').isIP(ip||'');}});
  check('Sources Chromium guard permits an injected local fixture',permitted.status===200&&seen.length>0&&A.privateHost(seen[0]));
  for(const [name,guard]of [['a plain',{}],['an allowed',{validateIP:ip=>!!require('node:net').isIP(ip||'')}]]){
   const hop=await globalThis.fetch(guardURL+'/guard-redirect',{redirect:'manual',signal:AbortSignal.timeout(5000),...guard}).then(r=>[r.status,r.headers.get('location')],e=>[e.message]);
   check('455 Chromium hands '+name+' redirect back without following it',hop[0]===302&&hop[1]===guardURL+'/guard-target'&&!guardHits.includes('/guard-target'),hop);
  }
  const settings=tabs.openSettings();made.push(settings);await loaded(settings);const C=js=>W(settings).executeJavaScript(js,true);await C(`openSettingsSection('accounts');true`);
  for(const [index,input]of fx.inputs.entries()){
   await C(`(()=>{const a=${JSON.stringify(input)};document.getElementById('accountAdd').click();document.getElementById('accountKind').value=a.kind;document.getElementById('accountKind').dispatchEvent(new Event('change'));document.getElementById('accountLabel').value=a.label;document.getElementById('accountSecret').value=a.secret;if(a.settings)for(const [k,id]of [['host','accountHost'],['port','accountPort'],['username','accountUsername'],['preset','accountPreset']])document.getElementById(id).value=a.settings[k];document.getElementById('accountForm').requestSubmit();return true;})()`);
   check('Sources add '+input.kind+' through Settings',!!await until(()=>store.list().length===index+1),await C(`document.getElementById('accountStatus').textContent`));
   check('Sources '+input.kind+' secret input clears',await C(`document.getElementById('accountSecret').value===''`));
  }
  check('Sources account helpers use sans and mail identifies host and username',await C(`(()=>{const text=document.getElementById('accountList').textContent;return text.includes(${JSON.stringify(fx.inputs[3].settings.host)})&&text.includes(${JSON.stringify(fx.inputs[3].settings.username)})&&!getComputedStyle(document.getElementById('accountHelp')).fontFamily.includes('Mono');})()`));
  const rows=store.list(),by=kind=>rows.find(a=>a.kind===kind),d=boardStore.create('Connected fixtures');
  const specs=[['agenda','calendar',{accounts:[by('calendar').id],days:7}],['queue','github',{account:by('github').id,sections:['reviews','checks','assigned']}],['queue','linear',{account:by('linear').id,sections:['assigned','created']}],['mail','mail',{account:by('mail').id}],['packages','packages',{account:by('17track').id,items:[{number:'1Z999AA10123456784',label:'Fake keyboard'}]}]];
  for(const [type,kind,data]of specs)boardStore.add(d.id,{type,title:'Fake '+kind,source:{kind},data,grid:{x:0,y:0,w:6}});
  const dash=D.open(P0,d.id).tabId;made.push(dash);require('../plugin-host').endTransition(P0);await loaded(dash);const B=js=>W(dash).executeJavaScript(js,true);D.view(P0,d.id);await store.settled();await B('load();true');
  for(const [name,text]of [['agenda','Fake studio review'],['GitHub queue','Fake browser polish'],['Linear queue','FAKE-12'],['mail','Fake unread subject'],['packages','In transit (fixture)']])check('Sources render '+name,!!await until(()=>B(`document.getElementById('widgetGrid').textContent.includes(${JSON.stringify(text)})`)));
  const attached=sources.chat(P0,boardStore.get(d.id)),serialized=JSON.stringify(attached);check('Sources chat attachment has no credentials',fx.inputs.every(x=>!serialized.includes(x.secret)));check('Sources mail attachment is counts only',attached.widgets.find(w=>w.type==='mail').data.count===2&&!serialized.includes('Fake unread subject'));
  settingsStore.set('ai',{provider:'openai-compatible',baseUrl:'http://127.0.0.1:'+modelServer.address().port+'/v1',model:'sources-fixture',mode:'paid'});chat.setModel('custom','sources-fixture');
  const skills=require('../skills'),skillFactory=skills.session;let turn;
  skills.session=(...args)=>{const session=skillFactory(...args);if(args[0]===P0)turn=session;return session;};
  try{const answer=await chat.send({provider:'custom',model:'sources-fixture',text:'Describe the connected widgets.',dashboardId:d.id});chatId=answer.chatId;check('Sources real chat request contains counts without mail or credentials',answer.ok&&modelRequests.some(body=>body.messages.some(m=>typeof m.content==='string'&&m.content.includes('\"count\":2')))&&fx.inputs.every(x=>!JSON.stringify(modelRequests).includes(x.secret))&&!JSON.stringify(modelRequests).includes('Fake unread subject')&&!JSON.stringify(modelRequests).includes('No owner mail.'));check('Sources external attachment sets all recall taint flags',!!turn?.state.viewTainted&&turn.state.tabTainted&&turn.state.dashboardTainted);}finally{skills.session=skillFactory;}
  const inspection=await D.inspect(P0,d.id,{model:'fixture-text'});check('Sources inspection redacts mail and omits pictures',!JSON.stringify(inspection).includes('Fake unread subject')&&!inspection.images);
  fx.reject(true);fx.advance(16*60000);D.refresh(P0,boardStore.get(d.id).widgets.find(w=>w.source.kind==='github').id);await store.settled();await B('load();true');check('Sources token rejected state',!!await until(()=>B(`document.getElementById('widgetGrid').textContent.includes('Token rejected')`)));fx.reject(false);
  const mail=by('mail'),removed=await invoke('accounts:remove',W(settings),{id:mail.id});check('Sources remove clears encrypted slot',removed.ok&&!keys.get(A.slot(mail),P0));await B('load();true');check('Sources remove clears mail snapshot',!await B(`document.getElementById('widgetGrid').textContent.includes('Fake unread subject')`));
  const web=tabs.create({url:'about:blank'});made.push(web);await loaded(web);check('Sources web sender cannot read accounts',!(await invoke('accounts:list',W(web),{})).ok);
  const incognito=require('../incognito');await incognito.open(P0);const Pi=incognito.childOf(P0);privateWindow=mainExports.windowOf(Pi);await privateWindow.shellReady;const iset=privateWindow.tabs.openSettings(),iwc=privateWindow.tabs.wcOf(iset);await until(()=>!iwc.isLoading());for(const channel of ['accounts:list','accounts:add','accounts:edit','accounts:remove'])check('Sources private refusal '+channel,(await invoke(channel,iwc,{...fx.inputs[0],id:by('calendar').id,patch:{label:'No'}})).error==='incognito');
  check('Sources private snapshots do not read parent accounts',sources.snapshot(Pi,boardStore.get(d.id).widgets[0]).data.events.length===0);
 }finally{
  if(chatId)await chat.remove(chatId);settingsStore.set('ai',savedAi);if(savedPick)chat.setModel(savedPick.provider,savedPick.model);modelServer.closeAllConnections();await new Promise(resolve=>modelServer.close(resolve));
  if(privateWindow&&!privateWindow.win.isDestroyed())await require('../incognito').closeFor(P0);
  for(const a of store.list())await store.remove(a.id);store.dispose();A.of=oldOf;await fx.close();if(saved)fs.writeFileSync(file,saved);else fs.rmSync(file,{force:true});
  require('../store').writePrivate(path.join(P0.dir,'dashboards.json'),JSON.stringify({...baseline,layoutVersion:1}));D.of.drop(P0.id);win.dashboardId=selected;win.dashboardName=selectedName;for(const id of made.reverse())if(tabs.has(id))tabs.close(id);if(tabs.has(previous))tabs.activate(previous);D.syncBackground(P0);
 }
};
