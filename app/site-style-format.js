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
  + 'outline outline-color outline-width outline-style outline-offset cursor aspect-ratio object-position filter columns').split(' '));
// Never position, z-index, transform, pointer-events or inset/top/left/right/bottom: they let a restyle lay one control over another.
const ALLOWED = 'Allowed: color, background*, font*, text-align/decoration/transform/shadow/indent/overflow, line-height, letter/word-spacing, white-space, '
  + 'margin*, padding*, border*, outline*, box-shadow, width/height (min/max), display, gap, flex*, grid*, align-*, justify-*, order, columns, '
  + 'overflow*, visibility, opacity (0.2 to 1), filter, cursor, aspect-ratio, object-fit/position, list-style-*, vertical-align, appearance';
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
function declarations(text) {
  for (const d of split(text, ';').filter(x => x.trim())) {
    const at = d.indexOf(':'), key = d.slice(0, at).trim().toLowerCase(), value = d.slice(at + 1).trim();
    if (at < 1 || !PROPERTIES.has(key) || !value) bad('Unsupported site CSS property: ' + key + '. ' + ALLOWED);
    let checked = value.replace(/url\(\s*(["']?)(data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+)\1\s*\)/gi, (_all, _q, data) => {
      const bytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
      if (!bytes.length || bytes.length >= MAX) bad('Site style image is too large');
      return 'none';
    });
    if (/url\s*\(/i.test(checked)) bad('Site CSS cannot load URLs');
    if (/(?:^|[^\w-])([\w-]+)\s*\(/g.test(checked)) {
      for (const m of checked.matchAll(/([\w-]+)\s*\(/g))
        if (!FUNCTIONS.includes(m[1].toLowerCase()) && !(key === 'filter' && FILTERS.includes(m[1].toLowerCase()))) bad('Unsupported site CSS function');
    }
    const plain = value.replace(/\s*!\s*important\s*$/i, '');
    if (key === 'opacity' && faint(plain)) bad('Use opacity from 0.2 to 1');
    if (key === 'filter' && [...plain.matchAll(/opacity\s*\(([^)]*)\)/gi)].some(m => faint(m[1]))) bad('Use filter opacity from 0.2 to 1');
    // font-feature-settings names four-letter OpenType tags in quotes; nothing else may be quoted.
    if (key === 'font-feature-settings') checked = checked.replace(/(["'])[a-z0-9]{4}\1/gi, 'tag');
    if (/[{}@<>:]|\b(?:javascript|expression|behavior|-moz-binding)\b/i.test(checked)) bad('Forbidden site CSS value');
    if (key !== 'font-family' && /["']/.test(checked)) bad('Site CSS cannot generate text or load images by name');
    // Negative spacing and grid placement can cover controls even without position:absolute.
    if (/(?:^|[\s,(])-\s*\d|\bcalc\s*\(/i.test(checked)) bad('Site CSS cannot overlap regions');
    if (/^grid-(?:row|column)$/.test(key) && !/^(?:auto|span\s+[1-9]\d?)\s*(?:!important)?$/i.test(value)) bad('Use grid spans without overlapping cells');
    // appearance:none lets a restyle drop a control's native look; only none/auto.
    if (key === 'appearance' && !/^(?:none|auto)\s*(?:!important)?$/i.test(value)) bad('Unsupported appearance value');
    if (key === 'display' && !/^(?:none|block|inline|inline-block|flex|inline-flex|grid|inline-grid|flow-root|list-item|table|table-row|table-cell)\s*(?:!important)?$/i.test(value)) bad('Unsupported display value');
  }
}
function css(value, hide = []) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > MAX || /[\\<>\x00-\x08\x0b\x0c\x0e-\x1f]|\/\*|\*\/|javascript\s*:|expression\s*\(|behavior\s*:|-moz-binding\s*:/i.test(value)) bad('Forbidden site CSS construct or size');
  if (!Array.isArray(hide) || hide.length > 20) bad('Hide at most twenty selectors');
  const hidden = hide.map(selector);
  function rules(text, depth = 0) {
    if (depth > 3) bad('Site CSS is too deep');
    let rest = text.trim();
    while (rest) {
      const at = rest.indexOf('{'); if (at < 1) bad('Invalid site CSS rule');
      const head = rest.slice(0, at).trim(); let end = at + 1, level = 1;
      for (; end < rest.length && level; end++) { if (rest[end] === '{') level++; if (rest[end] === '}') level--; }
      if (level) bad('Invalid site CSS rule');
      const body = rest.slice(at + 1, end - 1);
      if (head.startsWith('@')) {
        if (!/^@media\s+[\w\s():.,/-]+$/i.test(head) || /(?:url|import|font-face)/i.test(head)) bad('Only media queries are supported');
        rules(body, depth + 1);
      } else { selector(head); if (/[{}]/.test(body)) bad('Nested site CSS is unsupported'); declarations(body); }
      rest = rest.slice(end).trim();
    }
  }
  rules(value);
  const result = value.trim() + (hidden.length ? '\n' + hidden.join(',') + '{display:none!important}' : '');
  if (!result || Buffer.byteLength(result) > MAX) bad('Site CSS is empty or too large');
  return result;
}
function host(url) { try { const u = new URL(url); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.host.toLowerCase() : ''; } catch { return ''; } }
function userCSS(value) {
  // Inserted as an author sheet (Electron 45's removeInsertedCSS leaves user-origin sheets applied, so Undo/Off failed).
  // Every declaration is important and the sheet is one cascade layer: layered important rules beat the site's unlayered
  // important rules, without changing the site's inline styles.
  return '@layer dot-site-style{' + css(css(value).replace(/([^{}]+)\{([^{}]*)\}/g, (_all, head, body) => head + '{' + split(body, ';').filter(d => d.trim()).map(d => /!\s*important\s*$/i.test(d) ? d : d + '!important').join(';') + '}')) + '}';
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
module.exports = { MAX, css, userCSS, selector, host, requested, viewRequested, restyleCommand };
