// Shared media secret boundary: owner input is refused; captured/model text is redacted.
'use strict';
const { KEYISH } = require('./history');
const KEY_IN_TEXT = Object.freeze({ ok: false, error: 'key-in-text', message: 'that looks like an API key · use /key' });
const has = text => typeof text === 'string' && KEYISH.test(text);
const redact = text => typeof text === 'string' ? text.replace(new RegExp(KEYISH.source, 'g'), '[hidden key]') : text;
function reject(...values) { if (values.some(has)) throw Object.assign(Error(KEY_IN_TEXT.message), { mediaError: 'key-in-text' }); }
module.exports = { has, redact, reject, KEY_IN_TEXT };
