'use strict';
const sentence=window.EpochCopy?.sentence||(text=>text);
const api=window.epochDashboard,K=window.EpochWidgets,$=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
$('makeArt').onclick = () => call(api.makeArt());
document.addEventListener('contextmenu', e => { if (e.target.closest('.widget-card')) return; e.preventDefault(); $('spaceOptions').hidden = false; });
let state,board,loading=false,reload=false,layoutEditor,widgetEditor,shown;
const widgetValues=new Map();
const message=t=>$('status').textContent=sentence(t||'');
const call=async p=>{try{const r=await p;if(!r.ok)message(r.message||r.error);return r;}catch(e){message(e.message);return {ok:false};}};
function button(text,fn,label){const b=el('button','btn',text);b.type='button';b.onclick=fn;if(label)b.setAttribute('aria-label',label);return b;}
function place(card,w){if(window.EpochLayout)return window.EpochLayout.place(card,w,parseFloat(window.getComputedStyle?.($('widgetGrid')).rowGap)||12);Object.assign(card.style,{gridColumn:(w.grid.x+1)+' / span '+w.grid.w,gridRow:String(w.grid.y+1)});}
const draftOf=d=>state?.drafts?.find(x=>x.id===d?.id);
// Looks arrive validated by widget-kit (words, hex colours, a bounded radius); each becomes a card-scoped token, never raw CSS.
function look(card,st){
 for(const key of ['density','header','footer','chrome','preset'])if(st[key]!==undefined)card.dataset[key]=String(st[key]);
 if(st.font)card.dataset.font=st.font;if(st.size)card.dataset.size=st.size;
 for(const [k,token]of [['color','--fg'],['accent','--accent'],['background','--panel'],['border','--card-line']])if(st[k])card.style.setProperty(token,st[k]);
 if(st.color)card.style.setProperty('--muted','color-mix(in srgb,'+st.color+' 62%,transparent)');
 if(st.radius!==undefined)card.style.setProperty('--radius',st.radius+'px');
}
async function action(w,a,v){if(a==='view')return widgetEditor?.view(w,v);if(a.startsWith('local:')){const result=await call(api.local(w.id,a.slice(6),v));if(a!=='local:capture-open')await load();return result;}if(a==='select')return layoutEditor?.select(w,v);if(a==='retry'){await call(api.retry(w.id));return load();}if(a==='chat')return call(api.chat(board.id));if(a==='video')return call(api.link(v,true));if(a==='open')return call(api.link(v));if(a==='refresh')await call(api.refresh(w.id));else if(a==='refind')await call(api.refind(w.id));else if(a==='pick')await call(api.pick(w.id));else await call(api.interact(w.id,a,v));await load();if(a==='add')document.querySelector('[data-id="'+w.id+'"] .widget-add')?.focus();}
function schedule(w,card){if(!w.recipe&&!w.computed&&!w.watch)return;const details=el('details','widget-editor'),sum=el('summary','',w.watch?'Schedule & alerts':'Schedule'),row=el('div','widget-controls'),select=el('select');select.setAttribute('aria-label',w.title+' schedule');const mins=w.watch?[5,15,30,60,120,360,720,1440]:[0,15,30,60,120,360,720,1440];const actual=w.watch?w.watch.interval:w.schedule;if(!mins.includes(actual))mins.push(actual);for(const n of mins){const o=el('option','',n===0?'Manual only':n<60?n+' minutes':n/60+' hours');o.value=n;select.append(o);}select.value=actual;select.onchange=async()=>{await call(api.configure(w.id,w.watch?{interval:Number(select.value)}:{schedule:Number(select.value)}));await load();};row.append(select);details.append(sum,row);
 if(w.recipe||w.computed){const cost=el('p','widget-meta','Estimating monthly cost…');row.append(cost);api.estimate(w.id).then(r=>{if(r.ok)cost.textContent='≈ '+window.spendWords.money(r.monthly)+' / month';});if(w.runtime?.status==='paused')row.append(button('Resume',async()=>{await call(api.configure(w.id,{resume:true}));await load();}));}
 if(w.watch){if(w.runtime?.status==='paused')details.append(button('Resume',async()=>{await call(api.configure(w.id,{resume:true}));await load();}));const auto=el('input');auto.type='checkbox';auto.checked=w.watch.autoRefind;auto.onchange=()=>call(api.configure(w.id,{autoRefind:auto.checked}));const label=el('label','widget-check');label.setAttribute('data-epoch-ai-only','');label.append(auto,'Auto re-find with AI');details.append(label);const cost=el('p','widget-meta');cost.setAttribute('data-epoch-ai-only','');api.estimate(w.id).then(r=>{if(r.ok)cost.textContent='Re-find estimate '+window.spendWords.money(r.refind)+' per attempt';});details.append(cost);
 const rule=el('select');rule.setAttribute('aria-label','Alert rule');for(const [v,t]of [['change','Any change'],['above','Number above'],['below','Number below'],['contains','Text contains'],['stops','Text stops containing']]){const o=el('option','',t);o.value=v;rule.append(o);}rule.value=w.watch.alert.kind;const threshold=el('input');threshold.value=w.watch.alert.threshold;threshold.setAttribute('aria-label','Alert threshold');const save=button('Save alert',async()=>{const numeric=['above','below'].includes(rule.value);await call(api.configure(w.id,{alert:{kind:rule.value,threshold:numeric?Number(threshold.value):threshold.value}}));await load();});details.append(rule,threshold,save);
 if(w.watch.proposal){const proposal=el('div','proposal');proposal.append(el('p','','Proposed value · '+w.watch.proposal.value),button('Confirm',async()=>{await call(api.confirm(w.id,true));await load();}),button('Reject',async()=>{await call(api.confirm(w.id,false));await load();}));details.append(proposal);details.open=true;}}
 card.append(details);
}
window.setWidgetDisplay=async(w,display)=>{const r=await call(api.edit(w.id,{display},state.revision));if(r.ok)applyState(r);return r;};
function widgetMenu(w,x,y){
 if(widgetEditor)return widgetEditor.menu(w,x,y);
 const menu=$('widgetMenu');menu.replaceChildren();menu.hidden=false;menu.style.left=Math.max(8,Math.min(x,window.innerWidth-170))+'px';menu.style.top=Math.max(8,Math.min(y,window.innerHeight-150))+'px';
 for(const name of (layoutEditor?.editing()?['Follow…']:['Edit','Move','Remove'])){const b=button(name,async()=>{menu.hidden=true;if(name==='Follow…')return layoutEditor.follow(w);if(name==='Remove'){const r=await call(api.edit(w.id,{remove:true},state.revision));if(r.ok)applyState(r);}else editWidget(w,name==='Move');});b.setAttribute('role','menuitem');menu.append(b);}window.EpochPageMotion?.rows(menu,false);menu.firstElementChild?.focus();menu.onkeydown=e=>{const items=[...menu.children],index=items.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();items[e.key==='Home'?0:e.key==='End'?items.length-1:(index+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus();}else if(e.key==='Escape'){e.preventDefault();menu.hidden=true;[...document.querySelectorAll('.widget-card')].find(n=>n.dataset.id===w.id)?.focus();}};
}
document.addEventListener('pointerdown',e=>{if(!$('widgetMenu').contains(e.target))$('widgetMenu').hidden=true;});
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('widgetMenu').hidden=true;});
function editWidget(w,moving=false){
 if(!moving&&widgetEditor)return widgetEditor.edit(w);
 const dialog=$('widgetDialog'),fields=$('widgetFields'),form=$('widgetForm'),revision=state.revision;fields.replaceChildren();$('widgetError').textContent='';$('widgetDialogTitle').textContent=(moving?'Move ':'Edit ')+w.title;
 const label=k=>k.replace(/([A-Z])/g,' $1').replace(/^./,c=>c.toUpperCase());
 function field(parent,name,value,key=name){
  const wrap=el(value&&typeof value==='object'?'div':'label','direct-field');wrap.append(el('span','',name));parent.append(wrap);
  if(Array.isArray(value)){
   const list=el('div','direct-list');wrap.append(list);let readers=[];
   const draw=values=>{list.replaceChildren();readers=values.map((v,i)=>{const row=el('div','direct-row'),read=field(row,name+' '+(i+1),v,key);row.append(button('Remove',()=>draw(readers.filter(r=>r!==read).map(r=>r()))));list.append(row);return read;});};
   draw(value);wrap.append(button('Add '+label(key).replace(/s$/,''),()=>{const item=key==='items'?(w.type==='checklist'?{text:'',done:false}:{title:'',url:'',meta:''}):key==='rows'?w.data.columns.map(()=> ''):key==='values'?0:'';draw([...readers.map(r=>r()),item]);}));return()=>readers.map(r=>r());
  }
  if(value&&typeof value==='object'){const readers=Object.entries(value).map(([k,v])=>[k,field(wrap,name+' · '+label(k),v,k)]);return()=>Object.fromEntries(readers.map(([k,r])=>[k,r()]));}
  const input=el(typeof value==='string'&&['text','value'].includes(key)?'textarea':'input');input.setAttribute('aria-label',name);if(typeof value==='boolean'){input.type='checkbox';input.checked=value;}else {if(input.tagName==='INPUT')input.type=typeof value==='number'?'number':'text';input.value=String(value);if(typeof value==='number')input.step='any';}wrap.append(input);return()=>typeof value==='boolean'?input.checked:typeof value==='number'?Number(input.value):input.value;
 }
 const readers={};
 if(moving){for(const [k,name]of [['x','Column (1–12)'],['y','Row (1–1001)'],['w','Width (2–12)']])readers[k]=field(fields,name,w.grid[k]+(['x','y'].includes(k)?1:0));}
 else {
  readers.title=field(fields,'Title',w.title);const data=el('fieldset');data.append(el('legend','','Data'));fields.append(data);const parts=Object.entries(w.data).map(([k,v])=>[k,field(data,label(k),v,k)]);readers.data=()=>Object.fromEntries(parts.map(([k,read])=>[k,read()]));
  const look=el('fieldset');look.append(el('legend','','Look'));fields.append(look);readers.style={};
  for(const [key,options]of [['font',K.FONTS],['size',K.SIZES],...['color','accent','background','border','radius'].map(k=>[k,null])]){
   const wrap=el('label','direct-field'),input=el(options?'select':'input');wrap.append(el('span','',label(key)),input);look.append(wrap);input.setAttribute('aria-label',label(key));
   if(options)for(const v of ['',...options]){const o=el('option','',v?label(v):'Inherit');o.value=v;input.append(o);}else {input.placeholder=key==='radius'?'Inherit (0–32)': 'Inherit · #ff6a2b';if(key==='radius'){input.type='number';input.min=0;input.max=32;}}
   input.value=w.style?.[key]??'';readers.style[key]=()=>input.value===''?null:key==='radius'?Number(input.value):input.value;
  }
 }
 $('widgetCancel').onclick=()=>{dialog.close();load();};dialog.oncancel=()=>setTimeout(load,0);
 form.onsubmit=async e=>{e.preventDefault();const patch={};
  if(moving)patch.grid=Object.fromEntries(Object.entries(readers).map(([k,read])=>[k,read()-(['x','y'].includes(k)?1:0)]));
  else {const title=readers.title();if(title!==w.title)patch.title=title;const data=readers.data(),changed=Object.fromEntries(Object.entries(data).filter(([k,v])=>JSON.stringify(v)!==JSON.stringify(w.data[k])));if(Object.keys(changed).length)patch.data=changed;
   const style=Object.fromEntries(Object.entries(readers.style).map(([k,read])=>[k,read()]).filter(([k,v])=>v!==(w.style?.[k]??null)));if(Object.keys(style).length)patch.style=style;}
  const r=await call(api.edit(w.id,patch,revision));if(r.ok){dialog.close();applyState(r);}else $('widgetError').textContent=r.message||r.error||'Could not save. Close and reopen to try again.';
 };dialog.showModal();
}

