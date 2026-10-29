// macOS system dictation for the chat composer. Electron 45 accepts Menu.sendActionToFirstResponder('startDictation:')
// without throwing (probed in round-4 integration), but the call returns void and says nothing about whether dictation
// started, so the chat page shows a fallback when no text arrives (chat.js, 8 s). Test modes never start it.
'use strict';
const REASON = 'Dictation is only available in the macOS app.';
const HELP = "Dictation didn't start · check System Settings › Keyboard › Dictation";
let testMode = false;
function capability() {
  const Menu = require('electron').Menu; // a path string under plain Node: unsupported
  const supported = !testMode && process.platform === 'darwin' && typeof Menu?.sendActionToFirstResponder === 'function';
  return supported ? { ok: true, supported, help: HELP } : { ok: true, supported: false, reason: REASON };
}
async function start(wc) {
  if (!capability().supported) return { ok: false, error: 'unsupported', message: REASON };
  wc.focus();
  await wc.executeJavaScript("document.getElementById('input').focus(); true");
  try { require('electron').Menu.sendActionToFirstResponder('startDictation:'); }
  catch { return { ok: false, error: 'dictation-failed', message: HELP }; }
  return { ok: true };
}
function register(ctx) {
  testMode = !!ctx.isTest;
  ctx.handle('chat:dictation-state', capability, 'chat');
  ctx.handle('chat:dictation', (_p, { sender }) => start(sender), 'chat');
}
module.exports = { capability, start, register, HELP };
