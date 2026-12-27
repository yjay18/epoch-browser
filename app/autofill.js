// Save-login detection + credential fill. MAIN fills username/password into the page's own fields; the model/renderer
// only ever learns "signed in as <username>" or a failure reason — never the password, never card/payment fields.
// Main process; Electron is required inside functions. Area: identity-autofill.
// Contract: ARCHITECTURE.md 16.6 and 17.9. Per profile: every fill and save offer uses that profile's vault, settings,
// window and 1Password switch (P from the tab hook, or the agent task's profile). Self-check: node autofill.js
'use strict';

const profiles = require('./profiles');
const { isSensitiveField, describeField } = require('./credential-fields');

// A page's submitted-credential capture lives in its own isolated world (WORLD) as window.__epochLastSubmit; main takes
// it when the tab starts its next navigation or changes URL in-page. WORLD is not the agent's 1001, so no agent or MCP
// page snippet can ever read a captured password. At navigation start Electron defers isolated-world scripts until
// the load ends (the old document is gone by then), so main asks through a main-world bridge instead: it dispatches a
// per-tab random event carrying a detached element, and the WORLD listener writes the capture onto it. The page could
// see that answer, but it is the page's own form it already holds; nothing reaches a model or another origin.
// Payment forms are ignored (never offer to save, never fill). These regexes classify field names/labels/autocomplete.
// The same hook also captures a submitted address or card for the owner's own autofill (owner-fill.js 'capture', ARCHITECTURE.md
// 42): window.__epochLastForm, taken with the login capture and offered by wallet.offerSave. Never the CVV.
const WORLD = 1003;
const PAYMENT = /card.?(num|no)|credit.?card|cvv|cvc|csc|\bexp(iry|iration)?\b|iban|routing|account.?number|\bcc-|card.?holder|name.?on.?card|valid.?thru|mm ?\/ ?yy|(^|[^a-z])cc.?(num|name|exp|month|year)|\bpan\b|exp(iry|iration)?.?(date|month|year)/i;
const USERNAME = /user|email|login|account|phone/i;
const STEP_WAIT_MS = 10000; // a two-step sign-in: how long to wait for the password page after the username page
const ANSWER_MS = 15000;    // after a sign-in submit: how long to wait for the site's answer before offering to save
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

let ctx = null;
const offering = new Set(); // tab ids with a save card waiting: one at a time per tab (tab ids are unique across windows)
const ownerInputs = new Map(); // native input evidence; never accepted from a page/bridge payload
const captures = new WeakMap(); // WebContents -> tab/profile and bounded SPA response timers
const nonces = new WeakMap(); // WebContents -> the bridge event name its capture world answers on

/** Would a submitted form look like a sign-in (a password field, no payment fields)? Pure. */
function isLoginForm({ hasPassword, fieldNames = [] } = {}) {
  if (!hasPassword) return false;
  return !fieldNames.some(n => PAYMENT.test(String(n)));
}

