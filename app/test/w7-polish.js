// Bundled display font and packaging checks; no Electron, profiles or network.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const fonts = read('pages/fonts.css'), dashboard = read('pages/dashboard.css');
assert.match(fonts, /font-family: 'Doto';\s*src: url\('fonts\/Doto-Variable.ttf'\) format\('truetype'\);\s*font-weight: 100 900;\s*font-display: swap/);
assert.equal(fs.readFileSync(path.join(__dirname, '../pages/fonts/Doto-Variable.ttf')).readUInt32BE(0), 0x00010000);
assert.match(read('pages/fonts/Doto-OFL.txt'), /SIL Open Font License, Version 1.1/);
assert.ok(JSON.parse(read('package.json')).build.files.includes('pages/**'), 'packaged pages include the face and licence');
assert.match(dashboard, /^@import url\('fonts.css'\)/);
for (const dir of ['pages', 'shell']) for (const file of fs.readdirSync(path.join(__dirname, '..', dir)).filter(f => f.endsWith('.css'))) {
  const css = read(dir + '/' + file);
  if (css.includes('--sans:') && css.includes('--mono:')) assert.match(css, /--display: Doto, var\(--sans\)/, file);
  assert.ok(!/border-(?:left|right):\s*[2-9]px solid[^;}]*var\(--accent\)|box-shadow:\s*inset (?:-?[2-9]px 0|0 [2-9]px)[^;}]*var\(--accent\)/.test(css), file + ' marks nothing with a coloured edge (§453)');
}
assert.match(dashboard, /\.widget-number \{ font:700 36px\/1.2 var\(--display\); font-variant-numeric:tabular-nums/);
assert.match(dashboard, /\.widget-time \{ font:700 clamp\(22px,2.2vw,28px\)\/1.35 var\(--display\); font-variant-numeric:tabular-nums/);
assert.ok(!/\[data-font=(?:dot|mono)\][^{]*widget-(?:number|time)/.test(dashboard), 'saved label looks cannot mask or replace display values');
assert.match(read('pages/chat.css'), /\.hello \{ font: 500 20px\/1.3 var\(--sans\)/, 'chat stays in Geist');
const groups = read('shell/w6-tabs.css');
assert.match(groups, /var\(--gc\) 40%, var\(--fg\)/);
const rgb = hex => hex.slice(1).match(/../g).map(n => parseInt(n,16));
const mix = (a,b,k) => a.map((n,i) => n*k+b[i]*(1-k));
const luminance = c => c.map(n => n/255).map(n => n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((v,n,i) => v+n*[.2126,.7152,.0722][i],0);
for (const theme of ['dark','light']) {
  const t = JSON.parse(read('plugin-starters/dot-' + theme + '/tokens.json'));
  for (const hex of require('../profiles').PALETTE) for (const tint of [0,.12,.16,.23]) {
    const colour=rgb(hex),ink=luminance(mix(colour,rgb(t.fg),hex==='#ecebe6'?.25:.4)),background=luminance(mix(colour,rgb(t.bg),tint));
    assert.ok((Math.max(ink,background)+.05)/(Math.min(ink,background)+.05)>=4.5, theme+' group '+hex+' stays readable');
    const band=luminance(mix(colour,rgb(t.fg),.4));
    assert.ok((Math.max(band,background)+.05)/(Math.min(band,background)+.05)>=3, theme+' group '+hex+' line stays visible');
  }
}
console.log('w7 polish self-check ok · bundled Doto, licence, packaging, display tokens and stable numeric styles');
