// Visual templates are separate from saved widget-type ids and default at render time.
(function(root){'use strict';
 const TYPES={carousel:['Poster','Shelf','Timeline'],table:['Clean','Compact'],list:['Headlines','Cards'],feed:['Headlines','Cards'],stat:['Big number'],clock:['Digits'],timer:['Digits'],countdown:['Digits'],note:['Paper'],checklist:['Paper']};
 // Named designs restyle any widget type through card tokens; plain is the default and is never stored.
 const DESIGNS=['plain','glass','paper','mono','outline','poster'];
 const names=type=>TYPES[type]||[];
 function template(type,value){if(!names(type).includes(value))throw Object.assign(new Error('templates: '+names(type).join(', ')),{code:'bad-input'});return value;}
 const selected=w=>names(w.display||w.type).includes(w.design?.template)?w.design.template:names(w.display||w.type)[0]||'Default';
 const initials=title=>String(title).trim().split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]||'').join('').toUpperCase();
 const api={TYPES,DESIGNS,names,template,selected,initials};if(typeof module!=='undefined')module.exports=api;else root.EpochWidgetTemplates=api;
})(typeof globalThis!=='undefined'?globalThis:this);
