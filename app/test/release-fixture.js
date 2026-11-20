// Disposable loopback release/feedback fixture for hidden suites and captures only.
'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
module.exports=async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dot-release-fixture-')),file=path.join(dir,'release.json'),previous=process.env.DOT_RELEASE_CONFIG;
  const posts=[],gets=[];let manifest={version:'99.0.0',arch:'wrong',file:'../bad.zip',vmp:true,sha512:'a'.repeat(128)},failure=false;
  const server=http.createServer((req,res)=>{
    if(req.method==='POST'&&req.url==='/feedback'){
      const parts=[];let size=0;
      req.on('data',b=>{size+=b.length;if(size>4*1024*1024){req.destroy();return;}parts.push(b);});
      req.on('end',()=>{posts.push({headers:req.headers,body:JSON.parse(Buffer.concat(parts).toString())});res.writeHead(failure?503:204);res.end();});return;
    }
    gets.push(req.url);
    if(req.url.startsWith('/feed/')){res.setHeader('content-type','application/json');res.end(JSON.stringify(manifest));return;}
    res.setHeader('content-type','text/html');res.end('<!doctype html><title>Feedback fixture</title><style>body{font:24px system-ui;padding:64px;background:#f2efe7;color:#282726}input{font:inherit}</style><h1>A fixture page</h1><p>Only the selected information is submitted.</p><input type="password" value="synthetic-password" autocomplete="off">');
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const base=`http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(file,JSON.stringify({updateFeed:base+'/feed/',feedbackURL:base+'/feedback',feedbackKey:'fixture-only'}));process.env.DOT_RELEASE_CONFIG=file;
  return {base,posts,gets,file,setManifest:m=>{manifest=m;},fail:value=>{failure=value;},async close(){if(previous===undefined)delete process.env.DOT_RELEASE_CONFIG;else process.env.DOT_RELEASE_CONFIG=previous;server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});}};
};
