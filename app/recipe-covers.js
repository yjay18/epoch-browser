// Recipe cover discovery uses §55's cookie-free http.js transport, never a browsing session.
'use strict';
const path=require('node:path'),{readJson,writePrivate}=require('./store');
const MAX_ITEMS=12,MAX_BYTES=300*1024,TIMEOUT=4000,DAY=86400000;
const safe=(value,base)=>{if(typeof value!=='string'||!value.trim())return '';try{const u=new URL(value,base);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password&&u.href.length<=2048?u.href:'';}catch{return '';}};
const decode=s=>s.replace(/&(?:amp|quot|apos|lt|gt);|&#(?:x[0-9a-f]+|\d+);/gi,m=>({ '&amp;':'&','&quot;':'"','&apos;':"'",'&lt;':'<','&gt;':'>' }[m.toLowerCase()]||String.fromCodePoint(Math.min(0x10ffff,parseInt(m.slice(m[2].toLowerCase()==='x'?3:2),m[2].toLowerCase()==='x'?16:10)||0))));
function image(html,base){const found={};for(const tag of html.matchAll(/<meta\b[^>]{0,8192}>/gi)){const attrs={};for(const m of tag[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))attrs[m[1].toLowerCase()]=decode(m[2]??m[3]??m[4]);const key=(attrs.property||attrs.name||'').toLowerCase();if(['og:image','twitter:image','twitter:image:src'].includes(key)&&!found[key])found[key]=safe(attrs.content,base);}return found['og:image']||found['twitter:image']||found['twitter:image:src']||'';}
async function page(url,signal){const controller=new AbortController();let timer;const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
 try{return await Promise.race([(async()=>{const r=await globalThis.fetch(url,{signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',headers:{Accept:'text/html'},maxBytes:MAX_BYTES});if(!r.ok||!/(?:text\/html|application\/xhtml\+xml)/i.test(r.headers.get('content-type')||'')||Number(r.headers.get('content-length'))>MAX_BYTES){await r.body?.cancel();return '';}
  const reader=r.body?.getReader();if(!reader)return '';const chunks=[];let size=0;try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();return '';}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}return image(Buffer.concat(chunks).toString('utf8'),url);})(),new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve('');},TIMEOUT);})]);}catch{return '';}finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
async function enrich(P,data,signal,{cache=true}={}){if(P.incognito||!Array.isArray(data.items))return data;const file=P.dir&&cache?path.join(P.dir,'widget-covers.json'):null,now=Date.now(),raw=file?readJson(file,512*1024):null,entries=new Map();
 if(Array.isArray(raw))for(const row of raw.slice(-256))if(Array.isArray(row)&&row.length===3&&safe(row[0])===row[0]&&typeof row[1]==='string'&&(!row[1]||safe(row[1])===row[1])&&row[2]<=now&&row[2]>now-DAY)entries.set(row[0],row);
 const items=data.items.map(x=>({...x})),targets=items.filter(x=>!x.image&&safe(x.url)).slice(0,MAX_ITEMS);let changed=false;
 // Three at a time keeps a missing-cover batch bounded without opening twelve simultaneous sockets.
 for(let start=0;start<targets.length;start+=3){if(signal?.aborted)break;await Promise.all(targets.slice(start,start+3).map(async x=>{const url=safe(x.url);let row=entries.get(url);if(!row){row=[url,await page(url,signal),now];if(!signal?.aborted){entries.set(url,row);changed=true;}}if(row[1])x.image=row[1];}));}
 if(file&&changed&&!signal?.aborted)try{const rows=[...entries.values()].slice(-256);while(Buffer.byteLength(JSON.stringify(rows))>512*1024)rows.shift();writePrivate(file,JSON.stringify(rows));}catch{}return {...data,items};
}
module.exports={MAX_ITEMS,MAX_BYTES,TIMEOUT,DAY,safe,image,page,enrich};
