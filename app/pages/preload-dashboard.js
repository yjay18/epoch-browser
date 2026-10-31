// Only the trusted local dashboard receives this named API. Web/plugin views have no preload.
const {contextBridge,ipcRenderer}=require('electron');
if(location.protocol==='file:'&&/\/pages\/dashboard\.html$/.test(location.pathname)){
 const call=(ch,p={})=>ipcRenderer.invoke(ch,p);
 contextBridge.exposeInMainWorld('dotDashboard',{
  local:(id,action,value)=>call('local-widget:interact',{id,action,value}),
  current:()=>call('dashboards:current'),chat:id=>call('dashboard:chat',{id}),accept:id=>call('dashboards:accept',{id}),discard:id=>call('dashboards:discard',{id}),open:id=>call('dashboards:open',{id}),create:name=>call('dashboards:new',{name}),
  edit:(id,patch,revision)=>call('widget:edit',{id,patch,revision}),plugins:()=>call('plugins:list'),link:url=>call('dashboard:link',{url}),interact:(id,action,value)=>call('widget:interact',{id,action,value}),
  refresh:id=>call('widget:refresh',{id}),estimate:id=>call('widget:estimate',{id}),generate:request=>call('widget:generate',{request}),configure:(id,patch)=>call('widget:configure',{id,patch}),
  pick:id=>call('watch:pick',{id}),refind:id=>call('watch:refind',{id}),confirm:(id,yes)=>call('watch:confirm',{id,yes}),
  on:(event,cb)=>{if(event!=='dashboards:update')throw Error('unknown event');const h=(_,v)=>cb(v);ipcRenderer.on(event,h);return()=>ipcRenderer.removeListener(event,h);}
 });
}
