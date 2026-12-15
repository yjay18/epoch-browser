// Shared direct-layout validation and linked-widget graph. No account or renderer access.
(function(root){'use strict';
 const K=typeof module!=='undefined'?require('./widget-kit'):root.EpochWidgets;
 const ROW=96;
 function position(g){if(!K.plain(g)||Object.keys(g).some(k=>!['x','y','w','h'].includes(k))||!['x','y','w','h'].every(k=>Number.isInteger(g[k]))||g.w<2||g.w>12||g.h<1||g.h>12||g.x<0||g.x+g.w>12||g.y<0||g.y>1000)K.bad('invalid position');return {...g};}
 const followable=w=>!['note','checklist'].includes(w.type)&&(w.source?.data==='sites'||['list','feed','links','table','agenda','queue','sites','time-per-site'].includes(w.type));
 function links(widgets){const ids=new Map(widgets.map(w=>[w.id,w])),counts=new Map();for(const w of widgets){if(!w.follows)continue;const leader=ids.get(w.follows);if(!leader||leader===w||!followable(leader)||!followable(w))K.bad('choose a linked list, table or feed');counts.set(leader.id,(counts.get(leader.id)||0)+1);if(counts.get(leader.id)>4)K.bad('at most four followers');const seen=new Set([w.id]);let next=leader;while(next){if(seen.has(next.id))K.bad('linked widgets cannot form a cycle');seen.add(next.id);next=ids.get(next.follows);}}return widgets;}
 function snap(g,dx,dy,resize=false){const next={...g};if(resize){next.w=Math.max(2,Math.min(12-g.x,g.w+dx));next.h=Math.max(1,Math.min(12,g.h+dy));}else {next.x=Math.max(0,Math.min(12-g.w,g.x+dx));next.y=Math.max(0,Math.min(1000,g.y+dy));}return next;}
 function filter(v){if(v==null)return null;if(!K.plain(v)||Object.keys(v).some(k=>!['key','label'].includes(k)))K.bad('invalid filter');return {key:K.str(v.key,512),label:K.str(v.label,200)};}
 function place(card,w,gap=12){card.style.gridColumn=(w.grid.x+1)+' / span '+w.grid.w;card.style.gridRow=(w.grid.y+1)+' / span '+w.grid.h;card.style.height=w.grid.h>1?(w.grid.h*ROW+(w.grid.h-1)*gap)+'px':'';card.classList.toggle('widget-fixed',w.grid.h>1);card.classList.toggle('widget-narrow',w.grid.w<4);}
 const api={place,ROW,position,followable,links,snap,filter};if(typeof module!=='undefined')module.exports=api;else root.EpochLayout=api;
})(typeof globalThis!=='undefined'?globalThis:this);
