// Semantic owner events only, in a private isolated world. No page body, clipboard text or sensitive value is read.
'use strict';
function category(text) {
  if (/bank/i.test(text)) return "Recording isn't available on banking pages";
  if (/health|medical|patient/i.test(text)) return "Recording isn't available on health pages";
  if (/payment|checkout|billing|wallet|stripe|paypal/i.test(text)) return "Recording isn't available on payment pages";
  return '';
}
function teachPage(op, sensitive, binding, category) {
  const key = '__epochTeach';
  if (op === 'stop') { window[key]?.stop(); delete window[key]; return true; }
  if (op === 'take') { const q = window[key]?.queue || []; if (window[key]) window[key].queue = []; return q; }
  if (window[key]) return { ok: true };
  const clean = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const names = e => [e.name, e.id, e.getAttribute('aria-label'), e.getAttribute('placeholder'), ...Array.from(e.labels || [], l => l.textContent)].filter(Boolean);
  const privateField = e => sensitive({ type: e.type, autocomplete: e.autocomplete, names: names(e) });
  const controls = () => [...document.querySelectorAll('input,textarea,select,[contenteditable]')];
  const unsafe = () => {
    const page = category(location.hostname + location.pathname + ' ' + document.title);
    if (page) return page;
    const text = document.body?.innerText || '';
    if (/\b(bank(?:ing)?|account balance|transfer funds)\b/i.test(text)) return "Recording isn't available on banking pages";
    if (/\b(medical|patient|health|hospital|clinic|diagnosis|prescription|medication)\b/i.test(text)) return "Recording isn't available on health pages";
    if (/\b(checkout|payment|card number)\b/i.test(text) || controls().some(e => /cc-|card|cvv|cvc|iban|routing/i.test([e.autocomplete, ...names(e)].join(' ')))) return "Recording isn't available on payment pages";
    return '';
  };
  const reason = unsafe();
  if (reason) return { ok: false, message: reason };
  if (binding && typeof window[binding] !== 'function') return { ok: false, message: "Recording couldn't connect to this page" };
  const secretText = v => /(?:\d[ -]?){13,19}|\b(?:sk-|gsk_|fw_|hf_)[A-Za-z0-9_-]{16,}|\b(?:password|secret|token|cvv|one.time.code)\s*[:=]/i.test(v);
  const label = e => {
    if (!e || e.closest('iframe,[data-sensitive]') || privateField(e) || e.querySelector('input,textarea,[contenteditable]')) return null;
    const role = e.getAttribute('role') || ({ A: 'link', BUTTON: 'button', INPUT: 'textbox', SELECT: 'combobox', TEXTAREA: 'textbox' }[e.tagName]) || e.localName;
    const name = clean(e.getAttribute('aria-label') || (e.labels ? [...e.labels].map(l => l.textContent).join(' ') : '') || e.textContent);
    const nearby = e.previousElementSibling;
    // Adjacent text only when it is a label or heading: arbitrary sibling text is page content, not a step.
    const near = nearby && /^(?:H[1-6]|LABEL|LEGEND|DT|TH)$/.test(nearby.tagName) && !nearby.querySelector('input,textarea,select,[contenteditable]') && !privateField(nearby) ? clean(nearby.textContent) : '';
    return secretText(name + near) ? null : { role, name, near };
  };
  const state = { queue: [], stop: () => { for (const [event, fn] of hooks) document.removeEventListener(event, fn, true); } };
  const push = v => { if (binding) { try { window[binding](JSON.stringify(v)); } catch {} } else if (state.queue.length < 500) state.queue.push(v); };
  const event = e => {
    if (!e.isTrusted || unsafe()) return;
    const n = e.target;
    if (!n?.getAttribute && !['selectionchange', 'copy'].includes(e.type)) return;
    if (e.type === 'input' || e.type === 'change') {
      const field = privateField(n), kind = field ? 'sensitive' : n.type || n.localName;
      const meta = { kind: 'type', field: kind };
      if (!field && /^(text|search|textarea)$/.test(n.type) && typeof n.value === 'string' && n.value.length <= 2000 && !secretText(n.value) && !/(?:api.?key|token|secret)/i.test(names(n).join(' '))) { meta.value = n.value; meta.name = clean(names(n).join(' ')); }
      if (n.localName === 'select') { const l = label(n); if (l) { const choice = clean(n.selectedOptions?.[0]?.textContent); if (!secretText(choice)) push({ kind: 'select', ...l, choice }); } return; }
      const last = state.queue.at(-1); if (last?.kind === 'type' && last.field === kind && last.name === meta.name) state.queue[state.queue.length - 1] = meta; else push(meta);
    } else if (e.type === 'click') {
      // Only controls have accessible names; a click on plain text would otherwise record that text.
      const target = n.closest('a,button,input,select,summary,[role=button],[role=link],[role=menuitem],[role=tab],[role=checkbox],[role=radio],[role=option],[role=switch]'); const l = target && label(target); if (l) push({ kind: 'click', ...l });
    } else if (e.type === 'copy' || e.type === 'selectionchange') {
      if (privateField(document.activeElement)) return;
      const selection = getSelection(), node = selection?.anchorNode?.parentElement;
      if (!selection?.isCollapsed && node && !node.closest('input,textarea,[contenteditable],form,[data-sensitive]') && !node.querySelector('input,textarea,[contenteditable]')) push({ kind: e.type === 'copy' ? 'copy' : 'selection', role: node.getAttribute('role') || node.localName });
    }
  };
  const hooks = ['click', 'input', 'change', 'copy', 'selectionchange'].map(k => [k, event]);
  for (const [k, fn] of hooks) document.addEventListener(k, fn, true);
  window[key] = state; return { ok: true };
}
const script = (op, binding = '') => '(' + teachPage.toString() + ')(' + JSON.stringify(op) + ',' + require('./autofill').isSensitiveField.toString() + ',' + JSON.stringify(binding) + ',' + category.toString() + ')';
module.exports = { category, teachPage, script, WORLD: 1011 };
