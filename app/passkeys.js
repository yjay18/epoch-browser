// Electron 45's native WebAuthn path. Signing capabilities come from the running app, never page text or settings.
'use strict';
function options(entitlements = {}) {
  const group = (entitlements['keychain-access-groups'] || []).find(g => /^[A-Z0-9]{10}\.com\.yuuv\.dotbrowser(?:\.webauthn)?$/.test(g));
  return { ...(group ? { touchID: { keychainAccessGroup: group, promptReason: 'sign in to $1' } } : {}), platformPasskeys: entitlements['com.apple.developer.web-browser.public-key-credential'] === true };
}
function entitlements(app) {
  try {
    const { execFileSync } = require('node:child_process');
    const bundle = require('node:path').resolve(app.getAppPath().split('/Contents/')[0]);
    if (!bundle.endsWith('.app')) return {};
    const xml = execFileSync('/usr/bin/codesign', ['-d', '--entitlements', ':-', bundle], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 3000 });
    return JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { input: xml, encoding: 'utf8', timeout: 3000 }));
  } catch { return {}; }
}
async function select(details, prompt, incognito = false) {
  if (incognito || !details?.frame || !Array.isArray(details.accounts) || !details.accounts.length) return;
  const url = details.frame.url;
  const choices = details.accounts.slice(0, 20).map((a, i) => ({ id: String(i), label: String(a.name || a.displayName || 'Account').slice(0, 100) }));
  const answer = await prompt({ kind: 'passkey', origin: String(details.relyingPartyId).slice(0, 253), text: 'Choose a passkey', choices: [...choices, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' });
  if (details.frame.isDestroyed?.() || details.frame.url !== url) return;
  return choices.some(c => c.id === answer) ? details.accounts[Number(answer)].credentialId : undefined;
}
function register(ctx) {
  if (process.platform === 'darwin' && !ctx.isTest && typeof ctx.app?.configureWebAuthn === 'function') {
    try { ctx.app.configureWebAuthn(options(entitlements(ctx.app))); } catch {} // native security keys still work
  }
  require('./spaces').onSession((ses, _id, P) => {
    ses.on('select-webauthn-account', (event, details, callback) => {
      // 45 uses positional details for account selection; always settle, including prompt/navigation failures.
      const pc = ctx.forProfile ? ctx.forProfile(P) : ctx;
      Promise.resolve().then(() => select(details, req => pc.prompt(req), P.incognito)).then(id => callback(id), () => callback());
    });
    ses.on('select-webauthn-authenticator', (event, callback) => {
      if (P.incognito) { callback(); return; }
      const pc = ctx.forProfile ? ctx.forProfile(P) : ctx;
      const choices = (event.authenticators || []).map(id => ({ id, label: id === 'touchID' ? 'Touch ID' : 'iCloud passkey' }));
      Promise.resolve().then(() => pc.prompt({ kind: 'passkey', origin: event.relyingPartyId, text: 'Choose a passkey provider', choices: [...choices, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' }))
        .then(id => callback(choices.some(c => c.id === id) ? id : undefined), () => callback());
    });
  });
}
module.exports = { options, select, register };
if (require.main === module) {
  const a = require('node:assert/strict');
  a.deepEqual(options({}), { platformPasskeys: false });
  a.equal(options({ 'com.apple.developer.web-browser.public-key-credential': true }).platformPasskeys, true);
  a.equal(options({ 'keychain-access-groups': ['ABCDEFGHIJ.com.yuuv.dotbrowser.webauthn'] }).touchID.keychainAccessGroup, 'ABCDEFGHIJ.com.yuuv.dotbrowser.webauthn');
  (async () => {
    const d = { frame: { url: 'https://example.test' }, relyingPartyId: 'example.test', accounts: [{ name: 'Ann', credentialId: 'a' }] };
    a.equal(await select(d, async () => '0'), 'a');
    a.equal(await select(d, async () => 'bad'), undefined);
    a.equal(await select(d, async () => { d.frame.url = 'https://evil.test'; return '0'; }), undefined);
    a.equal(await select(d, () => a.fail('incognito prompt'), true), undefined);
    console.log('passkeys self-check ok');
  })().catch(e => { console.error(e); process.exitCode = 1; });
}
