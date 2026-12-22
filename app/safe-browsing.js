// Local threat lists and Google's v4 Update API. No URL is sent to a reputation service; only matching 4-byte prefixes.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { readJson, writePrivate } = require('./store');
const HOUR = 3600e3, PERIOD = 4 * HOUR, MAX = 128 * 1024 * 1024;
const TYPES = ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'];
const OS_PLATFORMS = Object.freeze({ darwin: 'OSX', win32: 'WINDOWS', linux: 'LINUX' });
const platformEnum = (platform = process.platform) => OS_PLATFORMS[platform] || 'ANY_PLATFORM';
const SLOT = 'google-safe-browsing', GOOGLE = 'https://safebrowsing.googleapis.com/v4/';
const LISTS = [
  { id: 'urlhaus', name: 'URLhaus', url: 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-online.txt' },
  { id: 'openphish', name: 'OpenPhish', url: 'https://openphish.com/feed.txt' }
];
const WARNING = pathToFileURL(path.join(__dirname, 'pages', 'dangerous.html')).href;
const digest = s => crypto.createHash('sha256').update(s).digest();
const seconds = s => /^\d+(\.\d+)?s$/.test(s || '') ? Number(s.slice(0, -1)) * 1000 : 0;
const unescape = s => { for (let i = 0, work = 0; i < 1024 && (work += s.length) <= 65536; i++) { const n = s.replace(/%([a-f\d]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); if (n === s) return s; s = n; } return s; };
const escape = s => s.replace(/[\x00-\x20\x7f-\xff#%]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
/** Google's byte-based canonicalization; credentials, fragments and ports never enter hash expressions. */
function canonical(input) {
  try {
    let raw = String(input).slice(0, 16384).replace(/[\t\r\n]/g, '').trim().split('#')[0];
    if (!/^https?:\/\//i.test(raw)) throw new Error('authority');
    const m = /^(https?:)\/\/([^/ ?]+)(.*)$/i.exec(raw);
    if (!m || (String(input).length > 16384 && !m[3])) throw new Error('authority');
    const authority = unescape(m[2]).replace(/^.*@/, ''), h = /^(\[[^\]]+\]|[^:]+)(:\d+)?$/.exec(authority);
    if (!h) throw new Error('host');
    const host = new URL('http://' + h[1].replace(/^\.+|\.+$/g, '').replace(/\.+/g, '.') + '/').hostname.toLowerCase();
    let rest = unescape(Buffer.from(m[3] || '/', 'utf8').toString('latin1'));
    const q = rest.indexOf('?'), query = q < 0 ? '' : '?' + escape(rest.slice(q + 1));
    rest = (q < 0 ? rest : rest.slice(0, q)).replace(/\/{2,}/g, '/');
    const parts = [];
    for (const p of rest.split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
    const trailing = /\/(?:\.{1,2})?$/.test(rest), pathname = '/' + parts.join('/') + (trailing && parts.length ? '/' : '');
    const base = m[1].toLowerCase() + '//' + host + (h[2] && !((m[1].toLowerCase() === 'http:' && h[2] === ':80') || (m[1].toLowerCase() === 'https:' && h[2] === ':443')) ? h[2] : '');
    return { host, path: escape(pathname), query, url: base + escape(pathname) + query };
  } catch {
    try {
      const u = new URL(input);
      if (!/^https?:$/.test(u.protocol)) return null;
      const host = u.hostname.replace(/\.+$/, '').toLowerCase();
      return { host, path: '/', query: '', url: u.protocol + '//' + host + '/' };
    } catch { return null; }
  }
}
function expressions(url) {
  const u = canonical(url);
  if (!u) return [];
  const hosts = [u.host], labels = u.host.split('.');
  if (!require('node:net').isIP(u.host) && !u.host.startsWith('[')) for (let i = Math.max(1, labels.length - 5); i < labels.length - 1; i++) hosts.push(labels.slice(i).join('.'));
  const paths = new Set([u.path + u.query, u.path, '/']);
  for (let i = 1, n = 0; i < u.path.length && n < 3; i++) if (u.path[i] === '/') { paths.add(u.path.slice(0, i + 1)); n++; }
  return [...new Set(hosts)].flatMap(h => [...paths].map(p => h + p));
}
/** Accept only URLhaus' literal host/URL rules, hosts files and plain URLs; never execute filter syntax. */
function parseList(text, schemeLess = false) {
  const hosts = new Set(), urls = new Set(), prefixes = new Set();
  if (/<(?:html|!doctype)/i.test(text)) throw new Error('not a threat list');
  for (let line of String(text).split(/\r?\n/)) {
    line = line.trim();
    if (!line || /^[!#\[]/.test(line)) continue;
    const rule = /^\|\|([a-z\d.-]+)\^(?:\$all)?$/i.exec(line);
    if (rule) { const u = canonical('http://' + rule[1]); if (u) hosts.add(u.host); continue; }
    const pathRule = /^\|\|([a-z\d.-]+\/[^*|]+)\^\$all$/i.exec(line);
    if (pathRule) { const u = canonical('http://' + pathRule[1]); if (u) prefixes.add(u.host + u.path + u.query); continue; }
    if (/^https?:\/\//i.test(line)) { const u = canonical(line); if (u) urls.add(schemeLess ? u.host + u.path.replace(/\/$/, '') : u.url); continue; }
    const partial = /^\|(https?:\/\/[^*|]+?)(?:\^\$all|\$all|\|)$/i.exec(line);
    if (partial) { const u = canonical(partial[1]); if (u) prefixes.add(u.url); continue; }
    line = line.replace(/^(?:0\.0\.0\.0|127\.0\.0\.1)\s+/, '').replace(/\s+#.*$/, '');
    if (/^[a-z\d.-]+$/i.test(line) && line.includes('.') && !['localhost', 'localhost.localdomain'].includes(line)) {
      const u = canonical('http://' + line); if (u) hosts.add(u.host);
    }
  }
  return { hosts: [...hosts], urls: [...urls], prefixes: [...prefixes] };
}
function indexList(data, schemeLess = false) {
  const prefixes = new Set(data.prefixes || []);
  return { hosts: new Set(data.hosts), urls: new Set(data.urls), prefixes, schemeLess,
    maxPrefix: [...prefixes].reduce((n, p) => Math.max(n, p.length), 0), lengths: [...new Set([...prefixes].map(p => p.length))] };
}
function matchesPrefix(s, data) {
  if (!data.maxPrefix) return false;
  // Only rule lengths can match; short rules never scan or slice a long path at every separator.
  for (const n of data.lengths) if (n <= s.length && n <= data.maxPrefix && (n === s.length || !/[a-z\d_.%\-]/i.test(s[n])) && data.prefixes.has(s.slice(0, n))) return true;
  return false;
}
function localMatch(url, lists) {
  const u = canonical(url); if (!u) return null;
  const labels = u.host.split('.'), hosts = [u.host];
  // DNS names have at most 127 labels. Invalid oversized authorities still get their exact host checked.
  for (let i = 1; i < Math.min(labels.length, 127); i++) hosts.push(labels.slice(i).join('.'));
  for (const l of lists) {
    const exact = l.data.schemeLess ? u.host + u.path.replace(/\/$/, '') : u.url;
    if (l.data.urls.has(exact) || hosts.some(h => l.data.hosts.has(h)) || matchesPrefix(u.url, l.data) || hosts.some(h => matchesPrefix(h + u.path + u.query, l.data))) return { host: u.host, list: l.name };
  }
  return null;
}
const tableId = t => [t.threatType, t.platformType, t.threatEntryType].join('/');
function applyUpdate(old, update) {
  if (!['FULL_UPDATE', 'PARTIAL_UPDATE'].includes(update.responseType) || (update.responseType === 'PARTIAL_UPDATE' && !old)) throw new Error('bad update');
  const previous = update.responseType === 'FULL_UPDATE' ? Buffer.alloc(0) : old.entries;
  const removed = new Set();
  for (const r of update.removals || []) {
    if (r.compressionType !== 'RAW' || !Array.isArray(r.rawIndices?.indices)) throw new Error('bad removals');
    for (const i of r.rawIndices.indices) { if (!Number.isInteger(i) || i < 0 || i >= previous.length / 4 || removed.has(i)) throw new Error('bad removal index'); removed.add(i); }
  }
  const additions = (update.additions || []).map(a => {
    const bytes = Buffer.from(a.rawHashes?.rawHashes || '', 'base64');
    if (a.compressionType !== 'RAW' || a.rawHashes?.prefixSize !== 4 || bytes.length % 4) throw new Error('bad hashes');
    return bytes;
  });
  const count = previous.length / 4 - removed.size + additions.reduce((n, b) => n + b.length / 4, 0);
  if (count > 4000000) throw new Error('too many hashes');
  const values = new Uint32Array(count); let at = 0;
  for (let i = 0; i < previous.length / 4; i++) if (!removed.has(i)) values[at++] = previous.readUInt32BE(i * 4);
  for (const bytes of additions) for (let i = 0; i < bytes.length; i += 4) values[at++] = bytes.readUInt32BE(i);
  values.sort();
  const bytes = Buffer.alloc(count * 4); let n = 0;
  for (let i = 0; i < values.length; i++) if (!i || values[i] !== values[i - 1]) { bytes.writeUInt32BE(values[i], n); n += 4; }
  const entries = bytes.subarray(0, n);
  if (!update.checksum?.sha256 || digest(entries).toString('base64') !== update.checksum.sha256) throw new Error('checksum mismatch');
  return { checksum: update.checksum.sha256, threatType: update.threatType, platformType: update.platformType, threatEntryType: 'URL', state: update.newClientState || '', entries };
}
function hasPrefix(entries, prefix) {
  let lo = 0, hi = entries.length / 4;
  while (lo < hi) { const m = (lo + hi) >>> 1, n = entries.readUInt32BE(m * 4); if (n < prefix) lo = m + 1; else hi = m; }
  return lo < entries.length / 4 && entries.readUInt32BE(lo * 4) === prefix;
}
function prefixHits(url, tables) {
  const hashes = expressions(url).map(s => digest(s)), hits = [];
  for (const t of tables) for (const hash of hashes) if (hasPrefix(t.entries, hash.readUInt32BE(0))) hits.push({ hash: hash.toString('hex'), prefix: hash.subarray(0, 4).toString('hex'), table: t });
  return hits;
}
function allowList() {
  const hosts = new Set(); // memory only; one per Electron session, never serialized
  return { has: url => hosts.has(canonical(url)?.host), add(url) { const u = canonical(url); if (u) hosts.add(u.host); } };
}
async function request(url, body, timeout = 30000) {
  const res = await fetch(url, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    headers: body ? { 'Content-Type': 'application/json' } : {}, redirect: body ? 'error' : 'follow', credentials: 'omit', signal: AbortSignal.timeout(timeout) });
  if (!res.ok || Number(res.headers.get('content-length')) > MAX) { await res.body?.cancel(); throw new Error('feed unavailable'); }
  const chunks = []; let size = 0;
  for await (const chunk of res.body) { size += chunk.length; if (size > MAX) throw new Error('feed too large'); chunks.push(chunk); }
  return Buffer.concat(chunks).toString('utf8');
}
// A persistent worker owns the full database. Updates send only the delta; immutable prefix buffers are shared.
let dataWorker = null, jobId = 0;
const jobs = new Map();
function worker(job) {
  if (!dataWorker) {
    const w = dataWorker = new Worker(__filename, { workerData: { safeBrowsing: true } }); w.unref();
    w.on('message', ({ id, value, error }) => {
      const pending = jobs.get(id); if (!pending) return;
      jobs.delete(id); error ? pending.reject(new Error(error)) : pending.resolve(value);
      if (!jobs.size) w.unref();
    });
    const fail = () => { if (dataWorker !== w) return; dataWorker = null; for (const p of jobs.values()) p.reject(new Error('threat worker stopped')); jobs.clear(); };
    w.on('error', fail); w.on('exit', fail);
  }
  const id = ++jobId;
  return new Promise((resolve, reject) => { jobs.set(id, { resolve, reject }); dataWorker.ref(); dataWorker.postMessage({ ...job, id }); });
}
if (!isMainThread && workerData?.safeBrowsing) {
  let tables = [], googleAt = null;
  const sharedTables = () => tables.map(t => {
    if (!(t.entries.buffer instanceof SharedArrayBuffer)) {
      const entries = Buffer.from(new SharedArrayBuffer(t.entries.length)); entries.set(t.entries); t.entries = entries;
    }
    return { ...t, entries: t.entries.buffer };
  });
  let queue = Promise.resolve();
  parentPort.on('message', job => { queue = queue.then(async () => {
    try {
      let value;
      if (job.op === 'list') {
        let data;
        if (job.url) { data = parseList(await request(job.url), job.schemeLess); data.at = Date.now();
          if (!data.hosts.length && !data.urls.length && !data.prefixes.length) throw new Error('empty list');
          if (job.file) writePrivate(job.file, JSON.stringify(data)); }
        else if (job.gzip) { try { data = { ...parseList(require('node:zlib').gunzipSync(fs.readFileSync(job.file), { maxOutputLength: MAX }).toString('utf8'), job.schemeLess), at: Date.parse('2026-10-27T00:10:17Z') }; } catch {} }
        else { data = readJson(job.file, MAX); if (!data && job.legacy) data = readJson(job.legacy, MAX); }
        if (data && ['hosts', 'urls', 'prefixes'].every(k => Array.isArray(data[k]) && data[k].every(s => typeof s === 'string' && s.length <= 16384)) && Number.isFinite(data.at)) {
          // Old OpenPhish caches held schemeful URLs.
          if (job.schemeLess) data.urls = data.urls.map(s => { const u = canonical(/^https?:/.test(s) ? s : 'http://' + s); return u && u.host + u.path.replace(/\/$/, ''); }).filter(Boolean);
          if (job.url && !data.hosts.length && !data.urls.length && !data.prefixes.length) throw new Error('empty list');
          if (!job.url && !job.gzip && job.file && !fs.existsSync(job.file)) writePrivate(job.file, JSON.stringify(data));
          value = { data: indexList(data, job.schemeLess), at: data.at };
        }
      } else if (job.op === 'loadGoogle') {
        const db = readJson(job.file, MAX) || (job.legacy && readJson(job.legacy, MAX)); googleAt = db?.at || null;
        tables = (db?.tables || []).flatMap(t => {
          try {
            if (db.v === 1 && (!Array.isArray(t.entries) || !t.entries.every(h => typeof h === 'string' && /^[a-f\d]{8}$/.test(h)))) return [];
            const entries = db.v === 1 ? Buffer.from(t.entries.join(''), 'hex') : Buffer.from(t.entries, 'base64');
            if (![1, 2].includes(db.v) || !TYPES.includes(t.threatType) || t.threatEntryType !== 'URL' || entries.length % 4 || entries.length > 16000000 || digest(entries).toString('base64') !== t.checksum) return [];
            for (let i = 4; i < entries.length; i += 4) if (entries.readUInt32BE(i) <= entries.readUInt32BE(i - 4)) return [];
            return [{ ...t, entries }];
          } catch { return []; }
        });
        if (db && !fs.existsSync(job.file)) writePrivate(job.file, JSON.stringify({ v: 2, at: db.at, next: db.next, tables: tables.map(t => ({ ...t, entries: t.entries.toString('base64') })) }));
        value = { tables: sharedTables(), at: db?.at, next: db?.next || 0 };
      } else if (job.op === 'google') {
        try {
          const osPlat = platformEnum(job.platform);
          const available = JSON.parse(await request(job.endpoint + 'threatLists?key=' + encodeURIComponent(job.key)));
          const wanted = (available.threatLists || []).filter(t => TYPES.includes(t.threatType) && t.threatEntryType === 'URL' && ([osPlat, 'ANY_PLATFORM'].includes(t.platformType) || (t.threatType === 'POTENTIALLY_HARMFUL_APPLICATION' && t.platformType === 'ANDROID')));
          const count = tables.length;
          tables = tables.filter(t => wanted.some(w => tableId(w) === tableId(t)));
          if (tables.length !== count && job.file) writePrivate(job.file, JSON.stringify({ v: 2, at: googleAt, next: 0, tables: tables.map(t => ({ ...t, entries: t.entries.toString('base64') })) }));
          const body = { client, listUpdateRequests: wanted.map(t => ({ ...t, state: tables.find(o => tableId(o) === tableId(t))?.state || '', constraints: { supportedCompressions: ['RAW'], maxUpdateEntries: 1000000, maxDatabaseEntries: 4000000 } })) };
          const result = wanted.length ? JSON.parse(await request(job.endpoint + 'threatListUpdates:fetch?key=' + encodeURIComponent(job.key), body)) : { listUpdateResponses: [], minimumWaitDuration: '3600s' };
          if (wanted.length && !result.listUpdateResponses?.length) throw new Error('empty update');
          const next = [...tables];
          for (const update of result.listUpdateResponses) {
            const id = tableId(update), i = next.findIndex(t => tableId(t) === id);
            if (!wanted.some(t => tableId(t) === id)) throw new Error('unexpected threat list');
            try { const t = applyUpdate(i < 0 ? null : next[i], update); if (i < 0) next.push(t); else next[i] = t; }
            catch { const old = tables.find(t => tableId(t) === id); if (old) old.state = ''; throw new Error('bad update'); }
          }
          const at = Date.now(), wait = at + Math.max(60000, seconds(result.minimumWaitDuration));
          if (job.file) writePrivate(job.file, JSON.stringify({ v: 2, at, next: wait, tables: next.map(t => ({ ...t, entries: t.entries.toString('base64') })) }));
          tables = next; googleAt = at; value = { tables: sharedTables(), at, next: wait };
        } catch { value = { tables: sharedTables(), failed: true }; }
      }
      parentPort.postMessage({ id: job.id, value });
    } catch { parentPort.postMessage({ id: job.id, error: 'invalid threat data' }); }
  }); });
}

let context = null, fixtures = null, database = null, warningVersion = 0;
const states = new Map(), sessions = new WeakMap(), warnings = new WeakMap(), watched = new WeakSet(), agents = new WeakSet();
const owners = require('./profiles').scoped(c => ({ dispose() { states.delete(c.profile.id); } }), { incognito: 'base' });
const baseOf = P => P?.incognito ? P.parent : P;
const prefs = P => { try { return require('./settings-store').of(P).get('safeBrowsing').enabled; } catch { return true; } };
const hydrate = tables => tables.map(t => ({ ...t, entries: Buffer.from(t.entries) }));
function stateOf(P) {
  P = baseOf(P);
  if (P && context) owners(P);
  const newProfile = !states.has(P?.id || '');
  if (newProfile) states.set(P?.id || '', { P });
  const start = s => s.ready.then(async () => {
    if (context && !context.isTest) await require('./first-web-page').ready;
    if (context && !context.isTest) await require('./keys').readyFor(P);
    if (context && database === s && prefs(P) && (!context.isTest || fixtures)) await refresh(P);
  }).catch(() => {});
  if (database) { if (newProfile) start(database); return database; }
  const root = context?.root || P?.dir, dir = root && path.join(root, 'Shared', 'safe-browsing');
  const s = database = { dir, lists: [], tables: [], updated: {}, fetched: {}, next: 0, failures: 0, fullNext: 0, full: new Map(), pending: new Map(), busy: null, ready: null };
  s.ready = (async () => {
    if (dir) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const l of LISTS) {
      const opts = { op: 'list', schemeLess: l.id === 'openphish' };
      const cached = dir && await worker({ ...opts, file: path.join(dir, l.id + '.json'), legacy: P?.dir && path.join(P.dir, 'safe-browsing', l.id + '.json') });
      const shipped = cached || context?.isTest ? null : await worker({ ...opts, file: path.join(__dirname, 'data', 'safe-browsing', l.id + '.txt.gz'), gzip: true });
      const data = cached || shipped;
      if (cached) s.fetched[l.id] = cached.at;
      if (data) { s.lists.push({ ...l, data: data.data }); s.updated[l.id] = data.at || null; }
    }
    const db = dir && await worker({ op: 'loadGoogle', file: path.join(dir, 'google.json'), legacy: P?.dir && path.join(P.dir, 'safe-browsing', 'google.json') });
    if (db) { s.tables = hydrate(db.tables); s.updated.google = db.at; s.next = db.next; }
  })().catch(() => {});
  start(s);
  return s;
}
const keyOf = P => fixtures?.key || require('./keys').get(SLOT, baseOf(P));
const endpoint = method => (fixtures?.google || GOOGLE) + method;
const client = { clientId: 'epoch-browser', clientVersion: '0.1.0' };
const backoff = (failures, random = Math.random()) => Math.min(2 ** Math.min(failures - 1, 10) * 15 * 60000 * (1 + random), 24 * HOUR);
async function googleRefresh(s, P) {
  const key = keyOf(P); if (!key || Date.now() < s.next) return;
  const result = await worker({ op: 'google', key, endpoint: fixtures?.google || GOOGLE, platform: fixtures?.platform || process.platform, file: s.dir && path.join(s.dir, 'google.json') });
  if (database !== s) return;
  s.tables = hydrate(result.tables); s.full.clear();
  if (result.failed) throw new Error('Google unavailable');
  s.updated.google = result.at; s.next = result.next; s.failures = 0;
}
async function refresh(P) {
  const s = stateOf(P); await s.ready;
  if (database !== s) return;
  if (s.busy) return s.busy;
  if (context?.isTest && !fixtures) return;
  s.busy = (async () => {
    await Promise.allSettled(LISTS.map(async l => {
      if (s.fetched[l.id] && Date.now() - s.fetched[l.id] < PERIOD) return;
      if (context?.isTest && !fixtures?.urls?.[l.id]) throw new Error('missing fixture');
      const data = await worker({ op: 'list', url: fixtures?.urls?.[l.id] || l.url, schemeLess: l.id === 'openphish', file: s.dir && path.join(s.dir, l.id + '.json') });
      if (!data || database !== s) return;
      s.lists = [...s.lists.filter(x => x.id !== l.id), { ...l, data: data.data }]; s.updated[l.id] = data.at; s.fetched[l.id] = data.at;
    }));
    if (database !== s) return;
    try { const keyed = [P, ...[...states.values()].map(x => x.P)].find(p => prefs(p) && keyOf(p)); await googleRefresh(s, keyed || P); } catch { s.next = Date.now() + backoff(++s.failures); }
  })().finally(() => { s.busy = null; });
  return s.busy;
}
async function check(url, P, ses, { agent = false, download = false, mainFrame = false, wc = null } = {}) {
  if (!canonical(url)) return null;
  if (!agent && !download && ses && sessions.get(ses)?.has(url)) return null;
  if (prefs(P)) {
    const s = stateOf(P); await s.ready;
    const local = localMatch(url, s.lists); if (local) return local;
    if (keyOf(P) && (!context?.isTest || fixtures)) {
      const hits = prefixHits(url, s.tables);
      if (hits.length) {
        const prefixes = [...new Set(hits.map(h => h.prefix))].sort(), cacheKey = prefixes.join(',');
        let cached = s.full.get(cacheKey);
        if (cached?.matches.some(m => hits.some(h => h.hash === m.hash && tableId(h.table) === m.id) && m.until > Date.now())) return { host: canonical(url).host, list: 'Google Safe Browsing' };
        if (!cached || cached.until <= Date.now() || cached.matches.some(m => m.until <= Date.now())) {
          if (s.pending.has(cacheKey) || Date.now() >= s.fullNext) {
            if (!s.pending.has(cacheKey)) s.pending.set(cacheKey, (async () => {
              try {
                const r = JSON.parse(await request(endpoint('fullHashes:find') + '?key=' + encodeURIComponent(keyOf(P)), {
                  client, clientStates: s.tables.map(t => t.state).filter(Boolean), threatInfo: { threatTypes: TYPES,
                    platformTypes: [...new Set(s.tables.map(t => t.platformType))], threatEntryTypes: ['URL'],
                    threatEntries: prefixes.map(h => ({ hash: Buffer.from(h, 'hex').toString('base64') })) }
                }, 5000));
                s.fullNext = Date.now() + seconds(r.minimumWaitDuration);
                cached = { matches: (r.matches || []).map(m => ({ hash: Buffer.from(m.threat?.hash || '', 'base64').toString('hex'), id: tableId(m), until: Date.now() + seconds(m.cacheDuration) })), until: Date.now() + seconds(r.negativeCacheDuration) };
                if (s.full.size >= 500) s.full.delete(s.full.keys().next().value);
                s.full.set(cacheKey, cached); return cached;
              } catch { s.fullNext = Date.now() + 60000; return null; }
            })().finally(() => s.pending.delete(cacheKey)));
            cached = await s.pending.get(cacheKey);
          } else cached = null;
        }
        if (cached && hits.some(h => cached.matches.some(m => m.hash === h.hash && m.id === tableId(h.table) && m.until >= Date.now()))) return { host: canonical(url).host, list: 'Google Safe Browsing' };
      }
    }
  }
  if (mainFrame && !download) {
    const bw = require('./blocker').badwareHit(url, P, wc);
    if (bw) return bw;
  }
  return null;
}
function safetyError(hit) { return Object.assign(new Error(`Dangerous site · ${hit.host} · ${hit.list}`), { code: 'dangerous-site' }); }
function assertPage(wc, since = -1) { const w = warnings.get(wc); if (w && w.version > since) throw safetyError(w.hit); }
async function agentCheck(url, P, wc) {
  const hit = await check(url, P, wc?.session, { agent: true, mainFrame: true, wc });
  if (hit) { if (wc) show(wc, url, hit); throw safetyError(hit); }
}
const navigations = new WeakMap();
function show(wc, url, hit, subframe = false) {
  if (!wc || wc.isDestroyed()) return;
  const prev = warnings.get(wc);
  if (prev && (prev.pending || wc.getURL().startsWith(WARNING))) return;
  const nav = navigations.get(wc), top = nav?.top || wc.getURL();
  let back = nav?.top === url ? nav.previous : wc.getURL();
  const resume = subframe ? top : url;
  if (subframe) { try { const h = wc.navigationHistory; back = h.getEntryAtIndex(h.getActiveIndex() - 1)?.url || ''; } catch { back = ''; } }
  const token = crypto.randomBytes(16).toString('hex');
  warnings.set(wc, { url, resume, displayUrl: subframe ? resume : url, hit, back: back?.startsWith(WARNING) ? prev?.back || '' : back, token, input: 0, pending: true, version: ++warningVersion });
  const w = warnings.get(wc);
  const q = new URLSearchParams({ host: hit.host, list: hit.list, token, url, resume, back: w.back || '', display: w.displayUrl });
  const version = nav?.version;
  setImmediate(() => {
    if (wc.isDestroyed() || warnings.get(wc)?.token !== token) return;
    if (nav && nav.version !== version) { warnings.delete(wc); return; }
    wc.stop(); wc.loadURL(WARNING + '?' + q).catch(() => {});
  });
}
function watch(P, wc) {
  if (!wc || watched.has(wc)) return;
  watched.add(wc);
  const nav = { top: wc.getURL(), previous: '', version: 0 }; navigations.set(wc, nav);
  if (P && prefs(P)) stateOf(P);
  const armWarning = (url, committed = false) => {
    if (!url.startsWith(WARNING)) return;
    const existing = warnings.get(wc), token = new URL(url).searchParams.get('token');
    if (existing?.token === token) { if (committed) existing.pending = false; return; }
    // History/session restore can revisit an old token after its live entry was consumed. Re-arm its host warning.
    const q = new URL(url).searchParams, host = q.get('host') && canonical('https://' + q.get('host'))?.host;
    if (!host || !/^[a-f\d]{32}$/.test(q.get('token') || '')) { wc.loadURL('about:blank').catch(() => {}); return; }
    const httpUrl = value => { try { const u = new URL(value); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; } };
    const urlOfHit = canonical(q.get('url'))?.host === host ? httpUrl(q.get('url')) : 'https://' + host + '/';
    const resume = httpUrl(q.get('resume')) || urlOfHit;
    warnings.set(wc, { url: urlOfHit, resume, displayUrl: httpUrl(q.get('display')) || urlOfHit, hit: { host, list: q.get('list') || 'Safe Browsing' }, back: httpUrl(q.get('back')), token: q.get('token'), input: 0, pending: !committed, version: ++warningVersion });
  };
  const backstop = (url, main) => {
    if (!/^https?:/i.test(url) || (warnings.has(wc) && (warnings.get(wc).pending || wc.getURL().startsWith(WARNING)))) return;
    const version = nav.version;
    check(url, P, wc.session, { agent: agents.has(wc) || !!require('./ghost').ownerOf(wc), mainFrame: !!main, wc }).then(hit => {
      if (hit && !wc.isDestroyed() && nav.version === version) show(wc, url, hit, !main);
    }).catch(() => {});
  };
  wc.on('did-start-navigation', (_e, url, _inPlace, main) => {
    if (main) {
      armWarning(url);
      nav.version++;
      if (/^https?:/i.test(url)) warnings.delete(wc); // also one whose page never showed: the tab has moved on
      if (!url.startsWith(WARNING)) { nav.previous = nav.top.startsWith(WARNING) ? nav.previous : nav.top; nav.top = url; }
    }
    backstop(url, main);
  });
  wc.on('did-frame-navigate', (_e, url, _status, _text, main) => {
    if (main) armWarning(url, true);
    if (main && /^https?:/i.test(url) && nav.top !== url) { nav.previous = nav.top; nav.top = url; nav.version++; warnings.delete(wc); } // redirected: the old address's warning must not stop this one's check
    backstop(url, main);
  });
  wc.on('did-navigate', (_e, url) => {
    if (url.startsWith(WARNING)) armWarning(url, true);
    else if (!(warnings.get(wc)?.pending && warnings.get(wc).resume === url)) warnings.delete(wc); // the flagged page itself can still show first (its service worker or the back cache had it)
  });
  wc.on('input-event', (_e, i) => { const w = warnings.get(wc); if (w && ['mouseDown', 'keyDown', 'rawKeyDown'].includes(i.type)) w.input = Date.now(); });
  wc.on('will-navigate', (e, positional) => {
    const target = e.url || positional, w = warnings.get(wc);
    if (!target?.startsWith(WARNING + '?action=')) return;
    e.preventDefault();
    // No IPC or page-provided target: an owner gesture and an unguessable token bind the link to this warning only.
    if (!w || !wc.getURL().startsWith(WARNING) || !w.input || Date.now() - w.input > 1500) return;
    const u = new URL(target); if (u.searchParams.get('token') !== w.token) return;
    w.input = 0;
    if (u.searchParams.get('action') === 'continue') { if (!sessions.has(wc.session)) sessions.set(wc.session, allowList()); sessions.get(wc.session).add(w.url); warnings.delete(wc); const m = require('./tabs').managerOf(wc); if (m) m.navigate(m.idOf(wc), w.resume); else wc.loadURL(w.resume).catch(() => {}); }
    else if (u.searchParams.get('action') === 'back') { warnings.delete(wc); wc.loadURL(/^https?:/i.test(w.back) ? w.back : 'about:blank').catch(() => {}); }
  });
}
/** Called by blocker's sole onBeforeRequest listener, including redirects. */
async function beforeRequest(P, ses, d) {
  if (!['mainFrame', 'subFrame', 'object'].includes(d.resourceType)) return null;
  let wc = d.webContents;
  if (!wc && d.webContentsId >= 0) { try { wc = require('electron').webContents.fromId(d.webContentsId); } catch {} }
  const agent = !!wc && (agents.has(wc) || !!require('./ghost').ownerOf(wc));
  const hit = await check(d.url, P, ses, { agent, mainFrame: d.resourceType === 'mainFrame', wc });
  if (!hit) return null;
  if (wc) { watch(P, wc); show(wc, d.url, hit, d.resourceType !== 'mainFrame'); }
  return { cancel: true };
}
const backgroundRefresh = async P => {
  if (context && !context.isTest) await require('./first-web-page').ready;
  return refresh(P).catch(() => {});
};
function register(ctx) {
  context = ctx;
  ctx.handle('safe-browsing:status', (_p, { profile } = {}) => { const s = stateOf(profile); return { ok: true, lists: [...LISTS.map(l => ({ name: l.name, at: s.updated[l.id] || null })), ...(keyOf(profile) ? [{ name: 'Google Safe Browsing', at: s.updated.google || null }] : [])] }; }, 'settings');
  require('./settings-store').onAnyChange((P, key, value) => { if (key === 'safeBrowsing' && value.enabled) backgroundRefresh(P); });
  require('./keys').onChange(slot => { if (slot === SLOT) for (const s of states.values()) { if (!prefs(s.P)) continue; const db = stateOf(s.P); db.next = 0; db.fullNext = 0; db.full.clear(); backgroundRefresh(s.P); } });
  const start = () => { const timer = setInterval(() => { for (const s of states.values()) if (prefs(s.P)) backgroundRefresh(s.P); }, 15 * 60000); timer.unref(); };
  if (ctx.isTest) start(); else require('./first-web-page').ready.then(start);
}
module.exports = { markAgent(wc, on) { if (on) agents.add(wc); else agents.delete(wc); }, register, beforeRequest, watch, check, agentCheck, assertPage, warningVersion: () => warningVersion, clearWarning: wc => warnings.delete(wc), warningOf: wc => warnings.get(wc), safetyError, canonical, expressions, parseList, localMatch, indexList, applyUpdate, prefixHits, allowList, refresh, platformEnum, SLOT, TYPES, WARNING,
  _fixtures(f) { if (!context?.isTest) throw new Error('test mode only'); fixtures = f; database = null; states.clear(); },
  _state: stateOf };

// Plain Node: fixture feeds and a fake Google server only; no Electron, Keychain or external network.
if (isMainThread && require.main === module) (async () => {
  const assert = require('node:assert'), os = require('node:os'), http = require('node:http');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-safe-')), P = { id: 'safe-test', dir };
  const settings = require('./settings-store'); let enabled = true;
  settings.of = () => ({ get: () => ({ enabled }) });
  const vector = [
    ['HTTP://ExAmple.COM.:80/a/../b#x', 'http://example.com/b'],
    ['https://bücher.example//a/%252e%252e/b?q=%2525#x', 'https://xn--bcher-kva.example/b?q=%25'],
    ['http://0x7f.1/%252525', 'http://127.0.0.1/%25'],
    ['http://example.com/a/%23b?q=%0a', 'http://example.com/a/%23b?q=%0A'],
    ['http://example.com/a/b/..', 'http://example.com/a/'],
    ['https://example.com:443/a?b', 'https://example.com/a?b']
  ];
  for (const [input, want] of vector) assert.equal(canonical(input)?.url, want, input);
  for (const u of ['file:///x', 'javascript:alert(1)', 'junk']) assert.equal(canonical(u), null);
  const data = parseList('# ignored\nBad.test\n0.0.0.0 other.test\nhttp://url.test/a#frag\n||mirror.test^$all\n||shared.test/payload.exe^$all\n@@||good.test^\n||script.test^$script\n');
  assert.deepEqual(data.hosts, ['bad.test', 'other.test', 'mirror.test']);
  const lists = [{ name: 'Fixture', data: indexList(data) }];
  for (const u of ['https://BAD.TEST./', 'http://child.bad.test/', 'http://url.test/a', 'https://shared.test/payload.exe?download', 'http://child.shared.test:8080/payload.exe']) assert.ok(localMatch(u, lists), u);
  for (const u of ['https://notbad.test/', 'http://url.test/b', 'https://url.test/a', 'https://shared.test/', 'https://shared.test/payload.exe.html', 'https://script.test/']) assert.equal(localMatch(u, lists), null, u);
  const pathological = ['http://bad.test/?' + 'a'.repeat(17000), 'http://bad.test/a%' + '25'.repeat(1100) + '41', 'http:////bad.test./', 'http:bad.test', 'http://' + 'a'.repeat(17000) + '@bad.test./', ' '.repeat(17000) + 'http://bad.test/'];
  for (const url of pathological) {
    assert.equal(canonical(url)?.host, 'bad.test', 'HTTP normalization always retains a checkable host');
    assert.ok(expressions(url).includes('bad.test/'));
    assert.ok(localMatch(url, lists), 'pathological URLs still match local hosts');
  }
  const phishList = [{ name: 'OpenPhish', data: indexList(parseList('http://phish.test/login', true), true) }];
  for (const url of ['http://phish.test/login', 'https://phish.test/login', 'http://phish.test/login?x=1', 'https://phish.test/login/']) assert.ok(localMatch(url, phishList), url);
  for (const url of ['https://phish.test/other', 'https://phish.test/logins', 'https://child.phish.test/login']) assert.equal(localMatch(url, phishList), null, url);
  const longPath = 'https://child.shared.test/' + '/a?&'.repeat(4096), clock = performance.now();
  for (let i = 0; i < 100; i++) localMatch(longPath, lists);
  assert.ok(performance.now() - clock < 1000, '100 pathological iframe checks stay below one second');
  assert.equal(lists[0].data.maxPrefix, 'shared.test/payload.exe'.length);
  assert.throws(() => parseList('<html>denied</html>'));
  const allow = allowList(); allow.add('https://BAD.TEST.:443/a');
  assert.ok(allow.has('http://bad.test/b')); assert.ok(!allow.has('https://child.bad.test/'));
  assert.ok(!allowList().has('https://bad.test/'), 'a new session has no bypass');
  assert.ok(expressions('http://a.b.c.d.e.f.g/x/y/z/file?q=1').includes('c.d.e.f.g/x/y/'));
  assert.equal(expressions('http://a.b.c.d.e.f.g/x/y/z/file?q=1').length, 30);
  const target = 'http://google.test/payload', full = digest('google.test/payload'), prefix = full.subarray(0, 4), collision = digest('google.test/clean');
  const hostPlatform = platformEnum();
  const table = { threatType: 'MALWARE', platformType: hostPlatform, threatEntryType: 'URL' };
  const tables = TYPES.map(threatType => ({ threatType, platformType: threatType === 'POTENTIALLY_HARMFUL_APPLICATION' ? 'ANDROID' : threatType === 'SOCIAL_ENGINEERING' ? 'ANY_PLATFORM' : hostPlatform, threatEntryType: 'URL' }));
  const update = { ...table, responseType: 'FULL_UPDATE', newClientState: 'state1', additions: [{ compressionType: 'RAW', rawHashes: { prefixSize: 4, rawHashes: prefix.toString('base64') } }], checksum: { sha256: digest(prefix).toString('base64') } };
  const db = applyUpdate(null, update);
  assert.equal(prefixHits(target, [db])[0].hash, full.toString('hex'));
  assert.equal(prefixHits('https://safe.test/', [db]).length, 0);
  assert.throws(() => applyUpdate(db, { ...update, checksum: { sha256: 'invalid' } }));
  const partial = { ...table, responseType: 'PARTIAL_UPDATE', newClientState: 'state2', removals: [{ compressionType: 'RAW', rawIndices: { indices: [0] } }], checksum: { sha256: digest('').toString('base64') } };
  assert.deepEqual(applyUpdate(db, partial).entries, Buffer.alloc(0));
  assert.throws(() => applyUpdate(null, partial));
  assert.throws(() => applyUpdate(db, { ...partial, removals: [{ compressionType: 'RAW', rawIndices: { indices: [2] } }] }));
  const sorted = Buffer.from('0000000001020304ffffffff', 'hex');
  const unordered = Buffer.from('ffffffff010203040000000001020304', 'hex');
  const many = applyUpdate(null, { ...update, additions: [{ compressionType: 'RAW', rawHashes: { prefixSize: 4, rawHashes: unordered.toString('base64') } }], checksum: { sha256: digest(sorted).toString('base64') } });
  assert.deepEqual(many.entries, sorted, 'compact tables sort and deduplicate four-byte prefixes');
  for (const n of [0, 0x01020304, 0xffffffff]) assert.ok(hasPrefix(many.entries, n));
  for (const n of [1, 0x01020303, 0xfffffffe]) assert.ok(!hasPrefix(many.entries, n));
  const removed = Buffer.from('00000000ffffffff', 'hex');
  assert.deepEqual(applyUpdate(many, { ...partial, checksum: { sha256: digest(removed).toString('base64') }, removals: [{ compressionType: 'RAW', rawIndices: { indices: [1] } }] }).entries, removed);
  let fullCalls = 0, updateCalls = 0, failFeeds = false, hangFull = false, failGoogle = false, offered = tables;
  const posts = [];
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/urlhaus') { res.statusCode = failFeeds ? 503 : 200; return res.end('bad.test\n'); }
    if (req.url === '/openphish') return res.end('http://phish.test/login\n');
    if (req.url.startsWith('/threatLists?')) return res.end(JSON.stringify({ threatLists: offered }));
    posts.push({ url: req.url, body });
    if (req.url.startsWith('/threatListUpdates:fetch?')) { updateCalls++; if (failGoogle) { res.statusCode = 503; return res.end('{}'); } const want = offered.filter(t => [platformEnum(fixtures?.platform), 'ANY_PLATFORM'].includes(t.platformType) || (t.threatType === 'POTENTIALLY_HARMFUL_APPLICATION' && t.platformType === 'ANDROID')); assert.deepEqual(body.listUpdateRequests.map(tableId), want.map(tableId)); assert.ok(body.listUpdateRequests.every(t => t.constraints.supportedCompressions.join() === 'RAW')); return res.end(JSON.stringify({ minimumWaitDuration: '3600s', listUpdateResponses: want.map(t => ({ ...update, ...t })) })); }
    if (req.url.startsWith('/fullHashes:find?')) {
      fullCalls++; if (hangFull) return;
      assert.ok(body.threatInfo.threatEntries.every(e => !e.url && Buffer.from(e.hash, 'base64').length === 4));
      return res.end(JSON.stringify({ negativeCacheDuration: '300s', matches: [{ ...table, threat: { hash: full.toString('base64') }, cacheDuration: '300s' }] }));
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/`, realFetch = globalThis.fetch;
  globalThis.fetch = (url, opts) => { assert.equal(new URL(url).hostname, '127.0.0.1'); return realFetch(url, opts); };
  try {
    register({ isTest: true, handle() {} });
    module.exports._fixtures({ urls: { urlhaus: base + 'urlhaus', openphish: base + 'openphish' }, google: base, key: 'fake-google-key-for-tests' });
    await refresh(P);
    for (const url of pathological) assert.equal((await check(url, P)).list, 'URLhaus');
    assert.equal((await check('http://bad.test/', P)).list, 'URLhaus');
    assert.equal((await check('http://phish.test/login', P)).list, 'OpenPhish');
    assert.equal(await check('https://ordinary.test/', P), null); assert.equal(fullCalls, 0);
    assert.ok((await Promise.all(Array.from({ length: 12 }, () => check(target, P)))).every(hit => hit?.list === 'Google Safe Browsing'));
    assert.equal(fullCalls, 1, 'concurrent full hash requests merge');
    await check(target, P); assert.equal(fullCalls, 1, 'full hash cache');
    await refresh(P); assert.equal(updateCalls, 1, 'minimum update wait');
    const ses = {}, allowed = allowList(); allowed.add('https://bad.test/'); sessions.set(ses, allowed);
    assert.equal(await check('https://bad.test/', P, ses), null);
    // The actual no-preload warning links: no synthetic bypass, wrong token or session leakage.
    const { EventEmitter } = require('node:events');
    const wc = new EventEmitter(); let current = 'http://previous.test/';
    Object.assign(wc, { session: {}, isDestroyed: () => false, getURL: () => current, stop() {}, loadURL: async u => { current = u; wc.emit('did-navigate', {}, u); } });
    watch(P, wc); show(wc, 'https://bad.test/', { host: 'bad.test', list: 'URLhaus' });
    await new Promise(r => setImmediate(r));
    assert.ok(current.startsWith(WARNING)); assert.throws(() => assertPage(wc), { code: 'dangerous-site' });
    const baseline = warningVersion;
    assert.doesNotThrow(() => assertPage(wc, baseline), 'pre-existing warnings do not stop a new agent run');
    const oldWarning = current;
    const token = warnings.get(wc).token, action = (what, t = token) => wc.emit('will-navigate', { url: WARNING + '?action=' + what + '&token=' + t, preventDefault() {} });
    action('continue'); assert.ok(!sessions.has(wc.session), 'a script has no input event');
    wc.emit('input-event', {}, { type: 'mouseDown' }); action('continue', 'wrong'); assert.ok(!sessions.has(wc.session));
    action('back'); assert.equal(current, 'http://previous.test/');
    show(wc, 'https://bad.test/', { host: 'bad.test', list: 'URLhaus' }); await new Promise(r => setImmediate(r));
    wc.emit('input-event', {}, { type: 'rawKeyDown' }); action('continue', warnings.get(wc).token);
    assert.equal(current, 'https://bad.test/'); assert.ok(sessions.get(wc.session).has('http://bad.test/elsewhere'));
    // Back to a consumed warning must re-arm both owner actions, including keyboard input.
    current = oldWarning; wc.emit('did-start-navigation', {}, current, false, true);
    assert.ok(warnings.has(wc), 'history warning is armed before the address/session update');
    wc.emit('did-navigate', {}, current);
    assert.throws(() => assertPage(wc, baseline), { code: 'dangerous-site' }, 'a warning raised after the run starts stops it');
    wc.emit('input-event', {}, { type: 'rawKeyDown' }); action('back', warnings.get(wc).token);
    assert.equal(current, 'http://previous.test/');
    current = oldWarning; wc.emit('did-start-navigation', {}, current, false, true);
    assert.ok(warnings.has(wc), 'history warning is armed before the address/session update');
    wc.emit('did-navigate', {}, current);
    wc.emit('input-event', {}, { type: 'rawKeyDown' }); action('continue', warnings.get(wc).token);
    assert.equal(current, 'https://bad.test/');

    const fakeWc = () => {
      const w = new EventEmitter(); let at = 'https://top.test/';
      Object.assign(w, { session: {}, isDestroyed: () => false, getURL: () => at, stop() {}, loadURL: async url => { at = url; w.emit('did-navigate', {}, url); } });
      watch(P, w); return w;
    };
    const object = fakeWc();
    assert.deepEqual(await beforeRequest(P, object.session, { resourceType: 'object', url: 'https://bad.test/object', webContents: object }), { cancel: true });
    await new Promise(r => setImmediate(r));
    assert.equal(warnings.get(object).displayUrl, 'https://top.test/', 'embedded objects keep the top-level URL');
    for (const event of ['did-start-navigation', 'did-frame-navigate']) {
      const w = fakeWc();
      if (event === 'did-start-navigation') w.emit(event, {}, 'https://bad.test/restored', false, true);
      else w.emit(event, {}, 'https://bad.test/restored', 200, 'OK', true);
      await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
      assert.ok(w.getURL().startsWith(WARNING), event + ' catches a navigation without webRequest');
      const token = warnings.get(w).token;
      w.emit('did-frame-navigate', {}, 'https://bad.test/restored', 200, 'OK', true);
      await new Promise(r => setImmediate(r));
      assert.equal(warnings.get(w).token, token, 'no duplicate warning');
    }
    const leaving = fakeWc();
    show(leaving, 'https://bad.test/old', { host: 'bad.test', list: 'URLhaus' }); await new Promise(r => setImmediate(r));
    leaving.emit('did-start-navigation', {}, 'https://bad.test/new', false, true);
    await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
    assert.equal(warnings.get(leaving).url, 'https://bad.test/new', 'backstops also check navigation away from a warning');
    const moved = fakeWc(); // the page leaves while the danger page is still loading: nothing of that warning stays
    moved.loadURL = async () => {};
    show(moved, 'https://bad.test/frame', { host: 'bad.test', list: 'URLhaus' }, true); await new Promise(r => setImmediate(r));
    assert.ok(warnings.get(moved).pending);
    moved.emit('did-start-navigation', {}, 'https://top.test/fake', false, true); moved.emit('did-navigate', {}, 'https://top.test/fake');
    await new Promise(r => setImmediate(r)); assert.equal(warnings.get(moved), undefined, 'a warning the tab left behind is dropped');
    const settle = async () => { for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r)); };
    for (const [at, why] of [['https://bad.test/kept', 'a flagged page its service worker kept still gives way to the warning'], ['https://bad.test/next', 'and so does the page it redirects to']]) {
      const kept = fakeWc();
      kept.emit('did-start-navigation', {}, 'https://bad.test/kept', false, true); for (let i = 0; i < 50 && !warnings.has(kept); i++) await null; // the check answers before the page shows
      kept.emit('did-frame-navigate', {}, at, 200, 'OK', true); kept.emit('did-navigate', {}, at); await settle();
      assert.ok(kept.getURL().startsWith(WARNING), why); assert.equal(warnings.get(kept).url, at, why);
    }
    const stale = fakeWc();
    stale.emit('did-start-navigation', {}, 'https://bad.test/', false, true);
    stale.emit('did-start-navigation', {}, 'https://safe.test/', false, true);
    await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
    assert.equal(warnings.get(stale), undefined, 'an old asynchronous check cannot overwrite a newer navigation');


    assert.ok(await check('https://bad.test/', P, ses, { agent: true }), 'an agent cannot use the owner bypass');
    assert.ok(await check('https://bad.test/', P, ses, { download: true }), 'downloads cannot use the owner bypass');
    await assert.rejects(() => agentCheck(target, P), { code: 'dangerous-site' });
    const s = stateOf(P); s.tables[0] = applyUpdate(null, { ...update, additions: [{ compressionType: 'RAW', rawHashes: { prefixSize: 4, rawHashes: collision.subarray(0, 4).toString('base64') } }], checksum: { sha256: digest(collision.subarray(0, 4)).toString('base64') } });
    assert.equal(await check('http://google.test/clean', P), null, 'a prefix collision is not a full hash match');
    assert.ok(!JSON.stringify(posts).includes('google.test'), 'only prefixes leave the machine');
    enabled = false; assert.equal(await check('https://bad.test/', P), null); enabled = true;
    s.fetched.urlhaus = 0; failFeeds = true; await refresh(P);
    assert.ok(await check('http://bad.test/', P), 'failed refresh retains the last good list');
    assert.equal(fs.statSync(path.join(dir, 'Shared', 'safe-browsing', 'google.json')).mode & 0o777, 0o600);
    const cached = JSON.parse(fs.readFileSync(path.join(dir, 'Shared', 'safe-browsing', 'google.json'))); assert.equal(cached.tables[0].state, 'state1');
    assert.equal(stateOf({ id: 'other-profile', dir: dir + '-other' }), s, 'profiles share the same indexed lists and Google buffers');
    assert.equal(stateOf({ id: 'private', incognito: true, parent: P }), s, 'incognito shares threat data');
    assert.ok(Buffer.isBuffer(s.tables[0].entries));
    assert.ok(s.tables.slice(1).every(t => t.entries.buffer instanceof SharedArrayBuffer), 'worker and profiles use the same immutable prefix storage');
    assert.equal(s.tables[0].index, undefined, 'no per-table Set of hex strings');
    for (const [n, random, want] of [[1, 0, 900000], [2, 0.5, 2700000], [3, 0, 3600000], [20, 1, 24 * HOUR]]) assert.equal(backoff(n, random), want);
    offered = [table]; s.next = 0; await refresh(P);
    assert.deepEqual(s.tables.map(tableId), [tableId(table)], 'removed Google lists are dropped');
    offered = [
      { threatType: 'MALWARE', platformType: 'OSX', threatEntryType: 'URL' },
      { threatType: 'MALWARE', platformType: 'WINDOWS', threatEntryType: 'URL' },
      { threatType: 'SOCIAL_ENGINEERING', platformType: 'ANY_PLATFORM', threatEntryType: 'URL' },
      { threatType: 'POTENTIALLY_HARMFUL_APPLICATION', platformType: 'ANDROID', threatEntryType: 'URL' }
    ];
    fixtures.platform = 'win32'; s.next = 0; await refresh(P);
    assert.deepEqual(s.tables.map(tableId), ['MALWARE/WINDOWS/URL', 'SOCIAL_ENGINEERING/ANY_PLATFORM/URL', 'POTENTIALLY_HARMFUL_APPLICATION/ANDROID/URL'], 'win32 selects WINDOWS tables instead of OSX');
    delete fixtures.platform; offered = tables; s.next = 0; await refresh(P);
    failGoogle = true;
    for (let n = 1; n <= 2; n++) {
      s.next = 0; const before = Date.now(); await refresh(P);
      assert.equal(s.failures, n); assert.ok(s.next >= before + backoff(n, 0) && s.next <= Date.now() + backoff(n, 1));
    }
    failGoogle = false; s.next = 0; await refresh(P); assert.equal(s.failures, 0, 'successful update resets backoff');
    s.full.clear(); s.fullNext = 0; hangFull = true;
    const started = Date.now(), calls = fullCalls;
    const timeout = Promise.all([check(target, P), check(target, P)]);
    assert.equal((await check('https://bad.test/', P)).list, 'URLhaus', 'local lists run while Google is stalled');
    assert.deepEqual(await timeout, [null, null], 'only Google fails open at its deadline');
    assert.equal(fullCalls, calls + 1); assert.ok(Date.now() - started >= 4800 && Date.now() - started < 8000, 'full hash deadline is about five seconds');
    assert.equal(s.pending.size, 0, 'timed-out lookups leave no pending entry');
    hangFull = false;
    database = null; states.clear(); await stateOf(P).ready;
    assert.ok(await check('http://bad.test/', P), 'cached lists survive restart');
    // The first shared-cache startup imports an existing profile's cache entirely inside the worker.
    const legacyProfile = { id: 'legacy', dir: path.join(dir, 'legacy') };
    fs.mkdirSync(legacyProfile.dir);
    fs.renameSync(path.join(dir, 'Shared', 'safe-browsing'), path.join(legacyProfile.dir, 'safe-browsing'));
    const legacyFile = path.join(legacyProfile.dir, 'safe-browsing', 'google.json'), legacy = JSON.parse(fs.readFileSync(legacyFile));
    legacy.v = 1;
    for (const t of legacy.tables) { const b = Buffer.from(t.entries, 'base64'); t.entries = Array.from({ length: b.length / 4 }, (_, i) => b.subarray(i * 4, i * 4 + 4).toString('hex')); }
    fs.writeFileSync(legacyFile, JSON.stringify(legacy));
    context.root = dir; database = null; states.clear();
    await stateOf(legacyProfile).ready;
    assert.ok(await check('http://bad.test/', legacyProfile), 'legacy local lists migrate to the shared cache');
    assert.ok(Buffer.isBuffer(stateOf(legacyProfile).tables[0].entries), 'legacy Google prefixes load as a compact buffer');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'Shared', 'safe-browsing', 'google.json'))).v, 2);
    const keys = require('./keys'), realReady = keys.readyFor;
    const keyReads = [];
    try {
      keys.readyFor = async P => { keyReads.push(P.id); throw new Error('key read failed'); };
      context.isTest = false; database = null; states.clear();
      await stateOf(P).ready; await new Promise(r => setImmediate(r));
      assert.deepEqual(keyReads, [], 'background startup waits for the first web page before reading keys');
      require('./first-web-page').observe('https://quiet-launch.test/', true);
      await new Promise(r => setImmediate(r));
      assert.ok(keyReads.includes(P.id), 'startup key-read rejection is caught');
      const another = { id: 'another-key', dir }; stateOf(another); await new Promise(r => setImmediate(r));
      assert.ok(keyReads.includes(another.id), 'each profile initializes its own key over shared data');
    } finally { keys.readyFor = realReady; context.isTest = true; }
    const realGet = keys.get, fixtureKey = fixtures.key;
    try {
      fixtures.key = null; keys.get = () => { throw new Error('key store unavailable'); };
      stateOf(P).next = 0;
      await assert.doesNotReject(() => backgroundRefresh(P), 'scheduled refresh rejection is caught');
    } finally { keys.get = realGet; fixtures.key = fixtureKey; }
    const headings = fs.readFileSync(path.join(__dirname, 'pages', 'settings.html'), 'utf8');
    assert.deepEqual([...headings.matchAll(/<h2[^>]*><button class="section-toggle"[^>]*><span class="n">(\d+)<\/span>/g)].map(m => Number(m[1])), Array.from({ length: 36 }, (_, i) => i + 1), 'Settings sections keep consecutive numbers');
    console.log('safe browsing self-check ok');
  } finally { globalThis.fetch = realFetch; server.closeAllConnections(); await new Promise(r => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
