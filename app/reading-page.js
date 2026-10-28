// Self-contained owner reading runtime, injected only into world 1009. No page-world bridge or IPC.
'use strict';
function readingPage(op, arg = {}) {
  let state = window.__dotReading;
  if (!state) {
    const blocked = 'input,textarea,select,option,[contenteditable]:not([contenteditable="false"]),pre,code,script,style,noscript,template,iframe,object,embed,svg,canvas,[autocomplete^="cc-"],[data-dot-reader]';
    const records = new Map(), nodes = new WeakMap(), roots = new Set();
    let seq = 0, active = false, observer, intersection, overlay, scroll, bodyInert;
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
    function stop() {
      active = false; observer?.disconnect(); intersection?.disconnect(); roots.clear();
      for (const r of records.values()) {
        if (r.applied !== null && r.node.isConnected && value(r) === r.applied) {
          if (r.attr) r.node.setAttribute(r.attr, r.original); else r.node.nodeValue = r.original;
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
        if (r.attr) r.node.setAttribute(r.attr, text); else r.node.nodeValue = text;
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
    state = window.__dotReading = { article, start, stop, batch, apply,
      language() {
        const declared = document.documentElement.lang.trim();
        const sample = [...document.querySelectorAll('p')].filter(e => !excluded(e) && visible(e)).slice(0, 12).map(e => e.textContent).join(' ').slice(0, 4000);
        return { declared, sample };
      },
      reader(arg) {
        if (overlay) { overlay.remove(); overlay = null; document.body.inert = bodyInert; window.scrollTo(scroll.x, scroll.y); return false; }
        const a = article(); if (!a) return false;
        stop(); scroll = { x: scrollX, y: scrollY };
        overlay = document.createElement('div'); overlay.dataset.dotReader = ''; overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-label', 'Reader mode'); overlay.setAttribute('aria-modal', 'true'); overlay.tabIndex = -1;
        for (const [key, value] of Object.entries({ all: 'initial', position: 'fixed', inset: '0', width: '100%', height: '100%', border: '0', zIndex: '2147483647', background: arg.background, overflow: 'auto' })) overlay.style.setProperty(key.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), value, 'important');
        const shadow = overlay.attachShadow({ mode: 'closed' }), main = document.createElement('main');
        // Constructed styles and binary fonts work on CSP-restricted pages without relaxing their policy.
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(`:host{display:block!important}main{box-sizing:border-box;max-width:${arg.width}px;margin:64px auto;padding:0 32px 80px;color:${arg.foreground};font:${arg.size}px/1.75 "Dot Reader Geist",sans-serif}h1{font-size:2em;line-height:1.2}h2,h3{line-height:1.35}img{max-width:100%;height:auto}pre{overflow:auto;padding:16px;background:${arg.code}}code,pre{font-family:"Dot Reader Mono",monospace}blockquote{border-left:2px solid;padding-left:20px}table{border-collapse:collapse}td,th{padding:8px;border:1px solid}a{color:inherit}`);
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
        add(a.content, main); shadow.append(main);
        for (const [name, bytes] of [['Dot Reader Geist', arg.sans], ['Dot Reader Mono', arg.mono]]) {
          const font = new FontFace(name, Uint8Array.from(atob(bytes), c => c.charCodeAt(0)), { weight: '100 900' });
          font.load().then(f => document.fonts.add(f)).catch(() => {});
        }
        bodyInert = document.body.inert; document.body.inert = true;
        document.documentElement.append(overlay); overlay.focus(); return true;
      },
      readerOn: () => !!overlay
    };
  }
  if (op === 'probe') return { readable: !!state.article(), ...state.language(), reader: state.readerOn() };
  if (op === 'reader') return state.reader(arg);
  if (op === 'start') return state.start();
  if (op === 'stop') return state.stop();
  if (op === 'batch') return state.batch();
  if (op === 'apply') return state.apply(arg);
}
module.exports = { readingPage };
