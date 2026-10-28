// Shared isolated-world probe and main-process pixel masks. No field values are read.
'use strict';
const WORLD = 1012;
function probe(a, sensitive) {
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  const masks = [], blocked = new Set();
  const rect = el => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; };
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
  const desc = el => ({ type: el.type || '', autocomplete: el.getAttribute('autocomplete') || '', names: [el.id, el.getAttribute('name'), el.getAttribute('aria-label'), el.getAttribute('placeholder'), ...Array.from(el.labels || [], l => l.textContent)] });
  const field = el => el.matches('input,textarea,select,[contenteditable]');
  const scan = root => { for (const el of root.querySelectorAll('*')) {
    // Frames and custom elements can hide fields that the top document cannot inspect.
    const opaque = el.matches('iframe,frame,object,embed,canvas,video') || el.localName.includes('-');
    const pay = field(el) && el.form && Array.from(el.form.elements).some(f => sensitive(desc(f)));
    if (opaque || field(el) || sensitive(desc(el), !!pay) || /disc|circle|square/.test(getComputedStyle(el).webkitTextSecurity || '')) {
      blocked.add(el); if (visible(el)) masks.push(rect(el));
    }
    if (el.shadowRoot) scan(el.shadowRoot);
  } };
  scan(document);
  const safe = el => el && ![...blocked].some(n => n === el || n.contains(el));
  const text = el => {
    let out = ''; const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode() && out.length < 8000) { const n = walk.currentNode, p = n.parentElement;
      if (p && safe(p) && !p.closest('script,style,noscript,template') && visible(p)) out += ' ' + n.textContent;
    }
    return clean(out).slice(0, 8000);
  };
  const path = el => { const parts = []; for (let n = el; n && parts.length < 32; n = n.parentElement) {
    if (n.id) { parts.unshift('#' + CSS.escape(n.id)); break; }
    const peers = n.parentElement ? [...n.parentElement.children].filter(x => x.localName === n.localName) : [n];
    parts.unshift(n.localName + (peers.length > 1 ? ':nth-of-type(' + (peers.indexOf(n) + 1) + ')' : ''));
  } return parts.join(' > '); };
  let el = Number.isFinite(a.x) ? document.elementFromPoint(a.x, a.y) : null;
  if (a.rect) {
    const r = a.rect, hit = b => b.x < r.x + r.width && b.y < r.y + r.height && b.x + b.width > r.x && b.y + b.height > r.y;
    const els = [...document.querySelectorAll('body *')].filter(n => visible(n) && safe(n) && hit(rect(n)) && !n.children.length);
    el = els[0] || el;
    return { masks, width: innerWidth, height: innerHeight, selection: el && safe(el) ? { rect: r, text: clean(els.map(text).join(' ')), css: path(el), tag: el.localName, role: clean(el.getAttribute('role')), label: clean(el.getAttribute('aria-label')), links: els.filter(n => n.matches('a[href]')).slice(0, 20).map(n => ({ text: text(n), url: n.href })) } : null };
  }
  return { masks, width: innerWidth, height: innerHeight, selection: el && safe(el) ? { rect: rect(el), text: text(el), css: path(el), tag: el.localName, role: clean(el.getAttribute('role')), label: clean(el.getAttribute('aria-label')), links: [...(el.matches('a[href]')?[el]:[]),...el.querySelectorAll('a[href]')].filter(safe).slice(0, 20).map(n => ({ text: text(n), url: n.href })) } : null };
}
const source = a => `(${probe})(${JSON.stringify(a || {})}, ${require('./takeover').captureClassifierSource()})`;
const inspect = (wc, a) => wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: source(a) }], true);
function blacken(buf, width, height, masks, sx = 1, sy = sx) {
  for (const r of masks) {
    const x0 = Math.max(0, Math.floor(r.x * sx) - 3), x1 = Math.min(width, Math.ceil((r.x + r.width) * sx) + 3);
    const y0 = Math.max(0, Math.floor(r.y * sy) - 3), y1 = Math.min(height, Math.ceil((r.y + r.height) * sy) + 3);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * width + x) * 4; buf[i] = buf[i + 1] = buf[i + 2] = 24; buf[i + 3] = 255; }
  }
  return buf;
}
async function closedMasks(wc) {
  const attached = wc.debugger.isAttached();
  if (!attached) wc.debugger.attach();
  try {
    const {root} = await wc.debugger.sendCommand('DOM.getDocument', {depth:-1,pierce:true});
    const masks = [];
    const walk = async n => {
      if(n.shadowRoots?.some(r=>r.shadowRootType==='closed')) {
        try {
          const {model} = await wc.debugger.sendCommand('DOM.getBoxModel',{nodeId:n.nodeId});
          const q=model.border, xs=q.filter((_x,i)=>i%2===0),ys=q.filter((_x,i)=>i%2===1),z=wc.getZoomFactor();
          const r={x:Math.min(...xs)/z,y:Math.min(...ys)/z,width:(Math.max(...xs)-Math.min(...xs))/z,height:(Math.max(...ys)-Math.min(...ys))/z};
          if(r.width<=0||r.height<=0)throw Error('unbounded closed root');masks.push(r);
        } catch { throw Error('Cannot mask a closed field'); }
      }
      for(const child of [...(n.children||[]),...(n.shadowRoots||[])])await walk(child);
    };
    await walk(root);return masks;
  } finally { if(!attached&&wc.debugger.isAttached())wc.debugger.detach(); }
}
async function captureFrame(wc, area) {
  const url = wc.getURL();
  if (!/^https?:/.test(url)) throw Error('Open a web page first');
  require('./safe-browsing').assertPage(wc);
  const before = await inspect(wc), closedBefore = await closedMasks(wc);
  const raw = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true });
  const after = await inspect(wc), closedAfter = await closedMasks(wc);
  if(JSON.stringify(before.masks)!==JSON.stringify(after.masks)||JSON.stringify(closedBefore)!==JSON.stringify(closedAfter))throw Error('Fields moved · try again');
  if (wc.isDestroyed() || wc.getURL() !== url || before.width !== after.width || before.height !== after.height || raw.isEmpty()) throw Error('Page changed · select again');
  const { nativeImage } = require('electron'), img = nativeImage.createFromBuffer(raw.toPNG());
  const size = img.getSize(), buf = img.toBitmap();
  if (buf.length !== size.width * size.height * 4 || !before.width || !before.height) throw Error('Preview unavailable');
  blacken(buf, size.width, size.height, [...before.masks, ...after.masks, ...closedBefore, ...closedAfter], size.width / before.width, size.height / before.height);
  let out = nativeImage.createFromBitmap(buf, size).resize({ width: Math.max(1, Math.round(before.width * wc.getZoomFactor())) });
  if (area) out = out.crop(area);
  require('./safe-browsing').assertPage(wc);
  return out;
}
const captures = new WeakMap();
function capture(wc, area) {
  const previous=captures.get(wc)||Promise.resolve();
  const work=previous.catch(()=>{}).then(()=>captureFrame(wc,area));captures.set(wc,work);
  work.finally(()=>{if(captures.get(wc)===work)captures.delete(wc);}).catch(()=>{});
  let timer;
  return Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Preview unavailable')),4000);})]).finally(()=>clearTimeout(timer));
}
module.exports = { WORLD, probe, source, inspect, capture, blacken };
if (require.main === module) {
  const assert = require('node:assert/strict');
  const b = Buffer.alloc(20 * 20 * 4, 255); blacken(b, 20, 20, [{ x: 5, y: 5, width: 4, height: 4 }]);
  assert.equal(b[(6 * 20 + 6) * 4], 24); assert.equal(b[0], 255);
  const classify = eval(require('./takeover').captureClassifierSource());
  for (const d of [{ type: 'password' }, { autocomplete: 'one-time-code' }, { names: ['Card number'] }, { names: ['Verification code'] }]) assert.ok(classify({ names: [], ...d }));
  new Function('return ' + source({ x: 1, y: 2 }));
  console.log('page-capture self-check ok');
}
