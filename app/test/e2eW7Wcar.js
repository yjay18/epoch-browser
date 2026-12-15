// Hidden recipe, card controls, same-source display switching and gallery. Loopback traffic only.
'use strict';
const http=require('node:http'),fixture=require('./w7-car-fixture');
module.exports=async({S,check,until,tabs,loaded,P0,mainExports,invoke})=>{
 const D=require('../dashboards'),store=D.of(P0),settings=require('../settings-store').of(P0),chat=require('../chat-store').of(P0),wr=mainExports.windowOf(P0);
 const oldAI=settings.get('ai'),oldChat=settings.get('chat'),oldPrefs=store.state.prefs,previous=tabs.activeId(),oldDashboard=wr.dashboardId,wasDock=wr.dockOpen,initialTabs=new Set(tabs.resourceTabs().map(t=>t.id));
 let base,d,tab,wc,chatId,step=0,reads=0,providerCalls=0;const requests=[];
 const server=http.createServer((req,res)=>{
  const cover=/^\/cover\/(\d+)\.png$/.exec(req.url);if(cover){res.writeHead(200,{'content-type':'image/png'});return res.end(fixture.png(+cover[1]));}
  if(req.url==='/releases'){reads++;res.writeHead(200,{'content-type':'text/html'});return res.end('<!doctype html><title>Upcoming releases</title><h1>Release schedule</h1>'+fixture.items(base).map((x,i)=>`<article><img src="/cover/${i}.png" alt="${x.title}"><h2><a href="/game/${i}">${x.title}</a></h2><p>${x.date}</p><p>${x.tags.join(', ')}</p></article>`).join(''));}
  if(/^\/(game\/\d+|trailer)$/.test(req.url)){res.writeHead(200,{'content-type':'text/html'});return res.end('<!doctype html><title>Game fixture</title><h1>Game fixture</h1>');}
  if(req.url!=='/v1/chat/completions'||req.method!=='POST'){res.writeHead(404);return res.end();}
  let raw='';req.on('data',b=>raw+=b);req.on('end',()=>{try{
   const body=JSON.parse(raw);requests.push(body);
   if(!body.stream){providerCalls++;res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({items:fixture.items(base)})},finish_reason:'stop'}],usage:{prompt_tokens:50,completion_tokens:50}}));}
   const w=store.get(d.id)?.widgets[0];
   const sequence=[{name:'use_skill',input:{name:'dashboards'}},{name:'skill_call',input:{skill:'dashboards',action:'create_widget',input:{spec:{type:'carousel',title:'Upcoming game releases',recipe:{urls:[base+'/releases'],instructions:'Read games, exact dates, platforms, covers and links',shape:require('../recipe-carousel').SHAPE},schedule:0,grid:{x:0,y:0,w:12,h:1}}}}},{name:'test_widget',input:{widget:w?.id||'Upcoming game releases'}},{name:'set_widget_display',input:{widget:w?.id,display:'table'}},{name:'set_widget_view',input:{widget:w?.id,revision:store.state.revision,view:{sort:{column:'date',direction:'asc'}}}},{name:'set_widget_display',input:{widget:w?.id,display:'carousel'}}];
   const tool=sequence[step++],delta=tool?{tool_calls:[{index:0,id:'wcar_'+step,function:{name:tool.name,arguments:JSON.stringify(tool.input)}}]}:{content:'The release cards are ready to accept.'};
   res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:tool?'tool_calls':'stop'}],usage:{prompt_tokens:50,completion_tokens:30}})+'\n\ndata: [DONE]\n\n');
  }catch{res.writeHead(500);res.end('{}');}});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port;
 try{
  settings.set('ai',{provider:'openai-compatible',model:'wcar-fixture',baseUrl:base+'/v1',mode:'paid'});settings.set('chat.readPages',false);store.configure({model:'chat',paused:false});
  d=store.create('Carousel test');tab=D.open(P0,d.id).tabId;await loaded(tab);require('../plugin-host').endTransition(P0);wc=tabs.wcOf(tab);const B=code=>wc.executeJavaScript(code);
  await until(()=>B("typeof load==='function'"));await B("$('changeChat').click();true");await until(()=>wr.dock&&!wr.dock.webContents.isLoading()&&wr.dock.webContents.executeJavaScript(`S.dashboardId===${JSON.stringify(d.id)}`));
  const C=code=>wr.dock.webContents.executeJavaScript(code);await C(`S.provider='custom';S.model='wcar-fixture';$('input').value=${JSON.stringify('Make a carousel from '+base+'/releases, test it, show it as a table, sort by date through the view and switch back without refreshing')};send();true`);
  await until(()=>C('!S.busy&&!S.live'),60000);chatId=await C('S.chatId');const w=store.get(d.id).widgets[0];
  check('W7 Wcar recipe extracts cards through a fake provider',!!w&&w.type==='carousel'&&w.data.items.length===12&&reads===1&&providerCalls===1);
  check('W7 Wcar chat exposes and executes set_widget_display',requests.some(r=>r.tools?.some(t=>t.function?.name==='set_widget_display'))&&w?.display==='carousel');
  check('W7 Wcar chat combines set_widget_view and set_widget_display in one turn',requests.some(r=>r.tools?.some(t=>t.function?.name==='set_widget_view'))&&w?.view?.sort?.column==='date'&&w?.display==='carousel');
  await B('load()');await until(()=>B("!$('draftBar').hidden"));await B("$('accept').click();true");await until(()=>!store.draftOf(d.id));await B('load()');
  // hidden test windows never run lazy-load intersection checks, so the first covers are made eager here
  {const shown=!!await until(()=>B("[...document.querySelectorAll('.carousel-cover img')].slice(0,3).forEach(i=>{i.loading='eager';}),document.querySelectorAll('.carousel-card').length===12&&[...document.querySelectorAll('.carousel-cover img')].slice(0,3).every(i=>i.complete&&i.naturalWidth>0)&&document.querySelector('.carousel-date').textContent.includes('Jan 7')&&document.querySelector('.carousel-tags').textContent.includes('PS5')"));check('W7 Wcar cards show covers, dates and platform tags',shown,shown?undefined:await B("JSON.stringify({cards:document.querySelectorAll('.carousel-card').length,imgs:[...document.querySelectorAll('.carousel-cover img')].slice(0,3).map(i=>[i.complete,i.naturalWidth,i.loading,i.src.slice(-14)]),date:document.querySelector('.carousel-date')?.textContent,tags:document.querySelector('.carousel-tags')?.textContent})"));}
  await B("document.querySelector('.carousel-open').focus();true");wc.sendInputEvent({type:'keyDown',keyCode:'Right'});wc.sendInputEvent({type:'keyUp',keyCode:'Right'});
  check('W7 Wcar arrow keys scroll one card',!!await until(()=>B("document.querySelector('.carousel-track').scrollLeft>0&&document.activeElement===document.querySelectorAll('.carousel-open')[1]")));
  await B("document.querySelector('.carousel-track').scrollLeft=0;document.querySelector('.carousel-right').click();true");check('W7 Wcar edge buttons scroll',!!await until(()=>B("document.querySelector('.carousel-track').scrollLeft>0")));
  const hits=reads,calls=providerCalls;await B("document.querySelector('.carousel-open').click();true");await until(()=>tabs.resourceTabs().some(t=>t.url===base+'/game/0'));
  check('W7 Wcar card opens a normal tab',tabs.resourceTabs().some(t=>t.url===base+'/game/0'));tabs.activate(tab);
  const table=store.add(d.id,{type:'table',title:'Owner releases',recipe:{urls:[base+'/releases'],instructions:'Read rows',shape:'table'},schedule:0,data:{columns:['Game','Release date','Platforms'],rows:[['BrokenLore: Ascend','January 7, 2027','PS5, Xbox Series X|S, PC'],['Metroid Ravenous','January 28, 2027','Switch 2']]},runtime:{hasValue:true,status:'idle',checkedAt:Date.now()},grid:{x:0,y:1,w:12,h:1}}),saved=JSON.stringify(store.find(table.id).widget.data);
  await B('load()');await until(()=>B(`board.widgets.some(w=>w.id===${JSON.stringify(table.id)})`));await B(`setWidgetDisplay(board.widgets.find(w=>w.id===${JSON.stringify(table.id)}),'carousel')`);check('W7 Wcar owner table converts in place',await B(`document.querySelector('[data-id="${table.id}"] .carousel-title').textContent==='BrokenLore: Ascend'`));
  await B(`setWidgetDisplay(board.widgets.find(w=>w.id===${JSON.stringify(table.id)}),'table')`);check('W7 Wcar conversion back keeps source and rows without refreshing',JSON.stringify(store.find(table.id).widget.data)===saved&&reads===hits&&providerCalls===calls&&await B(`document.querySelector('[data-id="${table.id}"] th').textContent==='Game'`));
  const card=`document.querySelector('[data-id="${w.id}"]')`,expected=fixture.items(base).filter(x=>x.tags.includes('PS5')).length;
  await B(`(()=>{const b=[...${card}.querySelectorAll('.widget-view-chips button')].find(b=>b.textContent==='PS5');b.click();return true;})()`);
  check('W7 Wcar shared tag view filters cards',!!await until(()=>B(`!loading&&${card}.querySelectorAll('.carousel-card').length===${expected}&&[...${card}.querySelectorAll('.carousel-card')].every(n=>n.querySelector('.carousel-tags').textContent.includes('PS5'))`)));
  const keptView=JSON.stringify(store.find(w.id).widget.view),menu=async name=>{await B(`(()=>{${card}.querySelector('.widget-more').click();[...$('widgetMenu').children].find(b=>b.textContent===${JSON.stringify(name)}).click();return true;})()`);};
  await menu('Show as list');
  const listKept=!!await until(()=>B(`!loading&&${card}.querySelectorAll('tbody tr').length===${expected}`))&&JSON.stringify(store.find(w.id).widget.view)===keptView;
  await menu('Show as carousel');
  check('W7 Wcar tag view survives list and carousel menu switches',listKept&&!!await until(()=>B(`!loading&&${card}.querySelectorAll('.carousel-card').length===${expected}`))&&JSON.stringify(store.find(w.id).widget.view)===keptView&&reads===hits&&providerCalls===calls);
  store.configure({paused:true});await B('load()');await B("$('layoutEdit').click();$('layoutAdd').click();true");await until(()=>B("$('layoutGallery').open&&!!document.querySelector('[data-kind=release-calendar]')"));await B("document.querySelector('[data-kind=release-calendar]').click();true");await until(()=>B("!$('layoutGallery').open"));await B("$('layoutDone').click();true");
  check('W7 Wcar Release calendar gallery creates a daily recipe',!!await until(()=>store.get(d.id).widgets.some(x=>x.title==='Release calendar'&&x.type==='carousel'&&x.schedule===1440&&x.recipe.urls[0]===require('../recipe-carousel').URL)));
  const web=tabs.create({url:base+'/game/1'});await loaded(web);check('W7 Wcar web sender cannot change display or open dashboard links',(await invoke('widget:edit',tabs.wcOf(web),{id:table.id,patch:{display:'carousel'},revision:store.state.revision})).error==='forbidden'&&(await invoke('dashboard:link',tabs.wcOf(web),{url:base+'/game/0'})).error==='forbidden');
 }finally{
  if(tab)await require('./home-harness').closeDashboard(tabs,tab);
  if(chatId)await chat.remove(chatId);if(d&&store.draftOf(d.id))store.discard(d.id);if(d&&store.get(d.id))store.remove(d.id,store.state.revision);
  settings.set('ai',oldAI);settings.set('chat',oldChat);store.configure(oldPrefs);wr.dashboardId=oldDashboard;
  for(const t of [...tabs.resourceTabs()])if(!initialTabs.has(t.id)&&tabs.has(t.id))tabs.close(t.id);if(tabs.has(previous))tabs.activate(previous);if(!wasDock&&wr.dockOpen)await S('epoch.chat.toggle()');
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 }
};
