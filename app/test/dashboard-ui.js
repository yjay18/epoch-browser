// Node regressions for the production renderer's updates and native picker cancellation.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),os=require('node:os'),{EventEmitter}=require('node:events');
const K=require('../widget-kit'),copy=require('../pages/ui-copy');
class Element {
 async decode(){this.complete=true;this.naturalWidth=100;}
 constructor(tag){this.tagName=tag;this.children=[];this.attrs={};this.dataset={};this.props={};this.style={setProperty:(k,v)=>{this.props[k]=v;}};this.value='';this.disabled=false;this.classes=new Set();this.classList={remove:c=>this.classes.delete(c),add:c=>this.classes.add(c),toggle:(c,on)=>on?this.classes.add(c):this.classes.delete(c)};}
 append(...xs){this.children.push(...xs);} replaceChildren(...xs){this.children=xs;this.text='';}
 toggleAttribute(k,on){if(on)this.attrs[k]='';else delete this.attrs[k];}
 setAttribute(k,v){this.attrs[k]=String(v);} set textContent(v){this.text=String(v);this.children=[];} get textContent(){return (this.text||'')+this.children.map(x=>typeof x==='string'?x:x.textContent).join('');}
 getAttribute(k){return this.attrs[k]??null;}
 querySelectorAll(selector){const matches=n=>selector==='svg[aria-label],img'?n.tagName==='svg'&&n.attrs['aria-label']!==undefined||n.tagName==='img':['h2','img','textarea','button'].includes(selector)?n.tagName===selector:selector==='*'||selector===':not(.motion-previous,.motion-previous *)'?true:selector.startsWith('.')?n.className?.split(' ').includes(selector.slice(1)):false;return this.children.filter(n=>typeof n==='object').flatMap(n=>[...(matches(n)?[n]:[]),...n.querySelectorAll(selector)]);}
 get childNodes(){const owner=this;return [...(this.text?[{nodeType:3,get nodeValue(){return owner.text;},set nodeValue(v){owner.text=v;}}]:[]),...this.children];}
 cloneNode(){const n=new Element(this.tagName);n.className=this.className;n.text=this.text;n.children=this.children.map(c=>typeof c==='string'?c:c.cloneNode(true));return n;}
 querySelector(selector){return this.querySelectorAll(selector)[0]||null;} contains(n){return walk(this).includes(n);} addEventListener(){} checkValidity(){return true;}
}
const walk=n=>[n,...n.children.flatMap(c=>typeof c==='object'?walk(c):[])];
const flush=()=>new Promise(setImmediate);
(async()=>{
 const html=fs.readFileSync(path.join(__dirname,'../pages/dashboard.html'),'utf8'),nodes=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,new Element('div')]));
 nodes.get('widgetMenu').hidden=true;
 const baseline={ok:true,id:'desk',revision:1,undo:0,backgroundId:'',dashboards:[{id:'desk',slug:'desk',name:'Desk',background:'',widgets:[]}]};let saved=structuredClone(baseline),attached;const events={};
 const api={estimate:async()=>({ok:true,monthly:0}),current:async()=>structuredClone(saved),on:(e,f)=>events[e]=f,chat:async id=>{attached=id;return {ok:true};},
  };
 const document={body:new Element('body'),getElementById:id=>nodes.get(id),createElement:t=>new Element(t),createTextNode:t=>{const n=new Element('#text');n.textContent=t;return n;},createElementNS:(_ns,t)=>new Element(t),querySelectorAll:()=>[],addEventListener(){}};
 const timeouts=[],intervals=[];
 const context=vm.createContext({window:{epochDashboard:api,EpochWidgets:K,EpochCopy:copy,spendWords:require('../pages/spend-words'),addEventListener(){}},document,crypto:require('node:crypto'),URL,setInterval(fn,ms){intervals.push({fn,ms});},setTimeout(fn,ms){if(ms===1500)return setTimeout(fn,ms);timeouts.push({fn,ms});return 1;},clearTimeout,Date:class extends Date{static now(){return 10234;}},getComputedStyle:()=>({gridAutoRows:'56px',rowGap:'12px'})});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../pages/dashboard.js'),'utf8'),context);await flush();assert.equal(nodes.get('dashName').textContent,'Desk');assert.equal(nodes.get('dashSlug').textContent,'Desk','breadcrumb uses the title');
 assert.ok(html.includes('id="layoutEdit"')&&html.includes('id="layoutDone"')&&html.includes('id="layoutAdd"')&&!html.includes('id="dashSwitcher"'),'direct layout controls sit beside chat');
 assert.ok(!/function drag/.test(fs.readFileSync(path.join(__dirname,'../pages/dashboard.js'),'utf8')));
 await nodes.get('changeChat').onclick();assert.equal(attached,'desk','chat opens with this dashboard attached');
 assert.equal(timeouts[0].ms,49766,'clock tick starts at the next minute boundary');timeouts[0].fn();assert.ok(intervals.some(t=>t.ms===60000));
 for(const text of ['Weather unavailable','Weather is off','Coffee Bay · 20°C · clear','Offaly · 12°C · cloudy'])assert.equal(K.render({type:'weather',data:{text},source:{kind:'live',data:'weather'}},document).getAttribute('data-state'),text.startsWith('Weather ')?'error':'showing');
 // Refreshes keep an add field's focus and the next item being typed, even when an IPC update is already in flight.
 const todoSnapshot={...structuredClone(baseline),dashboards:[{...baseline.dashboards[0],widgets:[{id:'todo',type:'checklist',title:'To-do',source:{kind:'owner'},data:{items:[]},grid:{x:0,y:0,w:6,h:3}}]}]};
 await context.window.inspectDashboard(todoSnapshot,'desk');const todoCard=nodes.get('widgetGrid').children[0],addField=walk(todoCard).find(n=>n.className?.includes('widget-add'));
 addField.value='Next task in progress';addField.selectionStart=4;addField.selectionEnd=9;addField.matches=s=>s==='.widget-add';addField.closest=()=>todoCard;document.activeElement=addField;
 document.querySelector=()=>walk(nodes.get('widgetGrid')).find(n=>n.className?.includes('widget-add'));
 Element.prototype.blur=function(){};Element.prototype.focus=function(){document.activeElement=this;};Element.prototype.setSelectionRange=function(start,end){this.selectionStart=start;this.selectionEnd=end;};
 await context.window.inspectDashboard({...todoSnapshot,dashboards:[{...todoSnapshot.dashboards[0],widgets:[{...todoSnapshot.dashboards[0].widgets[0],data:{items:[{text:'Just added',done:false}]}}]}]},'desk');
 assert.notEqual(document.activeElement,addField);assert.equal(document.activeElement.value,'Next task in progress');assert.equal(document.activeElement.selectionStart,4);assert.equal(document.activeElement.selectionEnd,9);assert.ok(nodes.get('widgetGrid').textContent.includes('Just added'));document.activeElement=null;
 // Every card exposes the same context menu; direct forms send only changed fields with their revision.
 Element.prototype.showModal=function(){this.open=true;};Element.prototype.close=function(){this.open=false;};
 const directCalls=[];api.edit=async(id,patch,revision)=>{directCalls.push({id,patch,revision});return structuredClone(todoSnapshot);};
 const menuCard=nodes.get('widgetGrid').children[0];menuCard.oncontextmenu({preventDefault(){},clientX:20,clientY:20});
 assert.deepEqual(nodes.get('widgetMenu').children.map(b=>b.textContent),['Edit','Move','Remove']);await nodes.get('widgetMenu').children[0].onclick();assert.equal(nodes.get('widgetDialog').open,true);
 walk(nodes.get('widgetFields')).find(n=>n.attrs['aria-label']==='Title').value='Owner to-do';await nodes.get('widgetForm').onsubmit({preventDefault(){}});
 assert.equal(JSON.stringify(directCalls.at(-1)),JSON.stringify({id:'todo',patch:{title:'Owner to-do'},revision:1}));assert.equal(nodes.get('widgetDialog').open,false);
 nodes.get('widgetGrid').children[0].oncontextmenu({preventDefault(){},clientX:20,clientY:20});await nodes.get('widgetMenu').children[1].onclick();walk(nodes.get('widgetFields')).find(n=>n.attrs['aria-label']==='Column (1–12)').value='7';await nodes.get('widgetForm').onsubmit({preventDefault(){}});assert.equal(directCalls.at(-1).patch.grid.x,6);
 const emptyView=K.render({type:'note',data:{text:''},source:{kind:'owner'}},document,(action)=>directCalls.push(action));walk(emptyView).find(n=>n.className==='widget-fill').onclick({preventDefault(){}});assert.equal(directCalls.at(-1),'chat');
 const markdown=K.render({type:'note',data:{text:'# Title\n**Bold** and `code`\n- item\n<img src=x onerror=bad()> [blocked](javascript:bad()) [safe](https://example.test/)'},source:{kind:'owner'}},document);
 assert.ok(walk(markdown).some(n=>n.tagName==='strong'&&n.textContent==='Bold'));assert.ok(walk(markdown).some(n=>n.tagName==='code'));assert.ok(!walk(markdown).some(n=>['img','script'].includes(n.tagName)));assert.equal(walk(markdown).filter(n=>n.tagName==='a').length,1);
 const labelled=K.render({type:'chart',data:K.data('chart',{values:[2,5],labels:['Mon','Tue'],unit:'Hours',xLabel:'Day'}),recipe:{},runtime:{hasValue:true}},document);assert.ok(labelled.textContent.includes('Hours'));assert.ok(labelled.textContent.includes('Day'));assert.ok(labelled.textContent.includes('Mon'));assert.ok(labelled.textContent.includes('Tue'));
 const legacy={id:'legacy',type:'stat',title:'Old count',grid:{x:0,y:0,w:4,h:3},data:{value:987654,label:'Fake'}};
 saved={...saved,revision:2,undo:1,dashboards:[{...saved.dashboards[0],name:'Renamed',widgets:[legacy]}]};events['dashboards:update']();await flush();
 assert.equal(nodes.get('dashName').textContent,'Renamed');
 assert.ok(nodes.get('widgetGrid').textContent.includes('No data sourceAsk chat to fill this'));assert.ok(!nodes.get('widgetGrid').textContent.includes('987654'));
 const legacyReport=await context.window.inspectDashboard(saved,'desk');
 assert.deepEqual(JSON.parse(JSON.stringify(legacyReport)),{id:'desk',revision:2,widgets:[{id:'legacy',kind:'stat',title:'Old count',state:'no source',text:'No data sourceAsk chat to fill this'}]});
 const reportWidgets=[
  {id:'clock',type:'clock',title:'Lisbon',data:K.data('clock',{zones:['Lisbon']}),source:{kind:'live',data:'clock'}},
  {id:'local',type:'clock',title:'Local',data:K.data('clock',{zones:[]}),source:{kind:'live',data:'clock'}},
  {id:'until',type:'time-until',title:'Work ends',data:{until:'17:30',from:'09:00'},source:{kind:'live',data:'time-until'}},
  {id:'empty',type:'list',data:{items:[]},source:{kind:'epoch',data:'history'}},
  {id:'error',type:'stat',data:{value:123},recipe:{},runtime:{error:'Fetch failed'}},
  {id:'long',type:'note',data:{text:'Long text '.repeat(80)},source:{kind:'owner'}},
  {id:'broken',type:'stat',data:{value:123},source:{kind:'bad'}},
  {id:'image',type:'image',data:{url:'https://example.test/photo.png',alt:'Photo'},recipe:{},runtime:{hasValue:true}}
 ].map(w=>({...w,grid:{x:0,y:0,w:4,h:3}}));
 const snapshot={...saved,dashboards:[{...saved.dashboards[0],widgets:reportWidgets}]};
 const reported=(await context.window.inspectDashboard(snapshot,'desk')).widgets;
 assert.deepEqual(Array.from(reported,r=>r.state),['showing','showing','showing','empty','error','showing','error','showing']);
 assert.ok(reported[0].text.includes('Lisbon'));assert.ok(reported[1].text.includes('Local time'));
 assert.ok(!reported[4].text.includes('123'));assert.equal(reported[5].text.length,200);
 assert.ok(walk(nodes.get('widgetGrid')).some(n=>n.tagName==='progress'&&n.attrs['aria-label']==='Work day progress'));
 let finishDecode;const decode=Element.prototype.decode;Element.prototype.decode=function(){return new Promise(resolve=>{finishDecode=()=>{this.complete=true;this.naturalWidth=100;resolve();};});};
 let settled=false;const pending=context.window.inspectDashboard(snapshot,'desk').then(r=>{settled=true;return r;});await flush();assert.equal(settled,false,'report waits for pending image decode');finishDecode();assert.equal((await pending).widgets[7].state,'showing');Element.prototype.decode=decode;
 const picture=nodes.get('widgetGrid').children[7].querySelector('img');picture.complete=true;picture.naturalWidth=100;
 assert.equal(vm.runInContext('report().widgets[7].state',context),'showing');picture.naturalWidth=0;
 assert.equal(vm.runInContext('report().widgets[7].state',context),'error');
 Element.prototype.decode=function(){this.complete=true;this.naturalWidth=0;return Promise.reject(Error('Broken image'));};assert.equal((await context.window.inspectDashboard(snapshot,'desk')).widgets[7].state,'error','failed decode reports an image error');
 Element.prototype.decode=()=>new Promise(()=>{});const capped=await context.window.inspectDashboard(snapshot,'desk');assert.equal(capped.widgets[7].state,'empty','an image that never decodes cannot hold inspection past its cap');Element.prototype.decode=decode;
 // Mutating the mounted DOM changes the report without any configuration change.
 const firstBody=nodes.get('widgetGrid').children[0].querySelector('.widget-content');firstBody.textContent='Rendered proof';
 assert.equal(vm.runInContext('report().widgets[0].text',context),'Rendered proof');
 await context.window.inspectDashboard(saved,'desk');
 saved={...structuredClone(baseline),revision:3};events['dashboards:update']();await flush();assert.equal(nodes.get('dashName').textContent,'Desk');assert.equal(nodes.get('dashSlug').textContent,'Desk','breadcrumb uses the title');assert.equal(nodes.get('widgetGrid').children.length,0,'command updates render immediately');
 // 44: a ready chat draft shows one Accept / Discard bar, looks land as card tokens, an unnamed draft image waits for Accept.
 const styled={id:'styled',type:'image',title:'Art',data:{url:'https://evil.test/x.png',alt:'Art'},recipe:{urls:['https://owner.test/']},runtime:{hasValue:true},style:{font:'dot',accent:'#6dff8b',radius:0},grid:{x:2,y:0,w:4,h:3}};
 const drafted={...structuredClone(baseline),revision:4,undo:1,drafts:[{id:'desk',ready:true,urls:['https://evil.test/x.png'],tainted:true}],dashboards:[{...baseline.dashboards[0],style:{size:'large',color:'#ffffff'},widgets:[styled]}]};
 const verbs=[];api.accept=async id=>{verbs.push(['accept',id]);return {...structuredClone(drafted),revision:5,drafts:[]};};api.discard=async id=>{verbs.push(['discard',id]);return {...structuredClone(baseline),revision:6};};
 saved=drafted;events['dashboards:update']();await flush();
 assert.equal(nodes.get('draftBar').hidden,false);assert.equal(nodes.get('draftText').textContent,'Chat changed this dashboard · Green outlines mark changed widgets. Accept to keep them or Discard. · Reads evil.test after Accept');
 const card=nodes.get('widgetGrid').children[0];assert.equal(card.dataset.font,'dot');assert.equal(card.dataset.size,'large');
 assert.deepEqual(card.props,{'--fg':'#ffffff','--accent':'#6dff8b','--muted':'color-mix(in srgb,#ffffff 62%,transparent)','--radius':'0px'});
 assert.ok(!walk(card).some(n=>n.tagName==='img'),'an unnamed draft image is not fetched');assert.ok(card.textContent.includes('Image loads after Accept'));
 assert.deepEqual(Array.from(vm.runInContext('report().gaps',context)),['Columns 0–1 empty left of “Art”']);
 await nodes.get('accept').onclick();assert.equal(nodes.get('draftBar').hidden,true,'Accept hides the bar');assert.ok(walk(nodes.get('widgetGrid')).some(n=>n.tagName==='img'),'the accepted image loads');
 vm.runInContext('applyState('+JSON.stringify({...baseline,revision:4})+')',context);assert.equal(nodes.get('widgetGrid').children.length,1,'a delayed older response cannot replace the newer dashboard');
 await nodes.get('discard').onclick();assert.deepEqual(verbs,[['accept','desk'],['discard','desk']]);assert.equal(nodes.get('widgetGrid').children.length,0);
 for(const type of ['timer','countdown']){const view=K.render({type,source:{kind:'live',data:type},data:K.defaults(type)},document),action=walk(view).find(n=>n.tagName==='button');assert.equal(action.textContent,'Start');assert.ok(view.children.some(n=>n.className==='widget-actions'&&n.children.includes(action)),'timer control stays outside scrollable content');}
 const watch={type:'watch',data:{value:'€12'},watch:{status:'lost',history:[]}},view=K.render(watch,document);assert.deepEqual(walk(view).filter(n=>n.tagName==='button').map(n=>n.textContent),['Check now','Re-find with AI','Pick again']);
 const chart=K.render({type:'chart',recipe:{urls:['https://example.test/']},runtime:{hasValue:true},data:{values:[1,3,2,5,4,7,6],style:'bar'}},document);for(const rect of walk(chart).filter(n=>n.tagName==='rect'))assert.ok(Number(rect.attrs.x)>=0&&Number(rect.attrs.x)+Number(rect.attrs.width)<=300,'every bar fits the SVG viewBox');
 const now=new Date(2026,9,27,13,0).getTime(),checkedAt=new Date(2026,9,27,12,18).getTime();
 for(const type of ['stat','list','feed','chart']){
  const widget={type,recipe:{urls:['https://example.test/']},runtime:{hasValue:true,checkedAt},data:K.defaults(type)};
  const rendered=K.render(widget,document,()=>{},now),[content,footer,actions]=rendered.children,renew=footer.children.find(n=>n.tagName==='button');
  assert.equal(footer.className,'widget-meta widget-refresh');assert.equal(footer.textContent,'Refreshed 12:18');
  assert.equal(footer.title,new Date(checkedAt).toLocaleString(),'full timestamp remains available on hover');
  assert.equal(actions,undefined,'no floating actions band');assert.equal(renew.getAttribute('aria-label'),'Refresh','Refresh sits in the footer as a named icon, never a visible tooltip');
  assert.ok(!walk(content).includes(footer),'chart and other content have no inline refresh label');
  if(type==='chart')assert.ok(content.children.some(n=>n.className==='widget-plot'),'chart has a labelled plot');
  for(const older of [new Date(2026,9,26,12,18),new Date(2025,9,27,12,18)]){
   const old=K.render({...widget,runtime:{hasValue:true,checkedAt:older.getTime()}},document,()=>{},now).children[1];
   assert.equal(old.textContent,'Refreshed '+older.toLocaleDateString(undefined,{month:'short',day:'numeric'}));
   assert.equal(old.title,older.toLocaleString());
  }
  for(const [runtime,label] of [[{status:'paused'},'Paused at spending cap'],[{status:'refreshing'},'Refreshing…'],[{error:'Source unavailable'},'Source unavailable'],[{},'Not refreshed yet']]){
   const status=K.render({...widget,runtime:{hasValue:true,...runtime}},document,()=>{},now).children[1];
   assert.equal(status.textContent,label);
  }
 }
 const computed=K.render({type:'chart',computed:{},runtime:{hasValue:true,checkedAt},data:{values:[1,2]}},document,()=>{},now);
 assert.equal(computed.children[1].textContent,'Refreshed 12:18','computed charts share the refresh footer');
 const packed=K.layout([{...watch,grid:{x:0,y:0,w:4,h:2}},{type:'timer',grid:{x:0,y:2,w:4,h:2}}]);assert.equal(packed[0].grid.h,2);assert.ok(packed[1].grid.y>=packed[0].grid.h,'logical rows cannot overlap');
 assert.equal(copy.sentence('✓ saved'),'✓ Saved');for(const literal of ['/look orange','epoch://settings','https://example.test','claude-sonnet-5-5','openai/gpt-5','@2'])assert.equal(copy.sentence(literal),literal);
 // Real clock updates and dashboard switches share the same renderer; neither may strand an editor or focus.
 const timer={id:'tea',type:'timer',title:'Tea',source:{kind:'live',data:'timer'},data:{seconds:600,startedAt:10000,running:true},grid:{x:0,y:0,w:4,h:1}};
 const render=K.render;let tickTime=10000;K.render=(w,doc,act)=>render(w,doc,act,tickTime);
 try{
  saved={...saved,id:'desk',revision:vm.runInContext('state.revision+1',context),dashboards:[{...baseline.dashboards[0],widgets:[timer]}]};document.activeElement=null;
  await context.window.inspectDashboard(saved,'desk');const card=nodes.get('widgetGrid').children[0],body=card.querySelector('.widget-body'),kept=body.querySelector('button'),before=body.querySelector('.widget-content').textContent;
  kept.matches=()=>false;kept.closest=()=>card;kept.focus();await vm.runInContext('load()',context);assert.equal(document.activeElement,kept);
  tickTime+=1000;intervals.find(t=>t.ms===1000).fn();assert.equal(body.querySelector('button'),kept,'timer ticks keep the actual focused control');assert.equal(document.activeElement,kept);assert.notEqual(body.querySelector('.widget-content').textContent,before,'the timer still advances');
  document.activeElement={matches:()=>true};nodes.get('widgetDialog').open=true;nodes.get('widgetMenu').hidden=false;
  saved={...saved,id:'second',dashboards:[...saved.dashboards,{...baseline.dashboards[0],id:'second',name:'Second dashboard',widgets:[]}]};
  await vm.runInContext('load()',context);assert.equal(nodes.get('dashName').textContent,'Second dashboard','a switch supersedes the old widget editor even at the same revision');assert.equal(nodes.get('widgetDialog').open,false);assert.equal(nodes.get('widgetMenu').hidden,true);
 }finally{K.render=render;document.activeElement=null;}
 // Exercise the production chat event handler and sender when the panel adopts another chat.
 const chatHTML=fs.readFileSync(path.join(__dirname,'../pages/chat.html'),'utf8'),chatNodes=new Map([...chatHTML.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,new Element('div')]));
 const chatEvents={},sent=[],chatWindow=new EventEmitter();
 const addEventListener=chatWindow.on.bind(chatWindow);
 const chatAPI={closeConsent(){},on:(ch,fn)=>chatEvents[ch]=fn,send:async(text,options)=>{sent.push({text,...options});return {ok:true,chatId:options.chatId,messageId:'reply'};}};
 const chatDocument={getElementById:id=>chatNodes.get(id),body:new Element('body')};
 chatDocument.addEventListener=()=>{};
 const chatContext=vm.createContext({addEventListener,window:{addEventListener,epochChat:chatAPI,EpochVoice:require('../pages/chat-voice'),EpochChatList:{install:()=>({closeDrawer(){},closeMenu(){}})}},document:chatDocument,URLSearchParams,location:{search:'?dock=1'},setTimeout,clearTimeout});
 const chatCode=fs.readFileSync(path.join(__dirname,'../pages/chat.js'),'utf8');
 vm.runInContext(chatCode.slice(0,chatCode.indexOf('\ninit();')),chatContext);
 assert.equal(chatWindow.emit('resize'),true,'the chat preview receives window resizes when embedded in the dock');
 vm.runInContext(`renderLog=()=>{};loadList=()=>{};renderSpend=()=>{};autosize=()=>{};listen();S.provider='fixture';S.model='fixture-model';dashboardContext('previous','Previous');S.chatId='previous-chat';`,chatContext);
 const start=(id,dashboardId,dashboardName)=>({kind:'start',fromBar:true,chatId:id,title:'Bar chat',dashboardId,dashboardName,user:{id:'user',text:'Hello'},reply:{id:'reply',text:''}});
 chatEvents['chat:update'](start('bar-chat',null,''));
 assert.equal(chatNodes.get('dashboardContext').hidden,true,'adopting an unattached address-bar chat clears the old dashboard');
 vm.runInContext(`setBusy(false);$('input').value='Continue';`,chatContext);await vm.runInContext('send()',chatContext);
 assert.equal(sent.at(-1).chatId,'bar-chat');assert.equal(sent.at(-1).dashboardId,undefined,'next panel message cannot attach the previous dashboard');
 chatEvents['chat:update'](start('attached-bar-chat','other','Other'));
 assert.equal(chatNodes.get('dashboardContext').textContent,'Dashboard · Other');
 vm.runInContext(`setBusy(false);$('input').value='Continue again';`,chatContext);await vm.runInContext('send()',chatContext);
 assert.equal(sent.at(-1).dashboardId,'other','adoption uses the new chat attachment');
 chatEvents['chat:update']({kind:'dashboard-detached',chatId:'unrelated'});assert.equal(chatNodes.get('dashboardContext').hidden,false);
 chatEvents['chat:update']({kind:'dashboard-detached',chatId:'attached-bar-chat'});assert.equal(chatNodes.get('dashboardContext').hidden,true,'removed dashboard clears the page attachment');
 const nonce=vm.runInContext('S.nonce',chatContext);
 chatEvents['chat:update']({...start('attached-bar-chat',null,''),fromBar:false,nonce});
 assert.equal(chatNodes.get('dashboardContext').hidden,true,'normal send adopts authoritative empty attachment');
 vm.runInContext(`loadModels=()=>{};renderList=()=>{};$('input').value='@panel old draft';newChat();`,chatContext);
 assert.equal(chatNodes.get('input').value,'','New chat clears a prior panel attachment');
 assert.equal(chatNodes.get('attach').hidden,true);
 vm.runInContext(`S.provider='';S.model='';$('input').value='Hello';renderAction();`,chatContext);
 assert.equal(chatNodes.get('send').disabled,true,'no provider/model leaves send disabled');
 vm.runInContext(`S.provider='fixture';S.model='fixture-model';renderAction();`,chatContext);
 assert.equal(chatNodes.get('send').disabled,false,'configured model enables send');
 const S=require('../widget-service'),plugins=require('../plugins'),profiles=require('../profiles'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'epoch-picker-regression-'));
 try{
  await profiles.init(tmp);plugins.init(tmp);const P=profiles.fallback(),initial=require('../dashboards').of(P).state.dashboards.flatMap(d=>d.widgets).length,wc=new EventEmitter();let cleanups=0,prevented=0,resolveResult;
  Object.assign(wc,{isDestroyed:()=>false,getURL:()=> 'https://example.test/',focus(){},executeJavaScriptInIsolatedWorld:async(_world,[{code}])=>{if(code.includes('"cleanup"'))cleanups++;if(code.includes('"result"'))return new Promise(resolve=>resolveResult=resolve);return null;}});
  S._setDeps({isOpen:()=>true,tabs:()=>({activeId:()=>1,wcOf:()=>wc,pageFor:()=>({url:wc.getURL,isHome:false}),spaceOf:()=> 'home'})});
  assert.equal((await S.pick(P)).ok,true);assert.equal(wc.listenerCount('before-input-event'),1);
  wc.emit('before-input-event',{preventDefault(){prevented++;}},{type:'keyDown',key:'Escape'});await flush();assert.equal(prevented,1);assert.equal(S.pickers.size,0);assert.equal(wc.listenerCount('before-input-event'),0);assert.equal(cleanups,1);
  await S.pick(P);await S.pick(P);assert.equal(wc.listenerCount('before-input-event'),1,'replacement picker removes the old native listener');S.close(P);assert.equal(wc.listenerCount('before-input-event'),0);assert.equal(S.pickers.size,0);
  // A poll already awaiting isolated-world data must not revive a cancelled picker.
  await S.pick(P);await new Promise(resolve=>setTimeout(resolve,170));assert.ok(resolveResult);S.close(P);resolveResult({value:'$10',locator:{css:'#price',tag:'span',attrs:{id:'price'},anchor:'Price',pattern:{kind:'number',prefix:'$',suffix:''}}});await flush();assert.equal(require('../dashboards').of(P).state.dashboards.flatMap(d=>d.widgets).length,initial);
 }finally{S._setDeps();plugins.dispose();fs.rmSync(tmp,{recursive:true,force:true});}
 console.log('dashboard-ui self-check ok · chat attachment/updates/legacy, card actions, chart bounds, packing, copy and native Escape');
})().catch(e=>{console.error(e);process.exitCode=1;});
