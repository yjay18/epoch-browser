// Local controls use the dashboard's narrow owner-action bridge.
'use strict';
window.epochWidgetGlyphs={};
window.epochLocalControls=(card,w,act)=>{
 if(!['stat','chart','packages'].includes(w.type)||w.watch)return;
 const details=document.createElement('details'),summary=document.createElement('summary'),rule=document.createElement('select'),threshold=document.createElement('input'),save=document.createElement('button');
 details.className='widget-editor local-alert';summary.textContent='Alert';details.append(summary);rule.setAttribute('aria-label','Alert rule');
 for(const [value,label]of (w.type==='packages'?[['change','Changes'],['contains','Contains']]:[['above','Above'],['below','Below'],['change','Changes'],['contains','Contains']])){const o=document.createElement('option');o.value=value;o.textContent=label;rule.append(o);}
 rule.value=w.alert?.kind||(w.type==='packages'?'change':'above');threshold.value=w.alert?.threshold??'';threshold.setAttribute('aria-label','Alert value');threshold.maxLength=200;save.className='btn';save.textContent='Set alert';save.type='button';save.onclick=()=>act('local:alert',{kind:rule.value,threshold:['above','below'].includes(rule.value)?Number(threshold.value):threshold.value});details.append(rule,threshold,save);
 if(w.alert){const remove=document.createElement('button');remove.className='btn';remove.type='button';remove.textContent='Remove alert';remove.onclick=()=>act('local:alert',null);details.append(remove);}
 card.append(details);
};
