// Saved kit templates. Code is approved in Lab and executed there, never in the dashboard renderer.
'use strict';
const K=require('./widget-kit'),crypto=require('node:crypto'),path=require('node:path'),profiles=require('./profiles'),{readJson,writePrivate}=require('./store');
const clone=v=>JSON.parse(JSON.stringify(v));
function definition(t,{nativeOwner=false}={}){
  if(t?.native!==undefined){if(!nativeOwner)K.bad('save this type from a widget menu');return require('./widget-editor').typeDefinition(t);}
  if(!K.plain(t)||Object.keys(t).some(k=>!['id','name','schema','render','style','code','layer','schedule'].includes(k)))K.bad('invalid widget type fields');
  if(typeof t.id!=='string'||(!/^[a-z][a-z0-9-]{0,47}$/.test(t.id)||t.id.includes('--')))K.bad('widget type id must be a lower-case slug');
  if(!['stat','chart','table','list'].includes(t.render))K.bad('render must be stat, chart, table or list');
  if(!['javascript','python'].includes(t.layer))K.bad('widget types use JavaScript or Python in Lab');
  if(!K.plain(t.schema)||Object.keys(t.schema).length>24)K.bad('at most 24 input fields');
  const schema={};for(const [key,f]of Object.entries(t.schema)){
    if(!/^[a-z][a-zA-Z0-9]{0,31}$/.test(key)||['constructor','prototype'].includes(key)||!K.plain(f)||Object.keys(f).some(k=>!['type','default'].includes(k))||!['string','number','boolean','url'].includes(f.type))K.bad('invalid input field');
    schema[key]={type:f.type,...(Object.hasOwn(f,'default')?{default:field(f.type,f.default)}:{})};
  }
  const code=K.str(t.code,60000);if(!code.trim())K.bad('write a render script');const name=K.str(t.name,80).trim();if(!name)K.bad('name the widget type');
  return {id:t.id,name,schema,render:t.render,style:K.style(t.style),code,layer:t.layer,schedule:K.interval(t.schedule??0)};
}
function field(type,value){if(type==='number')return K.number(value);if(type==='boolean'){if(typeof value!=='boolean')K.bad('expected boolean');return value;}return type==='url'?K.url(value):K.str(value,4000);}
function inputs(t,values={}){if(!K.plain(values)||Object.keys(values).some(k=>!Object.hasOwn(t.schema,k)))K.bad('unknown widget input');return Object.fromEntries(Object.entries(t.schema).map(([key,f])=>[key,field(f.type,Object.hasOwn(values,key)?values[key]:f.default)]));}
const hash=t=>crypto.createHash('sha256').update(JSON.stringify(t)).digest('hex');
const workspace=id=>'widget-'+crypto.createHash('sha256').update(id).digest('hex').slice(0,24);
function create(c){const file=path.join(c.userData,'widget-types.json'),raw=c.profile.incognito?null:readJson(file);let state={types:[],approved:{},hidden:[]};
  if(raw){if(raw.v!==1||!K.plain(raw.approved))K.bad('invalid widget type store');state={types:K.array(raw.types,80).map(t=>definition(t,{nativeOwner:true})),approved:raw.approved,hidden:K.array(raw.hidden||[],100).map(x=>K.str(x,120))};}
  function emit(){c.sendTo?.('settings','dashboards:update',{});c.sendTo?.('dashboard','dashboards:update',{});}
  function save(){if(!c.profile.incognito)writePrivate(file,JSON.stringify({v:1,...state}));emit();}
  function list(){if(c.profile.incognito)return [];const rows=state.types.map(t=>({...clone(t),origin:'owner'}));for(const p of require('./plugins').of(c.profile).list())if(p.enabled&&!p.pending)for(const t of p.widgetTypes||[]){const id=p.id+'--'+t.id;if(!state.hidden.includes(id))rows.push({...definition(t),id,origin:p.name});}return rows;}
  const get=id=>list().find(t=>t.id===id);
  async function approve(t,task){const {origin,...body}=t,digest=hash(body);if(state.approved[t.id]===digest)return true;
    if(!await require('./lab').approveWidgetType(c.profile,t,task))return false;
    if(task?.signal?.aborted)K.bad('stopped');state.approved[t.id]=digest;return true;
  }
  return {list,get,
    async add(spec,task,{nativeOwner=false}={}){if(c.profile.incognito)K.bad('Widget types are unavailable in incognito');const t=definition(spec,{nativeOwner});if(t.native&&!nativeOwner)K.bad('save this type from a widget menu');if(get(t.id))K.bad('that widget type already exists');if(state.types.length>=80)K.bad('at most 80 widget types');if(!t.native&&!await approve(t,task))return {ok:false,error:'cancelled'};if(get(t.id))K.bad('that widget type already exists');state.types.push(t);save();return {ok:true,type:t};},
    remove(id){K.str(id,120);if(!get(id))K.bad('widget type not found');const own=state.types.some(t=>t.id===id);if(!own&&!state.hidden.includes(id)){if(state.hidden.length>=100)K.bad('at most 100 hidden plugin types');state.hidden.push(id);}state.types=state.types.filter(t=>t.id!==id);delete state.approved[id];save();return {ok:true};},
    async instantiate(spec,task){if(c.profile.incognito)K.bad('Widget types are unavailable in incognito');const t=get(K.str(spec.template,120));if(!t)K.bad('widget type not found');if(t.native){if(spec.inputs&&Object.keys(spec.inputs).length)K.bad('this type has no inputs');return {...clone(t.native),title:spec.title||t.name,grid:spec.grid,style:spec.style===undefined?clone(t.native.style||{}):K.style(spec.style,t.native.style),template:t.id,inputs:{}};}const values=inputs(t,spec.inputs);if(!await approve(t,task))K.bad('Lab widget type approval declined');
      // A plugin can change while its approval card is open. Never approve different bytes.
      if(hash(get(t.id))!==hash(t))K.bad('widget type changed; try again');
      const W=require('./lab-workspace'),root=W.folder(c.profile,workspace(t.id)),script=t.layer==='javascript'?'render.js':'render.py';W.write(root,script,t.code);save();
      return {type:t.render,title:spec.title||t.name,grid:spec.grid,style:spec.style===undefined?clone(t.style):K.style(spec.style,t.style),data:K.defaults(t.render),template:t.id,inputs:values,computed:{workspace:workspace(t.id),script,layer:t.layer,digest:crypto.createHash('sha256').update(t.code).digest('hex')},schedule:t.schedule};
    },
    validate(w){const t=get(w.template);if(!t)K.bad('Widget type deleted');const {origin,...body}=t;if(state.approved[t.id]!==hash(body)||w.computed.workspace!==workspace(t.id)||w.type!==t.render||w.computed.script!==(t.layer==='javascript'?'render.js':'render.py')||w.computed.layer!==t.layer||w.computed.digest!==crypto.createHash('sha256').update(t.code).digest('hex'))K.bad('Widget type changed. Approve it again in Lab.');return inputs(t,w.inputs);}
  };
}
const of=profiles.scoped(create);
function register(c){c.handle('widget-types:list',(_,{profile})=>({ok:true,types:of(profile).list()}),['settings','dashboard']);c.handle('widget-types:add',({type},{profile})=>of(profile).add(type),['settings']);c.handle('widget-types:delete',({id},{profile})=>of(profile).remove(id),['settings']);}
module.exports={definition,inputs,of,create,register,workspace};
