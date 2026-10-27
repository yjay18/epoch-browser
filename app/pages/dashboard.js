'use strict';
const sentence=window.DotCopy?.sentence||(text=>text);
const api=window.dotDashboard,K=window.DotWidgets,$=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
let state,board,loading=false,reload=false;
const message=t=>$('status').textContent=sentence(t||'');
const call=async p=>{try{const r=await p;if(!r.ok)message(r.message||r.error);return r;}catch(e){message(e.message);return {ok:false};}};
function button(text,fn,label){const b=el('button','btn',text);b.type='button';b.onclick=fn;if(label)b.setAttribute('aria-label',label);return b;}
function place(card,w){Object.assign(card.style,{gridColumn:(w.grid.x+1)+' / span '+w.grid.w,gridRow:(w.grid.y+1)+' / span '+w.grid.h});}
async function action(w,a,v){if(a==='open')return call(api.link(v));if(a==='refresh')await call(api.refresh(w.id));else if(a==='refind')await call(api.refind(w.id));else if(a==='pick')await call(api.pick(w.id));else await call(api.interact(w.id,a,v));await load();}
function schedule(w,card){if(!w.recipe&&!w.computed&&!w.watch)return;const details=el('details','widget-editor'),sum=el('summary','',w.watch?'Schedule & alerts':'Schedule'),row=el('div','widget-controls'),select=el('select');select.setAttribute('aria-label',w.title+' schedule');const mins=w.watch?[5,15,30,60,120,360,720,1440]:[0,15,30,60,120,360,720,1440];const actual=w.watch?w.watch.interval:w.schedule;if(!mins.includes(actual))mins.push(actual);for(const n of mins){const o=el('option','',n===0?'Manual only':n<60?n+' minutes':n/60+' hours');o.value=n;select.append(o);}select.value=actual;select.onchange=async()=>{await call(api.configure(w.id,w.watch?{interval:Number(select.value)}:{schedule:Number(select.value)}));await load();};row.append(select);details.append(sum,row);
 if(w.recipe||w.computed){const cost=el('p','widget-meta','Estimating monthly cost…');row.append(cost);api.estimate(w.id).then(r=>{if(r.ok)cost.textContent='≈ '+window.spendWords.money(r.monthly)+' / month';});if(w.runtime?.status==='paused')row.append(button('Resume',async()=>{await call(api.configure(w.id,{resume:true}));await load();}));}
 if(w.watch){if(w.runtime?.status==='paused')details.append(button('Resume',async()=>{await call(api.configure(w.id,{resume:true}));await load();}));const auto=el('input');auto.type='checkbox';auto.checked=w.watch.autoRefind;auto.onchange=()=>call(api.configure(w.id,{autoRefind:auto.checked}));const label=el('label','widget-check');label.append(auto,'Auto re-find with AI');details.append(label);const cost=el('p','widget-meta');api.estimate(w.id).then(r=>{if(r.ok)cost.textContent='Re-find estimate '+window.spendWords.money(r.refind)+' per attempt';});details.append(cost);
 const rule=el('select');rule.setAttribute('aria-label','Alert rule');for(const [v,t]of [['change','Any change'],['above','Number above'],['below','Number below'],['contains','Text contains'],['stops','Text stops containing']]){const o=el('option','',t);o.value=v;rule.append(o);}rule.value=w.watch.alert.kind;const threshold=el('input');threshold.value=w.watch.alert.threshold;threshold.setAttribute('aria-label','Alert threshold');const save=button('Save alert',async()=>{const numeric=['above','below'].includes(rule.value);await call(api.configure(w.id,{alert:{kind:rule.value,threshold:numeric?Number(threshold.value):threshold.value}}));await load();});details.append(rule,threshold,save);
 if(w.watch.proposal){const proposal=el('div','proposal');proposal.append(el('p','','Proposed value · '+w.watch.proposal.value),button('Confirm',async()=>{await call(api.confirm(w.id,true));await load();}),button('Reject',async()=>{await call(api.confirm(w.id,false));await load();}));details.append(proposal);details.open=true;}}
 card.append(details);
}
function render(){const d=board;if(!d)return;$('dashName').textContent=d.name;$('dashSlug').textContent=d.slug;$('undo').disabled=!state.undo;$('empty').hidden=!!d.widgets.length;$('widgetGrid').replaceChildren(...d.widgets.map(w=>{const card=el('article','widget-card');card.dataset.id=w.id;card.dataset.type=w.type;place(card,w);const head=el('header','widget-heading');const title=w.title===w.type?K.LABELS[w.type]:w.title;head.append(el('h2','',title));if(title!==K.LABELS[w.type])head.append(el('span','widget-kind',w.computed?'Computed · '+K.LABELS[w.type]:w.recipe?(w.type==='ai'?'AI summary':'AI · '+K.LABELS[w.type]):K.LABELS[w.type]));card.append(head);try{card.append(K.render(w,document,(a,v)=>action(w,a,v)));if(api&&K.source(w))schedule(w,card);}catch{const body=el('div','widget-body'),content=el('p','widget-content','Widget unavailable');body.setAttribute('data-state','error');body.append(content);card.append(body);}return card;}));}
function applyState(r, id=r.id||board?.id){
 state=r;board=r.dashboards.find(d=>d.id===id)||r.dashboards[0];
 document.body.classList.toggle('has-background',!!r.backgroundId);
 $('dashSwitcher').replaceChildren(...r.dashboards.map(d=>{const o=el('option','',d.name);o.value=d.id;return o;}));
 $('dashSwitcher').value=board?.id;render();
}
async function load(){if(loading){reload=true;return;}loading=true;try{const r=await call(api.current());if(!r.ok||r.revision<(state?.revision??-1))return;applyState(r);}finally{loading=false;if(reload){reload=false;load();}}}
// Reports read the mounted cards, including placeholders and render errors, never saved widget data.
function report(){
 const clean=s=>String(s||'').replace(/\s+/g,' ').trim();
 return {id:board?.id,revision:state?.revision,widgets:[...$('widgetGrid').querySelectorAll('.widget-card')].map(card=>{
  const body=card.querySelector('.widget-body'),content=body?.querySelector('.widget-content');
  const text=clean([content?.innerText??content?.textContent,body?.querySelector('.widget-refresh')?.textContent,...(content?.querySelectorAll('svg[aria-label],img')||[])].map(n=>typeof n==='string'?n:n?.getAttribute('aria-label')||n?.alt||(n?.tagName?.toLowerCase()==='img'?'Image':'')).join(' '));
  const img=content?.querySelector('img'),status=img?.complete&&img.naturalWidth===0?'error':img&&!img.complete?'empty':body?.getAttribute('data-state');
  return {id:card.dataset.id,kind:card.dataset.type,title:clean(card.querySelector('h2')?.textContent),state:status==='error'||status==='no source'?status:!text||status==='empty'?'empty':'showing',text:text.slice(0,200)};
 })};
}
function refreshClocks(types=['clock','timer','countdown','time-until']){for(const w of board?.widgets||[])if(types.includes(w.type)){const card=[...$('widgetGrid').querySelectorAll('.widget-card')].find(c=>c.dataset.id===w.id);if(card)card.querySelector('.widget-body').replaceWith(K.render(w,document,(a,v)=>action(w,a,v)));}}
// Main calls only in the trusted dashboard file; an offscreen inspection has no preload or IPC.
window.inspectDashboard=async(snapshot,id)=>{
 if(state?.revision>snapshot.revision)throw Error('Dashboard changed; inspect again');applyState(snapshot,id);
 let timer;try{await Promise.race([Promise.all([...$('widgetGrid').querySelectorAll('img')].map(img=>img.decode().catch(()=>{}))),new Promise(resolve=>{timer=setTimeout(resolve,1500);})]);}finally{clearTimeout(timer);}
 return report();
};
if(api){
 $('dashSwitcher').onchange=async()=>{await call(api.open($('dashSwitcher').value));await load();};
 $('changeChat').onclick=()=>board&&call(api.chat(board.id));
 $('undo').onclick=async()=>{const r=await call(api.undo());if(r.ok){applyState({...r,backgroundId:r.backgroundId??state.backgroundId},board.id);message('Undone');}};
 api.on('dashboards:update',()=>load());
 setInterval(()=>refreshClocks(['timer','countdown']),1000);const tick=()=>refreshClocks(['clock','time-until']);setTimeout(()=>{tick();setInterval(tick,60000);},60000-Date.now()%60000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){refreshClocks();load();}});
 window.addEventListener('focus',()=>{refreshClocks();load();});
 setInterval(load,30000);load();
}
