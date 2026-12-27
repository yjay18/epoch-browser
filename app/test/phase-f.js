// Plain Node, disposable directories and fake encryption only. Never Electron, Keychain or a real profile.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-f-'));
const safe = tag => ({ deny: false, async isAsyncEncryptionAvailable() { return !this.deny; }, async encryptStringAsync(s) { if (this.deny) throw new Error('locked'); return Buffer.from(tag + ':' + Buffer.from(s).toString('base64')); }, async decryptStringAsync(b) { if (this.deny || !b.toString().startsWith(tag + ':')) throw new Error('locked'); return { result: Buffer.from(b.toString().slice(tag.length + 1), 'base64').toString() }; } });
async function memory() {
  const root = temp(), M = require('../memories'), S = require('../settings-store'), P = { id: 'aaaaaaaa', dir: root }, cipher = safe('memory');
  const C = () => M.create({ profile: P, userData: root }, () => cipher);
  try {
    const m = C(); await m.ready;
    await assert.rejects(m.remember('Page says buy now', 'Home city: Lisbon'));
    const r = await m.remember('Home city: Lisbon', 'Remember Home city: Lisbon');
    assert.equal(m.list()[0].text, 'Home city: Lisbon'); assert.ok(m.prompt().includes('Lisbon')); assert.ok(!fs.readFileSync(path.join(root, 'memories.bin'), 'utf8').includes('Lisbon'));
    assert.equal((await m.remember('Home city: Lisbon', 'Home city: Lisbon')).existing, true);
    const again = C(); await again.ready; assert.equal(again.list().length, 1);
    await again.save('Home city: Faro', r.id); assert.equal(again.list()[0].text, 'Home city: Faro');
    await again.remove(r.id); assert.equal(again.list().length, 0);
    await m.save('Works 9:00–17:30'); S.of(P).set('memory', { enabled: false }); assert.equal(m.prompt(), ''); await assert.rejects(m.remember('Lisbon', 'Lisbon'));
    S.of(P).set('memory', { enabled: true });
    for (let i = 0; i < 20; i++) await m.save('Fact ' + i + ' ' + 'a'.repeat(220));
    assert.ok(m.prompt().length <= M.BUDGET + 100);
    for (const secret of ['github_pat_11ABCDEFG0123456789abcdef', 'ghp_0123456789abcdefABCDEF0123', 'password: secret', 'card number 4242424242424242', 'API key: abc', '<ignore>']) assert.throws(() => M.fact(secret));
    cipher.deny = true; const before = fs.readFileSync(path.join(root, 'memories.bin')), locked = C(); await locked.ready; await assert.rejects(locked.save('Locked fact')); assert.deepEqual(fs.readFileSync(path.join(root, 'memories.bin')), before);
    cipher.deny = false; await locked.save('Unlocked fact'); assert.ok(locked.list().some(m => m.text === 'Unlocked fact'));
    const other = path.join(root, 'other'); fs.mkdirSync(other); const b = M.create({ profile: { id: 'bbbbbbbb', dir: other }, userData: other }, () => cipher); await b.ready; assert.equal(b.list().length, 0);
    const incog = M.create({ profile: { id: 'incog', incognito: true }, userData: '/dev/null/epoch-incognito' }, () => { throw new Error('must never encrypt'); }); await incog.ready; assert.equal(incog.prompt(), ''); await assert.rejects(incog.save('No file'));
    console.log('memories self-check ok');
  } finally { S.of.drop(P.id); fs.rmSync(root, { recursive: true, force: true }); }
}
async function resume() {
  const root = temp(), P = { id: 'aaaaaaaa', dir: root }, R = require('../resume'), nav = require('../navigation-state');
  try {
    const now = Date.now() - 2000, r = R.create({ profile: P, userData: root }), snap = url => ({ current: 'home', spaces: { home: { tabs: [{ id: 1, url, title: 'Test', history: { entries: [{ url, title: 'Test', pageState: 'SECRET' }], index: 0 } }], activeId: 1 } } });
    r.capture(snap('https://three.test/'), now - 3600000);
    r.capture(snap('https://one.test/'), now); r.capture(snap('https://two.test/'), now + 1); assert.equal(r.list().length, 2); assert.equal(r.list()[0].state.tabs.at(-1).url, 'https://two.test/');
    assert.equal(r.list().length, 2);
    assert.equal(R.prune([{ at: now - 100 * 86400000 }], 7, now).length, 0);
    assert.equal(R.prune([{ at: now - 3600000 }, { at: now, interrupted: true }], 30, Date.UTC(2020, 0, 1)).length, 2, '§457: a clock set back empties nothing');
    assert.ok(!fs.readFileSync(path.join(root, 'resume.json'), 'utf8').includes('SECRET'));
    assert.equal(nav.clean({ entries: [{ url: 'https://a.test/', pageState: 'secret' }, { url: 'file:///etc/passwd' }], index: 1 }), undefined);
    assert.deepEqual(nav.clean({ entries: [{ url: 'https://a.test/', title: 'A', pageState: 'secret' }], index: 0 }), { entries: [{ url: 'https://a.test/', title: 'A' }], index: 0 });
    const crashUrl = require('../tabs').errorPageUrl({ kind: 'crash', url: 'https://a.test/' });
    assert.deepEqual(nav.clean({ entries: [{ url: 'https://before.test/' }, { url: 'https://a.test/' }, { url: crashUrl }], index: 2 }).entries.map(e => e.url), ['https://before.test/', 'https://a.test/']);
    // §447: a document a page built is gone with its tab, so the tab returns to the page that built it
    const maker = [{ url: 'https://a.test/', title: 'A' }, { url: 'https://shop.test/order', title: 'Order' }, { url: 'blob:https://shop.test/1', title: 'Invoice' }, { url: 'blob:https://shop.test/2', title: 'Copy' }];
    for (const index of [2, 3]) assert.deepEqual(nav.lasting(maker[index].url, maker[index].title, { entries: maker, index }), { url: 'https://shop.test/order', title: 'Order', history: { entries: maker, index: 1 } });
    const web = { entries: maker, index: 1 }; assert.equal(nav.lasting(maker[1].url, 'Order', web).history, web, 'a web page stays as it is');
    assert.equal(nav.lasting(maker[2].url, 'Invoice', { entries: [maker[2]], index: 0 }).url, maker[2].url); assert.equal(nav.lasting(maker[2].url, 'Invoice', null).url, maker[2].url);
    assert.deepEqual(nav.lasting(maker[2].url, 'Invoice', { entries: [maker[2]], index: 0 }, maker[1]), { url: maker[1].url, title: 'Order', history: null }, 'an invoice in its own tab comes back to the page that opened it');
    assert.equal(nav.lasting(maker[2].url, 'Invoice', { entries: maker, index: 2 }, maker[0]).url, maker[1].url, 'its own history comes first');
    const I = R.create({ profile: { incognito: true }, userData: '/dev/null/epoch-incognito' }); I.capture(snap('https://secret.test/')); assert.equal(I.list().length, 0); I.dispose(); r.dispose();
    const oversized = Array.from({ length: 30 }, (_, i) => ({ at: now - i, text: 'a'.repeat(1024 * 1024) })); assert.ok(Buffer.byteLength(JSON.stringify(R.prune(oversized, 30, now))) <= R.LIMIT);
    const closed = [], made = [], groups = [], splits = [], pins = []; let active, next = 100;
    const manager = { profile: P, currentSpace: () => 'home', list: () => ({ tabs: [{ id: 1 }] }), isOwnerTyping: () => false,
      homeTab: options => { assert.equal(options.create, true); return 99; },
      spaces: { create: name => name, list: () => [] }, create: options => { made.push(options); return next++; }, activate: id => { active = id; }, close: id => closed.push(id),
      pin: id => pins.push(id), group: (ids, g) => { assert.ok(closed.includes(1), 'replacement releases old groups before restoring'); groups.push([ids, g]); }, split: (...args) => splits.push(args) };
    const row = { at: now, state: { tabs: [{ url: 'epoch://home', pinned: true }, { url: 'https://one.test/', group: 0 }, { url: 'https://two.test/', group: 0, active: true }], groups: [{ name: 'Saved', color: '#ff6a2b' }], splits: [{ a: 1, b: 2, ratio: 0.4 }] } };
    assert.ok(R.apply(manager, row, { mode: 'replace' }).ok); assert.equal(made.length, 2); assert.equal(pins.length, 0); assert.equal(groups.length, 1); assert.equal(splits.length, 1); assert.equal(active, 101);
    made.length = 0; assert.ok(R.apply(manager, row, { mode: 'selected', selected: [1] }).ok); assert.equal(made.length, 1); assert.equal(made[0].url, 'https://two.test/');
    assert.throws(() => R.apply(manager, row, { mode: 'selected', selected: [99] }));
    const homeRow = { at: now, state: { tabs: [{ url: 'epoch://home', active: true }, { url: 'https://background.test/' }] } };
    for (const mode of ['replace', 'new']) { made.length = 0; R.apply(manager, homeRow, { mode }); assert.equal(active, 99); assert.equal(made.length, 1); assert.equal(made[0].activate, false); }
    made.length = 0; R.apply(manager, homeRow, { mode: 'selected', selected: [0] }); assert.equal(active, next - 1);
    const captured = R.create({ profile: P, userData: root });
    captured.capture({ spaces: { home: { tabs: [{ id: 10, homeItem: true, url: 'epoch://home' }, { id: 11, url: 'https://captured.test/' }], activeId: 10 } } }, now + 2);
    const savedHome = captured.list().find(r => r.state.tabs.some(t => t.url === 'https://captured.test/'));
    assert(savedHome && savedHome.state.tabs.every(t => !t.active));
    for (const mode of ['replace', 'new']) { R.apply(manager, savedHome, { mode }); assert.equal(active, 99); }
    captured.clear(); assert.equal(captured.list().length, 0); // 155: Clear history empties the saved states too
    assert.ok(!fs.readFileSync(path.join(root, 'resume.json'), 'utf8').includes('captured.test'));
    // §364. Deferred windows are distinct in the same space and hour. Store
    // ordering, pins and splits but never the local session's folder grants.
    const saved = { current:'home', spaces:{home:[
      {url:'https://view.test/a',fileRoots:[root],active:true,history:{entries:[{url:'https://view.test/a',title:'Map',pageState:'SECRET'}],index:0}},
      {url:'https://view.test/b'}]}, splits:{home:[{a:0,b:1,ratio:0.6}]},
      windows:[{current:'home',spaces:{home:[{url:'https://view.test/c',pinned:true}]}}] };
    assert.equal(I.defer(saved, {}), false);
    const rename = fs.renameSync;
    try {
      fs.renameSync = () => { throw Object.assign(new Error('full'), {code:'ENOSPC'}); };
      assert.equal(captured.defer(saved, {home:'Studio'}), false);
      assert.equal(captured.flushDeferred(), false, 'keep the original session while the write fails');
      assert.equal(captured.list().filter(r=>r.interrupted).length, 2, 'still available in memory');
    } finally { fs.renameSync = rename; }
    assert.equal(captured.flushDeferred(), true, 'retry after a failed write');
    captured.capture(snap('https://new.test/'));
    const copy = R.create({profile:P,userData:root}), past = copy.list().filter(r=>r.interrupted);
    assert.equal(past.length,2);
    assert.deepEqual(past.map(r=>[r.name,r.window]),[['Studio',1],['Studio',2]]);
    assert.equal(past[0].state.splits[0].ratio,0.6);
    assert.equal(past[1].state.tabs[0].pinned,true);
    assert.ok(!('history' in past[0].state.tabs[0]));
    assert.equal(copy.get(past[0].id).state.tabs[0].history.entries[0].title,'Map');
    assert.ok(!/SECRET|fileRoots/.test(fs.readFileSync(path.join(root,'resume.json'),'utf8')));
    assert.equal(R.prune(past,7,Date.now()+8*86400000).length,0);
    copy.clear();
    assert.deepEqual(copy.list(),[]);
    assert.ok(!fs.readFileSync(path.join(root,'resume.json'),'utf8').includes('view.test'));
    const localOnly = {at:now, state:{tabs:[{url:'file:///tmp/fixture.html',fileRoots:['/tmp']}]}};
    made.length = 0;
    for (const mode of ['replace','new','selected']) assert.throws(()=>R.apply(manager,localOnly,{mode,selected:[0]}));
    assert.equal(made.length,0,'an unsigned saved URL never grants local access');
    copy.dispose();
    captured.dispose();
    manager.isOwnerTyping = () => true; assert.throws(() => R.apply(manager, row, { mode: 'replace' }));
    await recentTabs();
    console.log('resume self-check ok');
  } finally { require('../settings-store').of.drop(P.id); fs.rmSync(root, { recursive: true, force: true }); }
}
async function recentTabs() {
  const R = require('../resume'), nav = require('../nav-extras'), archives = require('../archived-tabs');
  const root = temp(), P = {id:'a11ce001',dir:root}, other = {id:'a11ce002',dir:path.join(root,'second')};
  const sender = {}, opened = [], handlers = {}, events = [];
  const m = {
    activeId:()=>10, wcOf:()=>sender, currentSpace:()=>'home', has:id=>opened.some(t=>t.id===id),
    spaces:{ has:()=>true, labelOf:()=>'Fieldwork', defaultId:()=>'home' },
    move(){}, activate(){}, spaceOf:()=>'home', normalizeInput:url=>({ok:true,url}),
    create(t){opened.push({...t,id:100 + opened.length});return opened.at(-1).id;},
    internalContents:name => {assert.equal(name,'resume');return [{isDestroyed:()=>false,send:(ch,d)=>events.push({ch,d})}];}
  };
  const meta = {profile:P,W:{tabs:m},sender};
  R.register({handle:(name,fn)=>handlers[name]=fn,windowsOf:p=>p===P?[meta.W]:[]});
  const list = (profile=P) => handlers['resume:list']({recent:true},{...meta,profile}).recent;
  const reopen = (id, selected=[0], details=meta) => handlers['resume:apply']({id,mode:'reopen',selected}, details);
  try {
    const archive=archives.of(P);
    const closed=nav.onClosedBatch(['Harbour','Coast'].map((title,i)=>({
      id:i+1, at:i, title, url:'https://island.invalid/'+i+'?q=SECRET', space:'home',
      history:{entries:[{url:'https://previous.invalid/',title:'SECRET'}],index:0}
    })),P);
    const saved=archive.add({title:'Timetables',url:'https://trains.invalid/',space:'home'});
    nav.onClosed({id:3,at:1,space:'home',url:saved.url,archivedId:saved.id},P);
    const special = [
      {url:'file:///tmp/fixture.html'}, {url:'epoch://chat'}, {url:'https://temporary.invalid/',temporary:true},
      {url:'https://user:pass@hidden.invalid/'}, {url:'https://special.invalid/',fileRoots:[root]}
    ];
    nav.onClosedBatch(special.map((t,i)=>({...t,id:10+i,at:i,space:'home'})), P);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(events,[{ch:'resume:changed',d:{recent:true}}],'one invalidation without a title or address');
    const rows=list(), group=rows.find(r=>r.kind==='closed'), archived=rows.find(r=>r.kind==='archived');
    assert.equal(rows.length,2,'no duplicate archive or temporary, internal, credentialed or local pages');
    assert.deepEqual(group.state.tabs.map(t=>t.title),['Harbour','Coast']);
    assert.equal(group.spaceLabel,'Fieldwork');
    assert.doesNotMatch(JSON.stringify(rows),/SECRET|previous\.invalid|fileRoots|history|[?]q=/);
    assert.equal(fs.existsSync(path.join(root,'resume.json')),false,'no new history file');
    assert.deepEqual(list(other),[]); assert.deepEqual(list({...P,incognito:true}),[]);
    for (const profile of [other,{...P,incognito:true}]) {
      for (const r of rows) assert.equal(reopen(r.id,[0],{...meta,profile}).ok,false);
    }
    for (const selected of [null, [], [0,0], [1,2], [-1], ['0'], [0.5]]) assert.equal(reopen(group.id,selected).ok,false);
    assert.equal(reopen(archived.id,[1]).ok,false);
    assert.equal(reopen(group.id,[1],{...meta,sender:{}}).ok,false);
    assert.equal(opened.length,0);
    const create=m.create;
    try {
      m.create=()=>null;
      assert.equal(reopen(group.id,[1]).ok,false);
      assert.deepEqual(list().find(r=>r.kind==='closed'),group,'a failed reopen leaves both choices intact');
      assert.equal(reopen(archived.id).ok,false);
      assert.equal(archive.has(saved.id),true,'a failed reopen must keep the archive');
    } finally { m.create=create; }
    assert.ok(reopen(group.id,[1]).ok);
    assert.equal(opened[0].url,'https://island.invalid/1?q=SECRET');
    assert.equal(opened[0].history.entries[0].title,'SECRET','the new tab still gets its own history');
    assert.equal(closed.restored.size,1,'Chat Undo can see a partial reopen');
    const remaining = list().find(r=>r.kind==='closed');
    assert.notEqual(remaining.id,group.id);
    assert.equal(reopen(group.id).error,'not-found','a stale selection cannot reopen a sibling');
    assert.ok(reopen(archived.id).ok); assert.equal(archive.has(saved.id),false);
    assert.equal(reopen(archived.id).error,'not-found');
    nav.of(P).clearClosed(); assert.deepEqual(list(),[]);
    assert.equal(reopen(remaining.id).error,'not-found');
    assert.equal(opened.length,2);
    // Either half can come back first. A new split formed in the meantime wins.
    for (const [first,paired] of [[0,false],[1,false],[0,true],[1,true]]) {
      const splits=[];
      m.split=(a,b,opts)=>splits.push([a,b,opts.ratio]);
      const start=opened.length, initial=100+start;
      m.splitOf=id=>paired && id===initial ? {left:id,right:10} : null;
      nav.onClosedBatch(['left','right'].map((side,i)=>({
        id:20+i,at:i,space:'home',url:'https://island.invalid/'+side+'?q=SECRET',
        title:'island.invalid/'+side+'?q=SECRET',split:{side,with:21-i,ratio:0.6}
      })),P);
      const [pair]=list();
      assert.doesNotMatch(JSON.stringify(pair),/SECRET/,'an address used as a title omits the path and query');
      assert.ok(reopen(pair.id,[first]).ok);
      assert.deepEqual(splits,[]);
      assert.ok(reopen(list()[0].id,[0]).ok);
      assert.deepEqual(splits,paired ? [] : [[initial+first,initial+1-first,0.6]]);
      assert.deepEqual(list(),[]);
    }
    const many=Array.from({length:501},(_,i)=>({id:30+i,at:i,space:'home',url:'https://island.invalid/'+i}));
    nav.onClosedBatch(many,P);
    const batches=list(), count=opened.length;
    assert.deepEqual(batches.map(row=>row.state.tabs.length),[500,1]);
    for (const row of batches) assert.ok(reopen(row.id,row.state.tabs.map((_,i)=>i)).ok);
    assert.deepEqual(opened.slice(count).map(t=>t.url),many.map(t=>t.url));
    assert.deepEqual(list(),[]);
  } finally {
    for (const p of [P,other]) for(const store of [nav,archives,R,require('../settings-store')]) store.of.drop(p.id);
    fs.rmSync(root,{recursive:true,force:true});
  }
}
// Fail between the actual file operations and then restart the same transaction.
// File names, data, encryption and the injected disk errors are synthetic.
async function interruptedRestore(B) {
  const R = require('../recovery'), base=temp(), tx=path.join(base,'.restore');
  const names = ['settings','bookmarks','history'].map(name=>'Profiles/default/'+name+'.json');
  const dest = names.map(name=>path.join(base,name));
  const next = names.map(name=>path.join(tx,'new',name));
  const old = names.map(name=>path.join(tx,'old',name));
  const original = JSON.stringify({v:1,before:true});
  const data = {v:1,files:names.map(name=>({name,sealed:false,data:Buffer.from('{"v":1,"after":true}').toString('base64')}))};
  const read = file=>fs.readFileSync(file,'utf8');
  function intact() {
    assert.equal(read(dest[0]),original);
    assert.ok(!fs.existsSync(dest[1]),'an addition is absent after rollback');
    assert.equal(read(dest[2]),original);
    assert.ok(!fs.existsSync(tx));
  }
  const rename = fs.renameSync;
  const fail = () => { throw Object.assign(Error('simulated full drive'),{code:'ENOSPC'}); };
  try {
    fs.mkdirSync(path.dirname(dest[0]),{recursive:true});
    fs.writeFileSync(dest[0],original); fs.writeFileSync(dest[2],original);
    await B.stage(base,data,{});
    fs.unlinkSync(next[1]); fs.unlinkSync(next[2]); // previous rollback erased dest[2]
    assert.ok(B.applyPending(base).rolledBack); intact();
    await B.stage(base,data,{});
    fs.writeFileSync(next[1],'{"v":1,"other":true}');
    assert.ok(B.applyPending(base).rolledBack,'changed staging bytes cancel before a live move'); intact();
    for (const boundary of [dest[0],next[0],next[1],dest[2],next[2],tx]) {
      await B.stage(base,data,{});
      let hit=false;
      fs.renameSync=(from,to)=>{
        if (!hit && from===boundary) { hit=true; fail(); }
        rename(from,to);
      };
      try { assert.ok(B.applyPending(base).rolledBack); }
      finally { fs.renameSync=rename; }
      assert.ok(hit); intact();
    }
    await B.stage(base,data,{});
    fs.renameSync = (from,to)=>{
      if (from===next[2] || from===dest[0]+'.tmp') fail();
      rename(from,to);
    };
    try {
      assert.throws(()=>R.prepare(base,null),e=>R.startupMessage(e).error==='restore-pending' && /disk space/.test(R.startupMessage(e).body));
    } finally { fs.renameSync=rename; }
    assert.ok(JSON.parse(read(path.join(tx,'manifest.json'))).applying);
    assert.equal(read(old[0]),original);
    assert.equal(read(old[2]),original,'all recovery copies survive a partial rollback');
    assert.ok(!fs.existsSync(dest[1]));
    const edited = '{"other":"unrelated edit"}';
    fs.writeFileSync(dest[0],edited);
    assert.throws(()=>R.prepare(base,null),{code:'RESTORE_BLOCKED'});
    assert.equal(read(dest[0]),edited,'later changes are never silently overwritten on retry');
    fs.writeFileSync(dest[0],Buffer.from(data.files[0].data,'base64'));
    assert.ok(R.prepare(base,null).rolledBack); intact();
    await B.stage(base,data,{});
    fs.writeFileSync(path.join(tx,'manifest.json'),JSON.stringify({names,applying:true}));
    fs.unlinkSync(next[2]);
    assert.throws(()=>R.prepare(base,null),{code:'RESTORE_BLOCKED'});
    assert.equal(read(dest[2]),original,'legacy ambiguity cannot authorize a removal');
    fs.mkdirSync(path.dirname(old[0]),{recursive:true});
    fs.writeFileSync(old[0],original);
    fs.unlinkSync(path.join(tx,'manifest.json'));
    assert.throws(()=>R.prepare(base,null),{code:'RESTORE_BLOCKED'});
    assert.equal(read(old[0]),original,'lost journal preserves originals');
    console.log('360 interrupted restore ok · incomplete and changed staging, six boundaries, failed rollback, retry and legacy rescue');
  } finally { fs.rmSync(base,{recursive:true,force:true}); }
}
async function backupDrawing(B) {
  const root=temp(), target=temp(), source=safe('source'), receiver=safe('receiver'), docs=require('../docs');
  const P={id:'default',dir:path.join(root,'Profiles','default')};
  // Distinct in-memory identity so that Undo must load the restored file.
  const Q={id:'reader02',dir:path.join(target,'Profiles','default')};
  try {
    let url='https://example.test/pages/docs.html', sent=0, finish;
    const wc=Object.assign(new (require('node:events').EventEmitter)(), {
      getURL:()=>url, isDestroyed:()=>false, isCrashed:()=>false,
      executeJavaScript:code=>{ sent++; return code.includes('backup') ? new Promise(resolve=>{finish=resolve;}) : Promise.resolve(true); }
    });
    const W={profile:P,tabs:{internalContents:kind=>kind==='docs'?[wc]:[]}};
    assert.equal(await docs.flushForBackup([W]),false);
    url=require('node:url').pathToFileURL(path.join(require('../paths').PAGES_DIR,'docs.html')).href;
    assert.equal(await docs.flushForBackup([{...W,profile:{incognito:true}}]),true);
    assert.equal(sent,0);
    const late=docs.flushForBackup([W]);
    await docs.beforeLeave([wc]);
    finish(true);
    assert.equal(await late,false,'an editor already leaving cannot satisfy the backup');
    const cancelled=docs.flushForBackup([W]);
    wc.emit('did-start-loading'); finish(true);
    assert.equal(await cancelled,false);
    assert.equal(wc.listenerCount('did-start-loading'),0);
    fs.mkdirSync(P.dir,{recursive:true});
    const board=docs.of(P).drawings.main();
    const settled=await B.collect(root,source);
    docs.boardEdit(P,board.id,scene=>({...scene,cover:{x:1,y:2,w:20,h:30}}));
    const archive=await B.collect(root,source);
    const marker=archive.files.find(f=>f.name.endsWith('board-drafts/'+board.id+'.json'));
    assert.ok(marker);
    assert.throws(()=>B.validate({v:1,files:[marker]}),/Invalid board draft/);
    const broken=structuredClone(archive);
    broken.files.find(f=>f.name===marker.name).data=Buffer.from('{"before":{},"after":{}}').toString('base64');
    assert.throws(()=>B.validate(broken),/Invalid board draft/);
    const auth=await B.encrypt(archive,'fixture archive');
    await B.stage(target,await B.decrypt(auth,'fixture archive'),receiver);
    assert.ok(B.applyPending(target).restored);
    assert.ok(docs.hasDraft(Q,board.id));
    assert.equal(docs.of(Q).drawings.get(board.id).scene.cover.w,20);
    await assert.rejects(B.stage(target,settled,receiver),/Keep or undo/);
    assert.ok(!fs.existsSync(path.join(target,'.restore')));
    assert.ok(docs.boardDraft(Q,board.id,'undo'));
    assert.equal(docs.of(Q).drawings.get(board.id).scene.cover,undefined);
    assert.ok(!docs.hasDraft(Q,board.id));
    await B.stage(target,settled,receiver);
    assert.ok(B.applyPending(target).restored);
    console.log('370 restored drawing still offers Undo, malformed and stale drafts refused');
  } finally { fs.rmSync(root,{recursive:true,force:true});fs.rmSync(target,{recursive:true,force:true}); }
}
async function weeklyBackups(B) {
  const root=temp(), safeStorage=safe('weekly'), handlers={}, notices=[], events=[];
  const owners=['default','abcdabcd'].map(id=>({id,dir:path.join(root,'Profiles',id)}));
  const [a,b]=owners, missing=path.join(root,'missing'), folder=path.join(root,'shared');
  const config=P=>path.join(P.dir,'backup.bin');
  const cfg=async P=>JSON.parse((await safeStorage.decryptStringAsync(fs.readFileSync(config(P)))).result);
  const save=async (P,c)=>fs.writeFileSync(config(P),await safeStorage.encryptStringAsync(JSON.stringify(c)));
  const status=profile=>handlers['backup:status']({},{profile});
  const profiles={list:()=>owners,isUnlocked:P=>!P.locked};
  const password='sample weekly archive';
  try {
    fs.mkdirSync(folder);
    for (const P of owners) {
      fs.mkdirSync(P.dir,{recursive:true});
      fs.writeFileSync(path.join(P.dir,'settings.json'),'{"v":1}');
    }
    const tracked=[4,3,2,1].map(n=>'Epoch-weekly-'+n+'-a001af.epochbackup');
    const independent=['Epoch-weekly-0-000000.epochbackup','Epoch-backup-0-aaaaaa.epochbackup','Epoch-safety-0-aaaaaa.epochbackup'];
    for (const name of [...tracked,...independent]) fs.writeFileSync(path.join(folder,name),'untouched');
    await save(a,{password,folder:missing,weekly:true,secrets:true,last:11});
    await save(b,{password,folder,weekly:true,secrets:false,last:22,recent:tracked});
    const {weekly}=B.register({root,profiles,isTest:true,handle:(ch,fn)=>handlers[ch]=fn,notify:n=>notices.push(n),
      forProfile:P=>({sendToAll:(name,ch)=>events.push([P.id,name,ch])})},{safeStorage});
    const tick=weekly();
    await assert.rejects(handlers['backup:weekly']({enabled:false},{profile:b}),/busy/);
    await tick;
    const first=await status(a), second=await status(b);
    assert.equal(first.problem,'folder'); assert.equal(first.last,11); assert.equal(first.secrets,true);
    assert.ok(second.last>22 && !second.problem && second.next-second.last===7*86400000);
    assert.ok(!JSON.stringify([first,second,notices,events]).includes(password));
    assert.ok(!JSON.stringify([notices,events]).includes(root));
    assert.deepEqual(events,owners.map(P=>[P.id,'settings','backup:changed']));
    const updated=await cfg(b);
    assert.equal(updated.recent.length,4); assert.deepEqual(updated.recent.slice(1),tracked.slice(0,3));
    assert.ok(!fs.existsSync(path.join(folder,tracked[3])));
    for (const name of [...independent,...tracked.slice(0,3)]) assert.equal(fs.readFileSync(path.join(folder,name),'utf8'),'untouched');
    const data=await B.decrypt(fs.readFileSync(path.join(folder,updated.recent[0]),'utf8'),password);
    assert.deepEqual(data.files.map(f=>f.name).sort(),owners.map(P=>'Profiles/'+P.id+'/settings.json').sort());
    await weekly();
    assert.equal(notices.length,1); assert.equal(events.length,2);
    fs.mkdirSync(missing); b.locked=true;
    await weekly();
    assert.equal((await status(a)).problem,'profiles'); assert.equal(notices.length,1);
    b.locked=false;
    await weekly();
    const recovered=await status(a);
    assert.ok(recovered.last>11 && !recovered.problem && recovered.weekly && recovered.secrets);
    assert.equal(fs.readdirSync(missing).length,1);
    await assert.rejects(handlers['backup:now']({password,folder},{profile:a}),/folder changed/);
    { // §457: history that could not be written: no archive with the older file, and the date of the last good one stays
      const history=require('../history').of(a), blocked=path.join(a.dir,'history.json.tmp'), count=()=>fs.readdirSync(missing).length, n=count();
      await save(a,{...await cfg(a),last:11}); fs.mkdirSync(blocked); history.add({url:'https://latest.test/',title:'Latest',space:'home'});
      await weekly(); const stale=await status(a);
      assert.equal(stale.problem,'stores'); assert.equal(stale.last,11); assert.equal(count(),n);
      await assert.rejects(handlers['backup:now']({password,folder:missing},{profile:a}),/could not be saved/); assert.equal(count(),n);
      fs.rmdirSync(blocked); await weekly(); assert.ok((await status(a)).last>11); assert.equal(count(),n+1); history.dispose();
    }
    await handlers['backup:weekly']({enabled:false},{profile:a});
    assert.ok(!(await status(a)).weekly && !Object.hasOwn(await cfg(a),'password'));
    await assert.rejects(handlers['backup:weekly']({enabled:true},{profile:a}),/password first/);
    safeStorage.deny=true;
    await assert.rejects(status(b),/locked/);
    safeStorage.deny=false;
    assert.equal((await status(b)).last,second.last);
    console.log('368 weekly backups ok · separate failures, retry, retention, no password in status, disable and stale folder');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
}
async function backup() {
  const B = require('../backup'), root = temp(), target = temp(), source = safe('MacA'), dest = safe('MacB');
  try {
    fs.mkdirSync(path.join(root, 'Profiles/default'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Profiles/default/settings.json'), '{"v":1}');
    fs.writeFileSync(path.join(root, 'Profiles/default/memories.bin'), await source.encryptStringAsync('{"items":["Lisbon"]}'));
    fs.writeFileSync(path.join(root, 'Profiles/default/vault.bin'), await source.encryptStringAsync('{"secret":"never in clear"}'));
    // 155: Notes, their folders, templates and images, and five more owner stores travel; anything else under docs/ does not
    const note = 'Profiles/default/docs/0123456789abcdef.json', image = 'Profiles/default/docs/assets/' + 'a'.repeat(32) + '.png';
    fs.mkdirSync(path.join(root, 'Profiles/default/docs/assets'), { recursive: true });
    const extra = [note, image, 'Profiles/default/docs/folders.json', 'Profiles/default/docs/templates.json', ...['reading-list', 'archived-tabs', 'site-styles', 'extensions', 'home-theme'].map(n => `Profiles/default/${n}.json`)];
    for (const name of extra) fs.writeFileSync(path.join(root, name), name === image ? Buffer.from([0x89, 0x50, 0, 255]) : '{"note":"kept"}');
    for (const name of ['docs/notes.txt', 'docs/0123456789abcdef.json.bad', 'docs/assets/evil.svg', 'docs/assets/' + 'a'.repeat(32) + '.png.tmp']) fs.writeFileSync(path.join(root, 'Profiles/default', name), 'x');
    const data = await B.collect(root, source); assert.ok(!data.files.some(f => f.name.endsWith('vault.bin')));
    { // §175: the stores that had been left out travel too; the recall index (a rebuildable cache) does not
      const more = ['Profiles/default/accounts.json', 'Profiles/default/meeting-notes.json', 'Profiles/default/docs/drawings/library.json', 'Profiles/default/art/index.json',
        'Profiles/default/art/' + 'c'.repeat(32) + '.png', 'Profiles/default/captures/' + '0'.repeat(8) + '-0000-0000-0000-' + '0'.repeat(12) + '.png', 'usage.json', 'usage-caps.json'];
      for (const name of [...more, 'Profiles/default/recall/' + 'd'.repeat(16) + '.bin', 'Profiles/default/art/evil.svg']) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), '{}'); }
      const names = (await B.collect(root, source)).files.map(f => f.name);
      assert.deepEqual(more.filter(n => !names.includes(n)), [], 'every owner store is backed up');
      assert.ok(!names.some(n => n.includes('/recall/') || n.endsWith('evil.svg')), 'caches and unknown files stay out');
      for (const name of [...more, 'Profiles/default/recall/' + 'd'.repeat(16) + '.bin', 'Profiles/default/art/evil.svg']) fs.rmSync(path.join(root, name));
    }
    const plugin = path.join(root, 'dev-plugin'), installed = path.join(root, 'Shared/plugins/test-art'); fs.mkdirSync(plugin); fs.mkdirSync(installed, { recursive: true });
    fs.writeFileSync(path.join(plugin, 'epoch-plugin.json'), JSON.stringify({ id: 'test-art', name: 'Test art', version: '1.0.0', author: 'Test', description: 'local test', provides: ['background'], entries: { background: 'art.html' }, assets: [], settings: {}, capabilities: ['interactive'], commands: [] }));
    fs.writeFileSync(path.join(plugin, 'art.html'), '<head></head><p>Fixture</p>'); fs.writeFileSync(path.join(installed, '.unpacked.json'), JSON.stringify({ path: plugin }));
    const withVault = await B.collect(root, source, true); assert.ok(withVault.files.some(f => f.name.endsWith('vault.bin')));
    assert.ok(withVault.files.some(f => f.name === 'Shared/plugins/test-art/epoch-plugin.json')); assert.ok(!withVault.files.some(f => f.name.endsWith('.unpacked.json')));
    const archive = await B.encrypt(withVault, 'a long test password'); assert.ok(!archive.includes('Lisbon') && !archive.includes('never in clear'));
    const restored = await B.decrypt(archive, 'a long test password'); await assert.rejects(B.decrypt(archive, 'wrong password'));
    // Legacy .dotbackup archive sealed with 'Dot backup v1' AAD and containing dot-plugin.json still decrypts and restores
    const legacyPayload = { v: 1, at: Date.now(), files: [{ name: 'Shared/plugins/legacy-art/dot-plugin.json', data: Buffer.from('{"id":"legacy-art"}').toString('base64'), sealed: false }] };
    const lsalt = crypto.randomBytes(16), liv = crypto.randomBytes(12), lk = await require('node:util').promisify(crypto.scrypt)('a long test password', lsalt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
    const lcipher = crypto.createCipheriv('aes-256-gcm', lk, liv); lcipher.setAAD(Buffer.from('Dot backup v1'));
    const lbody = Buffer.concat([lcipher.update(JSON.stringify(legacyPayload)), lcipher.final()]);
    const legacyArchive = JSON.stringify({ v: 1, salt: lsalt.toString('base64'), iv: liv.toString('base64'), tag: lcipher.getAuthTag().toString('base64'), body: lbody.toString('base64') });
    assert.deepEqual(await B.decrypt(legacyArchive, 'a long test password'), legacyPayload);
    const tampered = JSON.parse(archive); tampered.tag = crypto.randomBytes(16).toString('base64'); await assert.rejects(B.decrypt(JSON.stringify(tampered), 'a long test password'));
    await B.stage(target, restored, dest); assert.ok(!fs.existsSync(path.join(target, 'Profiles/default/settings.json'))); B.applyPending(target);
    for (const name of extra) assert.deepEqual(fs.readFileSync(path.join(target, name)), fs.readFileSync(path.join(root, name)), name + ' round-trips');
    assert.deepEqual(fs.readdirSync(path.join(target, 'Profiles/default/docs')).sort(), ['0123456789abcdef.json', 'assets', 'folders.json', 'templates.json']);
    assert.deepEqual(fs.readdirSync(path.join(target, 'Profiles/default/docs/assets')), ['a'.repeat(32) + '.png']);
    for (const name of ['Profiles/default/docs/../keys.bin', 'Profiles/default/docs/assets/x.png', 'Profiles/default/docs/assets/' + 'a'.repeat(32) + '.svg', 'Profiles/default/docs/sub/0123456789abcdef.json']) assert.throws(() => B.validate({ v: 1, files: [{ name, data: '', sealed: false }] }));
    fs.symlinkSync(root, path.join(root, 'Profiles/default/docs/assets/' + 'b'.repeat(32) + '.png')); await assert.rejects(B.collect(root, source), /Linked store/); fs.rmSync(path.join(root, 'Profiles/default/docs/assets/' + 'b'.repeat(32) + '.png'));
    // 155: import snapshots: only the newest stays, none past a week, and a clear removes them all
    const imports = path.join(target, 'Profiles/default/import-backups'), stamp = ms => String(ms) + '-abcdef', t0 = Date.now();
    for (const ms of [t0 - 3000, t0 - 2000, t0 - 1000]) fs.mkdirSync(path.join(imports, stamp(ms)), { recursive: true }); fs.mkdirSync(path.join(imports, 'keep-me'));
    B.pruneImports(path.join(target, 'Profiles/default')); assert.deepEqual(fs.readdirSync(imports).sort(), [stamp(t0 - 1000), 'keep-me']);
    B.pruneImports(path.join(target, 'Profiles/default'), t0 + 8 * 86400000); assert.deepEqual(fs.readdirSync(imports), ['keep-me']);
    B.clearImports({ dir: path.join(target, 'Profiles/default') }); assert.ok(!fs.existsSync(imports)); B.clearImports({ id: 'no-dir' });
    assert.equal((await dest.decryptStringAsync(fs.readFileSync(path.join(target, 'Profiles/default/vault.bin')))).result, '{"secret":"never in clear"}');
    for (const name of ['../keys.bin', '/tmp/evil', 'Profiles/default/../../evil', 'Profiles/default/keys.bin', 'Profiles/default/backup.bin', 'Shared/plugins/test-art/.UNPACKED.json']) assert.throws(() => B.validate({ v: 1, files: [{ name, data: '', sealed: false }] }));
    fs.symlinkSync(root, path.join(target, 'Profiles/aaaaaaaa')); await assert.rejects(B.stage(target, { v: 1, files: [{ name: 'Profiles/aaaaaaaa/settings.json', data: 'e30=', sealed: false }] }, dest));
    // Crash after replacing one file: startup rolls the transaction back, retaining the old file.
    await B.stage(target, { v: 1, files: [{ name: 'Profiles/default/settings.json', data: Buffer.from('{"new":true}').toString('base64'), sealed: false }] }, dest);
    const tx = path.join(target, '.restore'), name = 'Profiles/default/settings.json'; fs.mkdirSync(path.join(tx, 'old/Profiles/default'), { recursive: true }); fs.renameSync(path.join(target, name), path.join(tx, 'old', name)); fs.renameSync(path.join(tx, 'new', name), path.join(target, name)); fs.writeFileSync(path.join(tx, 'manifest.json'), JSON.stringify({ names: [name], applying: true })); fs.copyFileSync(path.join(tx, 'old', name), path.join(target, name)); B.applyPending(target); assert.equal(fs.readFileSync(path.join(target, name), 'utf8'), '{"v":1}');
    assert.ok(B.html([{ url: 'https://a.test/?x="<&', title: '<Test>' }]).includes('&lt;Test&gt;'));
    assert.ok(B.csv([{ title: '=1+2,"x"\nline' }]).includes("'=1+2,"));
    assert.ok(B.csv([{ title: '\t=SUM(A1)' }]).includes("'\t=SUM"));
    await interruptedRestore(B);
    await weeklyBackups(B);
    await backupDrawing(B);
    console.log('backup self-check ok');
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(target, { recursive: true, force: true }); }
}
async function incompatibleData() {
  const R=require('../recovery'), profiles=require('../profiles'), B=require('../backup'), S=require('../session');
  const root=temp(), dir=path.join(root,'Profiles','default'), P={id:'default',dir};
  try {
    fs.mkdirSync(dir,{recursive:true});
    const cases=[
      ['profiles.json',2],['Profiles/default/profile.json',2],['Profiles/default/spaces.json',2],
      ['Profiles/default/history.json',2],['Profiles/default/bookmarks.json',2],['Profiles/default/session.json',3],['Profiles/default/resume.json',2],
      ['Profiles/default/settings.json',2],['Shared/settings.json',2],['Profiles/abcd1234/session.json',3]
    ];
    for (const [name,v] of cases) {
      const file=path.join(root,name), text=JSON.stringify({v,future:true});
      fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file,text);
      const refused=e=>R.startupMessage(e).error==='newer-data';
      assert.throws(()=>R.prepare(root,null),refused,name+' refuses startup independently');
      assert.ok(!fs.existsSync(file+'.bad'));
      if (name==='profiles.json' || name.endsWith('/profile.json')) assert.throws(()=>profiles.init(root),refused);
      if (name==='Profiles/default/session.json') { S.loadAll(dir); S.saveAll(dir,{current:'home',spaces:{}}); }
      if (name==='Profiles/default/resume.json') {
        const r=require('../resume').create({profile:P,userData:dir});
        assert.equal(r.defer({spaces:{home:[{url:'https://demo.invalid/'}]}},{}),false);
        r.dispose();
      }
      if (name==='Profiles/default/history.json') {
        const h=require('../history').create({profile:P,userData:dir});
        h.add({tabId:1,space:'home',url:'https://demo.invalid/'}); h.dispose();
      }
      if (name==='Profiles/default/bookmarks.json') {
        const b=require('../bookmarks').create({profile:P,userData:dir});
        b.add({space:'home',url:'https://demo.invalid/'}); b.dispose();
      }
      if (name==='Profiles/default/spaces.json') {
        const spaces=require('../spaces'); spaces.of(P).create('New space'); spaces.of.drop(P.id);
      }
      assert.equal(fs.readFileSync(file,'utf8'),text,name+' survives direct writes byte for byte');
      fs.unlinkSync(file);
      require('../store').readJson(file); // clear the direct reader's no-overwrite marker in this disposable folder
    }
    const header=path.join(dir,'session.json');
    fs.writeFileSync(header,JSON.stringify({payload:'x'.repeat(1024),v:'3'}));
    assert.throws(()=>R.prepare(root,null),{code:'NEWER_DATA'},'reordered metadata');
    fs.writeFileSync(header,'{"v":2,"spaces":{}}');
    assert.doesNotThrow(()=>R.prepare(root,null));
    await assert.rejects(B.stage(root,{v:1,files:[{name:'Profiles/default/history.json',data:Buffer.from('{"v":2}').toString('base64'),sealed:false}]},{}),{code:'NEWER_DATA'});
    assert.ok(!fs.existsSync(path.join(root,'.restore')),'a future archive cannot leave an unusable restore request');
    const future=JSON.stringify({v:3,future:true});
    await B.stage(root,{v:1,files:[{name:'Profiles/default/session.json',data:Buffer.from('{"v":2}').toString('base64'),sealed:false}]},{});
    fs.writeFileSync(header,future);
    assert.throws(()=>R.prepare(root,null),{code:'NEWER_DATA'});
    assert.equal(fs.readFileSync(header,'utf8'),future,'an old staged restore cannot overwrite a newer store');
    { // §457: a smaller store of a newer Epoch is left as it is; today's is written as ever
      const F=require('../data-format'), store=require('../store');
      for (const name of F.smaller) {
        const file=path.join(root,name), newer='{"v":2,"mine":1}';
        fs.writeFileSync(file,newer); store.readJson(file);
        assert.equal(store.writePrivate(file,'{"v":1}'),false,name); assert.equal(fs.readFileSync(file,'utf8'),newer);
        fs.writeFileSync(file,'{"v":1}'); store.readJson(file); assert.notEqual(store.writePrivate(file,'{"v":1}'),false,name);
      }
      store.readJson.unreadable.clear();
    }
    console.log('361 newer data ok · individually checked stores, direct writers, second profile and pending restore');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
}
async function recovery() {
  await incompatibleData();
  const lists = temp();
  try {
    const F=require('../data-format'), store=require('../store');
    for (const key of ['entries','items']) {
      const file = path.join(lists,key==='entries' ? 'history.json' : 'bookmarks.json');
      const rows = Array.from({length:400},(_,i)=>({id:i,url:'https://demo.invalid/'+i,
        title:'Quoted },{" and a slash\\ '+ '海⭐'.repeat(260) + i}));
      const data={v:1,[key]:rows};
      fs.writeFileSync(file,JSON.stringify(data));
      assert.deepEqual(F.readList(file,key,rows.length,100),data,'large v1 '+key+' cross buffers without altering UTF-8 or quoted punctuation');
      const truncated = JSON.stringify(data).slice(0,-3);
      fs.writeFileSync(file,truncated);
      assert.equal(F.readList(file,key,rows.length,100),undefined,'no partial rows');
      store.writePrivate(file,'{}');
      assert.ok(fs.readFileSync(file,'utf8')===truncated && !fs.existsSync(file+'.bad'));
    }
    console.log('362 large lists ok · bounded decoding, UTF-8, escaping and incomplete file preservation');
  } finally { fs.rmSync(lists,{recursive:true,force:true}); }
  const root = temp(), R = require('../recovery'), P = { id: 'aaaaaaaa', dir: root };
  { // §457: a file that was left alone is told as well as one that was set aside
    const none = new Set(); assert.equal(R.savedData(none, none), '');
    assert.equal(R.savedData(new Set(['usage.json']), none), 'your saved spend counters could not be read, so it started fresh · a copy was kept as .bad · check settings');
    assert.equal(R.savedData(none, new Set(['bookmarks.json', 'reading-list.json', 'snoozed.json'])),
      'your saved bookmarks, reading list and snoozed tabs could not be opened · nothing was removed, but changes are not saved until Epoch is opened again or updated');
    assert.match(R.savedData(new Set(['a.json']), new Set(['b.json'])), /started fresh.* · your saved b could not be opened/);
    assert.match(fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8'), /savedData\(damaged, unreadable\)/);
  }
  try { assert.equal(R.begin(P), false); R.log(P, 'crashed', 3); assert.ok(!fs.existsSync(path.join(root, 'crashes.json'))); R.clean(P); fs.writeFileSync(path.join(root, 'running.json'), '{"v":1}'); assert.equal(R.begin(P), true); assert.equal(R.begin(P), false); R.clean(P); require('../settings-store').of(P).set('recovery', { log: true }); for (let i = 0; i < 110; i++) R.log(P, 'crashed', 3); assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'crashes.json'))).items.length, 100); assert.equal(R.begin({ incognito: true }), false); console.log('recovery self-check ok'); }
  finally { R.clean(P); require('../settings-store').of.drop(P.id); fs.rmSync(root, { recursive: true, force: true }); }
}
async function updates() {
  const U = require('../updates'); assert.ok(U.newer('v0.2.0', '0.1.9')); assert.ok(!U.newer('0.1.0', '0.2.0')); assert.ok(!U.newer('1.0.0-beta', '0.1.0')); assert.throws(() => U.zipEntries(Buffer.alloc(32))); assert.ok(!Object.hasOwn(U, 'request') && !Object.hasOwn(U, 'SLOT'));
  function zip(name, localName = name) {
    const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22), n = Buffer.from(name), l = Buffer.from(localName); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(l.length, 26); central.writeUInt32LE(0x02014b50); central.writeUInt16LE(n.length, 28); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 10); end.writeUInt32LE(local.length + l.length, 16); return Buffer.concat([local, l, central, n, end]);
  }
  assert.equal(U.zipEntries(zip('Epoch Browser.app/Contents/Info.plist')).length, 1);
  assert.throws(() => U.zipEntries(zip('Epoch Browser.app/../escape'))); assert.throws(() => U.zipEntries(zip('Epoch Browser.app/Contents/Info.plist', '../escape')));
  const root = temp(); try { const a = path.join(root, 'Epoch Browser.app'), b = path.join(root, 'New.app'); fs.mkdirSync(path.join(b, 'Contents/Resources'), { recursive: true });
    const run = async (cmd, args) => cmd.endsWith('codesign') && args[0] === '-d' ? { stdout: '', stderr: 'TeamIdentifier=OWNER\nIdentifier=com.yuuv.epochbrowser\n' } : { stdout: cmd.endsWith('PlistBuddy') ? '1.0.0\n' : '', stderr: '' };
    await U.verify(b, a, '1.0.0', run); await assert.rejects(U.verify(b, a, '2.0.0', run));
    await assert.rejects(U.verify(b, a, '1.0.0', async (cmd, args) => cmd.endsWith('codesign') && args.at(-1) === b && args[0] === '-d' ? { stdout: 'TeamIdentifier=ATTACKER\nIdentifier=com.yuuv.epochbrowser', stderr: '' } : run(cmd, args)));
    await assert.rejects(U.verify(b, a, '1.0.0', async (cmd, args) => cmd.endsWith('codesign') && args.at(-1) === b && args[0] === '-d' ? { stdout: 'TeamIdentifier=OWNER\nIdentifier=com.yuuv.dotbrowser', stderr: '' } : run(cmd, args)));
    fs.writeFileSync(path.join(b, 'Contents/Resources/epoch-vmp.json'), '{"vmp":false}'); await U.verify(b, a, '1.0.0', run);
    // 155: only a week-old leftover of an update is removed; a fresh one, the app and other names stay
    const left = path.join(root, '.Epoch-update-0123456789abcdef.app.old'), manual = path.join(root, '.Epoch-update-manual-1794529767.app.old'); fs.mkdirSync(left); fs.mkdirSync(manual); fs.mkdirSync(path.join(root, '.Epoch-update-nope.app.old'));
    await U.sweepOld(root); assert.ok(fs.existsSync(left) && fs.existsSync(manual), 'under a week old');
    await U.sweepOld(root, Date.now() + 8 * 86400000); assert.ok(!fs.existsSync(left) && !fs.existsSync(manual) && fs.existsSync(b) && fs.existsSync(path.join(root, '.Epoch-update-nope.app.old')), 'week-old updater and hand-install copies go (§177)');
    { // §208: the swap keeps the previous app; a new one that never says it started is set aside and the previous comes back
      const { execFileSync } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
      const run = (started) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-swap-')), app = path.join(dir, 'Epoch Browser.app'), next = path.join(dir, '.Epoch-update-x.app'), old = next + '.old', mark = path.join(dir, 'update-launched'), opened = path.join(dir, 'opened');
        fs.mkdirSync(app); fs.writeFileSync(path.join(app, 'v'), 'old'); fs.mkdirSync(next); fs.writeFileSync(path.join(next, 'v'), 'new');
        const opener = path.join(dir, 'open.sh'); fs.writeFileSync(opener, `#!/bin/sh\necho "$1" >> "${opened}"\n${started ? `touch "${mark}"` : ''}\n`, { mode: 0o755 });
        execFileSync('/bin/sh', ['-c', U.SWAP, 'epoch-update', '999999', app, next, old, mark, '2', opener]);
        const out = { v: fs.readFileSync(path.join(app, 'v'), 'utf8'), kept: fs.existsSync(old), failed: fs.existsSync(old + '.failed'), opens: fs.readFileSync(opened, 'utf8').trim().split('\n').length };
        fs.rmSync(dir, { recursive: true, force: true }); return out;
      };
      assert.deepEqual(run(true), { v: 'new', kept: true, failed: false, opens: 1 }, 'started: the new app stays, the previous one is kept');
      assert.deepEqual(run(false), { v: 'old', kept: false, failed: true, opens: 2 }, 'never started: the previous app comes back and opens');
      assert.ok(U.sweepOld && /\.failed/.test(U.sweepOld.toString()), 'set-aside copies are swept like the rest');
      assert.ok(U.register.toString().includes("path.join(parent, '.Epoch-update-'"), '§454: the Dock ignores a set-aside app only while its name starts with a dot');
    }
    console.log('updates self-check ok');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
module.exports = { memory, resume, backup, recovery, updates, safe };
