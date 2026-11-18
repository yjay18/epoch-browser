// Small sRGB colour operations for theme variants and owner colour overrides. No Electron.
'use strict';
function parse(value) {
  if (typeof value !== 'string') return null;
  let m = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(value);
  if (m) {
    const h = m[1].length < 5 ? [...m[1]].map(c => c + c).join('') : m[1];
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)).concat(h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1);
  }
  m = /^(rgb|rgba)\(([^()]*)\)$/.exec(value);
  if (!m) return null;
  const p = m[2].split(',').map(s => s.trim());
  if (p.length !== (m[1] === 'rgba' ? 4 : 3) || p.some(s => !/^\d*\.?\d+%?$/.test(s))) return null;
  const n = p.map((s, i) => parseFloat(s) * (s.endsWith('%') ? (i === 3 ? .01 : 2.55) : 1));
  if (n.some((v, i) => v < 0 || v > (i === 3 ? 1 : 255) + 1e-9)) return null;
  return n.length === 3 ? [...n, 1] : n;
}
const hex = c => '#' + c.slice(0, 3).map(n => Math.round(n).toString(16).padStart(2, '0')).join('');
const format = c => c[3] === 1 ? hex(c) : `rgba(${c.slice(0, 3).map(Math.round).join(',')},${c[3]})`;
const mix = (a, b, amount) => a.slice(0, 3).map((v, i) => v * (1 - amount) + b[i] * amount).concat(a[3]);
const over = (a, b) => mix(b, a, a[3]).slice(0, 3).concat(1);
const luminance = c => c.slice(0, 3).reduce((sum, n, i) => { const s = n / 255; return sum + (s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][i]; }, 0);
const contrast = (a, b) => { const x = luminance(over(a, b)), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
function nudge(value, backgrounds, minimum = 4.5) {
  let c = parse(value);
  const bg = backgrounds.map(b => typeof b === 'string' ? parse(b) : b).filter(Boolean);
  if (!c || !bg.length) return value;
  const score = c => Math.min(...bg.map(b => contrast(c, b)));
  let best = value, bestScore = score(c);
  if (bestScore >= minimum) return value;
  if (c[3] < 1) c = over(c, bg[0]);
  const black = [0, 0, 0, 1], white = [255, 255, 255, 1];
  const targets = luminance(c) >= .5 ? [white, black] : [black, white];
  if (score(targets[0]) < minimum && score(targets[1]) >= minimum) targets.reverse();
  for (const target of targets) for (let step = 1; step <= 100; step++) {
    const candidate = hex(mix(c, target, step / 100));
    const n = score(parse(candidate));
    if (n >= minimum) return candidate;
    if (n > bestScore) { best = candidate; bestScore = n; }
  }
  return best;
}
module.exports = { parse, hex, format, mix, over, luminance, contrast, nudge };
if (require.main === module) {
  const a = require('node:assert/strict');
  a.deepEqual(parse('#abc'), [170, 187, 204, 1]); a.deepEqual(parse('rgba(10,20,30,.5)'), [10, 20, 30, .5]);
  a.equal(hex(parse('rgb(100%,0%,0%)')), '#ff0000'); a.equal(parse('rgb(256,0,0)'), null); a.equal(parse('red'), null);
  a.equal(parse('#0008')[3], 136 / 255); a.equal(luminance(parse('#fff')), 1);
  a.equal(contrast(parse('#000'), parse('#fff')), 21); a.equal(hex(mix(parse('#000'), parse('#fff'), .5)), '#808080');
  a.equal(format(mix(parse('rgba(10,20,30,.97)'), parse('#fff'), .1)), 'rgba(35,44,53,0.97)');
  a.equal(nudge('#AbCdEf', ['#000']), '#AbCdEf', 'passing colours retain their exact bytes');
  for (const bg of ['#fafafa', '#121212']) a.ok(contrast(parse(nudge('#888888', [bg])), parse(bg)) >= 4.5);
  const score = value => Math.min(...['#101014', '#ffffff'].map(bg => contrast(parse(value), parse(bg))));
  a.ok(score(nudge('#767676', ['#101014', '#ffffff'])) >= score('#767676'), 'unreachable contrast never gets worse');
  a.ok(luminance(parse(nudge('#eeeeee', ['#767676']))) >= luminance(parse('#eeeeee')), 'light colours stay light when white can pass');
  const translucent = nudge('rgba(255,255,255,0.4)', ['#000000']);
  a.ok(contrast(parse(translucent), parse('#000000')) >= 4.5 && luminance(parse(translucent)) < .3, 'alpha starts at its visible colour, then nudges only as far as needed');
  console.log('colour self-check ok');
}
