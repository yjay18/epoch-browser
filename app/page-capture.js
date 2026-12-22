// Shared isolated-world probe and main-process pixel masks. No field values are read.
'use strict';
const WORLD = 1012;
const { describeField } = require('./credential-fields');
function probe(a, sensitive, desc) {
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  const masks = [], blocked = new Set();
  const rect = el => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; };
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
  const field = el => el.matches('input,textarea,select,[contenteditable]');
  const scan = root => { for (const el of root.querySelectorAll('*')) {
    // Only sensitive fields are painted over. Every control stays unpickable and its text unread. Frames are masked when
    // main found a sensitive field in any subframe (a.frames); plugin embeds cannot be inspected at all.
    const pay = field(el) && el.form && Array.from(el.form.elements).some(f => sensitive(desc(f)));
    // §180: Chromium's own PDF viewer (a PDF document's one embed) shows the PDF's pixels; any other plugin embed stays covered
    const pdfViewer = document.contentType === 'application/pdf' && el.matches('embed[type="application/pdf"]');
    const secret = sensitive(desc(el), !!pay) || /disc|circle|square/.test(getComputedStyle(el).webkitTextSecurity || '') || el.matches('object,embed') && !pdfViewer || a.frames === true && el.matches('iframe,frame');
    if (secret || field(el) || el.matches('iframe,frame')) blocked.add(el);
    if (secret && visible(el)) masks.push(rect(el));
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
const source = a => `(${probe})(${JSON.stringify(a || {})}, ${require('./takeover').captureClassifierSource()}, (${describeField}))`;
const inspect = (wc, a) => wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: source(a) }], true);
function blacken(buf, width, height, masks, sx = 1, sy = sx) {
  for (const r of masks) {
    const x0 = Math.max(0, Math.floor(r.x * sx) - 3), x1 = Math.min(width, Math.ceil((r.x + r.width) * sx) + 3);
    const y0 = Math.max(0, Math.floor(r.y * sy) - 3), y1 = Math.min(height, Math.ceil((r.y + r.height) * sy) + 3);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * width + x) * 4; buf[i] = buf[i + 1] = buf[i + 2] = 24; buf[i + 3] = 255; }
  }
  return buf;
}
// Closed shadow roots are invisible to the probe. Chromium's DOM search reaches every shadow root of this page's
// documents in about a millisecond (serializing the whole DOM cost ~130 ms of main-process CPU per call); a
// debugger-only isolated world then reads each hit, out of the page's reach. A sensitive closed field in a frame
// document, or a hit that cannot be read, masks every frame.
const FIELDS = `function (...rest) { return [this, ...rest].map(n => { if (n.nodeType !== 1) return null; let closed = false; // text hits too
  for (let r = n.getRootNode(); r.nodeType === 11 && r.host; r = r.host.getRootNode()) if (r.mode === 'closed') closed = true;
  const b = n.getBoundingClientRect();
  return { closed, top: n.ownerDocument === document, painted: n.getClientRects().length > 0, rect: { x: b.x, y: b.y, width: b.width, height: b.height },
    desc: (${describeField})(n) }; }); }`;
