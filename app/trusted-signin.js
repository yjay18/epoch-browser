// Main-only grant policy and value-free verification probe. Pages can request attention, never permission.
'use strict';
const vault = require('./vault');
async function granted(profile, url, { unattended = false } = {}) {
  if (profile?.incognito) return false;
  const v = profile ? vault.of(profile) : vault;
  await v.ready;
  const site = vault.siteKeyOf(url), g = v.agentDecision?.(site);
  return !!(g?.allowed && (!unattended || g.away) && v.listFor(site).length);
}
async function offer({ profile, origin, tabId }) {
  if (profile?.incognito || !vault.canConfirm()) return; // §457: Allow needs Touch ID; without it the card could only do nothing
  const v = vault.of(profile); await v.ready;
  const site = vault.siteKeyOf(origin);
  if (require('./takeover').list(profile).some(t => t.state === 'running' && t.tabs.includes(tabId))) return;
  if (!site || v.agentDecision(site) || !v.listFor(site).length) return;
  if (!await v.decision(site, false, false, true)) return; // atomically mark even Not now; concurrent submits cannot repeat it
  const pc = context?.forProfile ? context.forProfile(profile) : context;
  if (!pc) return;
  const choice = await pc.prompt({ kind: 'signin', origin: site, text: `Let the agent sign in to ${site} for you?`,
    choices: [{ id: 'allow', label: 'Allow' }, { id: 'not-now', label: 'Not now' }], safe: 'not-now' });
  if (choice === 'allow') await v.allowAgent(site);
}
function probe() {
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const inputs = [...document.querySelectorAll('input')];
  const payment = inputs.some(el => /cc-|card.?num|cvv|cvc|iban|card.?holder|expiry/i.test([el.name, el.id, el.autocomplete, el.placeholder].join(' ')));
  const otp = inputs.find(el => visible(el) && !el.disabled && !/secret[\s_-]*key|account[\s_-]*key/i.test([el.name, el.id, el.placeholder, el.getAttribute('aria-label'), ...Array.from(el.labels || [], l => l.innerText)].join(' ')) && /one-time-code|\botp\b|totp|one.?time|verification.?code|\b2fa\b|\bmfa\b/i.test([el.name, el.id, el.autocomplete, el.placeholder, el.getAttribute('aria-label')].join(' ')));
  const known = /google\.com\/recaptcha|recaptcha\.net|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs\.com|funcaptcha\.com|challenge-platform/i;
  const markup = [...document.querySelectorAll('.g-recaptcha,.h-captcha,.cf-turnstile,#challenge-running,#challenge-stage,[data-callback][data-sitekey],[id*="arkose"],[id*="funcaptcha"]')];
  const frames = [...document.querySelectorAll('iframe')].filter(el => known.test(el.src));
  const scripts = [...document.querySelectorAll('script[src]')].some(el => known.test(el.src));
  const solved = [...document.querySelectorAll('input,textarea')].some(el => /^(g-recaptcha-response|h-captcha-response|cf-turnstile-response|fc-token)$/.test(el.name) && !!el.value);
  const challenge = !solved && (frames.some(visible) || markup.some(visible) || (scripts && inputs.some(el => el.type === 'password')));
  const form = otp?.form || document.querySelector('input[type=password]')?.form;
  const submittable = !form || [...form.querySelectorAll('button[type=submit],input[type=submit],button:not([type])')].some(el => visible(el) && !el.disabled);
  const login = inputs.some(el => el.type === 'password' && visible(el));
  // a code-only step is the 2FA prompt; a code box beside a password is a sign-in form, which login(site) handles
  return { epochVerification: true, kind: challenge ? 'verification check' : otp && !login ? 'one-time code' : null, login, payment, submittable };
}
const source = () => `(${probe})()`;
async function inspect(page) { try { const r = await page.exec(source()); return r?.epochVerification === true ? r : null; } catch { return null; } }
async function loginWait(page) {
  const r = await inspect(page);
  return r ? { ...r, kind: r.kind || (r.login ? 'verification check' : null) } : null;
}
// Tool boundary: challenges and code fields only. A page that merely has a password field is not a sign-in attempt.
async function check({ page, tk, profile, unattended = false, dryRun = false, noPaymentActions = false }) {
  if (!tk || !/^https?:/.test(page.url())) return;
  const r = await inspect(page);
  if (noPaymentActions && (r?.payment || /bank|payment|checkout|billing|wallet|stripe|paypal/i.test(page.url() + ' ' + page.title?.()))) throw new Error('Payments need the owner');
  if (!r?.kind) return;
  if (!dryRun && !r.payment && r.kind === 'one-time code' && await granted(profile, page.url(), { unattended })) {
    const result = await require('./autofill').fillCode({ page, profile, unattended, agent: true });
    if (result?.ok) return;
  }
  if (await tk.handoff(page, r.kind, () => inspect(page)) === false) return; // already resumed by the owner; code fields stay refused
  if ((await inspect(page))?.kind) throw new Error('Verification still needs you');
}
/** An ungranted login(site): the owner gets the visible sign-in form first. true when they signed in themselves. */
async function ownerFirst(page, tk) {
  if (!tk || !(await loginWait(page))?.kind) return false;
  await tk.handoff(page, 'verification check', () => loginWait(page));
  const after = await loginWait(page);
  return !!after && !after.kind;
}
let context = null;
function register(ctx) {
  context = ctx;
  const current = profile => {
    const m = require('./tabs').of(profile);
    return m?.wcOf(m.activeId())?.getURL() || '';
  };
  ctx.handle('signin:site', async (_p, { profile } = {}) => ({ ok: true, grant: await forSite(profile, current(profile)) }));
  ctx.handle('signin:revoke', async (_p, { profile } = {}) => { await revoke(profile, current(profile)); return { ok: true }; });
}
// Phase A shield integration: read/revoke only. Grant creation is exclusive to the owner-sign-in card + Touch ID.
async function forSite(profile, url) { if (profile?.incognito) return null; const v = vault.of(profile); await v.ready; return v.agentGrants().find(g => g.site === vault.siteKeyOf(url)) || null; }
async function revoke(profile, url) { if (await forSite(profile, url)) await vault.of(profile).decision(url, false); } // never records a decision for an ungranted site
module.exports = { granted, offer, probe, source, inspect, loginWait, check, ownerFirst, forSite, revoke, register };
