// Display changes reuse the source and the normal chat draft / owner-edit paths.
'use strict';
const K=require('./widget-kit'),M=require('./carousel-map');
const TOOLS=[{name:'set_widget_display',description:'Switch a widget on the attached dashboard to carousel cards or a table, keeping the same source and data without fetching. Tables and lists need titles and dates. Carousel items support image, url, video and tags (including platforms).',input_schema:{type:'object',properties:{widget:{type:'string'},display:{type:'string',enum:['carousel','table']}},required:['widget','display'],additionalProperties:false}}];
const INSTRUCTIONS='Use type carousel for generic card rows, including releases, movies, episodes or a reading list. Its data is {items:[{title,subtitle?,date?,image?,tags?:string[],url?,video?,badge?}],aspect?:"3:4"|"16:9",groupByDate?:boolean}, at most 60 items. Recipes can extract covers, links and trailers from page outlines; only use URLs present in the source. For changing an existing table/list to cards or back, use set_widget_display without re-fetching. Keep platform names in tags.';
async function call(P,state,input){
 if(!K.plain(input)||Object.keys(input).some(k=>!['widget','display'].includes(k))||typeof input.widget!=='string'||!input.widget.trim()||input.widget.length>120||!['carousel','table'].includes(input.display))K.bad('invalid widget display');
 if(P.incognito)K.bad('not in an incognito window');
 if(!state.dashboardId||typeof state.ownerMessage!=='string'||!state.ownerMessage.trim())K.bad('attach a dashboard in an owner chat first');
 const D=require('./dashboards'),s=D.of(P),d=s.get(state.dashboardId),matches=d?.widgets.filter(w=>w.id===input.widget||w.title===input.widget)||[];
 if(matches.length!==1)K.bad('choose one widget on the attached dashboard');const w=matches[0],display=M.display(w,input.display);
 if(require('./dashboard-context').external(w)||w.source?.kind==='epoch'||w.source?.kind==='dot')state.viewTainted=state.tabTainted=state.dashboardTainted=true;
 s.edit(d.id,{widgetId:w.id,display},s.state.revision,{draft:require('./skills').dashboardDraft(state)});
 return {ok:true,widget:w.id,display,draft:true,revision:s.state.revision};
}
function trailer(P,value){const url=K.url(value),tabs=require('./tabs').of(P),peek=require('./navigation').peekLink;if(peek){const result=peek(tabs,url);if(result?.ok)return result;}return {ok:true,id:tabs.create({url})};}
module.exports={TOOLS,INSTRUCTIONS,call,trailer};
