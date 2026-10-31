// Connected snapshots are memory-only and never awaited by the dashboard renderer.
'use strict';
const accounts=require('./accounts'),K=require('./widget-kit');
const definitions={calendar:{type:'agenda',label:'Calendar',minutes:15,account:'calendar'},github:{type:'queue',label:'GitHub',minutes:15,account:'github'},linear:{type:'queue',label:'Linear',minutes:15,account:'linear'},mail:{type:'mail',label:'Mail',minutes:5,account:'mail'},packages:{type:'packages',label:'Packages',minutes:60,account:'17track'}};
function validate(P,w){const def=definitions[w.source?.kind];if(!def)return;if(P.incognito)K.bad('Accounts are unavailable in private windows');const s=accounts.of(P),ids=w.type==='agenda'?w.data.accounts:[w.data.account].filter(Boolean);for(const id of ids)if(s.get(id)?.kind!==def.account)K.bad('choose a connected '+def.label+' account');}
function snapshot(P,w,{readOnly=false}={}){const def=definitions[w.source.kind],data=K.data(w.type,w.data),meta={label:def.label,updatedAt:0,staleAfter:def.minutes*60000};if(P.incognito)return {data:{...K.defaults(w.type),...(w.type==='mail'?{count:0,messages:[]}:w.type==='agenda'?{events:[]}:{items:[]})},meta};
 const s=accounts.of(P),ids=w.type==='agenda'?data.accounts:w.type==='packages'?[data.account||s.list().find(a=>a.kind==='17track')?.id].filter(Boolean):[data.account].filter(Boolean),values=[];
 for(const id of ids){const a=s.get(id);if(!a||a.kind!==def.account){meta.error='Account removed';meta.retry=true;continue;}const config=w.type==='queue'?{sections:data.sections,...(data.repo?{repo:data.repo}:{})}:w.type==='packages'?{items:data.items}:{};const r=s.snapshot(id,config,{readOnly});values.push(r);meta.label=ids.length===1?a.label:def.label;if(r.error){meta.error=r.error;meta.retry=r.error!=='Token rejected';}}
 meta.updatedAt=values.length?Math.min(...values.map(v=>v.at)):0;
 if(w.type==='agenda'){const end=new Date();end.setHours(0,0,0,0);end.setDate(end.getDate()+data.days);data.events=values.flatMap(r=>r.value?.events||[]).filter(e=>e.start<end.getTime()&&(e.end>Date.now()||e.start>=Date.now())).sort((a,b)=>a.start-b.start).slice(0,500);}
 if(w.type==='queue')data.items=values.flatMap(r=>r.value?.items||[]);
 if(w.type==='mail'){const a=s.get(data.account);data.count=values[0]?.value?.count||0;data.messages=values[0]?.value?.messages||[];data.webmail=({gmail:'https://mail.google.com/',icloud:'https://www.icloud.com/mail',outlook:'https://outlook.live.com/mail/'})[a?.settings.preset]||'';}
 if(w.type==='packages')data.items=data.items.map(x=>({...x,status:values[0]?.value?.items.find(v=>v.number===x.number)?.status||''}));
 return {data,meta,glyph:({agenda:'agenda',queue:w.source.kind,mail:'inbox',packages:'package'})[w.type]};
}
function chat(P,d){const dashboard=JSON.parse(JSON.stringify(d));for(const w of dashboard.widgets){if(!definitions[w.source?.kind])continue;const r=snapshot(P,w,{readOnly:true});if(w.type==='mail')w.data={account:w.data.account,count:r.data.count};else if(w.type==='agenda')w.data={...w.data,events:r.data.events};else if(w.type==='queue')w.data={...w.data,items:r.data.items};w.meta=r.meta;}return dashboard;}
function register(dashboards){for(const kind of Object.keys(definitions))dashboards.registerSource(kind,{snapshot});}
module.exports={register,snapshot,validate,chat,definitions};
