// §70's single page/field policy. Sent as source to isolated worlds; never returns field values.
'use strict';
const { refusal, BANK_SITES } = require('./page-context');
const { isSensitiveField } = require('./autofill');
const sites = () => { const { AUTH_SITES, AUTH_HOSTS } = require('./blocker'); return [...AUTH_SITES, ...AUTH_HOSTS, ...BANK_SITES, 'braintree-api.com', 'stripe.network']; };

function sensitiveGuard(sites, refuse, classify) {
  const editable = e => /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) || e.isContentEditable || e.hasAttribute?.('contenteditable') || e.getAttribute?.('role') === 'textbox';
  function field(el, change) {
    const attr = (e, name) => change?.type === 'attributes' && change.target === e && change.attributeName === name ? change.oldValue : e.getAttribute(name);
    const names = [], autocomplete = [], seen = new Set();
    for (let e = el; e && !seen.has(e); e = e.parentElement || e.getRootNode?.().host) {
      seen.add(e);
      if (!e.getAttribute) continue;
      names.push(attr(e, 'name'), attr(e, 'id'), attr(e, 'placeholder'), attr(e, 'aria-label'));
      autocomplete.push(attr(e, 'autocomplete') || '');
      names.push(...Array.from(e.labels || [], l => l.textContent || ''));
      const root = e.getRootNode?.() || e.ownerDocument || document;
      for (const id of (attr(e, 'aria-labelledby') || '').split(/\s+/).filter(Boolean))
        names.push(root.getElementById?.(id)?.textContent || '');
    }
    const style = (el.ownerDocument?.defaultView || window).getComputedStyle(el);
    return classify({ type: change?.target === el && change.attributeName === 'type' ? change.oldValue : el.type || '', autocomplete: autocomplete.join(' '), names }) || /^(disc|circle|square)$/.test(style.webkitTextSecurity);
  }
  function scan(root, change) {
    const elements = [...(root.tagName ? [root] : []), ...root.querySelectorAll('*')];
    for (const e of elements) {
      if (editable(e) && field(e, change)) return 'This page has a password, payment or code field.';
      if (e.shadowRoot) { const reason = scan(e.shadowRoot, change); if (reason) return reason; }
      if (e.tagName === 'IFRAME' || e.tagName === 'FRAME') {
        const src = change?.target === e && change.attributeName === 'src' ? new URL(change.oldValue || '', location.href).href : e.src || e.getAttribute('src');
        if (src && /^https?:/i.test(src) && refuse({ url: src }, sites)) return 'This page embeds a sign-in or payment page.';
        try {
          if (e.contentDocument) {
            const d = e.contentDocument, url = d.location?.href;
            if (url && /^https?:/i.test(url) && refuse({ url, title: d.title }, sites)) return 'This page embeds a sign-in or payment page.';
            const reason = scan(d, change); if (reason) return reason;
          }
        } catch {} // Unrelated cross-origin embeds remain usable; main checks their live frame URLs too.
      }
    }
    return '';
  }
  function check(expected, el) {
    if (location.href !== expected) return 'The page changed.';
    return refuse({ url: location.href, title: document.title }, sites) || (el ? (field(el) ? 'This field contains password, payment or code data.' : '') : scan(document));
  }
  function watch(expected, options) {
    let s = window.__epochRecallGuard;
    if (!options.start && (!s || s.doc !== document || s.url !== expected || s.token !== options.token)) return 'The document changed.';
    if (!s || s.doc !== document || s.url !== expected || s.token !== options.token) {
      const revoked = s?.doc === document && s.url === expected && s.revoked;
      s?.stop();
      s = window.__epochRecallGuard = { doc: document, url: expected, token: options.token, revoked: !!revoked, notified: false, roots: new Set(), observers: [], stop() { this.observers.forEach(o => o.disconnect()); this.roots.forEach(r => r.removeEventListener?.('load', this.onload, true)); } };
    }
    const flag = () => { s.stop(); if (!s.notified) { s.notified = true; console.debug('__epochRecallSensitive:' + s.token); } };
    // Mutations are checked where they happen (added subtrees, changed controls and frames), never with a whole-document
    // scan: a busy page mutates many times a second. Main re-runs the full check every second (recall.js).
    const changed = r => r.type !== 'attributes' ? Array.from(r.addedNodes || []).some(n => n.querySelectorAll && scan(n))
      : /^I?FRAME$/.test(r.target.tagName) ? !!(scan(r.target) || r.oldValue != null && scan(r.target, r)) : editable(r.target) && (field(r.target) || r.oldValue != null && field(r.target, r));
    const observe = root => {
      if (!s.roots.has(root)) {
        s.roots.add(root);
        const o = new MutationObserver(records => {
          if (s.revoked) return;
          s.revoked = location.href !== expected || records.some(changed);
          if (s.revoked) return flag();
          for (const r of records) for (const n of r.addedNodes || []) if (n.querySelectorAll) inner(n);
        });
        o.observe(root, { subtree: true, childList: true, attributes: true, attributeOldValue: true }); s.observers.push(o);
        root.addEventListener?.('load', s.onload, true);
      }
      inner(root);
    };
    const inner = root => { for (const e of root.querySelectorAll('*')) { if (e.shadowRoot) observe(e.shadowRoot); try { if (e.contentDocument) observe(e.contentDocument); } catch {} } };
    s.onload ||= e => { if (/^I?FRAME$/.test(e.target?.tagName) && !s.revoked) { s.revoked = !!check(expected); if (s.revoked) flag(); else observe(document); } };
    s.revoked ||= !!check(expected);
    if (s.revoked) flag(); else observe(document);
    return s.revoked ? 'This document became sensitive.' : '';
  }
  return { field, check, watch };
}
const source = () => `(${sensitiveGuard})(${JSON.stringify(sites())},(${refusal}),(${isSensitiveField}))`;
const frames = pg => (pg.frameUrls?.() || []).some(url => /^https?:/i.test(url) && !!refusal({ url }, sites()));
function readSource(url, read = '({url:location.href,title:document.title,text:""})', watch = false) {
  return `(() => { const guard = ${source()}, expected = ${JSON.stringify(url)}; const check = () => guard.${watch ? 'watch' : 'check'}(expected${watch ? ',' + JSON.stringify(watch) : ''}); const reason = check(); if (reason) return {ok:false,message:reason}; const page = (${read}); const after = check(); return after ? {ok:false,message:after} : {ok:true,page}; })()`;
}
async function check(pg, url) {
  if (!pg || pg.getGate?.() || frames(pg) || pg.url() !== url) return false;
  const r = await pg.exec(readSource(url));
  return !!r?.ok && pg.url() === url && !frames(pg);
}
module.exports = { sensitiveGuard, source, readSource, check, frames };
