// Hidden fixture-only design turn, Undo, toolbar geometry and recipe OG covers.
'use strict';
const http=require('node:http'),fixture=require('./w7-car-fixture');
module.exports=async({S,check,until,tabs,loaded,P0,mainExports,invoke})=>{
 const D=require('../dashboards'),store=D.of(P0),settings=require('../settings-store').of(P0),chat=require('../chat-store').of(P0),wr=mainExports.windowOf(P0);
 const oldAI=settings.get('ai'),oldChat=settings.get('chat'),oldPrefs=store.state.prefs,previous=tabs.activeId(),oldDashboard=wr.dashboardId,wasDock=wr.dockOpen,initialTabs=new Set(tabs.resourceTabs().map(t=>t.id));
 let base,d,w,tab,wc,chatId,step=0,itemReads=0,attached=false;const requests=[];
 const server=http.createServer((req,res)=>{
  if(req.url==='/cover.png'){res.writeHead(200,{'content-type':'image/png'});return res.end(fixture.png(0));}
  if(req.url==='/game'){itemReads++;res.writeHead(200,{'content-type':'text/html'});return res.end('<!doctype html><meta property="og:image" content="'+base+'/cover.png"><title>Moon Atlas</title><h1>Moon Atlas</h1>');}
  if(req.url==='/releases'){res.writeHead(200,{'content-type':'text/html'});return res.end('<!doctype html><title>Releases</title><h1>Releases</h1><a href="'+base+'/game">Moon Atlas</a><p>January 7, 2027 · PS5</p>');}
  if(req.url!=='/v1/chat/completions'||req.method!=='POST'){res.writeHead(404);return res.end();}
  let raw='';req.on('data',b=>raw+=b);req.on('end',()=>{try{const body=JSON.parse(raw);requests.push(body);
   if(!body.stream){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({items:[{title:'Moon Atlas',date:'2027-01-07',tags:['PS5'],url:base+'/game'},{title:'Orbit',date:'2027-02-01',tags:['Switch 2']}]})},finish_reason:'stop'}],usage:{prompt_tokens:50,completion_tokens:50}}));}
   const sequence=[{name:'set_widget_design',input:{widget:w.id,revision:store.state.revision,template:'Shelf',look:{accent:'#ff6a2b',density:'comfortable',chrome:'flat'},css:'body{display:none}.dashboard *{display:none}.carousel-title{font-size:19px;position:fixed}'}},{name:'set_dashboard_design',input:{dashboard:d.id,revision:store.state.revision,css:':scope{gap:20px}'}},{name:'set_widget_view',input:{widget:w.id,revision:store.state.revision,view:{toolbar:'inline',sort:{column:'date',direction:'asc'}}}}];
   const tool=sequence[step++],delta=tool?{tool_calls:[{index:0,id:'wdesign_'+step,function:{name:tool.name,arguments:JSON.stringify(tool.input)}}]}:{content:'The Shelf design is ready.'};
   res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:tool?'tool_calls':'stop'}],usage:{prompt_tokens:50,completion_tokens:30}})+'\n\ndata: [DONE]\n\n');
  }catch{res.writeHead(500);res.end('{}');}});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port;
 try{
  settings.set('ai',{provider:'openai-compatible',model:'wdesign-fixture',baseUrl:base+'/v1',mode:'paid'});settings.set('chat.readPages',false);store.configure({model:'chat',paused:false,notifications:false});
  d=store.create('Widget design');w=store.add(d.id,{type:'carousel',title:'Upcoming game releases',data:{items:[]},recipe:{urls:[base+'/releases'],instructions:'Read titles, exact dates, platforms and links. No image is present in this schedule.',shape:require('../recipe-carousel').SHAPE},schedule:0,grid:{x:0,y:0,w:12,h:1}});
  const refreshed=await D.refresh(P0,w.id);check('W8 design recipe discovers fixture OG cover',refreshed.ok&&store.find(w.id).widget.data.items[0].image===base+'/cover.png'&&itemReads===1);store.configure({paused:true});const before=structuredClone(store.find(w.id).widget);
  tab=D.open(P0,d.id).tabId;await loaded(tab);require('../plugin-host').endTransition(P0);wc=tabs.wcOf(tab);const B=code=>wc.executeJavaScript(code);await until(()=>B("typeof load==='function'"));
  if(!wc.debugger.isAttached()){wc.debugger.attach();attached=true;}await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
  await B('load()');check('W8 design inline toolbar stays on one row at 1280',!!await until(()=>B("(()=>{const c=document.querySelector('.widget-view-controls'),r=[...c.children].map(n=>n.getBoundingClientRect());return innerWidth===1280&&Math.max(...r.map(x=>x.top))-Math.min(...r.map(x=>x.top))<8})()")));
  await B("$('changeChat').click();true");await until(()=>wr.dock&&!wr.dock.webContents.isLoading()&&wr.dock.webContents.executeJavaScript(`S.dashboardId===${JSON.stringify(d.id)}`));const C=code=>wr.dock.webContents.executeJavaScript(code);
  await C("S.provider='custom';S.model='wdesign-fixture';$('input').value='Design this widget with Shelf, one orange accent and larger titles, and keep the toolbar inline';send();true");await until(()=>C('S.messages.length>0'),20000);await until(()=>C('!S.busy&&!S.live'),60000); // send() starts asynchronously: wait for the turn to exist before waiting for it to end
  chatId=await C('S.chatId');
  const designed=store.find(w.id).widget;check('W8 design model sets template look and CSS in one turn',requests.some(r=>r.tools?.some(t=>t.function?.name==='set_widget_design'))&&designed.design?.template==='Shelf'&&designed.style?.chrome==='flat'&&designed.design.css.includes('font-size:19px')&&!designed.design.css.includes('position'),{advertised:requests.some(r=>r.tools?.some(t=>t.function?.name==='set_widget_design')),tools:(requests.at(-1)?.tools||[]).map(t=>t.function?.name).slice(0,40),design:designed.design,style:designed.style,chatState:await C("JSON.stringify({status:document.getElementById('status')?.textContent,busy:S.busy,live:S.live,dash:S.dashboardId,provider:S.provider,model:S.model,msgs:S.messages.slice(-2).map(m=>({role:m.role,text:String(m.text||'').slice(0,160),error:m.error}))})")});
  await B('load()');check('W8 design CSS cannot escape the widget',await B("getComputedStyle(document.body).display!=='none'&&getComputedStyle($('widgetGrid')).display!=='none'&&getComputedStyle(document.querySelector('.carousel-title')).fontSize==='19px'&&[...document.querySelectorAll('.widget-card style')].every(s=>!s.textContent.includes('body{')&&s.textContent.includes('[data-widget-id='))"));
  await B("$('accept').click();true");await until(()=>!store.draftOf(d.id));await B('load()');await B("$('layoutUndo').click();true");check('W8 design Undo restores template look CSS and toolbar',!!await until(()=>JSON.stringify(store.find(w.id).widget)===JSON.stringify(before)&&!store.get(d.id).design));
  await B('load()');check('W8 design carousel loads discovered cover without referrer',!!await until(()=>B("(()=>{const i=document.querySelector('.carousel-cover img');if(!i)return false;i.loading='eager';return i.complete&&i.naturalWidth>0&&i.referrerPolicy==='no-referrer'})()")));
  store.ownerEdit(w.id,{view:{toolbar:'menu'}},store.state.revision);await B('load()');wc.focus();
  await B("document.querySelector('.widget-view-menu>button').focus();true");for(const type of ['keyDown','char','keyUp'])wc.sendInputEvent({type,keyCode:type==='char'?'\r':'Return'});
  {const opened=!!await until(()=>B("!!document.querySelector('.widget-view-popover:popover-open')&&document.activeElement.classList.contains('widget-view-search')"));check('W8 design menu toolbar opens by keyboard',opened,opened?undefined:await B("JSON.stringify({open:!!document.querySelector('.widget-view-popover:popover-open'),active:document.activeElement&&(document.activeElement.tagName+'.'+document.activeElement.className),hasFocus:document.hasFocus()})"));}
  wc.sendInputEvent({type:'keyDown',keyCode:'Escape'});wc.sendInputEvent({type:'keyUp',keyCode:'Escape'});check('W8 design Escape restores toolbar trigger focus',!!await until(()=>B("!document.querySelector('.widget-view-popover:popover-open')&&document.activeElement===document.querySelector('.widget-view-menu>button')")));
  // Unchanged data and clock ticks keep the very same focused node; a real change re-renders and puts focus back on the same control.
  const tea=store.add(d.id,{type:'timer',title:'Tea',source:{kind:'live',data:'timer'},data:{seconds:600,startedAt:Date.now(),running:true}}),T=`document.querySelector('[data-id="${tea.id}"] .widget-body')`;await B('load()');await until(()=>B(`!!${T}?.querySelector('button')`));
  await B("window.__kept=document.querySelector('.widget-view-menu>button');__kept.focus();true");await B('load()');const toolbarKept=await B("document.activeElement===__kept&&__kept.isConnected");
  await B(`window.__kept=${T}.querySelector('button');__kept.focus();window.__shown=${T}.querySelector('.widget-content').textContent;true`);await B('load()');
  const tickKept=!!await until(()=>B(`document.activeElement===__kept&&__kept.isConnected&&${T}.querySelector('.widget-content').textContent!==__shown`),4000);
  store.ownerEdit(tea.id,{title:'Green tea'},store.state.revision);await B('load()');const restored=!!await until(()=>B(`!__kept.isConnected&&document.activeElement===${T}.querySelector('button')`));
  check('W8 focus inside a widget survives load and a timer tick',toolbarKept&&tickKept&&restored,JSON.stringify({toolbarKept,tickKept,restored}));
  const web=tabs.create({url:base+'/game'});await loaded(web);check('W8 design web sender cannot edit widget designs',(await invoke('widget:edit',tabs.wcOf(web),{id:w.id,patch:{design:{template:'Shelf'}},revision:store.state.revision})).error==='forbidden');
 }finally{
  if(wc&&!wc.isDestroyed()&&wc.debugger.isAttached()){await wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride').catch(()=>{});if(attached)wc.debugger.detach();}
  if(tab)await require('./home-harness').closeDashboard(tabs,tab);
  if(chatId)await chat.remove(chatId);if(d&&store.draftOf(d.id))store.discard(d.id);if(d&&store.get(d.id))store.remove(d.id,store.state.revision);settings.set('ai',oldAI);settings.set('chat',oldChat);store.configure(oldPrefs);wr.dashboardId=oldDashboard;
  for(const t of [...tabs.resourceTabs()])if(!initialTabs.has(t.id)&&tabs.has(t.id))tabs.close(t.id);if(tabs.has(previous))tabs.activate(previous);if(!wasDock&&wr.dockOpen)await S('epoch.chat.toggle()');server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 }
};
