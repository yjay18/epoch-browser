// Per-space home choices belong to the profile. No store is opened for private windows.
'use strict';
const path=require('node:path'),{readJson,writePrivate}=require('./store'),K=require('./widget-kit');
function create(c){const P=c.profile,file=path.join(c.userData||P.dir,'dashboard-defaults.json'),raw=P.incognito?null:readJson(file,64*1024);let choices={};
 if(raw?.v===1&&K.plain(raw.choices))for(const [space,id]of Object.entries(raw.choices).slice(0,100))if(/^[a-z0-9-]{1,80}$/.test(space)&&typeof id==='string'&&id.length<=80)choices[space]=id;
 const commit=next=>{if(P.incognito)K.bad('not in an incognito window');writePrivate(file,JSON.stringify({v:1,choices:next}));choices=next;};
 return {list:()=>({...choices}),get:space=>!P.incognito&&Object.hasOwn(choices,space)?choices[space]:null,set(space,id){if(P.incognito)K.bad('not in an incognito window');if(!require('./spaces').of(P).has(space))K.bad('unknown space');const d=id===null?null:require('./dashboards').of(P).get(K.str(id,80));if(id!==null&&!d)K.bad('dashboard not found');const next={...choices};if(id===null)delete next[space];else next[space]=d.id;commit(next);return {ok:true};},clearSpace(space){if(Object.hasOwn(choices,space)){const next={...choices};delete next[space];commit(next);}},clearDashboard(id){if(Object.values(choices).includes(id)){commit(Object.fromEntries(Object.entries(choices).filter(([,v])=>v!==id)));}}};
}
const of=require('./profiles').scoped(create);
function chosen(P,space){if(!P||!P.dir||P.incognito)return null;const id=of(P).get(space);if(!id)return null;const d=require('./dashboards').of(P).get(id);if(!d)try{of(P).clearDashboard(id);}catch{}return d?.id||null;}
module.exports={create,of,chosen};
