// Workspace data is untrusted. Credentials and payment details never become model context or job logs.
'use strict';
const secret =
  /^(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?token|authorization|credit[_-]?card|card[_-]?(?:number|no)|cvv|cvc)$/i;
function text(s) {
  return String(s)
    .replace(new RegExp(require('./history').KEYISH.source, 'g'), '[hidden]')
    .replace(
      /((?:["']?)(?:password|passwd|pwd|secret|api[_ -]?key|access[_ -]?token|authorization|card[_ -]?(?:number|no)|cvv|cvc)["']?\s*(?:[:=]|is\b)\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi,
      '$1[hidden]'
    )
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[hidden]');
}
function value(v, depth = 0) {
  if (depth > 12) return '[truncated]';
  if (typeof v === 'string') return text(v);
  if (typeof v === 'number' && v >= 1e12 && v < 1e19) return '[hidden]';
  if (Array.isArray(v)) return v.slice(0, 1000).map(x => value(x, depth + 1));
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v)
        .slice(0, 1000)
        .map(([k, x]) => [k, secret.test(k) ? '[hidden]' : value(x, depth + 1)])
    );
  return v;
}
module.exports = { text, value };
