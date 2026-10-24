// Save-login detection + credential fill. MAIN fills username/password into the page's own fields; the model/renderer
// only ever learns "signed in as <username>" or a failure reason — never the password, never card/payment fields.
// Main process; Electron is required inside functions. OWNER: VAULT builder (pass 4). Contract: ARCHITECTURE.md 16.
// Self-check: node autofill.js
'use strict';

// A page's submitted-credential capture lives in isolated world 1001 as window.__dotLastSubmit; main reads it on the
// next main-frame navigation. Payment forms are ignored (never offer to save). These regexes classify fields.
const PAYMENT = /card.?(num|no)|credit.?card|cvv|cvc|csc|\bexp(iry|iration)?\b|iban|routing|account.?number/i;
const USERNAME = /user|email|login|account|phone/i;

/** Would a submitted form look like a sign-in (a password field, no payment fields)? Pure. */
function isLoginForm({ hasPassword, fieldNames = [] } = {}) {
  if (!hasPassword) return false;
  return !fieldNames.some(n => PAYMENT.test(String(n)));
}

/** TODO(VAULT): on each main-frame load of a web tab, inject a capture-phase submit listener into isolated world 1001
 *  (via tabs.wcOf(id).executeJavaScriptInIsolatedWorld) that records a candidate {origin, username, password} into
 *  window.__dotLastSubmit for a login form only; never for a payment form. Main reads it here. */
function onNavigated(/* tabId, url */) {}

/** TODO(VAULT): after a submit is detected, offer to save through ctx.prompt({kind:'login', ...}); on "save", vault.save. */
function offerSave(/* { tabId, origin, username } */) {}

/**
 * AI / MCP sign-in tool: Dot itself fills the vault credential for `site` into the page's fields (main-driven, isolated
 * world 1001). The model gets back only "signed in as <username>" or a failure reason. Refuses to fill any payment field.
 * TODO(VAULT): implement with vault.secret(id) (never returned to the renderer) + a page fill snippet.
 * @returns {Promise<{ok:true, username:string}|{ok:false, error:string, message:string}>}
 */
async function login(/* { site, page } */) { return { ok: false, error: 'internal', message: 'autofill not built yet' }; }

/** register(ctx): keeps ctx for ctx.prompt/send. No IPC of its own (save-offer uses the shared prompt card). */
function register(ctx) { register.ctx = ctx; }

module.exports = { PAYMENT, USERNAME, isLoginForm, onNavigated, offerSave, login, register };

// node autofill.js : the pure login-vs-payment classifier.
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.ok(isLoginForm({ hasPassword: true, fieldNames: ['email', 'password'] }));
  assert.ok(!isLoginForm({ hasPassword: false, fieldNames: ['email'] }));
  assert.ok(!isLoginForm({ hasPassword: true, fieldNames: ['cardNumber', 'cvv', 'password'] })); // payment: never offered
  assert.ok(PAYMENT.test('cc-number') === false && PAYMENT.test('card number'));
  console.log('autofill stub self-check ok');
}
