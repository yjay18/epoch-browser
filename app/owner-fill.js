// The owner's own autofill of saved addresses and cards (ARCHITECTURE.md 42). A real click (or ArrowDown) in a web tab's
// address or card field shows Epoch's suggestion list, a small trusted view anchored under the field; picking an entry
// fills that field's form section in the frame that owns it. A card needs Touch ID every time and an https (or loopback)
// page. Only native input (tabs' input-event / before-input-event) opens, moves or picks the list, so the page cannot
// trigger, read or spoof it. Field classification (fieldKind) and the in-page code (fillPage) are self-contained: they
// are sent into pages as source. Agents never reach any of this (no AI, agent, MCP or plugin module requires it).
// Main process; Electron is required inside functions. Self-check (classifier, placement, values; no DOM): node owner-fill.js
'use strict';

const path = require('node:path');
const wallet = require('./wallet');
const { isSensitiveField, describeField } = require('./credential-fields');

const WORLD = 1003;       // autofill's isolated world (autofill.js): the top frame's probe, fill and save capture
const CALL_MS = 1500;     // one in-page call
const ROW_H = 44, PAD = 6, MAX_ROWS = 5;
const ARM_MS = 500;       // a click on the list this soon after it shows is ignored: a page cannot time a second click onto it
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const secure = url => { try { const u = new URL(url); return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname)); } catch { return false; } };
const hostOf = url => { try { return new URL(url).host; } catch { return ''; } };

/**
 * The autocomplete token an address or card field fills from, or '' (not one). f = { type, autocomplete, names: [label,
 * name, id, placeholder, …] }. The field's own autocomplete token wins; then name and label heuristics. 'cc-csc' is
 * returned so callers can skip it: a CVV is never filled or captured. SELF-CONTAINED: sent into pages as source.
 */
function fieldKind(f, classify = isSensitiveField) {
  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
  const type = clean(f && f.type), ac = clean(f && f.autocomplete).split(' ');
  if (/^(password|hidden|checkbox|radio|submit|button|reset|image|file|range|color|date|datetime-local|time|search|number)$/.test(type) && !(type === 'number' && ac.some(t => t.startsWith('cc-')))) return '';
  if (classify(f, true)) return '';
  const TOKENS = ['name', 'given-name', 'additional-name', 'family-name', 'organization', 'street-address', 'address-line1', 'address-line2',
    'address-line3', 'address-level1', 'address-level2', 'postal-code', 'country', 'country-name', 'tel', 'email', 'cc-name', 'cc-given-name',
    'cc-family-name', 'cc-number', 'cc-exp', 'cc-exp-month', 'cc-exp-year', 'cc-csc'];
  const hit = ac.filter(t => TOKENS.includes(t)).pop();
  if (hit) return hit;
  if (ac.some(t => /^tel(-|$)/.test(t))) return 'tel';
  if (ac.some(t => /^(username|current-password|new-password|one-time-code)$/.test(t))) return '';
  const names = (Array.isArray(f && f.names) ? f.names : []).map(clean).filter(Boolean);
  if (names.some(n => /user.?name|log.?in|search|coupon|promo|voucher|captcha|pass(word|wd|phrase)/.test(n))) return '';
  const RULES = [
    ['cc-csc', /cvv|cvc|csc|cvn|card.?verif|\bcid\b/],
    ['cc-number', /card.?(num|no\b)|credit.?card|(^|[^a-z])cc.?num|\bpan\b/],
    ['cc-name', /name.?on.?card|card.?holder|(^|[^a-z])cc.?name/],
    ['cc-exp-month', /(exp|expiry|expiration|valid).{0,16}(month|\bmm\b)|(^|[^a-z])cc.?month/],
    ['cc-exp-year', /(exp|expiry|expiration|valid).{0,16}(year|\byy)|(^|[^a-z])cc.?year/],
    ['cc-exp', /\bexp(iry|iration)?\b|exp.?date|mm ?\/ ?yy|valid.?thru|(^|[^a-z])cc.?exp/],
    ['email', /e.?mail/],
    ['tel', /phone|mobile|\btel\b/],
    ['organization', /company|organi[sz]ation|business.?name/],
    ['address-line2', /address.?(line)?.?2|addr.?2|\bapt\b|apartment|suite|\bunit\b|\bflat\b/],
    ['address-line3', /address.?(line)?.?3|addr.?3/],
    ['address-line1', /address.?(line)?.?1|addr.?1|street|\baddress\b/],
    ['address-level2', /\bcity\b|\btown\b|locality|suburb/],
    ['postal-code', /\bzip\b|zip.?code|postal|post.?code/],
    ['country', /country/],
    ['address-level1', /\bstate\b|province|county|region/],
    ['given-name', /first.?name|given.?name|\bfname\b|forename/],
    ['family-name', /last.?name|surname|family.?name|\blname\b/],
    ['name', /full.?name|\bname\b/]
  ];
  for (const [token, re] of RULES) if (names.some(n => re.test(n))) return token;
  return type === 'email' ? 'email' : type === 'tel' ? 'tel' : '';
}

