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

// Bind the main-only guard to Chromium's request id before stripping its nonce header from the wire.
const guards = new WeakMap(), GUARD_HEADER = 'X-Epoch-Response-Guard';
function responseGuards(ses) {
  if (guards.has(ses)) return guards.get(ses);
  const pending = new Map(), requests = new Map(), wr = ses.webRequest;
  wr.onBeforeSendHeaders((d, cb) => {
    const headers = { ...d.requestHeaders }, key = Object.keys(headers).find(k => k.toLowerCase() === GUARD_HEADER.toLowerCase());
    if (key) {
      const guard = pending.get(headers[key]); delete headers[key];
      if (guard && d.url === guard.url) { requests.set(d.id, guard); guard.id = d.id; }
      else { cb({ cancel: true }); return; }
    }
    cb({ requestHeaders: headers });
  });
  const verify = d => {
    const guard = requests.get(d.id); if (!guard) return;
    // Electron populates response_ip on WebRequestInfo (including ResponseStarted), even where typings omit it.
    let valid = false; try { valid = d.url === guard.url && guard.check(d.ip) === true; } catch {}
    guard.verified(valid);
  };
  wr.onResponseStarted(verify); wr.onBeforeRedirect(verify);
  const api = { add(guard) {
    const nonce = require('node:crypto').randomUUID(); pending.set(nonce, guard);
    return { nonce, dispose() { pending.delete(nonce); if (guard.id !== undefined) requests.delete(guard.id); } };
  } };
  guards.set(ses, api); return api;
}

/** redirect:'manual' through Chromium: never follows a hop until the caller has checked its response. */
function manual(net, ses, input, init) {
  return new Promise((resolve, reject) => {
    const cache = init.validateIP ? 'no-store' : init.cache;
    const q = net.request({ url: String(input), method: init.method || 'GET', session: ses, redirect: 'manual', credentials: 'omit', ...(cache && { cache }) });
    const sig = init.signal; let stopped = false, hop = false, guard, release;
    const verified = init.validateIP ? new Promise(r => { release = r; }) : Promise.resolve(true);
    const cleanup = () => { sig?.removeEventListener('abort', onAbort); guard?.dispose(); };
    const abort = () => { try { q.abort(); } catch {} };
    const fail = error => { if (stopped) return; stopped = true; cleanup(); release?.(false); reject(error); abort(); };
    const onAbort = () => fail(sig.reason);
    const finish = async response => { if (!await verified || stopped) return; stopped = true; cleanup(); resolve(response); };
    q.on('error', error => { if (!hop) fail(error); });
    for (const [k, v] of headerPairs(init.headers)) q.setHeader(k, v);
    if (init.validateIP) {
      guard = responseGuards(ses).add({ url: String(input), check: init.validateIP, verified(valid) {
        if (!valid) fail(Error('Source unavailable')); else release(true);
      } });
      q.setHeader(GUARD_HEADER, guard.nonce);
    }
    if (sig) { if (sig.aborted) return onAbort(); sig.addEventListener('abort', onAbort, { once: true }); }
    q.on('redirect', (status, _method, url) => {
      // No followRedirect: Chromium cancels this hop even if WebRequest verification arrives later. Electron then reports
      // its own "Redirect was cancelled" error, which must not beat the answer (ARCHITECTURE.md 455).
      hop = true;
      finish(new Response(null, { status, headers: { location: url } }));
    });
    q.on('response', r => {
      const chunks = []; let bytes = 0;
      r.on('data', c => { if (stopped) return; bytes += c.length; if (init.maxBytes && bytes > init.maxBytes) { fail(Error('Response too large')); return; } chunks.push(c); });
      r.on('end', () => { if (!stopped) finish(new Response(NULL_BODY.has(r.statusCode) ? null : Buffer.concat(chunks), { status: r.statusCode, headers: flatHeaders(r.headers) })); });
      r.on('error', fail);
    });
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
  let ses = session.fromPartition('epoch-http'), generation = 0; // no "persist:": in memory only
  swap = () => { ses = session.fromPartition('epoch-http-' + ++generation); };
  const nodeFetch = globalThis.fetch;
  globalThis.fetch = (input, init = {}) => {
    const { epochSession, ...request } = init;
    if (epochSession) return epochSession.fetch(input, { ...request, credentials: 'include' }); // owner-picked image, main-only session
    if (!/^https?:/i.test(typeof input === 'string' ? input : input?.url || String(input))) return nodeFetch(input, request); // local schemes stay local
    const opts = { ...request, credentials: 'omit' };
    return opts.redirect === 'manual' || opts.validateIP ? manual(net, ses, input, opts) : ses.fetch(input, opts);
  };
  return { ses, nodeFetch };
}

const fetchInSession = (ses, url, init = {}) => globalThis.fetch(url, { ...init, epochSession: ses, credentials: 'include' });
module.exports = { install, fresh, flatHeaders, headerPairs, fetchInSession };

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
    assert.equal(r, 'net'); assert.equal(calls[0][0], 'epoch-http'); assert.equal(calls[0][2].credentials, 'omit'); assert.equal(calls[0][2].redirect, 'error');
    return globalThis.fetch('data:text/plain,hi').then(r => r.text()).then(t => { assert.equal(t, 'hi', 'data: URLs stay on Node'); assert.equal(calls.length, 1); });
  }).then(async () => {
    await fresh(); await globalThis.fetch('https://api.example/again');
    assert.equal(closed, 0, 'fresh never closes connections that other requests may be using');
    assert.deepEqual(calls.map(c => c[0]), ['epoch-http', 'epoch-http-1'], 'requests after fresh use a new partition');
    globalThis.fetch = realFetch;
    console.log('http.js self-check ok · session fetch, no cookies, manual redirects via net.request, data: stays local');
  });
}
