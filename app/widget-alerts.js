// Uses the watch crossing predicate for every widget; persisted baselines re-arm after returning below/above.
'use strict';
const K=require('./widget-kit');let context;
function rule(a){if(!K.plain(a)||!['above','below','changes','change','contains'].includes(a.kind))K.bad('Choose an alert rule');return {kind:a.kind==='changes'?'change':a.kind,threshold:['above','below'].includes(a.kind)?K.number(a.threshold):K.str(a.threshold??'',200),...(a.previous!==undefined?{previous:K.str(String(a.previous),2000)}:{}),...(Number.isFinite(a.lastAt)?{lastAt:Math.max(0,a.lastAt)}:{})};}
function value(w){if(w.source?.data==='budget')return w.local?.spent??w.data.value;if(w.type==='chart')return w.data.values.at(-1);if(['stat','watch'].includes(w.type))return w.data.value;if(w.type==='packages'){const items=(w.data.items||[]).filter(x=>x.status).sort((a,b)=>a.number.localeCompare(b.number));return items.length?items.map(x=>x.number+': '+x.status).join('\n').slice(0,2000):undefined;}return undefined;}
function evaluate(w,next,at=Date.now()){
 if(!w.alert||w.watch||next===undefined)return false;const a=w.alert,text=String(next).slice(0,2000),previous=a.previous;const crossed=previous!==undefined&&require('./widget-service').alert({watch:{alert:a}},previous,text);a.previous=text;if(crossed)a.lastAt=at;return crossed;
}
function notify(P,w){if(!P.incognito&&context&&require('./dashboards').of(P).state.prefs.notifications)context.forProfile(P).notify({title:'Epoch · '+w.title,body:'Widget alert · '+(w.alert.kind==='change'?'Value changed':w.alert.kind+' '+w.alert.threshold)});}
function check(P,w){if(P.incognito||!w.alert||w.watch)return;const saved=require('./dashboards').of(P).find(w.id)?.widget;if(!saved?.alert)return;const next=value(w);if(next===undefined||saved.alert.previous===String(next))return;let fired=false;require('./dashboards').of(P).update(w.id,x=>{fired=evaluate(x,next);},{alerts:false});if(fired)notify(P,{...w,alert:require('./dashboards').of(P).find(w.id).widget.alert});w.alert=require('./dashboards').of(P).find(w.id).widget.alert;}
function register(c){context=c;}
module.exports={rule,value,evaluate,check,notify,register};
