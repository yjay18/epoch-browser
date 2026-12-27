// §174: one-time sign-in codes from the owner's connected mail, found by pattern inside Epoch (never sent to a model).
// Offered only in owner-fill's trusted list after a real click in a code field; nothing is filled without the owner's pick.
'use strict';
const FRESH = 10 * 60000, CACHE = 15000;
const WORD = /\b(code|codes|verif\w*|otp|passcode|one[- ]?time|pin|log[- ]?in|sign[- ]?in|security|2fa|two[- ]factor|confirm\w*|authenticat\w*)\b/i;
/** The code in one message, or ''. Digits (4 to 8, a space or dash allowed between two groups), near a code word. */
function codeOf(m) {
  const text = String(m.subject || '') + ' \n ' + String(m.preview || '');
  if (!WORD.test(text)) return '';
  // shortcut: digit codes only (letter codes such as ABC-DEF are skipped); widen when a real sender needs it
  for (const hit of text.matchAll(/(?<![\w.,:/$€£])(?<!\d-)(\d{3,4}[ -]\d{3,4}|\d{4,8})(?![\w,/%:]|\.\d)/g)) {
    const code = hit[1].replace(/\D/, '');
    if (code.length === 4 && /^(19|20)\d\d$/.test(code)) continue; // a year
    if (code.length < 6 && !/(?<!\b(?:zip|postal|post)[ -])\b(code|pin|otp|passcode)\b\D{0,12}$/i.test(text.slice(Math.max(0, hit.index - 30), hit.index))) continue; // short numbers only right after a code word
    return code;
  }
  return '';
}
/** [{ code, from, at }] newest first, one per message, only from the last ten minutes. */
function codesFrom(messages, now = Date.now()) {
  const out = [];
  for (const m of messages || []) {
    const at = Date.parse(m.date || '');
    if (!Number.isFinite(at) || at > now + 120000 || now - at > FRESH) continue;
    const code = codeOf(m);
    if (code && !out.some(c => c.code === code)) out.push({ code, from: String(m.from || '').slice(0, 80), at });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, 3);
}
const cache = new Map(); // profile id -> { at, codes }
async function recent(P, now = Date.now(), accounts = require('./accounts')) {
  if (!P || P.incognito) return [];
  const hit = cache.get(P.id);
  if (hit && now - hit.at < CACHE) return hit.codes;
  let store; try { store = accounts.of(P); } catch { return []; }
  if (!store.list().some(a => a.kind === 'mail')) return [];
  const codes = codesFrom(await store.mailNow(5), now);
  cache.set(P.id, { at: now, codes });
  return codes;
}
module.exports = { codeOf, codesFrom, recent, _cache: cache };

if (require.main === module) {
  const assert = require('node:assert/strict'), now = Date.parse('2026-11-16T10:00:00Z'), ago = m => new Date(now - m * 60000).toUTCString();
  assert.equal(codeOf({ subject: 'Your verification code', preview: 'Use 482 913 to sign in.' }), '482913');
  assert.equal(codeOf({ subject: 'G-731904 is your Google verification code', preview: '' }), '731904');
  assert.equal(codeOf({ subject: 'Sign in to Example', preview: 'Your code: 5531. It expires in 10 minutes.' }), '5531');
  for (const code of ['4821', '48213', '482137', '4821375', '48213759']) assert.equal(codeOf({ subject: 'Sign in', preview: `Your code is ${code}.` }), code); // every length, five too (§457)
  assert.equal(codeOf({ subject: 'Your code', preview: '4821 3759' }), '48213759'); assert.equal(codeOf({ subject: 'Your code', preview: '482137591' }), '');
  assert.equal(codeOf({ subject: 'Confirm your order', preview: 'ZIP code 90210' }), '');
  assert.equal(codeOf({ subject: 'Order 2026 shipped', preview: 'Tracking 12345678' }), '', 'no code word, no code');
  assert.equal(codeOf({ subject: 'Your code for the 2026 event', preview: 'nothing else' }), '', 'a year is not a code');
  assert.equal(codeOf({ subject: 'Security alert', preview: 'Charged $1234.50 on card 4242' }), '', 'amounts are not codes');
  const codes = codesFrom([
    { subject: 'Login code', preview: '111111', from: 'Old', date: ago(30) },
    { subject: 'Login code', preview: '222222', from: 'Shop', date: ago(4) },
    { subject: 'Login code', preview: '333333', from: 'Bank', date: ago(1) },
    { subject: 'Newsletter', preview: 'Read more', from: 'News', date: ago(1) },
    { subject: 'Login code', preview: '444444', from: 'Broken', date: 'not a date' }], now);
  assert.deepEqual(codes.map(c => [c.code, c.from]), [['333333', 'Bank'], ['222222', 'Shop']], 'fresh codes only, newest first');
  (async () => {
    let fetched = 0;
    const fake = { of: () => ({ list: () => [{ kind: 'mail' }], mailNow: async () => (fetched++, [{ subject: 'Your code', preview: '909090', date: ago(0) }]) }) };
    assert.deepEqual((await recent({ id: 'p' }, now, fake)).map(c => c.code), ['909090']);
    await recent({ id: 'p' }, now + 1000, fake); assert.equal(fetched, 1, 'a second click within 15 s reuses the fetch');
    assert.deepEqual(await recent({ id: 'q', incognito: true }, now, fake), [], 'never in private windows');
    assert.deepEqual(await recent({ id: 'r' }, now, { of: () => ({ list: () => [], mailNow: async () => { throw Error('no'); } }) }), [], 'no mail account, no fetch');
    console.log('mail-codes self-check ok');
  })();
}
