// Run both production screenshot descriptors, including Chromium's closed-shadow-root callback.
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm');
const capture = require('../page-capture');
(async () => {
  for (const mode of ['document', 'open', 'closed', 'closed-frame']) for (const label of ['Secret Key', 'Account Key', 'securityCode', 'security_code', 'passcode', 'passCode', 'verificationCode', '2FA', 'authenticator', 'one-time', 'OTP', 'PIN']) {
    const rect = { x: 10, y: 20, width: 120, height: 30 };
    const document = { nodeType: 9, getElementById: id => ({ textContent: id === 'intro' ? 'Your' : mode === 'document' ? label : 'Email' }) };
    const host = { nodeType: 1, getRootNode: () => document, getAttribute: () => '', matches: () => false };
    const root = mode === 'document' ? document : { nodeType: 11, mode: mode === 'open' ? 'open' : 'closed', host,
      getElementById: id => ({ textContent: id === 'intro' ? 'Your' : label }) };
    const field = { nodeType: 1, type: 'text', id: 'generic', name: 'generic', labels: [],
      getAttribute: key => key === 'aria-labelledby' ? 'intro detail' : '', getRootNode: () => root,
      ownerDocument: mode === 'closed-frame' ? {} : document, getBoundingClientRect: () => rect, getClientRects: () => [rect],
      matches: selector => selector.startsWith('input,') };
    root.querySelectorAll = () => [field];
    document.querySelectorAll = () => mode === 'document' ? [field] : [host];
    if (mode === 'open') host.shadowRoot = root;
    const result = vm.runInNewContext(capture.source(), { document, innerWidth: 800, innerHeight: 600,
      getComputedStyle: () => ({ visibility: 'visible', display: 'block' }) });
    if (mode === 'document' || mode === 'open') assert.equal(result.masks.length, 1, mode + label);
    else assert.equal(result.masks.length, 0, 'closed roots need Chromium inspection');
    const wc = { isDestroyed: () => false, debugger: { isAttached: () => true, async sendCommand(method, args) {
      if (method === 'DOM.performSearch') return { searchId: 's', resultCount: args.query === '<input' ? 1 : 0 };
      if (method === 'DOM.getSearchResults') return { nodeIds: [1] };
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'top' } } };
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 };
      if (method === 'DOM.resolveNode') return { object: { objectId: 'field' } };
      if (method === 'Runtime.callFunctionOn') return { result: { value: vm.runInNewContext('(' + args.functionDeclaration + ').call(field)', { document, field }) } };
      return {};
    } } };
    const closed = await capture.closedMasks(wc);
    assert.equal(closed.masks.length, mode === 'closed' ? 1 : 0, mode + label);
    assert.equal(closed.frames, mode === 'closed-frame', mode + label);
  }
  console.log('credential-masking self-check ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
