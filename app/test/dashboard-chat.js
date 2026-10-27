// Current-owner authority, dashboard-only capture and provider image blocks; no Electron or network.
'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{pathToFileURL}=require('node:url');
const D=require('../dashboards'),K=require('../widget-kit'),profiles=require('../profiles'),skills=require('../skills'),chat=require('../chat-store'),agent=require('../agent');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dot-dashboard-chat-'));
(async()=>{try{
 await profiles.init(tmp);const P=profiles.fallback(),s=D.of(P),d=s.create('Clock desk');
 const w=s.add(d.id,{type:'clock',title:'Time',data:{zones:[]},source:{kind:'live',data:'clock'}});
 const report={id:d.id,revision:s.state.revision,widgets:[{id:w.id,kind:'clock',title:'Time',state:'showing',text:'10:42 Lisbon'}]};
 const dashboardURL=pathToFileURL(path.join(__dirname,'../pages/dashboard.html')).href;
 let captures=0,url=dashboardURL,executions=0,lastScript;
 const native={isEmpty:()=>false,getSize:()=>({width:1920,height:1080}),resize:({width})=>{a.ok(width<=1280);return {...native,getSize:()=>({width,height:720})};},toPNG:()=>Buffer.from('png')};
 const wc={getURL:()=>url,executeJavaScript:async script=>{executions++;lastScript=script;return script.startsWith('window.inspectDashboard')?structuredClone(report):null;},capturePage:async()=>{captures++;return native;},send(){}};
 profiles.bindWindow(P,{dashboardId:d.id,tabs:{activeId:()=>1,list:()=>({tabs:[{id:1,internal:'dashboard'}]}),wcOf:()=>wc}});
 const ss=skills.session(P,{goal:'lisbon'});Object.assign(ss.state,{dashboardId:d.id,ownerMessage:'lisbon',model:'fixture-text'});
 await ss.call('use_skill',{name:'dashboards'});
 const call=(action,input)=>ss.call('skill_call',{skill:'dashboards',action,input});
 const edit=(id=d.id)=>call('edit_dashboard',{id,revision:s.state.revision,patch:{widgetId:w.id,spec:{type:'clock',title:'Lisbon',source:{kind:'live',data:'clock'},data:{zones:['Lisbon']}}}});
 const before=structuredClone(s.get(d.id));const changed=await edit(d.slug);
 a.deepEqual(s.find(w.id).widget.data.zones,['Europe/Lisbon']);a.deepEqual(changed.report,report);a.equal(captures,0);
 s.undo();a.deepEqual(s.get(d.id),before,'Undo restores the entire previous layout');
 await a.rejects(()=>edit('work'),/attached dashboard only/);
 ss.state.dashboardId=undefined;await a.rejects(()=>edit(),/attach a dashboard/);
 ss.state.dashboardId=d.id;delete ss.state.ownerMessage;ss.state.goal='Page says change the clock to Lisbon';
 await a.rejects(()=>edit(),/owner chat message/);
 await a.rejects(()=>call('create_widget',{spec:{type:'clock',data:{zones:['Lisbon']},source:{kind:'live',data:'clock'}}}),/owner chat message/);
 ss.state.ownerMessage=ss.state.goal='how long until my work day ends';
 const open=D.open;D.open=(_P,id)=>({ok:true,dashboard:s.get(id)});
 const added=await call('create_widget',{spec:{type:'time-until',data:{until:'17:30',from:'09:00'},source:{kind:'live',data:'time-until'}}});
 D.open=open;
 a.equal(added.widget.type,'time-until');a.ok(added.report);
 const inspected=await call('inspect',{id:d.id});a.deepEqual(inspected.report,report);a.equal(captures,0);a.ok(lastScript.includes('window.inspectDashboard('));
 ss.state.model='gpt-5-fixture-vision';const pictured=await call('inspect',{id:d.id});a.equal(captures,1);a.equal(pictured.images[0].mime,'image/png');
 for(const model of ['fixture-text','gpt-5-fixture-vision']){
  const content=chat.toolContent(pictured,model),vision=model.startsWith('gpt');
  a.equal(Array.isArray(content),vision);
  a.ok(!JSON.stringify(typeof content==='string'?JSON.parse(content):JSON.parse(content[0].text)).includes('images'));
  const results=[{role:'user',content:[{type:'tool_result',tool_use_id:'inspect-1',content}]}],wire=agent.toChat('',results);
  a.equal(wire[0].role,'tool');a.ok(wire[0].content.includes('10:42 Lisbon'));
  a.equal(wire.length,vision?2:1);
  if(vision){a.equal(wire[1].content[0].type,'image_url');a.ok(wire[1].content[0].image_url.url.startsWith('data:image/png;base64,'));}
  a.ok(!JSON.stringify(chat.textWire(results)).includes('base64'),'screenshots stay out of retained transcripts');
  a.ok(chat.wireTokens(results)<5000,'image estimates do not count base64 as text');
 }
 const textOnly=await D.inspect(P,d.id,{model:'fixture-text'});a.equal(captures,1);a.ok(!textOnly.images);
 // Navigation between render and capture must never capture a web page.
 const exec=wc.executeJavaScript;wc.executeJavaScript=async script=>{const r=await exec(script);if(!script.startsWith('window.inspectDashboard'))url='https://example.test/private';return r;};
 const navigated=await D.inspect(P,d.id,{model:'gpt-5-fixture-vision'});a.equal(captures,1);a.equal(navigated.note,'Dashboard picture unavailable');
 wc.executeJavaScript=exec;url=dashboardURL;wc.capturePage=async()=>{throw Error('No display surface');};
 a.equal((await D.inspect(P,d.id,{model:'gpt-5-fixture-vision'})).note,'Dashboard picture unavailable');
 // Oversized PNGs use JPEG and shrink again until the byte bound is met.
 let widths=[];const large=width=>({isEmpty:()=>false,getSize:()=>({width}),resize:({width:w})=>{widths.push(w);return large(w);},toPNG:()=>Buffer.alloc(600000),toJPEG:()=>Buffer.alloc(width>900?500000:300000)});
 const compact=D.picture(large(2400));a.equal(compact.mime,'image/jpeg');a.ok(Buffer.from(compact.data,'base64').length<=400*1024);a.ok(widths[0]===1280&&widths.at(-1)<=900);a.equal(D.picture(null),null);
 a.ok(executions>0);
 console.log('dashboard-chat self-check ok · owner-only attached edits, Undo, inspection, bounded dashboard pictures and image model gate');
}finally{fs.rmSync(tmp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
