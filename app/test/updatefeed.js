// Public-feed and GitHub precedence regressions with fake network, keys and disposable state.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const U=require('../updates'),C=require('../release-config');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'dot-feed-'));
(async()=>{
  const feed='https://fixture.public.blob.vercel-storage.com/feed/',meta={version:'99.0.0',arch:process.arch,file:`Dot-99.0.0-${process.arch}.zip`,sha512:'a'.repeat(128),vmp:true};
  assert.equal(U.validateFeedManifest(meta,'1.0.0').current,false);
  assert.equal(U.validateFeedManifest({...meta,version:'0.0.1',file:`Dot-0.0.1-${process.arch}.zip`},'1.0.0').current,true);
  for(const patch of [{file:'../Dot-99.0.0-arm64.zip'},{file:'https://evil.test/Dot-99.0.0-arm64.zip'},{arch:'wrong'},{version:'v99.0.0'},{vmp:false},{sha512:'a'.repeat(127)},{file:`Dot-99.0.1-${process.arch}.zip`}]) assert.throws(()=>U.validateFeedManifest({...meta,...patch},'1.0.0'),/manifest/);
  const saved=globalThis.fetch,calls=[];
  try {
    globalThis.fetch=async(url,opts)=>{calls.push([String(url),opts]);return new Response(JSON.stringify(meta));};
    assert.deepEqual(await U.requestFeed(feed+'dot-update-arm64.json',feed,16384,true),meta);
    assert(!calls[0][1].headers);assert.equal(calls[0][1].redirect,'error');assert(calls[0][1].signal instanceof AbortSignal);
    const count=calls.length;
    await assert.rejects(U.requestFeed('https://evil.test/file',feed,16384),/origin/);
    await assert.rejects(U.requestFeed('https://evil.test/file','https://evil.test/',16384),/feed/);assert.equal(calls.length,count);
    globalThis.fetch=async()=>new Response('x'.repeat(16385));await assert.rejects(U.requestFeed(feed+'m',feed,16384),/large/);
    globalThis.fetch=async()=>new Response(null,{status:302,headers:{location:feed+'zip'}});await assert.rejects(U.requestFeed(feed+'m',feed,16384),/redirect/);
    globalThis.fetch=async()=>({ok:true,url:'https://evil.test/x',status:200});await assert.rejects(U.requestFeed(feed+'m',feed,16384),/redirect/);
  } finally {globalThis.fetch=saved;}
  const src=fs.readFileSync(require.resolve('../updates'),'utf8');
  let clock=Date.now(),token='fixture-token',config={updateFeed:feed},reply={tag_name:'v0.0.1'},network=[];const handlers={},timers=[];
  const P={id:'fixture',dir:root},mod={exports:{}};
  const req=id=>id==='./keys'?{get:()=>token,readyFor:async()=>{}}:id==='./profiles'?{list:()=>[P],isUnlocked:()=>true,windowOf:()=>null}:id==='./release-config'?{...C,load:()=>config}:id==='./first-web-page'?{seen:true}:id==='./settings-store'?{of:()=>({get:()=>({automatic:true})})}:require(path.resolve(__dirname,'..',id));
  // Builtins stay on Node's resolver; app modules above are the only fakes.
  const requireFake=id=>id.startsWith('node:')?require(id):req(id);
  vm.runInNewContext(src,{module:mod,exports:mod.exports,require:requireFake,Buffer,URL,AbortSignal,Date:{now:()=>clock},process:{arch:process.arch,platform:'darwin',execPath:path.join(root,'Dot.app/Contents/MacOS/Dot'),env:{},argv:[]},setInterval:f=>(timers.push(f),{unref(){}}),setTimeout:f=>({unref(){}}),fetch:async(url,options)=>{network.push([String(url),options]);return new Response(JSON.stringify(reply));}});
  mod.exports.register({isTest:false,app:{isPackaged:true},root,handle:(ch,fn,scope)=>{handlers[ch]=fn;assert.equal(scope,'settings');}});
  const m={profile:P};assert.equal(handlers['updates:status']({},m).source,'github');
  assert((await handlers['updates:check']({},m)).ok);assert(network[0][0].startsWith('https://api.github.com/repos/yjay18/dot-browser/'));assert.equal(network[0][1].headers.Authorization,'Bearer fixture-token');assert.equal(network[0][1].redirect,'manual');
  token=null;assert.equal(handlers['updates:status']({},m).source,'feed');
  reply={...meta,arch:'wrong'};await assert.rejects(handlers['updates:check']({},m),/manifest/);assert.equal(network.at(-1)[0],feed+`dot-update-${process.arch}.json`);assert(!network.at(-1)[1].headers);
  const networkBeforeTick=network.length;clock+=86400001;reply={...meta,version:'0.0.1',file:`Dot-0.0.1-${process.arch}.zip`};timers[0]();await new Promise(setImmediate);
  assert.equal(network.length,networkBeforeTick+1,'daily tick also checks token-free feeds');assert(!network.at(-1)[1].headers);assert.equal(handlers['updates:status']({},m).status,'current');
  config={};assert.equal(handlers['updates:status']({},m).source,null);await assert.rejects(handlers['updates:check']({},m),/GitHub token/);
  console.log('updatefeed checks passed');
})().finally(()=>fs.rmSync(root,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1;});
