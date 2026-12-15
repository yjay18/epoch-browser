// Isolated world 1009, beside Reader's closed root. No website bridge, attributes, control values or HTML sinks.
'use strict';
function readAloudPage(op, arg = {}) {
  let s = window.__epochReadAloud;
  if (op === 'extract') {
    s?.stop();
    const root = window.__epochReading?.readAloudRoot?.() || document.querySelector('article,main,[role="main"]') || document.body;
    const blocked = 'input,textarea,select,option,button,form,[contenteditable]:not([contenteditable="false"]),script,style,noscript,template,iframe,frame,object,embed,svg,canvas,nav,header,footer,[hidden],[aria-hidden="true"],[autocomplete],[data-epoch-read-control]';
    const safe = e => {
      for (let p = e; p; p = p.parentElement) {
        const style = getComputedStyle(p);
        if (p.matches(blocked) || p.isContentEditable || style.display === 'none' || /hidden|collapse/.test(style.visibility) || Number(style.opacity) === 0
          || /disc|circle|square/.test(style.webkitTextSecurity || '') || /password|one.?time|\botp\b|credit.?card|card.?num|\bcvv\b|\bcvc\b/i.test([p.id, p.getAttribute('name'), p.getAttribute('aria-label')].join(' '))) return false;
      }
      return !!e?.getClientRects().length;
    };
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes = [], paragraphs = [];
    let text = '', n, count = 0, prior;
    while ((n = walk.nextNode()) && count++ < 50000 && text.length < 200000) {
      if (!n.textContent.trim() || !safe(n.parentElement) || /(?:\d[ -]?){13,19}/.test(n.textContent)) continue;
      const paragraph = n.parentElement.closest('p,li,blockquote,h1,h2,h3,h4,section,div') || n.parentElement;
      if (prior && prior !== paragraph) text += '\n\n';
      if (prior !== paragraph) paragraphs.push({ start: text.length, element: paragraph });
      prior = paragraph;
      const value = n.textContent.slice(0, 200000 - text.length), start = text.length;
      text += value; nodes.push({ node: n, start, end: text.length, value });
    }
    let start = paragraphs.find(p => { const r = p.element.getBoundingClientRect(); return p.element.matches('p,li,blockquote') && r.bottom > 0 && r.top < innerHeight; })?.start || 0;
    // A selection is mapped only to nodes already admitted by the safe walker.
    const selection = root.getSelection?.() || window.getSelection();
    if (selection && !selection.isCollapsed) {
      const range = selection.getRangeAt(0), at = nodes.find(p => p.node === range.startContainer);
      if (at) start = at.start + Math.max(0, Math.min(at.value.length, range.startOffset));
    }
    let jump = null, style, highlightHost, highlightRoot, activeRange;
    // Custom Highlights preserve sentence ranges; line plates supply rounded ends without changing page nodes.
    const drawHighlight = () => {
      if (!activeRange) return;
      if (!highlightHost) {
        highlightHost = document.createElement('div'); highlightHost.setAttribute('aria-hidden','true');
        highlightHost.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;contain:strict';
        highlightRoot = highlightHost.attachShadow({mode:'closed'}); document.documentElement.append(highlightHost);
      }
      highlightRoot.replaceChildren(...Array.from(activeRange.getClientRects(), r => {
        const plate = document.createElement('span');
        plate.style.cssText = `position:absolute;left:${r.x-2}px;top:${r.y}px;width:${r.width}px;height:${r.height}px;padding:0 2px;border-radius:3px;box-decoration-break:clone;background:#ff6a2b44;pointer-events:none`;
        return plate;
      }));
    };
    window.addEventListener('scroll',drawHighlight,true); window.addEventListener('resize',drawHighlight);
    const clicked = e => { if (!e.isTrusted) return; const p = paragraphs.find(p => p.element === e.target || p.element.contains(e.target)); if (p) jump = p.start; };
    root.addEventListener('click', clicked, true);
    s = window.__epochReadAloud = { text, nodes,
      highlight(a, b) {
        const from = nodes.find(p => a >= p.start && a < p.end), to = nodes.find(p => b > p.start && b <= p.end);
        if (!from || !to || !from.node.isConnected || !to.node.isConnected || from.node.textContent !== from.value || to.node.textContent !== to.value || !safe(from.node.parentElement) || !safe(to.node.parentElement)) return false;
        const range = document.createRange(); range.setStart(from.node, a - from.start); range.setEnd(to.node, b - to.start);
        if (typeof Highlight !== 'undefined' && CSS.highlights) {
          if (!style) { style = new CSSStyleSheet(); style.replaceSync('::highlight(epoch-read-aloud){background:transparent;color:inherit}'); if (root.getRootNode() instanceof ShadowRoot) root.getRootNode().adoptedStyleSheets = [...root.getRootNode().adoptedStyleSheets, style]; else document.adoptedStyleSheets = [...document.adoptedStyleSheets, style]; }
          CSS.highlights.set('epoch-read-aloud', new Highlight(range));
          activeRange = range; drawHighlight();
        }
        const e = from.node.parentElement, r = e.getBoundingClientRect();
        if (r.top < 0 || r.bottom > innerHeight) e.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        return true;
      },
      poll() { const value = jump; jump = null; return value; },
      stop() { activeRange = null; highlightHost?.remove(); window.removeEventListener('scroll',drawHighlight,true); window.removeEventListener('resize',drawHighlight); root.removeEventListener('click', clicked, true); CSS.highlights?.delete('epoch-read-aloud'); if (style) { document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== style); if (root.getRootNode() instanceof ShadowRoot) root.getRootNode().adoptedStyleSheets = root.getRootNode().adoptedStyleSheets.filter(s => s !== style); } nodes.length = 0; text = ''; }
    };
    return { text, start, title: document.title.slice(0, 200) };
  }
  if (op === 'highlight') return s?.highlight(arg.start, arg.end) || false;
  if (op === 'poll') return s?.poll() ?? null;
  if (op === 'stop') { s?.stop(); delete window.__epochReadAloud; return true; }
}
module.exports = { readAloudPage };