function render(){const previous=new Map([...$('widgetGrid').children].map(card=>[card.dataset.id,card]));layoutEditor?.controls();const d=board;if(!d)return;$('dashName').textContent=d.name;$('dashSlug').textContent=d.name;$('empty').hidden=!!d.widgets.length;
 const draft=draftOf(d),held=new Set(draft?.urls||[]);$('draftBar').hidden=!draft?.ready;
 if(draft?.ready){let hosts=[];try{hosts=[...new Set(draft.urls.map(u=>new URL(u).host))];}catch{}$('draftText').textContent='Chat changed this dashboard · Green outlines mark changed widgets. Accept to keep them or Discard.'+(hosts.length?' · Reads '+hosts.slice(0,20).join(', ')+(hosts.length>20?' and '+(hosts.length-20)+' more':'')+' after Accept':'');}
 const grid=$('widgetGrid');grid.dataset.dashboardId=d.id;$('dashboard').dataset.preset=d.style?.preset||'plain';document.getElementById('dashboardDesignCSS')?.remove();
 $('widgetGrid').replaceChildren(...d.widgets.map(w=>{const card=el('article','widget-card');card.toggleAttribute('data-epoch-ai-only', !!(w.recipe || ['spend','plans','budget','routines'].includes(w.source?.data || w.source?.kind) || ['plans','budget','routines','stat','ai'].includes(w.galleryKind || '')));card.dataset.id=w.id;card.dataset.widgetId=w.id;card.dataset.template=K.templates.selected(w);card.dataset.type=w.type;card.tabIndex=0;card.oncontextmenu=e=>{e.preventDefault();widgetMenu(w,e.clientX,e.clientY);};card.onkeydown=e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){e.preventDefault();const r=card.getBoundingClientRect();widgetMenu(w,r.left,r.top);}};if(draft?.ready&&draft.changed?.includes(w.id))card.dataset.changed='true';place(card,w);look(card,{...d.style,...w.style});if(w.design?.css){const css=el('style');css.textContent=window.EpochWidgetDesignCSS.scope(w.design.css,w.id);card.append(css);}
  // A draft's image from a URL the owner did not name loads only after Accept.
  if(w.type==='carousel'||w.display==='carousel')w={...w,holdImages:!!draft?.changed?.includes(w.id)||!!w.testData||(w.data.items||[]).some(x=>held.has(x.image))};if(w.type==='image'&&(held.has(w.data.url)||w.testData))w={...w,data:{url:'',alt:'Image loads after Accept'}};const head=el('header','widget-heading');const title=w.title===w.type?K.LABELS[w.type]:w.title;if(w.glyph&&w.glyphs)head.append(window.EpochAccountWidgets.icon(document,w.glyph,w.glyphs));const glyph=window.EpochLocalWidgets?.glyph(w.source?.data||w.type,document,window.epochWidgetGlyphs);if(glyph&&!w.glyph)head.append(glyph);head.append(el('h2','',title));if(title!==K.LABELS[w.type])head.append(el('span','widget-kind',w.computed?'Computed · '+K.LABELS[w.type]:w.recipe?(w.type==='ai'?'AI summary':'AI · '+K.LABELS[w.type]):K.LABELS[w.type]));card.append(head);if(w.subtitle)card.append(el('p','widget-subtitle',w.subtitle));if(w.testData)card.append(el('p','widget-meta','Test data'));if(w.alert||w.watch?.alert){const rule=w.alert||w.watch.alert,at=w.alert?.lastAt||w.watch?.lastAlertAt,bell=el('p','widget-last-alert'),g=window.EpochLocalWidgets?.glyph('alert',document,window.epochWidgetGlyphs);if(g)bell.append(g);bell.append(window.EpochLocalWidgets.alertLabel(rule));if(at){const stamp=el('time','',new Date(at).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',hour12:false}));stamp.title=new Date(at).toLocaleString();stamp.setAttribute('datetime',new Date(at).toISOString());bell.append(' · fired ',stamp);}card.append(bell);}try{const body=K.render(w,document,(a,v)=>action(w,a,v));if(w.meta&&!body.querySelector('.widget-refresh'))K.freshness(body,w.meta,document,(a,v)=>action(w,a,v));card.append(body);if(api&&K.source(w)){schedule(w,card);window.epochLocalControls?.(card,w,(a,v)=>action(w,a,v));}}catch{const body=el('div','widget-body'),content=el('p','widget-content','Widget unavailable');body.setAttribute('data-state','error');body.append(content);card.append(body);}widgetEditor?.decorate(card,w);layoutEditor?.decorate(card,w);layoutEditor?.filteredBadge(card,w);return card;}));
 if(d.design?.css){const css=el('style');css.id='dashboardDesignCSS';css.textContent=window.EpochWidgetDesignCSS.scope(d.design.css,d.id,true);document.head.append(css);}
 for(const w of d.widgets){const value=JSON.stringify([w.data,w.runtime?.error,w.meta?.error,w.meta?.stale,w.local]),prior=widgetValues.get(w.id),card=[...$('widgetGrid').children].find(c=>c.dataset.id===w.id),old=previous.get(w.id);
  if(old&&prior!==undefined&&prior!==value){window.EpochPageMotion?.crossfade(old.querySelector('.widget-content'),card.querySelector('.widget-content'));const count=card.querySelector('.local-count'),priorCount=old.querySelector('.local-count');if(count&&priorCount&&count.textContent!==priorCount.textContent)window.EpochPageMotion?.pop(count);}
  if(old)window.EpochPageMotion?.crossfade(old.querySelector('.widget-refresh'),card.querySelector('.widget-refresh'));
  widgetValues.set(w.id,value);
 }for(const id of widgetValues.keys())if(!d.widgets.some(w=>w.id===id))widgetValues.delete(id);
 window.EpochThemeHost?.dashboardRendered();
}
function applyState(r, id=r.id||board?.id){
 if(r.revision<(state?.revision??-1))return;
 const place=remember();
 if(r.viewGlyphs)window.epochPanelPresets?.addMasks(r.viewGlyphs);
 if(r.glyphs)window.epochWidgetGlyphs=r.glyphs;state={...r,backgroundId:r.backgroundId??state?.backgroundId};board=r.dashboards.find(d=>d.id===id)||r.dashboards[0];
 document.body.classList.toggle('has-background',!!state.backgroundId);
 render();restore(place);shown={key:JSON.stringify(r),board};
}
// Re-renders keep a keyboard user's place: the same control in the same widget, typed text and an open view popover.
function remember(){
 const grid=$('widgetGrid'),a=document.activeElement,card=grid.contains(a)?a.closest('.widget-card'):null,open=grid.querySelector('.widget-view-popover:popover-open')?.closest('.widget-card')?.dataset.id;
 if(!card)return {open};if(a===card)return {id:card.dataset.id,open};
 const sig=n=>n.tagName+'|'+n.className+'|'+n.getAttribute('aria-label'),same=[...card.querySelectorAll('*')].filter(n=>sig(n)===sig(a)),twins=same.filter(n=>n.textContent===a.textContent);
 return {id:card.dataset.id,open,sig:sig(a),text:a.textContent,index:same.indexOf(a),twin:twins.indexOf(a),value:/^(input|textarea)$/i.test(a.tagName)&&!/^(checkbox|radio)$/.test(a.type)?a.value:undefined,start:a.selectionStart,end:a.selectionEnd};
}
function restore(p){
 const card=[...$('widgetGrid').children].find(c=>c.dataset.id===p.id),panel=p.open&&[...$('widgetGrid').children].find(c=>c.dataset.id===p.open)?.querySelector('.widget-view-popover');
 if(panel&&!panel.matches(':popover-open'))panel.showPopover();if(!card||document.activeElement!==document.body&&!document.activeElement?.closest?.('#widgetGrid'))return;
 if(!p.sig)return card.focus();
 const same=[...card.querySelectorAll('*')].filter(n=>(n.tagName+'|'+n.className+'|'+n.getAttribute('aria-label'))===p.sig),node=same.filter(n=>n.textContent===p.text)[p.twin]||same[p.index];if(!node)return;
 if(p.value!==undefined&&node.value!==p.value)node.value=p.value;node.focus();if(p.start!=null&&node.setSelectionRange)try{node.setSelectionRange(p.start,p.end);}catch{}
}
async function load(){if(loading){reload=true;return;}loading=true;try{const r=await call(api.current(layoutEditor?.filters()));if(!r.ok||r.revision<(state?.revision??-1))return;const switching=!!r.id&&!!board&&r.id!==board.id;if(layoutEditor?.update(r))return;if(switching){if($('widgetDialog').open)$('widgetDialog').close();$('widgetMenu').hidden=true;}else {if(document.activeElement?.matches?.('.widget-input:not(.widget-add),.widget-note'))return;if($('widgetDialog').open||!$('widgetMenu').hidden)return;}if(shown&&shown.board===board&&shown.key===JSON.stringify(r))return;applyState(r);}finally{loading=false;if(reload){reload=false;load();}}}
// Reports read the mounted cards, including placeholders and render errors, never saved widget data.
function report(){
 const clean=s=>String(s||'').replace(/\s+/g,' ').trim(),ws=board?.widgets||[],gaps=[];
 // Empty columns to the left of a card on its rows: the layout leaves no hole there unless chat put one.
 for(const w of ws){let x=w.grid.x;while(x>0&&!ws.some(o=>o!==w&&o.grid.x<x&&o.grid.x+o.grid.w>=x&&o.grid.y<w.grid.y+w.grid.h&&o.grid.y+o.grid.h>w.grid.y))x--;if(x<w.grid.x)gaps.push('Columns '+x+'–'+(w.grid.x-1)+' empty left of “'+clean(w.title)+'”');}
 return {id:board?.id,revision:state?.revision,...(gaps.length?{gaps}:{}),widgets:[...$('widgetGrid').querySelectorAll('.widget-card')].map(card=>{
  const body=card.querySelector('.widget-body'),content=body?.querySelector('.widget-content');
  const text=clean([content?.innerText??content?.textContent,body?.querySelector('.widget-refresh')?.textContent,...[...(content?.querySelectorAll('textarea')||[])].filter(n=>!n.hidden).map(n=>n.value),...(content?.querySelectorAll('svg[aria-label],img')||[])].map(n=>typeof n==='string'?n:n?.getAttribute('aria-label')||n?.alt||(n?.tagName?.toLowerCase()==='img'?'Image':'')).join(' '));
  const img=content?.querySelector('img'),status=img?.complete&&img.naturalWidth===0?'error':img&&!img.complete?'empty':body?.getAttribute('data-state');
  return {id:card.dataset.id,kind:card.dataset.type,title:clean(card.querySelector('h2')?.textContent),state:status==='error'||status==='no source'?status:!text||status==='empty'?'empty':'showing',text:text.slice(0,200)};
 })};
}
// Ticks rewrite only the changed text (and progress) in place, so focus and open controls survive; a changed shape re-renders the body.
// The previous tick's crossfade ghost is skipped so it never counts as a shape change.
function refreshClocks(types=['clock','timer','countdown','time-until']){for(const w of board?.widgets||[])if(types.includes(w.type)){const card=[...$('widgetGrid').children].find(c=>c.dataset.id===w.id),old=card?.querySelector('.widget-body');if(!old)continue;const next=K.render(w,document,(a,v)=>action(w,a,v)),before=old.querySelector('.widget-content')?.cloneNode(true);
 const a=[old,...old.querySelectorAll(':not(.motion-previous,.motion-previous *)')],b=[next,...next.querySelectorAll('*')];
 if(a.length===b.length&&a.every((n,i)=>n.tagName===b[i].tagName)){a.forEach((n,i)=>{n.childNodes.forEach((t,j)=>{const u=b[i].childNodes[j];if(t.nodeType===3&&u?.nodeType===3&&t.nodeValue!==u.nodeValue)t.nodeValue=u.nodeValue;});if(n.tagName==='PROGRESS'&&n.value!==b[i].value)n.value=b[i].value;});window.EpochPageMotion?.crossfade(before,old.querySelector('.widget-content'));}
 else {const place=remember();old.replaceWith(next);restore(place);window.EpochPageMotion?.crossfade(before,next.querySelector('.widget-content'));}}}
// Main calls only in the trusted dashboard file; an offscreen inspection has no preload or IPC.
window.inspectDashboard=async(snapshot,id)=>{
 if(state?.revision>snapshot.revision)throw Error('Dashboard changed; inspect again');applyState(snapshot,id);
 let timer;try{await Promise.race([Promise.all([...$('widgetGrid').querySelectorAll('img')].map(img=>img.decode().catch(()=>{}))),new Promise(resolve=>{timer=setTimeout(resolve,1500);})]);}finally{clearTimeout(timer);}
 return report();
};
if(api){
 if(window.EpochWidgetEditor)widgetEditor=window.EpochWidgetEditor({api,getState:()=>state,getBoard:()=>board,applyState,message,el,button,move:editWidget,layoutEditor:()=>layoutEditor});
 if(window.EpochLayoutEditor)layoutEditor=window.EpochLayoutEditor({api,getState:()=>state,getBoard:()=>board,setBoard:d=>board=d,applyState,render,message,button,el,openMenu:widgetMenu});
 $('emptyChat').onclick=()=>board&&call(api.chat(board.id));
 $('changeChat').onclick=()=>board&&call(api.chat(board.id));
 for(const verb of ['accept','discard'])$(verb).onclick=async()=>{const r=await call(api[verb](board.id));if(r.ok){applyState({...r,backgroundId:r.backgroundId??state.backgroundId},board.id);message(verb==='accept'?'Changes kept':'Changes discarded');}};
 api.on('dashboards:update',()=>load());
 setInterval(()=>refreshClocks(['timer','countdown']),1000);const tick=()=>refreshClocks(['clock','time-until']);setTimeout(()=>{tick();setInterval(tick,60000);},60000-Date.now()%60000);
 document.addEventListener('focusout',e=>{if(e.target.matches?.('.widget-input,.widget-note'))setTimeout(load,0);});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){refreshClocks();load();}});
 window.addEventListener('focus',()=>{refreshClocks();load();});
 setInterval(load,30000);load();
}
