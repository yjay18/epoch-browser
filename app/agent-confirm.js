// Shared card/native answer race. Electron is injected so Node checks never send real notifications.
'use strict';
function question({ win, Notification, body, focus, settle, timeoutMs = 60000, signal, force = false, buttons = false }) {
  let done = false, notice = null, timer = null;
  const close = () => {
    if (done) return;
    done = true; clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    win.removeListener?.('blur', onBlur);
    try { notice?.close(); } catch {}
  };
  const answer = yes => { if (done) return false; close(); settle(yes === true); return true; };
  const abort = () => answer(false);
  const onBlur = () => show(true);
  if (timeoutMs > 0) timer = setTimeout(abort, timeoutMs);
  const show = (blurred = false) => { try {
    if (!done && !notice && (force || blurred || !win.isFocused() || win.isMinimized() || !win.isVisible()) && Notification?.isSupported()) {
      notice = new Notification({ title: 'Epoch needs your OK', body, actions: [{ type: 'button', text: 'Yes' }, ...(buttons ? [{ type: 'button', text: 'No' }] : [])], closeButtonText: 'No', hasReply: false });
      notice.on('action', (event, index) => { if ((event?.actionIndex ?? index) === 0) answer(true); else if (buttons && (event?.actionIndex ?? index) === 1) answer(false); });
      notice.on('click', () => { if (!done) focus(); });
      // macOS exposes the same close event for the No button and a swipe; ambiguous dismissals must keep waiting.
      // Routine notifications have an explicit No action; other questions keep their in-app No.
      notice.on('close', () => {});
      notice.show();
    }
  } catch {} }; // notification failures must leave the card working
  if (signal?.aborted) { abort(); return { answer, close }; }
  signal?.addEventListener('abort', abort, { once: true });
  win.on?.('blur', onBlur); show();
  return { answer, close };
}
module.exports = { question };

if (require.main === module) {
  const assert = require('node:assert/strict'), { EventEmitter } = require('node:events');
  (async () => {
    const notices = [], answers = [], focused = [];
    class FakeNotification extends EventEmitter {
      static isSupported() { return true; }
      constructor(options) { super(); this.options = options; notices.push(this); }
      show() { this.shown = true; }
      close() { this.closed = true; this.emit('close', {}); }
    }
    const ask = (focusedWindow, extra = {}) => question({ win: Object.assign(new EventEmitter(), { isFocused: () => focusedWindow, isVisible: () => true, isMinimized: () => false }),
      Notification: FakeNotification, body: 'Fill the sign-up form on example.com?', settle: x => answers.push(x), focus: () => focused.push(true), ...extra });
    let q = ask(true);
    assert.equal(notices.length, 0, 'focused: card only'); q.answer(false);
    const blurWin = Object.assign(new EventEmitter(), { isFocused: () => true, isVisible: () => true, isMinimized: () => false });
    q = ask(true, { win: blurWin }); blurWin.emit('blur');
    assert.equal(notices.length, 1, 'losing focus while a card waits raises a notification');
    blurWin.emit('blur'); assert.equal(notices.length, 1, 'only one notification'); q.answer(false);
    assert.equal(blurWin.listenerCount('blur'), 0, 'settlement removes the blur listener');
    notices.length = 0; answers.pop();
    q = ask(false);
    let n = notices.at(-1);
    assert.equal(n.shown, true, 'unfocused: card and notification');
    assert.deepEqual(n.options, { title: 'Epoch needs your OK', body: 'Fill the sign-up form on example.com?', actions: [{ type: 'button', text: 'Yes' }], closeButtonText: 'No', hasReply: false });
    n.emit('close', {}); n.emit('close', { reason: 'timedOut' });
    assert.equal(answers.length, 1, 'dismissal does not answer');
    n.emit('action', { actionIndex: 9 }); assert.equal(answers.length, 1, 'only the Yes action can approve');
    n.emit('click', {}); assert.equal(focused.length, 1, 'body focuses the card without answering');
    n.emit('action', { actionIndex: 0 }); assert.equal(q.answer(false), false, 'notification wins');
    assert.equal(n.closed, true); assert.deepEqual(answers, [false, true]);
    q = ask(false); n = notices.at(-1); q.answer(false); n.emit('action', {}, 0);
    assert.deepEqual(answers, [false, true, false], 'card wins and withdraws notification'); assert.equal(n.closed, true);
    for (const state of ['minimized', 'hidden']) {
      q = ask(true, { win: { isFocused: () => true, isMinimized: () => state === 'minimized', isVisible: () => state !== 'hidden' } });
      assert.equal(notices.at(-1).closed, undefined, state + ' gets a notification'); q.answer(false);
    }
    q = ask(false, { timeoutMs: 5 }); await new Promise(r => setTimeout(r, 15));
    assert.equal(answers.at(-1), false, 'timeout means no'); assert.equal(q.answer(true), false);
    const ctrl = new AbortController(); q = ask(false, { signal: ctrl.signal }); ctrl.abort(); assert.equal(q.answer(true), false);
    q = ask(false, { Notification: null }); q.answer(false);
    q = ask(false); n = notices.at(-1); q.close(); n.emit('action', {}, 0); assert.equal(n.closed, true, 'revoked questions cannot answer');
    console.log('agent-confirm self-check ok');
  })().catch(e => { console.error(e); process.exitCode = 1; });
}