// ---------------------------------------------------------------------------------------------
// In-page code: the top frame runs it in WORLD; a child frame (a payment iframe) in that frame's own main world, so only
// that frame's own scripts could see it, and they own the field anyway. Returns JSON-safe values. 'capture' is called by
// autofill.js's submit hook in WORLD with the form element; it never reads a cc-csc field.
function fillPage(op, a, fieldKind, describe, classify) {
  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const names = el => describe(el).names.map(clean).filter(Boolean);
  const tokenOf = el => {
    const t = fieldKind({ type: el.type, autocomplete: el.getAttribute('autocomplete'), names: names(el) });
    return t === 'address-line1' && el.tagName === 'TEXTAREA' ? 'street-address' : t;
  };
  const isCard = t => t.startsWith('cc-');
  const section = el => (String(el.getAttribute('autocomplete') || '').toLowerCase().match(/\b(section-\S+|shipping|billing)\b/g) || []).join(' ');
  const usable = el => !el.disabled && !el.readOnly && el.getClientRects().length > 0 &&
    (!el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) && (r => r.width > 2 && r.height > 2)(el.getBoundingClientRect());
  const FIELDS = 'input, select, textarea';
  // §457: the password fields a new password goes into. A form that changes one also asks for the present password: that one is never
  // filled, whether the page marks it or only its name, its place before the new one or its being the first of three says so.
  const newFields = pws => {
    const kind = p => { const said = (yes, no) => names(p).some(n => yes.test(n) && !no?.test(n));
      return said(/current|existing|previous|(^|[^a-z])old/i, /new/i) || said(/[a-z]Old/, /new/i) ? 'old'
        : said(/confirm|repeat|again|re-?type|re-?enter|verif/i) ? 'confirm' : said(/new/i) ? 'new' : ''; };
    const k = pws.map(kind), n = k.indexOf('new'), c = k.indexOf('confirm');
    if (pws.length < 2) return pws.filter((p, i) => k[i] !== 'old' && /\bnew-password\b/i.test(p.getAttribute('autocomplete') || ''));
    return pws.filter((p, i) => k[i] ? k[i] !== 'old' : n >= 0 ? c < 0 && i === n + 1 : c >= 0 ? i === c - 1 : k.includes('old') || pws.length === 2 || i > 0);
  };
  // The fields that go with `el`: same form, same autocomplete section, same kind (address or card), and the run of
  // fields around it in which no token repeats (a second name or street starts the next section, as in Chrome).
  const group = el => {
    const card = isCard(tokenOf(el)), sec = section(el), scope = el.form || el.closest('form') || document;
    const runs = [];
    let cur = new Map();
    for (const f of scope.querySelectorAll(FIELDS)) {
      const t = tokenOf(f);
      if (!t || t === 'cc-csc' || isCard(t) !== card || section(f) !== sec || (f !== el && !usable(f))) continue;
      if (cur.has(t)) { runs.push(cur); cur = new Map(); }
      cur.set(t, f);
    }
    runs.push(cur);
    return runs.find(r => [...r.values()].includes(el)) || new Map();
  };

  if (op === 'focus') { // the focused field, or the frame that holds focus (its index in window.frames = WebFrameMain.frames)
    const el = document.activeElement;
    if (el && (el.tagName === 'IFRAME' || el.tagName === 'FRAME')) {
      let i = -1;
      for (let k = 0; k < frames.length; k++) if (frames[k] === el.contentWindow) i = k;
      const r = el.getBoundingClientRect();
      return i < 0 ? null : { frame: i, x: r.left + el.clientLeft, y: r.top + el.clientTop };
    }
    if (!el || !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || !usable(el)) return null;
    const token = tokenOf(el), said = names(el).join(' ');
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    // §174: a one-time code box (never a card's security code) lists codes from mail, Epoch TOTP, and 1Password OTP
    const otp = !token && el.tagName === 'INPUT' && !/^(password|hidden|checkbox|radio|submit|button|file)$/i.test(el.type) && !/card|cvv|cvc|csc/i.test(said) &&
      (/\bone-time-code\b/i.test(ac) || /\botp\b|one.?time|verification.?code|security.?code|passcode|\b2fa\b|\bmfa\b|(auth\w*|log.?in|sign.?in|confirm\w*|access)\s*code/i.test(said));
    if (otp) { window.__epochFillField = el; const r = el.getBoundingClientRect(); return { token: 'one-time-code', otp: true, card: false, login: false, loginField: '', x: r.left, y: r.top, w: r.width, h: r.height }; }
    const root = el.form || document;
    const pws = Array.from(root.querySelectorAll('input[type=password]')).filter(p => usable(p) && !classify(describe(p), true));
    const hasSignInPw = pws.some(p => !/\bnew-password\b/i.test(p.getAttribute('autocomplete') || ''));
    const hasCardInRoot = Array.from(root.querySelectorAll(FIELDS)).some(f => usable(f) && isCard(tokenOf(f)));
    if (el.tagName === 'INPUT' && el.type === 'password' && !hasCardInRoot && !classify(describe(el), true)) {
      window.__epochFillField = el;
      const r = el.getBoundingClientRect();
      const isNew = newFields(pws).includes(el);
      const forms = window.__epochFillForms || (window.__epochFillForms = new WeakMap());
      let formKey = forms.get(root);
      if (!formKey) { formKey = String((window.__epochFillFormSeq = (window.__epochFillFormSeq || 0) + 1)); forms.set(root, formKey); }
      return { token: isNew ? 'new-password' : 'current-password', card: false, login: true, loginField: isNew ? 'new-password' : 'password', newPassword: isNew, formKey, otp: false, x: r.left, y: r.top, w: r.width, h: r.height };
    }
    const userLike = !token && el.tagName === 'INPUT' && !/^(password|hidden|checkbox|radio|submit|button|file)$/i.test(el.type) && !hasCardInRoot &&
      (/\busername\b/.test(ac) || ((hasSignInPw || !pws.length) && /\buser(name|id)?\b|user.?name|user.?id|\blogin\b|account.?name|sign.?in/i.test(said)));
    if (userLike && (hasSignInPw || !pws.length)) {
      window.__epochFillField = el;
      const r = el.getBoundingClientRect();
      return { token: 'username', card: false, login: true, loginField: hasSignInPw ? 'username' : 'username-only', otp: false, x: r.left, y: r.top, w: r.width, h: r.height };
    }
    if (!token || token === 'cc-csc') return null;
    window.__epochFillField = el; // what a pick fills from; the fill checks it still has focus
    const r = el.getBoundingClientRect();
    const login = pws.length > 0; // a sign-in form: the vault's
    const loginField = token === 'email' && !hasCardInRoot ? (hasSignInPw ? 'username' : !pws.length ? 'username-only' : '') : '';
    return { token, card: isCard(token), login, loginField, x: r.left, y: r.top, w: r.width, h: r.height };
  }

  if (op === 'fill') {
    const el = window.__epochFillField;
    if (!el || !el.isConnected || el !== document.activeElement || isCard(tokenOf(el)) !== !!a.card) return { ok: false, error: 'moved' };
    const v = a.values || {};
    const low = s => clean(s).toLowerCase();
    const num = s => { const m = /^\D*(\d{1,4})/.exec(clean(s)); return m ? +m[1] : NaN; };
    const choose = (f, t) => { // a <select>: the option whose value or text matches
      const opts = Array.from(f.options).filter(o => !o.disabled && o.value !== '');
      let hit;
      if (t === 'cc-exp-month') hit = opts.find(o => num(o.value) === +v.month) || opts.find(o => num(o.text) === +v.month);
      else if (t === 'cc-exp-year') hit = opts.find(o => [num(o.value), num(o.text)].some(x => x === +v.year || x === +v.year % 100));
      else {
        const want = [v[t], t.startsWith('country') ? v.country : '', t.startsWith('country') ? v.countryName : ''].filter(Boolean).map(low);
        hit = opts.find(o => want.includes(low(o.value))) || opts.find(o => want.includes(low(o.text)));
      }
      return hit ? hit.value : null;
    };
    const text = (f, t) => {
      const hint = low([f.placeholder, f.getAttribute('aria-label'), ...names(f)].join(' '));
      if (t === 'cc-exp') {
        const sep = /\s\/\s/.test(f.placeholder || '') ? ' / ' : /-/.test(f.placeholder || '') ? '-' : '/';
        return v.month + sep + (/yyyy|aaaa/.test(hint) || f.maxLength === 7 || f.maxLength === 9 ? v.year : String(v.year).slice(2));
      }
      if (t === 'cc-exp-year') return f.maxLength === 2 || /\byy\b/.test(hint) ? String(v.year).slice(2) : v.year;
      if (t === 'street-address') return f.tagName === 'TEXTAREA' ? v[t] : String(v[t] || '').split('\n').join(', ');
      if (t === 'country' || t === 'country-name') return v.countryName || v.country;
      return v[t];
    };
    const put = (f, val) => { // native setter, so frameworks that track .value (React) see the change
      const proto = f.tagName === 'SELECT' ? HTMLSelectElement.prototype : f.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(f, val);
      f.dispatchEvent(new Event('input', { bubbles: true }));
      f.dispatchEvent(new Event('change', { bubbles: true }));
    };
    if (a.otp) { if (!/^[A-Za-z0-9]{4,12}$/.test(String(a.code))) return { ok: false, error: 'moved' }; put(el, String(a.code)); return { ok: true, filled: 1 }; }
    if (a.generate) {
      if (el.tagName !== 'INPUT' || el.type !== 'password' || classify(describe(el), true) || !a.password) return { ok: false, error: 'moved' };
      const root = el.form || document;
      if (Array.from(root.querySelectorAll(FIELDS)).some(f => usable(f) && isCard(tokenOf(f)))) return { ok: false, error: 'refused' };
      const pws = Array.from(root.querySelectorAll('input[type=password]')).filter(p => usable(p) && !classify(describe(p), true));
      const targets = newFields(pws);
      if (!targets.includes(el)) return { ok: false, error: 'moved' };
      for (const p of targets) put(p, a.password);
      const gf = window.__epochGenForms || (window.__epochGenForms = new WeakMap());
      gf.set(root, targets);
      const cands = Array.from(root.querySelectorAll('input:not([type=password])')).filter(f =>
        usable(f) && /^(text|email|tel)$/i.test(f.type) && !isCard(tokenOf(f)) && !classify(describe(f), true) && f.value.trim());
      const uf = cands.find(f => tokenOf(f) === 'email' || /\b(username|email)\b/i.test(f.getAttribute('autocomplete') || '') || /user.?name|user.?id|\blogin\b|email|account/i.test(names(f).join(' ')))
        || cands.filter(f => f.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).pop() || null;
      return { ok: true, filled: targets.length, username: uf ? uf.value.trim().slice(0, 256) : '' };
    }
    if (a.login) {
      const root = el.form || document;
      if (Array.from(root.querySelectorAll(FIELDS)).some(f => usable(f) && isCard(tokenOf(f)))) return { ok: false, error: 'refused' };
      const pws = Array.from(root.querySelectorAll('input[type=password]')).filter(usable);
      if (a.usernameOnly && !pws.length && el.tagName === 'INPUT' && el.type !== 'password' && a.username) {
        put(el, a.username);
        return { ok: true, filled: 1 };
      }
      if (!a.password) return { ok: false, error: 'moved' };
      let uf = null, pf = null;
      if (el.type === 'password') {
        pf = el;
        const cands = Array.from(root.querySelectorAll('input:not([type=password])')).filter(f => usable(f) && !/^(hidden|checkbox|radio|submit|button|file|search)$/i.test(f.type));
        uf = cands.find(f => tokenOf(f) === 'email' || /\busername\b/i.test(f.getAttribute('autocomplete') || '') || /user.?name|user.?id|\blogin\b|email/i.test(names(f).join(' ')))
          || cands.filter(f => f.compareDocumentPosition(pf) & Node.DOCUMENT_POSITION_FOLLOWING).pop() || null;
      } else {
        uf = el;
        pf = pws.find(p => !/\bnew-password\b/i.test(p.getAttribute('autocomplete') || '')) || pws[0] || null;
      }
      let filled = 0;
      if (uf && typeof a.username === 'string' && a.username) { put(uf, a.username); filled++; } // §457: the account picked, never one account's name with another's password
      if (pf) { put(pf, a.password); filled++; }
      return { ok: true, filled };
    }
    let filled = 0;
    for (const [t, f] of group(el)) {
      if (f !== el && f.tagName !== 'SELECT' && f.value) continue; // what the owner typed elsewhere stays
      const val = f.tagName === 'SELECT' ? choose(f, t) : text(f, t);
      if (val == null || val === '') continue;
      put(f, String(val));
      filled++;
    }
    return { ok: true, filled };
  }

  if (op === 'capture') { // a submitted form's first address and first card (WORLD only; never the CVV)
    const out = {};
    const fields = Array.from(a.form.querySelectorAll(FIELDS));
    for (const card of [false, true]) {
      const first = fields.find(f => { const t = tokenOf(f); return t && t !== 'cc-csc' && isCard(t) === card && clean(f.value) && usable(f); });
      if (!first) continue;
      const g = group(first);
      const val = t => {
        const f = g.get(t);
        if (!f) return '';
        if (f.tagName !== 'SELECT') return String(f.value).trim().slice(0, 200);
        const o = f.selectedOptions[0];
        return !o || !o.value ? '' : t.startsWith('cc-') || /^[a-z]{2}$/i.test(o.value) ? clean(o.value) : clean(o.text).slice(0, 200);
      };
      if (card) {
        let m = val('cc-exp-month'), y = val('cc-exp-year');
        const e = /^\s*(\d{1,2})\s*[/\-. ]+\s*(\d{4}|\d{2})\s*$/.exec(val('cc-exp'));
        if (e) { m = e[1]; y = e[2]; }
        out.card = { number: val('cc-number').replace(/[\s-]/g, ''), expMonth: parseInt(m, 10), expYear: parseInt(y, 10),
          name: val('cc-name') || [val('cc-given-name'), val('cc-family-name')].filter(Boolean).join(' ') };
      } else {
        const street = val('street-address') ? val('street-address').split(/\n/) : [val('address-line1'), val('address-line2'), val('address-line3')];
        out.address = { name: val('name') || [val('given-name'), val('additional-name'), val('family-name')].filter(Boolean).join(' '),
          organisation: val('organization'), street: street.map(s => s.trim()).filter(Boolean).slice(0, 3), city: val('address-level2'),
          region: val('address-level1'), postcode: val('postal-code'), country: val('country') || val('country-name'), phone: val('tel'), email: val('email') };
      }
    }
    return out;
  }
  return null;
}
/** fillPage and fieldKind as call arguments, for autofill.js's submit hook in WORLD. */
const KIND_SRC = `(f => (${fieldKind})(f, (${isSensitiveField})))`;
const FILL_SRC = `(op, a, kind) => (${fillPage})(op, a, kind, (${describeField}), (${isSensitiveField}))`;
const PAGE_ARGS = `(${FILL_SRC}),(${KIND_SRC})`;
const src = (op, a = {}) => `(${FILL_SRC})(${JSON.stringify(op)},${JSON.stringify(a)},(${KIND_SRC}))`;

