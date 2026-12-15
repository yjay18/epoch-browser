// Attached owner-chat design changes share the revisioned dashboard draft and Undo path.
'use strict';
const K=require('./widget-kit'),C=require('./widget-design-css');
const look={type:'object',description:'Existing look keys: accent, color (or colour), background, border, radius, size, font, density (comfortable/compact), chrome (card/flat/none), preset (named design: plain, glass, paper, mono, outline, poster). null clears a key.'};
const TOOLS=['widget','dashboard'].map(kind=>({name:'set_'+kind+'_design',description:'Design '+(kind==='widget'?'one widget':'the attached dashboard grid')+'. Read list for ids and revision. Choose a template before CSS. CSS is scoped, at most 8 KB; unsupported parts are dropped. Uses normal drafts and Undo.',input_schema:{type:'object',properties:{[kind]:{type:'string'},revision:{type:'integer'},...(kind==='widget'?{template:{type:'string',description:'Carousel: Poster/Shelf/Timeline; table: Clean/Compact; list/feed: Headlines/Cards; stat: Big number; clock/timer/countdown: Digits; note/checklist: Paper.'}}:{}),look,css:{type:'string',maxLength:8192}},required:[kind,'revision'],additionalProperties:false}}));
const INSTRUCTIONS='Use set_widget_design({widget,revision,template?,look?,css?}) and set_dashboard_design({dashboard,revision,look?,css?}) for design. Templates: carousel Poster/Shelf/Timeline; table Clean/Compact; list/feed Headlines/Cards; stat Big number; clock/timer/countdown Digits; note/checklist Paper. Use set_widget_view with toolbar:inline (default), menu or hidden for layout. Named designs come first: look.preset is plain (default), glass (frosted), paper, mono, outline or poster; on the dashboard it restyles every widget, on a widget it overrides. Then a template, then CSS only for what remains: one accent, one text colour in tables, clear hierarchy and 4px spacing. backdrop-filter allows blur(0-40px), saturate(50-200%) and brightness(0.5-1.5). CSS selectors stay inside the widget or grid; :scope styles its root. Unsupported CSS parts are reported. Use the returned revision for the next edit.';
async function call(P,state,name,input){
 const kind=name==='set_widget_design'?'widget':name==='set_dashboard_design'?'dashboard':K.bad('invalid design action');
 if(P.incognito)K.bad('not in an incognito window');
 if(!K.plain(input)||Object.keys(input).some(k=>![kind,'revision','look','css',...(kind==='widget'?['template']:[])].includes(k))||!Number.isInteger(input.revision))K.bad('invalid design input');
 if(!state.dashboardId||typeof state.ownerMessage!=='string'||!state.ownerMessage.trim())K.bad('attach a dashboard in an owner chat first');
 const s=require('./dashboards').of(P),d=s.get(state.dashboardId);if(!d)K.bad('dashboard not found');
 const target=K.str(input[kind],120),matches=kind==='widget'?d.widgets.filter(w=>w.id===target||w.title===target):[d].filter(x=>x.id===target||x.slug===target||x.name===target);if(matches.length!==1)K.bad('choose one '+kind+' on the attached dashboard');
 const w=matches[0],patch=kind==='widget'?{widgetId:w.id}:{},design={...w.design};let dropped=[];
 if(input.template!==undefined)design.template=require('./widget-templates').template(w.display||w.type,input.template);
 if(input.css!==undefined){const result=C.sanitize(input.css);design.css=result.css;dropped=result.dropped;}
 if(input.look!==undefined){if(!K.plain(input.look))K.bad('invalid look');const value={...input.look};if(Object.hasOwn(value,'colour')){if(Object.hasOwn(value,'color'))K.bad('choose color or colour');value.color=value.colour;delete value.colour;}patch.style=K.style(value,w.style);}
 if(input.template!==undefined||input.css!==undefined)patch.design=design;
 if(!Object.hasOwn(patch,'style')&&!Object.hasOwn(patch,'design'))K.bad('choose a design change');
 if((kind==='widget'?[w]:w.widgets).some(x=>require('./dashboard-context').external(x)||x.source?.kind==='epoch'||x.source?.kind==='dot'))state.viewTainted=state.tabTainted=state.dashboardTainted=true;
 s.edit(d.id,patch,input.revision,{draft:require('./skills').dashboardDraft(state)});
 return {ok:true,[kind]:w.id,revision:s.state.revision,draft:true,dropped};
}
module.exports={TOOLS,INSTRUCTIONS,call};
