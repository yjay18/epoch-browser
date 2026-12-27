// Modal regressions with production handlers, fake views and loopback sockets. No Electron or secret backend.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const source = file => fs.readFileSync(file, 'utf8');
const between = (text, a, b) => { const start=text.indexOf(a), end=text.indexOf(b,start); assert(start>=0&&end>start,a); return text.slice(start,end); };
const main = source('main.js'), ui = source('shell/welcome.js');
async function shortcuts() {
  let dispatched=0, handler;
  const context={window:{epochWelcome:{active:()=>true},EpochShortcuts:{match:()=>'/close'}},epoch:{platform:'darwin',shortcuts:{run:()=>{dispatched++;}}},bindings:{},call:()=>{},addEventListener:(_name,fn)=>{handler=fn;}};
  vm.runInNewContext(between(source('shell/wave2.js'),"  addEventListener('keydown'","  addEventListener('pagehide'"),context);
  const event={preventDefault(){},stopImmediatePropagation(){}};
  handler(event); assert.equal(dispatched,0,'the earlier window capture dispatcher refuses modal shortcuts');
  context.window.epochWelcome.active=()=>false;
  context.window.epochFeedback={active:()=>true};handler(event);assert.equal(dispatched,0,'feedback also pauses the early capture dispatcher');
  context.window.epochFeedback.active=()=>false;handler(event);assert.equal(dispatched,1,'shortcuts resume after close');
  let ipc;
  vm.runInNewContext(between(main,"  handle('shortcuts:run'",'  // Settings keeps'),{handle:(_name,fn)=>{ipc=fn;}});
  assert.equal(ipc({id:'/close'},{W:{welcomeModal:true}}).error,'busy','shortcut IPC refuses before menu dispatch');
  assert.equal(ipc({id:'/close'},{W:{feedbackModal:true}}).error,'busy','feedback blocks shortcut IPC');
  const W={welcomeModal:true};
  assert.equal(require('../tab-keys').input(W,{}, {},{type:'keyDown',key:'Tab',control:true}),false);
  assert.equal(await require('../tab-keys').copy(W),false);
  assert.equal(require('../tab-keys').input({feedbackModal:true},{},{},{type:'keyDown',key:'Tab',control:true}),false);
  assert.equal(await require('../tab-keys').copy({feedbackModal:true}),false);
  const wc={setIgnoreMenuShortcuts(){},on:(_name,fn)=>{handler=fn;}},P={};W.shellView={webContents:wc};
  const text=main.slice(main.indexOf("  wc.on('before-input-event'",main.indexOf("app.on('web-contents-created'")));
  vm.runInNewContext(text.slice(0,text.indexOf('\n  });')+7),{wc,profiles:{ofWebContents:()=>P},windowsOf:()=>[W],require:()=>{throw Error('a native route ran behind the modal');}});
  handler({}, {type:'keyDown',key:'Tab',control:true});
}
function nativeViews() {
  const order=[],shell={},peek={};
  const W={welcomeModal:true,win:{contentView:{addChildView:v=>order.push(v)}},shellView:shell,tabs:{fullscreenId:()=>1}};
  const raise=vm.runInNewContext(between(main,'function raiseShell(W)','async function focusShell')+'\nraiseShell',{alive:()=>true,sidebar:{raise(){}},navigation:{raise:()=>order.push(peek)},visualizer:{sync:owner=>assert.equal(owner,W)}});
  raise(W);assert.equal(order.at(-1),shell,'the modal shell stays above Peek and fullscreen views');
  let chromeVisible=true,peekVisible=true;
  const navState={mode:'peek',chrome:{setVisible:v=>{chromeVisible=v;}},peek:{view:{setVisible:v=>{peekVisible=v;}}}};
  const navWindow = {...W, tabs:{fullscreenId:()=>null}};
  const navRaise=vm.runInNewContext(between(source('navigation.js'),'function raise(W)','function show(W,')+'\nraise',{states:new Map([[navWindow,navState]])});
  navRaise(navWindow);assert(!chromeVisible&&!peekVisible,'navigation cannot raise native views over a modal');
}
async function entryPoints() {
  const events=[],module={exports:{}},W={shellReady:Promise.resolve(),shellView:{webContents:{executeJavaScript:async()=>{events.push('show');},focus(){}}}};
  vm.runInNewContext(source('welcome.js'),{module,require:name=>{assert.equal(name,'./navigation');return{close:(owner,focus,animate)=>{assert.equal(owner,W);assert.equal(focus,false);assert.equal(animate,false);events.push('close Peek');}};}});
  module.exports.register({handle(){},settings:{},reveal:()=>events.push('reveal shell')});
  await module.exports.show(W);await module.exports.tour(W);
  assert.deepEqual(events,['close Peek','reveal shell','show','close Peek','reveal shell','show']);
}
async function renderer() {
  let on=true,resumed=0,suggestion=false,focuses=0;
  const underlay={inert:false},input={value:'synthetic value'},card={querySelectorAll:()=>[input],replaceChildren(){},focus(){resumed++;}},overlay={hidden:false,dataset:{}};
  const context={mode:'providers',revision:0,overlay,card,frame:0,inert:[[underlay,false]],resume:{hidden:true},previousFocus:{focus(){focuses++;suggestion=true;}},aiOn:()=>on,call:p=>p,epoch:{welcome:{visible:async()=>{},done(){}}},syncOverlay:()=>{suggestion=false;},clearTimeout(){},document:{activeElement:{},body:{children:[]}},offer(){throw Error('unexpected offer');}};
  vm.createContext(context);
  vm.runInContext(between(ui,'  function suspend()','  async function providers()')+'\nsuspend()',context);
  assert(!context.resume.hidden);on=false;context.resume.onclick();assert(context.resume.hidden&&overlay.hidden&&resumed===0,'AI off cannot restore suspended setup');
  let observer;
  const dismiss = {setAttribute(k,v){this[k]=v;},getAttribute(k){return this[k];},replaceChildren(label){this.label=label.textContent;}};
  card.querySelector = selector => { assert.equal(selector,'.close-button'); return dismiss; };
  context.el = (_tag,_cls,textContent)=>({textContent});
  context.MutationObserver = class { constructor(fn){observer=fn;} observe(){} };
  context.document.documentElement = {};
  vm.runInContext(between(ui,'  function showCloseChoice()', '  function show()') +
    between(ui,'  new MutationObserver(',"  addEventListener('resize'"),context);
  context.resume.hidden=false;observer();assert(context.resume.hidden,'AI off hides the resume control');
  context.mode='welcome';
  for (const enabled of [true,false]) {
    on=enabled; observer();
    assert.equal(dismiss.label,on?'Keep AI on':'Keep AI off');
    assert.equal(dismiss['aria-label'],on?'Close and keep AI on':'Close and keep AI off');
    assert.equal(dismiss['aria-keyshortcuts'],'Escape');
    assert.equal(focuses,0,'a setting change must not redirect keyboard input');
  }
  context.mode='tour';context.inert=[];
  vm.runInContext(between(ui,'  async function close(','  function offer()'),context);
  await context.close(false);assert(suggestion&&focuses===1,'restoring address focus can retain the global overlay');
  context.mode='tour';await context.close(false,false);assert(!suggestion&&focuses===1,'capture close does not reopen address suggestions');
  context.mode='tour';overlay.hidden=false;let cleanup;
  context.epoch.welcome.visible=()=>new Promise(resolve=>{cleanup=resolve;});
  const closing=context.close(false,false);assert(!overlay.hidden,'the callout stays over the native example until cleanup is acknowledged');cleanup({ok:true});await closing;assert(overlay.hidden);
  let calls=0;
  const submit=vm.runInNewContext('('+between(ui,'row.onsubmit = async e => {',';\n        group.append').replace('row.onsubmit = ','')+')',{save:{disabled:false},input,aiOn:()=>false,mode:'providers',epoch:{welcome:{key:()=>{calls++;}}}});
  await submit({preventDefault(){}});assert(calls===0&&input.value==='','AI off drops a stale form submission');
  // §457: a saved key whose check did not get through lets Continue go on; a refused one, or a server without a key, does not
  for (const [error,withKey,goes] of [['api',true,true],['timeout',true,true],['quota',true,true],['no-key',true,false],['expired',true,false],['api',false,false]]) {
    const connected=new Set(),status={dataset:{}},row={};
    vm.runInNewContext('('+between(ui,'row.onsubmit = async e => {',';\n        group.append').replace('row.onsubmit = ','row.go = ')+')',{row,save:{},input:withKey?{value:'k'}:null,aiOn:()=>true,mode:'providers',call:p=>p,p:{id:'groq'},token:1,revision:1,result:{},
      window:{EpochProviderKey:{save:async()=>({ok:true})}},epoch:{welcome:{key(){},check:async()=>({ok:false,error,message:'could not reach the provider'})}},connected,paid:new Set(),status,update(){},toggle(){},editor:{contains:()=>false},document:{}});
    await row.go({preventDefault(){}});
    assert.deepEqual([connected.has('groq'),status.textContent],[goes,goes?'Key saved · Not checked':'could not reach the provider'],error+' '+withKey);
  }
}
async function keyBoundary() {
  let on=false,reads=0,writes=0;
  const handlers={},shell={},W={welcomeModal:true,shellView:{webContents:shell}},settings={aiOn:()=>on,AI_OFF:{ok:false,error:'ai-off'}};
  const register=vm.runInNewContext(between(source('keys.js'),'function register(ctx, slotFor)','\nmodule.exports')+'\nregister',{require:()=>settings,readyFor:async()=>{reads++;on=false;},scopeOf:()=>null,set:async()=>{writes++;}});
  register({handle:(name,fn)=>{handlers[name]=fn;}},()=>'fixture');
  const payload={key:'synthetic-input-'+'x'.repeat(24),provider:'groq',welcome:true},meta={profile:{},W,sender:shell,from:'shell'};
  assert.equal((await handlers['keys:set'](payload,meta)).error,'ai-off');assert.equal(reads,0);
  on=true;assert.equal((await handlers['keys:set'](payload,meta)).error,'ai-off');assert.equal(reads,1);assert.equal(writes,0,'AI is rechecked after loading the key store');
  on=true;assert.equal((await handlers['keys:set'](payload,{...meta,sender:{}})).error,'forbidden');
}
async function choicesAndTransitions() {
  const document={activeElement:null}, choices=['minimal','ai'].map(id=>({id,focus(){document.activeElement=this;},click(){picked=this.id;}}));
  let keydown,picked;
  document.addEventListener=(_event,fn)=>{keydown=fn;};
  const context={document,mode:'welcome',card:{querySelectorAll:()=>choices},close(){context.mode='';}};
  vm.runInNewContext(between(ui,"  document.addEventListener('keydown'","  document.addEventListener('focusin'"),context);
  const key=value=>{let prevented=false;keydown({key:value,preventDefault(){prevented=true;},stopImmediatePropagation(){}});assert(prevented);};
  choices[0].focus();key('ArrowRight');assert.equal(document.activeElement,choices[1]);
  key('ArrowRight');assert.equal(document.activeElement,choices[0]);
  key('ArrowUp');assert.equal(document.activeElement,choices[1]);key('Enter');assert.equal(picked,'ai');
  key('ArrowDown');key('Enter');assert.equal(picked,'minimal');
  let release,paints=0,route;
  Object.assign(context,{mode:'tour',moving:false,ready:true,index:0,revision:1,next:{},back:{},steps:[{route:'shield'},{route:'shell'}],call:p=>p,
    epoch:{welcome:{route:value=>{route=value;return new Promise(resolve=>{release=resolve;});}}},paint(){paints++;context.revision++;}});
  vm.createContext(context);vm.runInContext(between(ui,'  async function move(','  function paint()'),context);
  let pending=context.move(1);assert.equal(route,'shell');assert.equal(context.index,0,'Shield remains showing until main closes its example');assert(context.next.disabled);
  await context.move(1);assert.equal(paints,0,'repeated Next cannot skip cleanup');release({ok:true});await pending;assert.equal(context.index,1);assert.equal(paints,1);
  Object.assign(context,{index:0,steps:[{route:'restyle'},{route:'shield'}]});
  pending=context.move(1);assert.equal(route,'shield');assert.equal(context.index,0,'Restyle remains showing until its CSS is removed');release({ok:true});await pending;assert.equal(context.index,1);
  Object.assign(context,{index:0,steps:[{route:'shield'},{route:'shell'}]});pending=context.move(1);context.revision++;context.mode='welcome';release({ok:true});await pending;assert.equal(context.index,0,'late cleanup cannot paint over a new sheet');
  let startReady;const routes=[];
  Object.assign(context,{mode:'tour',moving:false,ready:true,index:0,starting:new Promise(resolve=>{startReady=resolve;}),performance:{now:()=>0},position(){},
    epoch:{welcome:{route:value=>{routes.push(value);return new Promise(resolve=>{release=resolve;});}}}});
  vm.runInContext(between(ui,'  async function pollRoute(','  function position()'),context);
  const oldPoll=context.pollRoute(true);pending=context.move(1);startReady();await oldPoll;
  assert.deepEqual(routes,['shell'],'a late route poll cannot reopen Shield after exit cleanup starts');release({ok:true});await pending;
}
function inlineRefresh() {
  let listener, calls=0;
  const text=between(source('providers.js'),"  require('./keys').onChange(", '  const t1 =');
  vm.runInNewContext(text,{require:()=>({onChange:fn=>{listener=fn;}}),PRESETS:[{id:'groq'}],endpoints:()=>({slot:'fixture',loopback:true}),c:{isTest:true},refresh:()=>{calls++;return Promise.resolve();}});
  listener('fixture',true,null,true);assert.equal(calls,0,'welcome saves do not start a duplicate background check');
  listener('fixture',true,null,false);assert.equal(calls,1,'ordinary saves retain their automatic check');
}
async function fixtureCleanup() {
  let parsed; const headerRead = new Promise(resolve => { parsed = resolve; });
  const http = require('node:http'), fakeHttp = { createServer: handler => { const server = http.createServer(handler); server.on('connection', socket => socket.once('data', parsed)); return server; } };
  const bases={},module={exports:{}},providers={_setBase:(id,value)=>{if(value)bases[id]=value.baseUrl;},slotOf:id=>id};
  vm.runInNewContext(source('test/welcome-fixture.js'),{module,require:name=>name==='node:http'?fakeHttp:name==='../keys'?{clear:async()=>{}}:name==='../providers'?providers:require(name)});
  const fixture=await module.exports(),socket=require('node:net').connect(new URL(bases.groq).port,'127.0.0.1');let deadline;
  try {
    await new Promise((resolve,reject)=>{socket.once('connect',resolve);socket.once('error',reject);});socket.on('error',()=>{});socket.write('GET /v1/models HTTP/1.1\r\nHost: fixture\r\n'); await headerRead;
    await Promise.race([fixture.close(),new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Error('fixture cleanup stalled on a partial HTTP connection')),1000);})]);
  } finally {clearTimeout(deadline);socket.destroy();}
}
(async()=>{await shortcuts();nativeViews();await entryPoints();await renderer();await choicesAndTransitions();await keyBoundary();inlineRefresh();await fixtureCleanup();console.log('welcome modal regressions ok');})().catch(e=>{console.error(e);process.exitCode=1;});
