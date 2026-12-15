'use strict';
(() => {
 const api=window.epochInternal,input=document.getElementById('siteTimeOn');if(!api||!input)return;
 const render=r=>{if(r.ok)input.checked=r.settings.siteTime.enabled;};
 api.settings.get().then(render);api.on('settings:changed',({key,value})=>{if(key==='siteTime')input.checked=value.enabled;});
 input.onchange=async()=>{const r=await api.settings.set('siteTime',{enabled:input.checked,offered:true});if(!r.ok)input.checked=!input.checked;};
})();
