// Inert clipboard input for hidden Docs/Notes fixtures; uses the production paste handler.
'use strict';
exports.replace = (selector, markdown, focus = false) => `(() => {
  const e = document.querySelector(${JSON.stringify(selector)}); e.focus();
  const range = document.createRange(); range.selectNodeContents(e); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
  const data = new DataTransfer(); data.setData('text/plain', ${JSON.stringify(markdown)});
  e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  ${focus ? '' : 'e.blur();'} return true;
})()`;
