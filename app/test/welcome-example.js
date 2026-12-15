// Offline example response, style ownership, cancellation and tab restoration. Fake session/views, no Electron.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{EventEmitter}=require('node:events');
(async()=>{
  const timers=new Map(), handlers=new Map(), changes=[], actions=[], rows=new Map(); let active=1, next=2, seq=0, styleSeq=0, nativeFocus='page', pauseInsert;
  const ses={protocol:{handle:async(s,f)=>handlers.set(s,f),unhandle:s=>handlers.delete(s)}};
  class WC extends EventEmitter {
    constructor(url){super();this.url=url;this.gone=false;this.styles=new Set();}
    getURL(){return this.url;} isLoading(){return false;} isDestroyed(){return this.gone;}
    async executeJavaScript(code){assert(["document.readyState === 'complete'", "document.getAnimations().forEach(animation => animation.finish()); true"].includes(code));return true;}
    async insertCSS(css,options){assert(css.includes('color-scheme:dark !important'));assert.equal(options.cssOrigin,'user');const key='style-'+(++styleSeq);if(pauseInsert){const wait=pauseInsert;pauseInsert=null;await wait;}if(this.gone)throw Error('destroyed');this.styles.add(key);changes.push('style');return key;}
    async removeInsertedCSS(key){this.styles.delete(key);changes.push('plain');}
  }
  rows.set(1,new WC('file:///fixture/home'));
  const W={welcomeModal:true,shellView:{webContents:{focus:()=>{nativeFocus='shell';}}},profile:{id:'fixture'},tabs:{activeId:()=>active,currentSpace:()=> 'home',has:id=>rows.has(id),wcOf:id=>rows.get(id),
    create:o=>{assert.equal(o.temporary,ses);assert(o.tour);assert(!o.gate('https://outside.invalid/'));const id=next++;rows.set(id,new WC(o.url));return id;},
    activate:id=>{actions.push(['activate',id]);assert(rows.has(id));active=id;nativeFocus='page';},close:(id,o)=>{actions.push(['close',id]);assert(o.quiet);const wc=rows.get(id);rows.delete(id);wc.gone=true;wc.styles.clear();wc.emit('destroyed');}
  }};
  const module={exports:{}}, appDir=path.resolve(__dirname,'..');
  vm.runInNewContext(fs.readFileSync(path.join(appDir,'welcome-example.js'),'utf8'),{module,__dirname:appDir,Response,Buffer,
    setTimeout:(fn,ms)=>{assert([900,350].includes(ms));timers.set(++seq,{fn,ms});return seq;},clearTimeout:id=>timers.delete(id),
    require:n=>n==='./temp-tabs'?{session:()=>ses,wipe(){}}:n==='./settings-store'?{aiOn:()=>true}:require(n)
  });
  const demo=module.exports;
  const base='http://127.0.0.1/epoch-tour/';
  const fire=async ms=>{const entry=[...timers].find(([,t])=>t.ms===ms);assert(entry,'pending '+ms+' ms timer');timers.delete(entry[0]);await entry[1].fn();};
  const response=demo.response(base,{url:base+'article.html'});assert.equal(response.status,200);
  const html=await response.text();assert(html.includes('Built in example'));assert(!/<script|https?:\/\//.test(html));
  assert(response.headers.get('content-security-policy').includes("default-src 'none'"));
  for(const url of ['https://outside.invalid/',base+'../settings.html',base+'plain.css?remote=1'])assert.equal(demo.response(base,{url}).status,403);
  demo.begin(W);let r=await demo.page(W,'shield',true);assert(r.ready);const id=demo.current(W).id;assert.equal(active,id);assert.equal(rows.size,2);assert.equal(nativeFocus,'shell','activation returns native focus to the shell');assert.equal(rows.get(id).url,base+'article.html','short session isolated URL needs no token');
  assert.equal((await handlers.get('https')({url:'https://outside.invalid/'})).status,403);
  r=await demo.page(W,'restyle',true);assert.equal(r.phase,'plain');assert.equal(changes.length,0);
  await fire(900);assert.equal((await demo.page(W,'restyle',false)).phase,'styling','insertion is not transition completion');await fire(350);r=await demo.page(W,'restyle',false);assert.equal(r.phase,'restyled');assert.equal(demo.current(W).id,id);assert.equal(rows.size,2);
  await demo.page(W,'shield',true);assert.equal(changes.at(-1),'plain','Back removes only the example style');
  await demo.page(W,'restyle',true);actions.length=0;demo.leave(W);assert.deepEqual(actions,[['activate',1],['close',id]],'restore before closing so native close cannot flash a neighbour');assert.equal(timers.size,0,'leaving cancels the pending demonstration');assert.equal(active,1,'Back to Sidebar restores the starting tab');assert.equal(rows.size,1,'Back closes the example');
  assert.equal(demo.current(W).id,null);await demo.page(W,'shield',true);assert.notEqual(demo.current(W).id,id,'reentry creates a new lifetime');
  // Back cannot expose Shield while an old insertion might still apply its dark CSS.
  await demo.page(W,'restyle',true);let resume;pauseInsert=new Promise(resolve=>{resume=resolve;});const stale=fire(900);
  let backReady=false;const back=demo.page(W,'shield',true).then(result=>{backReady=true;return result;});
  await new Promise(resolve=>setImmediate(resolve));assert(!backReady,'Shield waits for an in-flight insertion and its removal');
  resume();await stale;await back;assert.equal(rows.get(demo.current(W).id).styles.size,0,'Shield is plain before its route is acknowledged');
  await demo.page(W,'restyle',true);await fire(900);await fire(350);
  const liveWC=rows.get(demo.current(W).id);assert.equal(liveWC.styles.size,1,'the new demonstration owns its own look');
  await demo.page(W,'shield',true);assert.equal(liveWC.styles.size,0,'Back removes every applied key');
  await demo.page(W,'restyle',true);pauseInsert=new Promise(resolve=>{resume=resolve;});const abandoned=fire(900);demo.leave(W);resume();await abandoned;assert.equal(liveWC.styles.size,0,'a completion after Back to Sidebar is removed');
  demo.end(W);assert.equal(rows.size,1);assert.equal(active,1);assert.equal(handlers.size,0);assert(!demo.current(W));
  demo.begin(W);await demo.page(W,'shield',true);const finishId=demo.current(W).id;actions.length=0;demo.end(W);assert.deepEqual(actions,[['activate',1],['close',finishId]],'Finish and Escape restore before closing too');
  demo.begin(W);await demo.page(W,'shield',true);demo.end(W,false);assert.equal(rows.size,1,'window close removes its temporary tour tab');
  active=1;demo.begin(W);const loading=demo.page(W,'shield',true);demo.end(W);await loading;assert.equal(rows.size,1,'late protocol readiness cannot create a tab after Skip');
  demo.begin(W);const backDuringSetup=demo.page(W,'shield',true);demo.leave(W);await backDuringSetup;assert.equal(rows.size,1,'Back invalidates protocol setup before tab creation');demo.end(W);
  const tabsSource=fs.readFileSync(path.join(appDir,'tabs.js'),'utf8');
  const start=tabsSource.indexOf("    on('did-start-navigation', (e, url, inPlace, mainFrame) => {");
  const snippet=tabsSource.slice(start,tabsSource.indexOf('    });',start)+7);
  let callback, reports=0;const tab={tour:true};
  vm.runInNewContext(snippet,{t:tab,on:(_e,fn)=>{callback=fn;},require:()=>({observe:()=>reports++})});
  callback({url:'http://127.0.0.1/example',isMainFrame:true});assert.equal(reports,0,'tour navigation does not release background network jobs');
  tab.tour=false;callback({url:'https://fixture.invalid/',isMainFrame:true});assert.equal(reports,1,'real owner navigation still reports');
  const recallSource=fs.readFileSync(path.join(appDir,'recall.js'),'utf8');
  const begin=recallSource.indexOf('function seen(W)'), end=recallSource.indexOf('/** Read the active tab',begin);
  let captures=0;const row={tour:true,url:'http://127.0.0.1/example'}, owner={profile:{},tabs:{activeId:()=>1,list:()=>({tabs:[{id:1,...row}]})}};
  const seen=vm.runInNewContext(recallSource.slice(begin,end)+'\nseen',{watches:new WeakMap(),clearTimeout(){},enabled:()=>true,cfg:()=>({}),setTimeout:()=>{captures++;return{unref(){}};},DWELL_MS:1});
  seen(owner);assert.equal(captures,0,'the example never enters local Recall');row.tour=false;seen(owner);assert.equal(captures,1);
  // All text surfaces have explicit readable dark colours, including body and the aside.
  const {parse,contrast}=require('../colour'), css=demo.restyleCSS;
  for(const selector of ['html, body','.masthead','.intro','.byline, footer','h2','aside','aside h2']) {
    const rule=css.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+' \\{([^}]+)'))?.[1];assert(rule,selector);
    const fg=rule.match(/(?:^|;)\s*color:(#[a-f0-9]+) !important/)?.[1], bg=rule.match(/background:(#[a-f0-9]+) !important/)?.[1] || (selector.startsWith('aside')?'#21403a':'#132d2c');
    assert(fg && contrast(parse(fg),parse(bg))>=4.5,selector+' has readable contrast');
  }
  assert(css.includes('font:19px/1.85'));assert(css.includes('font:17px/1.75'),'aside type is larger too');
  console.log('welcome example ok');
})().catch(e=>{console.error(e);process.exitCode=1;});
