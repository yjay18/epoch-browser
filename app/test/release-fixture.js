// Disposable loopback release/feedback fixture for hidden suites and captures only.
'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const updates=require('../updates');
function makeZip(name='Epoch Browser.app/Contents/Info.plist'){
  const n=Buffer.from(name),local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(n.length,26);
  central.writeUInt32LE(0x02014b50);central.writeUInt16LE(n.length,28);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,10);end.writeUInt32LE(local.length+n.length,16);
  return Buffer.concat([local,n,central,n,end]);
}
module.exports=async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'epoch-release-fixture-')),file=path.join(dir,'release.json'),previous=process.env.EPOCH_RELEASE_CONFIG;
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const updateKey=publicKey.export({format:'der',type:'spki'}).toString('base64');
  let zip=makeZip();
  const sign=fields=>{
    const sha512=crypto.createHash('sha512').update(zip).digest('hex');
    const m={platform:'darwin',arch:process.arch,channel:'regular',version:'99.0.0',file:`Epoch Browser-99.0.0-${process.arch}.zip`,sha512,vmp:false,notes:'',...fields};
    return {...m,sig:updates.signManifest(m,privateKey)};
  };
  const posts=[],gets=[];let manifest={version:'99.0.0',arch:'wrong',file:'../bad.zip',vmp:false,sha512:'a'.repeat(128)},earlyManifest=null,failure=false;
  const server=http.createServer((req,res)=>{
    if(req.method==='POST'&&req.url==='/feedback'){
      const parts=[];let size=0;
      req.on('data',b=>{size+=b.length;if(size>4*1024*1024){req.destroy();return;}parts.push(b);});
      req.on('end',()=>{posts.push({headers:req.headers,body:JSON.parse(Buffer.concat(parts).toString())});res.writeHead(failure?503:204);res.end();});return;
    }
    gets.push(req.url);
    if(req.url.startsWith('/feed/')&&(req.url.endsWith('.zip')||req.url.endsWith('-setup.exe'))){res.setHeader('content-type','application/octet-stream');res.end(zip);return;}
    if(req.url.startsWith('/feed/epoch-update-early-')){
      if(!earlyManifest){res.writeHead(404);res.end();return;}
      res.setHeader('content-type','application/json');res.end(JSON.stringify(earlyManifest));return;
    }
    if(req.url.startsWith('/feed/')){res.setHeader('content-type','application/json');res.end(JSON.stringify(manifest));return;}
    res.setHeader('content-type','text/html');res.end('<!doctype html><title>Feedback fixture</title><style>body{font:24px system-ui;padding:64px;background:#f2efe7;color:#282726}input{font:inherit}</style><h1>A fixture page</h1><p>Only the selected information is submitted.</p><input type="password" value="synthetic-password" autocomplete="off">');
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const base=`http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(file,JSON.stringify({updateFeed:base+'/feed/',feedbackURL:base+'/feedback',feedbackKey:'fixture-only',updateKey}));process.env.EPOCH_RELEASE_CONFIG=file;
  return {base,posts,gets,file,updateKey,sign,setManifest:m=>{manifest=m;},setEarlyManifest:m=>{earlyManifest=m;},setZip:z=>{zip=z;},fail:value=>{failure=value;},async close(){if(previous===undefined)delete process.env.EPOCH_RELEASE_CONFIG;else process.env.EPOCH_RELEASE_CONFIG=previous;server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});}};
};
