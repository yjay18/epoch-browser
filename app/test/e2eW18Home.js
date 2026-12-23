// Hidden native acceptance for persistent Home; disposable profiles, session files and loopback pages only.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
module.exports = async ({ S, check, until, mainExports, invoke, BASE, child }) => {
  const profiles = require('../profiles'), model = require('../tabs'), actions = require('../tab-actions');
  const original = profiles.lastUsed(), root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w18-home-'));
  let P;
  try {
    // Startup errors must reach the hidden launcher before migration creates
    // a registry, any profile opens, or shutdown overwrites recoverable files.
    const refusedLaunch = async (target, error) => {
      const r = await child(['.','--smoke'],{EPOCH_TEST_USER_DATA:target},60000);
      let out;
      try { out = JSON.parse(r.out.trim().split('\n').pop()); } catch {}
      return r.code === 1 && out?.ok === false && out.error === error;
    };
    const interrupted = path.join(root,'interrupted'), old = path.join(interrupted,'.restore','old','Profiles','default','history.json');
    fs.mkdirSync(path.dirname(old),{recursive:true});
    fs.writeFileSync(old,'{"v":1,"entries":[]}');
    check('360 Incomplete rollback stops real startup before migration and keeps the recovery folder',
      await refusedLaunch(interrupted,'restore-pending') && fs.readFileSync(old,'utf8')==='{"v":1,"entries":[]}' &&
      !fs.existsSync(path.join(interrupted,'profiles.json')) && !fs.existsSync(path.join(interrupted,'Profiles')));
    for (const [name,v] of [['profiles.json',2],['Profiles/default/session.json',3],['Profiles/default/history.json',2]]) {
      const newer = path.join(root,'newer-'+path.basename(name)), file = path.join(newer,name);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      const text = JSON.stringify({v,future:true,payload:'synthetic'});
      fs.writeFileSync(file,text);
      check('361 A newer '+path.basename(name)+' stops startup before any profile opens',
        await refusedLaunch(newer,'newer-data') && fs.readFileSync(file,'utf8')===text &&
        !fs.existsSync(file+'.bad') && !fs.existsSync(path.join(newer,'Profiles/default/running.json')) &&
        !fs.existsSync(path.join(newer,'Profiles/default/profile.json')));
    }
    // These child launches use the actual startup restore and save paths, including legacy duplicate entries.
    const dir = path.join(root, 'Profiles', 'default'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'spaces.json'), JSON.stringify({ v: 1, spaces: [{ id: 'home', name: 'Home' }, { id: 'work', name: 'Work' }] }));
    fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ v: 2, current: 'home', spaces: {
      home: { tabs: [{ url: 'epoch://home', active: true }, { url: BASE + '/?w18=saved' }, { url: model.HOME_URL }] },
      work: { tabs: [{ url: model.HOME_URL }, { url: 'epoch://home' }, { url: BASE + '/?w18=work', active: true }] }
    } }));
    const launch = async () => {
      const r = await child(['e2e.js', '--relaunch-probe', '--w18-home-probe', '--profile=default'], { EPOCH_TEST_USER_DATA: root }, 90000);
      try { return JSON.parse(r.out.trim().split('\n').pop()); } catch { return { error: r.err.slice(-1000) }; }
    };
    const first = await launch();
    check('W18 legacy duplicate Homes collapse on launch without extra regular tabs', first.code === 0 && first.launch?.home.tabs.length === 2 && first.launch.home.tabs[0].homeItem && first.launch.home.activeId === first.launch.home.tabs[0].id && first.launch.work.tabs.length === 1 && !first.launch.work.tabs[0].homeItem, first);
    check('W18 visiting each saved space creates exactly one distinct Home', first.visited && Object.values(first.visited).every(s => s.tabs.filter(t => t.homeItem).length === 1 && s.tabs.length === 2) && first.visited.home.tabs[0].id !== first.visited.work.tabs[0].id, first.visited);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8'));
    check('W18 session save omits every Home entry', Object.values(saved.spaces).every(s => s.tabs.length === 1 && s.tabs.every(t => t.url !== 'epoch://home' && !model.isHomeUrl(t.url))), saved);
    const second = await launch();
    check('W18 save and relaunch retain the same regular tabs and one implicit Home', second.code === 0 && second.launch?.home.tabs.length === 2 && second.launch.home.tabs[0].homeItem && second.visited?.work.tabs.length === 2 && second.visited.work.tabs.filter(t => t.homeItem).length === 1, second);

    // A real launch and save of a profile from the old, unbudgeted writer.
    // Home stays selected, so the other 60 pages never need to load.
    {
      const file = path.join(dir,'session.json');
      const heavy = Array.from({length:60},(_,tab)=>{
        const entries=Array.from({length:100},(_,i)=>({
          url:BASE+'/?tab='+tab+'&step='+i+'&body='+'x'.repeat(1930),title:'旅'.repeat(300)
        }));
        return {url:entries[49].url,history:{entries,index:49},active:false};
      });
      fs.writeFileSync(file, JSON.stringify({v:2,current:'home',spaces:{home:{tabs:heavy}}}));
      const before = fs.statSync(file).size, recovered = await launch(), after = fs.statSync(file).size;
      const result = JSON.parse(fs.readFileSync(file,'utf8')).spaces?.home?.tabs;
      const count = recovered.launch?.home?.tabs.length;
      check('342 oversized legacy session opens, keeps Home active and saves within budget', before>16*1024*1024 &&
        recovered.code===0 && count===61 && recovered.launch.home.tabs[0].id===recovered.launch.home.activeId &&
        after<=16*1024*1024 && result?.length===60 && result.every(t=>t.history?.entries[t.history.index]?.url===t.url) &&
        !fs.existsSync(file+'.bad'), {before,after,count,rows:result?.length});
      const next = await launch();
      check('342 compacted histories reopen on the next launch', next.code===0 && next.launch?.home?.tabs.length===61 &&
        next.launch.home.tabs.at(-1)?.url===heavy.at(-1).url,{count:next.launch?.home?.tabs.length});
    }

    const made = await S("epoch.profiles.create({name:'Persistent Home fixture'})"); P = profiles.get(made.id);
    const W = await until(() => mainExports.windowOf(P)); await W.shellReady;
    const m = W.tabs, shell = W.shellView.webContents, C = code => shell.executeJavaScript(code, true);
    const loaded = id => until(() => m.wcOf(id)?.getURL() && !m.wcOf(id).isLoading(), 10000);
    const home = m.homeTab(); await loaded(home);
    const view = () => m.list().tabs, count = view().length;
    const press = (wc, keyCode, modifiers = []) => { wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); };
    // §160: the fixed Home is not drawn; the space's name goes Home; + and ⌘T open a regular tab with a new design
    const T = require('../home-themes'), designNow = () => T.of(P).state.current, label = m.list().spaceLabel || 'Home';
    const freshTab = async (name, open, bar = true) => {
      const was = designNow(), ids = new Set(view().map(t => t.id)); await open();
      const ok = !!await until(async () => { const id = m.activeId(), t = view().find(x => x.id === id); return !ids.has(id) && view().length === ids.size + 1 && t?.isHome && !t.homeItem && !t.pinned && (!bar || await C("document.activeElement.id==='cmd'")); });
      check('W18 ' + name + ' opens a new regular Home tab' + (bar ? ' and focuses the bar' : ''), ok, view());
      check('W18 ' + name + ' shows a different Home design', designNow() !== was, { was, now: designNow() });
      return m.activeId();
    };
    for (const verticalTabs of [false, true]) {
      require('../plugins').of(P).configure({ layout: { ...require('../plugins').of(P).data.layout, verticalTabs } });
      const chrome = verticalTabs ? await until(() => W.tabRail?.webContents) : shell;
      check('W18 the fixed Home is not drawn ' + (verticalTabs ? 'vertically' : 'horizontally'), !!await until(() => chrome.executeJavaScript(`(() => {const n=document.querySelector('#tabs .tab[data-id="${home}"]');return !!n&&n.hidden&&n.getBoundingClientRect().width===0&&![...document.querySelectorAll('#tabs .tab:not(.leaving)')].some(x=>!x.hidden&&x.dataset.id==='${home}')})()`)));
      const plus = () => chrome.executeJavaScript("document.getElementById('newtab').click();true", true);
      // §432: the rail's plus opens an empty picker first; Return in it opens Home
      const made = await freshTab('plus ' + (verticalTabs ? 'with the rail and Return' : 'in the strip'), !verticalTabs ? plus : async () => {
        const n = view().length; await plus();
        check('W18 plus with the rail opens the empty picker and no tab', !!await until(() => C("document.getElementById('addressFloat').classList.contains('open') && document.activeElement.id==='cmd' && document.getElementById('cmd').value===''")) && view().length === n, view());
        press(shell, 'Return');
      }, !verticalTabs);
      await freshTab('a second plus', () => C("document.getElementById('newtab').click();true"));
      m.close(m.activeId()); m.close(made);
    }
    require('../plugins').of(P).configure({ layout: { ...require('../plugins').of(P).data.layout, verticalTabs: false } });
    check('W18 the space name is its own control beside the spaces glyph', !!await until(() => C(`(() => {const g=document.getElementById('space'),h=document.getElementById('spaceHome');return g.tagName==='BUTTON'&&!g.textContent.trim()&&!!g.querySelector('use[href="#g-spaces"]')&&h.tagName==='BUTTON'&&h.textContent===${JSON.stringify(label)}&&!h.title&&h.getBoundingClientRect().width>0})()`)));
    const fresh = await freshTab('Cmd+T', async () => press(shell, 'T', ['meta']));
    const typed = BASE + '/?w18=newtab';
    await C(`{const c=document.getElementById('cmd');c.focus();c.value=${JSON.stringify(typed)};c.dispatchEvent(new Event('input',{bubbles:true}));}true`); press(shell, 'Return');
    check('W18 typing a URL in a new tab navigates that tab', !!await until(() => m.activeId() === fresh && m.wcOf(fresh)?.getURL() === typed && view().length === count + 1), view());
    await loaded(fresh);
    await C("document.getElementById('spaceHome').click();true");
    check('W18 the space name goes to the fixed Home and marks itself current', !!await until(async () => m.activeId() === home && view().length === count + 1 && await C("document.getElementById('spaceHome').getAttribute('aria-current')==='page'")));
    m.activate(fresh);
    check('W18 the space name is not current on another tab', !!await until(() => C("document.getElementById('spaceHome').getAttribute('aria-current')==='false'")));
    m.close(fresh);
    // The manager changes synchronously. Wait for the bar's current-tab event as
    // well, so simulated typing cannot land in the just-closed tab's address.
    check('W18 the address bar is back on fixed Home after closing the new tab', !!await until(async () =>
      m.activeId()===home && await C(`activeId===${home} && document.getElementById('spaceHome').getAttribute('aria-current')==='page'`)));
    const url = BASE + '/?w18=typed';
    await C(`{const c=document.getElementById('cmd');c.focus();c.value=${JSON.stringify(url)};c.dispatchEvent(new Event('input',{bubbles:true}));}true`); press(shell, 'Return');
    check('W18 typing a URL on Home opens one active website and leaves Home intact', !!await until(() => m.activeId() !== home && view().length === count + 1 && m.wcOf(m.activeId())?.getURL() === url && view().find(t => t.id === home)?.isHome), view());
    const web = m.activeId(); await loaded(web); m.close(web);
    check('W18 closing the last regular tab reveals the original Home', m.activeId() === home && view().length === count && m.homeTab() === home);
    const a = m.create({ url: BASE + '/?w18=a' }), b = m.create({ url: BASE + '/?w18=b' }); await loaded(a); await loaded(b);
    await invoke('tabs:act', shell, { op: 'close-others', id: a });
    check('W18 close others leaves Home and the target website', view().length === 2 && m.has(home) && m.has(a) && !m.has(b));
    await invoke('tabs:activate', shell, { id: home }); press(shell, 'W', ['meta']);
    await until(() => m.activeId() === home);
    check('W18 Cmd+W and direct close leave Home in place', !m.close(home) && m.has(home) && view().length === 2);
    for (const op of ['pin', 'unpin', 'duplicate', 'move-window', 'split-left', 'split-right', 'mute', 'group']) check('W18 Home refuses ' + op, !(await actions.act(P, m, op, { id: home })).ok);
    { // §160: a group name is never shortened or hidden, however full the strip or narrow the rail
      const long = 'Quarterly research and planning 2026', extra = Array.from({ length: 12 }, (_, i) => m.create({ url: BASE + '/?w18=fill' + i, activate: false }));
      const named = m.group([a], { name: long });
      const whole = wc => until(() => wc.executeJavaScript(`(() => {const l=document.querySelector('.glabel[data-group="${named}"]'),n=l?.querySelector('.gn');if(!n)return false;const r=document.createRange();r.selectNodeContents(n);const text=r.getBoundingClientRect(),box=n.getBoundingClientRect(),own=l.getBoundingClientRect();return n.textContent===${JSON.stringify(long)}&&getComputedStyle(n).textOverflow!=='ellipsis'&&n.scrollWidth<=n.clientWidth+1&&text.width>0&&text.left>=own.left-1&&text.right<=own.right+1&&text.right<=box.right+1})()`, true), 5000);
      check('W18 a long group name shows in full in a crowded strip', !!await whole(shell));
      require('../plugins').of(P).configure({ layout: { ...require('../plugins').of(P).data.layout, verticalTabs: true } });
      check('W18 a long group name shows in full in the rail', !!await whole(await until(() => W.tabRail?.webContents)));
      require('../plugins').of(P).configure({ layout: { ...require('../plugins').of(P).data.layout, verticalTabs: false } });
      m.ungroup([a]); for (const id of extra) m.close(id);
    }
    const group = m.group([a]); actions.groupMenuItems(m, group, P).find(i => i.label === 'Close group').click();
    check('W18 close group leaves Home active', m.has(home) && view().length === 1 && m.activeId() === home);
    const space = m.spaces.create('Other fixture'); m.setSpace(space); const otherHome = m.homeTab();
    check('W18 empty space has its own single Home', otherHome !== home && view().length === 1 && view()[0].homeItem && m.activeId() === otherHome);
    m.setSpace('home'); check('W18 switching back keeps the same Home id', m.homeTab() === home && view().length === 1);
    const D = require('../dashboards'), d = D.of(P).create('Home fixture board'), opened = D.open(P, d.id);
    check('W18 dashboard opens at the fixed Home id', opened.tabId === home && view().length === 1); await loaded(home);
    await C("document.getElementById('spaceHome').click();true"); await until(() => view()[0].isHome); await m.navigationOf(home); await loaded(home);
    check('W18 the space name while Home shows a dashboard returns that item to Home', m.activeId() === home && view()[0].isHome && view().length === 1);
    D.open(P, d.id); const source = m.create({ url: BASE + '/?w18=home-return' }); await loaded(source);
    await C("document.getElementById('spaceHome').click();true");
    check('W18 the space name from a website returns it to Home and retains the website', !!await until(() => m.activeId() === home && view()[0].isHome && m.has(source))); m.close(source);
    { // §160: with a default dashboard chosen, the space name shows it in the fixed item, from any tab
      require('../dashboard-defaults').of(P).set('home', d.id); const site = m.create({ url: BASE + '/?w18=default' }); await loaded(site);
      await C("document.getElementById('spaceHome').click();true");
      check('W18 the space name shows a chosen default dashboard in the fixed Home item', !!await until(() => m.activeId() === home && view()[0].internal === 'dashboard' && view().filter(t => t.internal === 'dashboard').length === 1 && m.has(site)), view());
      require('../dashboard-defaults').of(P).set('home', null); m.close(site);
      await C("document.getElementById('spaceHome').click();true"); await until(() => view()[0].isHome); await m.navigationOf(home); await loaded(home);
    }
    const settings = m.openSettings(); await loaded(settings); const swc = m.wcOf(settings), Q = code => swc.executeJavaScript(code, true);
    await until(() => Q("document.getElementById('homeDesign').options.length>1"));
    await Q("openSettingsSection('looks');true");
    const design = require('../theme-registry').designs[0].id;
    await Q(`{const s=document.getElementById('homeDesign');s.value=${JSON.stringify(design)};s.dispatchEvent(new Event('change'));}true`);
    check('W18 Home design select pins its design', !!await until(() => require('../home-themes').of(P).state.pinned === design && require('../home-themes').of(P).state.current === design));
    await Q("{const s=document.getElementById('homeDesign');s.value='';s.dispatchEvent(new Event('change'));}true");
    check('W18 Shuffle unpins and enables shuffle', !!await until(() => require('../home-themes').of(P).state.pinned === null && require('../home-themes').of(P).state.shuffle));
  } finally {
    if (P) { for (const W of mainExports.windowsOf(P)) { const closed = new Promise(resolve => W.win.once('closed', resolve)); W.win.close(); await closed; } await profiles.remove(P.id); }
    if (original && profiles.get(original.id)) profiles.setLast(profiles.get(original.id));
    fs.rmSync(root, { recursive: true, force: true });
  }
};