// ---------------------------------------------------------------------------------------------
// What a pick sends into the page, and what the list shows (never a card number: its last 4 and expiry only)

const two = n => String(n).padStart(2, '0');
const split = name => { const p = String(name || '').trim().split(/\s+/).filter(Boolean); const family = p.length > 1 ? p.pop() : ''; return [p.join(' '), family]; };
const regionName = code => { try { return /^[A-Z]{2}$/i.test(code) ? new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()) : ''; } catch { return ''; } };
function addressValues(x) {
  const [given, family] = split(x.name);
  return { name: x.name, 'given-name': given, 'family-name': family, organization: x.organisation, 'street-address': x.street.join('\n'),
    'address-line1': x.street[0] || '', 'address-line2': x.street[1] || '', 'address-line3': x.street[2] || '', 'address-level2': x.city,
    'address-level1': x.region, 'postal-code': x.postcode, country: x.country, countryName: regionName(x.country), tel: x.phone, email: x.email };
}
function cardValues(c) {
  const [given, family] = split(c.name);
  return { 'cc-name': c.name, 'cc-given-name': given, 'cc-family-name': family, 'cc-number': c.number, 'cc-exp-month': two(c.expMonth),
    month: two(c.expMonth), year: String(c.expYear) };
}
const addressItem = x => ({ id: x.id, title: x.label || x.name || x.street[0] || x.email, sub: [x.street[0], x.city, x.postcode].filter(s => s && s !== (x.label || x.name || x.street[0])).join(', ') });
/**
 * The list for a field (hit: { token, card, login }): cards; else addresses, each fill shown once (identical saved
 * addresses are one entry). An email or phone field lists that value (titled by it, entries without one left out),
 * and a sign-in form's email field lists nothing: logins are the vault's job.
 */
function suggest(hit, cards, addresses) {
  if (hit.card) return cards.map(cardItem);
  if (hit.login && hit.token === 'email') return [];
  const key = hit.token === 'email' ? 'email' : hit.token === 'tel' ? 'phone' : '', seen = new Set();
  return addresses.filter(x => {
    const fill = JSON.stringify(addressValues(x));
    return (!key || x[key]) && !seen.has(fill) && seen.add(fill);
  }).map(x => (key ? { id: x.id, title: x[key], sub: x.name } : addressItem(x)));
}
const cardItem = c => ({ id: c.id, title: c.nickname || 'Card', sub: `•••• ${c.last4} · ${two(c.expMonth)}/${two(c.expYear % 100)}` });

/** Where the list goes (window pixels): under the field, else above it; inside the window. rect: CSS px in the tab's page. */
function place(rect, view, zoom, [winW, winH], rows) {
  const w = Math.round(Math.min(380, Math.max(260, rect.w * zoom))), h = Math.min(rows, MAX_ROWS) * ROW_H + 2 * PAD;
  let y = Math.round(view.y + (rect.y + rect.h) * zoom) + 2;
  if (y + h > winH) y = Math.round(view.y + rect.y * zoom) - h - 2;
  return { x: Math.max(0, Math.min(Math.round(view.x + rect.x * zoom), winW - w)), y: Math.max(0, Math.min(y, winH - h)), width: w, height: h };
}

// ---------------------------------------------------------------------------------------------
// The list: one trusted view per window (shell/fill.html, its own preload), shown over the tab

let ctx = null;
const popups = new Map(); // BaseWindow -> { view, ready, open: null | the open list's state }
const seqs = new Map();   // BaseWindow -> the latest probe, so an older one never shows over a newer one
const pendingOffers = new WeakMap(); // WebContents -> { frame, url, formKey, password } (cleared on pick and navigation)
const presavedByForm = new WeakMap(); // WebContents -> Map<`${url}\0${formKey}`, loginId> (cleared on navigation)
const watchedWcs = new WeakSet();

function watchTab(wc) {
  if (!wc || watchedWcs.has(wc) || typeof wc.on !== 'function') return;
  watchedWcs.add(wc);
  wc.on('did-start-navigation', d => {
    if (!d || (d.isMainFrame !== false && d.isSameDocument !== true)) {
      pendingOffers.delete(wc);
      presavedByForm.delete(wc);
    }
  });
}

function vaultEnabled(P) {
  try { const ss = require('./settings-store'), v = (P ? ss.of(P) : ss).get('vault'); return !(v && v.enabled === false); } catch { return true; }
}

async function canOfferGenerate(P, hit, safe) {
  if (!hit?.newPassword || !safe || P?.incognito || !vaultEnabled(P)) return false;
  const v = require('./vault').of(P);
  await v.ready;
  if (typeof v.available === 'function') return await v.available();
  return v.status?.() !== 'locked';
}

function offerPasswordFor(wc, hit) {
  watchTab(wc);
  const cur = pendingOffers.get(wc);
  if (cur && cur.frame === hit.frame && cur.url === hit.url && cur.formKey === hit.formKey) return cur.password;
  const password = require('./vault').generatePassword();
  pendingOffers.set(wc, { frame: hit.frame, url: hit.url, formKey: hit.formKey, password });
  return password;
}

async function presaveGenerated(o, username, password) {
  const vaultMod = require('./vault'), v = vaultMod.of(o.P);
  await v.ready;
  const site = vaultMod.siteKeyOf(o.url);
  const key = `${o.url}\0${o.formKey || ''}`;
  let byForm = presavedByForm.get(o.wc);
  const prevId = byForm?.get(key), rows = v.listFor(site);
  const prev = prevId ? rows.find(l => l.id === prevId) : null;
  // Never over a login this form did not presave: on a change-password form the owner still needs the saved one, and the
  // site has not accepted the new one yet. Submit asks before it replaces (autofill.js offerSave).
  const free = u => !rows.some(l => l.username === u && l.id !== prev?.id);
  const name = username && free(username) ? username : free('') ? '' : null;
  if (name === null) throw Object.assign(new Error('Epoch asks when you submit this form'), { code: 'refused' }); // §457: said, or the owner takes it for saved
  const saved = await v.save({ ...(prev ? { id: prev.id } : {}), origin: o.url, username: name, password });
  if (saved?.id) {
    watchTab(o.wc);
    if (!byForm) { byForm = new Map(); presavedByForm.set(o.wc, byForm); }
    byForm.set(key, saved.id);
    require('./autofill').rememberPresaved(o.P, saved.site || site, saved.id);
  }
  return saved;
}

