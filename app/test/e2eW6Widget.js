// Hidden dashboard chat, real recipe navigation and a loopback-only fake provider.
'use strict';
const http=require('node:http');
module.exports=async({S,check,until,tabs,loaded,P0,mainExports,invoke})=>{
 const D=require('../dashboards'),store=D.of(P0),settings=require('../settings-store').of(P0),chat=require('../chat-store').of(P0),wr=mainExports.windowOf(P0);
 const oldAI=settings.get('ai'),oldChat=settings.get('chat'),oldPrefs=store.state.prefs,previous=tabs.activeId(),oldDashboard=wr.dashboardId,wasDock=wr.dockOpen;
 const data={columns:['Game','Release'],rows:[['Moonbound','1 December 2026'],['Orbit','8 December 2026']]},requests=[],testResults=[];
 let base,d,tab,web,chatId,step=0,missingHits=0,goodHits=0;
 const spec=url=>({type:'table',title:'Upcoming game releases',recipe:{urls:[url],instructions:'Read the game release names and dates from the page',shape:'{columns:[string],rows:[[string,string]]}'},data:{columns:[],rows:[]},schedule:0,grid:{x:0,y:0,w:12,h:1}});
 const server=http.createServer((req,res)=>{
  if(req.url==='/missing'){missingHits++;res.writeHead(404,{'content-type':'text/html'});return res.end('<!doctype html><title>Missing schedule</title><h1>Not found</h1>');}
  if(req.url==='/releases'){goodHits++;res.writeHead(200,{'content-type':'text/html'});return res.end('<!doctype html><title>Game schedule</title><main><h1>Upcoming releases</h1><table><tr><th>Game</th><th>Release</th></tr><tr><td>Moonbound</td><td>1 December 2026</td></tr><tr><td>Orbit</td><td>8 December 2026</td></tr></table></main>');}
  if(req.url!=='/v1/chat/completions'||req.method!=='POST'){res.writeHead(404);return res.end();}
  let raw='';req.on('data',b=>raw+=b);req.on('end',()=>{try{
   const body=JSON.parse(raw);requests.push(body);
   if(!body.stream){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(data)},finish_reason:'stop'}],usage:{prompt_tokens:40,completion_tokens:30}}));}
   const w=store.get(d.id)?.widgets.find(w=>w.title==='Upcoming game releases');
   const last=body.messages.filter(m=>m.role==='tool').at(-1);if(last)try{const r=JSON.parse(last.content);if(r.widget&&['ok','empty','error'].includes(r.status))testResults.push(r);}catch{}
   const sequence=[{name:'use_skill',input:{name:'dashboards'}},{name:'skill_call',input:{skill:'dashboards',action:'create_widget',input:{spec:spec(base+'/missing')}}},{name:'test_widget',input:{widget:w?.id||'Upcoming game releases'}},{name:'skill_call',input:{skill:'dashboards',action:'edit_dashboard',input:{id:d.id,revision:store.state.revision,patch:{widgetId:w?.id,spec:spec(base+'/releases')}}}},{name:'test_widget',input:{widget:w?.id||'Upcoming game releases'}}];
   const tool=sequence[step++],delta=tool?{tool_calls:[{index:0,id:'widget_'+step,function:{name:tool.name,arguments:JSON.stringify(tool.input)}}]}:{content:'The draft has 2 tested rows. Accept to keep it.'};
   res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:tool?'tool_calls':'stop'}],usage:{prompt_tokens:50,completion_tokens:20}})+'\n\ndata: [DONE]\n\n');
  }catch{res.writeHead(500);res.end('{}');}});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port;
 try{
  settings.set('ai',{provider:'openai-compatible',model:'w6-widget-model',baseUrl:base+'/v1',mode:'paid'});settings.set('chat.readPages',false);store.configure({model:'chat',paused:false});
  d=store.create('Widget test chat');tab=D.open(P0,d.id).tabId;await loaded(tab);require('../plugin-host').endTransition(P0);
  const B=js=>tabs.wcOf(tab).executeJavaScript(js);await until(()=>B("typeof load === 'function'"));await B("$('changeChat').click();true");
  await until(()=>wr.dock&&!wr.dock.webContents.isLoading()&&wr.dock.webContents.executeJavaScript(`S.dashboardId===${JSON.stringify(d.id)}`));
  const C=js=>wr.dock.webContents.executeJavaScript(js);
  await C(`S.provider='custom';S.model='w6-widget-model';$('input').value=${JSON.stringify('Create a game release widget using '+base+'/missing and repair it with '+base+'/releases if needed')};send();true`);
  await until(()=>C('!S.busy&&!S.live'),60000);chatId=await C('S.chatId');
  check('W6 Widget test reports the real 404 to the model',testResults.some(r=>r.status==='error'&&r.httpStatus===404&&r.finalHost==='127.0.0.1')&&missingHits>0,testResults);
  check('W6 Widget repaired recipe returns rows to the model',testResults.some(r=>r.status==='ok'&&r.count===2&&r.rows[0][0]==='Moonbound'&&r.untrusted)&&goodHits>0,testResults);
  check('W6 Widget chat exposes the tool and test instructions',requests.some(r=>r.tools?.some(t=>t.function?.name==='test_widget')&&JSON.stringify(r.messages).includes('test every widget')));
  await B('load()');check('W6 Widget draft shows Test data rows before Accept',!!await until(()=>B("document.querySelector('.widget-card')?.textContent.includes('Test data')&&document.querySelector('.widget-card')?.textContent.includes('Moonbound')&&!$('draftBar').hidden")));
  check('W6 Widget collapsed tool block keeps test outcomes',await C("document.querySelector('.tool-steps-toggle')?.getAttribute('aria-expanded')==='false'&&$('log').textContent.includes('Tested “Upcoming game releases”: 0 rows · Failed')&&$('log').textContent.includes('Tested “Upcoming game releases”: 2 rows')"));
  await B("$('accept').focus();$('accept').click();true");await until(()=>!store.draftOf(d.id));await B('load()');
  check('W6 Widget Accept keeps tested rows',await B("document.querySelector('.widget-card').textContent.includes('Moonbound')&&!document.querySelector('.widget-card').textContent.includes('Test data')")&&store.get(d.id).widgets[0].data.rows.length===2);
  web=tabs.create({url:base+'/releases'});await loaded(web);check('W6 Widget web pages cannot invoke a widget test channel',(await invoke('chat:send',tabs.wcOf(web),{text:'Test the widgets',dashboardId:d.id})).error==='forbidden'&&!require('electron').ipcMain._invokeHandlers.has('test_widget'));
 }finally{
  if(chatId)await chat.remove(chatId);if(d&&store.draftOf(d.id))store.discard(d.id);if(d&&store.get(d.id))store.remove(d.id,store.state.revision);
  settings.set('ai',oldAI);settings.set('chat',oldChat);store.configure(oldPrefs);wr.dashboardId=oldDashboard;
  for(const id of [web,tab])if(id&&tabs.has(id))tabs.close(id);if(tabs.has(previous))tabs.activate(previous);if(!wasDock&&wr.dockOpen)await S('epoch.chat.toggle()');
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 }
};
