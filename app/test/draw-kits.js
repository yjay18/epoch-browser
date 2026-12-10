// Every Library item must round-trip through the same validator as a saved drawing.
const assert = require('node:assert/strict');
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
console.log(kits.length+' Library pieces passed');
