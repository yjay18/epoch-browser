// Shared hidden-native interaction checks for the Notes workspace, native panel and chat doc host.
'use strict';
const { replace } = require('./docs-input-fixture');
module.exports = async ({ wc, store, id, check, until, label, selector = '.doc-editor' }) => {
  const run = code => wc.executeJavaScript(code), sel = JSON.stringify(selector);
  // sendInputEvent takes Electron accelerator names (Right, Down) and is queued apart from insertText, so wait for its keyup.
  const key = async (keyCode, modifiers = []) => {
    const seen = await run("window.epochKeyups ??= (addEventListener('keyup', () => window.epochKeyups++, true), 0)");
    wc.focus(); for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode, modifiers });
    await until(() => run(`window.epochKeyups > ${seen}`));
  };
  const type = async text => { wc.focus(); await wc.insertText(text); };
  await run(replace(selector, '', true)); await type('## '); await type('Live heading');
  check(label + ' line shortcut edits the heading in place', await run(`document.querySelector(${sel}).querySelector('h2')?.textContent==='Live heading'`));
  await key('Enter'); await type('**Strong** *emphasis* `inline` ~~strike~~');
  check(label + ' inline Markdown converts while typing', await run(`(()=>{const e=document.querySelector(${sel});return !!e.querySelector('strong')&&!!e.querySelector('em')&&!!e.querySelector('code.ic')&&!!e.querySelector('s')})()`));
  await key('Enter'); await type('Keyboard formatting');
  await run(`(()=>{const p=document.querySelector(${sel}).querySelector('p:last-child'),r=document.createRange();r.selectNodeContents(p);const s=window.getSelection();s.removeAllRanges();s.addRange(r);return true;})()`);
  await key('B', ['meta']); await key('I', ['meta']); await key('E', ['meta']);
  check(label + ' Cmd+B/I/E formats the selection', await run(`!!document.querySelector(${sel}).querySelector('strong em code')`));
  await key('E', ['meta']); await key('K', ['meta']);
  await run("document.querySelector('.doc-link-dialog input').value='https://example.test/notes';document.querySelector('.doc-link-dialog form').requestSubmit();true");
  check(label + ' Cmd+K adds a safe link', !!await until(() => run(`!!document.querySelector(${sel}).querySelector('a[href="https://example.test/notes"]')&&!document.querySelector('.doc-link-dialog')`)));
  await key('Right'); await key('Enter'); await type('/task');

  check(label + ' slash menu filters blocks', await run(`!document.querySelector(${sel}).nextElementSibling.hidden&&document.querySelector(${sel}).nextElementSibling.textContent==='Task list'`));
  await key('Down'); await key('Enter'); await type('Finish the draft');
  await key('Tab'); check(label + ' Tab nests the task', await run(`document.querySelector(${sel}).querySelector('[data-type=task]').dataset.indent==='2'`));
  await key('Tab', ['shift']);
  await run(`document.querySelector(${sel}).querySelector('input[type=checkbox]').click();true`);
  check(label + ' task checkbox saves inline with its label', !!await until(() => store.get(id).markdown.includes('- [x] Finish the draft')));
  const expected = '## Live heading\n\n**Strong** *emphasis* `inline` ~~strike~~\n\n***[Keyboard formatting](https://example.test/notes)***\n\n- [x] Finish the draft';
  check(label + ' formatted link paragraph survives the later edits', store.get(id).markdown === expected, store.get(id).markdown);
  check(label + ' autosave creates an owner revision', store.get(id).revisions.at(-1)?.by === 'owner');
  check(label + ' retains the focus lock after autosave', store.editing(id));
  let refused = false; try { store.update(id, { append: '\nAI must wait' }, 'ai'); } catch (e) { refused = e.message === require('../docs').EDITING; }
  check(label + ' refuses AI while focused with edits', refused);
  const serialized = await run(`(()=>{const e=document.querySelector(${sel});const s=window.getSelection();const r=document.createRange();r.selectNodeContents(e);s.removeAllRanges();s.addRange(r);const data=new DataTransfer();e.dispatchEvent(new ClipboardEvent('copy',{clipboardData:data,bubbles:true,cancelable:true}));return data.getData('text/plain');})()`);
  // In-memory and promise-shaped like Electron 45's clipboard: tests never touch the owner's clipboard.
  const { clipboard } = require('electron'), real = { writeText: clipboard.writeText, readText: clipboard.readText }; let copied = null;
  clipboard.writeText = async text => { copied = text; }; clipboard.readText = async () => copied;
  try {
    await run(`document.querySelector(${sel}).closest('.docs-host').querySelector('.docs-actions button').click();true`);
    const clipboardMatches = !!await until(async () => await clipboard.readText() === serialized), savedMatches = serialized === store.get(id).markdown;
    check(label + ' Copy markdown equals serialized text', clipboardMatches && savedMatches, { clipboardMatches, savedMatches });
  } finally { Object.assign(clipboard, real); }
  await key('Z', ['meta']); check(label + ' document undo restores the checkbox', !!await until(() => !store.get(id).markdown.includes('- [x]')));
  await key('Z', ['meta', 'shift']); check(label + ' document redo restores the checkbox', !!await until(() => store.get(id).markdown.includes('- [x]')));
  await run(`document.querySelector(${sel}).blur();true`); await until(() => !store.editing(id));
};
