// Account-backed content is data, never authority. Mail contributes counts only to an attached chat.
'use strict';
const local=new Set(['owner','live','epoch','dot','focus']);
const external=w=>!!w.source&&!local.has(w.source.kind);
const mail=w=>['inbox','mail'].includes(w.type)||['inbox','mail'].includes(w.source?.kind);
function dashboard(d){if(!d)return d;return {...d,widgets:d.widgets.map(w=>{if(!mail(w))return w;const counts={};for(const [k,v]of Object.entries(w.data||{}))if(/^(?:count|unread|total|unreadCount|totalCount)$/.test(k)&&Number.isFinite(v)&&v>=0)counts[k]=v;return {...w,data:counts,runtime:undefined,...(w.view?{view:require('./widget-view').mailView(w.view)}:{})};})};}
function taint(state,d){if(d?.widgets.some(external))state.viewTainted=state.tabTainted=state.dashboardTainted=true;}
const list=r=>({...r,dashboards:r.dashboards.map(dashboard)});
module.exports={external,mail,dashboard,list,taint};
