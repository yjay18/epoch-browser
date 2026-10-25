// Node regressions for the production renderer's save/Undo race and native picker cancellation.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),os=require('node:os'),{EventEmitter}=require('node:events');
const K=require('../widget-kit'),copy=require('../pages/ui-copy');
class Element {
 constructor(tag){this.tagName=tag;this.children=[];this.attrs={};this.dataset={};this.style={};this.value='';this.disabled=false;this.classes=new Set();this.classList={add:c=>this.classes.add(c),toggle:(c,on)=>on?this.classes.add(c):this.classes.delete(c)};}
 append(...xs){this.children.push(...xs);} replaceChildren(...xs){this.children=xs;this.text='';}
 setAttribute(k,v){this.attrs[k]=String(v);} set textContent(v){this.text=String(v);this.children=[];} get textContent(){return (this.text||'')+this.children.map(x=>typeof x==='string'?x:x.textContent).join('');}
 querySelectorAll(){return [];} addEventListener(){} checkValidity(){return true;}
}
const walk=n=>[n,...n.children.flatMap(c=>typeof c==='object'?walk(c):[])];
const flush=()=>new Promise(setImmediate);
(async()=>{
 const html=fs.readFileSync(path.join(__dirname,'../pages/dashboard.html'),'utf8'),nodes=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,new Element('div')]));
 const baseline={ok:true,id:'desk',revision:1,undo:0,backgroundId:'',dashboards:[{id:'desk',slug:'desk',name:'Desk',background:'',widgets:[]}]};let saved=structuredClone(baseline),finishSave;const events={};
 const api={plugins:async()=>({ok:true,plugins:[]}),current:async()=>structuredClone(saved),on:(e,f)=>events[e]=f,
  save:(_id,draft,revision)=>{assert.equal(revision,1);saved={...saved,revision:2,undo:1,dashboards:[structuredClone(draft)]};events['dashboards:update']();return new Promise(resolve=>finishSave=()=>resolve(structuredClone(saved)));},
  undo:async()=>{saved={...structuredClone(baseline),revision:3};return structuredClone(saved);}};
 const document={body:new Element('body'),getElementById:id=>nodes.get(id),createElement:t=>new Element(t),createTextNode:t=>{const n=new Element('#text');n.textContent=t;return n;},createElementNS:(_ns,t)=>new Element(t),querySelectorAll:()=>[]};
 const context=vm.createContext({window:{dotDashboard:api,DotWidgets:K,DotCopy:copy},document,crypto:require('node:crypto'),setInterval(){},getComputedStyle:()=>({gridAutoRows:'56px',rowGap:'12px'})});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../pages/dashboard.js'),'utf8'),context);await flush();assert.equal(nodes.get('dashName').textContent,'Desk');
 nodes.get('edit').onclick();nodes.get('kit').value='note';nodes.get('add').onclick();nodes.get('rename').value='Renamed';
 const saving=nodes.get('edit').onclick();await flush();assert.equal(vm.runInContext('editing',context),true);assert.equal(nodes.get('edit').disabled,true);
 finishSave();await saving;
 assert.equal(vm.runInContext('editing',context),false);assert.equal(nodes.get('dashName').textContent,'Renamed');assert.equal(nodes.get('undo').disabled,false,'save response enables Undo without waiting for another event');
 assert.equal(nodes.get('widgetGrid').children.length,1);await nodes.get('undo').onclick();assert.equal(nodes.get('dashName').textContent,'Desk');assert.equal(nodes.get('widgetGrid').children.length,0,'Undo response renders restored widgets immediately');
 for(const type of ['timer','countdown']){const view=K.render({type,data:K.defaults(type)},document),action=walk(view).find(n=>n.tagName==='button');assert.equal(action.textContent,'Start');assert.ok(view.children.some(n=>n.className==='widget-actions'&&n.children.includes(action)),'timer control stays outside scrollable content');}
 const watch={type:'watch',data:{value:'€12'},watch:{status:'lost',history:[]}},view=K.render(watch,document);assert.deepEqual(walk(view).filter(n=>n.tagName==='button').map(n=>n.textContent),['Check now','Re-find with AI','Pick again']);
 const chart=K.render({type:'chart',data:{values:[1,3,2,5,4,7,6],style:'bar'}},document);for(const rect of walk(chart).filter(n=>n.tagName==='rect'))assert.ok(Number(rect.attrs.x)>=0&&Number(rect.attrs.x)+Number(rect.attrs.width)<=300,'every bar fits the SVG viewBox');
 const packed=K.layout([{...watch,grid:{x:0,y:0,w:4,h:2}},{type:'timer',grid:{x:0,y:2,w:4,h:2}}]);assert.equal(packed[0].grid.h,5);assert.ok(packed[1].grid.y>=packed[0].grid.h,'minimum card height cannot overlap the next card');
 assert.equal(copy.sentence('✓ saved'),'✓ Saved');for(const literal of ['/look orange','dot://settings','https://example.test','claude-sonnet-5-5','openai/gpt-5','@2'])assert.equal(copy.sentence(literal),literal);
 const S=require('../widget-service'),plugins=require('../plugins'),profiles=require('../profiles'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dot-picker-regression-'));
 try{
  await profiles.init(tmp);plugins.init(tmp);const P=profiles.fallback(),wc=new EventEmitter();let cleanups=0,prevented=0,resolveResult;
  Object.assign(wc,{isDestroyed:()=>false,getURL:()=> 'https://example.test/',focus(){},executeJavaScriptInIsolatedWorld:async(_world,[{code}])=>{if(code.includes('"cleanup"'))cleanups++;if(code.includes('"result"'))return new Promise(resolve=>resolveResult=resolve);return null;}});
  S._setDeps({isOpen:()=>true,tabs:()=>({activeId:()=>1,wcOf:()=>wc,pageFor:()=>({url:wc.getURL,isHome:false}),spaceOf:()=> 'home'})});
  assert.equal((await S.pick(P)).ok,true);assert.equal(wc.listenerCount('before-input-event'),1);
  wc.emit('before-input-event',{preventDefault(){prevented++;}},{type:'keyDown',key:'Escape'});await flush();assert.equal(prevented,1);assert.equal(S.pickers.size,0);assert.equal(wc.listenerCount('before-input-event'),0);assert.equal(cleanups,1);
  await S.pick(P);await S.pick(P);assert.equal(wc.listenerCount('before-input-event'),1,'replacement picker removes the old native listener');S.close(P);assert.equal(wc.listenerCount('before-input-event'),0);assert.equal(S.pickers.size,0);
  // A poll already awaiting isolated-world data must not revive a cancelled picker.
  await S.pick(P);await new Promise(resolve=>setTimeout(resolve,170));assert.ok(resolveResult);S.close(P);resolveResult({value:'$10',locator:{css:'#price',tag:'span',attrs:{id:'price'},anchor:'Price',pattern:{kind:'number',prefix:'$',suffix:''}}});await flush();assert.equal(require('../dashboards').of(P).state.dashboards.flatMap(d=>d.widgets).length,0);
 }finally{S._setDeps();plugins.dispose();fs.rmSync(tmp,{recursive:true,force:true});}
 console.log('dashboard-ui self-check ok · save/Undo, card actions, chart bounds, packing, copy and native Escape');
})().catch(e=>{console.error(e);process.exitCode=1;});
