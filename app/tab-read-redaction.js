// Self-contained for the isolated-world guard; no field values are read.
'use strict';
function redactPage(page) {
  const email = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+/gi;
  const labels = String(page.text || '').match(/(?:account(?: email)?|signed in as)\s*[:：]?\s*([^\s<>]+@[^\s<>]+)/gi) || [];
  if (typeof document !== 'undefined') for (const el of document.querySelectorAll('[data-account-email],[data-testid="account-email"],[aria-label="Account email"],[aria-label="Account"]')) labels.push(el.textContent || '');
  const own = [...new Set(labels.flatMap(s => s.match(email) || []).map(s => s.toLowerCase()))];
  const clean = value => String(value)
    .replace(/â€¢/g, '•').replace(/â—\u008f?/g, '●') // UTF-8 bullets shown as Latin-1 when a page omits its charset
    .replace(/\b(?:card[ \t]*)?ending\s+in\s+\d{4}\b/gi, 'card')
    .replace(/(?<![•●*xX])(?:card[ \t]*)?[•●*xX]{4,}[ \t-]*\d{4}\b/g, 'card')
    // any masking run (bullets, stars, or bullets garbled by a wrong page encoding) before a card's last four
    .replace(/(?:card[ \t]*)?[^\p{L}\p{N}\s]{3,}[ \t\u00a0-]*\d{4}\b/gu, 'card')
    .replace(/\blast\s*(?:4|four)(?:\s*digits)?\s*[:#-]?\s*\d{4}\b/gi, 'card')
    .replace(/\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]){11,30}\b/gi, '[redacted]')
    .replace(/\b\d{2}[- ]\d{2}[- ]\d{2}\b/g, '[redacted]')
    // §211: whole card numbers first, however grouped (an 8-digit group must not split one into a shorter, unmatched run)
    .replace(/(?<!\d)(?:\d[ \t\u00a0\u202f-]?){12,18}\d(?![ \t\u00a0\u202f-]?\d)/g, '[redacted]')
    .replace(/\b((?:account(?:\s*(?:number|no\.?))?|a\/c)\s*[:#-]?\s*)\d{8}\b/gi, '$1[redacted]')
    .replace(/\b(code(?:\s+is)?\s*[:#=-]?\s*)\d{6,8}\b/gi, '$1[redacted]')
    .replace(/\b\d{6,8}(\s*(?:is (?:your|the) )?code)\b/gi, '[redacted]$1')
    .replace(email, s => own.length === 1 && s.toLowerCase() === own[0] ? s : '[redacted]');
  const walk = value => typeof value === 'string' ? clean(value) : Array.isArray(value) ? value.map(walk)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'url' ? v : walk(v)])) : value;
  return walk(page);
}
module.exports = { redactPage };