// ---------------------------------------------------------------------------------------------
// In-page code, sent as source text into an isolated world. Self-contained; returns JSON-safe values; NEVER returns a
// field value except the 'take' capture (to main only, from WORLD). Values for 'fill' arrive as arguments, once.
function inPage(op, a, classify, describe, fill, kind) {
  const PAY = new RegExp(a.pay, 'i'), USER = new RegExp(a.user, 'i');
  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const names = el => describe(el).names.map(clean);
  const ac = el => String(el.getAttribute('autocomplete') || '').toLowerCase();
  const isPay = el => el.type !== 'hidden' && names(el).some(n => PAY.test(n));
  const visible = el => el.getClientRects().length > 0 && (typeof getComputedStyle !== 'function' || !/hidden|collapse/.test(getComputedStyle(el).visibility));
  const usable = el => !el.disabled && !el.readOnly && visible(el);
  const excluded = el => classify(describe(el), true);
  const password = el => el.type === 'password' && !isPay(el) && !excluded(el);
  const inputs = scope => Array.from(scope.querySelectorAll('input'));
  // unread: what a visible frame of another site counts as. Filling keeps it a payment form (§48); the save offer does not.
  const payIn = (scope, depth = 0, unread = true) => {
    if (Array.from(scope.querySelectorAll('input, select')).some(isPay)) return true;
    for (const frame of scope.querySelectorAll('iframe')) {
      if (!frame.getClientRects().length) continue;
      let inner = null;
      try { inner = depth < 6 ? frame.contentDocument : null; } catch {}
      if (inner ? payIn(inner, depth + 1, unread) : unread) return true;
    }
    return false;
  };
  // The username field: before the password field, strongly named first; with no password field only a strong match.
  const userOf = (scope, pw, filled) => {
    const c = inputs(scope).filter(el => /^(text|email|tel)$/.test(el.type) && !isPay(el) && !excluded(el) && (filled ? !!el.value.trim() : usable(el)) &&
      (!pw || !!(el.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING)));
    const strong = c.filter(el => /\b(username|email)\b/.test(ac(el)) || el.type === 'email' || names(el).some(n => USER.test(n)));
    return strong[strong.length - 1] || (pw ? c[c.length - 1] : null) || null;
  };

  const takeIt = () => { // { login, form }: each null when there is none or it is over 2 minutes old
    const fresh = c => (c && Date.now() - c.at < 120000 ? c : null), out = { login: fresh(window.__epochLastSubmit), form: fresh(window.__epochLastForm) };
    window.__epochLastSubmit = window.__epochLastForm = null;
    return out;
  };
  if (op === 'hook') { // the save-offer capture, once per document
    if (window.__epochHooked) return true;
    window.__epochHooked = true;
    document.addEventListener(a.nonce, e => { // main's bridge, at navigation start
      window.__epochNativeSubmit?.();
      const c = takeIt();
      if ((c.login || c.form) && e.relatedTarget && e.relatedTarget.setAttribute) e.relatedTarget.setAttribute('data-v', JSON.stringify(c));
    }, true);
    let remembered = null, candidate = null;
    const scopeOf = el => {
      if (el?.form) return el.form;
      const form = el?.closest?.('form, [role=form], [role=dialog]');
      if (form) return form;
      for (let scope = el?.parentElement; scope && scope !== document.body; scope = scope.parentElement) {
        if (inputs(scope).some(password) || inputs(scope).some(el => /^(text|email|tel)$/.test(el.type) && names(el).some(n => USER.test(n)))) return scope;
      }
      return null; // no unambiguous authentication container
    };
    const flowOf = scope => {
      const parent = scope?.parentElement;
      const flow = parent && parent !== document.body ? parent : scope?.closest?.('dialog, [role=dialog], main, [role=main]');
      const forms = flow && Array.from(flow.querySelectorAll('form, [role=form]'));
      return forms?.length === 1 && forms[0] === scope ? flow : null;
    };
    const rememberUser = scope => {
      if (!scope) return;
      const u = userOf(scope, null, true);
      if (u && usable(u)) remembered = { scope, flow: flowOf(scope), value: u.value.trim(), at: Date.now() };
    };
    const attempt = (scope, nativeEvent = null) => {
      candidate = null;
      if (!scope || payIn(document, 0, false) || outcome() === 'success') return;
      rememberUser(scope);
      const pws = inputs(scope).filter(el => password(el) && usable(el));
      const gen = window.__epochGenForms?.get(scope) || window.__epochGenForms?.get(document);
      const genPws = Array.isArray(gen) ? gen.filter(el => el.isConnected && password(el) && usable(el) && el.value && (scope === document || !scope.contains || scope.contains(el))) : [];
      let pw = null;
      if (genPws.length && genPws.every(el => el.value === genPws[0].value)) {
        pw = genPws[0];
      } else {
        // Ambiguous, registration and password-change forms do not supply sign-in credentials.
        if (pws.length !== 1 || ac(pws[0]).includes('new-password') || !pws[0].value) return;
        pw = pws[0];
      }
      const u = userOf(scope, pw, true) || (genPws.length ? userOf(scope, null, true) : null);
      const flow = flowOf(scope);
      // Carry an explicitly advanced username only across replacement in the same unambiguous auth container.
      const continued = remembered && Date.now() - remembered.at < 120000 && (remembered.scope === scope ||
        flow && flow === remembered.flow && remembered.scope.isConnected === false && !flow.contains(remembered.scope));
      const username = u ? u.value.trim() : continued ? remembered.value : '';
      if (!username) return;
      const login = { origin: location.origin, username, password: pw.value, at: Date.now(), owner: window.__epochOwnerUntil > Date.now(),
        action: pw.form ? pw.form.action : location.href,
        fieldNames: inputs(scope).filter(el => el.type !== 'hidden' && !excluded(el)).flatMap(names).slice(0, 80) };
      candidate = { login, pw, scope, nativeEvent, response: false };
      window.__epochAuthenticatedPath = null;
    };
    for (const event of ['input', 'change']) window.addEventListener(event, e => {
      const scope = scopeOf(e.target);
      if (candidate && scope === candidate.scope) candidate = null; // edits require a fresh attempt
    }, true);
    window.addEventListener('click', e => {
      const button = e.target?.closest?.('button, input[type=submit], input[type=image], [role=button]');
      if (!button) return;
      const label = clean(button.innerText || button.value || button.getAttribute('aria-label'));
      if (/cancel|close|dismiss|back/i.test(label)) { candidate = null; return; }
      if (/^(sign[ -]?in|log[ -]?in|continue|next|submit)\b/i.test(label) ||
          (window.__epochGenForms?.has(scopeOf(button)) && /^(sign[ -]?up|register|create|save|change|update)\b/i.test(label))) attempt(scopeOf(button));
    }, true);
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') candidate = null;
      else if (e.key === 'Enter' && e.target?.tagName === 'INPUT') attempt(scopeOf(e.target));
    }, true);
    const outcome = () => {
      const text = clean(document.body?.innerText);
      const errors = Array.from(document.querySelectorAll('[role=alert], [aria-invalid=true], .error, [data-error]')).filter(visible);
      if (errors.some(el => clean(el.innerText) || el.getAttribute('aria-invalid') === 'true') ||
          /(?:incorrect|invalid|wrong) (?:password|credentials|code)|(?:sign[ -]?in|log[ -]?in|authentication) (?:failed|error)|unable to (?:sign|log)[ -]?in|try again/i.test(text)) return 'error';
      const controls = Array.from(document.querySelectorAll('a[href], button, [role=button], h1, h2, [role=heading]')).filter(visible);
      const authenticated = controls.some(el => {
        const label = clean(el.getAttribute('aria-label') || el.innerText);
        return /^(?:sign[ -]?out|log[ -]?out)$/i.test(label) && el.matches('a[href], button, [role=button]') ||
          /^all vaults$/i.test(label) && el.matches('h1, h2, [role=heading]');
      });
      return authenticated || window.__epochAuthenticatedPath === location.href ? 'success' : 'unknown';
    };
    window.__epochOutcome = outcome;
    window.__epochRequest = request => {
      if (!candidate || candidate.request != null || Date.now() - candidate.login.at > 1500) return;
      try {
        const url = new URL(request.url);
        // shortcut: only same-origin POST authentication endpoints; ambiguous SPA APIs need explicit support later.
        if (request.method !== 'POST' || url.origin !== candidate.login.origin ||
            !/(?:^|[\/_-])(?:login|signin|sign-in|auth|authenticate|authentication|session|sessions|token)(?:[\/_.-]|$)/i.test(url.pathname)) return;
        candidate.request = request.id;
        candidate.requestURL = location.href;
        candidate.earlySuccess = outcome() === 'success';
      } catch {}
    };
    window.__epochResponse = response => {
      if (!candidate || candidate.request == null || candidate.request !== response.id) return false;
      if (response.statusCode < 200 || response.statusCode >= 300) { candidate = null; return false; }
      candidate.response = true;
      return true;
    };
    window.__epochHistory = href => {
      if (!candidate || candidate.request == null) return;
      try {
        const url = new URL(href), before = new URL(candidate.requestURL);
        if (url.href === location.href && url.origin === candidate.login.origin && url.pathname !== before.pathname &&
            !/(?:sign[\s_.-]?in|log[\s_.-]?in|auth|session|token|password|register|sign[\s_.-]?up|verif|challenge|2fa|mfa|otp|sso|recover|reset)/i.test(decodeURIComponent(url.pathname))) candidate.history = url.href;
      } catch {}
    };
    window.__epochSPA = () => {
      if (!candidate || !candidate.response || Date.now() - candidate.login.at > 120000 || payIn(document, 0, false)) return;
      const result = outcome();
      if (result === 'error') { candidate = null; return; }
      if ((result === 'success' && !candidate.earlySuccess || candidate.history === location.href) && (candidate.pw.isConnected === false || !visible(candidate.pw))) {
        window.__epochAuthenticatedPath = candidate.history || null;
        window.__epochLastSubmit = { ...candidate.login, spa: true }; candidate = null;
      }
    };
    window.__epochNativeSubmit = () => {
      if (candidate?.nativeEvent && !candidate.nativeEvent.defaultPrevented) {
        window.__epochLastSubmit = candidate.login; candidate = null;
      }
    };
    window.addEventListener('submit', e => {
      if (e.target instanceof HTMLFormElement) attempt(e.target, e);
    }, true);
    window.addEventListener('submit', e => { // an address or card for the owner's autofill: this world only, never the CVV
      if (!(e.target instanceof HTMLFormElement) || typeof fill !== 'function') return;
      try { const got = fill('capture', { form: e.target }, kind); if (got && (got.address || got.card)) window.__epochLastForm = { origin: location.origin, at: Date.now(), ...got }; } catch {}
    }, true);
    return true;
  }
  if (op === 'request') { window.__epochRequest?.(a); return; }
  if (op === 'response') return window.__epochResponse?.(a) === true;
  if (op === 'history') { window.__epochHistory?.(a.href); return; }
  if (op === 'spa') { if (a.historyHref) window.__epochHistory?.(a.historyHref); window.__epochSPA?.(); return takeIt(); }
  if (op === 'take') { window.__epochNativeSubmit?.(); return takeIt(); }
  if (op === 'owner') { window.__epochOwnerUntil = Date.now() + 30000; return true; }

  // the vault's site key (vault.siteKeyOf): this exact host and port
  const here = location.host.toLowerCase().replace(/\.(?=:|$)/, '');
  if (!a.site || here !== a.site) return { ok: false, error: 'off-site' };
  if (payIn(document, 0, a.saving !== true)) return { ok: false, error: 'payment' };
  const validAction = form => {
    try { return !form || [form.action, ...Array.from(form.querySelectorAll('[formaction]'), el => el.formAction)].every(url => { const u = new URL(url || location.href, location.href); return u.host.toLowerCase().replace(/\.(?=:|$)/, '') === a.site && (u.protocol === 'https:' || (location.protocol === 'http:' && u.origin === location.origin)); }); } catch { return false; }
  };
  if (op === 'code') {
    const field = inputs(document).find(el => usable(el) && !/secret[\s_-]*key|account[\s_-]*key/i.test(names(el).join(' ')) && /one-time-code|\botp\b|totp|one.?time|verification.?code|\b2fa\b|\bmfa\b/i.test(names(el).join(' ')));
    if (!field || !validAction(field.form)) return { ok: false, error: 'no-code-field' };
    window.__epochOwnerUntil = 0; field.setAttribute('autocomplete', 'one-time-code'); field.style.webkitTextSecurity = 'disc';
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, a.code);
    field.dispatchEvent(new Event('input', { bubbles: true })); field.dispatchEvent(new Event('change', { bubbles: true }));
    if (payIn(document) || !validAction(field.form)) return { ok: false, error: 'off-site' };
    if (a.submit && field.form) field.form.requestSubmit();
    return { ok: true };
  }
  const pws = inputs(document).filter(el => password(el) && usable(el));
  const pw = pws.find(el => ac(el).includes('current-password')) || pws[0] || null;
  let scope = (pw && pw.form) || document;
  const user = userOf(scope, pw, false);
  if (!pw && user && user.form) scope = user.form;
  if (!validAction((pw || user)?.form)) return { ok: false, error: 'off-site' };
  if (op === 'probe') return { ok: true, loginOutcome: window.__epochOutcome?.(), password: !!pw, passwordVisible: inputs(document).some(el => password(el) && visible(el)), username: !!user, code: inputs(document).some(el => usable(el) && !/secret[\s_-]*key|account[\s_-]*key/i.test(names(el).join(' ')) && /one-time-code|\botp\b|totp|verification.?code/i.test(names(el).join(' '))), payment: payIn(scope) };
  if (op === 'fill') {
    window.__epochOwnerUntil = 0;
    if (payIn(scope)) return { ok: false, error: 'payment' };
    if (!pw && !user) return { ok: false, error: 'no-form' };
    if (a.password && !pw) return { ok: false, error: 'no-password-field' };
    const put = (el, v) => { // native setter, so frameworks that track .value (React) see the change
      el.focus();
      if (payIn(document) || !validAction(el.form) || excluded(el) || (el === pw && a.password && !password(el))) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    };
    if (user && a.username && user.value !== a.username && !put(user, a.username)) return { ok: false, error: 'off-site' };
    if (payIn(document) || !validAction((pw || user)?.form)) return { ok: false, error: 'off-site' };
    if (pw && a.password) {
      if (!password(pw) || pw.isConnected === false || !usable(pw)) return { ok: false, error: 'no-password-field' };
      if (!put(pw, a.password)) return { ok: false, error: 'off-site' };
    }
    if (payIn(document) || !validAction((pw || user)?.form)) return { ok: false, error: 'off-site' };
    const form = (pw || user).form;
    const btns = Array.from(scope.querySelectorAll('button, input[type=submit], input[type=image], [role=button]')).filter(usable);
    const btn = (form && btns.find(el => el.form === form && el.type === 'submit')) || btns.find(el => el.type === 'submit') ||
      btns.find(el => /sign.?in|log.?in|continue|next|submit/i.test(clean(el.innerText || el.value || el.getAttribute('aria-label'))));
    let submitted = true;
    if (btn) btn.click(); else if (form) form.requestSubmit(); else submitted = false;
    return { ok: true, submitted };
  }
  return { ok: false, error: 'unknown op' };
}
const PAGE_SRC = String(inPage);
const src = (op, a = {}) => `(${PAGE_SRC})(${JSON.stringify(op)},${JSON.stringify({ pay: PAYMENT.source, user: USERNAME.source, ...a })},(${isSensitiveField}),(${describeField})${op === 'hook' ? ',' + require('./owner-fill').PAGE_ARGS : ''})`;

