// Only the trusted local dashboard receives this named API. Web/plugin views have no preload.
const {contextBridge,ipcRenderer}=require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if(trustedPage === 'pages/dashboard.html'){
 const call=(ch,p={})=>ipcRenderer.invoke(ch,p);
 contextBridge.exposeInMainWorld('epochDashboard',{
  makeArt:()=>call('image:open-art'),
  local:(id,action,value)=>call('local-widget:interact',{id,action,value}),
  current:filters=>call('dashboards:current',{filters}),chat:(id,kind)=>call('dashboard:chat',{id,kind}),accept:id=>call('dashboards:accept',{id}),discard:id=>call('dashboards:discard',{id}),open:id=>call('dashboards:open',{id}),create:name=>call('dashboards:new',{name}),
  layout:(id,change,revision)=>call('dashboards:layout',{id,change,revision}),gallery:type=>call('dashboards:gallery',{type}),retry:id=>call('dashboards:refresh',{id}),defaults:()=>call('dashboards:defaults'),setDefault:(space,id)=>call('dashboards:default',{space,id}),undo:()=>call('dashboards:undo'),
  edit:(id,patch,revision)=>call('widget:edit',{id,patch,revision}),plugins:()=>call('plugins:list'),link:(url,video)=>call('dashboard:link',{url,video}),interact:(id,action,value)=>call('widget:interact',{id,action,value}),
  refresh:id=>call('widget:refresh',{id}),estimate:id=>call('widget:estimate',{id}),generate:request=>call('widget:generate',{request}),configure:(id,patch)=>call('widget:configure',{id,patch}),
  pick:id=>call('watch:pick',{id}),refind:id=>call('watch:refind',{id}),confirm:(id,yes)=>call('watch:confirm',{id,yes}),
  widgetAction:(id,action,revision,extra={})=>call('widget:action',{id,action,revision,...extra}),
  on:(event,cb)=>{if(event!=='dashboards:update')throw Error('unknown event');const h=(_,v)=>cb(v);ipcRenderer.on(event,h);return()=>ipcRenderer.removeListener(event,h);}
 });
}

// Wave 5 media bridge: fixed channels only; main validates the exact sender and every payload.
if ((trustedPage?.startsWith('shell/') || ['pages/settings.html', 'pages/chat.html', 'pages/dashboard.html'].includes(trustedPage))) {
  contextBridge.exposeInMainWorld('epochMedia', {
    capabilities: () => ipcRenderer.invoke('media:capabilities', {}),
    transcribe: value => ipcRenderer.invoke('media:transcribe', value),
    speak: value => ipcRenderer.invoke('media:speak', value),
    see: value => ipcRenderer.invoke('media:see', value),
    generateImage: value => ipcRenderer.invoke('media:generate-image', value),
    editImage: value => ipcRenderer.invoke('media:edit-image', value),
    armMic: confirmationToken => ipcRenderer.invoke('media:arm-mic', { confirmationToken }),
    confirm: operation => ipcRenderer.invoke('media:confirm', { operation }),
    stop: () => ipcRenderer.invoke('media:stop', {})
  });
}
