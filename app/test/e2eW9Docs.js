// Scripted loopback model, real owner editor and hidden private window; no live provider or native save dialog.
'use strict';
const { replace } = require('./docs-input-fixture');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const chatModule = require('../chat-store'), chat = chatModule.of(P0), settings = require('../settings-store').of(P0), docs = require('../docs'), store = docs.of(P0), viewer = require('../chat-viewer'), incognito = require('../incognito');
  const agent = require('../agent'), W = mainExports.windowOf(P0), saved = { ai: settings.get('ai'), chat: settings.get('chat'), backgroundAgent: settings.get('backgroundAgent'), active: tabs.activeId(), dock: W.dockOpen };
  let tab, wc, docId, docTab, privateW, privateP, phase = 0, script = [], lastLink = ''; const chats = [], ids = [], requests = [];
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<title>Docs fixture</title>'); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', () => {
      const body = JSON.parse(raw); requests.push(body);
      const tool = body.tools?.length ? script[phase++] : null;
      const delta = tool ? { tool_calls: [{ index: 0, id: 'docs_' + phase, function: { name: tool.name, arguments: JSON.stringify(tool.input) } }] } : { content: 'Report ready.' + (lastLink ? ' [Report](' + lastLink + ')' : '') };
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 20 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
  try {
    check('W9 Docs runner stays hidden', !W.win.isVisible());
    chatModule._setDeps({ keys: { get: () => 'synthetic-docs-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w9-docs-model', baseUrl: base + '/v1', mode: 'paid' }); settings.set('chat.readPages', false);
    // Chat is a singleton per space; a previous suite's save-before-close may still be pending.
    const previousChat = tabs.list().tabs.find(t => t.internal === 'chat');
    if (previousChat) {
      tabs.close(previousChat.id, { quiet: true });
      if (!await until(() => !tabs.has(previousChat.id))) throw Error('Previous Chat tab did not finish closing');
    }
    const chatURL = require('../tabs').CHAT_URL;
    tab = tabs.create({ url: chatURL });
    if (!await until(async () => {
      const current = tabs.wcOf(tab);
      if (!current || current.isDestroyed() || current.isLoading() || current.getURL() !== chatURL || tabs.activeId() !== tab) return false;
      const frame = current.mainFrame;
      if (!await current.executeJavaScript("document.readyState==='complete'&&typeof send==='function'&&!!window.epochDocs&&!!window.EpochDocs")) return false;
      if (tabs.wcOf(tab) !== current || current.isDestroyed() || current.isLoading() || current.getURL() !== chatURL || current.mainFrame !== frame || tabs.activeId() !== tab) return false;
      wc = current; return true;
    }, 10000)) throw Error('Docs Chat page did not finish loading');
    const C = js => wc.executeJavaScript(js);
    script = [{ name: 'doc_create', input: { title: 'Research report', markdown: '# Findings\n\n| Source | Result |\n|---|---|\n| Local fixture | Verified |\n\n<script>window.docsXss=true</script>' } }]; phase = 0;
    await C("newChat();S.provider='custom';S.model='w9-docs-model';$('input').value='Research the local fixture and create a report';send();true");
    check('W9 Docs creates via scripted chat tool', !!await until(() => C('!!S.chatId&&!S.busy&&!S.live'), 30000)); const chatId = await C('S.chatId'); chats.push(chatId);
    const metadata = (await chat.getChat(chatId)).chat.messages.at(-1).docs; docId = metadata?.[0]?.id; ids.push(docId); lastLink = docs.link(docId);
    check('W9 Docs full chat opens report in its pane', !!docId && !!await until(() => C("document.body.classList.contains('viewer-open')&&!!document.querySelector('#viewerContent .doc-markdown h1')")) && viewer.session(P0, chatId, W, wc).state().pages.some(p => p.docId === docId));
    check('W9 Docs hostile HTML stays inert', await C("!window.docsXss&&!document.querySelector('#viewerContent script')&&document.querySelector('#viewerContent .doc-markdown').textContent.includes('<script>')"));
    const editorFixture = store.add({ title: 'Chat editor fixture', markdown: 'Before' }, 'ai', chatId); ids.push(editorFixture.id);
    viewer.session(P0, chatId, W, wc).doc(editorFixture.id);
    await until(() => C("document.querySelector('#viewerContent .docs-host:not([hidden]) .doc-title')?.value==='Chat editor fixture'"));
    await require('./e2eW11Editor')({ wc, store, id: editorFixture.id, check, until, label: 'Chat doc', selector: '#viewerContent .docs-host:not([hidden]) .doc-editor' });
    viewer.session(P0, chatId, W, wc).doc(docId);
    await until(() => C("document.querySelector('#viewerContent .docs-host:not([hidden]) .doc-title')?.value==='Research report'"));
    check('W9 Docs pane keeps the chat page title', await C("document.title==='Chat'"));
    check('W9 Docs chat persists a link chip', await C("!!document.querySelector('.msg.ai .doc-chip')") && metadata[0].title === 'Research report');
    const count = tabs.list().tabs.length; await C("document.querySelector('.doc-chip').click();true"); check('W9 Docs full chat chip focuses the existing pane', tabs.list().tabs.length === count && tabs.activeId() === tab);
    const paneId = viewer.session(P0, chatId, W, wc).state().pages.find(p => p.docId === docId).id;
    await invoke('chat:viewer', wc, { chatId, action: 'promote', id: paneId }); docTab = tabs.list().tabs.find(t => t.url === lastLink)?.id; await loaded(docTab);
    const dwc = tabs.wcOf(docTab), D = js => dwc.executeJavaScript(js); await until(() => D("!!window.docsEditor&&!!document.querySelector('.doc-markdown h1')"));
    check('W9 Docs Open as tab opens the doc route', !!docTab && await D("!!window.epochDocs&&!window.epochChat&&document.title==='Research report'"));
    check('W11 Docs opens directly into its in-place editor', await D("document.querySelector('.doc-editor').isContentEditable&&!document.querySelector('textarea.doc-editor')&&![...document.querySelectorAll('.docs-actions button')].some(b=>b.textContent==='Edit')"));
    await D(replace('.doc-editor', '# Owner edit\n\nAutosaved', true));
    const call = require('../docs-tools').session({ profile: P0, chatId });
    await until(() => store.editing(docId));
    const refused = await call('doc_update', { id: docId, markdown: 'Overwrite' }).then(() => '', e => e.message);
    check('W9 Docs AI refuses focused owner edits', refused === docs.EDITING);
    check('W11 Docs in-place editor autosaves with a revision', !!await until(() => store.get(docId).markdown.includes('Autosaved') && store.get(docId).revisions.length > 0));
    check('W11 Docs keeps its editing lock after autosave while focused', store.editing(docId));
    await D("document.querySelector('.docs-host').addEventListener('keydown',e=>{if(e.metaKey&&e.key.toLowerCase()==='s')window.__docSaveKey=e.defaultPrevented;});true");
    await D(replace('.doc-editor', '# Owner edit\n\nAutosaved\n\nSaved with Cmd+S', true));
    dwc.focus(); for (const type of ['keyDown', 'char', 'keyUp']) dwc.sendInputEvent({ type, keyCode: 'S', modifiers: ['meta'] });
    check('W9 Docs Cmd+S saves through real key events', !!await until(async () => store.get(docId).markdown.endsWith('Saved with Cmd+S') && await D("window.__docSaveKey===true&&document.querySelector('.doc-editor').isContentEditable")));
    dwc.focus(); for (const type of ['keyDown', 'keyUp']) dwc.sendInputEvent({ type, keyCode: 'Escape' });
    check('W11 Docs Escape retains the in-place document', await D("document.querySelector('.doc-editor').isContentEditable&&!document.querySelector('.doc-editor').hidden"));
    await D("document.querySelector('.doc-editor').blur();true"); await until(() => !store.editing(docId));
    tabs.activate(tab); await C("document.querySelector('.doc-chip').click();true");
    script = [{ name: 'doc_update', input: { id: docId, markdown: '# Live update\n\nAI updated the report.' } }]; phase = 0;
    await C("$('input').value='Update the report with the new local findings';send();true");
    check('W9 Docs AI update rerenders both open hosts live', !!await until(async () => await C("!S.busy&&document.querySelector('#viewerContent .doc-markdown h1')?.textContent==='Live update'") && await D("document.querySelector('.doc-markdown h1')?.textContent==='Live update'"), 30000));
    tabs.activate(docTab); await D("[...document.querySelectorAll('.docs-actions button')].find(b=>b.textContent==='Version history').click();true");
    check('W9 Docs history restores and records a new revision', !!await until(() => D("!!document.querySelector('.doc-history button')")) && (await D("document.querySelector('.doc-history button').click();true"), !!await until(() => store.get(docId).markdown.includes('Autosaved'))) && store.get(docId).revisions.at(-1).markdown.includes('Live update'));
    store.update(docId, { title: 'Research report renamed' });
    check('W9 Docs full chat chip follows live rename', !!await until(() => C("document.querySelector('.doc-chip')?.textContent==='▤ Research report renamed'")) && (await chat.getChat(chatId)).chat.messages[1].docs[0].title === 'Research report');
    tabs.activate(tab); await C("$('input').value='@Research';$('input').focus();$('input').setSelectionRange(9,9);$('input').dispatchEvent(new Event('input',{bubbles:true}));true");
    check('W9 Docs @ picker lists a Notes section', !!await until(() => C("!!document.querySelector('#mentionPicker [data-kind=doc]')&&document.querySelector('#mentionPicker').textContent.includes('Notes')")));
    await C("document.querySelector('#mentionPicker [data-kind=doc]').click();true");
    const picked = await C('mention.payload(true)');
    check('W9 Docs @ picker attaches the exact doc', picked.mentions.some(m => m.kind === 'doc' && m.id === docId));
    const owner = store.add({ title: 'Owner attachment', markdown: 'owner-attachment-evidence' }); ids.push(owner.id);
    const rows = await invoke('chat:mentions', wc, {}); check('W9 Docs metadata inventory contains titles only', rows.rows.some(r => r.id === owner.id && r.kind === 'doc' && r.markdown === undefined));
    const attachText = '@Owner attachment Summarise this doc'; phase = 0; script = [{ name: 'doc_update', input: { id: owner.id, append: '\nAttached turn update' } }];
    await C(`$('input').value=${JSON.stringify(attachText)};epochChat.send($('input').value,{chatId:S.chatId,provider:'custom',model:'w9-docs-model',mentions:[{kind:'doc',id:'${owner.id}'}],mentionSpans:[{start:0,end:17}]});true`);
    check('W9 Docs attached owner doc reaches the model and edits without a card', !!await until(() => store.get(owner.id).markdown.includes('Attached turn update'), 30000) && requests.some(r => JSON.stringify(r.messages).includes('owner-attachment-evidence')));
    await until(() => C('!S.busy'), 10000);
    const badTab = tabs.create({ url: base + '/web' }); await loaded(badTab);
    for (const channel of ['docs:list', 'docs:get', 'docs:update', 'docs:save', 'docs:lock']) check('W9 Docs rejects web sender ' + channel, (await invoke(channel, tabs.wcOf(badTab), { id: docId })).error === 'forbidden'); tabs.close(badTab, { quiet: true });
    await S('epoch.chat.open()'); await until(() => W.dock && !W.dock.webContents.isLoading() && W.dock.webContents.executeJavaScript("typeof send==='function'&&!!window.epochDocs"));
    const K = js => W.dock.webContents.executeJavaScript(js); script = [{ name: 'doc_create', input: { title: 'Dock report', markdown: '# Dock report\n\nLocal evidence.' } }]; phase = 0;
    await K("newChat();S.provider='custom';S.model='w9-docs-model';$('input').value='Write a short doc about the fixture';send();true");
    await until(() => K('!!S.chatId&&!S.busy&&!S.live'), 30000); const dockId = await K('S.chatId'); chats.push(dockId); const dockDoc = (await chat.getChat(dockId)).chat.messages.at(-1).docs?.[0]?.id; ids.push(dockDoc);
    const n = tabs.list().tabs.length; await K("document.querySelector('.doc-chip').click();true");
    const dockTab = await until(() => tabs.list().tabs.find(t => t.url === docs.link(dockDoc))); if (dockTab) ids.push({ tab: dockTab.id });
    check('W9 Docs dock chip opens a normal tab without a pane', !!dockTab && tabs.list().tabs.length === n + 1 && await K("!document.querySelector('#chatViewer')"));
    await K(`openChat('${dockId}').then(()=>true)`); check('W9 Docs chip survives conversation reload', await K("!!document.querySelector('.doc-chip')"));
    store.update(dockDoc, { title: 'Dock report renamed' });
    check('W9 Docs dock chip follows live rename', !!await until(() => K("document.querySelector('.doc-chip')?.textContent==='▤ Dock report renamed'")));
    await K(`openChat('${dockId}').then(()=>true)`); check('W9 Docs renamed chip survives conversation reload', await K("document.querySelector('.doc-chip')?.textContent==='▤ Dock report renamed'"));
    store.remove(dockDoc);
    check('W9 Docs deleted chip keeps muted text without link semantics', !!await until(() => K("(()=>{const c=document.querySelector('.doc-chip');return c?.tagName==='SPAN'&&c.textContent==='▤ Dock report renamed'&&!c.hasAttribute('href')&&!c.hasAttribute('role')&&!c.hasAttribute('tabindex')&&!c.onclick&&getComputedStyle(c).cursor==='default';})()")));
    const afterDelete = tabs.list().tabs.length; await K("document.querySelector('.doc-chip').click();true"); check('W9 Docs deleted chip cannot open a tab', tabs.list().tabs.length === afterDelete);
    settings.set('backgroundAgent', { ...saved.backgroundAgent, enabled: true });
    for (const background of [false, true]) {
      tabs.activate(tab); let turn = 0; const title = background ? 'Background report' : 'Command report', before = new Set(tabs.list().tabs.map(t => t.id));
      agent.setProvider({ name: 'docs-fixture', available: () => true, complete: async () => !turn++ ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'report', name: 'doc_create', input: { title, markdown: '# Result' } }] } : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Report ready.' }] } });
      const r = await S(`agent('do',${JSON.stringify('Write a Docs report' + (background ? ' in background tabs' : ''))})`), report = r.docs?.[0]; if (report) ids.push(report.id);
      for (const t of tabs.list().tabs) if (!before.has(t.id)) ids.push({ tab: t.id });
      check('W9 Docs standalone result links its ' + (background ? 'background' : 'command-bar') + ' report', r.ok && report?.title === title && (background ? typeof r.url === 'string' : !Object.hasOwn(r, 'url')) && await S(`document.querySelector('#agentOut .agent-doc')?.getAttribute('href')===${JSON.stringify(docs.link(report.id))}`));
      if (report) { await S("document.querySelector('#agentOut .agent-doc').click();true"); const opened = await until(() => tabs.list().tabs.find(t => t.url === docs.link(report.id))); if (opened) ids.push({ tab: opened.id }); check('W9 Docs standalone result link opens its doc ' + background, !!opened); }
      agent.setProvider(null);
    }
    // Exercise the real tab lifecycle before either blur or the 600 ms timer can save.
    for (const [kind, action] of [['docs', 'reload'], ['docs', 'close'], ['chat', 'close']]) {
      const d = store.add({ title: 'Teardown ' + kind + action, markdown: 'Before' }); ids.push(d.id);
      const id = tabs.create({ url: kind === 'docs' ? require('../tabs').normalizeInput(docs.link(d.id)).url : require('../tabs').CHAT_URL }); ids.push({ tab: id }); await loaded(id);
      const twc = tabs.wcOf(id), T = js => twc.executeJavaScript(js);
      await until(() => T(kind === 'docs' ? '!!window.docsEditor' : '!!window.EpochDocs&&!!window.epochDocs'));
      const selector = kind === 'chat' ? '#viewerContent .docs-host:not([hidden]) .doc-editor' : '.doc-editor';
      if (kind === 'chat') {
        await T(`openChat('${chatId}').then(()=>true)`);
        viewer.session(P0, chatId, W, twc).doc(d.id);
        await until(() => T(`document.querySelector(${JSON.stringify(selector)})?.closest('.docs-host').querySelector('.doc-title').value===${JSON.stringify(d.title)}`));
      }
      await until(() => T(`document.querySelector(${JSON.stringify(selector)})?.hidden===false`));
      await T('window.__teardown=true;true'); await T(replace(selector, 'Pending teardown', true));
      const update = store.update; let failures = 0;
      const observed = async () => ({ tabId: id, present: tabs.has(id), destroyed: twc.isDestroyed(), failures, stored: store.get(d.id), locked: store.editing(d.id),
        renderer: twc.isDestroyed() ? null : await T(`({marker:!!window.__teardown,editors:[...document.querySelectorAll('.doc-editor')].map(e=>({value:e.textContent,readOnly:!e.isContentEditable,hidden:e.hidden,hostHidden:e.closest('.docs-host').hidden,title:e.closest('.docs-host').querySelector('.doc-title')?.value,status:e.closest('.docs-host').querySelector('.doc-status')?.textContent}))})`).catch(e => ({ error: e.message })) });
      store.update = function(id, ...args) { if (id === d.id) { failures++; throw Error('Synthetic failed save'); } return update.call(this, id, ...args); };
      try {
        tabs[action](id);
        const blocked = await until(async () => failures && tabs.has(id) && await T(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});return e&&e.isContentEditable&&e.textContent==='Pending teardown';})()`));
        const ok = !!blocked && store.get(d.id).markdown === 'Before';
        check('W9 Docs failed save blocks ' + kind + ' ' + action, ok, ok ? undefined : await observed());
      } finally { store.update = update; }
      tabs[action](id);
      const closed = !!await until(async () => action === 'close' ? !tabs.has(id) : await T("!window.__teardown&&!!window.docsEditor"));
      const ok = closed && store.get(d.id).markdown === 'Pending teardown' && store.get(d.id).revisions.at(-1)?.markdown === 'Before';
      check('W9 Docs ' + kind + ' ' + action + ' flushes pending text and a revision', ok, ok ? undefined : await observed());
      if (tabs.has(id)) { tabs.close(id, { quiet: true }); await until(() => !tabs.has(id)); }
    }
    tabs.activate(tab);
    agent.setProvider({ name: 'docs-stop-fixture', available: () => true, complete: async () => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'owner-read', name: 'doc_read', input: { id: owner.id } }] }) });
    await S("window.__docStopped=null;agent('do','Read the owner report').then(r=>window.__docStopped=r);true");
    const pendingDoc = await until(() => W.pending.size && require('../takeover').list(P0).find(t => t.ownerKind === 'agent'));
    check('W9 Docs standalone owner read shows a permission prompt', !!pendingDoc);
    if (pendingDoc) await invoke('takeover:stop', W.shellView.webContents, { taskId: pendingDoc.id });
    check('W9 Docs takeover:stop withdraws the production prompt and finishes', !!await until(async () => W.pending.size === 0 && await S("window.__docStopped?.error==='stopped'")));
    agent.setProvider({ name: 'docs-stop-fixture', available: () => true, complete: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Ready.' }] }) });
    check('W9 Docs stopped permission releases the standalone run', (await S("agent('do','Continue the report')")).ok);
    agent.setProvider(null);
    await S('closePanel();true');
    await S('epoch.incognito.open()'); privateP = await until(() => incognito.childOf(P0)); privateW = mainExports.windowOf(privateP);
    const ps = docs.of(privateP), privateTool = require('../docs-tools').session({ profile: privateP, chatId: 'eeeeeeeeeeeeeeee' }), beforeFiles = fs.readdirSync(path.join(P0.dir, 'docs')).sort();
    const pd = await privateTool('doc_create', { title: 'Private report', markdown: 'private-memory-evidence' }); await privateTool('doc_update', { id: pd.id, append: '\nPrivate update' });
    check('W9 Docs private window uses only its memory store', !privateW.win.isVisible() && ps.get(pd.id).markdown.includes('Private update') && !store.has(pd.id) && JSON.stringify(beforeFiles) === JSON.stringify(fs.readdirSync(path.join(P0.dir, 'docs')).sort()));
    const privateTab = privateW.tabs.create({ url: require('../tabs').normalizeInput(docs.link(pd.id)).url }), pwc = privateW.tabs.wcOf(privateTab), Q = js => pwc.executeJavaScript(js);
    await until(() => !pwc.isLoading() && Q('!!window.docsEditor'));
    await Q(replace('.doc-editor', 'Pending window close', true));
    const privateUpdate = ps.update; let privateFailures = 0, privateSaved = '';
    ps.update = () => { privateFailures++; throw Error('Synthetic failed save'); };
    try {
      privateW.win.close();
      check('W9 Docs failed save blocks window close', !!await until(async () => privateFailures && !privateW.docsLeaving && !privateW.win.isDestroyed() && await Q("document.querySelector('.doc-editor').isContentEditable&&document.querySelector('.doc-editor').textContent==='Pending window close'")));
    } finally { ps.update = privateUpdate; }
    ps.update = function(...args) { const d = privateUpdate.apply(this, args); privateSaved = d.markdown; return d; };
    privateW.win.close(); await until(() => !incognito.childOf(P0)); await incognito.closed(privateP); ps.update = privateUpdate;
    check('W9 Docs private window close saves before dropping documents', privateSaved === 'Pending window close' && ps.list().length === 0);
    privateW = null;
    check('W9 Docs model calls stayed on loopback', requests.length > 0 && requests.some(r => r.tools?.some(t => t.function?.name === 'doc_create')));
  } finally {
    if (privateW && !privateW.win.isDestroyed()) privateW.win.close();
    for (const id of chats) { await chat.stop(id); await chat.remove(id); }
    for (const x of ids) if (typeof x === 'string' && store.has(x)) store.remove(x);
    let closeError;
    for (const id of [docTab, tab, ...ids.filter(x => x?.tab).map(x => x.tab)]) if (id && tabs.has(id)) {
      tabs.close(id, { quiet: true });
      if (!await until(() => !tabs.has(id))) closeError ||= Error('Docs tab did not finish closing: ' + id);
    }
    if (tabs.has(saved.active)) tabs.activate(saved.active); if (!saved.dock && W.dockOpen) await S('epoch.chat.toggle()');
    agent.setProvider(null); chatModule._setDeps(null); settings.set('ai', saved.ai); settings.set('chat', saved.chat); settings.set('backgroundAgent', saved.backgroundAgent); server.closeAllConnections(); await new Promise(r => server.close(r));
    if (closeError) throw closeError;
  }
};