// P's own stores and window (the shims answer with the module itself); without a profile, the deprecated module-level ones
const ofP = (mod, P) => { const m = require(mod); return P && typeof m.of === 'function' ? m.of(P) : m; };
const vaultOf = P => ofP('./vault', P);
const tabsOf = P => ofP('./tabs', P);
const pctx = P => (ctx && P && typeof ctx.forProfile === 'function' ? ctx.forProfile(P) : ctx);
const enabled = P => { try { const v = ofP('./settings-store', P).get('vault'); return !(v && v.enabled === false); } catch { return true; } };
const secure = url => { try { const u = new URL(url); return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname)); } catch { return false; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const bridge = nonce => `(() => { const el = document.createElement('i');
  document.dispatchEvent(new MouseEvent(${JSON.stringify(nonce)}, { relatedTarget: el })); return el.getAttribute('data-v'); })()`;

// ---------------------------------------------------------------------------------------------
// Save offer

/** On each main-frame load of a web tab of P: watch its navigations once, and hook this document's form submits. tabs: the
 *  manager of the tab's own window, which need not be P's current one (§457). */
function onNavigated(tabId, url, P = profiles.fallback(), tabs = tabsOf(P)) {
  if (P && P.incognito) return; // pass D1 (25.4): an incognito window never captures a sign-in or offers to save it
  const wc = tabs && tabs.wcOf(tabId);
  if (!wc || !tabs.pageFor(tabId) || !/^https?:/i.test(String(url))) return; // web tabs only, never internal pages
  if (!nonces.has(wc)) {
    wc.once('destroyed', () => { ownerInputs.delete(wc); for (const t of captures.get(wc)?.timers || []) clearTimeout(t); captures.delete(wc); });
    captures.set(wc, { tabId, P, timers: new Set(), generation: 0 });
    nonces.set(wc, 'epoch-' + require('node:crypto').randomBytes(12).toString('hex'));
    wc.on('did-start-navigation', (d, _u, inPlace, isMain) => { // Electron 45: details object; older: positional args
      const main = d && d.isMainFrame !== undefined ? d.isMainFrame : isMain;
      const same = d && d.isSameDocument !== undefined ? d.isSameDocument : inPlace;
      if (main && !same) {
        const capture = captures.get(wc);
        for (const timer of capture?.timers || []) clearTimeout(timer);
        if (capture) { capture.timers.clear(); capture.generation++; }
        take(tabId, wc, true, P);
      }
    });
    wc.on('did-navigate-in-page', (_e, href, isMain) => { if (isMain) take(tabId, wc, false, P, true, href); }); // a single-page app's sign-in
    wc.on('dom-ready', () => hook(wc, P));
  }
  hook(wc, P);
}

function hook(wc, P) {
  if (wc.isDestroyed() || !/^https?:/i.test(wc.getURL())) return;
  wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: src('hook', { nonce: nonces.get(wc) }) }]).catch(() => {});
}

/** Bind a native request id to the current sign-in attempt without reading bodies or credentials. */
function requestCapture(d) {
  const wc = d.webContents, capture = wc && captures.get(wc);
  if (!capture || capture.P?.incognito || d.resourceType !== 'xhr' || d.id == null) return null;
  try { if (!d.frame || d.frame.frameTreeNodeId !== wc.mainFrame.frameTreeNodeId) return null; } catch { return null; }
  return capture;
}
function onRequest(d) {
  if (!requestCapture(d)) return;
  d.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: src('request', { id: d.id, url: d.url, method: d.method }) }]).catch(() => {});
}

/** Each matching completion gets its own post-response checks; unrelated traffic cannot cancel them. */
async function onResponse(d) {
  const capture = requestCapture(d), wc = d.webContents;
  if (!capture) return;
  const generation = capture.generation;
  const relevant = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: src('response', { id: d.id, statusCode: d.statusCode }) }]).catch(() => false);
  if (!relevant || wc.isDestroyed() || captures.get(wc) !== capture || capture.generation !== generation) return;
  // shortcut: allow 1.5 s for the site's success UI to render; longer/ambiguous results produce no offer.
  for (const ms of [100, 500, 1500]) {
    const timer = setTimeout(() => {
      capture.timers.delete(timer);
      take(capture.tabId, wc, false, capture.P, true).catch(() => {});
    }, ms);
    capture.timers.add(timer);
  }
}

