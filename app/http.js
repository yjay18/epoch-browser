// Main-process HTTP through Chromium's network stack (Electron session.fetch) instead of Node's own: AI providers,
// Safe Browsing and list updates, extension and update downloads then follow the Mac's proxy and VPN setup exactly as
// web pages do, and keep working under hardened runtime (Node's sockets timed out there behind a VPN's network filter,
// ARCHITECTURE.md 55). One dedicated in-memory session: no cookies are sent, no extensions or blocker hooks see these
// requests, nothing is written to disk. main.js installs it as globalThis.fetch once the app is ready; tests that swap
// globalThis.fetch for a fake are unaffected. Self-check (plain Node, the wrapper's pure parts): node http.js
'use strict';

const NULL_BODY = new Set([101, 204, 205, 304]);
const flatHeaders = h => Object.fromEntries(Object.entries(h || {}).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]));
const headerPairs = h => (h == null ? [] : typeof h.forEach === 'function' && !Array.isArray(h) ? (a => (h.forEach((v, k) => a.push([k, v])), a))([]) : Array.isArray(h) ? h : Object.entries(h));

/** redirect:'manual' through net.request: session.fetch refuses it, and updates.js needs the Location to drop its token. */
function manual(net, ses, input, init) {
  return new Promise((resolve, reject) => {
    const q = net.request({ url: String(input), method: init.method || 'GET', session: ses, redirect: 'manual', credentials: 'omit' });
    for (const [k, v] of headerPairs(init.headers)) q.setHeader(k, v);
    const sig = init.signal;
    const onAbort = () => { try { q.abort(); } catch {} reject(sig.reason); };
    if (sig) { if (sig.aborted) return onAbort(); sig.addEventListener('abort', onAbort, { once: true }); }
    const done = fn => (...a) => { if (sig) sig.removeEventListener('abort', onAbort); fn(...a); };
    q.on('redirect', done((status, _method, url) => { try { q.abort(); } catch {} resolve(new Response(null, { status, headers: { location: url } })); }));
    q.on('response', r => {
      const chunks = [];let bytes=0;
      r.on('data', c => {bytes+=c.length;if(init.maxBytes&&bytes>init.maxBytes){try{q.abort();}catch{}done(reject)(Error('Response too large'));return;}chunks.push(c);});
      r.on('end', done(() => resolve(new Response(NULL_BODY.has(r.statusCode) ? null : Buffer.concat(chunks), { status: r.statusCode, headers: flatHeaders(r.headers) }))));
      r.on('error', done(reject));
    });
    q.on('error', done(reject));
    if (init.body != null) q.write(init.body);
    q.end();
  });
}

let swap = null;
/**
 * Later requests open fresh connections (a retry after a silent, dead socket): they move to a new in-memory partition.
 * The old session is left alone, because closeAllConnections() would also fail other chats' requests in flight.
 */
const fresh = async () => { if (swap) swap(); };

/** Replace globalThis.fetch in the main process. @returns {{ ses, nodeFetch }} */
function install(electron = require('electron')) {
  const { session, net } = electron;
  let ses = session.fromPartition('dot-http'), generation = 0; // no "persist:": in memory only
  swap = () => { ses = session.fromPartition('dot-http-' + ++generation); };
  const nodeFetch = globalThis.fetch;
  globalThis.fetch = (input, init = {}) => {
    if (!/^https?:/i.test(typeof input === 'string' ? input : input?.url || String(input))) return nodeFetch(input, init); // data:, blob: and file: stay local
    const opts = { ...init, credentials: 'omit' };
    return opts.redirect === 'manual' ? manual(net, ses, input, opts) : ses.fetch(input, opts);
  };
  return { ses, nodeFetch };
}

module.exports = { install, fresh, flatHeaders, headerPairs };

if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.deepEqual(flatHeaders({ a: ['1', '2'], b: 3 }), { a: '1, 2', b: '3' });
  assert.deepEqual(headerPairs({ x: 'y' }), [['x', 'y']]);
  assert.deepEqual(headerPairs(new Headers({ x: 'y' })), [['x', 'y']]);
  assert.deepEqual(headerPairs(null), []);
  // install() swaps in a session fetch that never sends cookies, and routes manual redirects through net.request
  let closed = 0;
  const calls = [], realFetch = globalThis.fetch;
  const fake = { session: { fromPartition: p => ({ p, closeAllConnections: async () => { closed++; }, fetch: (u, o) => (calls.push([p, u, o]), Promise.resolve('net')) }) }, net: {} };
  const { nodeFetch } = install(fake);
  assert.equal(nodeFetch, realFetch);
  globalThis.fetch('https://api.example/', { method: 'POST', redirect: 'error' }).then(r => {
    assert.equal(r, 'net'); assert.equal(calls[0][0], 'dot-http'); assert.equal(calls[0][2].credentials, 'omit'); assert.equal(calls[0][2].redirect, 'error');
    return globalThis.fetch('data:text/plain,hi').then(r => r.text()).then(t => { assert.equal(t, 'hi', 'data: URLs stay on Node'); assert.equal(calls.length, 1); });
  }).then(async () => {
    await fresh(); await globalThis.fetch('https://api.example/again');
    assert.equal(closed, 0, 'fresh never closes connections that other requests may be using');
    assert.deepEqual(calls.map(c => c[0]), ['dot-http', 'dot-http-1'], 'requests after fresh use a new partition');
    globalThis.fetch = realFetch;
    console.log('http.js self-check ok · session fetch, no cookies, manual redirects via net.request, data: stays local');
  });
}
