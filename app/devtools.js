// §323: developer tools for agents. One debugger attachment per page shared with other modules (never detached here,
// like page-capture); console and network buffers start when an owner (a chat turn, /do run or MCP connection) first
// uses a page and clear when its last owner releases it. Headers, URLs and bodies are redacted; every result is capped.
'use strict';

const headerKey = /^(?:authorization|proxy-authorization|cookie|set-cookie)$|token|secret|session|auth|api[-_]?key|csrf|passw/i;
const privateKey = key => headerKey.test(key) || /card|cvv|cvc|otp/i.test(key);
const mask = '[redacted]';

function redactHeaders(headers) {
  return Object.fromEntries(Object.entries(headers || {}).map(([key, value]) =>
    [key, headerKey.test(key) ? mask : value]));
}

function redactParams(params) {
  return new URLSearchParams(Array.from(params, ([key, value]) => [key, privateKey(key) ? mask : value]));
}

function redactUrl(raw) {
  try {
    const url = new URL(raw);
    url.username = '';
    url.password = '';
    url.hash = '';
    url.search = redactParams(url.searchParams).toString();
    return url.href;
  } catch { return ''; }
}

function redactBody(raw, contentType) {
  const type = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (typeof raw !== 'string') return '';
  let text;
  if (type === 'application/json' || type.endsWith('+json')) {
    try {
      text = JSON.stringify(JSON.parse(raw), (key, value) => privateKey(key) ? mask : value);
    } catch { return mask; }
  } else if (type === 'application/x-www-form-urlencoded') {
    text = redactParams(new URLSearchParams(raw)).toString();
  } else if (type.startsWith('text/') || /(?:javascript|xml)$/.test(type)) {
    text = raw;
  } else return '';
  const bytes = Buffer.from(text);
  if (bytes.length <= 65536) return text;
  let end = 65536;
  while ((bytes[end] & 0xc0) === 0x80) end--;
  return bytes.toString('utf8', 0, end);
}

module.exports = { redactHeaders, redactUrl, redactBody };

const pages = new WeakMap();
const leases = new WeakMap();
const bytes = value => Buffer.byteLength(JSON.stringify(value));
const limit = 65536;
function clip(text, budget, measure = Buffer.byteLength) {
  if (measure(text) <= budget) return text;
  let low = 0, high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (measure(text.slice(0, mid)) <= budget) low = mid;
    else high = mid - 1;
  }
  return text.slice(0, low);
}

// Preserve JSON structure, including for large HTML, header and CSS strings.
function fit(value, budget = limit) {
  if (bytes(value) <= budget) return value;
  if (typeof value === 'string') return clip(value, budget, bytes);
  if (!value || typeof value !== 'object') return null;
  const array = Array.isArray(value);
  const out = array ? [] : Object.create(null);
  let remaining = budget - 2;
  for (const [key, item] of Object.entries(value)) {
    const overhead = (remaining === budget - 2 ? 0 : 1) + (array ? 0 : bytes(key) + 1);
    if (remaining - overhead < 4) break;
    const part = fit(item, remaining - overhead);
    if (array) out.push(part);
    else out[key] = part;
    remaining -= overhead + bytes(part);
  }
  return out;
}

function preview(arg) {
  return String(arg.value ?? arg.unserializableValue ?? arg.description ?? arg.subtype ?? arg.type).slice(0, 2000);
}
function timestamp(ms) {
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}
function record(s, method, p) {
  let level, text, frame, time;
  switch (method) {
    case 'Runtime.consoleAPICalled':
      level = p.type === 'warning' ? 'warn' : p.type;
      text = p.args.map(preview).join(' ');
      frame = p.stackTrace?.callFrames?.[0];
      time = p.timestamp;
      break;
    case 'Runtime.exceptionThrown': {
      const ex = p.exceptionDetails;
      level = 'error';
      text = ex.exception ? preview(ex.exception) : ex.text;
      frame = ex.url ? ex : ex.stackTrace?.callFrames?.[0];
      time = p.timestamp;
      break;
    }
    case 'Log.entryAdded':
      level = p.entry.level === 'warning' ? 'warn' : p.entry.level;
      text = p.entry.text;
      frame = p.entry;
      time = p.entry.timestamp;
      break;
    case 'CSS.styleSheetAdded':
      s.sheets.set(p.header.styleSheetId, p.header);
      return;
    case 'CSS.styleSheetRemoved':
      s.sheets.delete(p.styleSheetId);
      return;
    case 'Network.requestWillBeSent': {
      const { request: r, requestId: id } = p;
      s.requests.delete(id);
      s.requests.set(id, { summary: { id, method: r.method, url: redactUrl(r.url), status: null,
        type: p.type || '', mimeType: '', size: 0, time: timestamp(p.wallTime * 1000), failure: null },
        requestHeaders: redactHeaders(r.headers), responseHeaders: {}, hasPost: !!(r.hasPostData || r.postData) });
      if (s.requests.size > 300) s.requests.delete(s.requests.keys().next().value);
      return;
    }
    default: {
      const req = s.requests.get(p.requestId);
      if (!req) return;
      if (method === 'Network.responseReceived') {
        Object.assign(req.summary, { status: p.response.status, mimeType: p.response.mimeType, type: p.type });
        req.responseHeaders = redactHeaders(p.response.headers);
      } else if (method === 'Network.loadingFinished') req.summary.size = p.encodedDataLength;
      else if (method === 'Network.loadingFailed') req.summary.failure = p.errorText;
      return;
    }
  }
  s.console.push({ level, text: String(text).slice(0, 2000),
    source: frame?.url ? frame.url + (frame.lineNumber == null ? '' : ':' + (frame.lineNumber + 1)) : '',
    time: timestamp(time) });
  if (s.console.length > 200) s.console.shift();
}

