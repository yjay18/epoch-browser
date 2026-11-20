// Node-only build/config regressions; command runners are fakes and all files are disposable.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const C = require('../release-config'), D = require('../build/dist'), A = require('../build/after-pack');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-release-'));
(async () => {
  const feed = 'https://fixture.public.blob.vercel-storage.com/feed/';
  assert.deepEqual(C.validate({ updateFeed: feed, feedbackURL: 'https://example.test/feedback', feedbackKey: 'dummy' }), { updateFeed: feed, feedbackURL: 'https://example.test/feedback', feedbackKey: 'dummy' });
  for (const updateFeed of ['https://evil.test/', 'http://fixture.public.blob.vercel-storage.com/', feed.slice(0,-1), feed+'?x=1', feed+'#x', feed+'?', feed+'#', feed.replace('https://','https://u:p@'), 'https://public.blob.vercel-storage.com/', 'https://fixture.public.blob.vercel-storage.com.evil.test/']) assert.equal(C.validate({ updateFeed }).updateFeed, undefined);
  assert.deepEqual(C.validate({ feedbackURL: 'http://example.test/', feedbackKey: 'x'.repeat(129) }), {});
  assert.deepEqual(C.validate(null), {});
  const config = path.join(root, 'config.json'); fs.writeFileSync(config, JSON.stringify({updateFeed:feed}));
  assert.deepEqual(C.load({packaged:false,env:{DOT_RELEASE_CONFIG:config}}), {updateFeed:feed});
  assert.deepEqual(C.load({packaged:true,resourcesPath:root,env:{DOT_RELEASE_CONFIG:config}}), {});
  fs.writeFileSync(path.join(root,C.FILE), JSON.stringify({feedbackKey:'baked'}));
  assert.deepEqual(C.load({packaged:true,resourcesPath:root,env:{DOT_RELEASE_CONFIG:config}}), {feedbackKey:'baked'});
  assert.deepEqual(C.load({packaged:false,env:{}}), {});
  fs.writeFileSync(config, '{'); assert.deepEqual(C.load({packaged:false,env:{DOT_RELEASE_CONFIG:config}}), {});
  const bundle = path.join(root,'Dot.app');
  assert.throws(()=>A.writeReleaseConfig(bundle,{localFile:config,env:{}}),/^Error: Invalid release configuration JSON$/);
  fs.writeFileSync(config, JSON.stringify({updateFeed:feed}));
  assert.deepEqual(A.writeReleaseConfig(bundle,{localFile:config,env:{DOT_FEEDBACK_KEY:'ignored'}}),{updateFeed:feed});
  assert.deepEqual(A.writeReleaseConfig(bundle,{localFile:path.join(root,'missing'),env:{DOT_FEEDBACK_URL:'https://example.test/send'}}),{feedbackURL:'https://example.test/send'});
  A.writeReleaseConfig(bundle,{localFile:path.join(root,'missing'),env:{}}); assert(!fs.existsSync(path.join(bundle,'Contents/Resources',C.FILE)));
  // The actual hook preserves all fuse/VMP behavior; skip VMP, supply a temp local-file default in a VM.
  const hook = {exports:{}}, calls=[];
  const hookSource=fs.readFileSync(require.resolve('../build/after-pack'),'utf8');
  vm.runInNewContext(hookSource,{exports:hook.exports,module:hook,require:Object.assign(id=>id==='../release-config'?C:require(id),{main:null}),__dirname:root,process:{env:{DOT_SKIP_VMP:'1'}},console:{warn:()=>{},log:()=>{}}});
  fs.writeFileSync(path.join(root,'release.local.json'),JSON.stringify({updateFeed:feed}));
  await hook.exports.default({electronPlatformName:'darwin',appOutDir:root,packager:{appInfo:{productFilename:'Dot'},generateFuseConfig:async f=>f,addElectronFuses:async(_c,f)=>calls.push(f)}});
  assert.equal(calls[0].grantFileProtocolExtraPrivileges,true); assert.equal(calls[0].enableCookieEncryption,true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(bundle,'Contents/Resources',C.FILE))),{updateFeed:feed});
  const dmgs=[path.join(root,'Dot-1.2.3-arm64.dmg'),path.join(root,'Dot-1.2.3-x64.dmg')], commands=[];
  D.notariseDmgs(dmgs,'fixture',(cmd,args)=>{commands.push([cmd,args]);});
  assert.deepEqual(commands,dmgs.flatMap(d=>[['/usr/bin/xcrun',['notarytool','submit',d,'--keychain-profile','fixture','--wait']],['/usr/bin/xcrun',['stapler','staple',d]],['/usr/bin/xcrun',['stapler','validate',d]]]));
  for(let fail=0;fail<3;fail++){let n=0;assert.throws(()=>D.notariseDmgs(dmgs,'fixture',()=>({status:n++===fail?1:0})),/dist:.*failed/);assert.equal(n,fail+1);}
  fs.writeFileSync(dmgs[1],'old'); fs.writeFileSync(path.join(root,'Dot-0.1.0-arm64.dmg'),'stale');
  let builderArgs,steps=[];
  assert.equal(D.runDist({root,distDir:root,version:'1.2.3',env:{},argv:['--arm64'],checkProfile:()=>true,log:()=>{},spawnBuilder:(_bin,args)=>{builderArgs=args;fs.writeFileSync(dmgs[0],'new');return {status:0};},execStep:(cmd,args)=>{steps.push(args);}}),0);
  assert.deepEqual(builderArgs,['--mac','--publish','never','--arm64']);assert.equal(steps.length,3);assert.equal(steps[0][2],dmgs[0]);
  steps=[];assert.equal(D.runDist({root,distDir:root,version:'1.2.3',env:{},argv:['--x64'],checkProfile:()=>false,log:()=>{},spawnBuilder:()=>({status:0}),execStep:()=>{throw Error('must not run');}}),0);
  assert.equal(D.runDist({root,distDir:root,version:'1.2.3',env:{},checkProfile:()=>true,log:()=>{},spawnBuilder:()=>({status:7})}),7);
  assert.equal(D.runDist({root,distDir:root,version:'1.2.3',env:{},argv:['--dir'],checkProfile:()=>true,log:()=>{},spawnBuilder:()=>({status:0}),execStep:()=>{throw Error('unchanged DMGs must not be notarised');}}),0);
  // Execute release.js with an in-memory fs and command recorder: --feed still verifies before output.
  const releaseSource=fs.readFileSync(require.resolve('../bin/release'),'utf8');
  function release(feedMode, marker=true, env={APPLE_KEYCHAIN_PROFILE:'fixture'}) {
    const commands=[],writes=[],mod={exports:{}};
    const req=id=>id==='node:child_process'?{execFileSync:(cmd,args)=>{commands.push([cmd,args]);}}:id==='node:fs'?{readFileSync:p=>String(p).endsWith('dot-vmp.json')?JSON.stringify({vmp:marker}):Buffer.from('zip'),writeFileSync:(p,s)=>writes.push([p,s])}:id==='../package.json'?{version:'1.2.3'}:require(id);
    req.main=mod;
    vm.runInNewContext('(function(){\n'+releaseSource.replace(/^#!.*\n/,'')+'\n})();',{module:mod,exports:mod.exports,require:req,__dirname:path.resolve(__dirname,'../bin'),process:{arch:'arm64',argv:['node','release.js','x64',...(feedMode?['--feed']:[])],env},console:{log:()=>{}}});
    return {commands,writes};
  }
  const staged=release(true);assert(staged.commands.some(([c,a])=>c==='npm'&&a.at(-1)==='--x64'));assert(!staged.commands.some(([c])=>c==='gh'));assert(staged.commands.some(([c])=>c==='/usr/sbin/spctl'));assert.equal(JSON.parse(staged.writes[0][1]).sha512.length,128);
  assert(release(false).commands.some(([c,a])=>c==='gh'&&a[1]==='upload'));
  assert.throws(()=>release(true,false),/VMP/);assert.throws(()=>release(true,true,{}),/notarization/);assert.throws(()=>release(true,true,{DOT_SKIP_VMP:'1'}),/VMP/);
  console.log('release checks passed');
})().finally(()=>fs.rmSync(root,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1;});
