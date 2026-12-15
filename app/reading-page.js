// Self-contained owner reading runtime, injected only into world 1009. No page-world bridge or IPC.
'use strict';
function readingPage(op, arg = {}) {
  let state = window.__epochReading;
  if (!state) {
    const blocked = 'input,textarea,select,option,[contenteditable]:not([contenteditable="false"]),pre,code,script,style,noscript,template,iframe,object,embed,svg,canvas,[autocomplete^="cc-"],[data-epoch-reader]';
    const records = new Map(), nodes = new WeakMap(), roots = new Set();
    let seq = 0, active = false, observer, intersection, overlay, scroll, bodyInert, savedArticle, readerRoot, readAloudRequested = false;
    const excluded = e => !e || !!e.closest(blocked) || e.isContentEditable || /password|cc.?num|card.?num|credit.?card|\bcvv\b|\bcvc\b/i.test([e.id, e.getAttribute('name'), e.getAttribute('autocomplete')].join(' '));
    const visible = e => { const s = getComputedStyle(e); return e.getClientRects().length && s.visibility !== 'hidden' && s.display !== 'none'; };
    const viewport = e => { const r = e.getBoundingClientRect(); return r.bottom >= 0 && r.right >= 0 && r.top < innerHeight && r.left < innerWidth; };
    const value = r => r.attr ? r.node.getAttribute(r.attr) : r.node.nodeValue;
    const element = r => r.attr ? r.node : r.node.parentElement;
    const safe = r => r.node.isConnected && !excluded(element(r));
    const card = s => /(?:\d[ -]?){13,19}/.test(s);
    function remember(node, attr) {
      const e = attr ? node : node.parentElement, text = attr ? node.getAttribute(attr) : node.nodeValue;
      if (excluded(e) || !visible(e) || !text?.trim() || text.length > 4000 || card(text)) return;
      let slots = nodes.get(node); if (!slots) nodes.set(node, slots = new Map());
      let r = slots.get(attr);
      if (!r) {
        if (records.size >= 12000) return;
        r = { id: String(++seq), node, attr, original: text, applied: null, pending: false }; slots.set(attr, r); records.set(r.id, r);
        intersection?.observe(e);
      } else if (text !== r.applied && (r.applied !== null || text !== r.original)) { r.original = text; r.applied = null; r.pending = false; }
      if (!records.has(r.id) && records.size < 12000) records.set(r.id, r);
    }
    function scan(root) {
      if (root.nodeType === 3) { remember(root, ''); return; }
      if (root.nodeType !== 1 || excluded(root)) return;
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      let n = root, count = 0;
      do {
        if (n.nodeType === 3) remember(n, '');
        else if (!excluded(n)) for (const attr of ['title', 'alt', 'placeholder', 'aria-label']) if (n.hasAttribute(attr)) remember(n, attr);
      } while ((n = walk.nextNode()) && ++count < 30000);
    }
    const dissolves = new Set();
    let highlight, sheet, restyled = false;
    function swap(r, text, stagger = 0) {
      const write = () => { if (r.attr) r.node.setAttribute(r.attr, text); else r.node.nodeValue = text; };
      if (value(r) === text) return;
      if (restyled || r.attr || !safe(r) || !viewport(element(r)) || typeof Highlight === 'undefined' ||
          typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches ||
          r.node.length > 300 || text.length > 300 || dissolves.size >= 24) { write(); return; }
      let host, range, job;
      const finish = () => { host?.remove(); if (range) highlight?.delete(range); dissolves.delete(job); };
      try {
        const e = element(r), style = getComputedStyle(e);
        // Rotated, vertical, clipped and editable text keeps its own rendering.
        for (let a = e; a; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (cs.transform !== 'none' || cs.writingMode !== 'horizontal-tb' || cs.direction !== 'ltr' ||
              cs.opacity !== '1' || cs.filter !== 'none' || cs.overflow !== 'visible') { write(); return; }
        }
        range = document.createRange(); range.selectNodeContents(r.node);
        const oldRect = range.getBoundingClientRect();
        if (!oldRect.width || !oldRect.height || oldRect.width * oldRect.height > 400000) { write(); return; }
        // Rasterise the glyphs at their actual character rects, then sample their ink as tiny dots.
        const raster = () => {
          const bounds = range.getBoundingClientRect(), c = document.createElement('canvas');
          c.width = Math.ceil(bounds.width + 24); c.height = Math.ceil(bounds.height + 24);
          if (c.width * c.height > 400000) throw new Error('large text');
          const g = c.getContext('2d'); g.font = style.font; g.fillStyle = style.color;
          for (let i = 0; i < r.node.length; i++) {
            const ch = r.node.nodeValue[i]; if (/\s/.test(ch)) continue;
            range.setStart(r.node, i); range.setEnd(r.node, i + 1);
            const rects = range.getClientRects(); if (rects.length !== 1) throw new Error('complex text');
            const box = rects[0], m = g.measureText(ch);
            g.fillText(ch, box.left - bounds.left + 12, box.top - bounds.top + 12 +
              (box.height + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
          }
          range.selectNodeContents(r.node);
          const ink = g.getImageData(0, 0, c.width, c.height).data, dots = [];
          for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) {
            if (ink[(y * c.width + x) * 4 + 3] > 48) dots.push([x + bounds.left - 12, y + bounds.top - 12]);
          }
          return { bounds, dots };
        };
        const old = raster(); write(); range.selectNodeContents(r.node); const next = raster();
        const left = Math.min(old.bounds.left, next.bounds.left) - 28, top = Math.min(old.bounds.top, next.bounds.top) - 28;
        const width = Math.ceil(Math.max(old.bounds.right, next.bounds.right) - left + 28);
        const height = Math.ceil(Math.max(old.bounds.bottom, next.bounds.bottom) - top + 28);
        if (width * height > 600000) throw new Error('large overlay');
        if (!highlight) {
          highlight = new Highlight(); sheet = new CSSStyleSheet();
          sheet.replaceSync('::highlight(epoch-translate){color:transparent!important;text-shadow:none!important}');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]; CSS.highlights.set('epoch-translate', highlight);
        }
        host = document.createElement('div'); host.dataset.epochDissolve = ''; host.setAttribute('aria-hidden', 'true');
        for (const [k, v] of Object.entries({ all: 'initial', display: 'block', position: 'fixed', left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px', pointerEvents: 'none', zIndex: '2147483646', contain: 'strict' }))
          host.style.setProperty(k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), v, 'important');
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        host.attachShadow({ mode: 'closed' }).append(canvas); document.documentElement.append(host);
        highlight.add(range); const g = canvas.getContext('2d'), began = performance.now() + Math.min(stagger, 100);
        const source = r.node.nodeValue, sx = scrollX, sy = scrollY;
        job = finish; dissolves.add(job);
        function frame(now) {
          if (!dissolves.has(job)) return;
          if (!safe(r) || r.node.nodeValue !== source || scrollX !== sx || scrollY !== sy ||
              Math.abs(range.getBoundingClientRect().top - next.bounds.top) > 1 || Math.abs(range.getBoundingClientRect().left - next.bounds.left) > 1 ||
              matchMedia('(prefers-reduced-motion: reduce)').matches) return finish();
          const t = Math.max(0, (now - began) / 480);
          if (t >= 1) return finish();
          g.clearRect(0, 0, width, height); g.fillStyle = style.color;
          const draw = (dots, progress, incoming) => {
            g.globalAlpha = incoming ? progress : 1 - progress;
            for (let i = 0; i < dots.length; i++) {
              const [x, y] = dots[i], drift = incoming ? 1 - progress : progress;
              const angle = i * 2.39996, distance = drift * (6 + i % 17);
              g.beginPath(); g.arc(x - left + Math.cos(angle) * distance, y - top + Math.sin(angle) * distance, .8, 0, Math.PI * 2); g.fill();
            }
          };
          if (t < .52) draw(old.dots, Math.min(1, t / .52), false);
          if (t > .3) draw(next.dots, Math.min(1, (t - .3) / .7), true);
          requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame); setTimeout(finish, 600);
      } catch { finish(); write(); }
    }
    function restyle(enabled) {
      restyled = enabled;
      for (const finish of [...dissolves]) finish();
    }
    function stop() {
      for (const finish of [...dissolves]) finish();
      active = false; observer?.disconnect(); intersection?.disconnect(); roots.clear();
      for (const r of records.values()) {
        if (r.applied !== null && r.node.isConnected && value(r) === r.applied) {
          swap(r, r.original, Number(r.id) % 6 * 16);
        }
        r.applied = null; r.pending = false;
      }
    }
    function start() {
      if (overlay) return false;
      stop(); active = true;
      intersection = new IntersectionObserver(entries => { for (const e of entries) if (e.isIntersecting) roots.add(e.target); });
      observer = new MutationObserver(changes => {
        for (const c of changes) {
          roots.add(c.target);
          for (const n of c.addedNodes || []) roots.add(n);
          if (roots.size > 1000) { roots.clear(); roots.add(document.body); break; }
        }
      });
      scan(document.body);
      observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['title', 'alt', 'placeholder', 'aria-label'] });
      return true;
    }
    function batch() {
      if (!active) return [];
      for (const root of roots) if (root.isConnected) scan(root);
      roots.clear();
      const out = []; let length = 0;
      for (const [id, r] of records) {
        if (!r.node.isConnected) { records.delete(id); continue; }
        if (!safe(r) || !visible(element(r)) || !viewport(element(r)) || r.pending || r.applied !== null) continue;
        const text = value(r);
        if (text !== r.original || card(text)) continue;
        if (length + text.length > 6000 && out.length) break;
        r.pending = true; out.push({ id, text }); length += text.length;
        if (out.length >= 24) break;
      }
      return out;
    }
    function apply(items) {
      if (!active) return;
      for (const item of items) {
        const r = records.get(item.id);
        if (!r || !safe(r) || value(r) !== r.original || typeof item.text !== 'string') continue;
        const text = r.original.match(/^\s*/)[0] + item.text.trim() + r.original.match(/\s*$/)[0];
        swap(r, text, Number(r.id) % 6 * 16);
        r.applied = text; r.pending = false;
      }
    }
    function article() {
      const candidates = [...document.querySelectorAll('article,main,[role="main"],section,div')].slice(0, 2000);
      let best, score = 0;
      for (const e of candidates) {
        if (!visible(e) || e.closest('nav,aside,footer,header,form')) continue;
        const paragraphs = [...e.querySelectorAll('p')].filter(p => !excluded(p) && visible(p));
        const length = paragraphs.reduce((n, p) => n + (p.textContent || '').trim().length, 0);
        const links = [...e.querySelectorAll('a')].reduce((n, a) => n + a.textContent.length, 0);
        const s = length - links * 2 + (e.matches('article') ? 180 : 0);
        if (length >= 350 && s > score) { best = e; score = s; }
      }
      if (!best) return null;
      const heading = best.querySelector('h1') || document.querySelector('h1'), author = best.querySelector('[rel="author"],.byline,[itemprop="author"]');
      const allowed = new Set('P H1 H2 H3 H4 H5 H6 BLOCKQUOTE UL OL LI PRE CODE EM STRONG B I BR HR FIGURE FIGCAPTION IMG A TABLE THEAD TBODY TR TH TD'.split(' '));
      let count = 0;
      function copy(n) {
        if (++count > 30000 || n === heading || n === author) return [];
        if (n.nodeType === 3) return [{ text: n.nodeValue }];
        if (n.nodeType !== 1 || n.matches('input,textarea,select,button,script,style,noscript,iframe,object,embed,nav,aside,footer,form,[contenteditable]') || !visible(n)) return [];
        if (n.tagName === 'IMG') {
          try { const u = new URL(n.currentSrc || n.src, location.href); if (!/^https?:$/.test(u.protocol) && u.protocol !== 'data:') return []; return [{ tag: 'IMG', src: u.href, alt: n.alt || '' }]; } catch { return []; }
        }
        const children = [...n.childNodes].flatMap(copy);
        // Reader links are text: it cannot navigate, run scripts or fetch another document.
        return allowed.has(n.tagName) ? [{ tag: n.tagName, children }] : children;
      }
      return { title: heading?.textContent?.trim().slice(0, 500) || document.title,
        byline: (author?.textContent || document.querySelector('meta[name="author"]')?.content || '').trim().slice(0, 300), content: [...best.childNodes].flatMap(copy) };
    }
    state = window.__epochReading = { article, start, stop, batch, apply, restyle,
      snapshot() {
        const a = overlay ? savedArticle : article(); if (!a) return null;
        let text = '', count = 0;
        const walk = nodes => { for (const n of nodes) {
          if (++count > 30000 || text.length > 262144) return;
          if (n.text !== undefined) { if (!card(n.text)) text += n.text; }
          else if (n.tag !== 'IMG') { walk(n.children || []); if (/^(P|H[1-6]|LI|PRE|BLOCKQUOTE|TR|BR|HR)$/.test(n.tag)) text += '\n\n'; }
        } };
        walk(a.content);
        return { title: a.title, text: (a.byline ? a.byline + '\n\n' : '') + text.trim() };
      },
      language() {
        const declared = document.documentElement.lang.trim();
        const sample = [...document.querySelectorAll('p')].filter(e => !excluded(e) && visible(e)).slice(0, 12).map(e => e.textContent).join(' ').slice(0, 4000);
        return { declared, sample };
      },
      reader(arg) {
        if (overlay) { overlay.remove(); overlay = null; document.body.inert = bodyInert; window.scrollTo(scroll.x, scroll.y); return false; }
        const a = article(); if (!a) return false; savedArticle = a;
        stop(); scroll = { x: scrollX, y: scrollY };
        overlay = document.createElement('div'); overlay.dataset.epochReader = ''; overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-label', 'Reader mode'); overlay.setAttribute('aria-modal', 'true'); overlay.tabIndex = -1;
        for (const [key, value] of Object.entries({ all: 'initial', position: 'fixed', inset: '0', width: '100%', height: '100%', border: '0', zIndex: '2147483647', background: arg.background, overflow: 'auto' })) overlay.style.setProperty(key.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), value, 'important');
        const shadow = overlay.attachShadow({ mode: 'closed' }), main = document.createElement('main');
        // Constructed styles and binary fonts work on CSP-restricted pages without relaxing their policy.
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(`:host{display:block!important}main{box-sizing:border-box;max-width:${arg.width}px;margin:64px auto;padding:0 32px 80px;color:${arg.foreground};font:${arg.size}px/1.75 "Epoch Reader Geist",sans-serif}h1{font-size:2em;line-height:1.2}h2,h3{line-height:1.35}img{max-width:100%;height:auto}pre{overflow:auto;padding:16px;background:${arg.code}}code,pre{font-family:"Epoch Reader Mono",monospace}blockquote{border-left:2px solid;padding-left:20px}table{border-collapse:collapse}td,th{padding:8px;border:1px solid}a{color:inherit}`);
        shadow.adoptedStyleSheets = [sheet];
        const title = document.createElement('h1'), byline = document.createElement('p');
        title.textContent = a.title; byline.textContent = a.byline; main.append(title, byline);
        const add = (nodes, into) => {
          for (const n of nodes) {
            if (n.text !== undefined) { into.append(document.createTextNode(n.text)); continue; }
            const e = document.createElement(n.tag);
            if (n.tag === 'IMG') { e.src = n.src; e.alt = n.alt; e.referrerPolicy = 'no-referrer'; }
            else add(n.children, e);
            into.append(e);
          }
        };
        add(a.content, main); readerRoot = main;
        const aloud = document.createElement('button'); aloud.textContent = 'Read aloud'; aloud.dataset.epochReadControl = ''; aloud.type = 'button';
        aloud.addEventListener('click', e => { if (e.isTrusted) readAloudRequested = true; });
        const toolbar = document.createElement('nav'); toolbar.append(aloud); shadow.append(toolbar, main);
        const controls = new CSSStyleSheet(); controls.replaceSync('nav{position:fixed;right:24px;top:16px}button{font:14px "Epoch Reader Geist",sans-serif;color:inherit;background:transparent;border:1px solid #8886;border-radius:12px;padding:8px 14px;cursor:pointer;transition:background var(--t-quick,120ms) var(--ease-std,ease)}button:hover{background:#ff6a2b22}button:focus-visible{outline:2px solid #ff6a2b}@media(prefers-reduced-motion:reduce){button{transition:none}}'); shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, controls];
        for (const [name, bytes] of [['Epoch Reader Geist', arg.sans], ['Epoch Reader Mono', arg.mono]]) {
          const font = new FontFace(name, Uint8Array.from(atob(bytes), c => c.charCodeAt(0)), { weight: '100 900' });
          font.load().then(f => document.fonts.add(f)).catch(() => {});
        }
        bodyInert = document.body.inert; document.body.inert = true;
        document.documentElement.append(overlay); overlay.focus(); return true;
      },
      readAloudRoot: () => overlay ? readerRoot : null,
      takeReadAloudRequest: () => { const requested = readAloudRequested; readAloudRequested = false; return requested; },
      readerOn: () => !!overlay
    };
  }
  if (op === 'restyle') return state.restyle(arg.enabled === true);
  if (op === 'probe') return { readable: !!state.article(), ...state.language(), reader: state.readerOn() };
  if (op === 'snapshot') return state.snapshot();
  if (op === 'reader') return state.reader(arg);
  if (op === 'start') return state.start();
  if (op === 'stop') return state.stop();
  if (op === 'batch') return state.batch();
  if (op === 'apply') return state.apply(arg);
}
module.exports = { readingPage };