/** Read (and clear) a submitted login, address or card from the page, then offer to save it. early: at navigation start (the bridge). */
async function take(tabId, wc, early, P, spa = false, historyHref = null) {
  if (wc.isDestroyed() || offering.has(tabId)) return;
  const at = wc.getURL(); // still the submitting document's address at navigation start
  let r, timer;
  try {
    if (early) { // a frame torn down mid-call may never answer: give up after 2 s
      const s = await Promise.race([wc.mainFrame.executeJavaScript(bridge(nonces.get(wc))), new Promise(r => { timer = setTimeout(r, 2000, null); })]);
      r = typeof s === 'string' && s.length < 64 * 1024 ? JSON.parse(s) : null;
    } else r = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: src(spa ? 'spa' : 'take', { historyHref }) }]);
  } catch { return; } finally { clearTimeout(timer); }
  if (!r || typeof r !== 'object') return;
  const f = r.form;
  let same = false;
  try { same = !!f && typeof f.origin === 'string' && new URL(at).origin === f.origin; } catch {}
  if (same) require('./wallet').offerSave({ tabId, form: f, profile: P }).catch(() => {});
  const c = r.login;
  if (!enabled(P) || !c || typeof c !== 'object' || typeof c.origin !== 'string' || !/^https?:\/\//i.test(c.origin)) return;
  let mine = false; // the capture comes through the page: it can only ever speak for its own site
  try { mine = new URL(at).origin === c.origin; } catch {}
  if (!mine) return;
  if (typeof c.password !== 'string' || !c.password || c.password.length > 1024 || typeof c.username !== 'string') return;
  const fieldNames = Array.isArray(c.fieldNames) ? c.fieldNames.filter(n => typeof n === 'string').slice(0, 80) : [];
  if (!isLoginForm({ hasPassword: true, fieldNames })) return;
  const owner = ownerInputs.get(wc); ownerInputs.delete(wc);
  const ownerSubmit = owner && owner.origin === c.origin && Date.now() - owner.at < 30000 && c.owner === true;
  if (await formBack(wc, c.origin, c.spa === true)) return; // the site showed its sign-in form again: a wrong password is never offered
  let sameOrigin = false; try { sameOrigin = require('./vault').siteKeyOf(c.action || c.origin) === require('./vault').siteKeyOf(c.origin); } catch {}
  const result = await offerSave({ tabId, origin: c.origin, username: c.username.trim().slice(0, 256), password: c.password, profile: P });
  if (ownerSubmit && sameOrigin && secure(c.origin) && ['saved', 'updated', 'same'].includes(result)) {
    await require('./trusted-signin').offer({ profile: P, origin: c.origin, tabId }).catch(() => {});
  }
}

/** After a sign-in submit, wait for the site's answer: true when the same site shows a password field again (rejected). */
async function formBack(wc, origin, spa = false) {
  if (!wc.isDestroyed() && wc.isLoading()) {
    await new Promise(r => { const t = setTimeout(r, ANSWER_MS); wc.once('did-stop-loading', () => { clearTimeout(t); r(); }); });
  }
  await sleep(300); // a single-page app draws its "wrong password" after the load
  if (wc.isDestroyed()) return true; // the tab is gone: nobody to ask
  const vault = require('./vault'), site = vault.siteKeyOf(origin);
  if (vault.siteKeyOf(wc.getURL()) !== site) return spa;
  const p = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: src('probe', { site, saving: true }) }]).catch(() => null);
  return !p?.ok || p.loginOutcome === 'error' || (spa && p.loginOutcome !== 'success') || !!(p.passwordVisible ?? p.password);
}

const pendingOpSaves = new Map();
const presavedLogins = new Map(); // `${profileId}\0${site}` -> Set<loginId> (IDs only, never secrets)
const presavedKey = (profile, site) => `${profile?.id || 'default'}\0${site}`;

/** Remember a generated password presaved at pick time so submit updates its username instead of duplicating. */
function rememberPresaved(profile, site, id) {
  if (!site || typeof id !== 'string') return;
  const k = presavedKey(profile, site);
  let ids = presavedLogins.get(k);
  if (!ids) { ids = new Set(); presavedLogins.set(k, ids); }
  ids.add(id);
}

async function matchPresaved(profile, site, vault, password) {
  const k = presavedKey(profile, site), ids = presavedLogins.get(k);
  if (!ids || !ids.size) return null;
  const rows = vault.listFor(site);
  for (const id of [...ids]) {
    const row = rows.find(l => l.id === id);
    if (!row) { ids.delete(id); continue; }
    if ((await vault.secret(id)) === password) {
      ids.delete(id);
      if (!ids.size) presavedLogins.delete(k);
      return row;
    }
  }
  if (!ids.size) presavedLogins.delete(k);
  return null;
}

function sameUsername(item, username) {
  return String(item.username || '').trim().toLowerCase() === username.trim().toLowerCase();
}

async function saveInOnePassword(op, profile, pc, login, existing) {
  const notify = body => pc.notify?.({ title: 'Epoch · 1Password', body });
  const failed = (result, message) => {
    notify(result.message || message);
    return result.error === 'choose-account' ? 'choose-account' : 'failed';
  };
  let match = existing;
  if (!match) {
    const matches = await op.listMatches(profile, login.origin, { refresh: true });
    if (!matches.ok) return failed(matches, 'Could not list 1Password logins.');
    match = matches.items.find(item => sameUsername(item, login.username));
    if (!match) {
      const created = await op.createItem(profile, { ...login, accountId: matches.accountId });
      if (created.ok) return 'saved-op';
      return failed(created, 'Could not save to 1Password.');
    }
    const cred = await op.getCredential(profile, match.id, match.vaultId, { accountId: match.accountId });
    if (!cred.ok && !cred.noPassword) return failed(cred, 'Could not read the saved login.');
    if (cred.password === login.password) return 'same-op';
  }
  const opened = await op.openItem(profile, match.id, match.vaultId, { accountId: match.accountId });
  if (!opened.ok) return failed(opened, 'Could not open the item in 1Password.');
  if (!existing) notify('Opened the existing login in 1Password.');
  return 'opened-op';
}

/**
 * After a sign-in submit: offer to save through the shared prompt card (kind 'login'); on "save", vault.save (or 1Password
 * via stdin JSON when enabled). The password stays in this closure (main) until the card settles. Never rejects.
 * @returns {Promise<'saved'|'updated'|'saved-op'|'opened-op'|'same'|'same-op'|'choose-account'|'dismissed'|'skipped'|'failed'>}
 */
