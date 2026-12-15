// Two Docs scenes, using the production shared editor and pane with profile-local fixture records.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), store = require('../docs').of(profile), chat = require('../chat-store').of(profile);
  const saved = { theme: plugins.data.theme, active: tabs.activeId() }, chatId = 'd9d9d9d9d9d9d9d9'; let tab, docTab, wc, dwc, doc;
  try {
    doc = store.add({ title: 'A quieter web', markdown: '# Research report\n\nA focused browser keeps the source close and gives ideas room to develop.\n\n## Findings\n\n| Principle | Recommendation |\n|---|---|\n| Context | Keep research beside the conversation |\n| Ownership | Let the owner edit every draft |\n| Continuity | Keep versions as the report develops |\n\n## Next steps\n\n- [x] Review the sources\n- [x] Compare the findings\n- [ ] Share the finished report\n\n> Good research leaves a clear trail.\n\n```js\nconst report = { status: "ready", sources: 3 };\n```' }, 'ai', chatId);
    await chat.ready; chat._chats().unshift({ id: chatId, title: 'A quieter web', at: Date.now(), createdAt: Date.now(), provider: '', model: '', messages: [
      { id: 'docs-owner', role: 'user', text: 'Research what makes a browser feel focused and put the findings in a doc.', at: Date.now() },
      { id: 'docs-reply', role: 'assistant', text: 'The report is ready. It covers context, editable drafts, and keeping a clear research trail.', docs: [{ id: doc.id, title: doc.title }], at: Date.now(), toolSteps: [{ kind: 'read', title: 'Research sources', host: 'fieldnotes.test', state: 'done' }] }
    ] });
    tab = tabs.create({ url: require('../tabs').CHAT_URL }); await loaded(tab); wc = tabs.wcOf(tab);
    await until('W9 Docs chat renderer', () => wc.executeJavaScript("typeof viewer!=='undefined'&&!!window.epochDocs"));
    plugins.configure({ theme: 'dot-dark' }); await until('W9 Docs dark', () => wc.executeJavaScript("document.documentElement.dataset.epochTheme==='dot-dark'"));
    await fit(wc, tabs.viewOf(tab).getBounds());
    if (!await wc.executeJavaScript(`openChat('${chatId}')`)) throw Error('W9 Docs chat bind failed');
    const opened = await wc.executeJavaScript(`epochChat.openLink('epoch://docs/${doc.id}', '${chatId}')`);
    if (!opened.ok) throw Error('W9 Docs link failed: ' + (opened.error || opened.message));
    await until('W9 Docs pane ready', () => wc.executeJavaScript("document.body.classList.contains('viewer-open')&&!!document.querySelector('#viewerContent .doc-markdown table')&&!!document.querySelector('.doc-chip')"));
    await sleep(settle);
    const error = await wc.executeJavaScript("document.getElementById('status').textContent");
    if (error) throw Error('W9 Docs viewer status: ' + error);
    await shoot(p + 'w9-docs-report-dark');
    const W = require('../profiles').windowOf(profile);
    docTab = require('../docs').open(W, doc.id).tabId; await loaded(docTab); dwc = tabs.wcOf(docTab); await fit(dwc, tabs.viewOf(docTab).getBounds());
    plugins.configure({ theme: 'dot-light' }); await until('W9 Docs light editor ready', () => dwc.executeJavaScript("document.documentElement.dataset.epochTheme==='dot-light'&&!!window.docsEditor&&document.querySelector('.doc-title').value==='A quieter web'"));
    await dwc.executeJavaScript('docsEditor.focus();true'); await sleep(settle); await shoot(p + 'w9-docs-edit-light');
  } finally {
    for (const content of [wc, dwc]) if (content && !content.isDestroyed()) await unfit(content).catch(() => {});
    for (const current of [wc, dwc]) if (current && !current.isDestroyed()) await current.executeJavaScript('document.activeElement?.blur();true').catch(() => {});
    if (doc) await until('Docs scene focus released', () => !store.editing(doc.id));
    await chat.remove(chatId); if (doc && store.has(doc.id)) store.remove(doc.id);
    for (const id of [docTab, tab]) if (id && tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(saved.active)) tabs.activate(saved.active); plugins.configure({ theme: saved.theme });
  }
};
