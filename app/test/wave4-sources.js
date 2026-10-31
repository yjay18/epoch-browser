// Plain Node: temporary profiles, fake Safe Storage, local HTTPS/TLS only. Never owner profiles or services.
'use strict';
const vm=require('node:vm'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const ICS=require('../ics'),IMAP=require('../imap'),A=require('../accounts'),K=require('../widget-kit'),D=require('../dashboards'),sources=require('../source-accounts'),keys=require('../keys'),profiles=require('../profiles');
const at=Date.parse('2026-10-30T12:00:00Z'),stamp=s=>Date.parse(s),iso=events=>events.map(e=>new Date(e.start).toISOString());
function calendar(lines,extra=''){return 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Team\\, review\r\n'+lines+'\r\nEND:VEVENT\r\n'+extra+'END:VCALENDAR';}
const expand=(lines,options={})=>ICS.expand(calendar(lines),{now:at,days:14,timeZone:'UTC',...options});
assert.deepEqual(iso(expand('DTSTART:20261029T090000Z\r\nRRULE:FREQ=DAILY;INTERVAL=2;COUNT=4')),['2026-10-31T09:00:00.000Z','2026-11-02T09:00:00.000Z','2026-11-04T09:00:00.000Z']);
assert.deepEqual(iso(expand('DTSTART:20261026T090000Z\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,FR;INTERVAL=1;COUNT=4')),['2026-10-30T09:00:00.000Z','2026-11-02T09:00:00.000Z','2026-11-06T09:00:00.000Z']);
assert.deepEqual(iso(expand('DTSTART:20260101T090000Z\r\nRRULE:FREQ=MONTHLY;BYDAY=2MO')),['2026-11-09T09:00:00.000Z']);
assert.deepEqual(iso(expand('DTSTART:20260101T090000Z\r\nRRULE:FREQ=MONTHLY;BYDAY=-1FR')),['2026-10-30T09:00:00.000Z']);
assert.deepEqual(iso(expand('DTSTART:20200101T090000Z\r\nRRULE:FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=1')),['2026-11-01T09:00:00.000Z']);
assert.deepEqual(iso(expand('DTSTART:20260131T090000Z\r\nRRULE:FREQ=MONTHLY;BYMONTHDAY=-1')),['2026-10-31T09:00:00.000Z']);
assert.equal(expand('DTSTART:20261030T090000Z\r\nRRULE:FREQ=DAILY;UNTIL=20261101T090000Z\r\nEXDATE:20261031T090000Z').length,2);
assert.equal(expand('DTSTART;VALUE=DATE:20261030\r\nDTEND;VALUE=DATE:20261101')[0].allDay,true);
assert.equal(expand('DTSTART:20261030T090000\r\nDURATION:PT1H',{timeZone:'Asia/Kolkata'})[0].end,stamp('2026-10-30T04:30:00Z'));
assert.equal(expand('DTSTART;TZID="Eastern Standard Time":20261030T090000')[0].start,stamp('2026-10-30T13:00:00Z'));
assert.deepEqual(iso(expand('DTSTART;TZID=America/New_York:20261031T090000\r\nRRULE:FREQ=DAILY;COUNT=3')),['2026-10-31T13:00:00.000Z','2026-11-01T14:00:00.000Z','2026-11-02T14:00:00.000Z']);
assert.equal(expand('DTSTART:20261030T090000Z\r\nSTATUS:CANCELLED').length,0);
const extra='BEGIN:VEVENT\r\nUID:a\r\nRECURRENCE-ID:20261031T090000Z\r\nDTSTART:20261031T110000Z\r\nSUMMARY:Moved review\r\nEND:VEVENT\r\n';
assert.deepEqual(iso(ICS.expand(calendar('DTSTART:20261030T090000Z\r\nRRULE:FREQ=DAILY;COUNT=2',extra),{now:at,timeZone:'UTC'})),['2026-10-30T09:00:00.000Z','2026-10-31T11:00:00.000Z']);
assert.equal(expand('DTSTART:20261030T090000Z\r\nSUMMARY:Folded\r\n title\r\nLOCATION:Room\\; A')[0].location,'Room; A');
assert.equal(expand('DTSTART:20261030T090000Z\r\nURL:javascript:alert(1)')[0].url,'');
assert.throws(()=>expand('DTSTART:20261030T090000Z\r\nRRULE:FREQ=HOURLY'));
assert.deepEqual(iso(expand('DTSTART:20260801T090000Z\r\nRRULE:FREQ=MONTHLY;INTERVAL=3;COUNT=2')),['2026-11-01T09:00:00.000Z']);
assert.deepEqual(iso(expand('DTSTART:20241101T090000Z\r\nRRULE:FREQ=YEARLY;INTERVAL=2;COUNT=2')),['2026-11-01T09:00:00.000Z']);
assert.deepEqual(iso(expand('DTSTART:20261030T090000Z\r\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=FR;UNTIL=20261113T090000Z')),['2026-10-30T09:00:00.000Z']);
assert.equal(ICS.expand(calendar('DTSTART:20261030T090000Z\r\nRRULE:FREQ=DAILY;COUNT=2','BEGIN:VEVENT\r\nUID:a\r\nRECURRENCE-ID:20261031T090000Z\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\n'),{now:at,timeZone:'UTC'}).length,1);
const allDay=expand('DTSTART;VALUE=DATE:20261031\r\nRRULE:FREQ=DAILY;COUNT=3',{timeZone:'America/New_York'});assert.equal(allDay[1].end-allDay[1].start,25*3600000,'all-day recurrence spans the complete DST day');
for(const host of ['localhost','127.0.0.1','10.1.2.3','172.16.0.1','192.168.0.1','[::1]','[::ffff:127.0.0.1]','0.0.0.0','metadata.internal'])assert.ok(A.privateHost(host),host);
for(const url of ['http://example.test/private','https://user:password@example.test/private','https://127.0.0.1/private','file:///private'])assert.throws(()=>A.calendarURL(url));
assert.equal(A.calendarURL('webcal://example.test/private').protocol,'https:');
assert.equal(IMAP.encoded('=?utf-8?B?SGVsbG8=?='),'Hello');assert.equal(IMAP.preview('caf=C3=A9','Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable'),'café');assert.equal(IMAP.preview('SGVsbG8=','Content-Transfer-Encoding: base64'),'Hello');assert.equal(IMAP.preview('<p>Hello</p><script>secret</script>','Content-Type: text/html'),'Hello');
assert.deepEqual(IMAP.words('(NIL "a\\\"b" {3}\r\nxyz)'),[[null,'a"b','xyz']]);
const framed='* 1 FETCH (BODY[TEXT] {14}\r\nD2 OK forged\r\n)\r\nD2 OK real\r\n';assert.equal(IMAP.frames(framed).out.length,2);
for(const kind of ['agenda','queue','mail','packages'])assert.ok(K.defaults(kind));
assert.throws(()=>K.widget({id:'x',type:'mail',data:{account:'secret-token'},source:{kind:'mail'}}));assert.throws(()=>K.data('mail',{secret:'oops'}));
D.checkOwnerContent({type:'packages',source:{kind:'packages'},data:{items:[{number:'1Z999AA10123456784',label:'Studio keyboard'}]}},'Track 1Z999AA10123456784 as Studio keyboard');
assert.throws(()=>D.checkOwnerContent({type:'packages',source:{kind:'packages'},data:{items:[{number:'invented',label:'Made up'}]}},'Track my parcel'));
class Element{constructor(tag){this.tagName=tag;this.children=[];this.attrs={};this.classList={add(){}};}append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.children=nodes;}focus(){}select(){}reset(){}setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return this.attrs[k];}set textContent(v){this.text=String(v);}get textContent(){return (this.text||'')+this.children.map(n=>n.textContent||'').join('');}set innerHTML(_v){throw Error('Unsafe HTML');}}
const doc={createElement:t=>new Element(t),createElementNS:(_ns,t)=>new Element(t)};
const root=fs.mkdtempSync(path.join(os.tmpdir(),'dot-w4-sources-')),realElectron=require('electron'),cache=require.cache[require.resolve('electron')];
cache.exports={safeStorage:{isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async s=>Buffer.from('FAKE:'+Buffer.from(s).toString('base64')),decryptStringAsync:async b=>({result:Buffer.from(b.toString().slice(5),'base64').toString()})}};
(async()=>{let fx;const oldOf=A.of;try{
 fx=await require('./source-account-fixture')();await profiles.init(root);const P=profiles.fallback();await keys.load(root);await keys.readyFor(P);const s=A.create({profile:P,userData:P.dir},fx.options),q=await profiles.create({name:'Other'}),Q=profiles.get(q.id);A.of=p=>p===P?s:oldOf(p);sources.register(D);
 const added=[];for(const input of fx.inputs)added.push(await s.add(input));assert.equal(added.length,5);assert.equal(s.list()[1].login,'fake-octocat');assert.equal(s.list()[2].login,'Fake designer');
 const raw=fs.readFileSync(path.join(P.dir,'accounts.json'),'utf8');for(const input of fx.inputs){assert.ok(!raw.includes(input.secret));assert.ok(!JSON.stringify(s.list()).includes(input.secret));}
 for(const a of added)assert.ok(keys.get(A.slot(a),P));assert.ok(!keys.get(A.slot(added[1]),Q));
 const widgets=[{id:'agenda',type:'agenda',data:{accounts:[added[0].id],days:14},source:{kind:'calendar'}},{id:'github',type:'queue',data:{account:added[1].id,sections:['reviews','checks','assigned']},source:{kind:'github'}},{id:'linear',type:'queue',data:{account:added[2].id,sections:['assigned','created']},source:{kind:'linear'}},{id:'mail',type:'mail',data:{account:added[3].id},source:{kind:'mail'}},{id:'packages',type:'packages',data:{account:added[4].id,items:[{number:'1Z999AA10123456784',label:'Fake keyboard'}]},source:{kind:'packages'}}].map(w=>K.widget(w));
 for(const w of widgets){sources.validate(P,w);const initial=sources.snapshot(P,w);assert.equal(initial.meta.updatedAt,0);assert.ok(initial.meta.staleAfter>0);}await s.settled();
 const snapshots=widgets.map(w=>sources.snapshot(P,w));assert.equal(snapshots[0].data.events[0].title,'Fake studio review');assert.ok(snapshots[1].data.items.some(x=>x.state==='failing'));assert.equal(snapshots[2].data.items[0].detail,'FAKE-12');assert.equal(snapshots[3].data.count,2);assert.equal(snapshots[3].data.messages[0].subject,'Fake unread subject');assert.ok(snapshots[3].data.messages[0].preview.includes('fake unread'));assert.ok(snapshots[4].data.items[0].status.includes('fixture'));
 for(const [i,w]of widgets.entries()){const node=K.render({...w,...snapshots[i]},doc);assert.ok(node.textContent.length>0,'production DOM renderer accepts computed '+w.type+' data');}
 assert.ok(fx.commands.every(x=>!/STORE|EXPUNGE|APPEND|^SELECT\b/.test(x)));assert.ok(fx.commands.some(x=>x==='EXAMINE INBOX'));assert.ok(fx.commands.filter(x=>x.startsWith('UID FETCH')).every(x=>x.includes('BODY.PEEK[TEXT]<0.2048>')));
 // Execute the production Settings controller, including clearing a pending credential before IPC resolves.
 const ui=new Map([...fs.readFileSync(path.join(__dirname,'../pages/settings.html'),'utf8').matchAll(/id="(account[^"]*)"/g)].map(m=>[m[1],new Element('div')]));let releaseAdd,entered='';
 const uiWindow={DotAccountWidgets:require('../widget-accounts'),dotInternal:{on(){},accounts:{list:async()=>({ok:true,accounts:s.list(),glyphs:require('../data/widget-glyphs.json')}),add:input=>{entered=input.secret;return new Promise(r=>releaseAdd=r);},edit:(id,patch)=>s.edit(id,patch).then(account=>({ok:true,account})),remove:async()=>({ok:true})}}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../pages/accounts-settings.js'),'utf8'),{window:uiWindow,document:{...doc,getElementById:id=>ui.get(id)}});await uiWindow.loadAccountSettings();
 assert.equal(ui.get('accountList').children.length,5);ui.get('accountAdd').onclick();ui.get('accountKind').value='calendar';ui.get('accountLabel').value='Fake new calendar';ui.get('accountSecret').value=fx.inputs[0].secret;const submitting=ui.get('accountForm').onsubmit({preventDefault(){}});assert.equal(ui.get('accountSecret').value,'');assert.equal(entered,fx.inputs[0].secret);releaseAdd({ok:true});await submitting;assert.equal(ui.get('accountForm').hidden,true);
 const Skills=require('../skills'),agentSkill=await Skills.session(P).call('use_skill',{name:'dashboards'});assert.deepEqual(agentSkill.accounts,[],'agents gain no account listing');const ownerSkill=Skills.session(P);Object.assign(ownerSkill.state,{dashboardId:'attached',ownerMessage:'Connect my widgets'});const ownerCatalog=await ownerSkill.call('use_skill',{name:'dashboards'});assert.equal(ownerCatalog.accounts.length,5);assert.ok(ownerCatalog.accounts.every(a=>Object.keys(a).sort().join(',')==='id,kind,label'));
 const inspectedBoard=D.of(P).create('Source inspection'),mailWidget=D.of(P).add(inspectedBoard.id,{...widgets[3],id:undefined});const priorWindow=profiles.windowOf,providers=require('../providers'),accepts=providers.acceptsImages;
 const wc={isLoadingMainFrame:()=>false,getURL:()=>require('node:url').pathToFileURL(path.join(__dirname,'../pages/dashboard.html')).href,executeJavaScript:async()=>({widgets:[{id:mailWidget.id,text:'Fake unread subject · private preview'}]}),capturePage(){throw Error('Mail must never be photographed for chat');}};
 profiles.windowOf=()=>({dashboardId:inspectedBoard.id,tabs:{list:()=>({tabs:[{id:1,internal:'dashboard'}]}),activeId:()=>1,wcOf:()=>wc}});providers.acceptsImages=()=>true;
 try{const inspection=await D.inspect(P,inspectedBoard.id,{model:'image-fixture'});assert.equal(inspection.report.widgets[0].text,'2 unread');assert.ok(!inspection.images);}finally{profiles.windowOf=priorWindow;providers.acceptsImages=accepts;}
 const reloaded=A.create({profile:P,userData:P.dir},fx.options),beforeReload=fx.requests.length;reloaded.snapshot(added[1].id,{sections:['assigned']});await reloaded.settled();assert.equal(fx.requests.length,beforeReload,'minimum polling intervals survive restart');reloaded.dispose();
 const count=fx.requests.length;for(const w of widgets)for(let i=0;i<3;i++)sources.snapshot(P,w,{force:true});await s.settled();assert.equal(fx.requests.length,count,'force cannot bypass minimum poll intervals');
 const imapInput={...fx.inputs[3].settings,password:fx.inputs[3].secret,limit:1};
 await assert.rejects(IMAP.inbox(imapInput,{lookup:fx.options.imapOptions.lookup,timeout:200}),e=>e.message==='Mail unavailable','an untrusted certificate is refused');
 fx.mailMode('cap');await assert.rejects(IMAP.inbox(imapInput,fx.options.imapOptions),e=>e.message==='Mail unavailable');fx.mailMode('timeout');await assert.rejects(IMAP.inbox(imapInput,{...fx.options.imapOptions,timeout:30}),e=>e.message==='Mail unavailable');fx.mailMode('');
 assert.equal((await IMAP.inbox({...imapInput,username:'fake"quoted',password:'FAKE-\\-"-PASSWORD'},fx.options.imapOptions)).messages.length,1);
 // Redirects, feed errors and size caps retain the last good calendar without contacting another origin.
 for(const mode of ['redirect','foreign','loop','large','invalid']){fx.calendar(mode);fx.advance(16*60000);sources.snapshot(P,widgets[0]);await s.settled();const r=sources.snapshot(P,widgets[0]);assert.equal(r.data.events[0].title,'Fake studio review');if(mode==='redirect')assert.ok(!r.meta.error);else assert.ok(r.meta.error);}
 fx.calendar('');
 const attached=sources.chat(P,{id:'d',widgets});assert.deepEqual(attached.widgets[3].data,{account:added[3].id,count:2});assert.ok(!JSON.stringify(attached).includes('Fake unread subject'));for(const input of fx.inputs)assert.ok(!JSON.stringify(attached).includes(input.secret));
 fx.advance(16*60000);const secondQueue={...widgets[1],data:{...widgets[1].data,sections:['reviews'],repo:'fake/dot'}};sources.snapshot(P,widgets[1]);sources.snapshot(P,secondQueue);await s.settled();assert.ok(sources.snapshot(P,secondQueue).data.items.length,'several widgets on one account share a due sync');assert.ok(fx.etags>0,'ETag is sent after the minimum interval');
 fx.rate(true);fx.advance(16*60000);sources.snapshot(P,widgets[1]);await s.settled();assert.match(sources.snapshot(P,widgets[1]).meta.error,/GitHub rate limit/);fx.rate(false);
 fx.reject(true);fx.advance(61*60000);sources.snapshot(P,widgets[1]);await s.settled();assert.equal(sources.snapshot(P,widgets[1]).meta.error,'Token rejected');const stopped=fx.requests.length;fx.advance(61*60000);sources.snapshot(P,widgets[1]);await s.settled();assert.equal(fx.requests.length,stopped);fx.reject(false);
 await s.edit(added[1].id,{secret:fx.inputs[1].secret});sources.snapshot(P,widgets[1]);await s.settled();assert.ok(!sources.snapshot(P,widgets[1]).meta.error);
 const bad=await s.add({...fx.inputs[1],secret:'FAKE-reject-token'}).catch(e=>e.message);assert.equal(bad,'Token rejected');assert.equal(s.list().length,5);
 await s.remove(added[3].id);assert.equal(keys.get(A.slot(added[3]),P),null);assert.equal(sources.snapshot(P,widgets[3]).data.messages.length,0);assert.ok(!JSON.stringify(sources.chat(P,{widgets})).includes('Fake unread subject'));
 const privateP={id:'incognito-fake',incognito:true,parent:P};assert.throws(()=>oldOf(privateP),e=>e.code==='incognito');for(const w of widgets){const r=sources.snapshot(privateP,w);assert.equal(r.meta.updatedAt,0);assert.ok(!JSON.stringify(r).includes('Fake studio review'));}
 const handlers={};A.register({handle:(ch,fn,from)=>{assert.deepEqual(from,['settings']);handlers[ch]=fn;}});for(const fn of Object.values(handlers))assert.equal((await fn({}, {profile:privateP})).error,'incognito');
 await assert.rejects(A.publicHost('example.test',{resolve:async()=>[{address:'127.0.0.1'}]}));
 // The Chromium manual-redirect transport enforces its cap before concatenating the response.
 const {EventEmitter}=require('node:events'),oldFetch=globalThis.fetch;let aborted=0;
 try{require('../http').install({session:{fromPartition:()=>({fetch(){throw Error('Unexpected transport');}})},net:{request(){const q=new EventEmitter();q.setHeader=()=>{};q.write=()=>{};q.abort=()=>aborted++;q.end=()=>setImmediate(()=>{const response=new EventEmitter();response.statusCode=200;response.headers={};q.emit('response',response);response.emit('data',Buffer.alloc(8));response.emit('end');});return q;}}});await assert.rejects(globalThis.fetch('https://fixture.test/calendar',{redirect:'manual',maxBytes:4}),/Response too large/);assert.equal(aborted,1);}finally{globalThis.fetch=oldFetch;}
 console.log('wave4-sources self-check ok · ICS rules/zones/overrides, TLS read-only IMAP/MIME, account slots/isolation, polling/ETag/rate limits, all sources, chat redaction and incognito');
 }finally{A.of=oldOf;cache.exports=realElectron;if(fx)await fx.close();fs.rmSync(root,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
