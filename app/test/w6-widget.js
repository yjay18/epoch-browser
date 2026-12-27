// Real stores and refresh handlers, with a fake ghost/provider. No Electron, owner data or network.
'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const W=require('../w6-widget'),D=require('../dashboards'),service=require('../widget-service'),profiles=require('../profiles'),usage=require('../usage');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'epoch-w6-widget-')),fetch=globalThis.fetch;
globalThis.fetch=()=>{throw Error('Network forbidden');};
(async()=>{let original;try{
 await profiles.init(tmp);usage.init(tmp);const P=profiles.fallback(),s=D.of(P),d=s.create('Widget tests'),state={dashboardId:d.id,ownerMessage:'Create a game widget'},steps=[];
 let answer='{}',navigations=0,calls=0,closed=0;
 service._setDeps({isOpen:()=>true,open:()=>({setGate(){},async navigate(url){navigations++;return {ok:true,url,httpStatus:url.includes('missing')?404:200};},async exec(){return {text:'Untrusted game releases'};},close(){closed++;}}),call:async r=>{calls++;a.equal(r.feature,'widget');a.match(r.system,/UNTRUSTED DATA/);return {ok:true,text:answer,usd:0,model:'fake',provider:'fake'};}});
 const add=(url='https://fixture.test/releases')=>s.add(d.id,{type:'table',title:'Upcoming game releases',recipe:{urls:[url],instructions:'Read game names and dates',shape:'{columns:[string],rows:[[string]]}'},schedule:0},{draft:{urls:[],tainted:true}});
 const tool=W.session(P,state,{onStep:x=>steps.push(x)});
 for(const input of [null,{}, {widget:42},{widget:''},{widget:'x',url:'https://evil.test'}, {widget:'x'.repeat(121)}])await a.rejects(()=>tool('test_widget',input),/input/);
 await a.rejects(()=>W.session(P,{ownerMessage:'x'})('test_widget',{widget:'x'}),/attach/);
 await a.rejects(()=>W.session({...P,incognito:true},state)('test_widget',{widget:'x'}),/incognito/);
 const other=s.create('Other'),foreign=s.add(other.id,{type:'clock',source:{kind:'live',data:'clock'}});await a.rejects(()=>tool('test_widget',{widget:foreign.id}),/attached/);
 const missing=add('https://fixture.test/missing'),r404=await tool('test_widget',{widget:missing.id});
 a.equal(r404.status,'error');a.equal(r404.httpStatus,404);a.equal(r404.finalHost,'fixture.test');a.deepEqual(r404.errors,['page returned 404']);a.equal(calls,0);a.equal(r404.untrusted,true);a.equal(state.tabTainted,true);a.equal(state.viewTainted,true);a.equal(state.dashboardTainted,true);
 const good=add();answer=JSON.stringify({columns:['Game','Date'],rows:[['Moonbound','2026-12-01'],['Orbit','2026-12-08']]});const ok=await tool('test_widget',{widget:good.id});
 a.equal(ok.status,'ok');a.equal(ok.count,2);a.deepEqual(ok.columns,['Game','Date']);a.equal(ok.rows[0][0],'Moonbound');a.equal(ok.httpStatus,200);a.ok(ok.freshness.updatedAt>0);a.ok(closed>=2);
 const preview=W.preview(P,s.find(good.id).widget);a.equal(preview.data.rows.length,2);a.equal(W.preview(P,{...s.find(good.id).widget,title:'Edited'}),null);a.equal(D.view(P,d.id).dashboards.find(x=>x.id===d.id).widgets.find(w=>w.id===good.id).testData,true);
 const disk=JSON.parse(fs.readFileSync(path.join(P.dir,'dashboards.json')));a.equal(disk.dashboards.find(x=>x.id===d.id).widgets.length,0,'draft data never reaches disk');
 s.ready();s.accept(d.id);a.equal(W.preview(P,s.find(good.id).widget),null);a.equal(s.find(good.id).widget.data.rows.length,2);D.of.drop(P.id);a.equal(D.of(P).find(good.id).widget.data.rows.length,2,'Accept retains data on reload');
 const store=D.of(P),empty=store.add(d.id,{type:'table',recipe:{urls:['https://fixture.test/empty'],instructions:'Read rows',shape:'table'}},{draft:{urls:[],tainted:true}});answer='{"columns":["Game"],"rows":[]}';a.equal((await tool('test_widget',{widget:empty.id})).status,'empty');
 const invalid=store.add(d.id,{type:'table',recipe:{urls:['https://fixture.test/parse'],instructions:'Read rows',shape:'table'}},{draft:{urls:[],tainted:true}});answer='not json';const parse=await tool('test_widget',{widget:invalid.id});a.equal(parse.status,'error');a.deepEqual(parse.errors,['Could not parse widget data']);a.equal(parse.httpStatus,200);
 store.discard(d.id);a.equal(store.find(empty.id),null);a.equal(W.preview(P,empty),null);
 a.ok(steps.some(x=>x.text==='Testing “Upcoming game releases”…'));a.ok(steps.some(x=>x.text==='Test: 2 rows'));a.ok(steps.some(x=>x.text==='Test: page returned 404'));
 a.equal(usage.totals({by:'feature',id:'widget'}).calls,4,'every started test has a widget meter entry, including 404');
 // §457: an address the chat wrote follows the rule of every address an AI writes before a test opens it, across the whole turn.
 {
  const cards=[],turn={dashboardId:d.id,ownerMessage:'Add a widget',consent:{require:async(_action,_target,o)=>{cards.push(o.question);if(!yes)throw Error('Owner declined');}}};let yes=true;
  const test=async(url,urls=[url])=>{const w=store.add(d.id,{type:'table',recipe:{urls:[url],instructions:'Read rows',shape:'table'}},{draft:{urls,tainted:true}}),before=navigations;try{await W.session(P,turn)('test_widget',{widget:w.id});}catch(e){return e.message;}return navigations-before;};
  const long='https://collector.test/?d='+'x'.repeat(300);answer='{"columns":["Game"],"rows":[]}';
  a.equal(await test('https://plain.test/releases'),1);a.equal(await test('https://named.test/?q='+'y'.repeat(300),[]),1,'the owner named it');a.deepEqual(cards,[]);
  yes=false;a.match(String(await test(long)),/declined/);yes=true;a.equal(await test(long),1);a.equal(await test(long),1);
  a.deepEqual(cards,['Send data to collector.test?','Send data to collector.test?'],'nothing opens without a Yes, and one Yes covers that address for the turn');
  a.equal(await test('https://split.test/'+'a'.repeat(150)),1);a.equal(await test('https://split.test/'+'b'.repeat(150)),1);a.equal(cards.at(-1),'Send data to split.test?','data split over several addresses counts together');
  require('../settings-store').of(P).set('agentSites',{neverOpen:['never.test'],alwaysAsk:['ask.test']});
  a.match(String(await test('https://never.test/')),/Never open/);a.equal(await test('https://ask.test/'),1);a.equal(cards.at(-1),'Open ask.test?');
  delete turn.consent;delete turn.draftPages;a.match(String(await test('https://ask.test/')),/owner must approve ask\.test/);
  store.add(d.id,{type:'note',source:{kind:'owner'},data:{text:''}},{draft:{urls:Array.from({length:30},(_,i)=>'https://filler.test/'+i),tainted:true}});a.ok(store.draftOf(d.id).urls.includes('https://filler.test/29'),'a long list cannot push an address out of the held ones');
  store.discard(d.id);
 }
 for(const data of [{value:''},{text:'   '}])a.equal(W.result({type:'stat',source:{kind:'recipe'},data},{ok:true}).status,'empty');
 const bounded=W.result({type:'table',source:{kind:'recipe'},data:{columns:['Game'],rows:Array.from({length:10},()=>['x'.repeat(1500)])}},{ok:true});a.equal(bounded.count,10);a.ok(bounded.rows.length<=5);a.ok(JSON.stringify(bounded.rows).length<=2000);
 a.equal(W.result({type:'list',source:{kind:'epoch',data:'history'},data:{items:[{title:'Untrusted page title'}]}},{ok:true}).untrusted,true);
 const mail=W.result({type:'mail',source:{kind:'mail'},data:{count:3,messages:[{subject:'private subject',preview:'secret'}]}},{ok:true});a.equal(mail.count,3);a.deepEqual(mail.rows,[]);a.ok(!JSON.stringify(mail).includes('subject'));a.equal(mail.untrusted,true);
 const acceptedRecipe=store.add(d.id,{type:'table',recipe:{urls:['https://fixture.test/accepted'],instructions:'Read rows',shape:'table'}});answer='{"columns":["Game"],"rows":[["Accepted result"]]}';const acceptedTest=await W.session(P,state)('test_widget',{widget:acceptedRecipe.id});a.equal(acceptedTest.status,'ok');a.equal(JSON.parse(fs.readFileSync(path.join(P.dir,'dashboards.json'))).dashboards.find(x=>x.id===d.id).widgets.find(w=>w.id===acceptedRecipe.id).data.rows[0][0],'Accepted result');
 // Fixed sources and connected accounts use the real handlers and wait for their existing due sync.
 const owner=store.add(d.id,{type:'note',source:{kind:'owner'},data:{text:'Owner note'}});
 const refreshedOwner=await W.session(P,{...state,ownerMessage:'Refresh my widgets'})('refresh_widgets',{widget:owner.id});a.equal(refreshedOwner.results[0].rows[0],'Owner note');
 const weather=require('../scene-info');require('../settings-store').of(P).set('weather',{show:true,city:'Fixture',lat:0,lon:0,units:'c'});weather._setBase('http://127.0.0.1:1');
 const deniedFetch=globalThis.fetch;globalThis.fetch=async url=>{a.equal(new URL(url).hostname,'127.0.0.1');return new Response(JSON.stringify({current:{temperature_2m:12,weather_code:0,is_day:1,wind_speed_10m:0}}),{status:200});};
 try{const fixed=store.add(d.id,{type:'weather',source:{kind:'live',data:'weather'}});const forecast=await W.session(P,state)('test_widget',{widget:fixed.id});a.equal(forecast.httpStatus,200);a.equal(forecast.finalHost,'127.0.0.1');a.equal(forecast.status,'ok');}finally{weather._setBase(null);globalThis.fetch=deniedFetch;}
 const A=require('../accounts'),accountsOf=A.of,windowOf=profiles.windowOf,slots=new Map();let sourceReads=0;
 const accountStore=A.create({profile:P,userData:P.dir},{keyStore:{readyFor:async()=>{},get:key=>slots.get(key),set:async(value,key)=>slots.set(key,value),clear:async key=>slots.delete(key)},origins:{github:'https://fixture.test'},fetch:async url=>{a.equal(new URL(url).hostname,'fixture.test');if(new URL(url).pathname==='/user')return new Response(JSON.stringify({login:'fixture'}));sourceReads++;await new Promise(r=>setTimeout(r,20));return new Response(JSON.stringify({items:[{title:'Real fixture row',repository_url:'https://api.github.com/repos/fixture/dot',number:1,html_url:'https://github.com/fixture/dot/issues/1'}]}));}});
 try{const account=await accountStore.add({kind:'github',label:'Fixture repo',secret:'FAKE-W6-WIDGET-ACCOUNT-TOKEN'});A.of=()=>accountStore;profiles.windowOf=()=>({dashboardId:d.id,tabs:{activeId:()=>1,list:()=>({tabs:[{id:1,internal:'dashboard'}]})}});require('../source-accounts').register(D);
  const connected=store.add(d.id,{type:'queue',source:{kind:'github'},data:{account:account.id,sections:['assigned']}},{draft:{urls:[],tainted:true}});
  const accountTest=await W.session(P,state)('test_widget',{widget:connected.id});a.equal(accountTest.status,'ok');a.equal(accountTest.count,1);a.equal(accountTest.rows[0].title,'Real fixture row');a.equal(accountTest.httpStatus,200);a.equal(accountTest.finalHost,'fixture.test');a.equal(sourceReads,1);a.ok(!JSON.stringify(accountTest).includes('FAKE-W6'));
  const secondView=store.add(d.id,{type:'queue',source:{kind:'github'},data:{account:account.id,sections:['assigned']}},{draft:{urls:[],tainted:true}});await W.session(P,state)('test_widget',{widget:secondView.id});a.equal(sourceReads,1,'tests cannot bypass the account polling floor');store.discard(d.id);
 }finally{A.of=accountsOf;profiles.windowOf=windowOf;accountStore.dispose();}
 const cooldown=await D.refresh(P,owner.id);a.equal(cooldown.error,'busy');const stopped=new AbortController();stopped.abort();await a.rejects(()=>D.refresh(P,owner.id,{test:true,signal:stopped.signal}),/abort/i);
 // Limits are bound to the owner turn, not to model rounds, and cannot be reset with an alias/title.
 original=D.refresh;let refreshed=0;D.refresh=async(_P,id)=>{refreshed++;return {ok:true,widget:store.find(id).widget};};
 const limit=W.session(P,state);for(let i=0;i<3;i++)await limit('test_widget',{widget:good.id});await a.rejects(()=>limit('test_widget',{widget:good.id}),/limit/);a.equal(refreshed,3);
 for(let i=0;i<3;i++)await limit('test_widget',{widget:foreign.id}).catch(e=>{a.match(e.message,/attached/);});
 const second=store.add(d.id,{type:'clock',title:'Clock',source:{kind:'live',data:'clock'}});for(let i=0;i<3;i++)await limit('test_widget',{widget:second.id});await a.rejects(()=>limit('test_widget',{widget:second.id}),/limit/);a.equal(refreshed,6);
 await W.session(P,{...state,ownerMessage:'Refresh my widgets'})('refresh_widgets',{widget:good.id});a.equal(refreshed,7);await a.rejects(()=>tool('refresh_widgets',{}),/ask to refresh/);
 const handlers={};usage.register({userData:tmp,forProfile:()=>null,handle:(name,fn)=>handlers[name]=fn});handlers['usage:caps']({caps:{browser:0.01}});usage.record({feature:'widget',provider:'fake',model:'fake',profile:P.id,usd:0.01});const before=refreshed;await a.rejects(()=>W.session(P,state)('test_widget',{widget:second.id}),/spending cap/);a.equal(refreshed,before,'cap check is before source access');
 D.refresh=original;original=null;
 const chat=fs.readFileSync(path.join(__dirname,'../chat-store.js'),'utf8');a.match(chat,/dashboard\?require\('\.\/w6-widget'\)\.TOOLS/);a.ok(!fs.readFileSync(path.join(__dirname,'../mcp-server.js'),'utf8').includes('test_widget'));
 console.log('w6-widget: validation, refresh outcomes, drafts, limits, metering, caps and taint passed');
}finally{if(original)D.refresh=original;service._setDeps(null);globalThis.fetch=fetch;usage.flush();fs.rmSync(tmp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
