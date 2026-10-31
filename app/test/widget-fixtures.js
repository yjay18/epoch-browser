// Throwaway provider data for renderer coverage; every fixture declares a backing.
'use strict';
const K=require('../widget-kit');
module.exports=function fixture(type,url='https://example.test/') {
 const data=K.defaults(type);
 if(type==='focus')return {type,data,source:{kind:'focus'}};
 if(['habit','capture'].includes(type))return {type,data,source:{kind:'owner'}};
 if(['clock','timer','countdown','time-until','weather'].includes(type))return {type,data,source:{kind:'live',data:type}};
 if(type==='note')return {type,data:{text:'<img src=x onerror="window.bad=1">'},source:{kind:'owner'}};
 if(type==='checklist')return {type,data:{items:[{text:'Fixture task',done:false}]},source:{kind:'owner'}};
 if(type==='watch')return {type,data,watch:{url,space:'home',locator:{css:'#fixture',tag:'span',attrs:{id:'fixture'},anchor:'Fixture',pattern:{kind:'text',prefix:'',suffix:''}},interval:30,paused:true,alert:{kind:'change'}}};
 return {type,data,recipe:{urls:[url],instructions:'Read fixture data',shape:'Kit '+type+' data'},runtime:{status:'idle',hasValue:true,checkedAt:Date.now()}};
};
