// Editable owner data, saved template approvals and structured offers; temporary profiles only, no Electron/network.
'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const K=require('../widget-kit'),D=require('../dashboards'),T=require('../widget-types'),profiles=require('../profiles'),plugins=require('../plugins'),lab=require('../lab'),WS=require('../widget-service'),F=require('../plugin-format');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dot-widgets60-'));
class Element{
 constructor(tag,doc){this.tagName=tag.toUpperCase();this.doc=doc;this.children=[];this.attrs={};this.classList={add(){}};this.value='';}
 append(...nodes){for(const n of nodes)if(typeof n==='object')n.parent=this;this.children.push(...nodes);}
 setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return this.attrs[k]??null;}
 set textContent(v){this.text=String(v);this.children=[];}get textContent(){return (this.text||'')+this.children.map(n=>typeof n==='object'?n.textContent:n).join('');}
 focus(){this.doc.activeElement=this;}blur(){this.doc.activeElement=null;this.onblur?.();}select(){}remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}
}
const document={createElement:t=>new Element(t,document),createTextNode:t=>{const n=new Element('#text',document);n.textContent=t;return n;}};
const walk=n=>[n,...n.children.filter(c=>typeof c==='object').flatMap(walk)];
const list='Results:\n- Alpha costs €20\n- Beta costs €30\n- Gamma costs €40';
const spec={id:'double',name:'Double total',schema:{amount:{type:'number',default:6},caption:{type:'string',default:'Total'}},render:'stat',style:{font:'dot',accent:'#6dff8b'},layer:'javascript',code:'return {value:input.amount*2,label:input.caption};',schedule:15};
(async()=>{let Pi;try{
 await profiles.init(tmp);plugins.init(tmp);const P=profiles.fallback(),Q=profiles.get((await profiles.create({name:'Other'})).id),s=D.of(P),board=s.create('Editable desk');
 const w=s.add(board.id,{type:'checklist',title:'To-do',source:{kind:'owner'},data:{items:[]}}),note=s.add(board.id,{type:'note',source:{kind:'owner'},data:{text:''}});
 D.checkOwnerContent(w,'a to-do list with a plus button');D.checkOwnerContent(note,'an empty note');
 const disk=()=>JSON.parse(fs.readFileSync(path.join(P.dir,'dashboards.json'),'utf8')).dashboards.find(d=>d.id===board.id);
 const actions=[];let body=K.render(w,document,(action,value)=>{actions.push(action);s.interact(w.id,action,value);});
 let add=walk(body).find(n=>n.attrs['aria-label']==='Add item');a.equal(add.placeholder,'+ Add item');a.equal(body.attrs['data-state'],'empty');add.value='First task';add.onkeydown({key:'Enter',preventDefault(){}});
 s.interact(w.id,'add','Second task');s.interact(w.id,'add','Third task');
 body=K.render(s.find(w.id).widget,document,(action,value)=>s.interact(w.id,action,value));
 const rows=body.children[0].children.filter(n=>n.className==='widget-check'),check=rows[0].children[0];check.checked=true;check.onchange();check.checked=false;check.onchange();a.equal(disk().widgets[0].data.items[0].done,false);
 const text=rows[0].children[1];text.ondblclick();const edit=rows[0].children.at(-1);a.equal(edit.attrs['aria-label'],'Edit item');edit.value='<img src=x onerror=steal()> Edited';edit.oninput();a.equal(disk().widgets[0].data.items[0].text,edit.value,'input saves before blur');edit.onkeydown({key:'Enter',preventDefault(){}});a.equal(text.hidden,false);
 rows[2].ondragstart({target:rows[2],dataTransfer:{setData(){}},preventDefault(){}});rows[0].ondrop({preventDefault(){}});a.equal(disk().widgets[0].data.items[0].text,'Third task');
 s.interact(w.id,'delete',{index:1});a.equal(disk().widgets[0].data.items.length,2);
 a.throws(()=>s.interact(w.id,'reorder',{from:-1,to:0}));a.throws(()=>s.interact(w.id,'edit',{index:0,text:'x'.repeat(501)}));a.throws(()=>s.interact(w.id,'check',{index:0,done:'yes'}));a.throws(()=>s.interact(w.id,'add',' '));
 body=K.render(note,document,(action,value)=>s.interact(note.id,action,value));const area=walk(body).find(n=>n.tagName==='TEXTAREA');a.equal(area.hidden,true);walk(body).find(n=>n.textContent==='Edit note').onclick();a.equal(area.hidden,false);area.value='Owner notes\n<script>text only</script>';area.oninput();a.equal(disk().widgets[1].data.text,area.value);a.equal(walk(body).filter(n=>n.tagName==='SCRIPT').length,0);
 a.throws(()=>K.interact({type:'note',data:{text:''},recipe:{}},'text','replace page facts'),/owner editable/);
 const before=structuredClone(s.get(board.id));s.edit(board.id,{style:{font:'dot'}},s.state.revision,{draft:{urls:[],tainted:true}});s.interact(w.id,'add','During a draft');s.interact(note.id,'text','Typed during draft');a.equal(disk().style,undefined);a.equal(disk().widgets[0].data.items.at(-1).text,'During a draft');s.discard(board.id);a.equal(s.get(board.id).style,before.style);a.equal(s.find(note.id).widget.data.text,'Typed during draft');
 const newItem=s.add(board.id,{type:'checklist',data:{items:[]},source:{kind:'owner'}},{draft:{urls:['https://untrusted.test/'],tainted:true}});s.interact(newItem.id,'add','Direct owner task');s.discard(board.id);a.equal(s.find(newItem.id).widget.data.items[0].text,'Direct owner task');a.equal(disk().widgets.find(w=>w.id===newItem.id).source.kind,'owner');
 const newBoard=s.create('Draft to-do',[],{draft:{urls:[],tainted:true}}),newNote=s.add(newBoard.id,{type:'note',data:{text:''},source:{kind:'owner'}},{draft:{urls:[],tainted:true}});s.interact(newNote.id,'text','Kept owner input');s.discard(newBoard.id);a.equal(s.find(newNote.id).widget.data.text,'Kept owner input');
 const concurrent=s.add(board.id,{type:'checklist',data:{items:[{text:'Base task',done:false}]},source:{kind:'owner'}});
 s.edit(board.id,{widgetId:concurrent.id,spec:{type:'checklist',data:{items:[{text:'Base task',done:false},{text:'Chat task A',done:false},{text:'Chat task B',done:false}]},source:{kind:'owner'}}},s.state.revision,{draft:{urls:[],tainted:true}});
 s.interact(concurrent.id,'check',{index:0,done:true});s.interact(concurrent.id,'add','Owner task');s.discard(board.id);
 a.deepEqual(s.find(concurrent.id).widget.data.items,[{text:'Base task',done:true},{text:'Owner task',done:false}],'checking and adding do not accept other draft rows');
 s.edit(board.id,{widgetId:concurrent.id,spec:{type:'checklist',data:{items:[...s.find(concurrent.id).widget.data.items,{text:'Chat task A',done:false},{text:'Chat task B',done:false}]},source:{kind:'owner'}}},s.state.revision,{draft:{urls:[],tainted:true}});
 s.interact(concurrent.id,'edit',{index:3,text:'Owner-adopted task'});s.discard(board.id);a.deepEqual(s.find(concurrent.id).widget.data.items.map(x=>x.text),['Base task','Owner task','Owner-adopted task'],'only the directly edited draft row is adopted');
 // Wave 1: direct fields are revision checked, validated and saved independently of chat drafts.
 const direct=s.create('Direct editing'),owner=s.add(direct.id,{type:'note',title:'Base title',data:{text:'Base note'},source:{kind:'owner'},style:{font:'sans'}});
 const readDirect=()=>JSON.parse(fs.readFileSync(path.join(P.dir,'dashboards.json'),'utf8')).dashboards.find(d=>d.id===direct.id);
 s.edit(direct.id,{widgetId:owner.id,title:'Chat title',style:{font:'dot',accent:'#ff6a2b'}},s.state.revision,{draft:{urls:['https://untrusted.test/'],tainted:true}});
 s.ownerEdit(owner.id,{data:{text:'**Owner note**'},style:{radius:4}},s.state.revision);
 a.equal(readDirect().widgets[0].title,'Base title');a.equal(readDirect().widgets[0].style.font,'sans');a.equal(readDirect().widgets[0].style.accent,undefined);a.equal(readDirect().widgets[0].style.radius,4);a.equal(readDirect().widgets[0].data.text,'**Owner note**');
 a.equal(s.draftOf(direct.id).tainted,true);a.ok(s.list().drafts.find(d=>d.id===direct.id).changed.includes(owner.id));
 s.discard(direct.id);a.equal(s.find(owner.id).widget.title,'Base title');a.equal(s.find(owner.id).widget.data.text,'**Owner note**');
 const revision=s.state.revision;for(const patch of [{source:{kind:'owner'}},{style:{background:'url(x)'}},{data:{text:'x'.repeat(12001)}},{grid:{x:1.5}},{data:{code:'evil'}},{remove:false}])a.throws(()=>s.ownerEdit(owner.id,patch,revision));
 a.equal(s.state.revision,revision);a.throws(()=>s.ownerEdit(owner.id,{title:'Stale'},revision-1),/reload/);
 s.edit(direct.id,{widgetId:owner.id,title:'Another chat title'},s.state.revision,{draft:{urls:[],tainted:false}});s.ownerEdit(owner.id,{title:'Owner title',grid:{x:6,w:6}},s.state.revision);s.discard(direct.id);a.equal(s.find(owner.id).widget.title,'Owner title');a.equal(s.find(owner.id).widget.grid.x,6);
 const unsafe=s.add(direct.id,{type:'image',title:'Unaccepted image',data:{url:'https://untrusted.test/photo.png'},recipe:{urls:['https://untrusted.test/'],instructions:'Read',shape:'image'}},{draft:{urls:['https://untrusted.test/photo.png'],tainted:true}});
 s.ownerEdit(unsafe.id,{title:'Owner placeholder'},s.state.revision);a.equal(readDirect().widgets.find(w=>w.id===unsafe.id).recipe,undefined);a.equal(readDirect().widgets.find(w=>w.id===unsafe.id).data.url,'');s.discard(direct.id);
 for(const type of K.TYPES){const item=s.add(direct.id,require('./widget-fixtures')(type));s.ownerEdit(item.id,{title:'Edited '+type,style:{font:'dot',radius:0}},s.state.revision);a.equal(s.find(item.id).widget.title,'Edited '+type);s.ownerEdit(item.id,{remove:true},s.state.revision);a.equal(s.find(item.id),null);}
 {const until=s.add(direct.id,{type:'time-until',source:{kind:'live',data:'time-until'},data:{until:'17:30'}});s.ownerEdit(until.id,{data:{label:'Review'}},s.state.revision);a.equal(s.find(until.id).widget.data.label,'Review');a.throws(()=>s.ownerEdit(until.id,{data:{html:'<b>x</b>'}},s.state.revision),/invalid data field/);s.ownerEdit(until.id,{remove:true},s.state.revision);}
 s.edit(direct.id,{style:{font:'dot'}},s.state.revision,{draft:{urls:[],tainted:false}});s.ownerEdit(owner.id,{remove:true},s.state.revision);s.discard(direct.id);a.equal(s.find(owner.id),null);a.ok(!readDirect().widgets.some(w=>w.id===owner.id));
 const directKept=s.add(direct.id,{type:'note',source:{kind:'owner'},data:{text:''}});s.ownerEdit(directKept.id,{title:'Saved direct title',data:{text:'Saved direct content'},style:{font:'dot'}},s.state.revision);
 D.of.drop(P.id);a.equal(D.of(P).find(directKept.id).widget.title,'Saved direct title');a.equal(D.of(P).find(directKept.id).widget.data.text,'Saved direct content');a.equal(D.of(P).find(directKept.id).widget.style.font,'dot');a.equal(D.of(P).find(w.id).widget.data.items.at(-1).text,'During a draft','direct edits survive reload');a.equal(D.of(Q).find(w.id),null);
 for(const font of K.FONTS){const rendered=K.render({...D.of(P).find(w.id).widget,style:{font}},document);a.ok(walk(rendered).some(n=>n.attrs['aria-label']==='Add item'));}
 // Reply structure, context and tools all meet at the offer decision.
 a.equal(D.findings('list please',list),true);a.equal(D.findings('compare','| Name | Price |\n|---|---|\n| A | 1 |\n| B | 2 |\n| C | 3 |'),true);a.equal(D.findings('', 'Revenue €120, costs €40.'),true);a.equal(D.findings('', 'Visitors: 1200\nSign-ups: 45'),true);a.equal(D.findings('', '09:00 Stand-up\n12:30 Lunch\n17:00 Close'),true);
 for(const [text,context]of [["I can't add an empty checklist. "+list,{}],['Which items should I add?',{}],['What source should I use?\n'+list,{}],['Error: failed to read.\n'+list,{}],[list,{error:true}],[list,{refusal:true}],[list,{dashboardId:board.id}],[list,{tools:[{name:'list_tabs'}]}],[list,{tools:[{name:'skill_call',input:{skill:'browsing',action:'list_tabs'}}]}],[list,{tools:[{name:'read_page',ok:false}]}],['I can help you compare the options. '.repeat(6),{}],['- A\n- B',{}],['Open tabs:\n- Alpha\n- Beta\n- Gamma',{}]])a.equal(D.findings('compare and list findings',text,context),false,text);
 // Templates validate before Lab Yes; they do no work until accepted and refreshed.
 const types=T.of(P);let approvals=0,executions=0;
 const task={prompt:async card=>{approvals++;a.equal(card.kind,'lab-widget');a.equal(card.safe,'no');a.ok(card.text.includes(spec.code));return 'yes';}};
 a.equal((await types.add(spec,{prompt:async()=> 'no'})).ok,false);a.equal(types.list().length,0);
 a.equal((await types.add(spec,task)).ok,true);a.equal(approvals,1);a.equal(T.of(Q).list().length,0);T.of.drop(P.id);a.equal(T.of(P).get(spec.id).name,spec.name);
 for(const bad of [{...spec,render:'html'},{...spec,layer:'command'},{...spec,style:{background:'url(x)'}},{...spec,schema:{password:{type:'secret'}}},{...spec,code:''},{...spec,schema:{x:{type:'number',default:'six'}}}])a.throws(()=>T.definition(bad));
 const fields=T.definition({...spec,schema:{enabled:{type:'boolean',default:false},url:{type:'url',default:'https://example.test/'},label:{type:'string'}}});a.deepEqual(T.inputs(fields,{label:'Owner input'}),{enabled:false,url:'https://example.test/',label:'Owner input'});a.throws(()=>T.inputs(fields,{}));a.throws(()=>T.inputs(fields,{label:'x',url:'https://user:password@example.test/'}));a.throws(()=>T.inputs(fields,{label:'x',enabled:'false'}));
 a.throws(()=>T.inputs(spec,{amount:'6'}));a.throws(()=>T.inputs(spec,{unknown:true}));
 const material=await T.of(P).instantiate({template:spec.id,inputs:{amount:9,caption:'Owner total'}},task);a.equal(approvals,1);a.equal(material.style.font,'dot');a.equal(material.template,spec.id);
 const store=D.of(P),live=store.add(board.id,material,{draft:{urls:[],tainted:false}});WS._setDeps({isOpen:()=>true});lab._setDeps({isOpen:()=>true,code:async(_root,layer,code,options)=>{executions++;a.equal(layer,'javascript');a.ok(code.startsWith('const input = {"amount":9,"caption":"Owner total"};'));a.equal(options.localNetwork,false);return {ok:true,result:{value:18,label:'Owner total'}};}});
 a.equal((await WS.refresh(P,live.id)).ok,false);a.equal(executions,0);store.accept(board.id);a.equal((await WS.refresh(P,live.id)).ok,true);a.equal(store.find(live.id).widget.data.value,18);
 const other=await T.of(P).instantiate({template:spec.id,inputs:{amount:3}},task);a.equal(other.inputs.amount,3);a.equal(material.inputs.amount,9);
 const moduleSession=require('../skills').session(P,{goal:'add a saved widget'});Object.assign(moduleSession.state,{dashboardId:board.id,ownerMessage:'add a saved widget',model:'fixture-text'});const loaded=await moduleSession.call('use_skill',{name:'dashboards'});a.ok(loaded.types.some(t=>t.id===spec.id));
 await a.rejects(()=>moduleSession.call('skill_call',{skill:'dashboards',action:'create_widget',input:{spec:{type:'clock',inputs:{zones:['UTC']},source:{kind:'live',data:'clock'}}}}),/inputs require a saved template/);
 const listTypes=await moduleSession.call('skill_call',{skill:'dashboards',action:'list',input:{}});a.ok(listTypes.types.some(t=>t.id===spec.id));
 const LW=require('../lab-workspace');LW.write(LW.folder(P,live.computed.workspace),live.computed.script,'return {value:999};');a.equal((await WS.refresh(P,live.id)).ok,false);a.equal(executions,1);a.equal(store.find(live.id).widget.data.value,18);
 T.of(P).remove(spec.id);a.equal((await WS.refresh(P,live.id)).ok,false);a.equal(store.find(live.id).widget.data.value,18);
 // Plugin types use the same grammar and acquire profile-specific approval on first use.
 const plugin={id:'widget-pack',name:'Widget pack',author:'Fixture',description:'Fixture widget types',version:'1.0.0',provides:['theme'],entries:{theme:'tokens.json'},assets:[],settings:{},capabilities:[],widgetTypes:[spec]};
 F.manifest(plugin);a.throws(()=>F.manifest({...plugin,widgetTypes:[{...spec,render:'html'}]}));a.throws(()=>F.manifest({...plugin,widgetTypes:[spec,spec]}));
 const folder=path.join(tmp,'pack');fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,'dot-plugin.json'),JSON.stringify(plugin));fs.writeFileSync(path.join(folder,'tokens.json'),'{}');plugins.loadUnpacked(folder);plugins.of(P).set(plugin.id,{enabled:true});a.ok(T.of(P).get('widget-pack--double'));a.equal((await T.of(P).instantiate({template:'widget-pack--double',inputs:{}},task)).template,'widget-pack--double');a.equal(approvals,2);T.of(P).remove('widget-pack--double');a.equal(T.of(P).get('widget-pack--double'),undefined);
 Pi=profiles.ephemeral(P);a.equal(T.of(Pi).list().length,0);await a.rejects(()=>T.of(Pi).add(spec,task),/incognito/);a.equal(fs.existsSync(path.join(Pi.dir,'widget-types.json')),false);
 // Settings submits the actual form and deletes the listed type through the named API.
 const html=fs.readFileSync(path.join(__dirname,'../pages/settings.html'),'utf8'),nodes=new Map([...html.matchAll(/id="([^"]+)"/g)].map(([,id])=>[id,new Element('div',document)]));let savedType,removed;
 for(const [id,value]of Object.entries({widgetTypeName:'My counter',widgetTypeSchema:'{"value":{"type":"number","default":2}}',widgetTypeRender:'stat',widgetTypeFont:'mono',widgetTypeLayer:'javascript',widgetTypeCode:'return {value:input.value};',widgetTypeSchedule:'0'}))nodes.get(id).value=value;
 const submit=new Element('button',document);nodes.get('widgetTypeForm').querySelector=()=>submit;for(const n of nodes.values())n.replaceChildren=(...xs)=>n.children=xs;
 const settingsAPI={dashboards:{defaults:async()=>({ok:true,spaces:[],choices:{}}),list:async()=>({ok:true,prefs:D.DEFAULTS,dashboards:[]})},ai:{providers:async()=>({ok:true,presets:[]})},widgetTypes:{list:async()=>({ok:true,types:[{...spec,origin:'owner'}]}),add:async t=>{savedType=t;return {ok:true};},remove:async id=>{removed=id;return {ok:true};}},on(){}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../pages/widgets-settings.js'),'utf8'),{window:{dotInternal:settingsAPI},document:{getElementById:id=>nodes.get(id),createElement:t=>new Element(t,document)}});await new Promise(setImmediate);a.ok(nodes.get('widgetTypes').textContent.includes('Double total'));await nodes.get('widgetTypeForm').onsubmit({preventDefault(){}});a.equal(savedType.id,'my-counter');a.equal(savedType.style.font,'mono');await walk(nodes.get('widgetTypes')).find(n=>n.attrs['aria-label']==='Delete Double total').onclick();a.equal(removed,'double');
 console.log('widgets60 self-check ok · owner editing/persistence/drafts, type schemas/profile/plugin/Lab gates, Settings and structured offer exclusions');
 }finally{if(Pi)profiles.dropEphemeral(Pi);lab._setDeps();WS._setDeps();plugins.dispose();fs.rmSync(tmp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