const connectError = { error: 'Developer tools could not connect to this page' };
async function use(wc, owner) {
  const d = wc.debugger;
  try { if (!d.isAttached()) d.attach('1.3'); } catch { return connectError; }
  let s = pages.get(wc);
  if (!s) {
    s = { owners: new Set(), console: [], requests: new Map(), sheets: new Map() };
    // A webContents survives navigation. Data from a previous document must never
    // be returned under the next document's consent.
    s.navigation = () => { s.console.length = 0; s.requests.clear(); s.sheets.clear(); };
    wc.on?.('did-navigate', s.navigation);
    s.message = (_event, method, params, session) => { if (!session) record(s, method, params); };
    s.detach = () => { s.ready = null; s.sheets.clear(); };
    pages.set(wc, s);
    d.on('message', s.message);
    d.on('detach', s.detach);
  }
  if (!leases.has(owner)) leases.set(owner, new Set());
  leases.get(owner).add(wc);
  s.owners.add(owner);
  const ready = s.ready ||= Promise.all(['Runtime.enable', 'Log.enable', 'Network.enable'].map(m => d.sendCommand(m)));
  try { await ready; return s.ready === ready ? { ok: true } : connectError; }
  catch { if (s.ready === ready) s.ready = null; return connectError; }
}
async function release(owner) {
  const pending = [];
  for (const wc of leases.get(owner) || []) {
    const s = pages.get(wc);
    if (!s) continue;
    s.owners.delete(owner);
    if (s.owners.size) continue;
    pages.delete(wc);
    s.console.length = 0;
    s.requests.clear();
    s.sheets.clear();
    wc.removeListener?.('did-navigate', s.navigation);
    if (wc.isDestroyed?.()) continue; // a closed tab took its debugger with it
    const d = wc.debugger;
    d.removeListener('message', s.message);
    d.removeListener('detach', s.detach);
    if (d.isAttached()) for (const m of ['Network.disable', 'Log.disable']) pending.push(d.sendCommand(m));
  }
  leases.delete(owner);
  await Promise.allSettled(pending);
}
function recent(entries) {
  let size = 2, start = entries.length;
  while (start && (size += bytes(entries[start - 1]) + (start === entries.length ? 0 : 1)) <= limit) start--;
  return start === entries.length && start ? fit(entries.slice(-1)) : entries.slice(start);
}
function consoleRead(wc, { level, clear } = {}) {
  const s = pages.get(wc);
  if (!s) return connectError;
  const result = recent(s.console.filter(e => !level || e.level === level));
  if (clear) s.console.length = 0;
  return result;
}
async function networkRead(wc, { id, filter = '', clear } = {}) {
  const s = pages.get(wc);
  if (!s) return connectError;
  if (id == null) {
    const query = filter.toLowerCase();
    const result = recent(Array.from(s.requests.values(), r => r.summary).filter(r =>
      r.url.toLowerCase().includes(query) || r.type.toLowerCase().includes(query)));
    if (clear) s.requests.clear();
    return result;
  }
  const r = s.requests.get(id);
  if (!r) return { error: 'No request with that id' };
  const result = { ...r.summary, requestHeaders: r.requestHeaders, responseHeaders: r.responseHeaders,
    requestBody: '', responseBody: '' };
  const postType = Object.entries(r.requestHeaders).find(([key]) => key.toLowerCase() === 'content-type')?.[1];
  if (r.hasPost) {
    try { const post = await wc.debugger.sendCommand('Network.getRequestPostData', { requestId: id });
      result.requestBody = redactBody(post.postData, postType); } catch { /* Body may have expired. */ }
  }
  if (/^text\/|json|javascript|xml|form-urlencoded/i.test(r.summary.mimeType)) {
    try { const res = await wc.debugger.sendCommand('Network.getResponseBody', { requestId: id });
      result.responseBody = redactBody(res.base64Encoded ? Buffer.from(res.body, 'base64').toString() : res.body, r.summary.mimeType);
    } catch { /* Incomplete or evicted. */ }
  }
  if (clear) s.requests.clear();
  return fit(result);
}

