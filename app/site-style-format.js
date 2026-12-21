// A deliberately small CSS grammar: no fetches, generated text or positioned overlays.
'use strict';
const MAX = 65536;
const bad = message => { throw Object.assign(new Error(message), { code: 'refused' }); };
const PROPERTIES = new Set(('color background background-color background-image background-size background-position background-repeat '
  + 'font font-family font-size font-weight font-style line-height letter-spacing word-spacing text-align text-decoration text-transform text-wrap overflow-wrap word-break '
  + 'margin margin-top margin-right margin-bottom margin-left margin-inline margin-block margin-inline-start margin-inline-end margin-block-start margin-block-end '
  + 'padding padding-top padding-right padding-bottom padding-left padding-inline padding-block padding-inline-start padding-inline-end padding-block-start padding-block-end '
  + 'border border-color border-style border-width border-radius border-top border-right border-bottom border-left box-shadow box-sizing '
  + 'width max-width min-width height min-height max-height display gap row-gap column-gap grid-template-columns grid-template-rows grid-auto-flow grid-auto-rows grid-column grid-row '
  + 'flex flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items align-content align-self justify-content justify-items justify-self order '
  + 'list-style-type list-style-position color-scheme accent-color vertical-align object-fit appearance '
  + 'opacity visibility overflow overflow-x overflow-y text-overflow white-space text-shadow text-indent font-variant font-feature-settings '
  + 'animation-duration animation-delay animation-timing-function animation-iteration-count animation-direction animation-play-state animation-fill-mode '
  + 'transition-duration transition-delay transition-timing-function '
  + 'outline outline-color outline-width outline-style outline-offset cursor aspect-ratio object-position filter columns').split(' '));
