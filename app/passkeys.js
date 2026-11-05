// Electron 45's roaming security-key account selection. Platform passkeys are unavailable (ARCHITECTURE.md 126).
'use strict';
async function select(details, prompt, incognito = false) {
  if (incognito || !details?.frame || !Array.isArray(details.accounts) || !details.accounts.length) return;
  const url = details.frame.url;
  const choices = details.accounts.slice(0, 20).map((a, i) => ({ id: String(i), label: String(a.name || a.displayName || 'Account').slice(0, 100) }));
  const answer = await prompt({ kind: 'passkey', origin: String(details.relyingPartyId).slice(0, 253), text: 'Choose a passkey', choices: [...choices, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' });
  if (details.frame.isDestroyed?.() || details.frame.url !== url) return;
  return choices.some(c => c.id === answer) ? details.accounts[Number(answer)].credentialId : undefined;
}
function register(ctx) {
  require('./spaces').onSession((ses, _id, P) => {
    ses.on('select-webauthn-account', (event, details, callback) => {
      // 45 uses positional details for account selection; always settle, including prompt/navigation failures.
      const pc = ctx.forProfile ? ctx.forProfile(P) : ctx;
      Promise.resolve().then(() => select(details, req => pc.prompt(req), P.incognito)).then(id => callback(id), () => callback());
    });
  });
}
module.exports = { select, register };
if (require.main === module) {
  const a = require('node:assert/strict');
  (async () => {
    const d = { frame: { url: 'https://example.test' }, relyingPartyId: 'example.test', accounts: [{ name: 'Ann', credentialId: 'a' }] };
    a.equal(await select(d, async () => '0'), 'a');
    a.equal(await select(d, async () => 'bad'), undefined);
    a.equal(await select(d, async () => { d.frame.url = 'https://evil.test'; return '0'; }), undefined);
    a.equal(await select(d, () => a.fail('incognito prompt'), true), undefined);
    console.log('passkeys self-check ok');
  })().catch(e => { console.error(e); process.exitCode = 1; });
}
