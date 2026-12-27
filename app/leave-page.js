// Closing a page the owner used asks first when the page objects (beforeunload), as Chrome does. Epoch closes pages at
// once, so it runs the page's own handlers beforehand and shows the question a navigation shows.
'use strict';
const used = new WeakSet(); // webContents clicked or typed in since their document loaded
const agreed = new Set(); // §457: those that may go, until they do
const HOLD_MS = 10000; // ponytail: longer than a window needs to save its notes and chats; a slower one asks once more
let holding;
/** §457: pages that may go but are still open ask again: the owner stayed on another one, or they were not closed after all. */
function again() { for (const wc of agreed) used.add(wc); agreed.clear(); }
const PROBE = `(() => { const e = document.createEvent('BeforeUnloadEvent'); e.initEvent('beforeunload', false, true);
  window.dispatchEvent(e); return e.defaultPrevented || !!e.returnValue; })()`;

/** An input-event: a click or a key makes the page one that may ask; a shortcut such as ⌘W does not. */
function input(wc, i) {
  if (['mouseDown', 'touchEnd'].includes(i.type) || ['rawKeyDown', 'keyDown'].includes(i.type) && !(i.modifiers || []).some(m => /control|meta|command/i.test(m))) used.add(wc);
}
/** did-navigate: a new document starts over. */
const fresh = wc => { used.delete(wc); agreed.delete(wc); };
/** The page's frames; none once its process is gone, so a crashed tab still closes at once. */
const framesOf = wc => { try { return wc.mainFrame.framesInSubtree || []; } catch { return []; } };
/** Does any frame of the page object? One that stays silent for half a second does not hold the owner. */
function objects(wc) {
  return new Promise(done => {
    const timer = setTimeout(done, 500, false), end = answer => { clearTimeout(timer); done(answer); };
    Promise.all(framesOf(wc).map(async frame => {
      try { if (await frame.executeJavaScript(PROBE) === true) end(true); } catch {}
    })).then(() => end(false));
  });
}
/** @returns {boolean} true: leave the page */
const ask = (win, host) => require('electron').dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Leave', 'Stay'],
  defaultId: 1, cancelId: 1, message: `Leave ${host}?`, detail: 'Changes you made may not be saved.' }) === 0;
const asking = new WeakMap(); // webContents -> its answer on the way: closing a tab and quitting at once ask one question
/** @param {(wc:object) => boolean} question brings the page forward and asks. @returns {Promise<boolean>} false: the owner stays */
function mayClose(wc, question) {
  if (!asking.has(wc)) asking.set(wc, answer(wc, question).finally(() => asking.delete(wc)));
  return asking.get(wc);
}
async function answer(wc, question) {
  if (wc.isDestroyed() || !used.has(wc)) return true;
  if (await objects(wc) && !wc.isDestroyed()) { let leave = true; try { leave = question(wc); } catch {} if (!leave) { again(); return false; } } // a question that cannot be shown holds nothing
  used.delete(wc); // answered: it asks again only after the owner goes on using it, or stays
  agreed.add(wc);
  clearTimeout(holding); holding = setTimeout(again, HOLD_MS); holding.unref?.();
  return true;
}
module.exports = { input, fresh, used: wc => used.has(wc) && framesOf(wc).length > 0, mayClose, ask };

if (require.main === module) (async () => {
  const assert = require('node:assert/strict');
  const page = (...answers) => ({ isDestroyed: () => false,
    mainFrame: { framesInSubtree: answers.map(a => ({ executeJavaScript: () => (typeof a === 'function' ? a() : Promise.resolve(a)) })) } });
  let asked = 0; const stay = () => { asked++; return false; }, leave = () => { asked++; return true; };
  const untouched = page(true);
  assert.equal(await mayClose(untouched, stay), true); assert.equal(asked, 0, 'a page nobody used never asks');
  input(untouched, { type: 'rawKeyDown', modifiers: ['meta'] });
  assert.equal(await mayClose(untouched, stay), true, 'the closing shortcut is not a use of the page');
  const form = page(false, true); input(form, { type: 'keyDown' });
  assert.equal(await mayClose(form, stay), false, 'a frame objects and the owner stays');
  assert.equal(await mayClose(form, leave), true); assert.equal(asked, 2);
  assert.equal(await mayClose(form, stay), true, 'answered: not asked twice'); assert.equal(asked, 2);
  input(form, { type: 'keyDown' }); assert.deepEqual(await Promise.all([mayClose(form, stay), mayClose(form, leave)]), [false, false], 'two closes at once share one question'); assert.equal(asked, 3);
  assert.equal(await mayClose(form, leave), true, 'the next close asks again'); assert.equal(asked, 4);
  const other = page(true); input(form, { type: 'keyDown' }); input(other, { type: 'keyDown' });
  assert.equal(await mayClose(form, leave), true); assert.equal(await mayClose(other, stay), false); assert.equal(asked, 6);
  assert.equal(await mayClose(form, stay), false, 'the owner stayed on another page, so nothing closed and this one asks again'); assert.equal(asked, 7);
  assert.equal(await mayClose(form, leave), true); fresh(form); assert.equal(await mayClose(other, stay), false); assert.equal(used.has(form), false, 'not a page that has loaded another document since');
  assert.equal(await mayClose(other, leave), true); other.isDestroyed = () => true;
  const { mock } = require('node:test'), late = page(true); input(late, { type: 'keyDown' }); mock.timers.enable({ apis: ['setTimeout'] });
  try {
    assert.equal(await mayClose(late, leave), true); mock.timers.tick(HOLD_MS - 1); assert.equal(used.has(late), false);
    mock.timers.tick(1); assert.equal(used.has(late), true, 'it may go but was not closed: it asks again');
  } finally { mock.timers.reset(); }
  asked = 4;
  input(form, { type: 'mouseDown' }); fresh(form); assert.equal(used.has(form), false, 'a new document starts over');
  const quiet = page(false, () => { throw Error('gone'); }, () => Promise.reject(Error('gone'))); input(quiet, { type: 'mouseDown' });
  assert.equal(await mayClose(quiet, stay), true, 'no objection, no question');
  const hung = page(() => new Promise(() => {})); input(hung, { type: 'mouseDown' });
  const at = Date.now(); assert.equal(await mayClose(hung, stay), true); assert.ok(Date.now() - at < 2000, 'a hung page does not hold the owner');
  const half = page(() => new Promise(() => {}), true); input(half, { type: 'mouseDown' });
  assert.equal(await mayClose(half, stay), false, 'one frame\'s objection counts while another hangs'); assert.equal(asked, 5);
  const torn = page(true); input(torn, { type: 'keyDown' });
  assert.equal(await mayClose(torn, () => { throw Error('no window'); }), true, 'a question that cannot be shown never blocks closing');
  const crashed = { isDestroyed: () => false, get mainFrame() { throw Error('Render frame was disposed'); } }; input(crashed, { type: 'mouseDown' });
  assert.equal(module.exports.used(crashed), false); assert.equal(await mayClose(crashed, stay), true, 'a crashed page closes');
  console.log('leave-page self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