// Never position, z-index, transform, pointer-events or inset/top/left/right/bottom: they let a restyle lay one control over another.
// Only retime the site's own effects. No shorthands, animation-name, transition-property or @keyframes.
const EASINGS = ['cubic-bezier', 'steps', 'linear'];
const FUNCTIONS = ['rgb', 'rgba', 'hsl', 'hsla', 'oklch', 'oklab', 'calc', 'min', 'max', 'clamp', 'repeat', 'minmax', 'fit-content', 'linear-gradient', 'radial-gradient', 'color-mix'];
const FILTERS = ['blur', 'brightness', 'contrast', 'grayscale', 'saturate', 'opacity'];
// Below 0.2 a control could be invisible yet still clickable.
const faint = value => { const m = /^(\d*\.?\d+)(%?)$/.exec(value.trim()); const n = m ? +m[1] / (m[2] ? 100 : 1) : NaN; return !(n >= 0.2 && n <= 1); };
function selector(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 500 ||
      !/^[\w\s.#*>,+~:[\]()="'|^$-]+$/.test(value) || /::|:(?:before|after)\b/i.test(value)) bad('Unsupported site style selector');
  return value.trim();
}
// Split only outside quoted strings and parentheses (data images may contain semicolons).
function split(text, delimiter) {
  const parts = []; let start = 0, quote = '', depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') { if (--depth < 0) bad('Invalid site CSS'); }
    else if (c === delimiter && !depth) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  if (quote || depth) bad('Invalid site CSS');
  return [...parts, text.slice(start)];
}
function flat(text, head, drop) {
  let out = '', rest = text;
  while (rest.includes('{')) {
    const at = rest.indexOf('{'), start = rest.lastIndexOf(';', at) + 1;
    out += rest.slice(0, start);
    let end = at + 1, level = 1;
    for (; end < rest.length && level; end++) { if (rest[end] === '{') level++; if (rest[end] === '}') level--; }
    drop(head + ' ' + rest.slice(start, at).trim(), '', 'Nested rule');
    rest = rest.slice(end);
  }
  return out + rest;
}
function declarations(text, head, drop) {
  const kept = [];
  for (const d of split(text, ';')) {
    if (!d.trim()) { kept.push(d); continue; }
    const at = d.indexOf(':'), key = d.slice(0, at).trim().toLowerCase(), value = d.slice(at + 1).trim();
    try {
      if (at < 1 || !PROPERTIES.has(key) || !value) bad('Unsupported property');
      let checked = value.replace(/url\(\s*(["']?)(data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+)\1\s*\)/gi, (_all, _q, data) => {
        const bytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
        if (!bytes.length || bytes.length >= MAX) bad('Image is too large');
        return 'none';
      });
      if (/url\s*\(/i.test(checked)) bad('External or unsupported image URL');
      for (const m of checked.matchAll(/([\w-]+)\s*\(/g)) {
        const fn = m[1].toLowerCase();
        if (!FUNCTIONS.includes(fn) && !(key === 'filter' && FILTERS.includes(fn)) &&
            !(key.endsWith('-timing-function') && EASINGS.includes(fn))) bad('Unsupported function');
      }
      const plain = value.replace(/\s*!\s*important\s*$/i, '');
      if (key === 'opacity' && faint(plain)) bad('Use opacity from 0.2 to 1');
      if (key === 'filter' && [...plain.matchAll(/opacity\s*\(([^)]*)\)/gi)].some(m => faint(m[1]))) bad('Use filter opacity from 0.2 to 1');
      if (key === 'font-feature-settings') checked = checked.replace(/(["'])[a-z0-9]{4}\1/gi, 'tag');
      if (/[{}@<>:]/.test(checked)) bad('Forbidden value');
      if (key !== 'font-family' && /["']/.test(checked)) bad('Generated text or named image');
      if (/^(?:margin|padding|gap|row-gap|column-gap|text-indent|letter-spacing|word-spacing|outline-offset)/.test(key) && /(?:^|[\s,(])-\s*\d/.test(checked)) bad('Negative spacing');
      if (/^grid-(?:row|column)$/.test(key) && !/^(?:auto|span\s+[1-9]\d?)\s*(?:!important)?$/i.test(value)) bad('Use grid spans without overlapping cells');
      if (key === 'appearance' && !/^(?:none|auto)\s*(?:!important)?$/i.test(value)) bad('Unsupported appearance value');
      if (key === 'display' && !/^(?:none|block|inline|inline-block|flex|inline-flex|grid|inline-grid|flow-root|list-item|table|table-row|table-cell)\s*(?:!important)?$/i.test(value)) bad('Unsupported display value');
      kept.push(d);
    } catch (e) { drop(head, key, e.message); }
  }
  return kept.some(d => d.trim()) ? kept.join(';') : '';
}
function sanitize(value, hide = []) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > MAX) bad('Site CSS exceeds 64 KB');
  if (!Array.isArray(hide) || hide.length > 20) bad('Hide at most twenty selectors');
  const injection = /[\\<>\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|\/\*|\*\/|javascript\s*:|expression\s*\(|behavior\s*:|-moz-binding/i;
  if (injection.test(value) || hide.some(h => typeof h === 'string' && injection.test(h))) bad('Forbidden site CSS injection marker');
  const dropped = [];
  const drop = (selector, property, reason) => { if (dropped.length < 20) dropped.push({ selector: selector.slice(0, 160), property: property.slice(0, 80), reason }); };
  function rules(text, depth = 0) {
    let rest = text, out = '';
    while (rest.trim()) {
      // At-rule statements end at a semicolon; never swallow the next ordinary rule.
      const prefix = rest.match(/^\s*/)[0]; rest = rest.slice(prefix.length);
      const at = rest.indexOf('{'), semi = rest.indexOf(';');
      if (rest.startsWith('@') && semi >= 0 && (at < 0 || semi < at)) {
        drop(rest.slice(0, semi), '', 'Unsupported at-rule'); rest = rest.slice(semi + 1); continue;
      }
      if (at < 1) { drop(rest, '', 'Invalid rule'); break; }
      let head = rest.slice(0, at).trim(); let end = at + 1, level = 1, quote = '';
      for (; end < rest.length && level; end++) {
        const c = rest[end];
        if (quote) { if (c === quote) quote = ''; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === '{') level++;
        else if (c === '}') level--;
      }
      if (level) { drop(head, '', 'Unclosed rule'); break; }
      const body = rest.slice(at + 1, end - 1);
      try {
        let clean;
        if (head.startsWith('@')) {
          if (depth >= 3 || !/^@media(?:\s+|(?=\())[\w\s():.,/=-]+$/i.test(head) || /(?:url|import|font-face)/i.test(head)) bad('Unsupported at-rule');
          clean = rules(body, depth + 1);
        } else {
          head = split(head, ',').filter(part => { try { selector(part); return true; } catch (e) { drop(part, '', e.message); return false; } }).join(',');
          if (!head) bad('No usable selector');
          clean = declarations(flat(body, head, drop), head, drop);
        }
        if (clean) out += prefix + head + '{' + clean + '}';
      } catch (e) { drop(head, '', e.message); }
      rest = rest.slice(end);
    }
    return out;
  }
  let result = rules(value).trim();
  const hidden = [];
  for (const h of hide) { try { hidden.push(selector(h)); } catch (e) { drop(String(h), '', e.message); } }
  if (hidden.length) result += (result ? '\n' : '') + hidden.join(',') + '{display:none!important}';
  if (!result) bad('No usable site CSS' + (dropped[0] ? ': ' + dropped[0].reason : ''));
  if (Buffer.byteLength(result) > MAX) bad('Site CSS exceeds 64 KB');
  return { css: result, dropped, hidden };
}
const css = (value, hide) => sanitize(value, hide).css;
function host(url) { try { const u = new URL(url); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.host.toLowerCase() : ''; } catch { return ''; } }
function userCSS(value) {
  // Inserted as an author sheet (Electron 45's removeInsertedCSS leaves user-origin sheets applied, so Undo/Off failed).
  // Every declaration is important and the sheet is one cascade layer: layered important rules beat the site's unlayered
  // important rules, without changing the site's inline styles.
  return '@layer epoch-site-style{' + css(value).replace(/([^{}]+)\{([^{}]*)\}/g, (_all, head, body) => head + '{' + split(body, ';').filter(d => d.trim()).map(d => /!\s*important\s*$/i.test(d) ? d : d + '!important').join(';') + '}') + '}';
}
const restyleCommand = text => typeof text === 'string' && /^\/restyle(?:\s|$)/i.test(text.trim());
function requested(text, existing = false, target = '') {
  if (restyleCommand(text)) return true;
  const own = String(text || '').replace(/```[\s\S]*?```|`[^`]*`|"[^"]*"|'[^'\n]*'/g, '');
  if (/\b(?:don.t|do not|never|without|stop)\b/i.test(own)) return false;
  return own.split(/[.!?]\s+/).some(part => {
    if (!/^(?:(?:please|can you|could you|would you|will you|i want you to|i'd like you to)\s+)?(?:restyle|redesign|beautify|make|style|change|use|set|increase|decrease|bigger|smaller|larger)\b/i.test(part.trim())) return false;
    if (target && /\b(?:restyle|redesign|beautify)\b/i.test(part) && part.split(/\s+/).some(word => host(/^https?:\/\//i.test(word) ? word.replace(/[!?.,]+$/, '') : 'https://' + word.replace(/[!?.,]+$/, '')) === target)) return true;
    if (/\b(?:restyle|redesign|beautify)\b[^.!?]{0,80}\b(?:site|page|website|it|this)\b/i.test(part)) return true;
    return /\b(?:prettier|nicer|beautiful|dark(?:er)?|light(?:er)?|text|font|spacing|colou?rs?|layout)\b/i.test(part) &&
      (existing || /\b(?:site|page|website|prettier|nicer)\b/i.test(part));
  });
}
function viewRequested(text, op) {
  const own = String(text || '').replace(/```[\s\S]*?```|`[^`]*`|"[^"]*"|'[^'\n]*'/g, '');
  if (/\b(?:don.t|do not|never|without)\b/i.test(own)) return false;
  if (/^(?:what|why|how|should|explain|describe|the page|this page says)\b/i.test(own.trim())) return false;
  return op === 'reader' ? /(?:^\/reader\b|\b(?:turn on|enable|use|open|start|switch to|show)\b[^.!?]{0,60}\breader(?: mode)?\b|^reader(?: mode)?(?: please)?[.!]?$)/i.test(own)
    : /(?:^\/translate\b|^(?:(?:please|can you|could you|would you)\s+)?translate\b|\b(?:start|enable|use|turn on)\b[^.!?]{0,60}\btranslation\b)/i.test(own);
}
module.exports = { MAX, css, sanitize, userCSS, selector, host, requested, viewRequested, restyleCommand };