function bounded(p) {
  let timer;
  const late = new Promise(r => { timer = setTimeout(r, CALL_MS, null); });
  return Promise.race([Promise.resolve(p).catch(() => null), late]).finally(() => clearTimeout(timer));
}
const run = (wc, frame, op, a) => bounded(frame === wc.mainFrame
  ? wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: src(op, a) }])
  : frame.executeJavaScript(src(op, a)));

/** The focused address or card field of a tab, through its frames: { frame, url, token, card, rect } (rect in the tab's CSS px). */
async function locate(wc) {
  const n = v => (Number.isFinite(v) ? v : NaN);
  let frame = wc.mainFrame, ox = 0, oy = 0;
  for (let depth = 0; depth < 6 && frame && !frame.isDestroyed(); depth++) {
    const r = await run(wc, frame, 'focus');
    if (!r || typeof r !== 'object') return null;
    if (Number.isInteger(r.frame)) { ox += n(r.x); oy += n(r.y); frame = frame.frames[r.frame]; continue; }
    const rect = { x: ox + n(r.x), y: oy + n(r.y), w: n(r.w), h: n(r.h) };
    if (typeof r.token !== 'string' || Object.values(rect).some(Number.isNaN)) return null;
    return { frame, url: frame.url, token: r.token, card: r.card === true, login: r.login === true, loginField: typeof r.loginField === 'string' ? r.loginField : '', newPassword: r.newPassword === true, formKey: typeof r.formKey === 'string' ? r.formKey : '', otp: r.otp === true, rect };
  }
  return null;
}