async function offerSave({ tabId, origin, username = '', password, profile = profiles.fallback() } = {}) {
  const { siteKeyOf, isCard, notSaved } = require('./vault'), vault = vaultOf(profile), pc = pctx(profile);
  if (profile?.incognito || !pc || !password) return 'skipped';
  await vault.ready;
  const site = siteKeyOf(origin);
  username = typeof username === 'string' ? username.trim() : '';
  if (!site || isCard(password) || isCard(username)) return 'skipped'; // the vault never stores cards
  const op = require('./onepassword');
  if (op.wasRecentlyFilled(profile, origin, username, password)) return 'same-op';
  let normOrigin = '';
  try { normOrigin = new URL(String(origin || '').trim()).origin; } catch {}
  const siteLogins = vault.listFor(site);
  let known = siteLogins.find(l => l.origin === normOrigin && l.username === username)
    || siteLogins.find(l => l.username === username);
  const presaved = await matchPresaved(profile, site, vault, password);
  // A presaved copy beside another login with this username: that login is the owner's to replace, so ask as usual below
  // and drop the copy once it has been replaced. The copy stays when they decline, so the generated password is not lost.
  const spare = presaved && known && known.id !== presaved.id ? presaved : null;
  if (presaved && !spare) {
    let changed = false;
    try {
      if (username && presaved.username !== username) { known = await vault.save({ id: presaved.id, origin, username, password }) || { ...presaved, username }; changed = true; }
      else known = presaved;
    } catch (e) { notSaved(pc, e); return 'failed'; }
    if (!(await op.available(profile))) return changed ? 'updated' : 'same';
  } else if (!spare && known && (await vault.secret(known.id)) === password) return 'same'; // e.g. Epoch's own fill just submitted it
  offering.add(tabId);
  try {
    const who = username ? username.slice(0, 80) : 'this site';
    const useOp = await op.available(profile);
    const cached = useOp ? op.peekCachedMatches(profile, origin) : null;
    const opMatch = Array.isArray(cached)
      ? cached.find(m => sameUsername(m, username))
      : null;
    const promptReq = useOp ? {
      kind: 'login',
      origin: site,
      text: opMatch ? `open the saved login for ${who} in 1Password?` : `save the password for ${who} in 1Password?`,
      choices: [
        opMatch ? { id: 'op-open', label: 'open in 1Password' } : { id: 'op-save', label: 'save to 1Password' },
        { id: 'save', label: known ? 'update in Epoch' : 'save in Epoch' },
        { id: 'not-now', label: 'not now' }
      ],
      safe: 'not-now'
    } : {
      kind: 'login',
      origin: site,
      text: known ? `update the saved password for ${who}?` : `save the password for ${who} in Epoch?`,
      choices: [{ id: 'save', label: known ? 'update' : 'save' }, { id: 'not-now', label: 'not now' }],
      safe: 'not-now'
    };
    const choice = await pc.prompt(promptReq);
    if (useOp && (choice === 'op-save' || choice === 'op-open' && opMatch)) {
      const login = { origin, site, title: site, username, password };
      if (choice === 'op-open') return await saveInOnePassword(op, profile, pc, login, opMatch);
      // A second tab's approved save must list after the first creation has finished.
      const key = profile?.id || 'default';
      const prior = pendingOpSaves.get(key) || Promise.resolve();
      const pending = prior.catch(() => {}).then(() => saveInOnePassword(op, profile, pc, login));
      pendingOpSaves.set(key, pending);
      try { return await pending; }
      finally { if (pendingOpSaves.get(key) === pending) pendingOpSaves.delete(key); }
    }
    if (choice !== 'save') { if (spare) rememberPresaved(profile, site, spare.id); return 'dismissed'; }
    try { await vault.save({ origin, username, password }); } catch (e) { notSaved(pc, e); return 'failed'; } // told, never logged
    if (spare) await vault.remove(spare.id);
    return known ? 'updated' : 'saved';
  } catch { return 'failed'; }
  finally { offering.delete(tabId); }
}

// ---------------------------------------------------------------------------------------------
// AI / MCP sign-in

async function credentialFor(site, username, P, vaultOnly = false) {
  const vault = vaultOf(P);
  await vault.ready;
  const l = vault.listFor(site).find(x => !username || x.username === username); // newest first
  if (l) { const password = await vault.secret(l.id); if (password) return { id: l.id, username: l.username, password }; }
  if (vaultOnly) return null; // a grant covers the vault's own logins for that site, never a 1Password item
  const op = require('./onepassword'); // P: that profile's own 1Password switch (17.9)
  return (await op.available(P)) ? op.fetchItem(site, username, P) : null;
}

/**
 * AI / MCP sign-in tool: Epoch itself fills the vault credential (or 1Password's, when enabled) for `site` into the page's
 * fields and submits. The model gets back only "signed in as <username>" or a failure reason, never a password.
 * Refuses: another site than the page's, a non-https page, any form with payment fields.
 * @param {{ site:string, page:{url:()=>string, exec:(code:string)=>Promise<any>}, username?:string, profile?:object }} req
 *   profile: the task's profile (its vault only); omitted = the fallback profile (deprecated, pass 4.5)
 * @returns {Promise<{ok:true, username:string, message:string}|{ok:false, error:string, message:string}>}
 */
async function login({ site, page, username, profile = profiles.fallback(), unattended = false, requireGrant = false } = {}) {
  const vault = require('./vault'); // siteKeyOf only: pure
  const no = (error, message) => ({ ok: false, error, message });
  const asked = vault.siteKeyOf(typeof site === 'string' ? site.slice(0, 300) : '');
  if (!asked) return no('bad-input', 'name the site to sign in to, like example.com');
  if (!page || typeof page.exec !== 'function' || typeof page.url !== 'function') return no('no-page', 'there is no page to sign in on');
  if (profile?.incognito) return no('refused', 'agent sign-in is unavailable in incognito');
  if (unattended && !await require('./trusted-signin').granted(profile, page.url(), { unattended: true })) return no('refused', 'sign-in needs the owner');
  if (!enabled(profile)) return no('refused', 'the login vault is turned off in settings');
  const want = typeof username === 'string' && username.trim() ? username.trim().slice(0, 256) : undefined;
  // The requested host and port must equal the page's vault key.
  const key = vault.siteKeyOf(page.url());
  if (!key || key !== asked) return no('refused', `this page is not on ${asked} · open its sign-in page first`);
  const onSite = () => vault.siteKeyOf(page.url()) === key && secure(page.url());
  if (!secure(page.url())) return no('refused', 'Epoch fills passwords only on https pages');
  const run = async (op, a) => { try {
    if (op === 'fill' && (requireGrant || unattended) && !await require('./trusted-signin').granted(profile, page.url(), { unattended })) return { ok: false, error: 'grant-revoked' };
    if (op === 'fill') {
      for (const [wc, owner] of ownerInputs) if (owner.profileId === profile?.id && vault.siteKeyOf(owner.origin) === key) ownerInputs.delete(wc);
    }
    return await page.exec(src(op, { site: key, ...a })); } catch { return null; } }; // no page error text
  const why = r => (!r ? no('timeout', 'the page did not respond')
    : r.error === 'payment' ? no('refused', 'this form asks for payment details · Epoch never fills those')
    : r.error === 'off-site' ? no('refused', `the page left ${key}`)
    : no('not-found', 'no sign-in form on this page'));

  let p = await run('probe');
  if (p && p.ok) p = p.payment ? { error: 'payment' } : !p.password && !p.username && !p.code ? { error: 'no-form' } : p;
  if (!p || !p.ok) return why(p);
  const cred = await credentialFor(key, want, profile, requireGrant || unattended);
  if (!cred) return no('not-found', `no saved login for ${key}${want ? ' as ' + want : ''}`);
  if (p.code && !p.password) {
    const filled = await fillCode({ page, profile, unattended, agent: true, id: cred.id });
    return filled?.ok ? { ok: true, username: cred.username, message: `signed in as ${cred.username || 'the saved login'}` } : no('needs-owner', 'the one-time code needs you');
  }
  if (!p.password) { // two-step sign-in: the username page first, then wait for the password page on the same site
    if (!cred.username) return no('not-found', 'this page asks for a username first and the saved login has none');
    const f = await run('fill', { username: cred.username });
    if (!f || !f.ok) return why(f);
    p = null;
    for (const t0 = Date.now(); Date.now() - t0 < STEP_WAIT_MS && !p; await sleep(400)) {
      if (!onSite()) return no('refused', `the page left ${key}`);
      const q = await run('probe');
      if (q && q.ok && q.password) p = q;
    }
    if (!p) return no('timeout', 'entered the username, but no password field appeared');
    if (p.payment) return why({ error: 'payment' });
  }
  if (!onSite()) return no('refused', `the page left ${key}`);
  const f = await run('fill', { username: cred.username, password: cred.password });
  if (!f || !f.ok) return why(f);
  const as = cred.username || 'the saved login';
  return { ok: true, username: cred.username, message: f.submitted ? `signed in as ${as}` : `filled the sign-in form as ${as} · press its sign-in button` };
}

