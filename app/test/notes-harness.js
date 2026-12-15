// Hidden disposable Notes fixtures only; preserve script errors and retained-panel lifecycle state.
'use strict';
const errors = new WeakMap();
const snapshot = `({url:location.href,ready:document.readyState,theme:document.documentElement.dataset.epochTheme,
  title:document.querySelector('.doc-title')?.value,editor:!!window.docsEditor,markdown:window.docsEditor?.markdown,
  pending:!!window.docsEditor?.pending(),inert:document.querySelector('#docsPage')?.inert,
  classes:document.querySelector('#docsPage')?.className,active:document.activeElement?.outerHTML,
  rows:[...document.querySelectorAll('.notes-tree [data-key]')].map(n=>({key:n.dataset.key,id:n.dataset.id,selected:n.getAttribute('aria-selected')})),
  menu:{hidden:document.querySelector('.doc-slash')?.hidden,label:document.querySelector('.doc-slash')?.getAttribute('aria-label'),choices:[...document.querySelectorAll('.doc-slash button')].map(n=>n.textContent)},
  status:[...document.querySelectorAll('.doc-status,.notes-toast')].filter(n=>!n.hidden).map(n=>n.textContent)})`;
const state = async wc => !wc || wc.isDestroyed() ? { destroyed: true } : { ...await wc.executeJavaScript(snapshot).catch(error => ({ error: error.message })), scriptError: errors.get(wc) };
function renderer(wc) {
  return async code => {
    // A try statement retains the script's completion value without eval or a CSP exception.
    let result;
    try { result = await wc.executeJavaScript(`try { ${code}\n} catch(error) { ({__notesScriptError:String(error.stack||error)}) }`); }
    catch (error) { result = { __notesScriptError: error.message }; }
    if (result?.__notesScriptError) {
      errors.set(wc, { message: result.__notesScriptError, code });
      throw Error(result.__notesScriptError + ' :: script: ' + code + ' :: ' + JSON.stringify(await state(wc)));
    }
    return result;
  };
}
async function selectPanelNote(wc, id, wait) {
  const run = renderer(wc);
  await wait('Notes panel workspace', () => run("!!window.EpochDocs&&!!document.querySelector('.notes-back')"));
  await run('window.EpochDocs.resume();true');
  await run("if(document.querySelector('#docsPage').classList.contains('notes-focus')) document.querySelector('#docsPage').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true,shiftKey:true,bubbles:true,cancelable:true}));true");
  await run("document.querySelector('.notes-back').onclick()");
  await wait('Notes panel back to tree', () => run("!window.docsEditor&&!document.querySelector('.notes-sidebar').hidden"));
  await run("document.querySelector('.notes-search').value='';document.querySelector('.notes-search').dispatchEvent(new Event('input'));true");
  const selector = '.notes-tree [data-key="doc:' + id + '"]';
  await wait('Notes panel row ' + id, () => run(`!!document.querySelector(${JSON.stringify(selector)})`));
  await run(`document.querySelector(${JSON.stringify(selector)}).click();true`);
  await wait('Notes panel selection ' + id, () => run(`new URL(location.href).searchParams.get('id')===${JSON.stringify(id)}&&!!window.docsEditor&&!document.querySelector('#docsPage').inert`));
}
async function releasePanel(wc) {
  const run = renderer(wc);
  try {
    if (!await run('document.activeElement?.blur();window.EpochDocs.leave()')) throw Error('Notes panel did not save :: ' + JSON.stringify(await state(wc)));
  } finally { await run('window.EpochDocs.resume();true'); }
  await run("document.querySelector('.notes-back').onclick()");
}
module.exports = { renderer, state, selectPanelNote, releasePanel };
