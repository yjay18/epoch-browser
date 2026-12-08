// Minimal Settings document fixture for the page controllers.
const fs = require('node:fs'),
  path = require('node:path');
module.exports = function fixture() {
  function element(tag = 'div') {
    return {
      tag,
      children: [],
      dataset: {},
      style: {
        setProperty(key, value) {
          this[key] = value;
        }
      },
      attributes: {},
      hidden: false,
      value: '',
      textContent: '',
      listeners: {},
      get options() {
        return this.children;
      },
      get lastChild() {
        return this.children.at(-1);
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
      prepend(node) {
        this.children.unshift(node);
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
      setAttribute(k, v) {
        this.attributes[k] = v;
      },
      removeAttribute(k) {
        delete this.attributes[k];
      },
      toggleAttribute(k, on) {
        if (on) this.setAttribute(k, '');
        else this.removeAttribute(k);
      },
      querySelectorAll(selector) {
        return selector.startsWith('.grid >') ? this.units || [] : [];
      },
      querySelector(selector) {
        return this.children.find((n) => '.' + n.className === selector) || this.heading;
      },
      getClientRects() {
        return [1];
      },
      closest() {
        return null;
      },
      contains() {
        return false;
      },
      matches(selector) {
        return this.selector === selector;
      },
      scrollIntoView() {
        this.scrolled = true;
      },
      focus() {
        this.focused = true;
      },
      addEventListener(name, fn) {
        this.listeners[name] = fn;
      },
      dispatchEvent(e) {
        this.listeners[e.type]?.(e);
        this['on' + e.type]?.(e);
      }
    };
  }
  const html = fs.readFileSync(path.join(__dirname, '../pages/settings.html'), 'utf8');
  const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, element()]));
  const groups = [...html.matchAll(/<section id="(s-[^"]+)"/g)].map(([, id]) => {
    const g = nodes.get(id);
    g.id = id;
    g.textContent = id.slice(2);
    g.heading = element();
    g.heading.textContent = g.textContent;
    return g;
  });
  for (const [id, cls] of [
    ['who', 'av'],
    ['who', 'n'],
    ['settingsHead', 'tile']
  ]) {
    const el = element();
    el.className = cls;
    nodes.get(id).append(el);
  }
  const document = {
    documentElement: element(),
    getElementById: (id) => nodes.get(id),
    createElement: element,
    querySelectorAll: (s) => (s.startsWith('main > section') ? groups : []),
    addEventListener() {}
  };
  const globals = {
    document,
    location: { hash: '' },
    MutationObserver: class {
      observe() {}
    },
    setTimeout,
    Event
  };
  return { element, groups, nodes, document, globals, glyphs: { svg: () => element() } };
};
