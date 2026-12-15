// Carousel contracts, real temporary dashboard stores and fake recipe reads. No Electron or network.
'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const K=require('../widget-kit'),C=require('../carousel-widget'),M=require('../carousel-map'),Display=require('../carousel-display'),R=require('../recipe-carousel'),D=require('../dashboards'),G=require('../dashboard-gallery');
const sample={items:[{title:'BrokenLore: Ascend',date:'2027-01-07',tags:['PS5','PC'],image:'https://fixture.test/cover.png',url:'https://fixture.test/game',video:'https://fixture.test/trailer',subtitle:'A new story',badge:'Soon'}],aspect:'3:4',groupByDate:true};
a.deepEqual(K.data('carousel',sample),sample);a.ok(K.TYPES.includes('carousel'));a.equal(K.data('list',{items:[{title:'',date:'2027-01-01'}]}).items[0].title,'');a.deepEqual(K.defaults('carousel'),{items:[]});
for(const d of [{items:Array(61).fill({title:'x'})},{items:[null]},{items:[{title:''}]},{items:[{title:42}]},{items:[{title:'x'.repeat(501)}]},{items:[{title:'x',date:42}]},{items:[{title:'x',tags:Array(13).fill('PC')}]},{items:[{title:'x',tags:['a'.repeat(81)]}]},{items:[{title:'x',badge:'a'.repeat(81)}]},{items:[{title:'x',subtitle:'a'.repeat(501)}]},{items:[{title:'x'}],aspect:'1:1'},{items:[],groupByDate:'yes'}])a.throws(()=>K.data('carousel',d));
for(const key of ['image','url','video'])for(const value of ['javascript:alert(1)','data:image/png;base64,AAAA','file:///tmp/a','https://user:pass@fixture.test/','https://fixture.test/'+ 'a'.repeat(2048)])a.throws(()=>K.data('carousel',{items:[{title:'x',[key]:value}]}));
const table={columns:['Game','Release date','Platforms'],rows:[['BrokenLore: Ascend','January 7, 2027','PS5, Xbox Series X|S, PC'],['Metroid Ravenous','January 28, 2027','Switch 2']]};
a.deepEqual(M.view('table',table,{filters:[{column:'Platforms',values:['PS5']}],sort:{column:1,direction:'asc'}}),{filters:[{column:'tags',values:['PS5']}],sort:{column:'date',direction:'asc'}});
const mapped=M.toCarousel('table',table);a.equal(mapped.items[0].title,'BrokenLore: Ascend');a.deepEqual(mapped.items[0].tags,['PS5','Xbox Series X|S','PC']);
// A vertical bar is part of Xbox's platform name, not a platform separator.
a.deepEqual(M.tags('PS5, Xbox Series X|S, PC'),['PS5','Xbox Series X|S','PC']);
a.deepEqual(M.toCarousel('table',M.toTable(sample)),{items:sample.items});
a.equal(M.display({type:'table',data:table},'carousel'),'carousel');a.throws(()=>M.display({type:'table',data:{columns:['Value'],rows:[[1]]}},'carousel'));
a.throws(()=>K.widget({id:'x',type:'table',data:table,display:'grid',recipe:{urls:['https://fixture.test'],instructions:'Read',shape:'table'}}));
a.equal(M.canSwitch({type:'list',data:{items:[{title:'Book',date:'2027-01-01'}]}}),true);a.equal(M.canSwitch({type:'list',data:{items:[{title:'Book'}]}}),false);
const now=new Date(2027,0,4,12).getTime();
a.deepEqual(C.dateInfo('2027-01-07',now),{label:'Jan 7',chip:'in 3 days'});a.equal(C.dateInfo('2027-01-04',now).chip,'Today');a.equal(C.dateInfo('2027-01-03',now).chip,'Out now');a.equal(C.dateInfo('2027-01-05',now).chip,'in 1 day');a.deepEqual(C.dateInfo('January 2027',now),{label:'January 2027',chip:''});a.equal(C.date('2027-02-30'),null);a.equal(C.date('February 30, 2027'),null);
a.equal(C.group('2027-01-07',now),'This week');a.equal(C.group('2027-01-11',now),'Next week');a.equal(C.group('2027-01-28',now),'January 2027');a.equal(C.group('TBA',now),'Undated');a.equal(C.grouped([{title:'later',date:'2027-02-01'},{title:'first',date:'2027-01-04'}],now)[0].item.title,'first');
const tz=process.env.TZ;try{process.env.TZ='Europe/Lisbon';a.equal(C.dateInfo('2027-03-29',new Date(2027,2,27,23).getTime()).chip,'in 2 days');}finally{if(tz===undefined)delete process.env.TZ;else process.env.TZ=tz;}
a.deepEqual(C.cover('Moonbound'),C.cover('Moonbound'));a.notDeepEqual(C.cover('Moonbound'),C.cover('Orbit'));a.ok(C.cover('Moonbound').rows.every(x=>/^[.#]{7}$/.test(x)));a.equal(C.cover('Moonbound').rows.length,7);a.ok(G.catalog(D.sourceRegistry).filter(x=>['carousel','release-calendar','reading-list'].includes(x.type)).every(x=>!x.description));
class Node{
 constructor(tag){this.tagName=tag;this.children=[];this.attrs={};this.style={};this.dataset={};this.scrollLeft=0;this.offsetLeft=0;this.classList={add(){}};}
 append(...nodes){for(const n of nodes){if(typeof n==='object'){n.parentElement=this;n.offsetLeft=this.children.length*180;}this.children.push(n);}}setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return this.attrs[k];}contains(n){return this===n||this.children.some(c=>typeof c==='object'&&c.contains(n));}closest(){return this.parentElement;}focus(){doc.activeElement=this;}scrollTo({left}){this.scrollLeft=left;}set textContent(v){this.text=v;this.children=[];}get textContent(){return (this.text||'')+this.children.map(n=>typeof n==='object'?n.textContent:n).join('');}
}
const doc={createElement:t=>new Node(t),createElementNS:(_ns,t)=>new Node(t),activeElement:null};
const walk=n=>[n,...n.children.flatMap(x=>typeof x==='object'?walk(x):[])],events=[];
globalThis.epochWidgetGlyphs=require('../data/widget-glyphs.json');
const w={type:'carousel',title:'Releases',source:{kind:'epoch',data:'bookmarks'},data:{items:[...sample.items,{title:'<img src=x onerror=bad()>',date:'2027-01-11'}]}};
const body=K.render(w,doc,(...args)=>events.push(args),now),all=walk(body),track=all.find(n=>n.className==='carousel-track'),cards=all.filter(n=>n.className==='carousel-open');
a.ok(walk(K.render({...w,display:'table'},doc)).some(n=>n.tagName==='table'));a.equal(cards.length,2);a.ok(all.some(n=>n.className==='carousel-title'&&n.textContent.includes('<img')));const img=all.find(n=>n.tagName==='img');a.equal(img.referrerPolicy,'no-referrer');a.equal(img.loading,'lazy');a.equal(img.alt,'');img.onload();a.equal(img.parentElement.dataset.state,'loaded');img.onerror();a.equal(img.parentElement.dataset.state,'error');a.ok(img.hidden);
cards[0].onclick();a.deepEqual(events.pop(),['open',sample.items[0].url]);all.find(n=>n.className==='carousel-play').onclick();a.deepEqual(events.pop(),['video',sample.items[0].video]);
const key=k=>track.onkeydown({key:k,preventDefault(){},stopPropagation(){}});doc.activeElement=cards[0];key('ArrowRight');a.equal(doc.activeElement,cards[1]);a.ok(track.scrollLeft>0);key('Home');a.equal(doc.activeElement,cards[0]);key('End');a.equal(doc.activeElement,cards[1]);
all.find(n=>n.className==='carousel-arrow carousel-left').onclick();a.equal(track.scrollLeft,0);all.find(n=>n.className==='carousel-arrow carousel-right').onclick();a.ok(track.scrollLeft>0);let prevented=false;track.onwheel({shiftKey:true,deltaX:0,deltaY:40,preventDefault(){prevented=true;}});a.ok(prevented);
a.ok(!walk(K.render({...w,holdImages:true},doc)).some(n=>n.tagName==='img'));
// The real shared view runs once, after mapping, and keeps its row metadata.
const V=require('../widget-view'),applyView=V.applyView;let viewed=0;
V.applyView=(type,d,view,now)=>{viewed++;a.equal(type,'carousel');a.ok(d.items);a.deepEqual(view.filters,[{column:'tags',values:['PS5']}]);return applyView(type,d,view,now);};
try{
 a.equal(walk(K.render({...w,view:{filters:[{column:'tags',values:['PS5']}]}},doc)).filter(n=>n.className==='carousel-open').length,1);a.equal(viewed,1);
 viewed=0;const body=K.render({...w,type:'table',source:undefined,recipe:{urls:['https://fixture.test/releases'],instructions:'Read',shape:'table'},runtime:{hasValue:true},display:'carousel',data:table,view:{filters:[{column:'Platforms',values:['PS5']}],sort:{column:'Release date',direction:'desc'},search:'broken',limit:1,groupBy:{column:1,mode:'month'},highlights:[{column:2,op:'contains',value:'PS5',color:'green'}]}},doc,()=>{},now),nodes=walk(body);
 a.equal(viewed,1);a.deepEqual(nodes.filter(n=>n.className==='carousel-title').map(n=>n.textContent),['BrokenLore: Ascend']);a.equal(nodes.find(n=>n.className==='carousel-card').attrs['data-highlight'],'green');a.equal(nodes.find(n=>n.className==='carousel-date-group').textContent,'January 2027');
}finally{V.applyView=applyView;}
const roundView={filters:[{column:'tags',values:['PS5']}],sort:{column:'date',direction:'desc'},groupBy:{column:'date',mode:'month'},highlights:[{column:'tags',op:'contains',value:'PS5',color:'accent'}]},round={...w,view:roundView};
a.deepEqual(M.sourceView({...round,display:'table'},M.presentation({...round,display:'table'}).view),roundView);
for(const display of ['carousel','table','carousel']){const nodes=walk(K.render({...round,display},doc,()=>{},now));a.equal(nodes.filter(n=>n.className==='carousel-open'||n.tagName==='tr'&&n.parentElement.tagName==='tbody').length,1);}
a.deepEqual(M.tags('PC / Switch 2, Xbox Series X|S'),['PC','Switch 2','Xbox Series X|S']);
a.deepEqual(M.sourceView({type:'table',data:table,display:'carousel'},{filters:[{column:'tags',values:['PS5']}]}),{filters:[{column:2,values:['PS5']}]});
a.ok(G.catalog(D.sourceRegistry).some(x=>x.type==='release-calendar'&&!x.chat&&x.spec.schedule===1440));{const news=G.catalog(D.sourceRegistry).find(x=>x.type==='news'),plans=G.catalog(D.sourceRegistry).find(x=>x.type==='plans');a.ok(news&&!news.chat&&news.spec.type==='feed'&&news.spec.recipe.urls[0]===G.NEWS&&news.sample,'News is a ready gallery feed (168)');a.ok(plans&&!plans.chat&&plans.spec.source.data==='plans'&&plans.sample);a.equal(G.defaultWidget('news',D.sourceRegistry).schedule,60);}a.equal(G.defaultWidget('release-calendar',D.sourceRegistry).recipe.urls[0],R.URL);
a.equal(vm.runInNewContext(R.script('#missing'),{document:{querySelector:()=>null}}).length,0);
const outline=vm.runInNewContext(R.script(),{URL,location:{href:'https://fixture.test/releases'},document:{querySelectorAll:()=>[{localName:'img',currentSrc:'https://fixture.test/cover.png',getAttribute:k=>k==='alt'?'Moonbound':'',closest:()=>null},{localName:'a',href:'javascript:bad()',getAttribute:()=>'',closest:()=>null},{localName:'video',src:'https://fixture.test/trailer',getAttribute:()=>'',closest:()=>null}]}});a.equal(outline.length,2);a.equal(outline[0].image,'https://fixture.test/cover.png');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'epoch-w7-wcar-')),fetch=globalThis.fetch;globalThis.fetch=()=>{throw Error('Network forbidden');};
(async()=>{const profiles=require('../profiles'),service=require('../widget-service');try{
 await profiles.init(tmp);const P=profiles.fallback(),s=D.of(P),d=s.create('Carousel checks');
 const original=s.add(d.id,{type:'table',title:'Upcoming game releases',data:table,recipe:{urls:['https://fixture.test/releases'],instructions:'Read rows',shape:'table'},schedule:1440,runtime:{hasValue:true,status:'idle',checkedAt:1}}),state={dashboardId:d.id,ownerMessage:'Show as carousel'};
 const before=JSON.stringify(s.find(original.id).widget),disk=fs.readFileSync(path.join(P.dir,'dashboards.json'),'utf8');
 await Display.call(P,state,{widget:original.id,display:'carousel'});a.equal(s.find(original.id).widget.display,'carousel');a.deepEqual(s.find(original.id).widget.data,table);a.deepEqual(JSON.parse(fs.readFileSync(path.join(P.dir,'dashboards.json'))).dashboards,JSON.parse(disk).dashboards);
 s.discard(d.id);a.equal(JSON.stringify(s.find(original.id).widget),before);
 await Display.call(P,state,{widget:original.id,display:'carousel'});s.ready();s.accept(d.id);s.ownerEdit(original.id,{display:'table'},s.state.revision);a.deepEqual(s.find(original.id).widget,{...JSON.parse(before),display:'table'});
 const E=require('../widget-editor'),both={dashboardId:d.id,ownerMessage:'Only PS5, show cards and switch back'};
 const first=await Display.call(P,both,{widget:original.id,display:'carousel'});a.equal(first.revision,s.state.revision);
 const filtered=await E.chat(P,both,{widget:original.id,revision:first.revision,view:{filters:[{column:'Platforms',values:['PS5']}]}});a.equal(filtered.revision,s.state.revision);
 await Display.call(P,both,{widget:original.id,display:'table'});a.deepEqual(s.find(original.id).widget.view.filters,[{column:'Platforms',values:['PS5']}]);
 await E.chat(P,both,{widget:original.id,revision:s.state.revision,view:{limit:1}});await Display.call(P,both,{widget:original.id,display:'carousel'});a.equal(s.find(original.id).widget.view.limit,1);
 s.ready();s.accept(d.id);const native=s.add(d.id,{...R.releaseCalendar(),schedule:0});s.ownerEdit(original.id,{style:{accent:'#abc',density:'compact',header:false}},s.state.revision);s.ownerAction(original.id,'apply-look',s.state.revision);a.deepEqual(s.find(native.id).widget.style,{accent:'#abc',density:'compact',header:false});
 s.ownerEdit(original.id,{display:'table'},s.state.revision);
 const foreign=s.create('Other');const other=s.add(foreign.id,R.releaseCalendar());await a.rejects(()=>Display.call(P,state,{widget:other.id,display:'carousel'}),/attached/);
 for(const input of [{widget:original.id,display:'grid'},{widget:42,display:'carousel'},{widget:original.id,display:'carousel',url:'https://evil.test/'}])await a.rejects(()=>Display.call(P,state,input),/invalid/);
 await a.rejects(()=>Display.call({...P,incognito:true},state,{widget:original.id,display:'carousel'}),/incognito/);await a.rejects(()=>Display.call(P,{dashboardId:d.id},{widget:original.id,display:'carousel'}),/owner chat/);
 let mediaRead=false,calls=0;service._setDeps({isOpen:()=>true,open:()=>({setGate(){},navigate:async url=>({ok:true,url,httpStatus:200}),exec:async script=>{if(script===R.script()){mediaRead=true;return [{image:sample.items[0].image}];}return [{text:'BrokenLore'}];},close(){}}),call:async request=>{calls++;a.ok(request.system.includes('UNTRUSTED DATA'));a.ok(JSON.parse(request.prompt).untrustedPages[0].media);return {ok:true,text:JSON.stringify(sample),usd:0};}});
 const recipe=s.add(d.id,{...R.releaseCalendar(),schedule:0});const r=await service.refresh(P,recipe.id,{test:true});a.ok(r.ok);a.ok(mediaRead);a.equal(calls,1);a.deepEqual(s.find(recipe.id).widget.data,sample);
 for(const source of ['history','bookmarks','downloads','reading-list'])a.equal(K.widget({id:'fixed',type:'carousel',source:{kind:'epoch',data:source}}).source.data,source);
 const saved=JSON.parse(fs.readFileSync(path.join(P.dir,'dashboards.json')));a.equal(saved.dashboards.find(x=>x.id===d.id).widgets.find(x=>x.id===original.id).display,'table');
 console.log('w7-wcar self-check ok · bounded data, mapping, dates, dot covers, grouping, input, draft switching and recipe media');
 }finally{service._setDeps({});globalThis.fetch=fetch;delete globalThis.epochWidgetGlyphs;fs.rmSync(tmp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