// Ghost previews and agent reads share one DOM domain and object group per page.
const domJobs = new WeakMap();
function withDom(wc, work) {
  const job = (domJobs.get(wc) || Promise.resolve()).then(work);
  domJobs.set(wc, job.catch(() => {}));
  return job;
}
function closedMasks(wc, filledOnly = false) {
  return withDom(wc, () => readClosedMasks(wc, filledOnly));
}
async function readClosedMasks(wc, filledOnly) {
  const sensitive = eval(require('./takeover').captureClassifierSource()), send = (m, p) => wc.debugger.sendCommand(m, p);
  const out = { masks: [], frames: false }, objectGroup = filledOnly ? 'epoch-field-check' : 'epoch-capture';
  // Stays attached for the page's life: attaching and detaching several times a second raced other debugger clients.
  if (!wc.debugger.isAttached()) wc.debugger.attach();
  try {
    await send('DOM.enable');
    await send('DOM.getDocument', { depth: 0 });
    const ids = new Set();
    for (const query of ['<input', '<textarea', ...(filledOnly ? ['<select'] : []), 'contenteditable']) {
      const { searchId, resultCount } = await send('DOM.performSearch', { query });
      if (resultCount) for (const id of (await send('DOM.getSearchResults', { searchId, fromIndex: 0, toIndex: resultCount })).nodeIds) ids.add(id);
      await send('DOM.discardSearchResults', { searchId });
    }
    if (!ids.size) return out;
    const { frameTree } = await send('Page.getFrameTree');
    const { executionContextId } = await send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'epoch-capture' });
    const objects = [];
    for (const nodeId of ids) {
      // A field of another origin's frame in this process (a google.com frame on flow.google.com) resolves with no handle.
      const id = await send('DOM.resolveNode', { nodeId, executionContextId, objectGroup }).then(r => r.object?.objectId, () => null);
      if (id) objects.push(id); else out.frames = true;
    }
    if (!objects.length) return out;
    const fields = filledOnly ? `function (...rest) {
      const classify = ${require('./takeover').captureClassifierSource()}, describe = ${describeField};
      return [this, ...rest].some(n => n.nodeType === 1 && n.matches('input,textarea,select,[contenteditable]') &&
        (n.value || n.isContentEditable && n.textContent) &&
        (classify(describe(n)) || /disc|circle|square/.test(getComputedStyle(n).webkitTextSecurity)));
    }` : FIELDS;
    const { result, exceptionDetails } = await send('Runtime.callFunctionOn', { objectId: objects[0], arguments: objects.slice(1).map(objectId => ({ objectId })), functionDeclaration: fields, returnByValue: true });
    if (filledOnly) {
      if (exceptionDetails || typeof result?.value !== 'boolean') throw Error('Developer tools could not check this page.');
      return { ...out, filled: result.value };
    }
    if (exceptionDetails || !Array.isArray(result?.value)) throw Error('Cannot mask a closed field: ' + (exceptionDetails?.exception?.description || exceptionDetails?.text || 'no answer'));
    for (const f of result.value) if (f?.closed && f.painted && sensitive(f.desc)) { if (f.top) out.masks.push(f.rect); else out.frames = true; }
    return out;
  } finally {
    if (!wc.isDestroyed() && wc.debugger.isAttached()) { send('Runtime.releaseObjectGroup', { objectGroup }).catch(() => {}); send('DOM.disable').catch(() => {}); } // no DOM event stream between captures
  }
}
// WebFrameMain executes in the page's main world, where field enumeration can be forged.
// Until subframes have an independently verified isolated probe, mask their entire viewport.
async function framesSensitive(wc) {
  return wc.mainFrame.framesInSubtree.some(f => f !== wc.mainFrame && !f.detached);
}
async function scan(wc) {
  const closed = await closedMasks(wc), top = await inspect(wc, { frames: closed.frames || await framesSensitive(wc) });
  return { ...top, masks: [...top.masks, ...closed.masks] };
}
const attestations = new WeakMap();
async function captureFrame(wc, area, check) {
  check(); // A request may have been cancelled or expired in the per-page queue.
  const documents = require('./page-document'), document = documents.snapshot(wc), url = wc.getURL();
  if (!/^https?:/.test(url)) throw Error('Open a web page first');
  require('./safe-browsing').assertPage(wc);
  const before = await scan(wc);
  let raw;
  for (let i = 0; ; i++) { // just after a load or a resize there is no frame yet (UnknownVizError)
    check();
    try { raw = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true }); break; }
    catch (e) { if (i >= 5 || wc.isDestroyed()) throw e; await new Promise(r => setTimeout(r, 150)); }
  }
  check();
  const after = await scan(wc);
  check();
  if(JSON.stringify(before.masks)!==JSON.stringify(after.masks))throw Error('Fields moved · try again');
  if (raw.isEmpty() && documents.current(wc, document)) throw Error('No painted frame. Use read_page for text, or switch to this tab first.');
  if (!documents.current(wc, document) || before.width !== after.width || before.height !== after.height || raw.isEmpty()) throw Error('Page changed · select again');
  const { nativeImage } = require('electron'), size = raw.getSize(), buf = raw.toBitmap(); // the display's own pixels; a detour through PNG cost 250 ms of the main thread
  if (buf.length !== size.width * size.height * 4 || !before.width || !before.height) throw Error('Preview unavailable');
  blacken(buf, size.width, size.height, before.masks, size.width / before.width, size.height / before.height);
  let out = nativeImage.createFromBitmap(buf, size).resize({ width: Math.max(1, Math.round(before.width * wc.getZoomFactor())) });
  if (area) out = out.crop(area);
  require('./safe-browsing').assertPage(wc);
  attestations.set(out, { wc, url: wc.getURL(), document, masks: before.masks, width: before.width, height: before.height, zoom: wc.getZoomFactor(), area });
  return out;
}
const captures = new WeakMap();
function capture(wc, area, signal) {
  // Under Rosetta the first DOM scan after a subframe changes can itself exceed
  // four seconds. Keep both scans and a finite deadline, including time queued.
  const ms = process.platform === 'darwin' && require('electron').app?.runningUnderARM64Translation ? 10000 : 4000;
  const timeout = () => Error('Preview took too long · try again');
  let expired = false, timer, cancel;
  const check = () => {
    signal?.throwIfAborted();
    if (expired) throw timeout();
  };
  const previous = captures.get(wc) || Promise.resolve();
  const work = previous.catch(() => {}).then(() => captureFrame(wc, area, check));
  captures.set(wc, work);
  work.finally(() => { if (captures.get(wc) === work) captures.delete(wc); }).catch(() => {});
  const stop = new Promise((_, reject) => {
    timer = setTimeout(() => { expired = true; reject(timeout()); }, ms);
    if (signal) {
      cancel = () => reject(signal.reason);
      if (signal.aborted) cancel();
      else signal.addEventListener('abort', cancel, { once: true });
    }
  });
  return Promise.race([work, stop]).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  });
}
module.exports = { attestation: image => attestations.get(image), scan, WORLD, probe, source, inspect, capture, blacken, withDom, closedMasks, framesSensitive };
if (require.main === module) {
  const assert = require('node:assert/strict');
  const b = Buffer.alloc(20 * 20 * 4, 255); blacken(b, 20, 20, [{ x: 5, y: 5, width: 4, height: 4 }]);
  assert.equal(b[(6 * 20 + 6) * 4], 24); assert.equal(b[0], 255);
  const classify = eval(require('./takeover').captureClassifierSource());
  for (const d of [{ type: 'password' }, { autocomplete: 'one-time-code' }, { names: ['Card number'] }, { names: ['Verification code'] }]) assert.ok(classify({ names: [], ...d }));
  new Function('return ' + source({ x: 1, y: 2 }));
  console.log('page-capture self-check ok');
}