// Work from Chromium's structured nodes when markup contains form controls.
// Escaping text and attributes prevents quoted delimiters changing tag boundaries.
function markup(node) {
  const escape = v => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  if (node.nodeType === 3) return escape(node.nodeValue);
  if (node.nodeType !== 1) return '';
  const tag = node.localName || node.nodeName.toLowerCase();
  const attrs = Object.entries(attributes(node)).map(([k,v]) => ' ' + k + '="' + escape(v) + '"').join('');
  const open = '<' + tag + attrs + '>';
  if (/^(input|br|hr|img|link|meta|source|area|base|col|embed|param|track|wbr)$/i.test(tag)) return open;
  return open + (tag.toLowerCase() === 'textarea' ? '' : (node.templateContent?.children || node.children || []).map(markup).join('')) + '</' + tag + '>';
}
function attributes(node) {
  const attrs = Object.create(null), tag = node.nodeName.toLowerCase();
  const pairs = node.attributes || [];
  for (let i = 0; i < pairs.length; i += 2) {
    const key = pairs[i].toLowerCase();
    if (!(tag === 'input' && key === 'value' || tag === 'option' && key === 'selected')) attrs[pairs[i]] = pairs[i+1];
  }
  return attrs;
}
async function inspect(wc, { selector, index = 0 }) {
  const s = pages.get(wc);
  if (!s) return connectError;
  const cmd = (name, args) => wc.debugger.sendCommand(name, args);
  try {
    await cmd('DOM.enable');
    await cmd('CSS.enable');
    const { root } = await cmd('DOM.getDocument');
    const { nodeIds } = await cmd('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
    const nodeId = nodeIds[index];
    if (!nodeId) return { error: 'No element matches that selector' };
    const { outerHTML } = await cmd('DOM.getOuterHTML', { nodeId }), controls = /<(input|textarea|option)\b/i.test(outerHTML);
    const [{ node }, box, matched, computed] = await Promise.all([
      cmd('DOM.describeNode', { nodeId, depth: controls ? -1 : 0 }), // the whole subtree only to rebuild markup without values
      cmd('DOM.getBoxModel', { nodeId }).catch(() => null), cmd('CSS.getMatchedStylesForNode', { nodeId }),
      cmd('CSS.getComputedStyleForNode', { nodeId })]);
    const matchedRules = (matched.matchedCSSRules || []).map(({ rule }) => {
      const header = s.sheets.get(rule.styleSheetId);
      const line = rule.selectorList.selectors?.[0]?.range?.startLine;
      return { selector: rule.selectorList.text, url: header?.sourceURL || '',
        line: line == null ? null : line + (header?.startLine || 0) + 1,
        declarations: rule.style.cssText ?? rule.style.cssProperties.map(p => p.name + ': ' + p.value + ';').join(' ') };
    });
    const defaults = new Set(['none','normal','auto','0px','static','visible','1','']);
    return fit({ tag: node.nodeName.toLowerCase(), attributes: attributes(node),
      outerHTML: clip(controls ? markup(node) : outerHTML, 8192),
      boxModel: box?.model || null, matchedRules,
      computed: Object.fromEntries(computed.computedStyle.filter(p => !defaults.has(p.value)).map(p => [p.name,p.value])) });
  } catch { return { error: 'Could not inspect this element' }; }
  finally { for (const m of ['CSS.disable', 'DOM.disable']) cmd(m).catch(() => {}); } // no style or DOM event stream between calls, like page-capture
}
Object.assign(module.exports, { use, release, consoleRead, networkRead, inspect });

if (require.main === module) selfCheck().catch(err => { console.error(err); process.exitCode = 1; });

async function selfCheck() {
  const assert = require('node:assert/strict');
  assert.deepEqual(redactHeaders({ Authorization: 'fixture', Cookie: 'fixture', Accept: 'text/plain' }),
    { Authorization: mask, Cookie: mask, Accept: 'text/plain' });
  assert.equal(new URL(redactUrl('https://fixture.test/?otp=fixture')).searchParams.get('otp'), mask);
  assert.equal(redactBody('[{"api_key":"fixture"}]', 'application/json'), '[{"api_key":"[redacted]"}]');
  assert.equal(redactBody('{"token":', 'application/json'), mask);
  assert.equal(new URLSearchParams(redactBody('cvv=fixture', 'application/x-www-form-urlencoded')).get('cvv'), mask);
  assert.ok(Buffer.byteLength(redactBody('€'.repeat(30000), 'text/plain')) <= 65536);
  class Debugger extends require('node:events').EventEmitter {
    calls = [];
    attached = false;
    isAttached() { return this.attached; }
    attach(version) { assert.equal(version, '1.3'); this.attached = true; }
    detach() { this.attached = false; this.emit('detach'); }
    event(name, params) { this.emit('message', {}, name, params); }
    async sendCommand(name, args) {
      this.calls.push(name);
      switch (name) {
        case 'Runtime.enable':
          this.event('Runtime.consoleAPICalled', { type: 'log', args: [{ value: 'replay' }] });
          break;
        case 'Network.getRequestPostData': return { postData: '{"token":"fixture"}' };
        case 'Network.getResponseBody': return { body: '{"otp":"fixture"}' };
        case 'DOM.getDocument': return { root: { nodeId: 1 } };
        case 'DOM.querySelectorAll': return { nodeIds: args.selector === 'input' ? [2] : [] };
        case 'DOM.describeNode': return { node: { nodeType: 1, nodeName: 'INPUT', attributes: ['value','fixture','name','q'] } };
        case 'DOM.getOuterHTML': return { outerHTML: '<input value="fixture" name="q">' };
        case 'DOM.getBoxModel': return { model: { width: 10 } };
        case 'CSS.getMatchedStylesForNode': return { matchedCSSRules: [] };
        case 'CSS.getComputedStyleForNode': return { computedStyle: [{ name: 'display', value: 'block' }] };
      }
      return {};
    }
  }
  const d = new Debugger(), wc = { debugger: d }, a = {}, b = {};
  await Promise.all([use(wc,a), use(wc,b)]);
  assert.equal(consoleRead(wc)[0].text, 'replay');
  assert.equal(d.calls.filter(m => m === 'Runtime.enable').length, 1);
  for (let i = 0; i < 201; i++) d.event('Log.entryAdded', { entry: { level: 'info', text: String(i) } });
  assert.equal(consoleRead(wc).length, 200);
  assert.equal(consoleRead(wc)[0].text, '1');
  for (let i = 0; i < 60; i++) d.event('Runtime.exceptionThrown', { exceptionDetails: { text: '€'.repeat(2400) } });
  const errors = consoleRead(wc, { level: 'error' });
  assert.equal(errors.at(-1).text.length, 2000);
  assert.ok(bytes(errors) <= limit);
  d.event('Network.requestWillBeSent', { requestId: 'x', request: { url: 'https://fixture.test/?otp=fixture',
    method: 'POST', hasPostData: true, headers: { Cookie: 'fixture', 'Content-Type': 'application/json' } } });
  d.event('Network.responseReceived', { requestId: 'x', type: 'Fetch', response: {
    status: 201, mimeType: 'application/json', headers: { 'Set-Cookie': 'fixture' } } });
  d.event('Network.loadingFinished', { requestId: 'x', encodedDataLength: 42 });
  const [entry] = await networkRead(wc, { filter: 'FETCH' });
  assert.equal(entry.size, 42);
  assert.equal(new URL(entry.url).searchParams.get('otp'), mask);
  assert.deepEqual(await networkRead(wc, { filter: 'missing' }), []);
  const details = await networkRead(wc, { id: 'x' });
  assert.equal(details.requestHeaders.Cookie, mask);
  assert.equal(details.responseHeaders['Set-Cookie'], mask);
  assert.equal(JSON.parse(details.requestBody).token, mask);
  assert.equal(JSON.parse(details.responseBody).otp, mask);
  assert.equal((await networkRead(wc, { id: 'missing' })).error, 'No request with that id');
  const found = await inspect(wc, { selector: 'input' });
  assert.equal(found.outerHTML, '<input name="q">');
  assert.equal(found.attributes.value, undefined);
  assert.equal(found.computed.display, 'block');
  assert.equal((await inspect(wc, { selector: 'missing' })).error, 'No element matches that selector');
  d.detach();
  await use(wc,b);
  assert.ok(d.isAttached());
  assert.equal(d.calls.filter(m => m === 'Network.enable').length, 2);
  await release(a);
  assert.equal((await networkRead(wc)).length, 1);
  assert.ok(!d.calls.includes('Log.disable'));
  await release(b);
  assert.deepEqual(d.calls.slice(-2), ['Network.disable','Log.disable']);
  assert.ok(!d.calls.includes('Runtime.disable') && d.isAttached());
  assert.equal(d.listenerCount('message'), 0);
  assert.equal(d.listenerCount('detach'), 0);
  await use(wc,a);
  assert.deepEqual(await networkRead(wc), []);
  assert.equal(consoleRead(wc).length, 1);
  await release(a);
  d.detach();
  d.attach = () => { throw Error('fixture'); };
  assert.equal((await use(wc,a)).error, 'Developer tools could not connect to this page');
  console.log('devtools self-check ok');
}
