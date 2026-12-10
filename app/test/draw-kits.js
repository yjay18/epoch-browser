// Every Library item must round-trip through the same validator as a saved drawing.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const C = require('../pages/draw-core'), kits = require('../pages/draw-kits');
const names = new Set();
for (const {section,name,elements,tags,grouped} of kits) {
  const key = section+'/'+name;
  assert(!names.has(key),key); names.add(key);
  assert(elements.length,key);
  assert(tags.every(tag=>tag===tag.toLowerCase()),key);
  if(section==='People' || grouped) assert(elements.every(e=>e.g && e.g===elements[0].g),key);
  assert.deepEqual(C.scene({v:2,elements}).elements,elements,key);
  const b = C.union(elements);
  assert(Math.abs(b.x)<=1 && Math.abs(b.y)<=1,key);
  assert(elements.every(e=>e.w<=4000 && e.h<=4000 && C.K(e)===1),key);
  if(section==='Stickers') assert(elements.length===1 && elements[0].type==='text',key);
}
assert.deepEqual(Object.fromEntries(Object.entries(Object.groupBy(kits,it=>it.section)).map(([k,v])=>[k,v.length])),{Stickers:80,Labels:24,'Sticky notes':12,People:21,Explain:31,'Data structures':44,Architecture:48,Diagrams:28,Planning:14,Wireframes:23});
const isWide = it => { const b = C.union(it.elements); return it.section !== 'Stickers' && b.w >= 240 && b.w >= b.h * 2; };
assert.equal(isWide(kits.find(it => it.section === 'Planning' && it.name === 'Timeline')), true, 'Timeline qualifies as a wide tile');
assert.equal(isWide(kits.find(it => it.section === 'Planning' && it.name === 'SWOT')), false, 'SWOT stays a square tile');
assert.equal(isWide(kits.find(it => it.section === 'Wireframes' && it.name === 'Button')), false, 'a small wide piece stays a square tile');
assert.match(fs.readFileSync(path.join(__dirname, '../pages/draw.js'), 'utf8'), /box\.w >= 240 && box\.w >= box\.h \* 2/, 'the page uses the same rule');
assert.equal(kits.filter(it => it.section === 'Stickers').some(isWide), false, 'Stickers keep their four-column grid');
const drawCss = fs.readFileSync(path.join(__dirname, '../pages/draw.css'), 'utf8');
assert.match(drawCss, /\.draw-lib-item\.draw-lib-wide\s*\{[^}]*grid-column:\s*1\s*\/\s*-1[^}]*aspect-ratio:\s*2\s*\/\s*1/);
console.log(kits.length+' Library pieces passed');
