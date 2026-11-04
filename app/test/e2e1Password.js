// Real profile tab hooks, strict CSP and native worker sharing; loopback only, hidden like google/stream.
'use strict';
const http = require('node:http');
const { fixture, readResult } = require('./probe-1password');
module.exports = async ({ check, tabs, loaded, mainExports, P0 }) => {
  const previous = tabs.activeId(), opened = [], server = http.createServer(fixture);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    check('1Password fixture stays hidden', !mainExports.windowOf(P0).win.isVisible());
    check('1Password loopback fixture is outside the Google worker-identity host list', !require('../google-signin').accounts(url));
    const results = [];
    for (let i = 0; i < 2; i++) {
      const id = tabs.create({ url }); opened.push(id); await loaded(id);
      const r = await readResult(tabs.wcOf(id)); results.push(r);
      check('1Password strict CSP page and workers ready in document ' + i, r.passed, r);
      check('1Password worker URLs and module URLs keep their original origin in document ' + i,
        ['classic', 'module', 'shared-classic', 'shared-module'].every(name => {
          const w = r.workers[name], expected = url + name + '.js';
          return w?.url === expected && (!name.includes('module') || w.moduleURL === expected);
        }), r.workers);
      check('1Password workers retain native Chromium navigator brands in document ' + i,
        Object.values(r.workers).every(w => w.brands?.some(b => b.brand === 'Chromium') && !w.brands.some(b => b.brand === 'Google Chrome')), r.workers);
      check('1Password WASM, WebCrypto and IndexedDB complete in all realms in document ' + i,
        ['page', 'classic', 'module', 'shared-classic', 'shared-module'].every(name =>
          ['wasm', 'crypto', 'indexedDB'].every(step => r.steps[name]?.[step] === 'ok')), r.steps);
    }
    for (const name of ['shared-classic', 'shared-module']) {
      const a = results[0].workers[name], b = results[1].workers[name];
      check('1Password ' + name + ' preserves first connect and shares across documents',
        a?.connection === 1 && b?.connection === 2 && a?.instanceId === b?.instanceId, { a, b });
    }
  } finally {
    for (const id of opened) { try { tabs.close(id); } catch {} }
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); server.close();
  }
};