/** Native page input only; a synthetic submit or Epoch's own fill cannot attest to the owner's sign-in. */
function onOwnerInput(tabId, input, P, tabs = tabsOf(P)) {
  if (P?.incognito || input?.trusted !== true || input?.visible !== true || !['mouseDown', 'keyDown', 'rawKeyDown'].includes(input.type)) return;
  const wc = tabs?.wcOf(tabId);
  if (wc && !wc.isDestroyed()) {
    if (require('./takeover').list(P).some(t => t.state === 'running' && t.tabs.includes(tabId))) return;
    if (!/^https?:/i.test(wc.getURL())) return; // web pages only: internal pages never sign in (and never leave a stale entry)
    try { ownerInputs.set(wc, { profileId: P?.id, origin: new URL(wc.getURL()).origin, at: Date.now() }); } catch { return; }
    wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: src('owner') }]).catch(() => {});
  }
}
async function fillCode({ page, profile, unattended = false, agent = false, id } = {}) {
  const v = vaultOf(profile), key = require('./vault').siteKeyOf(page.url());
  if (profile?.incognito || !secure(page.url()) || !key) return { ok: false };
  if (agent && !await require('./trusted-signin').granted(profile, page.url(), { unattended })) return { ok: false };
  await v.ready;
  const candidates = v.listFor(key);
  if (agent && !id && candidates.length !== 1) return { ok: false };
  const l = candidates.find(l => !id || l.id === id);
  if (!l || (!agent && !await require('./vault').confirmOwner(`fill a one-time code on ${key}`))) return { ok: false };
  const value = await v.code(l.id);
  if (!value || require('./vault').siteKeyOf(page.url()) !== key) return { ok: false };
  if (agent && !await require('./trusted-signin').granted(profile, page.url(), { unattended })) return { ok: false };
  try { return await page.exec(src('code', { site: key, code: value.code, submit: agent })); } catch { return { ok: false }; }
}
/** The owner's notification reply: typed only into the paused page's code field on the host it paused on; never returned. */
async function replyCode(page, at, text) {
  const code = String(text || '').trim(), key = require('./vault').siteKeyOf(at);
  if (!/^[0-9A-Za-z]{4,12}$/.test(code) || !key || !secure(page.url()) || require('./vault').siteKeyOf(page.url()) !== key) return { ok: false };
  try { return { ok: (await page.exec(src('code', { site: key, code, submit: true })))?.ok === true }; } catch { return { ok: false }; }
}

/** register(ctx): keeps ctx for each profile's prompt card. No IPC of its own (save-offer uses the shared prompt card). */
function register(c) { ctx = c; }

/** pass 4.5: autofill keeps no per-profile state (each call names its profile); of(P) stays for shim callers. */
function of(_P) { return module.exports; }

module.exports = { of, isSensitiveField, WORLD, PAYMENT, USERNAME, isLoginForm, onNavigated, onRequest, onResponse, offerSave, rememberPresaved, login, fillCode, replyCode, onOwnerInput, register, _src: src };

