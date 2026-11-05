// Hidden throwaway-profile UI and a scripted loopback chat model; no owner files or live provider.
'use strict';
const http = require('node:http');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const docs = require('../docs'), store = docs.of(P0), chatModule = require('../chat-store'), chat = chatModule.of(P0), settings = require('../settings-store').of(P0), W = mainExports.windowOf(P0);
  const saved = { prefs: store.workspace().preferences, ai: settings.get('ai'), chat: settings.get('chat'), active: tabs.activeId(), folders: new Set(store.workspace().folders.map(f => f.id)), docs: new Set(store.list().map(d => d.id)) };
  let notesTab, chatTab, chatId, phase = 0, title = 'Suggested research'; const suggestedPath = 'W10 suggested research/Browsers'; const requests = [];
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<title>Notes fixture</title>'); }
    let raw = ''; req.on('data', b => raw += b); req.on('end', () => {
      const body = JSON.parse(raw); requests.push(body);
      const delta = phase++ === 0 ? { tool_calls: [{ index: 0, id: 'notes-tool', function: { name: 'doc_create', arguments: JSON.stringify({ title, markdown: '# Findings\n\nLoopback evidence.', folder: suggestedPath, suggest_folder: suggestedPath }) } }] } : { content: 'Saved.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 20 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    check('W10 Notes windows stay hidden', !W.win.isVisible()); store.preferences({ sidebarHidden: false, collapsed: [], autoSort: true, sort: 'updated' });
    const opened = await S("run('/notes')"); notesTab = opened?.tabId || tabs.activeId(); await loaded(notesTab); const wc = tabs.wcOf(notesTab), N = code => wc.executeJavaScript(code);
    check('W10 /notes opens the workspace', !!await until(() => N("!!document.querySelector('.notes-tree')&&document.querySelector('.notes-heading h1')?.textContent==='Notes'")));
    check('W10 /notes reuses the Notes tab', (await S("run('/notes')")).tabId === notesTab);
    const command = await S("run('/meetings')"); check('W10 /meetings keeps the meeting-notes route', !!tabs.list().tabs.find(t => t.url === 'dot://notes')); if (command?.tabId) tabs.close(command.tabId, { quiet: true }); tabs.activate(notesTab);
    await N("document.querySelector('[aria-label=\"Notes menu\"]').click();[...document.querySelectorAll('.notes-menu button')].find(b=>b.textContent==='New folder').click();true");
    await N("document.querySelector('.notes-dialog input').value='Workspace fixture';document.querySelector('.notes-dialog form').requestSubmit();true");
    const folder = await until(() => store.workspace().folders.find(f => f.name === 'Workspace fixture')); check('W10 creates a folder through the sidebar menu', !!folder);
    const doc = store.add({ title: 'Drag fixture', markdown: '# Notes\n\nA movable doc.' });
    await until(() => N(`!!document.querySelector('[data-id="${doc.id}"]')`)); await N(`document.querySelector('[data-id="${doc.id}"]').click();true`);
    await until(() => N("!!window.docsEditor&&document.querySelector('.doc-title')?.value==='Drag fixture'"));
    await require('./e2eW11Editor')({ wc, store, id: doc.id, check, until, label: 'Notes workspace' });
    await until(() => N(`!!document.querySelector('[data-id="${doc.id}"]')&&!!document.querySelector('[data-id="${folder.id}"]')`));
    await N(`{const from=document.querySelector('[data-id="${doc.id}"]'),to=document.querySelector('[data-id="${folder.id}"]'),dataTransfer=new DataTransfer();from.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer}));to.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer}));to.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));}true`);
    check('W10 drops a doc into a folder', !!await until(() => store.get(doc.id).folderId === folder.id));
    await N(`document.querySelector('[data-id="${folder.id}"]').focus();true`); wc.focus(); wc.sendInputEvent({ type: 'keyDown', keyCode: 'F2' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'F2' });
    await until(() => N("!!document.querySelector('.notes-dialog[open] input')"));
    await N("document.querySelector('.notes-dialog input').value='Renamed fixture';document.querySelector('.notes-dialog form').requestSubmit();true");
    check('W10 F2 renames the folder', !!await until(() => store.workspace().folders.find(f => f.id === folder.id)?.name === 'Renamed fixture'));
    await until(() => N("!document.querySelector('.notes-dialog[open]')"));
    await N(`document.querySelector('[data-id="${folder.id}"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:70,clientY:180}));[...document.querySelectorAll('.notes-menu button')].find(b=>b.textContent==='Delete').click();true`);
    check('W10 folder deletion moves docs up', !!await until(() => !store.workspace().folders.some(f => f.id === folder.id) && store.get(doc.id).folderId === null));
    await until(() => N("document.querySelector('.notes-toast button')?.textContent==='Undo'")); await N("document.querySelector('.notes-toast button').click();true");
    check('W10 folder Undo restores filing', !!await until(() => store.workspace().folders.some(f => f.id === folder.id) && store.get(doc.id).folderId === folder.id));
    chatModule._setDeps({ keys: { get: () => 'synthetic-notes-key', readyFor: async () => {} } }); settings.set('ai', { ...saved.ai, provider: 'openai-compatible', model: 'w10-notes-model', baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', mode: 'paid' }); settings.set('chat.readPages', false);
    const previous = tabs.list().tabs.find(t => t.internal === 'chat'); if (previous) { tabs.close(previous.id, { quiet: true }); if (!await until(() => !tabs.has(previous.id))) throw Error('Previous Chat did not close'); }
    chatTab = tabs.create({ url: require('../tabs').CHAT_URL }); await loaded(chatTab); const cwc = tabs.wcOf(chatTab), C = code => cwc.executeJavaScript(code);
    await until(() => C("typeof send==='function'&&!!window.DotDocs"));
    await C("newChat();S.provider='custom';S.model='w10-notes-model';$('input').value='Create research in Notes';send();true");
    await until(() => C('!!S.chatId&&!S.busy&&!S.live'), 30000); chatId = await C('S.chatId'); const ai = await until(() => store.list().find(d => d.title === title));
    check('W10 missing AI folder stays Unsorted with a suggestion', !!ai && ai.folderId === null && ai.folderSuggestion === suggestedPath && !store.workspace().folders.some(f => f.name === 'W10 suggested research'));
    check('W10 sidebar marks the suggested doc', !!await until(() => N(`!!document.querySelector('[data-id="${ai.id}"] .notes-suggestion-marker')`)));
    check('W10 chat cannot approve suggestions', (await invoke('docs:suggestion-approve', cwc, { id: ai.id, suggestion: suggestedPath })).error === 'forbidden');
    check('W10 chat viewer keeps the compact editor', !!await until(() => C("!!document.querySelector('#viewerContent .doc-markdown')&&!document.querySelector('#viewerContent .notes-sidebar')")));
    tabs.activate(notesTab); await N(`document.querySelector('[data-id="${ai.id}"]').click();true`);
    check('W10 open doc shows its suggestion and owner actions', !!await until(() => N(`!document.querySelector('.notes-suggestion').hidden&&document.querySelector('.notes-suggestion span').textContent==='Suggested folder: ${suggestedPath}'&&document.querySelector('.notes-suggestion-create').textContent==='Create and move'&&document.querySelector('.notes-suggestion button:last-child').textContent==='Dismiss'`)));
    await N("document.querySelector('.notes-suggestion-create').click();true");
    check('W10 synthetic click cannot create suggested folders', store.get(ai.id).folderId === null && !store.workspace().folders.some(f => f.name === 'W10 suggested research'));
    const point = await N("(()=>{const r=document.querySelector('.notes-suggestion-create').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()");
    wc.focus(); wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
    check('W10 owner Create and move creates the missing path and moves the doc', !!await until(() => require('../docs-folders').folderPath(store.workspace().folders, store.get(ai.id).folderId) === suggestedPath && !store.get(ai.id).folderSuggestion));
    check('W10 approval clears the row and sidebar marker', !!await until(() => N(`document.querySelector('.notes-suggestion').hidden&&!document.querySelector('[data-id="${ai.id}"] .notes-suggestion-marker')`)));
    phase = 0; title = 'Filed research'; tabs.activate(chatTab); await C("$('input').value='Create research in the existing folder';send();true"); await until(() => C('!S.busy&&!S.live'), 30000);
    const filed = await until(() => store.list().find(d => d.title === title));
    check('W10 AI files into an existing path', !!filed && require('../docs-folders').folderPath(store.workspace().folders, filed.folderId) === suggestedPath);
    check('W10 workspace filing toast offers Undo', !!await until(() => N(`!document.querySelector('.notes-toast').hidden&&document.querySelector('.notes-toast').textContent.includes('Filed in ${suggestedPath}')&&!!document.querySelector('.notes-toast button')`)));
    tabs.activate(notesTab); await N("document.querySelector('[aria-label=\"Notes menu\"]').click();[...document.querySelectorAll('.notes-menu button')].find(b=>b.textContent==='Auto-sort new docs').click();true");
    check('W10 sidebar toggle disables auto-sort', !!await until(() => store.workspace().preferences.autoSort === false));
    phase = 0; title = 'Unsorted research'; tabs.activate(chatTab); await C("$('input').value='Create another research doc';send();true"); await until(() => C('!S.busy&&!S.live'), 30000);
    const unsorted = await until(() => store.list().find(d => d.title === title)); check('W10 auto-sort off ignores the model folder and suggestion', !!unsorted && unsorted.folderId === null && !unsorted.folderSuggestion);
    const selectedTab = docs.open(W, doc.id).tabId; if (selectedTab !== notesTab) { tabs.close(notesTab, { quiet: true }); await until(() => !tabs.has(notesTab)); notesTab = selectedTab; } await loaded(notesTab); const swc = tabs.wcOf(notesTab);
    check('W10 doc URL selects the workspace doc', !!await until(() => swc.executeJavaScript(`document.querySelector('.doc-title')?.value==='Drag fixture'&&document.querySelector('[data-id="${doc.id}"]')?.getAttribute('aria-selected')==='true'&&!!document.querySelector('.notes-sidebar')`)));
    const webTab = tabs.create({ url: 'http://127.0.0.1:' + server.address().port + '/' });
    for (const channel of ['docs:workspace', 'docs:preferences', 'docs:folder-create', 'docs:folder-update', 'docs:folder-delete', 'docs:move', 'docs:undo', 'docs:meetings', 'docs:suggestion-approve', 'docs:suggestion-dismiss']) check('W10 rejects web sender ' + channel, (await invoke(channel, tabs.wcOf(webTab), {})).error === 'forbidden'); tabs.close(webTab, { quiet: true });
    check('W10 model requests stayed on the loopback fixture', requests.length >= 6 && requests.some(r => r.tools?.some(t => t.function?.name === 'doc_move')));
  } finally {
    if (chatId) { await chat.stop(chatId); await chat.remove(chatId); }
    for (const id of [chatTab, notesTab]) if (id && tabs.has(id)) { tabs.close(id, { quiet: true }); await until(() => !tabs.has(id)); }
    for (const d of store.list()) if (!saved.docs.has(d.id)) store.remove(d.id);
    for (const f of store.workspace().folders.slice().reverse()) if (!saved.folders.has(f.id)) store.folderDelete(f.id);
    store.preferences(saved.prefs); settings.set('ai', saved.ai); settings.set('chat', saved.chat); chatModule._setDeps(null); if (tabs.has(saved.active)) tabs.activate(saved.active);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
