// Cross-branch contracts: real registry/renderers, temporary profiles and synthetic account snapshots only.
'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const D=require('../dashboards'),K=require('../widget-kit'),S=require('../source-local'),G=require('../dashboard-gallery'),A=require('../accounts'),profiles=require('../profiles'),tabs=require('../tabs'),H=require('../history'),T=require('../site-time');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'epoch-w4-integration-')),original={window:profiles.windowOf,tabs:tabs.of,accounts:A.of,history:H.of,time:T.of,fetch:globalThis.fetch};
class Node{
 constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.attrs={};this.dataset={};this.classList={add(){}};}
 append(...nodes){this.children.push(...nodes);}setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return this.attrs[k];}
 set textContent(value){this.text=String(value);this.children=[];}get textContent(){return (this.text||'')+this.children.map(n=>typeof n==='object'?n.textContent:String(n)).join('');}
}
const doc={createElement:t=>new Node(t),createElementNS:(_,t)=>new Node(t)},all=n=>[n,...n.children.filter(n=>typeof n==='object').flatMap(all)];
(async()=>{let P;try{
 globalThis.fetch=()=>{throw Error('Network forbidden');};await profiles.init(root);require('../plugins').init(root);require('../usage').init(root);P=profiles.fallback();
 const ipc={},notifications=[],context={handle:(name,fn)=>ipc[name]=fn,forProfile:()=>({sendToAll(){},notify:n=>notifications.push(n)})};
 D.register(context);S.register(context);
 const store=D.of(P),board=store.create('Integrated widgets'),W={profile:P,dashboardId:board.id,tabs:{activeId:()=> 'dashboard',list:()=>({tabs:[{id:'dashboard',internal:'dashboard'}]})}};
 profiles.windowOf=p=>p===P?W:original.window(p);tabs.of=p=>p===P?{currentSpace:()=> 'home'}:original.tabs(p);
 H.of=p=>p===P?{search:()=>[{title:'Fixture history',url:'https://example.test/',last:Date.now()}]}:original.history(p);
 T.of=p=>p===P?{week:()=>({rows:[['a.test',300],['b.test',600]],total:900})}:original.time(p);
 const glyphs=require('../data/widget-glyphs.json'),kinds=['focus','habit','capture','panels','sites','budget','routines'],catalog=G.catalog(D.sourceRegistry),before=store.state.revision;
 for(const kind of kinds){const entry=catalog.find(x=>x.type===kind);a.ok(entry&&!entry.chat,kind+' is directly addable');a.deepEqual(entry.glyph,glyphs[kind]);
  const preview=await ipc['dashboards:gallery']({type:kind},{profile:P});a.ok(preview.ok);a.ok(preview.widget.meta.label);a.equal(store.find(preview.widget.id),null);
  const body=K.render(preview.widget,doc);a.equal(all(body).filter(n=>n.className==='widget-meta widget-refresh').length,1,kind+' has one shared footer');
 }
 a.deepEqual(D.view(P,board.id).glyphs,glyphs,'trusted snapshots supply glyphs without renderer fetch');const html=fs.readFileSync(path.join(__dirname,'../pages/dashboard.html'),'utf8');a.match(html,/img-src [^;]*data:/,'capture image data is allowed');a.match(html,/connect-src 'none'/,'renderer connections remain blocked');a.equal(store.state.revision,before);a.equal(require('../settings-store').of(P).get('siteTime').enabled,false,'gallery previews do not enable tracking');
 const history=await ipc['dashboards:gallery']({type:'list'},{profile:P});a.equal(history.widget.data.items[0].title,'Fixture history','partial local dot handler falls back to layout history');
 store.ownerLayout(board.id,{add:kinds.map(type=>({type,grid:{x:0,y:0,w:4,h:1}}))},store.state.revision);
 a.equal(require('../settings-store').of(P).get('siteTime').enabled,true,'saving the gallery sites widget enables tracking');
 a.ok(kinds.every(kind=>store.get(board.id).widgets.some(w=>w.type===kind||w.source?.data===kind)));
 const siteTable=store.add(board.id,{type:'table',source:{kind:'epoch',data:'sites'}}),siteSnapshot=D.view(P,board.id).dashboards.find(d=>d.id===board.id).widgets.find(w=>w.id===siteTable.id);
 a.equal(all(K.render(siteSnapshot,doc)).filter(n=>n.className==='site-table-row').length,2);
 const filtered=require('../dashboard-linked').keyed(siteTable,{data:siteSnapshot.data,local:siteSnapshot.local},{key:'b.test',label:'b.test'});a.deepEqual(filtered.data.rows,[['b.test','10 min']]);a.deepEqual(filtered.local.rows,[['b.test',600]]);
 // Production packages source supplies statuses; local owner controls establish a persisted alert baseline.
 const account='00000000-0000-4000-8000-000000000001',number='1Z999AA10123456784';let status='In transit',reads=0;
 A.of=p=>p===P?{get:id=>id===account?{kind:'17track',label:'Fixture parcels'}:null,list:()=>[],snapshot(_id,_config,options){reads++;a.equal(typeof options.readOnly,'boolean');return {at:Date.now(),value:{items:[{number,status}]}};}}:original.accounts(p);
 const parcel=store.add(board.id,{type:'packages',source:{kind:'packages'},data:{account,items:[{number,label:'Fixture keyboard'}]}});
 await a.rejects(S.interact(P,parcel.id,'alert',{kind:'above',threshold:1}),/Changes or Contains/);await S.interact(P,parcel.id,'alert',{kind:'contains',threshold:'Delivered'});a.match(store.find(parcel.id).widget.alert.previous,/In transit/);
 const current=()=>D.view(P,board.id,{wait:true}),shown=r=>r.dashboards.find(d=>d.id===board.id).widgets.find(w=>w.id===parcel.id);
 status='Delivered';const revision=store.state.revision;await D.view(P,board.id,{wait:true,readOnly:true});a.equal(store.state.revision,revision);a.equal(notifications.length,0,'inspection never evaluates alerts');
 const delivered=await current();a.equal(notifications.length,1);a.ok(shown(delivered).alert.lastAt);a.equal(delivered.revision,store.state.revision,'response revision includes alert baseline writes');
 await current();a.equal(notifications.length,1,'the same cached status never repeats an alert');status='In transit';await current();status='Delivered';a.ok((await D.refresh(P,parcel.id)).ok);a.equal(notifications.length,2,'refresh shares crossing and re-arm behavior');
 a.equal((await D.refresh(P,parcel.id)).error,'busy','packages share layout retry throttling');
 a.equal(store.find(parcel.id).widget.data.items[0].status,undefined,'statuses stay transient');
 const savedAlert=store.find(parcel.id).widget.alert;D.of.drop(P.id);a.deepEqual(D.of(P).find(parcel.id).widget.alert,savedAlert,'baseline and bell survive reload');
 const privateProfile=profiles.ephemeral(P);try{const count=reads;D.view(privateProfile,board.id);a.equal(reads,count,'private views never read parent accounts');await a.rejects(D.refresh(privateProfile,parcel.id),/incognito/);}finally{profiles.dropEphemeral(privateProfile);}
 console.log('wave4-integration self-check ok · registry fallback, local gallery/glyphs/footers, site rows, live package alerts, read-only and private isolation');
 }finally{globalThis.fetch=original.fetch;profiles.windowOf=original.window;tabs.of=original.tabs;A.of=original.accounts;H.of=original.history;T.of=original.time;if(P){D.of.drop(P.id);S.captures.drop(P.id);}fs.rmSync(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