// ---------------------------------------------------------------------------------------------
// node autofill.js : the classifier, and login/offerSave against a fake page and a fake vault (no Electron, no DOM).
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.ok(isLoginForm({ hasPassword: true, fieldNames: ['email', 'password'] }));
  assert.ok(!isLoginForm({ hasPassword: false, fieldNames: ['email'] }));
  assert.ok(!isLoginForm({ hasPassword: true, fieldNames: ['cardNumber', 'cvv', 'password'] })); // payment: never offered
  assert.ok(!isLoginForm({ hasPassword: true, fieldNames: ['username', 'cc-csc'] }));
  assert.ok(PAYMENT.test('cc-number') && PAYMENT.test('card number') && PAYMENT.test('Name on card') && !PAYMENT.test('access-token'));
  assert.ok(!PAYMENT.test('username') && !PAYMENT.test('current-password') && !PAYMENT.test('email'));
  assert.ok(PAYMENT.test('Card holder') && PAYMENT.test('MM / YY') && isSensitiveField({ type: 'text', names: ['Valid thru'] }) && isSensitiveField({ names: ['CVN'] }));
  // the hook also carries the owner's address and card capture (owner-fill.js), in this same world
  new Function(src('hook', { nonce: 'n' }));
  assert.ok(src('hook', { nonce: 'n' }).includes('function fillPage(') && !src('take').includes('function fillPage('));

  const PW = 'pa55-w0rd-secret';
  const vault = require('./vault'), realVaultOf = vault.of;
  const saved = [];
  let logins = [{ id: 'aaaaaaaaaaaaaaaa', site: 'example.com', origin: 'https://example.com', username: 'ann', at: 2 }];
  // profile A's vault holds the logins; profile B's is empty and its own (each call names its profile)
  const PA = { id: 'a' }, PB = { id: 'b' }, bSaved = [];
  const vaultA = { ready: Promise.resolve(), listFor: s => logins.filter(l => l.site === vault.siteKeyOf(s)),
    secret: async id => (/^[ab]{16}$/.test(id) ? PW : null), save: async l => { saved.push(l); } };
  const vaultB = { ready: Promise.resolve(), listFor: () => [], secret: async () => null, save: async l => { bSaved.push(l); } };
  vault.of = P => (P.id === 'a' ? vaultA : vaultB);
  require('./settings-store').of = () => ({ get: () => ({ enabled: true, onepassword: false }) });
  require('./onepassword').available = async () => false;
  const realLogin = login;
  const loginA = req => realLogin({ profile: PA, ...req }); // the self-check below signs in as profile A
  // A fake page: answers each op from a script and records every snippet it was sent.
  const fakePage = (url, answers) => {
    const sent = [];
    return { sent, url: () => url, async exec(code) {
      const op = ['probe', 'fill'].find(o => code.includes(`)(${JSON.stringify(o)},`));
      sent.push({ op, code });
      const a = answers[op];
      return typeof a === 'function' ? a(code) : Array.isArray(a) ? a.shift() : a;
    } };
  };
  (async () => {
    // refused before any page code runs: wrong site, plain http, no site
    let pg = fakePage('https://evil.test/login', {});
    assert.equal((await loginA({ site: 'example.com', page: pg })).error, 'refused'); assert.equal(pg.sent.length, 0);
    pg = fakePage('http://example.com/login', {});
    assert.equal((await loginA({ site: 'example.com', page: pg })).error, 'refused'); assert.equal(pg.sent.length, 0);
    assert.equal((await loginA({ site: '', page: pg })).error, 'bad-input');
    // a payment form: refused, and the password never left main
    pg = fakePage('https://example.com/pay', { probe: { ok: true, password: true, username: true, payment: true } });
    assert.deepEqual(await loginA({ site: 'example.com', page: pg }), { ok: false, error: 'refused', message: 'this form asks for payment details · Epoch never fills those' });
    assert.ok(pg.sent.every(s => !s.code.includes(PW)));
    // one-step: probe (no secret), then one fill; the result never carries the password
    pg = fakePage('https://example.com/login', { probe: { ok: true, password: true, username: true, payment: false }, fill: { ok: true, submitted: true } });
    const r = await loginA({ site: 'https://example.com', page: pg });
    assert.deepEqual(r, { ok: true, username: 'ann', message: 'signed in as ann' });
    assert.deepEqual(pg.sent.map(s => s.op), ['probe', 'fill']);
    assert.ok(!pg.sent[0].code.includes(PW) && pg.sent[1].code.includes(JSON.stringify(PW)), 'only the fill carries the value');
    // the page refusing at fill time (fields swapped to a payment form) is still a refusal
    pg = fakePage('https://example.com/login', { probe: { ok: true, password: true, username: true, payment: false }, fill: { ok: false, error: 'payment' } });
    assert.equal((await loginA({ site: 'example.com', page: pg })).error, 'refused');
    // two-step: the username page (no password sent), then the password page
    pg = fakePage('https://example.com/signin', { probe: [{ ok: true, password: false, username: true, payment: false }, { ok: true, password: true, username: false, payment: false }],
      fill: [{ ok: true, submitted: true }, { ok: true, submitted: true }] });
    assert.equal((await loginA({ site: 'example.com', page: pg })).ok, true);
    assert.deepEqual(pg.sent.map(s => s.op), ['probe', 'fill', 'probe', 'fill']);
    assert.ok(!pg.sent[1].code.includes(PW) && pg.sent[3].code.includes(PW));
    // no form, no page answer, no saved login (1Password off by default)
    pg = fakePage('https://example.com/', { probe: { ok: true, password: false, username: false, payment: false } });
    assert.equal((await loginA({ site: 'example.com', page: pg })).error, 'not-found');
    pg = fakePage('https://example.com/', { probe: null });
    assert.equal((await loginA({ site: 'example.com', page: pg })).error, 'timeout');
    pg = fakePage('https://example.com/', { probe: { ok: true, password: true, username: true, payment: false } });
    assert.equal((await loginA({ site: 'example.com', page: pg, username: 'bob' })).error, 'not-found');
    pg = fakePage('https://other.test/', { probe: { ok: true, password: true, username: true, payment: false } });
    assert.equal((await loginA({ site: 'other.test', page: pg })).message, 'no saved login for other.test');
    // shared hosting: a login saved for alice.github.io is never filled on attacker.github.io, whatever site is named
    logins.push({ id: 'bbbbbbbbbbbbbbbb', site: 'alice.github.io', origin: 'https://alice.github.io', username: 'alice', at: 3 });
    const form = { probe: { ok: true, password: true, username: true, payment: false }, fill: { ok: true, submitted: true } };
    for (const s of ['attacker.github.io', 'github.io', 'https://attacker.github.io/login', 'alice.github.io']) {
      pg = fakePage('https://attacker.github.io/login', { ...form });
      assert.equal((await loginA({ site: s, page: pg })).ok, false, s);
      assert.ok(!pg.sent.some(x => x.code.includes(PW)), 'the password never reached ' + s);
    }
    pg = fakePage('http://localhost:4000/login', { ...form });
    logins.push({ id: 'abababababababab', site: 'localhost:3000', origin: 'http://localhost:3000', username: 'dev', at: 4 });
    assert.equal((await loginA({ site: 'localhost:4000', page: pg })).error, 'not-found', 'another port is another site');
    pg = fakePage('http://localhost:3000/login', { ...form });
    assert.equal((await loginA({ site: 'localhost:3000', page: pg })).ok, true, 'the saved host and port fill');
    logins.splice(1);

    // profile B never fills A's login, even on the same page
    pg = fakePage('https://example.com/login', { probe: { ok: true, password: true, username: true, payment: false }, fill: { ok: true, submitted: true } });
    assert.deepEqual(await realLogin({ site: 'example.com', page: pg, profile: PB }), { ok: false, error: 'not-found', message: 'no saved login for example.com' });
    assert.ok(!pg.sent.some(x => x.code.includes(PW)), 'A\'s password never reached B\'s page');

    // save offer: a card with the site + username, password kept in main; known login with the same password: no card
    const asked = [];
    let answer = 'save';
    register({ prompt: async req => { asked.push(req); return answer; }, forProfile: P => ({ prompt: async req => { asked.push({ ...req, to: P.id }); return answer; } }) });
    assert.equal(await offerSave({ profile: PA, tabId: 1, origin: 'https://example.com', username: 'ann', password: PW }), 'same');
    assert.equal(asked.length, 0);
    assert.equal(await offerSave({ profile: PA, tabId: 1, origin: 'https://example.com', username: 'ann', password: 'changed' }), 'updated');
    assert.equal(asked[0].kind, 'login'); assert.equal(asked[0].origin, 'example.com'); assert.equal(asked[0].safe, 'not-now');
    assert.ok(!JSON.stringify(asked).includes('changed'), 'the card never shows the password');
    assert.equal(await offerSave({ profile: PA, tabId: 2, origin: 'https://new.test', username: 'zed', password: 'pw' }), 'saved');
    assert.deepEqual(saved.map(s => s.username), ['ann', 'zed']);
    answer = 'not-now';
    assert.equal(await offerSave({ profile: PA, tabId: 2, origin: 'https://new.test', username: 'amy', password: 'pw' }), 'dismissed');
    assert.equal(await offerSave({ profile: PA, tabId: 2, origin: 'https://shop.test', username: 'amy', password: '4111 1111 1111 1111' }), 'skipped');
    assert.equal(saved.length, 2);
    assert.ok(asked.every(a => a.to === 'a'), 'A\'s cards go to A\'s window');
    answer = 'save';
    assert.equal(await offerSave({ profile: PB, tabId: 3, origin: 'https://example.com', username: 'ann', password: PW }), 'saved', 'B knows nothing of A\'s login');
    assert.equal(asked.at(-1).to, 'b'); assert.equal(bSaved.length, 1); assert.equal(saved.length, 2, 'and saves into B only');

    // Post-login creation, opening an existing item and recent-fill suppression.
    const op = require('./onepassword');
    const origOp = {
      getCredential: op.getCredential,
      listMatches: op.listMatches,
      available: op.available,
      peekCachedMatches: op.peekCachedMatches,
      createItem: op.createItem,
      openItem: op.openItem,
      wasRecentlyFilled: op.wasRecentlyFilled,
      rememberFilled: op.rememberFilled
    };
    const opNotices = [], opCreated = [], opOpened = [];
    let warmOp = null, openReply = { ok: true, id: 'op1' };
    try {
      register({
        prompt: async req => { asked.push(req); return answer; },
        forProfile: P => ({
          prompt: async req => { asked.push({ ...req, to: P.id }); return answer; },
          notify: n => opNotices.push({ ...n, to: P.id })
        })
      });
      op.listMatches = async () => ({ ok: true, items: [] });
      op.available = async () => true;
      op.peekCachedMatches = () => warmOp;
      op.createItem = async (P, d) => { opCreated.push({ P: P.id, ...d }); return { ok: true, id: 'opnew1' }; };
      op.openItem = async (P, id, vaultId) => { opOpened.push({ P: P.id, id, vaultId }); return openReply; };

      // Recently filled via 1Password -> zero prompts
      op.rememberFilled(PA, 'https://op.test', 'ann', 'op-secret');
      const beforeAsk = asked.length;
      assert.equal(await offerSave({ profile: PA, tabId: 4, origin: 'https://op.test', username: 'ann', password: 'op-secret' }), 'same-op');
      assert.equal(asked.length, beforeAsk);

      // Save to 1Password primary, Epoch secondary, Not now safe
      answer = 'op-save';
      assert.equal(await offerSave({ profile: PA, tabId: 4, origin: 'https://op.test', username: 'newu', password: 'pw-hidden-1' }), 'saved-op');
      assert.deepEqual(asked.at(-1).choices.map(c => c.id), ['op-save', 'save', 'not-now']);
      assert.equal(asked.at(-1).safe, 'not-now');
      assert.ok(!JSON.stringify(asked.at(-1)).includes('pw-hidden-1'));
      assert.equal(opCreated.length, 1);

      // Fallback choice saves in Epoch vault
      answer = 'save';
      assert.equal(await offerSave({ profile: PA, tabId: 4, origin: 'https://op2.test', username: 'fallbacku', password: 'pw-hidden-2' }), 'saved');
      assert.equal(saved.at(-1).username, 'fallbacku');

      // Warm match triggers open in 1Password primary
      warmOp = [{ id: 'op1', vaultId: 'v1', username: 'newu', title: 'op.test' }];
      answer = 'op-open';
      assert.equal(await offerSave({ profile: PA, tabId: 4, origin: 'https://op.test', username: 'newu', password: 'pw-hidden-3' }), 'opened-op');
      assert.equal(asked.at(-1).choices[0].id, 'op-open');
      assert.equal(opOpened.at(-1).id, 'op1');

      // Opening failures reach the owner
      openReply = { ok: false, error: 'open-failed', message: 'Could not open this item.' };
      assert.equal(await offerSave({ profile: PA, tabId: 4, origin: 'https://op.test', username: 'newu', password: 'pw-hidden-4' }), 'failed');
      assert.ok(opNotices.at(-1).body.includes('open'));
      answer = 'op-save';
      warmOp = null;
      openReply = { ok: true };
      op.listMatches = async () => ({ ok: true, items: [{ id: 'existing', username: 'newu', vaultId: 'v1' }] });
      op.getCredential = async () => ({ ok: true, password: 'fixture' });
      const submission = { profile: PA, tabId: 4, origin: 'https://op.test', username: 'newu' };
      assert.equal(await offerSave({ ...submission, password: 'fixture' }), 'same-op');
      assert.equal(await offerSave({ ...submission, password: 'changed' }), 'opened-op');
      op.listMatches = async () => ({ ok: false, error: 'choose-account', message: 'Choose a 1Password account in Settings.' });
      assert.equal(await offerSave({ ...submission, password: 'changed' }), 'choose-account');
      assert.equal(opCreated.length, 1);
      // Presaved generated login: submit updates username in place with no prompt (1Password off) and still offers 1Password when on.
      {
        const preStore = new Map();
        const genPw = 'abc2de-fgh3jk-mnp4Qr';
        let seq = 1;
        const preVault = {
          ready: Promise.resolve(),
          listFor: s => [...preStore.values()].filter(l => l.site === vault.siteKeyOf(s)),
          secret: async id => preStore.get(id)?.password || null,
          save: async l => {
            const site = vault.siteKeyOf(l.origin);
            const id = l.id || String(seq++).padStart(16, '0');
            const row = { id, site, origin: l.origin, username: l.username || '', password: l.password, at: Date.now() };
            preStore.set(id, row);
            return row;
          },
          remove: async id => preStore.delete(id)
        };
        const prevOf = vault.of;
        vault.of = () => preVault;
        try {
          op.available = async () => false;
          const p1 = await preVault.save({ origin: 'https://signup.test', username: '', password: genPw });
          rememberPresaved(PA, 'signup.test', p1.id);
          const askCount = asked.length;
          assert.equal(await offerSave({ profile: PA, tabId: 5, origin: 'https://signup.test', username: 'new@signup.test', password: genPw }), 'updated');
          assert.equal(asked.length, askCount, 'presaved submit does not prompt when 1Password is off');
          { // §457: a save that fails for any reason is told, both for the owner's Save and for a password Epoch made
            const ok = preVault.save, notes = opNotices.length; preVault.save = async () => { throw Object.assign(new Error('/private/path'), { code: 'ENOSPC' }); };
            answer = 'save';
            assert.equal(await offerSave({ profile: PA, tabId: 5, origin: 'https://full.test', username: 'ann', password: 'pw-hidden-9' }), 'failed');
            rememberPresaved(PA, 'signup.test', p1.id); assert.equal(await offerSave({ profile: PA, tabId: 5, origin: 'https://signup.test', username: 'other@signup.test', password: genPw }), 'failed');
            preVault.save = ok; assert.deepEqual(opNotices.slice(notes).map(n => n.body), Array(2).fill('Login not saved · the disk is full'));
          }
          assert.equal(preStore.size, 1, 'exactly one login left after submit');
          assert.equal(preStore.get(p1.id).username, 'new@signup.test', 'presaved login username updated in place');
          assert.equal(preStore.get(p1.id).password, genPw);

          // Another login already has the submitted username: it is replaced only when the owner says so, and declining keeps both.
          const old = await preVault.save({ origin: 'https://change.test', username: 'ann', password: 'current-pw' });
          const spare = await preVault.save({ origin: 'https://change.test', username: '', password: genPw });
          rememberPresaved(PA, 'change.test', spare.id);
          const askChange = asked.length, was = answer;
          answer = 'not-now';
          assert.equal(await offerSave({ profile: PA, tabId: 5, origin: 'https://change.test', username: 'ann', password: genPw }), 'dismissed');
          assert.equal(asked.length, askChange + 1, 'replacing a saved password asks first');
          assert.match(asked.at(-1).text, /^update the saved password for ann\?$/);
          assert.deepEqual([preStore.get(old.id).password, preStore.get(spare.id).password], ['current-pw', genPw], 'declining loses neither password');
          answer = 'save';
          preVault.save = (save => async l => save(l.id ? l : { ...l, id: [...preStore.values()].find(r => r.origin === l.origin && r.username === (l.username || ''))?.id }))(preVault.save); // the real vault keys a login by origin and username
          assert.equal(await offerSave({ profile: PA, tabId: 5, origin: 'https://change.test', username: 'ann', password: genPw }), 'updated');
          assert.deepEqual([preStore.get(old.id).password, preStore.has(spare.id)], [genPw, false], 'accepting replaces the login and drops the presaved copy');
          answer = was;

          // With 1Password on: username still updates in Epoch and the 1Password save card is still offered.
          op.available = async () => true;
          op.listMatches = async () => ({ ok: true, items: [] });
          warmOp = null;
          answer = 'op-save';
          const p2 = await preVault.save({ origin: 'https://signup2.test', username: '', password: genPw });
          rememberPresaved(PA, 'signup2.test', p2.id);
          const beforeOpAsk = asked.length;
          assert.equal(await offerSave({ profile: PA, tabId: 5, origin: 'https://signup2.test', username: 'opuser@signup2.test', password: genPw }), 'saved-op');
          assert.equal(asked.length, beforeOpAsk + 1, '1Password save card is still offered');
          assert.equal(asked.at(-1).choices[0].id, 'op-save');
          assert.equal(preStore.get(p2.id).username, 'opuser@signup2.test');
        } finally {
          vault.of = prevOf;
        }
      }
      { // real vault (fake safeStorage): exact-origin matching when http + https exist on one site, and trimmed username
        const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-af-vault-'));
        const safe = {
          isAsyncEncryptionAvailable: async () => true,
          encryptStringAsync: async s => Buffer.from('FAKE:' + Buffer.from(s).toString('base64')),
          decryptStringAsync: async b => ({ result: Buffer.from(b.toString().slice(5), 'base64').toString() })
        };
        require('electron');
        const electronEntry = require.cache[require.resolve('electron')], prevElectron = electronEntry.exports;
        electronEntry.exports = { safeStorage: safe };
        op.available = async () => false;
        const PReal = { id: 'realvault01', name: 'real', dir: tmp };
        const prevVaultOf = vault.of;
        vault.of = realVaultOf;
        const rv = vault.of(PReal);
        try {
          await rv.ready;
          await rv.importMany([
            { origin: 'http://dup.test', username: 'ann', password: 'old-http' },
            { origin: 'https://dup.test', username: 'ann', password: 'old-https', totp: 'JBSWY3DPEHPK3PXP' }
          ]);
          const httpsId = rv.listFor('dup.test').find(l => l.origin === 'https://dup.test').id;
          assert.equal(await offerSave({ profile: PReal, tabId: 8, origin: 'http://dup.test', username: 'ann', password: 'old-http' }), 'same', 'exact origin http match sees its own password');
          assert.equal(await offerSave({ profile: PReal, tabId: 8, origin: 'https://dup.test', username: ' ann ', password: 'old-https' }), 'same', 'untrimmed username matches saved login');
          const wasAns = answer; answer = 'save';
          try {
            assert.equal(await offerSave({ profile: PReal, tabId: 8, origin: 'https://dup.test', username: 'ann', password: 'new-https' }), 'updated');
          } finally { answer = wasAns; }
          const rows = rv.listFor('dup.test');
          assert.equal(rows.filter(l => l.origin === 'https://dup.test').length, 1, 'updating https does not duplicate it');
          assert.equal(await rv.secret(httpsId), 'new-https', 'updates the existing https row');
          assert.match((await rv.code(httpsId)).code, /^\d{6}$/, 'preserves TOTP on the updated https row');
        } finally {
          realVaultOf.drop(PReal.id);
          vault.of = prevVaultOf;
          electronEntry.exports = prevElectron;
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      }
    } finally {
      Object.assign(op, origOp);
      op._setOpPath('op');
    }

    // the page snippet is valid source that embeds only JSON literals
    new Function(src('fill', { site: 'x', username: 'a"b', password: ' </script>' })); // parses
    console.log('autofill self-check ok');
  })().catch(e => { console.error(e); process.exit(1); });
}
