// Shared classification for credential capture/fill, owner autofill and AI masking. Functions are injected as source.
'use strict';

function isSensitiveField(f, credentialsOnly = false) {
  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
  const type = clean(f && f.type), ac = clean(f && f.autocomplete).split(' ');
  const names = Array.isArray(f && f.names) ? f.names.flatMap(s => [clean(s), clean(String(s).replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '))]) : [];
  const excluded = /secret\s*key|account\s*key|security\s*code|pass\s*code|verification\s*code|authenticator|one\s*time|\b(?:otp|totp|2fa|mfa|pin)\b/i;
  if ([...names, ...ac].some(n => excluded.test(n.replace(/[_-]+/g, ' ')))) return true;
  if (credentialsOnly) return false;
  if (type === 'password' || type === 'hidden') return true;
  if (ac.some(t => t.startsWith('cc-') || t === 'current-password' || t === 'new-password' || t === 'one-time-code')) return true;
  const SECRET = /secret[\s_-]*key|account[\s_-]*key|pass(word|wd|code|phrase)|\bpin\b|card.?(num|no)|credit.?card|cvv|cvc|csc|cvn|\bexp(iry|iration)?\b|iban|routing|account.?number|card.?holder|name.?on.?card|valid.?thru|mm ?\/ ?yy|(^|[^a-z])cc.?(num|name|exp|month|year)|\bpan\b|exp(iry|iration)?.?(date|month|year)|\bssn\b|social.?security|\b(?:otp|totp)\b|one.?time|verification.?code|security.?code|\b2fa\b|\bmfa\b|\btan\b/;
  return names.some(n => SECRET.test(n));
}

// Descriptors contain labels and attributes only, never field values. Safe to inject into any page realm.
function describeField(el) {
  const root = el.getRootNode?.() || el.ownerDocument || document;
  const byIds = String(el.getAttribute('aria-labelledby') || '').trim().split(/\s+/).map(id => {
    const label = id && (root.getElementById?.(id) || el.ownerDocument?.getElementById(id));
    return label ? label.textContent || label.innerText || '' : '';
  }).join(' ');
  return { type: el.type || '', autocomplete: el.getAttribute('autocomplete') || '',
    names: [el.name, el.id, el.getAttribute('name'), el.getAttribute('autocomplete'), el.getAttribute('placeholder'), el.getAttribute('aria-label'), el.title, byIds,
      ...Array.from(el.labels || [], l => l.textContent || l.innerText || '')].filter(Boolean) };
}

module.exports = { isSensitiveField, describeField };
