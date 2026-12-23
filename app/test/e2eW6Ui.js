// Hidden shell checks. Prompts use the real guarded reply channel; imports read only synthetic profiles.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke, BASE }) => {
  const fx = require('../importers/fixture').fixture({ extensionStates: true, repeatedHistory: true }), importer = require('../importers');
  const shell = mainExports.windowOf(P0).shellView.webContents, before = tabs.activeId();
  const key = name => { for (const type of name === 'Return' ? ['keyDown', 'char', 'keyUp'] : ['keyDown', 'keyUp']) shell.sendInputEvent({ type, keyCode: name }); };
  const req = { kind: 'extension', origin: 'Fixture extension', text: 'add to Epoch? It can read and change everything on every site, including your sign-in cookies', choices: [{ id: 'add', label: 'Add' }, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' };
  let pending, stop, ip, finished = false;
  const ask = async request => {
    stop = new AbortController(); finished = false; pending = mainExports.promptIn(P0, request, { timeoutMs: 0, signal: stop.signal }); pending.then(() => { finished = true; });
    await until(() => S(`window.epochConsent?.open() && !document.querySelector('#prompt').hidden`));
    await until(() => S(`performance.now()-promptAt>=PROMPT_ARM_MS`));
  };
  const Q = code => S(`(()=>{const q=s=>epochWave3Import.query(s);${code}})()`);
  try {
    await until(() => S('!!window.epochConsent'));
    await ask(req);
    check('W6 UI extension consent wraps the full question and lists site and cookie access', await S(`(()=>{const p=document.querySelector('#prompt'),t=document.querySelector('#promptText');return p.classList.contains('consent-sheet') && p.getAttribute('aria-describedby')==='promptText' && /Add to Epoch\\? It can read and change everything on every site, including your sign-in cookies/.test(t.textContent) && [...p.querySelectorAll('.consent-permissions li')].map(n=>n.textContent).join('|')==='Read and change everything on every site|Read your sign-in cookies' && p.scrollWidth<=p.clientWidth && getComputedStyle(p.querySelector('.consent-permissions')).whiteSpace==='normal' && !!p.querySelector('.consent-icon svg circle')})()`));
    await S(`document.querySelector('#consentTrigger').focus();true`); key('Return');
    check('W6 UI Enter on the trigger focuses Cancel and never adds', !!await until(() => S(`document.activeElement.dataset.choice==='cancel'`)) && !finished);
    key('Escape'); check('W6 UI Escape cancels extension consent', await pending === 'cancel'); pending = null;
    const icon = 'data:image/png;base64,' + require('node:fs').readFileSync(require('node:path').join(__dirname, 'fixtures/ext-basic/icon.png')).toString('base64');
    await ask({ ...req, icon });
    check('W6 UI extension consent paints a supplied package icon', !!await until(() => S(`!!document.querySelector('.consent-icon img')?.complete`)));
    await S(`document.querySelector('#promptChoices [data-choice=cancel]').focus();true`); key('Right');
    check('W6 UI consent action arrows focus Add', !!await until(() => S(`document.activeElement.dataset.choice==='add'`)));
    key('Tab'); check('W6 UI consent Tab reaches Cancel', !!await until(() => S(`document.activeElement.dataset.choice==='cancel'`)));
    key('Return'); check('W6 UI Cancel button cancels', await pending === 'cancel'); pending = null;
    await ask(req);
    await S(`document.querySelector('#promptChoices [data-choice=add]').focus();true`); key('Return');
    check('W6 UI Enter adds only from the focused Add button', await pending === 'add'); pending = null;
    await ask({ ...req, kind: 'permission', text: 'A long consent question '.repeat(35), choices: [{ id: 'allow', label: 'Allow' }, { id: 'cancel', label: 'Cancel' }] });
    check('W6 UI overflowing non-extension questions also wrap', await S(`getComputedStyle(document.querySelector('#promptText')).whiteSpace==='normal' && document.querySelector('#prompt').classList.contains('consent-sheet')`));
    key('Escape'); await pending; pending = null;
    await ask({ ...req, kind: 'permission', origin: 'rail.example', text: 'Allow notifications?\nLine two', choices: [{ id: 'allow', label: 'Allow' }, { id: 'cancel', label: 'Cancel' }] });
    check('Multiline permission cards name the request category', await S("promptText.querySelector('.tag')?.textContent==='Site permission'"));
    check('Multiline requests keep the origin and question separate', await S("promptText.querySelector('b').textContent==='rail.example' && promptText.querySelector('.request').textContent.includes('\\nLine two') && getComputedStyle(promptText.querySelector('.request')).whiteSpace==='pre-wrap'"));
    key('Escape'); check('Escape still takes the safe choice on a multiline question', await pending === 'cancel'); pending = null;
    stop = new AbortController(); pending = mainExports.promptIn(P0, { ...req, kind: 'permission', text: 'Allow?', origin: 'Site' }, { timeoutMs: 0, signal: stop.signal });
    await until(() => S(`!document.querySelector('#prompt').hidden && !document.querySelector('#prompt').classList.contains('consent-sheet')`));
    check('W6 UI short cards stay in the bar', await S(`document.querySelector('#term').contains(document.querySelector('#prompt'))`));
    check('Short permission cards keep the origin and question together', await S("promptText.textContent==='Site Allow?'"));
    key('Escape'); await pending; pending = null;

    const { permissionPrompt } = require('../permissions');
    await ask(permissionPrompt('https://rail.example', ['display-capture'], ['Entire screen', 'Tickets · June']));
    check('347 a screen picker starts with nothing selected and Share disabled', await S(`promptChoices.querySelector('select').value==='' && promptChoices.querySelector('.lead').disabled && !promptChoices.querySelector('[data-choice=always]')`));
    await S(`promptChoices.querySelector('.lead').click(); document.querySelector('#consentTrigger').focus();true`); key('Return');
    check('347 Enter on Review request focuses Not now without sharing', !!await until(() => S(`document.activeElement.dataset.choice==='dismiss'`)) && !finished);
    await S(`(() => {const s=promptChoices.querySelector('select');s.value='src:1';s.dispatchEvent(new Event('change'));promptChoices.querySelector('.lead').click();return true})()`);
    check('347 only the chosen source is returned to the requester', await pending === 'src:1'); pending = null;
    await ask(permissionPrompt('https://' + ('northbound.'.repeat(16)) + 'example', ['camera','microphone']));
    await S(`document.querySelector('#consentTrigger').click();true`); key('Down');
    check('347 arrows follow the grid without saving a block', !!await until(() => S(`document.activeElement.dataset.choice==='deny' && promptEl.scrollWidth<=promptEl.clientWidth`)) && !finished);
    key('Escape'); check('347 Escape on a persistent choice still dismisses the request', await pending === 'dismiss'); pending = null;

    // Initiate a request while another same-profile window is current. No devices or system prompts.
    const first = mainExports.windowOf(P0), web = tabs.create({ url: BASE + '/fixture?request-owner' });
    let other;
    try {
      await loaded(web); const page = tabs.wcOf(web);
      if (!mainExports.newWindow(P0, () => {}).ok) throw Error('missing second test window');
      other = mainExports.windowOf(P0); await other.shellReady;
      const listeners = page.listenerCount('before-input-event');
      const request = page.executeJavaScript('Notification.requestPermission()', true);
      const visibleRequest = await until(() => [first,other].find(w => [...w.prompts.values()].some(p => p.ask.kind === 'permission')));
      check('347 site requests stay with the requesting window when another is current', visibleRequest === first && !other.prompts.size);
      const id = [...first.prompts.values()].find(p => p.ask.kind === 'permission')?.ask.id;
      check('347 the other bar cannot reply even with the request id', !!id &&
        (await invoke('prompt:reply', other.shellView.webContents, { id, choice:'dismiss' })).error === 'unknown-id' && first.prompts.has(id));
      for (const type of ['keyDown','keyUp']) page.sendInputEvent({ type, keyCode: 'Escape' });
      const gone = await until(() => !first.prompts.size && !other.prompts.size, 1600);
      if (!gone) for (const w of [first,other]) for (const p of w.prompts.values()) p.finish(p.ask.safe);
      check('347 Escape in the requesting page dismisses without storing a decision', await request === 'denied' && !!gone &&
        !require('../permissions').of(P0).origins.get(new URL(BASE).origin)?.notifications);
      check('347 dismissing removes the page key listener', page.listenerCount('before-input-event') === listeners);
      // §353. Keep the second window current while the first one searches both libraries.
      await invoke('tabs:all',other.shellView.webContents,{});
      const current = mainExports.windowOf(P0), scope = tabs.currentSpace();
      const refreshed = await S("Promise.all([epoch.plugins.list(), epoch.themes.get(), epoch.looks.get(), epoch.profiles.list(), epoch.sources.list(), epoch.dashboards.list(), epoch.usage.get(), epoch.ai.mode(), epoch.home.state()]).then(a=>a.map(x=>x.ok || x.error))");
      check('355 refreshing settings, appearance and home leaves the other window current',
        refreshed.every(result=>result===true || result==='no-home') && mainExports.windowOf(P0)===other, refreshed);
      const S2 = js => other.shellView.webContents.executeJavaScript(js, true);
      const state = "[listKind,libraryCount.textContent,libraryQuery.value,document.activeElement.id,document.activeElement.className,listItems.childElementCount]";
      const history = require('../history').of(P0), saved = require('../bookmarks').of(P0);
      const now = Date.now(), records = Array.from({length:301}, (_, i) => ({
        url:'https://library.test/edition/'+(i+1), title:'Seabirds '+String(i+1).padStart(3,'0'), last:now-i*60000, folder:'Coast archive'
      }));
      history.importMany(records.slice(0,101), scope);
      saved.addMany(records, scope);
      await S("run('/history seabirds').then(()=>true)");
      check('353 history searches all 101 matches while mounting only one page', !!await until(()=>S("libraryCount.textContent==='1–50 of 101' && document.activeElement===libraryQuery && listItems.childElementCount===50 && libraryPrev.disabled && !libraryNext.disabled")), await S(state));
      const move = key => S("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:"+JSON.stringify(key)+",bubbles:true,cancelable:true}))");
      await move('PageDown');
      check('353 PageDown can reach visits older than the first 50', !!await until(()=>S("libraryCount.textContent==='51–100 of 101' && listItems.querySelector('.t')?.textContent==='Seabirds 051'")));
      await S("libraryNext.click();true");
      check('353 last history page has its final entry, with a disabled Next', !!await until(()=>S("libraryNext.disabled && libraryCount.textContent==='101–101 of 101' && listItems.childElementCount===1")));
      check('353 passive searches and bookmark broadcasts leave the other window current', current===other && mainExports.windowOf(P0)===other, [current===other,mainExports.windowOf(P0)===other]);
      await S2("showHistory('seabirds').then(()=>true)");
      await S("listItems.querySelector('.act')?.focus();document.activeElement.click();true");
      check('353 removing the last page updates both windows and moves focus to a surviving row', !!await until(async ()=>
        await S("libraryCount.textContent==='51–100 of 100' && document.activeElement===listItems.querySelector('button.main')") &&
        await S2("libraryCount.textContent==='1–50 of 100'")), [await S(state),await S2(state)]);
      await S("run('/bookmarks archive').then(()=>true)");
      check('353 folder matches extend beyond 300 bookmarks', !!await until(()=>S("libraryCount.textContent==='1–50 of 301' && libraryQuery.value==='archive' && listItems.childElementCount===50")));
      await S("for(let i=0;i<6;i++)libraryNext.click();true");
      check('353 last imported bookmark can be reached in the panel', await S("libraryNext.disabled && libraryCount.textContent==='301–301 of 301' && listItems.querySelector('.t')?.textContent==='Seabirds 301'"));
      await S("libraryQuery.focus();libraryQuery.value='coast 208';libraryQuery.dispatchEvent(new Event('input'));true");
      check('353 editing the query resets the page and matches title plus folder', !!await until(()=>S("libraryCount.textContent==='1 result' && libraryNext.hidden && listItems.querySelector('.t')?.textContent==='Seabirds 208'")));
      await move('ArrowDown');
      check('353 arrows reach a filtered result without opening it', await S("document.activeElement===listItems.querySelector('button.main')"));
      await S2("showBookmarks('coast 208').then(()=>true)");
      await S("listItems.querySelector('.act')?.click();true");
      check('353 removing a saved result updates the other open folder search', !!await until(()=>S2("libraryQuery.value==='coast 208' && libraryCount.textContent==='0 results'")));
      await S("showHistory('seabirds');closeList();true");
      await S2("closeList();true");
      check('353 a late lookup cannot reopen a closed panel', await S("list.hidden && libraryTools.hidden && !libraryQuery.value && !libraryCount.textContent"));
    } finally {
      if (other && other !== first && !other.win.isDestroyed()) other.win.close();
      if (tabs.has(web)) tabs.close(web);
      await until(() => mainExports.windowOf(P0) === first);
    }

    importer._setOverrides({ appSupport: fx.appSupport, secretProvider: () => fx.secret });
    ip = tabs.openImport(); await loaded(ip);
    await until(() => Q(`return !!q('#browsers .row button')`));
    await Q(`q('#browsers .row button').click();return true`);
    await until(() => Q(`return !q('#preview').hidden && !!q('.sample-badge')`));
    check('W6 UI import history samples are distinct while the count stays intact', await Q(`const rows=[...q('[data-category=history] .samples').querySelectorAll('.sample-title')].map(n=>n.textContent);return rows.join('|')==='News|Another page|Old page' && q('[data-category=history] .count').textContent==='9 history entries'`));
    check('W6 UI import samples use two lines and hosts without full URLs', await Q(`const rows=[...q('#pCats').querySelectorAll('.sample-body')];return rows.length>0 && rows.every(n=>n.querySelector('.sample-title') && n.querySelector('.sample-detail') && !/https?:\\/\\//.test(n.textContent))`));
    check('W6 UI extension badges show source On and Off without helper copy', await Q(`const box=q('[data-category=extensions]'), badges=[...box.querySelectorAll('.sample-badge')].map(n=>n.textContent);return badges.includes('On') && badges.includes('Off') && !box.textContent.includes('On in Epoch after you approve') && [...box.querySelectorAll('.samples input')].every(n=>getComputedStyle(n).appearance==='none')`));
    await Q(`q('[data-category=cards] > label input').click();return true`);
    check('W6 UI card samples show only masked last four and expiry', !!await until(() => Q(`return q('[data-category=cards] .sample-title')?.textContent==='•••• 4242' && q('[data-category=cards] .sample-detail').textContent==='12/2030' && !q('#pCats').textContent.includes(${JSON.stringify(fx.cardNumber)})`)), await Q(`return JSON.stringify({title:q('[data-category=cards] .sample-title')?.textContent, detail:q('[data-category=cards] .sample-detail')?.textContent})`));
    check('W6 UI import backing frames cannot reach consent replies', (await invoke('prompt:reply', tabs.wcOf(ip), { id: 'p0', choice: 'add' })).error === 'forbidden');
    await Q("q('#pCancel').click();q('#chooseImport').focus();return true");
    check('351: choose files is keyboard accessible', await Q("return q('#chooseImport').getRootNode().activeElement===q('#chooseImport') && q('#importFiles').multiple && q('#importFiles').accept.includes('.html')"));
    await require('./wave3-ui').selectFixtureFiles(shell,fx);
    check('351: mixed exports preview the readable file and name the oversized one', !!await until(()=>Q("return q('#files').textContent.includes('bookmarks.html') && q('#fileIssues').textContent.includes('large-export.html · File exceeds 20 MB')")));
    check('351: a file selection does not import yet or retain picker state', await Q("return !q('#importFiles').value && q('#s-summary').hidden && !q('#files button').disabled"));
    // By name: an earlier suite can leave a partly imported file listed first.
    await Q("[...q('#files').querySelectorAll('.file')].findLast(n=>n.querySelector('.name').textContent==='bookmarks.html').querySelector('button').click();return true");
    check('351: report shows the one selected category and announces the result', !!await until(()=>Q("return !q('#s-summary').hidden && q('#importResult').textContent==='bookmarks.html · Import complete' && q('#fileIssues').textContent.includes('large-export.html') && q('#importResult').getRootNode().activeElement===q('#importResult') && q('#reportRows').textContent.includes('Bookmarks') && !q('#reportRows').textContent.includes('Passwords')")), await Q("return [q('#importResult').textContent,q('#reportRows').textContent,...[...q('#files').querySelectorAll('.name')].map(n=>n.textContent)]"));
    await Q("q('#importDone').click();return true");
    check('351: Done closes the import tab', !!await until(()=>!tabs.has(ip)));
    ip = tabs.openImport(); await loaded(ip);
    check('351: fresh import has no previous errors or report', !!await until(()=>Q("return !q('#fileIssues').textContent && !q('#stBrowser').textContent && q('#s-summary').hidden && !q('#intoProfile').inert")));
  } finally {
    if (pending) { stop.abort(); await pending; }
    if (ip && tabs.has(ip)) tabs.close(ip); if (tabs.has(before)) tabs.activate(before);
    importer._setOverrides({}); fx.cleanup();
  }
};