function popupOf(win, P, prefs) {
  const had = popups.get(win);
  if (had && !had.view.webContents.isDestroyed()) return had;
  const { WebContentsView } = require('electron');
  // focusOnNavigation off: Electron focuses a window's view when its page loads in the active window (ReadyToCommitNavigation),
  // so loading fill.html took the keys off the page's field and the before-input-event below never saw them
  // (with it off the list never has focus and the field never sees a blur).
  const view = new WebContentsView({ webPreferences: { ...prefs, focusOnNavigation: false, preload: path.join(__dirname, 'shell', 'preload-fill.js'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const wc = view.webContents;
  view.setBackgroundColor('#00000000');
  wc.on('will-navigate', e => e.preventDefault());
  wc.on('will-redirect', e => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  try { require('./looks').attach(wc, P, 'shell'); } catch {}
  view.setVisible(false);
  win.contentView.addChildView(view);
  const p = { view, profile: P, open: null, ready: wc.loadFile(path.join(__dirname, 'shell', 'fill.html')).catch(() => {}) };
  popups.set(win, p);
  p.closed = () => { close(win); popups.delete(win); seqs.delete(win); }; win.once('closed', p.closed);
  return p;
}

/** Close the list in this window (Escape, a click elsewhere, typing, scrolling, another tab, a navigation). */
function close(win) {
  const p = popups.get(win);
  if (!p || !p.open) return;
  const o = p.open;
  p.open = null;
  for (const off of o.off) { try { off(); } catch {} }
  popups.delete(win); win.removeListener('closed', p.closed);
  if (!win.isDestroyed()) win.contentView.removeChildView(p.view);
  if (!p.view.webContents.isDestroyed()) p.view.webContents.close();
}

async function show(o) {
  close(o.win);
  const view = o.tabs.viewOf(o.tabId);
  if (!view || o.wc.isDestroyed()) return;
  const p = popupOf(o.win, o.P, o.prefs); // prefs: --shot's offscreen rendering, as the tabs'
  const st = { ...o, sel: -1, off: [], at: Infinity }; // at: when it went on screen
  p.open = st;
  await p.ready;
  if (p.open !== st || o.wc.isDestroyed()) { if (p.open === st) close(o.win); return; }
  const send = () => p.view.webContents.send('fill:show', { items: st.items.map(({ title, sub, kind }) => ({ title, sub, divider: kind === 'divider' })), sel: st.sel });
  const on = (em, ev, fn) => { em.on(ev, fn); st.off.push(() => em.removeListener(ev, fn)); };
  on(o.wc, 'before-input-event', (e, i) => { // the page never sees the keys the list takes
    if (p.open !== st || i.type !== 'keyDown') return;
    const n = st.items.length;
    if (i.key === 'ArrowDown' || i.key === 'ArrowUp') { e.preventDefault(); do { st.sel = ((st.sel < 0 && i.key === 'ArrowUp' ? 0 : st.sel) + (i.key === 'ArrowDown' ? 1 : -1) + n) % n; } while (st.items[st.sel].kind === 'divider'); send(); }
    else if (i.key === 'Enter' && st.sel >= 0) { e.preventDefault(); pick(o.win, st.sel); }
    else if (i.key === 'Escape') { e.preventDefault(); close(o.win); }
    else if (!/^(Shift|Meta|Control|Alt|CapsLock)$/.test(i.key)) close(o.win); // typing: the list goes (no filtering)
  });
  // a click on the list (even its padding) makes it first responder: hand the keys straight back to the field
  on(p.view.webContents, 'focus', () => { if (p.open === st && !o.wc.isDestroyed()) o.wc.focus(); });
  on(o.wc, 'did-start-navigation', d => { if (!d || d.isMainFrame !== false) close(o.win); });
  on(o.wc, 'destroyed', () => close(o.win));
  // focus left the page, and not for the list itself (a click on the list focuses its view first)
  on(o.wc, 'blur', () => setTimeout(() => { if (p.open === st && !p.view.webContents.isFocused() && !o.wc.isFocused()) close(o.win); }, 80));
  on(o.win, 'resize', () => close(o.win));
  o.win.contentView.addChildView(p.view); // on top of the tab and the bar
  p.view.setBounds(place(o.rect, view.getBounds(), o.wc.getZoomFactor(), o.win.getContentSize(), st.items.length));
  p.view.setVisible(true);
  st.at = Date.now();
  send();
}

function notifyOwner(P, body) {
  const pc = ctx && ctx.forProfile ? ctx.forProfile(P) : null;
  if (pc && pc.notify) pc.notify({ title: 'Epoch · 1Password', body });
}

async function buildLoginItems(P, url, usernameOnly = false) {
  const vaultMod = require('./vault');
  const op = require('./onepassword');
  const items = [];
  const v = vaultMod.of(P);
  await v.ready;
  const site = vaultMod.siteKeyOf(url);
  for (const l of v.listFor(site)) {
    items.push({ id: `vault:${l.id}`, kind: 'vault-login', loginId: l.id, username: l.username || '', title: l.username || site, sub: 'Epoch vault' });
  }
  if (op.enabled(P)) {
    const cached = op.peekCachedMatches(P, url);
    if (Array.isArray(cached)) {
      for (const m of cached) {
        const subTitle = m.title && m.username && m.title !== m.username ? `${m.title} · 1Password` : '1Password';
        items.push({ id: `op:${m.id}`, kind: 'op-login', opId: m.id, accountId: m.accountId, vaultId: m.vaultId, username: m.username, title: m.username || m.title || site || 'Login', sub: subTitle });
      }
      const related = op.relatedMatches(P, url).filter(m => !usernameOnly || m.username);
      if (related.length) items.push({ kind: 'divider', title: `Other logins for ${related[0].domain}` });
      for (const m of related) items.push({ kind: 'op-login', opId: m.id, accountId: m.accountId, vaultId: m.vaultId, username: m.username, title: m.username || m.title, sub: m.savedHost });
    } else if (!usernameOnly && await op.installed()) {
      items.push({ id: 'op-unlock', kind: 'op-unlock', title: 'Fill from 1Password', sub: 'Unlock 1Password' });
    }
  }
  return usernameOnly ? items.filter(i => i.username || i.kind === 'divider') : items;
}

async function buildOtpItems(P, url) {
  const vaultMod = require('./vault');
  const op = require('./onepassword');
  const items = [];
  if (op.enabled(P)) {
    const cached = op.peekCachedMatches(P, url);
    if (Array.isArray(cached)) {
      for (const m of cached) {
        if (m.hasTotp === false) continue;
        items.push({ id: `op-otp:${m.id}`, kind: 'op-otp', opId: m.id, accountId: m.accountId, vaultId: m.vaultId, title: m.title || hostOf(url) || '1Password 2FA', sub: [m.username, '1Password'].filter(Boolean).join(' · ') });
      }
    } else if (await op.installed()) {
      items.push({ id: 'op-otp-unlock', kind: 'op-otp-unlock', title: 'Fill 2FA from 1Password', sub: 'Unlock to check items' });
    }
  }
  const v = vaultMod.of(P);
  await v.ready;
  const site = vaultMod.siteKeyOf(url);
  for (const l of v.listFor(site)) {
    const c = await v.code(l.id);
    if (c && c.code) items.push({ id: `vault-totp:${l.id}`, kind: 'vault-totp', loginId: l.id, code: c.code, title: c.code, sub: [l.username || site, 'Epoch 2FA'].filter(Boolean).join(' · ') });
  }
  const codes = await require('./mail-codes').recent(P);
  const ago = at => { const m = Math.max(0, Math.round((Date.now() - at) / 60000)); return m ? m + ' min ago' : 'just now'; };
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    items.push({ id: String(i), kind: 'mail-otp', code: c.code, title: c.code, sub: [c.from, ago(c.at)].filter(Boolean).join(' · ') });
  }
  return items;
}

/** A real click or ArrowDown in a field: look at what has focus and show the list when it is an address, card, login, or code field. */
const needsSecure = hit => !!(hit.card || hit.otp || (hit.loginField && hit.loginField !== 'username-only'));

async function probe(tabId, w, click) {
  const seq = (seqs.get(w.win) || 0) + 1;
  seqs.set(w.win, seq);
  const wc = w.tabs.wcOf(tabId);
  if (!wc || wc.isDestroyed() || !/^https?:/i.test(wc.getURL())) return;
  const hit = await locate(wc);
  if (!hit || seqs.get(w.win) !== seq) return;
  if (click) { // the click landed on the focused field itself, not something a page script focused after it
    const z = wc.getZoomFactor() || 1, x = click.x / z, y = click.y / z, r = hit.rect;
    if (x < r.x - 1 || x > r.x + r.w + 1 || y < r.y - 1 || y > r.y + r.h + 1) return;
  }
  const safe = secure(wc.getURL()) && secure(hit.url);
  if (!safe && needsSecure(hit)) return; // cards, sign-in forms and codes: https (or loopback) only
  if (hit.otp) {
    const items = await buildOtpItems(w.P, hit.url);
    if (!items.length || seqs.get(w.win) !== seq) return;
    return show({ ...w, tabId, wc, ...hit, items });
  }
  if (hit.loginField && safe) { // a lone email box on an http page still gets address suggestions below, never logins
    const items = await buildLoginItems(w.P, hit.url, hit.loginField === 'username-only');
    if (await canOfferGenerate(w.P, hit, safe)) {
      const password = offerPasswordFor(wc, hit);
      items.unshift({ id: 'generate', kind: 'generate', title: 'Use strong password', sub: password, password });
    }
    if (seqs.get(w.win) !== seq) return;
    if (items.length) return show({ ...w, tabId, wc, ...hit, items });
    if (hit.loginField !== 'username-only') return;
  }
  const store = wallet.of(w.P);
  await store.ready;
  const items = suggest(hit, process.platform === 'win32' ? [] : store.cards(), store.addresses()); // §283: cards need Touch ID
  if (!items.length || seqs.get(w.win) !== seq) return;
  await show({ ...w, tabId, wc, ...hit, items });
}

function pageAliveAt(o) {
  return !o.wc.isDestroyed() && !o.frame.isDestroyed() && o.frame.url === o.url && secure(o.wc.getURL()) && secure(o.frame.url);
}

async function commitFill(o, payload) {
  if (!pageAliveAt(o)) return { ok: false, error: 'moved' };
  if (!o.wc.isFocused()) o.wc.focus();
  const r = await run(o.wc, o.frame, 'fill', payload);
  return r && r.ok === true ? { ok: true, filled: r.filled || 0, ...(typeof r.username === 'string' ? { username: r.username } : {}) } : { ok: false, error: (r && r.error) || 'moved' };
}

async function reopenWith(o, items) {
  if (!items.length || !pageAliveAt(o)) return { ok: false, error: 'moved' };
  await show({ win: o.win, tabs: o.tabs, tabId: o.tabId, wc: o.wc, P: o.P, prefs: o.prefs, frame: o.frame, url: o.url, token: o.token, card: o.card, login: o.login, loginField: o.loginField, newPassword: o.newPassword, formKey: o.formKey, otp: o.otp, rect: o.rect, items });
  return { ok: true, reopened: true };
}

/**
 * Fill entry i of the open list into the field's section, in the frame that owns the field. A card asks Touch ID first
 * (every time) and fills only an https (or loopback) top page and frame. -> { ok, filled? } (never a value)
 */
async function pick(win, i) {
  const p = popups.get(win), o = p && p.open;
  if (!o || !Number.isInteger(i) || i < 0 || i >= o.items.length) return { ok: false, error: 'bad-input' };
  if (o.items[i].kind === 'divider') return { ok: false };
  close(win);
  const item = o.items[i];
  const op = require('./onepassword');

  if (o.otp) {
    let code = item.code;
    if (item.kind === 'op-otp-unlock') {
      const m = await op.listMatches(o.P, o.url);
      if (!m.ok) { notifyOwner(o.P, m.message || 'Could not reach 1Password.'); return { ok: false, error: m.error || 'op-failed' }; }
      const cands = m.items.filter(x => x.hasTotp !== false);
      if (!cands.length) { notifyOwner(o.P, `No matching 1Password item for ${hostOf(o.url) || 'this site'}.`); return { ok: false, error: 'not-found' }; }
      if (cands.length > 1) return reopenWith(o, await buildOtpItems(o.P, o.url));
      const otpRes = await op.getOtp(o.P, cands[0].id, cands[0].vaultId, { accountId: cands[0].accountId });
      if (!otpRes.ok) { notifyOwner(o.P, otpRes.message || 'No one-time code saved on that 1Password item.'); return { ok: false, error: otpRes.error || 'op-failed' }; }
      code = otpRes.code;
    } else if (item.kind === 'op-otp') {
      const otpRes = await op.getOtp(o.P, item.opId, item.vaultId, { accountId: item.accountId });
      if (!otpRes.ok) { notifyOwner(o.P, otpRes.message || 'No one-time code saved on that 1Password item.'); return { ok: false, error: otpRes.error || 'op-failed' }; }
      code = otpRes.code;
    } else if (item.kind === 'vault-totp') {
      const latest = await require('./vault').of(o.P).code(item.loginId);
      if (latest && latest.code) code = latest.code;
    }
    return commitFill(o, { otp: true, code });
  }

  if (item.kind === 'generate') {
    pendingOffers.delete(o.wc);
    if (!await canOfferGenerate(o.P, o, pageAliveAt(o))) return { ok: false, error: 'refused' };
    const r = await commitFill(o, { generate: true, password: item.password });
    if (!r.ok) return r;
    try { await presaveGenerated(o, r.username || '', item.password); }
    catch (e) { require('./vault').notSaved(ctx?.forProfile?.(o.P), e); }
    return { ok: true, filled: r.filled };
  }

  if (item.kind === 'op-unlock' || item.kind === 'op-login' || item.kind === 'vault-login') {
    if (o.loginField === 'username-only') return commitFill(o, { login: true, usernameOnly: true, username: item.username });
    let username = item.username || '', password = '';
    if (item.kind === 'vault-login') {
      const v = require('./vault').of(o.P);
      await v.ready;
      password = await v.secret(item.loginId);
      if (!password) return { ok: false, error: 'not-found' };
    } else {
      let target = item;
      if (item.kind === 'op-unlock') {
        const m = await op.listMatches(o.P, o.url);
        if (!m.ok) { notifyOwner(o.P, m.message || 'Could not reach 1Password.'); return { ok: false, error: m.error || 'op-failed' }; }
        if (op.relatedMatches(o.P, o.url).length) return reopenWith(o, await buildLoginItems(o.P, o.url));
        if (!m.items.length) { notifyOwner(o.P, `No 1Password login saved for ${hostOf(o.url) || 'this site'}.`); return { ok: false, error: 'not-found' }; }
        if (m.items.length > 1) return reopenWith(o, await buildLoginItems(o.P, o.url));
        target = { opId: m.items[0].id, accountId: m.items[0].accountId, vaultId: m.items[0].vaultId };
      }
      const cred = await op.getCredential(o.P, target.opId, target.vaultId, { accountId: target.accountId });
      if (!cred.ok) { notifyOwner(o.P, cred.message || 'Could not read 1Password item.'); return { ok: false, error: cred.error || 'op-failed' }; }
      username = cred.username; password = cred.password;
    }
    const r = await commitFill(o, { login: true, username, password });
    if (r.ok && item.kind !== 'vault-login') op.rememberFilled(o.P, o.url, username, password);
    return r;
  }

  const store = wallet.of(o.P);
  let values;
  if (o.card) {
    if (o.wc.isDestroyed() || o.frame.isDestroyed()) return { ok: false, error: 'moved' };
    const c = store.cardSecret(item.id);
    if (!c || !secure(o.wc.getURL()) || !secure(o.frame.url)) return { ok: false, error: 'refused' };
    let yes = false;
    try { yes = await require('./vault').confirmOwner(`fill the card ending ${c.number.slice(-4)} on ${hostOf(o.frame.url)}`); }
    catch { // no Touch ID on this Mac: as the vault's reveal, a card is never filled without it
      const pc = ctx && ctx.forProfile ? ctx.forProfile(o.P) : null;
      if (pc) pc.prompt({ kind: 'autofill', origin: 'Epoch', text: 'Touch ID is not available on this Mac, so cards cannot be filled', choices: [{ id: 'ok', label: 'OK' }], safe: 'ok' }).catch(() => {});
      return { ok: false, error: 'no-touch-id' };
    }
    if (!yes) return { ok: false, error: 'not-approved' };
    values = cardValues(c);
  } else {
    const x = store.address(item.id);
    if (!x) return { ok: false, error: 'not-found' };
    values = addressValues(x);
  }
  // the same document, and the same field still focused (fill checks that in the page)
  if (o.wc.isDestroyed() || o.frame.isDestroyed() || o.frame.url !== o.url || (o.card && (!secure(o.wc.getURL()) || !secure(o.frame.url)))) return { ok: false, error: 'moved' };
  if (!o.wc.isFocused()) o.wc.focus();
  const r = await run(o.wc, o.frame, 'fill', { card: o.card, values });
  return r && r.ok === true ? { ok: true, filled: Number(r.filled) || 0 } : { ok: false, error: 'moved' };
}

/** tabs' native input hook (main.js onInput) for a visible web tab of window w = { P, tabs, win, prefs? }. */
function onInput(tabId, i, w) {
  if (!i || !w || !w.win) return;
  const open = popups.get(w.win) && popups.get(w.win).open;
  if (i.type === 'mouseDown' || i.type === 'mouseWheel' || i.type === 'contextMenu') { if (open) close(w.win); return; }
  if (i.type === 'mouseUp' && (i.button || 'left') === 'left') { probe(tabId, w, { x: i.x, y: i.y }).catch(() => {}); return; }
  if ((i.type === 'rawKeyDown' || i.type === 'keyDown') && i.key === 'ArrowDown' && !open) probe(tabId, w, null).catch(() => {});
}

/** fill:pick {i} from the list's own view only (its preload), and not in its first ARM_MS on screen; every other sender is refused. */
function register(c) {
  ctx = c;
  require('electron').ipcMain.handle('fill:pick', (e, payload) => {
    for (const [win, p] of popups) {
      if (e.sender !== p.view.webContents || require('./internal-pages').senderPage(e) !== 'shell/fill.html') continue;
      return p.open && Date.now() - p.open.at < ARM_MS ? { ok: false, error: 'early' } : pick(win, payload && payload.i);
    }
    return { ok: false, error: 'forbidden' };
  });
}

/** For e2e: the list of a window ({ view, open: { items, sel, token, card } | null }). */
const _popup = win => { const p = popups.get(win); return p ? { view: p.view, open: p.open && { items: p.open.items, sel: p.open.sel, token: p.open.token, card: p.open.card } } : null; };

const lookContents = P => [...popups.values()].filter(p => p.profile.id === P.id).map(p => p.view.webContents);
module.exports = { buildLoginItems, lookContents, fieldKind, PAGE_ARGS, onInput, close, pick, register, _popup, _src: src };

// ---------------------------------------------------------------------------------------------
if (require.main === module) {
  const assert = require('node:assert/strict');
  const k = (names, autocomplete = '', type = 'text') => fieldKind({ type, autocomplete, names: [].concat(names) });
  // autocomplete tokens first, with sections and modifiers
  assert.equal(k('anything', 'shipping address-line1'), 'address-line1');
  assert.equal(k('x', 'section-a billing postal-code'), 'postal-code');
  assert.equal(k('Card', 'cc-number'), 'cc-number'); assert.equal(k('x', 'cc-csc'), 'cc-csc'); assert.equal(k('x', 'tel-national'), 'tel');
  assert.equal(k('Email', 'username'), '', 'a sign-in field is never an address field');
  assert.equal(k('Card number', 'off'), 'cc-number', '"off" falls through to the heuristics');
  // heuristics by name and label
  const H = { 'Card number': 'cc-number', cardnumber: 'cc-number', 'Name on card': 'cc-name', cardholder: 'cc-name', 'Expiry date': 'cc-exp',
    'MM / YY': 'cc-exp', 'exp-month': 'cc-exp-month', 'Expiration year': 'cc-exp-year', CVC: 'cc-csc',
    'Email address': 'email', 'Phone number': 'tel', Company: 'organization', 'Address line 2': 'address-line2', 'Apartment, suite': 'address-line2',
    'Street address': 'address-line1', Address: 'address-line1', City: 'address-level2', 'State / Province': 'address-level1',
    'ZIP code': 'postal-code', Postcode: 'postal-code', 'Country / Region': 'country', 'First name': 'given-name', Surname: 'family-name',
    'Full name': 'name', Name: 'name' };
  for (const [n, want] of Object.entries(H)) assert.equal(k(n), want, n);
  for (const n of ['Username', 'user name', 'Search', 'Coupon code', 'PIN', 'Password', 'One-time code', 'Message', 'Quantity']) assert.equal(k(n), '', n);
  assert.equal(k('Card number', '', 'password'), '', 'password and hidden fields are never filled');
  assert.equal(k('acc_number'), '', 'an account number is not a card'); assert.equal(k('billing_cc_number'), 'cc-number');
  // every name filled as a card is a payment field to the guards (no screenshot, masked, never a login form)
  const { PAYMENT, isSensitiveField } = require('./autofill');
  for (const n of ['ccnum', 'cc_number', 'pan', 'ccname', 'cc-exp', 'ccmonth', 'cc_year', 'exp_date', 'expiry_month', 'expirationYear', 'Card number', 'Name on card', 'Valid thru']) {
    assert.ok(k(n).startsWith('cc-') && PAYMENT.test(n) && isSensitiveField({ names: [n] }), n);
  }
  assert.equal(k('', '', 'email'), 'email'); assert.equal(k('Card number', '', 'tel'), 'cc-number', 'names win over the type');
  // fill values: CVV never part of them; names split; country names for text fields
  const cv = cardValues({ name: 'Ann B Lee', number: '4242424242424242', expMonth: 4, expYear: 2030 });
  assert.deepEqual(cv, { 'cc-name': 'Ann B Lee', 'cc-given-name': 'Ann B', 'cc-family-name': 'Lee', 'cc-number': '4242424242424242', 'cc-exp-month': '04', month: '04', year: '2030' });
  const av = addressValues({ name: 'Ann Lee', organisation: '', street: ['1 High St', 'Flat 2'], city: 'Leeds', region: '', postcode: 'LS1', country: 'GB', phone: '', email: '' });
  assert.equal(av['street-address'], '1 High St\nFlat 2'); assert.equal(av['address-line2'], 'Flat 2'); assert.equal(av.countryName, 'United Kingdom');
  // the list never carries a card number
  const ci = cardItem({ id: 'aaaaaaaaaaaaaaaa', nickname: '', name: 'Ann', last4: '4242', expMonth: 4, expYear: 2030 });
  assert.deepEqual(ci, { id: 'aaaaaaaaaaaaaaaa', title: 'Card', sub: '•••• 4242 · 04/30' });
  assert.deepEqual(addressItem({ id: 'b', label: 'Home', name: 'Ann', street: ['1 High St'], city: 'Leeds', postcode: 'LS1', email: '' }).sub, '1 High St, Leeds, LS1');
  // the list: none for a sign-in form's email field; email and phone fields list that value; identical fills once
  const A = (id, o = {}) => ({ id, label: '', name: 'Ann Lee', organisation: '', street: ['1 High St'], city: 'Leeds', region: '', postcode: 'LS1', country: 'GB', phone: '', email: '', ...o });
  const book = [A('a', { label: 'Home', email: 'ann@x.test' }), A('b', { label: 'Copy', email: 'ann@x.test' }), A('c', { name: 'Bo Ray', street: ['9 Low Rd'], phone: '+44 1' })];
  assert.deepEqual(suggest({ token: 'email', login: true }, [], book), [], 'a sign-in form gets no addresses');
  assert.deepEqual(suggest({ token: 'address-line1', login: true }, [], book).map(i => i.id), ['a', 'c'], 'only its email field is left alone');
  assert.deepEqual(suggest({ token: 'email' }, [], book), [{ id: 'a', title: 'ann@x.test', sub: 'Ann Lee' }]);
  assert.deepEqual(suggest({ token: 'tel' }, [], book), [{ id: 'c', title: '+44 1', sub: 'Bo Ray' }]);
  assert.deepEqual(suggest({ token: 'name' }, [], book).map(i => i.title), ['Home', 'Bo Ray'], 'same fill values: one entry, whatever the label or id');
  assert.equal(suggest({ token: 'cc-number', card: true }, [{ id: 'k', nickname: '', last4: '4242', expMonth: 4, expYear: 2030 }], book).length, 1);
  // placement: under the field, above it when there is no room, inside the window
  assert.deepEqual(place({ x: 20, y: 40, w: 200, h: 24 }, { x: 0, y: 89 }, 1, [1000, 800], 2), { x: 20, y: 155, width: 260, height: 100 });
  assert.deepEqual(place({ x: 900, y: 650, w: 300, h: 24 }, { x: 0, y: 89 }, 1, [1000, 800], 9), { x: 700, y: 505, width: 300, height: 232 });
  assert.equal(place({ x: 20, y: 40, w: 200, h: 24 }, { x: 0, y: 89 }, 2, [1000, 800], 1).y, 89 + 128 + 2, 'page zoom scales the field');
  // the page code parses, carries only JSON literals, and embeds the classifier
  for (const op of ['focus', 'fill', 'capture']) new Function(src(op, { values: { 'cc-number': '"</script>' } }));
  new Function(`(${PAGE_ARGS})`);
  const owner = { id: 'fixture-owner' }, other = { id: 'fixture-other' }, window = {}, otherWindow = {};
  const wc = {}, otherWC = {};
  try {
    popups.set(window, { profile: owner, view: { webContents: wc } });
    popups.set(otherWindow, { profile: other, view: { webContents: otherWC } });
    assert.deepEqual(lookContents({ id: owner.id }), [wc], 'look refresh only receives this profile chrome');
    popups.delete(window); assert.deepEqual(lookContents(owner), [], 'closed autofill is not a refresh target');
  } finally { popups.delete(window); popups.delete(otherWindow); }
  // login + OTP page script literals compile cleanly
  new Function(src('fill', { login: true, username: 'ann', password: 'pw"</script>' }));
  new Function(src('fill', { otp: true, code: '123456' }));
  (async () => {
    const op = require('./onepassword'), vault = require('./vault');
    const original = { ...op }, originalOf = vault.of;
    try {
      vault.of = () => ({ listFor: () => [] });
      op.enabled = () => true;
      op.installed = () => { throw new Error('cold-cache unlock on username step'); };
      op.peekCachedMatches = () => null;
      assert.deepEqual(await buildLoginItems(owner, 'https://login.example.com', true), []);
      op.peekCachedMatches = () => [{ id: 'one', username: 'exact' }];
      op.relatedMatches = () => [{ id: 'two', username: 'related', domain: 'example.com', savedHost: 'example.com' }];
      const rows = await buildLoginItems(owner, 'https://login.example.com', true);
      assert.deepEqual(rows.map(i => i.kind), ['op-login', 'divider', 'op-login']);
      assert.equal(rows[2].sub, 'example.com');
    } finally { Object.assign(op, original); vault.of = originalOf; }
    assert.deepEqual([{ card: true }, { otp: true }, { loginField: 'username' }, { loginField: 'password' }, { loginField: 'new-password' }, { loginField: 'username-only' }, {}].map(needsSecure), [true, true, true, true, true, false, false]);

    // New-password detection and fill in an isolated vm DOM (1 field, 2 fields, change-password, sign-in, card form)
    const vm = require('node:vm');
    const makeDom = fieldSpecs => {
      const fields = [];
      const form = {
        querySelectorAll: sel => fields.filter(f => {
          if (sel === 'input[type=password]') return f.tagName === 'INPUT' && f.type === 'password';
          if (sel === 'input:not([type=password])') return f.tagName === 'INPUT' && f.type !== 'password';
          return true;
        }),
        contains: el => fields.includes(el)
      };
      class Input {
        constructor(s) {
          Object.assign(this, { tagName: 'INPUT', type: 'text', name: '', id: '', autocomplete: '', placeholder: '', title: '', labels: [], disabled: false, readOnly: false, hidden: false, events: [], form }, s);
          this._v = s.value || '';
        }
        getAttribute(k) { return this[k] || ''; }
        getClientRects() { return this.hidden ? [] : [1]; }
        checkVisibility() { return !this.hidden; }
        getBoundingClientRect() { return { left: 10, top: 20, width: 180, height: 28 }; }
        get isConnected() { return true; }
        compareDocumentPosition(other) { return fields.indexOf(this) < fields.indexOf(other) ? 4 : 2; }
        dispatchEvent(e) { this.events.push(e.type); }
      }
      Object.defineProperty(Input.prototype, 'value', { get() { return this._v; }, set(v) { this._v = v; } });
      for (const s of fieldSpecs) fields.push(new Input(s));
      const document = { activeElement: null, querySelectorAll: sel => form.querySelectorAll(sel) };
      const window = {};
      const c = vm.createContext({ window, document, frames: [], HTMLInputElement: Input, HTMLSelectElement: class {}, HTMLTextAreaElement: class {}, Node: { DOCUMENT_POSITION_FOLLOWING: 4 }, Event: class { constructor(t) { this.type = t; } } });
      const runDom = (op, a = {}) => vm.runInContext(src(op, a), c);
      return { fields, form, document, window, runDom };
    };

    // 1) One password field with autocomplete="new-password" -> newPassword: true
    {
      const d = makeDom([{ type: 'email', name: 'email', value: 'new@x.test' }, { type: 'password', name: 'pw', autocomplete: 'new-password' }]);
      d.document.activeElement = d.fields[1];
      const hit = d.runDom('focus');
      assert.equal(hit.newPassword, true); assert.equal(hit.token, 'new-password'); assert.ok(hit.formKey);
      const filled = d.runDom('fill', { generate: true, password: 'abc2de-fgh3jk-mnp4Qr' });
      assert.deepEqual({ ...filled }, { ok: true, filled: 1, username: 'new@x.test' });
      assert.equal(d.fields[1].value, 'abc2de-fgh3jk-mnp4Qr');
      assert.deepEqual(d.fields[1].events, ['input', 'change']);
    }
    // 2) Two visible password fields without autocomplete -> both detected and filled
    {
      const d = makeDom([{ type: 'text', name: 'username', value: '' }, { type: 'password', name: 'pw1' }, { type: 'password', name: 'pw2' }]);
      d.document.activeElement = d.fields[1];
      const hit = d.runDom('focus');
      assert.equal(hit.newPassword, true);
      const filled = d.runDom('fill', { generate: true, password: 'xyz3ab-cde4fg-hjk5Mn' });
      assert.deepEqual({ ...filled }, { ok: true, filled: 2, username: '' });
      assert.equal(d.fields[1].value, 'xyz3ab-cde4fg-hjk5Mn');
      assert.equal(d.fields[2].value, 'xyz3ab-cde4fg-hjk5Mn');
    }
    // 3) Change-password form (current + new + confirm) -> current-password is not new-password and is NEVER filled
    {
      const d = makeDom([
        { type: 'password', name: 'old', autocomplete: 'current-password', value: 'old-pw' },
        { type: 'password', name: 'new1', autocomplete: 'new-password' },
        { type: 'password', name: 'new2' }
      ]);
      d.document.activeElement = d.fields[0];
      assert.equal(d.runDom('focus').newPassword, false, 'current-password is not a new-password field');
      d.document.activeElement = d.fields[1];
      assert.equal(d.runDom('focus').newPassword, true);
      const filled = d.runDom('fill', { generate: true, password: 'qrs2tu-vwx3yz-abc4De' });
      assert.equal(filled.filled, 2);
      assert.equal(d.fields[0].value, 'old-pw', 'current-password is never overwritten');
      assert.equal(d.fields[1].value, 'qrs2tu-vwx3yz-abc4De');
      assert.equal(d.fields[2].value, 'qrs2tu-vwx3yz-abc4De');
    }
    // §457: which fields take the new password, by what the page says about them. true = filled, false = left alone
    for (const [why, specs, want] of [
      ['only names', [['current_password'], ['new_password'], ['confirm_password']], [false, true, true]],
      ['only the new ones marked', [['pw'], ['a', 'new-password'], ['b', 'new-password']], [false, true, true]],
      ['the present one last', [['new_password'], ['new_password_confirmation'], ['password']], [true, true, false]],
      ['marked new to stop autofill', [['oldPassword', 'new-password'], ['newPassword', 'new-password']], [false, true]],
      ['three fields, no hint', [['a'], ['b'], ['c']], [false, true, true]],
      ['old and new only', [['passwordOld'], ['password']], [false, true]],
      ['sign-up', [['password'], ['password_confirm']], [true, true]],
      ['sign-up, one marked', [['password', 'new-password'], ['password2']], [true, true]],
      ['prove it is you', [['current-password', 'new-password']], [false]]
    ]) {
      const d = makeDom(specs.map(([name, autocomplete = '']) => ({ type: 'password', name, autocomplete, value: 'mine' })));
      assert.deepEqual(d.fields.map(f => { d.document.activeElement = f; return d.runDom('focus').newPassword; }), want, why);
      d.document.activeElement = d.fields[want.indexOf(true)] || d.fields[0]; d.runDom('focus');
      d.runDom('fill', { generate: true, password: 'made-up-strong' });
      assert.deepEqual(d.fields.map(f => f.value !== 'mine'), want, why);
    }
    // §457: picking an account from the password field replaces another account's name
    {
      const d = makeDom([{ type: 'email', name: 'email', value: 'ann@x.test' }, { type: 'password', name: 'password' }]);
      d.document.activeElement = d.fields[1]; d.runDom('focus');
      assert.equal(d.runDom('fill', { login: true, username: 'bob@x.test', password: 'bobs' }).filled, 2);
      assert.deepEqual(d.fields.map(f => f.value), ['bob@x.test', 'bobs']);
    }
    // 4) Sign-in form (1 password field without new-password) -> newPassword: false
    {
      const d = makeDom([{ type: 'email', name: 'email' }, { type: 'password', name: 'password' }]);
      d.document.activeElement = d.fields[1];
      const hit = d.runDom('focus');
      assert.equal(hit.newPassword, false); assert.equal(hit.token, 'current-password');
    }
    // 5) Card form with a password field -> null (never offered)
    {
      const d = makeDom([{ type: 'text', name: 'cc', autocomplete: 'cc-number' }, { type: 'password', name: 'pw', autocomplete: 'new-password' }]);
      d.document.activeElement = d.fields[1];
      assert.equal(d.runDom('focus'), null, 'card forms never offer password generation');
    }
    // 6) OTP fill accepts 4-12 char codes (matching onepassword.js and autofill.js) and rejects overlong codes
    {
      const d = makeDom([{ type: 'text', name: 'otp', autocomplete: 'one-time-code' }]);
      d.document.activeElement = d.fields[0];
      assert.equal(d.runDom('focus').otp, true);
      assert.deepEqual({ ...d.runDom('fill', { otp: true, code: 'ABCD12345678' }) }, { ok: true, filled: 1 });
      assert.equal(d.fields[0].value, 'ABCD12345678');
      assert.equal(d.runDom('fill', { otp: true, code: 'ABCD123456789' }).ok, false);
    }

    // Policy & caching checks: Private window, plain http, locked vault, offer scoping, second pick replaces presaved
    {
      const { EventEmitter } = require('node:events');
      const vaultMod = require('./vault'), ss = require('./settings-store');
      const origVaultOf = vaultMod.of, origSsOf = ss.of;
      const store = new Map();
      let seq = 1, vaultLocked = false, vaultOn = true;
      const mockVault = {
        ready: Promise.resolve(),
        status: () => (vaultLocked ? 'locked' : 'ok'),
        available: async () => !vaultLocked,
        listFor: s => [...store.values()].filter(l => l.site === vaultMod.siteKeyOf(s)),
        secret: async id => store.get(id)?.password || null,
        save: async l => {
          const site = vaultMod.siteKeyOf(l.origin);
          const id = l.id || String(seq++).padStart(16, '0');
          const row = { id, site, origin: l.origin, username: l.username || '', password: l.password, at: Date.now() };
          store.set(id, row);
          return row;
        },
        remove: async id => store.delete(id)
      };
      vaultMod.of = () => mockVault;
      ss.of = () => ({ get: () => ({ enabled: vaultOn, onepassword: false }) });
      try {
        const hit = { newPassword: true, formKey: '1', frame: {}, url: 'https://signup.test/join' };
        assert.equal(await canOfferGenerate({ id: 'reg' }, hit, true), true);
        assert.equal(await canOfferGenerate({ id: 'priv', incognito: true }, hit, true), false, 'Private window never offers generator');
        assert.equal(await canOfferGenerate({ id: 'reg' }, hit, false), false, 'plain http never offers generator');
        vaultLocked = true;
        assert.equal(await canOfferGenerate({ id: 'reg' }, hit, true), false, 'locked vault never offers generator');
        vaultLocked = false; vaultOn = false;
        assert.equal(await canOfferGenerate({ id: 'reg' }, hit, true), false, 'disabled vault never offers generator');
        vaultOn = true;

        // Offer reuse: same tab + same form gets same value; different form or tab gets fresh value; cleared on navigation
        const wcA = new EventEmitter(), wcB = new EventEmitter();
        const p1 = offerPasswordFor(wcA, hit);
        assert.equal(offerPasswordFor(wcA, hit), p1, 'same tab and form sees the same offered password');
        assert.notEqual(offerPasswordFor(wcB, hit), p1, 'different tab gets a fresh password');
        assert.notEqual(offerPasswordFor(wcA, { ...hit, formKey: '2' }), p1, 'different form gets a fresh password');
        wcA.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
        assert.notEqual(offerPasswordFor(wcA, hit), p1, 'navigation clears offered password');

        // Presave + second pick on the same form replaces the first presaved login rather than duplicating
        const ctxO = { P: { id: 'reg' }, wc: wcA, url: 'https://signup.test/join', formKey: '1' };
        const s1 = await presaveGenerated(ctxO, '', 'aaa2aa-bbb3bb-ccc4Dd');
        assert.equal(store.size, 1);
        const s2 = await presaveGenerated(ctxO, 'ann@signup.test', 'eee5ee-fff6ff-ggg7Hh');
        assert.equal(store.size, 1, 'second pick on same form replaces first presaved login');
        assert.equal(s2.id, s1.id);
        assert.equal(store.get(s1.id).username, 'ann@signup.test');
        assert.equal(store.get(s1.id).password, 'eee5ee-fff6ff-ggg7Hh');

        // A login the form did not presave is never overwritten: the generated one is kept beside it, or not presaved at all
        store.clear();
        const old = await mockVault.save({ origin: 'https://signup.test', username: 'ann@signup.test', password: 'current-pw' });
        const ctxC = { P: { id: 'reg' }, wc: wcB, url: 'https://signup.test/account/password', formKey: '7' };
        const s3 = await presaveGenerated(ctxC, 'ann@signup.test', 'jjj2jj-kkk3kk-mmm4Nn');
        assert.equal(store.get(old.id).password, 'current-pw', 'the saved password survives a pick on a change-password form');
        assert.deepEqual([s3.username, s3.password], ['', 'jjj2jj-kkk3kk-mmm4Nn']);
        assert.equal((await presaveGenerated(ctxC, 'ann@signup.test', 'ppp5pp-qqq6qq-rrr7Ss')).id, s3.id, 'a second pick still replaces its own presave');
        assert.equal(store.size, 2);
        const wcC = new EventEmitter(); // another form meets both names taken: nothing is presaved, nothing is lost
        await assert.rejects(presaveGenerated({ ...ctxC, wc: wcC, formKey: '8' }, 'ann@signup.test', 'ttt8tt-uuu9uu-vvv2Ww'), e => e.code === 'refused' && /when you submit/.test(e.message));
        assert.deepEqual([store.get(old.id).password, store.get(s3.id).password, store.size], ['current-pw', 'ppp5pp-qqq6qq-rrr7Ss', 2]);

        // Card pick on a disposed iframe returns moved instead of throwing on frame.url, and re-checks top-page security after Touch ID
        {
          const origWalletOf = wallet.of, origConfirm = vaultMod.confirmOwner;
          const fakeView = { setVisible() {}, webContents: { isDestroyed: () => false, close() {} } };
          const fakeWin = Object.assign(new EventEmitter(), { isDestroyed: () => false, contentView: { removeChildView() {} } });
          wallet.of = () => ({ cardSecret: () => ({ number: '4111111111111111', month: '12', year: '2030', name: 'Ann' }) });
          try {
            popups.set(fakeWin, {
              profile: { id: 'reg' }, view: fakeView, ready: Promise.resolve(), closed() {},
              open: {
                P: { id: 'reg' }, win: fakeWin, card: true, url: 'https://pay.test/frame', off: [],
                items: [{ id: 'c1', title: 'Card' }],
                wc: { isDestroyed: () => false, getURL: () => 'https://shop.test/pay', isFocused: () => true },
                frame: { isDestroyed: () => true, get url() { throw new Error('Render frame was disposed'); } }
              }
            });
            assert.deepEqual(await pick(fakeWin, 0), { ok: false, error: 'moved' }, 'disposed iframe returns moved');
            let topUrl = 'https://shop.test/pay';
            vaultMod.confirmOwner = async () => { topUrl = 'http://shop.test/pay'; return true; };
            popups.set(fakeWin, {
              profile: { id: 'reg' }, view: fakeView, ready: Promise.resolve(), closed() {},
              open: {
                P: { id: 'reg' }, win: fakeWin, card: true, url: 'https://pay.test/frame', off: [],
                items: [{ id: 'c1', title: 'Card' }],
                wc: { isDestroyed: () => false, getURL: () => topUrl, isFocused: () => true },
                frame: { isDestroyed: () => false, url: 'https://pay.test/frame', executeJavaScriptInIsolatedWorld: async () => { throw new Error('must not fill insecure top page'); } }
              }
            });
            assert.deepEqual(await pick(fakeWin, 0), { ok: false, error: 'moved' }, 'top page downgraded during Touch ID is refused');
          } finally {
            popups.delete(fakeWin);
            wallet.of = origWalletOf;
            vaultMod.confirmOwner = origConfirm;
          }
        }
      } finally {
        vaultMod.of = origVaultOf;
        ss.of = origSsOf;
      }
    }
    console.log('owner-fill self-check ok');
  })().catch(e => { console.error(e); process.exitCode = 1; });
}
