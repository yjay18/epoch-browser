// Material contracts, contrast arithmetic and screenshot orchestration; no Electron or real profile.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const MATERIALS = ['smoked', 'instrument', 'ink', 'phosphor'];
const SCOPE = ':root:is(' + MATERIALS.map(name => `[data-epoch-material="${name}"]`).join(',') + ')';
const rules = css => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
// Only split selector lists at the top level, never commas inside :is(), :has() or attributes.
function selectors(list) {
  let depth = 0, start = 0; const result = [];
  for (let i = 0; i < list.length; i++) {
    if ('(['.includes(list[i])) depth++;
    if (')]'.includes(list[i])) depth--;
    if (list[i] === ',' && !depth) { result.push(list.slice(start, i).trim()); start = i + 1; }
  }
  return [...result, list.slice(start).trim()];
}
const variables = css => Object.fromEntries([...rules(css)[0].body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, key, value]) => [key, value.trim()]));
function resolvePaint(value, tokens, vars) {
  const C = require('../colour');
  const hex = c => C.hex(c) + (c[3] < 1 ? Math.round(c[3] * 255).toString(16).padStart(2, '0') : '');
  value = value.replace(/var\((--[\w-]+)\)/g, (_, key) => resolvePaint(vars[key] || tokens[key.slice(2)], tokens, vars));
  // Relative endpoints preserve native paint while allowing owner tints to reach metal and tube surfaces.
  value = value.replace(/rgb\(from (#[\da-f]+) (r|calc\(r [+-] -?\d+\)) (g|calc\(g [+-] -?\d+\)) (b|calc\(b [+-] -?\d+\))(?: \/ ([\d.]+))?\)/gi, (_, color, r, g, b, alpha) => {
    const c = C.parse(color).slice(0, 3).map((v, i) => { const delta = [r,g,b][i].match(/([+-]) ?(-?\d+)/); return Math.max(0, Math.min(255, v + (delta ? Number(delta[2]) * (delta[1] === '-' ? -1 : 1) : 0))); });
    return hex([...c, alpha ? Number(alpha) : 1]);
  }).replace(/rgba?\([^()]+\)/g, value => hex(C.parse(value)));
  let before;
  do {
    before = value;
    value = value.replace(/color-mix\(in srgb, (#[\da-f]+) ([\d.]+)%, (#[\da-f]+|transparent)\)/gi, (_, a, percent, b) => {
      const first = C.parse(a), k = Number(percent) / 100;
      if (b === 'transparent') return hex([...first.slice(0, 3), first[3] * k]);
      const second = C.parse(b); return hex(C.mix(second, first, k));
    });
  } while (before !== value);
  return value;
}
function styles() {
  const sheets = Object.fromEntries(['base', ...MATERIALS].map(name => [name, read(`shell/materials/${name}.css`)]));
  for (const [name, css] of Object.entries(sheets)) {
    assert.ok(sheets.base.includes(SCOPE + ' ::before,') && sheets.base.includes(SCOPE + ' ::after { pointer-events: none; }'), 'shared pseudo-elements ignore input');
    const scope = name === 'base' ? SCOPE : `:root[data-epoch-material="${name}"]`;
    for (const { selector, body } of rules(css)) {
      for (const item of selectors(selector)) {
        assert.ok(item.startsWith(scope), 'every selector is scoped: ' + item);
        if (!/::(?:before|after)/.test(item)) assert.ok(!/(?:^|;)\s*(?:height|width|min-width|max-width|min-height|max-height|position|inset|top|left|right|bottom|padding(?:-[\w-]+)?|margin(?:-[\w-]+)?|display|gap|border(?:-(?:width|style|top|right|bottom|left|inline|block))?|flex(?:-[\w-]+)?|grid(?:-[\w-]+)?|line-height|transform|translate|scale|overflow(?:-[\w-]+)?)\s*:/.test(body), 'material cannot move or unclip content: ' + item);
        if (/::(?:before|after)/.test(item)) assert.ok(body.includes('pointer-events: none') || sheets.base.includes(SCOPE + ' ::after { pointer-events: none; }'), 'pseudo-elements ignore input: ' + item);
      }
      for (const [, value] of body.matchAll(/pointer-events\s*:\s*([^;]+);/g)) assert.equal(value.trim(), 'none', 'decoration never catches input');
      for (const [, token] of body.matchAll(/(?:^|;)\s*(--[\w-]+)\s*:/g)) assert.match(token, /^--(?:m-|r-)/, 'never redefine a theme token');
      for (const [, value] of body.matchAll(/(?:^|;)\s*(?:border(?:-color)?|box-shadow)\s*:\s*([^;]+)/g)) assert.ok(!value.includes('var(--accent)') || /0 0 (?:8px var\(--accent\)|6px 1px color-mix\(in srgb, var\(--accent\) 80%, transparent\))/.test(value), 'no solid accent frame');
    }
    assert.ok(!/backdrop-filter|@keyframes|animation\s*:/.test(css), 'blur and opening/animated glow belong to later phases');
  }
  assert.ok(sheets.smoked.includes('@media (prefers-reduced-transparency: reduce)'));
  assert.match(sheets.instrument, /font-size: 11px;.*letter-spacing: \.07em;.*text-transform: uppercase/);
  assert.match(sheets.ink, /body::after[\s\S]*position-anchor: --m-ink-popover/);
  assert.ok(!/overflow\s*:/.test(sheets.ink), 'Ink shadow cannot remove scrolling');
  assert.match(sheets.phosphor, /@supports \(caret-shape: block\)/);
  assert.match(sheets.phosphor, /\.agent \.out,#aiDraft,#aiMessage/);
  materialRegressions(sheets);
  smokedMapping(sheets);
  return { ...contrast(sheets), modes: schemeContrast(sheets) };
}
function materialRegressions(sheets) {
  const opaque = SCOPE + ':not([data-epoch-material="smoked"])';
  const inverse = opaque + ':not([data-epoch-material="instrument"])';
  const entries = css => rules(css).flatMap(({ selector, body }) => selectors(selector).map(selector => ({ selector, body })));
  const base = entries(sheets.base);
  const bodyOf = selector => {
    const rule = base.find(rule => rule.selector === selector);
    assert.ok(rule, 'material rule exists: ' + selector);
    return rule.body;
  };
  for (const row of ['#commandPopover .command-entry:is(:hover,:focus-visible,[aria-selected="true"])', '#startPanel .sp-row:hover']) {
    assert.match(bodyOf(inverse + ' ' + row), /background: var\(--m-row\); color: var\(--m-row-fg\)/);
    assert.match(bodyOf(inverse + ' ' + row + ' *'), /color: var\(--m-row-fg\)/, 'inverse child labels beat ID-scoped quiet text');
    assert.match(bodyOf(inverse + ' ' + row + ' :is(button,kbd,input,select,.chip,.badge)'), /background: transparent;.*color: var\(--m-row-fg\)/);
  }
  for (const child of ['*', ':is(button,kbd,input,select,.chip,.badge)', ':is(.led,.pdot,.mark:not(.bookmark,.tab,.recall))']) {
    bodyOf(inverse + ' :is(#menu,#suggest,#tabResults,#listItems,.fill) li:is(:hover,.current,[aria-selected="true"]) ' + child + ':not(:where(.row-menu,.row-menu *))');
  }
  for (const selector of [
    ':is(.btn.lead,.primary,.epoch-primary,#siteStyleKeep,#allow,#panelEditorSave,#aiAccept,#promote)',
    '#externalAppSheet button.epoch-primary', '#schedulesPanel button.primary'
  ]) {
    const body = bodyOf(opaque + ' ' + selector);
    for (const declaration of ['border-color: transparent !important', 'background: var(--m-lead-bg) !important', 'color: var(--m-lead-fg) !important']) assert.ok(body.includes(declaration), 'primary paint beats media-chrome: ' + declaration);
    assert.match(bodyOf(opaque + ' ' + selector + ':hover:not(:disabled)'), /background: var\(--m-lead-hover-bg, var\(--m-lead-bg\)\) !important/);
  }
  const ink = variables(sheets.ink);
  assert.equal(ink['--m-lead-bg'], 'var(--fg)', 'Ink primary fill cannot resolve to media orange');
  assert.equal(ink['--m-lead-fg'], 'var(--bg)');
  assert.equal(ink['--m-lead-hover-bg'], 'color-mix(in srgb, var(--fg) 85%, var(--bg))');
  assert.ok(entries(sheets.ink).some(rule => rule.selector === ':root[data-epoch-material="ink"] .xbadge' && /color: var\(--fg\);/.test(rule.body)), 'Ink badge text ignores extension accent');
}
function smokedMapping(sheets) {
  // Fixed §228 declaration fingerprint, updated only for the data-epoch-*/.epoch-* selector rename (paint declarations are identical).
  // Expanding new aliases retains every old selector/declaration (including duplicate rule order and focus).
  const original = new Set(['--m-bar','--m-pop','--m-card','--m-ring','--m-shadow','--m-quiet','--m-row','--r-pop','--r-row','--r-field']);
  const aliases = variables(sheets.smoked);
  const expand = value => value.replace(/var\((--[\w-]+)\)/g, (match, key) => !original.has(key) && aliases[key] ? expand(aliases[key]) : match);
  const mapping = new Map([['root values', [JSON.stringify([...original].map(key => [key, aliases[key]]))]]]);
  for (const { selector, body } of rules(sheets.base + sheets.smoked)) {
    if (selector.includes('[data-epoch-scheme=') || selector.includes(':not([data-epoch-material="smoked"])') || selector === SCOPE + ' ::before,\n' + SCOPE + ' ::after') continue;
    const key = selector.replaceAll(SCOPE, ':root[data-epoch-material="smoked"]').replace(/\s+/g, ' ');
    if (key === ':root[data-epoch-material="smoked"]') continue;
    // The fallback dot expression is resolved on the input, keeping its local focus variable live.
    const declarations = expand(body.replace('var(--m-field-decoration, radial-gradient(circle, var(--m-field-dot) 1px, transparent 1.4px) left bottom 2px / 4px 3px repeat-x)', 'radial-gradient(circle, var(--m-field-dot) 1px, transparent 1.4px) left bottom 2px / 4px 3px repeat-x')).replace(/\s+/g, ' ').trim();
    mapping.set(key, [...mapping.get(key) || [], declarations]);
  }
  const hash = require('node:crypto').createHash('sha256').update(JSON.stringify([...mapping].sort(([a], [b]) => a.localeCompare(b)))).digest('hex');
  assert.equal(hash, 'e477a26a6389dd4c0c7f0f6375f8ebac79482b8b6e80cdc991ce0d5c669ff8f0', 'Smoked selector/declaration mapping stays identical to §228');
}
function contrast(sheets) {
  const rgb = hex => { const h = hex.slice(1); return (h.length <= 4 ? [...h].map(c => c + c).join('') : h).match(/../g).slice(0, 3).map(n => parseInt(n, 16)); };
  const mix = (a, b, k) => a.map((n, i) => n * k + b[i] * (1 - k));
  const luminance = rgb => rgb.map(n => { const s = n / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; }).reduce((v, s, i) => v + s * [.2126, .7152, .0722][i], 0);
  const ratio = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const result = {};
  for (const material of MATERIALS) {
    const tokens = JSON.parse(read(`plugin-starters/dot-${material}/tokens.json`)), vars = variables(sheets[material]);
    const resolve = value => resolvePaint(value, tokens, vars);
    // Extract actual gradient endpoints/solid fills from material variables, never duplicate their values.
    const colours = value => [...resolve(value).matchAll(/#[\da-f]{3,8}\b/gi)].map(([hex]) => rgb(hex));
    const solid = name => colours(vars['--m-' + name])[0];
    let worst = Infinity;
    const check = (label, text, surface) => { const n = ratio(text, surface); worst = Math.min(worst, n); assert.ok(n >= 4.5, `${material} ${label} contrast ${n.toFixed(2)}:1`); };
    const bg = rgb(tokens.bg), fg = rgb(tokens.fg), muted = rgb(tokens.muted), soft = rgb(tokens.soft);
    if (material === 'smoked') {
      const quiet = mix(fg, bg, .8);
      for (const page of [[255,255,255], [0,0,0]]) for (const opacity of [.96, 1]) {
        const surface = mix(bg, page, opacity);
        for (const fill of [surface, mix(fg, surface, .07), mix(fg, surface, .1)]) for (const text of [fg, soft, quiet]) check('surface/quiet/muted', text, fill);
      }
      // Popover muted labels use --m-quiet; raw --muted remains on the opaque bar/window.
      for (const fill of [bg, mix(fg, bg, .06)]) check('bar muted', muted, fill);
      check('lead', bg, rgb(tokens.accent));
    } else {
      const surfaces = ['bar','pop','card','key-bg'].flatMap(name => colours(vars['--m-' + name]));
      if (material === 'phosphor') {
        // Upper bound for the faint inner red glow (7% over the opaque panel).
        surfaces.push(mix(rgb('#ff321e'), solid('pop'), .07));
        for (const fill of [...surfaces, solid('field-bg'), solid('field-active-bg')]) check('chrome red', rgb(tokens.accent), fill);
        for (const fill of surfaces) for (const text of [fg, muted, soft]) check('neutral reply/muted', text, fill);
      } else for (const fill of [...surfaces, solid('tab-bg'), ...(material === 'instrument' ? [solid('row')] : [])]) for (const text of [fg, muted, soft, rgb(tokens.warn)]) check('label/muted/warn', text, fill);
      for (const fill of colours(vars['--m-lead-bg'])) check('lead', solid('lead-fg'), fill);
      check('inverse/selected row', solid('row-fg'), solid('row'));
      for (const fill of [solid('field-bg'), solid('field-active-bg')]) {
        check('field', solid('field-fg'), fill);
        check('field placeholder', solid('field-quiet'), fill);
        const glow = resolve(vars['--m-field-focus-shadow']).match(/inset 0 0 [\d.]+px (#[\da-f]{8})/i);
        if (glow) check('focused field glow', solid('field-fg'), mix(rgb(glow[1]), fill, parseInt(glow[1].slice(-2), 16) / 255));
      }
      // Neutral tokens also serve internal reading pages.
      for (const text of [fg, muted, soft]) check('internal page', text, bg);
    }
    result[material] = worst.toFixed(2) + ':1';
  }
  const declaration = (css, selector, property = 'color') => {
    const body = rules(css).filter(rule => rule.selector === selector).at(-1)?.body;
    assert.ok(body, 'contrast rule exists: ' + selector);
    const value = body.match(new RegExp('(?:^|;)\\s*' + property + '\\s*:\\s*([^;]+)'))?.[1].trim();
    assert.ok(value, property + ' exists: ' + selector); return value;
  };
  const home = read('pages/themes/theme.css'), host = 'html[data-theme-host="true"]', scheme = look => `html[data-dotted-look="${look}"]`;
  let homeWorst = Infinity;
  for (const look of ['dark', 'light']) {
    const light = look === 'light', bg = rgb(declaration(home, host + (light ? '[data-dotted-look="light"]' : ''), 'background'));
    const fg = rgb(declaration(home, host + (light ? '[data-dotted-look="light"]' : '') + ' body'));
    const date = rgb(declaration(home, light ? scheme(look) + ' .dotted-date' : '.dotted-date'));
    const weather = 'html[data-dotted-design="weather"]' + (light ? '[data-dotted-look="light"]' : '');
    const murmur = 'html[data-dotted-design="murmuration"]' + (light ? '[data-dotted-look="light"]' : '');
    const opacity = Number(declaration(home, murmur + ' .dotted-date', 'opacity'));
    const texts = [fg, date, rgb(declaration(home, light ? scheme(look) + ' .dotted-weather' : '.dotted-weather')),
      rgb(declaration(home, light ? scheme(look) + ' .dotted-weather strong' : '.dotted-weather strong')),
      rgb(declaration(home, murmur + ' .dotted-clock')), mix(fg, bg, opacity)];
    if (light) texts.push(rgb(declaration(home, weather + ' .dotted-clock')), rgb(declaration(home, weather + ' :is(.dotted-date,.dotted-weather)')));
    for (const text of texts) { const n = ratio(text, bg); homeWorst = Math.min(homeWorst, n); assert.ok(n >= 4.5, `Home ${look} text contrast ${n.toFixed(2)}:1`); }
  }
  result.home = homeWorst.toFixed(2) + ':1';
  const shell = read('shell/shell.css'), lightScope = ':root:is([data-epoch-material="ink"],[data-epoch-material="instrument"],[data-epoch-theme="dot-light"][data-epoch-material="classic"])';
  assert.equal(declaration(shell, lightScope + ' :is(.modetag,#blocked.off)', 'opacity'), '1');
  for (const selector of ['.bar::after', ':not(.rail) .tab.separator::before']) {
    assert.equal(declaration(shell, lightScope + (selector.startsWith(':') ? '' : ' ') + selector, 'background'), 'var(--muted)');
  }
  assert.equal(declaration(shell, lightScope + ' :is(#menu li.sep,#profileMenu li.sep)::before', 'border-top-color'), 'var(--muted)');
  const navOpacity = Number(declaration(shell, lightScope + ' .nav .icon:disabled', 'opacity'));
  for (const name of ['ink', 'instrument', 'light']) {
    const tokens = JSON.parse(read(`plugin-starters/dot-${name}/tokens.json`)), bg = rgb(tokens.bg), fg = rgb(tokens.fg), muted = rgb(tokens.muted);
    const fills = [bg, mix(fg, bg, .055)];
    if (name === 'instrument') fills.push(...resolvePaint(variables(sheets.instrument)['--m-bar'], tokens, variables(sheets.instrument)).match(/#[\da-f]{6}(?![\da-f])/gi).map(rgb));
    for (const fill of fills) {
      assert.ok(ratio(muted, fill) >= 4.5, name + ' quiet labels/meter');
      assert.ok(ratio(mix(rgb(tokens.soft), fill, navOpacity), fill) >= 3, name + ' disabled navigation');
      assert.ok(ratio(muted, fill) >= 3, name + ' separators and placeholder icons');
    }
  }
  const led = rgb(declaration(sheets.instrument, ':root[data-epoch-material="instrument"] .tab .led', 'background'));
  for (const fill of ['#d0cec7', '#dbd9d2', '#ebe9e4']) assert.ok(ratio(led, rgb(fill)) >= 3, 'Instrument LED/ring');
  const count = declaration(sheets.instrument, ':root[data-epoch-material="instrument"] .term #dl .downloads-count', 'background');
  assert.equal(count, 'var(--m-field-quiet)');
  assert.equal(declaration(sheets.instrument, ':root[data-epoch-material="instrument"] .term #dl .downloads-count'), 'var(--m-field-bg)');
  assert.ok(ratio(rgb(variables(sheets.instrument)['--m-field-quiet']), rgb(variables(sheets.instrument)['--m-field-bg'])) >= 4.5, 'Instrument downloads count');
  const light = JSON.parse(read('plugin-starters/dot-light/tokens.json'));
  const track = rgb(declaration(shell, ':root[data-epoch-material="ink"] #dl .downloads-ring', 'background').match(/#[\da-f]+/i)[0]);
  for (const name of ['ink', 'light']) {
    const tokens = JSON.parse(read(`plugin-starters/dot-${name}/tokens.json`));
    assert.ok(ratio(track, rgb(tokens.bg)) >= 3 && ratio(track, rgb(tokens.fg)) >= 3, name + ' download track contrasts with chrome and progress');
  }
  for (const { selector } of rules(shell)) for (const item of selectors(selector)) {
    if (item.includes('[data-epoch-theme="dot-light"]')) assert.ok(item.includes('[data-epoch-theme="dot-light"][data-epoch-material="classic"]'), 'Epoch light corrections exclude named materials');
  }
  const lead = declaration(shell, ':root[data-epoch-theme="dot-light"][data-epoch-material="classic"] :is(.btn.lead,#panelEditor #panelEditorSave,#aiPopover #aiAccept)');
  assert.equal(lead, 'var(--bg)', 'primary label follows the theme background');
  const accentText = declaration(shell, ':root[data-epoch-theme="dot-light"][data-epoch-material="classic"] :is(.agent-head .q,.log .tool)::before');
  assert.equal(accentText, 'color-mix(in srgb, var(--accent) 72%, var(--fg))');
  const text = mix(rgb(light.accent), rgb(light.fg), .72);
  for (const fill of [light.bg, light.panel, '#fff']) assert.ok(ratio(text, rgb(fill)) >= 4.5, 'Epoch light accent labels');
  assert.equal(declaration(shell, ':root[data-epoch-theme="dot-light"][data-epoch-material="classic"] :is(.btn.lead,#panelEditor #panelEditorSave,#aiPopover #aiAccept)', 'background'), accentText);
  result.lightAccent = ratio(text, rgb(light.bg)).toFixed(2) + ':1';
  return result;
}
function schemeContrast(sheets) {
  const C = require('../colour'), result = {};
  for (const material of MATERIALS) for (const mode of ['light', 'dark']) {
    const source = JSON.parse(read(`plugin-starters/dot-${material}/tokens.json`)), tokens = { ...source, ...source.modes[mode] };
    const vars = { ...variables(sheets[material]) };
    const scope = `:root[data-epoch-material="${material}"][data-epoch-scheme="${mode}"]`;
    // Use the first matching scheme block; reduced-transparency only makes Smoked more opaque.
    const scheme = rules(sheets[material]).find(r => r.selector === scope);
    if (scheme) for (const [, key, value] of scheme.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars[key] = value.trim();
    if (material === 'phosphor' && mode === 'light') {
      assert.equal(vars['--m-ring'], 'inset 0 0 0 1px color-mix(in srgb, var(--accent) 25%, transparent)');
      assert.equal(vars['--m-shadow'], '0 12px 32px #0002');
      assert.equal(vars['--m-surface-shadow'], 'var(--m-ring), var(--m-shadow)');
      assert.equal(vars['--m-key-bg'], 'color-mix(in srgb, var(--accent) 8%, var(--bg))');
      for (const name of ['text-glow', 'tab-shadow', 'lead-shadow']) assert.equal(vars['--m-' + name], 'none', 'daylight stays glow-free');
    }
    const endpoints = name => [...resolvePaint(vars['--m-' + name], tokens, vars).matchAll(/#[\da-f]{3,8}\b/gi)].map(([color]) => C.parse(color));
    let worst = Infinity;
    const check = (text, surface, label) => { const ratio = C.contrast(text, surface); worst = Math.min(worst, ratio); assert.ok(ratio >= 4.5, `${material}/${mode} ${label}: ${ratio.toFixed(2)}:1`); };
    for (const name of ['bg','panel','menu']) {
      const color = C.parse(tokens[name]), surfaces = [];
      if (color[3] === 1) surfaces.push(color);
      else for (const behind of name === 'menu' && color[3] >= .85 ? ['#fff', '#000'] : [tokens.bg]) surfaces.push(C.over(color, C.parse(behind)));
      for (const surface of surfaces) for (const text of ['fg','muted','soft', ...(['ink','phosphor'].includes(material) ? ['accent'] : [])]) check(C.parse(tokens[text]), surface, text + '/' + name);
    }
    for (const name of ['bar','pop','card']) for (const fill of endpoints(name)) {
      const surface = C.over(fill, C.parse(tokens.bg));
      for (const text of ['fg','muted']) check(C.parse(tokens[text]), surface, text + '/' + name);
      if (material === 'phosphor') check(C.parse(tokens.accent), surface, 'accent/' + name);
    }
    for (const fill of endpoints('field-bg')) {
      const surface = C.over(fill, C.parse(tokens.bg));
      const field = vars['--m-field-fg'] || tokens.fg;
      const quiet = vars['--m-field-quiet'] || tokens.muted;
      for (const text of [field, quiet]) check(C.parse(resolvePaint(text, tokens, vars)), surface, 'field');
    }
    for (const [fillName, textName] of [['lead-bg','lead-fg'], ['key-bg','key-fg'], ['row','row-fg']]) {
      const text = vars['--m-' + textName] || tokens.fg;
      for (const fill of endpoints(fillName)) check(C.parse(resolvePaint(text, tokens, vars)), C.over(fill, C.parse(tokens.bg)), textName + '/' + fillName);
    }
    result[material + '/' + mode] = worst.toFixed(2) + ':1';
  }
  return result;
}
async function shots(fail = false) {
  const profile = { id: 'fixture' }, captures = [], patches = [], waits = [], urls = new Map();
  const throttling = [], freezes = [];
  let active = 0, height = 81, material = 'classic', mode = 'dark', materialPolls = 0, closed = false, serverClosed = false;
  const debugger0 = { isAttached: () => false, attach() {}, sendCommand: async () => {} };
  const wc = { isDestroyed: () => false, isLoading: () => false, debugger: debugger0, getBackgroundThrottling: () => true, setBackgroundThrottling: value => throttling.push(value),
    executeJavaScript: async script => {
      const hangs = { loaded: '!!window.EpochThemeHost', look: 'dataset.dottedLook ===', fonts: 'document.fonts.status', freeze: 'EpochThemeHost.freeze({', frame: 'window.__frameReady' };
      if (hangs[fail] && script.includes(hangs[fail]) && (fail !== 'fonts' || urls.get(active) === 'fixture-home')) return new Promise(() => {});
      if (script.includes('EpochThemeHost.freeze(')) {
        freezes.push(script);
        if (script.includes('freeze({')) assert.ok(script.includes('look: document.documentElement.dataset.dottedLook'), 'freeze uses the verified live host look');
        return true;
      }
      if (script.includes('status().fallback')) return false;
      if (script.includes("getElementById('blocked').click()")) height = 800;
      if (script.includes('dataset.epochMaterial')) { materialPolls++; if (materialPolls < 3) return false; return script.includes(JSON.stringify(material)) && script.endsWith(JSON.stringify(mode)); }
      if (script.includes('dataset.epochTheme')) return script.includes(JSON.stringify('dot-' + material));
      if (script.includes("['menu','suggest','agent'")) return false;
      return true;
    }, send: (channel, data) => { if (channel === 'ui:focus' || channel === 'agent:confirm' && !data.settled) height = 800; },
    sendInputEvent: () => { height = 81; }, insertText: async () => { height = 800; } };
  const tabs = { openSettings: () => { urls.set(++active, 'epoch://settings'); return active; }, create: ({ url }) => { urls.set(++active, url || 'fixture-home'); if (!url) assert.equal(material, 'dark', 'Home loads before the live switches'); return active; }, wcOf: id => ({ ...wc, getURL: () => urls.get(id) }), activate: id => { active = id; }, viewOf: () => ({ getBounds: () => ({ width: 1280, height: 719 }) }) };
  const owner = { profile, shellReady: Promise.resolve(), tabs, win: { setContentSize: (w, h) => assert.deepEqual([w, h], [1280, 800]), emit() {}, isDestroyed: () => false, close: () => { closed = true; } }, shellView: { webContents: wc, getBounds: () => ({ width: 1280, height }) } };
  const plugins = { data: { theme: 'dot-dark', mode: 'system', colors: { 'dot-ink': { main: '#112233' } }, layout: {} }, configure: patch => { patches.push(patch); if (patch.theme) material = patch.theme.slice(4); if (patch.mode) mode = patch.mode; } };
  const server = { listen: (_port, host, cb) => { assert.equal(host, '127.0.0.1'); cb(); }, address: () => ({ port: 1234 }), close: cb => { serverClosed = true; cb(); } };
  const module0 = { exports: {} }, modules = { 'node:http': { createServer: () => server }, '../home-themes': { of: () => ({ state: { theme: 'dotted', pinned: null, shuffle: true } }), configure() {} }, '../plugins': { of: () => plugins }, '../settings-store': { of: () => ({ get: () => ({ enabled: false }), set() {} }) }, '../main': { newWindow: (_p, init) => { init(tabs); return { ok: true }; } }, '../profiles': { windowOf: () => owner } };
  vm.runInNewContext(read('test/shotMaterials.js'), { module: module0, require: name => modules[name], structuredClone, setTimeout: (fn, ms) => { assert.equal(ms, 2000); return setTimeout(fn, 1); }, clearTimeout });
  const run = () => module0.exports({ p: '1280-', profile, until: async (name, fn) => { waits.push(name); for (let i = 0; i < 10; i++) { try { if (await fn()) return; } catch {} } throw Error('timed out waiting for ' + name); }, fit: async () => {}, unfit: async () => {}, sleep: async () => {}, settle: 0,
    shoot: async (name, _extras, options) => { assert.equal(options.on, owner); captures.push(name); if (fail === true && captures.length === 3) throw Error('capture failed'); } });
  if (fail) {
    const labels = { loaded: 'loaded', look: 'live look dot-dark', fonts: 'fonts smoked', freeze: 'freeze smoked', frame: 'frozen frame smoked' };
    await assert.rejects(run(), fail === true ? /capture failed/ : new RegExp('timed out waiting for material Home ' + labels[fail]));
  } else {
    await run(); assert.equal(captures.length, 74); assert.equal(new Set(captures).size, 74);
    for (const name of MATERIALS) for (const page of ['white','dark']) for (const [i, what] of ['bar','menu','suggest','confirm','shield','tabs'].entries()) assert.ok(captures.includes(`1280-materials-${name}-${i + 1}-${what}-${page}`));
    for (const name of [...MATERIALS, 'dotlight']) assert.ok(captures.includes(`1280-materials-${name}-7-home`));
    for (const name of MATERIALS) {
      const mode = ['instrument','ink'].includes(name) ? 'dark' : 'light';
      for (const suffix of ['2-menu-white', '2-menu-dark', '4-confirm-dark', '7-home']) assert.ok(captures.includes(`1280-materials-${name}-mode-${mode}-${suffix}`));
      assert.ok(captures.includes(`1280-materials-${name}-colours-2-menu-white`));
      assert.ok(patches.some(p => p.theme === 'dot-' + name && p.mode === mode));
      assert.ok(patches.some(p => p.colors?.['dot-' + name]?.main === '#2f6fed' && p.colors['dot-' + name].second === '#3b5bdb'));
    }
    assert.ok(captures.includes('1280-materials-settings-looks'));
    assert.equal(freezes.filter(script => script.includes('freeze({')).length, 9);
    assert.equal(freezes.filter(script => script.includes('freeze(null)')).length, 9);
    assert.ok(materialPolls >= 3, 'waits for asynchronous material application');
    assert.ok(waits.includes('material query focus') && waits.includes('material overlay geometry'));
  }
  assert.ok(throttling.at(-1) === true && throttling.every((v, i) => v || throttling[i + 1] === true), 'Home throttling is off only while capturing, restored on success and failure');
  assert.equal(patches.at(-1).theme, 'dot-dark'); assert.equal(patches.at(-1).mode, 'system'); assert.equal(patches.at(-1).colors['dot-ink'].main, '#112233'); assert.ok(closed && serverClosed, 'cleanup also runs after failed capture');
}
(async () => { const contrast = styles(); await shots(); await shots(true); for (const wait of ['loaded', 'look', 'fonts', 'freeze', 'frame']) await shots(wait); console.log('materials self-check ok · scoped styling, no geometry/token changes, contrast ' + JSON.stringify(contrast) + ', 74 captures and failure cleanup'); })().catch(error => { console.error(error); process.exitCode = 1; });
