// Read-only TLS IMAP. No mailbox mutation commands, raw protocol errors or persistent message cache.
'use strict';
const tls=require('node:tls');
const MAX=2*1024*1024;
const fail=()=>Error('Mail unavailable');
function words(s){let i=0;const space=()=>{while(/\s/.test(s[i]||'')&&i<s.length)i++;};function one(){space();if(s[i]==='('){i++;const a=[];while(i<s.length){space();if(s[i]===')'){i++;return a;}a.push(one());}throw fail();}if(s[i]==='"'){i++;let v='';while(i<s.length){const c=s[i++];if(c==='"')return v;v+=c==='\\'?s[i++]:c;}throw fail();}if(s[i]==='{'){const m=/^\{(\d+)\}\r\n/.exec(s.slice(i));if(!m)throw fail();i+=m[0].length;const n=+m[1];if(n>MAX||i+n>s.length)throw fail();const v=s.slice(i,i+n);i+=n;return v;}const m=/^[^\s()]+/.exec(s.slice(i));if(!m)throw fail();i+=m[0].length;return m[0].toUpperCase()==='NIL'?null:m[0];}const a=[];while(i<s.length){space();if(i<s.length)a.push(one());}return a;}
function decode(s,charset='utf-8'){try{return new TextDecoder(charset).decode(Buffer.from(s,'latin1'));}catch{return Buffer.from(s,'latin1').toString('utf8');}}
function encoded(s){return String(s||'').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi,(_,charset,kind,body)=>{const b=kind.toLowerCase()==='b'?Buffer.from(body,'base64'):Buffer.from(body.replace(/_/g,' ').replace(/=([0-9a-f]{2})/gi,(_,x)=>String.fromCharCode(parseInt(x,16))),'latin1');try{return new TextDecoder(charset).decode(b);}catch{return b.toString('utf8');}}).replace(/[\x00-\x1f\x7f]/g,' ').slice(0,500);}
function preview(raw,headers=''){
 const sections=raw.split(/(?:^|\r?\n)--[^\r\n]+\r?\n/),parts=sections.length>1?sections:[headers+'\r\n\r\n'+raw];let html='';
 for(const part of parts){const at=part.search(/\r?\n\r?\n/);if(at<0)continue;const head=part.slice(0,at).replace(/\r?\n[ \t]+/g,' '),body=part.slice(at).replace(/^\r?\n\r?\n/,'');const type=/content-type:\s*([^;\r\n]+)/i.exec(head)?.[1]?.toLowerCase()||'text/plain';if(!['text/plain','text/html'].includes(type))continue;
  let b=body;if(/content-transfer-encoding:\s*base64/i.test(head))b=Buffer.from(b.replace(/\s/g,''),'base64').toString('latin1');else if(/content-transfer-encoding:\s*quoted-printable/i.test(head))b=b.replace(/=\r?\n/g,'').replace(/=([0-9a-f]{2})/gi,(_,x)=>String.fromCharCode(parseInt(x,16)));
  b=decode(b,/charset\s*=\s*"?([^\s;"\r\n]+)/i.exec(head)?.[1]||'utf-8');if(type==='text/html')b=b.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'').replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|lt|gt|quot);/g,x=>({'&nbsp;':' ','&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"'}[x]));
  b=b.replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,200);if(type==='text/plain')return b;html=b;
 }return html;
}
// Frame lines with literals before looking for tagged completion: message text can contain protocol-looking lines.
function frames(s){let at=0,out=[];while(at<s.length){let end=s.indexOf('\r\n',at);if(end<0)break;let line=s.slice(at,end);let next=end+2;while(/\{\d+\}$/.test(line)){const n=+(/\{(\d+)\}$/.exec(line)[1]);if(n>MAX)throw fail();if(next+n>s.length)return {out,rest:s.slice(at)};next+=n;end=s.indexOf('\r\n',next);if(end<0)return {out,rest:s.slice(at)};line+=s.slice(next,end);next=end+2;}out.push(s.slice(at,next));at=next;}return {out,rest:s.slice(at)};}
function inbox({host,port=993,username,password,limit=10},{ca,lookup,timeout=12000}={}){
 if(typeof host!=='string'||!host||!Number.isInteger(port)||port<1||port>65535||![username,password].every(s=>typeof s==='string'&&s.length>0&&Buffer.byteLength(s)<4096&&!/[\r\n\0]/.test(s))||!Number.isInteger(limit)||limit<1||limit>10)return Promise.reject(fail());
 return new Promise((resolve,reject)=>{let socket,buffer='',received=0,tag=0,waiting=null,greeting=null,closed=false;
  const finish=(error,result)=>{if(closed)return;closed=true;clearTimeout(timer);socket?.destroy();error?reject(fail()):resolve(result);};
  const timer=setTimeout(()=>finish(true),timeout);
  const wait=predicate=>new Promise((ok,no)=>{waiting={predicate,ok,no,lines:[]};});
  const send=(line,predicate)=>{const p=wait(predicate);socket.write(line);return p;};
  const command=async body=>{const id='D'+ ++tag,lines=await send(id+' '+body+'\r\n',l=>l.startsWith(id+' '));if(!new RegExp('^'+id+' OK\\b','i').test(lines.at(-1)))throw fail();return lines;};
  socket=tls.connect({host,port,servername:host,rejectUnauthorized:true,...(ca?{ca}:{}),...(lookup?{lookup}:{})});
  socket.on('error',()=>finish(true));socket.on('end',()=>finish(true));
  socket.on('data',b=>{try{received+=b.length;if(received>MAX)throw fail();buffer+=b.toString('latin1');const f=frames(buffer);buffer=f.rest;for(const line of f.out){if(!greeting){greeting=line;if(!/^\* OK\b/i.test(line))throw fail();run().catch(()=>finish(true));continue;}if(!waiting)continue;waiting.lines.push(line);if(waiting.predicate(line)){const w=waiting;waiting=null;w.ok(w.lines);}}}catch{finish(true);}});
  async function run(){
   const id='D'+ ++tag,cont=l=>/^\+/.test(l)||l.startsWith(id+' ');
   let lines=await send(id+' LOGIN {'+Buffer.byteLength(username)+'}\r\n',cont);if(!lines.at(-1).startsWith('+'))throw fail();
   lines=await send(username+' {'+Buffer.byteLength(password)+'}\r\n',cont);if(!lines.at(-1).startsWith('+'))throw fail();
   lines=await send(password+'\r\n',l=>l.startsWith(id+' '));if(!new RegExp('^'+id+' OK\\b','i').test(lines.at(-1)))throw fail();
   await command('EXAMINE INBOX');const search=await command('UID SEARCH UNSEEN');const ids=(search.find(l=>/^\* SEARCH(?: |\r)/.test(l))||'').replace(/^\* SEARCH/,'').trim().split(/\s+/).filter(s=>/^\d+$/.test(s));
   const uids=[...new Set(ids)].sort((a,b)=>Number(b)-Number(a)),messages=[];
   for(const uid of uids.slice(0,limit)){
    const rows=await command('UID FETCH '+uid+' (UID ENVELOPE BODY.PEEK[HEADER.FIELDS (CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.2048>)');
    for(const row of rows.filter(l=>/^\* \d+ FETCH /i.test(l))){const values=words(row.replace(/^\* \d+ FETCH /i,''))[0];if(!Array.isArray(values))continue;const ix=values.findIndex(x=>x==='ENVELOPE'),env=values[ix+1];if(!Array.isArray(env))continue;
     const bodyIndex=values.findIndex(x=>typeof x==='string'&&/^BODY\[TEXT\]/i.test(x)),headersIndex=values.findIndex(x=>typeof x==='string'&&/^BODY\[HEADER/i.test(x));
     // HEADER.FIELDS contains a parenthesised name list; the literal follows the closing bracket token.
     const header=values.slice(headersIndex+1).find((x,i,a)=>typeof x==='string'&&i>0&&a[i-1]===']')||'';
     const sender=env[2]?.[0],from=sender?(encoded(sender[0])||[sender[2],sender[3]].filter(Boolean).join('@')):'Unknown sender';
     messages.push({uid,from,subject:encoded(env[1])||'No subject',date:encoded(env[0]),preview:preview(String(values[bodyIndex+1]||'').slice(0,2048),header)});
    }
   }
   await command('LOGOUT').catch(()=>{});finish(false,{count:uids.length,messages});
  }
 });
}
module.exports={inbox,words,encoded,preview,frames};
