// Small inert DOM for production block handlers; native selection/layout are covered by the Electron suites.
'use strict';
module.exports = () => {
  let document;
  class Node {
    constructor(tag, text = '') { this.tagName = tag.toUpperCase(); this.nodeType = tag === '#text' ? 3 : 1; this.data = text; this.childNodes = []; this.attrs = {}; this.dataset = {}; this.style = {}; this.hidden = false; this.className = ''; }
    get children() { return this.childNodes.filter(n => n.nodeType !== 3); }
    get parentElement() { return this.parentNode; }
    get textContent() { return this.nodeType === 3 ? this.data : this.childNodes.map(n => n.textContent).join(''); }
    set textContent(s) { this.childNodes = []; if (this.nodeType === 3) this.data = String(s); else if (s) this.append(new Node('#text', String(s))); }
    get length() { return this.textContent.length; }
    get firstChild() { return this.childNodes[0]; } get lastChild() { return this.childNodes.at(-1); }
    get nextSibling() { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1]; }
    get classList() { return { add: c => this.className += ' ' + c, contains: c => this.className.split(' ').includes(c) }; }
    append(...ns) { for (let n of ns) { if (typeof n === 'string') n = new Node('#text', n); if (n.tagName === '#FRAGMENT') { this.append(...n.childNodes.slice()); continue; } n.remove(); this.childNodes.push(n); n.parentNode = this; } }
    replaceChildren(...ns) { for (const n of this.childNodes) n.parentNode = null; this.childNodes = []; this.append(...ns); }
    remove() { if (this.parentNode) this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1); this.parentNode = null; }
    replaceWith(...ns) { const p = this.parentNode, index = p.childNodes.indexOf(this); this.remove(); for (const n of ns) n.remove(); p.childNodes.splice(index, 0, ...ns); ns.forEach(n => n.parentNode = p); }
    after(n) { const p = this.parentNode, index = p.childNodes.indexOf(this); n.remove(); p.childNodes.splice(index + 1, 0, n); n.parentNode = p; }
    set innerHTML(_) { throw Error('No HTML insertion'); }
    setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] ?? (k === 'href' ? this.href : null) ?? null; } removeAttribute(k) { delete this.attrs[k]; }
    contains(n) { return n === this || this.childNodes.some(c => c.contains(n)); }
    matches(selector) {
      return selector.split(',').some(sel => { sel = sel.trim(); const attr = /^\[data-([\w-]+)(?:="([^"]*)")?\]$/.exec(sel); if (attr) { const key = attr[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()); return key in this.dataset && (attr[2] === undefined || String(this.dataset[key]) === attr[2]); } const attrs = [...sel.matchAll(/\[data-([\w]+)="([^"]*)"\]/g)]; if (attrs.length) return attrs.every(m => String(this.dataset[m[1]]) === m[2]); return sel.startsWith('.') ? this.className.split(' ').includes(sel.slice(1)) : sel.toUpperCase() === this.tagName; });
    }
    closest(s) { return this.matches(s) ? this : this.parentNode?.closest(s); }
    querySelectorAll(s) { return this.childNodes.flatMap(n => [...(n.matches(s) ? [n] : []), ...n.querySelectorAll(s)]); }
    querySelector(s) { return this.querySelectorAll(s)[0] || null; }
    addEventListener(k, fn) { this['on' + k] = fn; } removeEventListener(k) { delete this['on' + k]; }
    focus() { document.activeElement = this; } select() {} setCustomValidity() {} reportValidity() {} showModal() { this.open = true; } close() { this.open = false; this.onclose?.(); }
    cloneNode(deep) { const n = new Node(this.tagName.toLowerCase(), this.data); n.className = this.className; n.attrs = { ...this.attrs }; n.dataset = { ...this.dataset }; if (deep) n.append(...this.childNodes.map(c => c.cloneNode(true))); return n; }
  }
  const selection = { rangeCount: 0, setBaseAndExtent(a, ao, f, fo) { this.anchorNode = a; this.anchorOffset = ao; this.focusNode = f; this.focusOffset = fo; this.rangeCount = 1; }, removeAllRanges() { this.rangeCount = 0; }, addRange(r) { this.setBaseAndExtent(r.startNode || r.target, r.start || 0, r.endNode || r.target, r.end ?? r.target.childNodes.length); }, toString() { return this.getRangeAt(0).toString(); }, getRangeAt() { const r = document.createRange(); r.selectNodeContents(this.anchorNode.nodeType === 3 ? this.anchorNode.parentNode : this.anchorNode); r.setStart(this.anchorNode, this.anchorOffset); r.setEnd(this.focusNode, this.focusOffset); return r; } };
  const absolute = (parent, n, offset) => { let total = 0, found = false; const walk = p => { if (p === n) { total += p.nodeType === 3 ? offset : p.childNodes.slice(0, offset).reduce((sum, c) => sum + c.textContent.length, 0); found = true; return; } if (p.nodeType === 3) total += p.textContent.length; else for (const c of p.childNodes) { walk(c); if (found) break; } }; walk(parent); return total; };
  document = {
    createElement: tag => new Node(tag), createTextNode: text => new Node('#text', text), createDocumentFragment: () => new Node('#fragment'), addEventListener() {}, removeEventListener() {},
    createTreeWalker(n) { const nodes = []; const walk = p => { if (p.nodeType === 3) nodes.push(p); else p.childNodes.forEach(walk); }; walk(n); let i = 0; return { nextNode: () => nodes[i++] }; },
    createRange() { return { selectNodeContents(n) { this.target = n; this.start = 0; this.end = n.textContent.length; }, setEnd(n, offset) { this.endNode = n; this.end = absolute(this.target, n, offset); }, setStart(n, offset) { this.startNode = n; this.start = absolute(this.target, n, offset); }, toString() { return this.target.textContent.slice(this.start, this.end); }, cloneContents() { const f = new Node('#fragment'); f.append(new Node('#text', this.toString())); return f; } }; }
  };
  return { Node, document, window: { getSelection: () => selection, DotDocsBlocks: require('../pages/docs-blocks'), DotChatMarkdown: require('../pages/chat-markdown') } };
};
