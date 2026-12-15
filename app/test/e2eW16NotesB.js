// Hidden harness profile only: exercise organisation in both the Notes tab and retained native panel.
'use strict';
const { replace } = require('./docs-input-fixture');
const { renderer, releasePanel } = require('./notes-harness');
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const docs = require('../docs'), store = docs.of(P0), W = mainExports.windowOf(P0), sidebar = require('../sidebar'), settings = require('../settings-store').of(P0);
  const saved = { sidebar: settings.get('sidebar'), prefs: store.workspace().preferences, active: tabs.activeId() }, ids = [], templateIds = []; let tab, observe = async () => ({ tab });
  const verify = async (label, ok) => { check(label, ok, ok ? undefined : await observe()); };
  const must = async (label, fn) => { const ok = !!await until(fn); await verify('W16 B ' + label, ok); if (!ok) throw Error(label); };
  try {
    await verify('W16 B window stays hidden', !W.win.isVisible()); store.preferences({ sidebarHidden: false, collapsed: [] }); tab = docs.open(W).tabId; await loaded(tab);
    for (const surface of ['tab', 'panel']) {
      let wc = tabs.wcOf(tab);
      if (surface === 'panel') { settings.set('sidebar', { ...saved.sidebar, enabled: true, notes: true }); sidebar.open(W, '$notes'); W.win.emit('resize'); await must('panel loads', () => W.notesView && !W.notesView.webContents.isLoading()); wc = W.notesView.webContents; }
      const N = renderer(wc), click = (selector, text) => N(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(selector)})].find(b=>b.textContent===${JSON.stringify(text)});if(!b)throw Error('Missing button');b.click();return true})()`);
      await N("window.EpochDocs.resume();window.__w16Keys=[];addEventListener('keydown',e=>__w16Keys.push({key:e.key,code:e.code}),true);window.__w16Errors=[];addEventListener('error',e=>__w16Errors.push(e.message));addEventListener('unhandledrejection',e=>__w16Errors.push(String(e.reason?.stack||e.reason)));true");
      observe = async () => ({ surface, tab, active: tabs.activeId(), notes: store.list(), trash: store.trash(), renderer: await N("({url:location.href,ready:document.readyState,editor:!!window.docsEditor,pending:window.docsEditor?.pending(),title:document.querySelector('.doc-title')?.value,readOnly:document.querySelector('.doc-title')?.readOnly,inert:document.querySelector('#docsPage')?.inert,search:document.querySelector('.notes-search')?.value,selected:[...document.querySelectorAll('.notes-tree [aria-selected=true]')].map(n=>({id:n.dataset.id,key:n.dataset.key})),status:[...document.querySelectorAll('.doc-status,.notes-toast')].filter(n=>!n.hidden).map(n=>n.textContent),dialogs:[...document.querySelectorAll('dialog[open]')].map(n=>n.textContent),errors:window.__w16Errors,markdown:window.docsEditor?.markdown,active:document.activeElement?.outerHTML,menu:{hidden:document.querySelector('.doc-slash')?.hidden,label:document.querySelector('.doc-slash')?.getAttribute('aria-label'),choices:[...document.querySelectorAll('.doc-slash button')].map(n=>n.textContent)},keys:window.__w16Keys})").catch(e => ({ error: e.message })) });
      const back = async () => { if (surface === 'panel') { await N("document.querySelector('.notes-back')?.click();true"); await must(surface + ' back to tree', () => N("!document.querySelector('.notes-sidebar').hidden")); } };
      const selected = id => N(`new URL(location.href).searchParams.get('id')==='${id}'&&!!window.docsEditor`);
      const select = async id => { await back(); await N("document.querySelector('.notes-search').value='';document.querySelector('.notes-search').dispatchEvent(new Event('input'));true"); await must(surface + ' tree row ' + id, () => N(`!!document.querySelector('.notes-tree [data-id="${id}"]')`)); await N(`document.querySelector('.notes-tree [data-id="${id}"]').click();true`); await must(surface + ' selection ' + id, () => selected(id)); };
      const source = store.add({ title: 'W16 ' + surface + ' source', markdown: '#organise/demo [[W16 ' + surface + ' target]] [[W16 ' + surface + ' missing]]' }), target = store.add({ title: 'W16 ' + surface + ' target', markdown: '#work\n\nDay {{date}} at {{time}}' }); ids.push(source.id, target.id);
      await select(source.id);
      await back(); await N(`document.querySelector('.notes-tree [data-id="${source.id}"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:70,clientY:180}));true`); await click('.notes-menu button', 'Pin');
      await must(surface + ' pinned shortcut retains folder row', () => N(`document.querySelectorAll('.notes-tree [data-id="${source.id}"]').length===2&&!!document.querySelector('[data-key=pinned]')`));
      await select(source.id); await click('.docs-actions button', 'More'); await click('.notes-menu button', 'Unpin'); await must(surface + ' More unpins', () => !store.get(source.id).pinned);
      await back(); await must(surface + ' tag list', () => N("[...document.querySelectorAll('.notes-tags button')].some(b=>b.textContent==='#organise/demo')")); await click('.notes-tags button', '#organise/demo');
      await verify('W16 B ' + surface + ' tag click filters', await N(`document.querySelector('.notes-search').value==='#organise/demo'&&!!document.querySelector('.notes-tree [data-id="${source.id}"]')&&!document.querySelector('.notes-tree [data-id="${target.id}"]')`));
      await select(source.id); await verify('W16 B ' + surface + ' editor chips', await N("!!document.querySelector('.doc-tag')&&document.querySelectorAll('.doc-wikilink').length===2"));
      await N("[...document.querySelectorAll('.doc-wikilink')].find(n=>n.textContent.includes('target')).click();true"); await must(surface + ' link stays in surface', () => N(`new URL(location.href).searchParams.get('id')==='${target.id}'`));
      await must(surface + ' backlinks', () => N(`[...document.querySelectorAll('.notes-backlinks button')].some(b=>b.textContent===${JSON.stringify(source.title)})`));
      await N(`document.querySelector('.doc-title').value=${JSON.stringify(target.title + ' renamed')};document.querySelector('.doc-title').dispatchEvent(new Event('input'));document.querySelector('.doc-title').blur();docsEditor.flush()`);
      await verify('W16 B ' + surface + ' rename updates references with revision', store.get(source.id).markdown.includes('[[' + target.title + ' renamed]]') && store.get(source.id).revisions.at(-1).markdown === source.markdown);
      await select(source.id); await N("[...document.querySelectorAll('.doc-wikilink')].find(n=>n.textContent.includes('missing')).click();true"); await click('.notes-organise-body button', 'Create note');
      const missing = await until(() => store.list().find(d => d.title === 'W16 ' + surface + ' missing')); if (missing) ids.push(missing.id); await verify('W16 B ' + surface + ' missing link creates note', !!missing);
      if (missing) await must(surface + ' created link selection', () => selected(missing.id));
      await select(source.id); await N(replace('.doc-editor', '')); await N('docsEditor.focus();true'); wc.focus(); await wc.insertText('[[');
      await must(surface + ' link autocomplete', () => N("!document.querySelector('.doc-slash').hidden&&document.querySelector('.doc-slash').getAttribute('aria-label')==='Link note'")); wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
      await must(surface + ' autocomplete inserts before blur', () => N("/^\\[\\[.+\\]\\]$/.test(docsEditor.markdown)&&document.querySelector('.doc-slash').hidden"));
      await N('document.activeElement.blur();docsEditor.flush()');
      await verify('W16 B ' + surface + ' Enter inserts note link', /^\[\[.+\]\]$/.test(store.get(source.id).markdown));
      await select(target.id); await click('.docs-actions button', 'More'); await click('.notes-menu button', 'Save as template'); await must(surface + ' saves template', () => store.templates.list().some(t => !t.builtin && t.title === target.title + ' renamed')); const own = store.templates.list().find(t => !t.builtin && t.title === target.title + ' renamed'); templateIds.push(own.id);
      await back(); await click('.notes-create-actions button', 'New from template'); await must(surface + ' template picker', () => N("[...document.querySelectorAll('.notes-organise-dialog h2')].some(h=>h.textContent==='New from template')")); await click('.notes-organise-body button', own.title);
      const made = await until(() => store.list().find(d => d.id !== target.id && d.title === own.title)); if (made) ids.push(made.id); await verify('W16 B ' + surface + ' template fills placeholders', !!made && !/\{\{(?:date|time)\}\}/.test(store.get(made.id).markdown));
      if (made) await must(surface + ' created template selection', () => selected(made.id));
      await back(); await click('.notes-create-actions button', 'New from template'); await must(surface + ' template controls', () => N("!!document.querySelector('.notes-organise-row')"));
      await N(`(()=>{const row=[...document.querySelectorAll('.notes-organise-row')].find(r=>r.firstChild.textContent===${JSON.stringify(own.title)});[...row.querySelectorAll('button')].find(b=>b.textContent==='Rename').click();return true})()`);
      await N("document.querySelector('.notes-organise-dialog:last-of-type input').value='W16 renamed template';document.querySelector('.notes-organise-dialog:last-of-type form').requestSubmit();true"); await must(surface + ' template rename', () => store.templates.list().some(t => t.id === own.id && t.title === 'W16 renamed template'));
      await must(surface + ' refreshed template picker', () => N("[...document.querySelectorAll('.notes-organise-row')].some(r=>r.firstChild.textContent==='W16 renamed template')"));
      await N("(()=>{const row=[...document.querySelectorAll('.notes-organise-row')].find(r=>r.firstChild.textContent==='W16 renamed template');[...row.querySelectorAll('button')].find(b=>b.textContent==='Delete').click();return true})()");
      await verify('W16 B ' + surface + ' template waits for confirmation', store.templates.list().some(t => t.id === own.id)); await click('.notes-organise-dialog:last-of-type .notes-organise-body button', 'Delete template'); await must(surface + ' template deleted', () => !store.templates.list().some(t => t.id === own.id)); await N("document.querySelector('.notes-organise-dialog:last-of-type').lastChild.click();true");
      await select(source.id); await click('.docs-actions button', 'Delete'); await must(surface + ' reversible delete needs no confirmation', () => !store.has(source.id)); await verify('W16 B ' + surface + ' Trash hidden from tools', !store.list().some(d => d.id === source.id));
      await back(); await click('.notes-sidebar button', 'Trash'); await must(surface + ' Trash lists deleted note', () => N(`[...document.querySelectorAll('.notes-organise-row')].some(r=>r.firstChild.textContent===${JSON.stringify(source.title)})`));
      await N(`(()=>{const row=[...document.querySelectorAll('.notes-organise-row')].find(r=>r.firstChild.textContent===${JSON.stringify(source.title)});[...row.querySelectorAll('button')].find(b=>b.textContent==='Restore').click();return true})()`); await must(surface + ' Restore', () => store.has(source.id)); await N("document.querySelector('.notes-organise-dialog:last-of-type').lastChild.click();true");
      await select(source.id); await click('.docs-actions button', 'Delete'); await must(surface + ' second delete', () => !store.has(source.id)); await back(); await click('.notes-sidebar button', 'Trash'); await must(surface + ' second Trash list', () => N("!!document.querySelector('.notes-organise-row')"));
      await N(`(()=>{const row=[...document.querySelectorAll('.notes-organise-row')].find(r=>r.firstChild.textContent===${JSON.stringify(source.title)});[...row.querySelectorAll('button')].find(b=>b.textContent==='Delete forever').click();return true})()`);
      await verify('W16 B ' + surface + ' permanent delete waits', store.trash().some(d => d.id === source.id)); await click('.notes-organise-dialog:last-of-type .notes-organise-body button', 'Delete forever'); await must(surface + ' permanent delete', () => !store.trash().some(d => d.id === source.id)); await N("document.querySelector('.notes-organise-dialog:last-of-type').lastChild.click();true");
      const discarded = store.add({ title: 'W16 ' + surface + ' discard', markdown: '' }); ids.push(discarded.id); store.remove(discarded.id);
      await click('.notes-sidebar button', 'Trash'); await must(surface + ' Empty trash available', () => N("[...document.querySelectorAll('.notes-organise-body button')].some(b=>b.textContent==='Empty trash')")); await click('.notes-organise-body button', 'Empty trash');
      await verify('W16 B ' + surface + ' Empty trash waits for confirmation', store.trash().some(d => d.id === discarded.id)); await click('.notes-organise-dialog:last-of-type .notes-organise-body button', 'Empty trash'); await must(surface + ' Empty trash purges', () => !store.trash().length); await N("document.querySelector('.notes-organise-dialog:last-of-type').lastChild.click();true");
      const channels = ['pin', 'tags', 'trash', 'trash-restore', 'hard-delete', 'empty-trash', 'templates', 'template-save', 'template-rename', 'template-delete', 'template-create']; for (const name of channels) await verify('W16 B ' + surface + ' malformed IPC ' + name, !(await invoke('docs:' + name, wc, { unexpected: true })).ok);
    }
  } catch (error) {
    throw new Error(error.message + ' :: ' + JSON.stringify(await observe()), { cause: error });
  } finally {
    await S('epochPhaseA.closeQuick();true').catch(() => {}); sidebar.close(W);
    if (W.notesView && !W.notesView.webContents.isDestroyed()) await releasePanel(W.notesView.webContents);
    if (tab && tabs.has(tab)) { tabs.close(tab, { quiet: true }); await until(() => !tabs.has(tab)); }
    for (const id of ids) { if (store.has(id)) store.remove(id); if (store.trash().some(d => d.id === id)) store.hardDelete(id); }
    for (const id of templateIds) if (store.templates.list().some(t => t.id === id)) store.templates.remove(id);
    settings.set('sidebar', saved.sidebar); store.preferences(saved.prefs); if (tabs.has(saved.active)) tabs.activate(saved.active);
  }
};
