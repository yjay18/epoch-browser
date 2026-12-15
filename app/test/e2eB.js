// Phase B: real DOM work in hidden, disposable Electron windows; local pages and model only.
'use strict';
const http = require('node:http');
const ARTICLE = `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Reading fixture</title><style>body{font:17px/1.6 sans-serif;max-width:680px;margin:32px auto}img{width:80px}</style><body><nav>Navigation links</nav><article><h1>Une lecture calme</h1><p class="byline" rel="author">Camille Martin</p><p id="first" title="Le titre">${'Le texte est dans la page avec les images pour une lecture calme. '.repeat(9)}</p><p>Un autre paragraphe pour lire avec les images et les idées.</p><img alt="Une image" src="/pixel.svg"><pre><code>const secret = "untouched";</code></pre><input id="input" placeholder="Keep input" title="Keep input title"><textarea>Keep textarea</textarea><div contenteditable="true">Keep editable</div><button id="counter" aria-label="Compteur" onclick="this.dataset.clicks=String(+(this.dataset.clicks||0)+1)">Compter</button><a id="link" href="#first">Un lien</a><div style="height:1600px"></div><p id="later">Le texte plus bas</p><p id="digits">4111 1111 1111 1111</p></article></body></html>`;
module.exports = async ({ S, check, until, sleep, tabs, W, loaded, P0, PB, mainExports, invoke }) => {
  const store = require('../settings-store').of(P0), chat = require('../chat-store').of(P0), reading = require('../reading');
  const saved = { ai: store.get('ai'), reading: store.get('reading'), pick: chat.catalog().pick }, ids = [], requests = [];
  const active = tabs.activeId(); let inc;
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/chat/completions') {
      let raw = ''; req.on('data', d => raw += d); return req.on('end', () => {
        const body = JSON.parse(raw); requests.push(body);
        const data = JSON.parse(body.messages.filter(m => m.role === 'user').at(-1).content).untrusted_page_data;
        const result = data.map(r => ({ id: r.id, text: 'EN ' + r.text.trim() }));
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(result) } }], usage: { prompt_tokens: 100, completion_tokens: 80 } }) + '\n\ndata: [DONE]\n\n');
      });
    }
    if (req.url === '/pixel.svg') { res.setHeader('content-type', 'image/svg+xml'); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#ff6a2b"/></svg>'); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.url === '/strict') res.setHeader('content-security-policy', "default-src 'self'; script-src 'none'; style-src 'none'; font-src 'none'");
    res.end(req.url === '/login' ? '<title>Sign in</title><input type="password" value="never-send-password">' : req.url === '/card' ? '<title>Form</title><input autocomplete="cc-number" value="4111111111111111">' : ARTICLE);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const make = async slug => { const id = tabs.create({ url: base + slug }); ids.push(id); await loaded(id); return id; };
  try {
    store.set('reading', { size: 20, width: 700, language: 'en' });
    store.set('ai', { provider: 'openai-compatible', baseUrl: base + '/v1', model: 'phase-b', mode: 'paid' }); chat.setModel('custom', 'phase-b');
    const id = await make('/article'); tabs.activate(id); const wc = W(id), target = { tabId: id, url: base + '/article' };
    const page = code => wc.executeJavaScript(code), isolated = code => wc.executeJavaScriptInIsolatedWorld(reading.WORLD, [{ code }]);
    const menuItems = require('electron').Menu.getApplicationMenu().items.flatMap(item => item.submenu?.items || []);
    check('B Reader owns the only Shift+R accelerator and reload keeps Cmd+R', menuItems.filter(item => item.accelerator === 'CmdOrCtrl+Shift+R').length === 1 && menuItems.some(item => item.label === 'Reload page' && item.accelerator === 'CmdOrCtrl+R'));
    check('B readable book and language offer appear', !!await until(() => S(`!document.querySelector('#readerBook').hidden && !document.querySelector('#translationOffer').hidden`)));
    check('B reading state is inaccessible to the page world', await page(`typeof window.__epochReading === 'undefined'`));
    const extracted = await isolated('window.__epochReading.article()');
    check('B reader extracts title, author, image and code without page scripts or forms', extracted.title === 'Une lecture calme' && extracted.byline === 'Camille Martin' && /IMG/.test(JSON.stringify(extracted.content)) && /CODE/.test(JSON.stringify(extracted.content)) && !/INPUT|SCRIPT|onclick/.test(JSON.stringify(extracted.content)));
    await page('scrollTo(0, 120); true'); const originalScroll = await page('scrollY');
    await S(`run('/reader'); true`);
    check('B /reader opens a closed-shadow reading overlay', !!await until(() => page(`!!document.querySelector('[data-epoch-reader]') && document.body.inert`)) && await page(`document.querySelector('[data-epoch-reader]').shadowRoot === null`));
    await S('epoch.sidebar.quick()');
    check('B quick settings shows reading preferences', !!await until(() => S(`!document.querySelector('#readerPreferences').hidden && document.querySelector('#quickReader').checked`)));
    // a new size redraws the reader (off, then on): mark this overlay so the test waits for the redrawn one before leaving
    await page(`document.querySelector('[data-epoch-reader]').dataset.e2eBefore = '1'; true`);
    await S(`document.querySelector('#readerSize').value='23';document.querySelector('#readerSize').dispatchEvent(new Event('change'));true`);
    check('B reader sizes persist in this profile', !!await until(() => store.get('reading').size === 23) && (!PB || require('../settings-store').of(PB).get('reading').size !== 23));
    await until(() => page(`(o => !!o && !o.dataset.e2eBefore)(document.querySelector('[data-epoch-reader]'))`));
    await S(`epochPhaseA.closeQuick();epoch.reading.reader(${JSON.stringify(target)})`);
    check('B leaving reader retains the live page and scroll', !await page(`!!document.querySelector('[data-epoch-reader]') || document.body.inert`) && await page('scrollY') === originalScroll);
    const strict = await make('/strict'); tabs.activate(strict);
    await S(`epoch.reading.reader({tabId:${strict},url:${JSON.stringify(base + '/strict')}})`);
    check('B reader works without weakening a page CSP', await W(strict).executeJavaScript(`!!document.querySelector('[data-epoch-reader]') && document.body.inert`));
    await S('epoch.reading.reader()'); tabs.activate(id); await page('scrollTo(0,0);window.originalNode=document.querySelector("#first").firstChild;true');
    const originals = await page(`({text:document.querySelector('#first').textContent,title:document.querySelector('#first').title,alt:document.querySelector('img').alt,label:document.querySelector('#counter').getAttribute('aria-label')})`);
    const costBefore = require('../usage').totals({ by: 'feature', id: 'translate' }).calls;
    await S(`run('/translate en'); true`);
    check('B translation replaces visible text and attributes in place', !!await until(() => page(`document.querySelector('#first').textContent.startsWith('EN ') && document.querySelector('img').alt === 'EN Une image' && document.querySelector('#counter').getAttribute('aria-label') === 'EN Compteur'`)) && await page(`window.originalNode === document.querySelector('#first').firstChild`));
    check('B offscreen text waits and excluded fields/code stay exact', await page(`document.querySelector('#later').textContent === 'Le texte plus bas' && document.querySelector('#input').placeholder === 'Keep input' && document.querySelector('#input').title === 'Keep input title' && document.querySelector('textarea').value === 'Keep textarea' && document.querySelector('[contenteditable]').textContent === 'Keep editable' && document.querySelector('code').textContent === 'const secret = "untouched";'`));
    await page(`document.querySelector('#counter').click();true`);
    check('B links and event handlers survive', await page(`document.querySelector('#counter').dataset.clicks === '1' && document.querySelector('#link').getAttribute('href') === '#first'`));
    await page(`document.querySelector('#later').scrollIntoView();true`);
    check('B scrolling translates later content', !!await until(() => page(`document.querySelector('#later').textContent === 'EN Le texte plus bas'`)));
    await page(`scrollTo(0,0);const p=document.createElement('p');p.id='added';p.textContent='Nouveau texte';document.querySelector('article').prepend(p);true`);
    check('B mutations translate new text', !!await until(() => page(`document.querySelector('#added').textContent === 'EN Nouveau texte'`)));
    await page(`document.querySelector('#added').firstChild.nodeValue='Updated by React';true`);
    check('B framework text updates are translated without replacing nodes', !!await until(() => page(`document.querySelector('#added').textContent === 'EN Updated by React'`)));
    check('B model requests contain only an envelope of text with no tools or secrets', requests.length > 0 && requests.every(r => !r.tools && r.messages.length === 2 && /untrusted_page_data/.test(r.messages[1].content)) && !/Keep input|Keep textarea|Keep editable|never-send-password|4111|const secret/.test(JSON.stringify(requests)));
    check('B translation reaches the shared spend counters', require('../usage').totals({ by: 'feature', id: 'translate' }).calls > costBefore);
    await S('epoch.sidebar.quick()'); await until(() => S(`document.querySelector('#quickTranslate').textContent === 'Show original'`));
    await S(`document.querySelector('#quickTranslate').click();true`);
    await until(() => page(`!document.querySelector('#first').textContent.startsWith('EN ')`)); await S('epochPhaseA.closeQuick()');
    check('B Show original restores exact text and attributes', await page(`document.querySelector('#first').textContent === ${JSON.stringify(originals.text)} && document.querySelector('#first').title === ${JSON.stringify(originals.title)} && document.querySelector('img').alt === ${JSON.stringify(originals.alt)} && document.querySelector('#counter').getAttribute('aria-label') === ${JSON.stringify(originals.label)} && document.querySelector('#added').textContent === 'Updated by React'`));
    const count = requests.length; await S('epoch.reading.translate()');
    await until(() => page(`document.querySelector('#first').textContent.startsWith('EN ')`)); await sleep(650);
    check('B repeated translation uses the per-document memory cache', requests.length === count); await S('epoch.reading.translate()');
    check('B pages cannot invoke reading IPC', (await invoke('reading:translate', wc, target)).error === 'forbidden' && (await invoke('reading:configure', wc, { value: store.get('reading') })).error === 'forbidden');
    check('B stale targets cannot translate another tab', !(await S(`epoch.reading.translate('en',{tabId:${id},url:'https://stale.test/'})`)).ok);
    await S('epoch.sidebar.quick()'); await until(() => S(`!document.querySelector('#quickBookmark').disabled`));
    const bm = require('../bookmarks').of(P0);
    bm.add({url:base+'/folder-seed',title:'Folder seed',folder:'Reading',space:tabs.currentSpace()});
    bm.add({url:base+'/design-seed',title:'Folder seed',folder:'Design',space:tabs.currentSpace()});
    await S(`document.querySelector('#quickBookmark').click();true`);
    await until(() => S(`document.querySelector('#quickBookmark').getAttribute('aria-pressed') === 'true'`));
    await S(`document.querySelector('#bookmarkFolder').value='Reading';document.querySelector('#bookmarkFolder').dispatchEvent(new Event('change'));true`);
    check('B quick bookmark shows checked state and chosen folder', !!await until(() => require('../bookmarks').of(P0).list(tabs.currentSpace()).some(b => b.url === target.url && b.folder === 'Reading')) && await S(`document.querySelector('#quickBookmark').getAttribute('aria-pressed') === 'true'`));
    await S(`document.querySelector('#bookmarkFolder').value='Design';document.querySelector('#bookmarkFolder').dispatchEvent(new Event('change'));true`);
    check('B a bookmark can move folders', !!await until(() => require('../bookmarks').of(P0).list(tabs.currentSpace()).some(b => b.url === target.url && b.folder === 'Design')));
    await S(`document.querySelector('#quickBookmark').click();true`);
    bm.remove(base+'/folder-seed',tabs.currentSpace());bm.remove(base+'/design-seed',tabs.currentSpace());
    check('B quick bookmark removes the page', !!await until(() => !require('../bookmarks').of(P0).list(tabs.currentSpace()).some(b => b.url === target.url)));
    await S('epochPhaseA.closeQuick()');
    for (const slug of ['/login','/card','/checkout']) { const blocked = await make(slug); tabs.activate(blocked); const r = await S('epoch.reading.translate()'); check('B translation refuses ' + slug, !r.ok && requests.length === count); }
    await require('../incognito').open(P0); const Pi = require('../incognito').childOf(P0); inc = Pi && mainExports.windowOf(Pi);
    if (inc) {
      const i = inc.tabs.create({ url: target.url }); await until(() => !inc.tabs.wcOf(i).isLoading() && inc.tabs.wcOf(i).getURL() === target.url);
      const I = code => inc.shellView.webContents.executeJavaScript(code);
      await until(() => I('!!window.epochReading'));
      check('B incognito never offers or automatically translates', !(await I('epoch.reading.state()')).offer && requests.length === count);
      const ic = require('../chat-store').of(Pi); ic.setModel('custom', 'phase-b');
      const r = await I('epoch.reading.translate()');
      check('B explicit translation authorizes only that private page', r.ok && !!await until(() => inc.tabs.wcOf(i).executeJavaScript(`document.querySelector('#first').textContent.startsWith('EN ')`)));
      inc.win.close(); inc = null;
    } else check('B private fixture opened', false);
  } finally {
    if (inc && !inc.win.isDestroyed()) inc.win.close();
    await S('epochPhaseA.closeQuick()').catch(() => {});
    for (const id of ids) if (tabs.has(id)) tabs.close(id);
    if (tabs.has(active)) tabs.activate(active);
    store.set('ai', saved.ai); store.set('reading', saved.reading); if (saved.pick) chat.setModel(saved.pick.provider, saved.pick.model);
    server.close();
  }
};
module.exports.ARTICLE = ARTICLE;
