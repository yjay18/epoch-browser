// Electron exposes dispatch, but no responder capability check or local-dictation attestation.
'use strict';
const REASON = 'Electron 45 cannot verify startDictation: support or on-device dictation; microphone and voice mode stay hidden.';
function capability() { return { ok: true, supported: false, reason: REASON }; }
async function start(wc) {
  if (!capability().supported) return { ok: false, error: 'unsupported', message: REASON };
  wc.focus();
  await wc.executeJavaScript("document.getElementById('input').focus(); true");
  require('electron').Menu.sendActionToFirstResponder('startDictation:');
  return { ok: true };
}
function register(ctx) {
  ctx.handle('chat:dictation-state', capability, 'chat');
  ctx.handle('chat:dictation', (_p, { sender }) => start(sender), 'chat');
}
module.exports = { capability, start, register };
