// Isolate the save/lifecycle controller from block layout; block rendering has its own production-handler tests.
'use strict';
module.exports = window => {
  window.DotDocsBlocks = require('../pages/docs-blocks');
  window.DotDocsBlockEditor = { mount(element, { change }) {
    element.contentEditable = 'true'; element.oninput = () => change('typing');
    return {
      get markdown() { return element.textContent; },
      commitComposition() {},
      set(text) { element.textContent = text; }, selection: () => null, restore() {}, refreshLinks() {},
      focus() { element.focus(); }, freeze(value) { element.contentEditable = String(!value); }, dispose() {}
    };
  } };
};
