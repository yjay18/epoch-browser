// Node feedback boundaries: payloads, main-owned capture, sender, private mode and explicit submission.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const F=require('../feedback');
(async()=>{
  const meta={version:'1.2.3',os:'macOS fixture',arch:'arm64'},prep={url:'https://user:pass@example.test/path?q=1',image:'jpeg-base64'};
  const built=F.buildPayload({note:'  Fixture note  ',screenshot:true,address:true,image:'forged',url:'https://evil.test'},prep,meta);
  assert.deepEqual(built.payload,{note:'Fixture note',...meta,url:'https://example.test/path?q=1',image:'jpeg-base64'});
  assert.deepEqual(F.buildPayload({note:'private',screenshot:true,address:true},prep,meta,true).payload,{note:'private',...meta});
  assert.deepEqual(F.buildPayload({note:'plain',screenshot:false,address:false},prep,meta).payload,{note:'plain',...meta});
  assert.equal(F.buildPayload({note:'fixture',screenshot:true},{image:null},meta).error,'bad-input','a selected screenshot cannot silently disappear');
  for(const note of ['', '  ',null,'x'.repeat(5001)])assert.equal(F.buildPayload({note},prep,meta).ok,false);
  assert.equal(F.buildPayload({note:'ok',screenshot:true},{image:'a'.repeat(F.MAX_PAYLOAD_BYTES)},meta).ok,false);
  assert.equal(F.buildPayload({note:'x'.repeat(5000)},prep,meta).ok,true);
  assert.equal(F.sanitizePageUrl('file:///fixture'),null);
  const handlers={},posts=[],sizes=[],mod={exports:{}},shell={setIgnoreMenuShortcuts(){}};
  let captureResolve;
  const image={getSize:()=>({width:2400,height:1200}),resize:({width})=>(sizes.push(width),image),toJPEG:()=>Buffer.from('masked-jpeg')};
  const W={shellView:{webContents:shell},tabs:{activeId:()=>1,wcOf:()=>({isDestroyed:()=>false,getURL:()=>prep.url})}},m={W,sender:shell,profile:{}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../feedback'),'utf8'),{exports:mod.exports,module:mod,Buffer,URL,AbortSignal,process,globalThis:{},require:id=>id==='./release-config'?{load:()=>({feedbackURL:'https://example.test/send',feedbackKey:'fixture'})}:id==='./navigation'?{close(){}}:id==='./safe-browsing'?{warningOf:()=>null}:id.startsWith('node:')?require(id):require(path.resolve(__dirname,'..',id))});
  mod.exports.register({handle:(ch,fn)=>{handlers[ch]=fn;},reveal(){}},{meta,capture:async()=>image,fetch:async(url,opts)=>{posts.push([url,opts]);return {ok:true};}});
  assert.equal(handlers['feedback:visible']({open:true},{...m,sender:{}}).error,'forbidden');
  assert(handlers['feedback:visible']({open:true},m).ok);
  const ready=await handlers['feedback:prepare']({},m);assert(ready.canScreenshot&&ready.canAddress);assert.deepEqual(sizes,[1600,360]);assert.equal(posts.length,0);
  assert.equal((await handlers['feedback:send']({note:'x',screenshot:true,address:true,url:'https://forged.test'},m)).error,'bad-input');
  assert((await handlers['feedback:send']({note:'fixture',screenshot:true,address:true},m)).ok);
  assert.equal(posts.length,1);const sent=JSON.parse(posts[0][1].body);assert.equal(sent.image,Buffer.from('masked-jpeg').toString('base64'));assert.equal(sent.url,'https://example.test/path?q=1');assert.equal(posts[0][1].headers['x-dot-feedback'],'fixture');assert.equal(posts[0][1].redirect,'error');assert(posts[0][1].signal instanceof AbortSignal);
  m.profile.incognito=true;await handlers['feedback:prepare']({},m);assert((await handlers['feedback:send']({note:'private',screenshot:true,address:true},m)).ok);assert.deepEqual(JSON.parse(posts[1][1].body),{note:'private',...meta});
  // Use the real tour registry: an invented mock export hid a preparation failure.
  m.profile.incognito=false;
  const example=require('../welcome-example'),tour=example.begin(W),beforeSizes=sizes.length;
  try {
    tour.id=1;
    const excluded=await handlers['feedback:prepare']({},m);
    assert(excluded.ok&&!excluded.canScreenshot&&!excluded.canAddress);assert.equal(excluded.thumbnail,null);assert.equal(sizes.length,beforeSizes);
    tour.id=2;
    const ordinary=await handlers['feedback:prepare']({},m);
    assert(ordinary.canScreenshot&&ordinary.canAddress,'another tab remains capturable during a tour lifetime');
  } finally { example.end(W,false); }
  handlers['feedback:visible']({open:false},m);assert.equal((await handlers['feedback:send']({note:'closed',screenshot:false,address:false},m)).error,'forbidden');
  // Closing during a capture cannot put an image back into the window's prepared state.
  m.profile.incognito=false;mod.exports.register({handle:(ch,fn)=>{handlers[ch]=fn;}},{meta,capture:()=>new Promise(r=>{captureResolve=r;}),fetch:async()=>{throw Error('no network');}});
  handlers['feedback:visible']({open:true},m);const pending=handlers['feedback:prepare']({},m);
  for(const screenshot of [false,true])assert.equal((await handlers['feedback:send']({note:'too early',screenshot,address:false},m)).error,'bad-input','main refuses Send during capture');
  handlers['feedback:visible']({open:false},m);captureResolve(image);assert.equal((await pending).error,'cancelled');
  // Exercise the real renderer open/close code, including the shared overlay handoff.
  const uiSource=fs.readFileSync(require.resolve('../shell/feedback'),'utf8');
  const ui=uiSource.slice(uiSource.indexOf('  function syncControls()'),uiSource.indexOf('  function setStatus('))+uiSource.slice(uiSource.indexOf('  async function close()'),uiSource.indexOf("  note.addEventListener('input'"));
  let overlays=0,focused=0,inert=false,closedCalls=0;
  const preparedUI={ok:true,canScreenshot:true,canAddress:true,thumbnail:'data:image/jpeg;base64,fixture',metaLine:'Fixture metadata'};
  const uiContext={openSeq:0,closeTimer:null,sending:false,root:{hidden:true,dataset:{ready:'false'}},note:{value:'',focus(){focused++;}},thumb:{removeAttribute(){this.src='';},getAttribute(){return this.src;}},thumbWrap:{hidden:true},shotRow:{hidden:true},shotToggle:{checked:false},addrRow:{hidden:true},addrToggle:{checked:true},switches:{hidden:true},meta:{textContent:''},sendBtn:{disabled:true},cancelBtn:{disabled:false},setStatus(){},setBackgroundInert:v=>{inert=v;},syncOverlay:()=>{overlays++;},window:{},closeMenu(){},closeSuggest(){},closeCommands(){},echoTimer:null,unecho(){},clearTimeout(){},requestAnimationFrame:f=>f(),api:{visible:async on=>{if(!on)closedCalls++;return{ok:true};},prepare:async()=>preparedUI}};
  vm.createContext(uiContext);vm.runInContext(ui,uiContext);
  assert((await uiContext.open()).ok);assert(!uiContext.root.hidden&&inert);assert.equal(overlays,1);assert.equal(focused,1);assert(uiContext.shotToggle.checked&&!uiContext.addrToggle.checked);
  uiContext.note.value='Discarded';await uiContext.close();assert(uiContext.root.hidden&&!inert);assert.equal(uiContext.note.value,'');assert.equal(overlays,2);assert.equal(closedCalls,1);
  uiContext.api.prepare=async()=>({ok:false,error:'not-found'});assert.equal((await uiContext.open()).ok,false);assert(uiContext.root.hidden);assert.equal(closedCalls,2);
  // Hold preparation while the owner types: neither a click nor direct submit can send.
  let prepareResolve,prepareStarted,uiSent;
  uiContext.api.prepare=()=>new Promise(resolve=>{prepareResolve=resolve;prepareStarted();});
  uiContext.api.send=async input=>{uiSent=input;return{ok:false};};
  const preparing=new Promise(resolve=>{prepareStarted=resolve;}),opening=uiContext.open();await preparing;
  assert(!uiContext.root.hidden&&inert);assert.equal(uiContext.root.dataset.ready,'false');
  assert(uiContext.switches.hidden&&!uiContext.shotToggle.checked&&!uiContext.thumb.src,'pending capture shows no stale selection or thumbnail');
  uiContext.note.value='Typed during capture';uiContext.syncControls();
  assert(uiContext.sendBtn.disabled&&uiContext.shotToggle.disabled&&uiContext.addrToggle.disabled);
  await uiContext.submit();assert.equal(uiSent,undefined);
  prepareResolve(preparedUI);assert((await opening).ok);assert.equal(uiContext.root.dataset.ready,'true');
  assert(!uiContext.sendBtn.disabled&&uiContext.shotToggle.checked&&!uiContext.thumbWrap.hidden);
  await uiContext.submit();assert.equal(uiSent.screenshot,true);assert.equal(uiSent.note,'Typed during capture');
  await uiContext.close();assert.equal(uiContext.root.dataset.ready,'false');
  const preparingAgain=new Promise(resolve=>{prepareStarted=resolve;}),cancelledOpen=uiContext.open();await preparingAgain;await uiContext.close();prepareResolve(preparedUI);
  assert.equal((await cancelledOpen).ok,false);assert(uiContext.root.hidden);assert.equal(uiContext.root.dataset.ready,'false','late preparation cannot mark a closed sheet ready');
  // The real renderer must survive preparation through the real main handler.
  mod.exports.register({handle:(ch,fn)=>{handlers[ch]=fn;}},{meta,capture:async()=>image});
  uiContext.api={visible:async open=>handlers['feedback:visible']({open},m),prepare:()=>handlers['feedback:prepare']({},m)};
  assert((await uiContext.open()).ok);assert(W.feedbackModal&&!uiContext.root.hidden);assert(uiContext.shotToggle.checked&&!uiContext.addrToggle.checked);
  await uiContext.close();assert(!W.feedbackModal&&uiContext.root.hidden);
  console.log('feedback checks passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
