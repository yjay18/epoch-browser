// One-time move to the profile's Home session. Old Chromium partitions stay on disk for recovery.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { readJson, writePrivate } = require('./store');
const FILE = 'space-merge.json', MAX_PARTITIONS = 256, MAX_COOKIES = 100000;
const running = new Map();

function legacyPartition(P, id) { return P.id === 'default' ? 'persist:space-' + id : `persist:p-${P.id}-${id}`; }
/** Only this profile's real directories, including removed spaces, pins and apps. Never follow symlinks. */
function partitions(P, root) {
  const prefix = P.id === 'default' ? 'space-' : `p-${P.id}-`;
  const match = name => (name.startsWith(prefix) && /^[a-z0-9]{1,16}$/.test(name.slice(prefix.length)))
    || (name.startsWith(`panel-${P.id}-`) && /^[a-z0-9]{1,32}$/.test(name.slice(`panel-${P.id}-`.length)))
    || (name.startsWith(`site-app-${P.id}-`) && /^[a-f0-9]{32}$/.test(name.slice(`site-app-${P.id}-`.length)));
  let dirs;
  try { dirs = fs.readdirSync(path.join(root, 'Partitions'), { withFileTypes: true }); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return dirs.filter(d => d.isDirectory() && match(d.name)).map(d => 'persist:' + d.name).sort();
}
const cookieKey = c => JSON.stringify([c.name, c.domain.replace(/^\./, '').toLowerCase(), c.path || '/']);
function cookieDetails(c, now) {
  if (!c || typeof c.name !== 'string' || typeof c.value !== 'string' || typeof c.domain !== 'string'
    || (!/^\.?[a-z0-9._-]+$/i.test(c.domain) && require('node:net').isIP(c.domain.replace(/^\[|\]$/g, '')) !== 6) || (c.expirationDate !== undefined && (!Number.isFinite(c.expirationDate) || c.expirationDate <= now))) return null;
  const domain = c.domain.replace(/^\./, ''), host = require('node:net').isIP(domain) === 6 ? '[' + domain + ']' : domain, p = c.path || '/';
  if (!p.startsWith('/') || /[\x00-\x1f\x7f]/.test(p)) return null;
  return { url: `${c.secure ? 'https' : 'http'}://${host}${p}`, name: c.name, value: c.value, path: p,
    ...(c.hostOnly === true || (!c.domain.startsWith('.') && c.hostOnly !== false) ? {} : { domain: c.domain }),
    secure: !!c.secure, httpOnly: !!c.httpOnly, ...(c.sameSite ? { sameSite: c.sameSite } : {}),
    ...(c.expirationDate === undefined ? {} : { expirationDate: c.expirationDate }) };
}
/** Conflict = keep Home; every successful set becomes a conflict on a retry after a crash. */
async function mergeCookies(shared, sources, { now = Date.now() / 1000, cap = MAX_COOKIES } = {}) {
  const current = await shared.cookies.get({});
  if (current.length > cap) throw new Error('Cookie migration limit');
  const seen = new Set(current.map(cookieKey)); let count = current.length, added = 0;
  for (const source of sources) {
    const cookies = await source.cookies.get({});
    count += cookies.length;
    if (count > cap) throw new Error('Cookie migration limit');
    for (const c of cookies) {
      const details = cookieDetails(c, now);
      if (!details || seen.has(cookieKey(c))) continue;
      await shared.cookies.set(details); seen.add(cookieKey(c)); added++;
    }
  }
  return added;
}
/** Validated history entries; sum visits and decayed frecency, prefer the latest meaningful title. */
function mergeHistory(entries) {
  const byUrl = new Map(), half = 30 * 86400000;
  const real = e => e.title && e.title !== new URL(e.url).host && e.title !== e.url;
  for (const e of entries) {
    const old = byUrl.get(e.url);
    if (!old) { byUrl.set(e.url, { ...e }); continue; }
    const last = Math.max(old.last, e.last), newer = e.last >= old.last ? e : old, older = newer === e ? old : e;
    const title = real(newer) ? newer.title : real(older) ? older.title : newer.title;
    byUrl.set(e.url, { ...newer, title, last, count: Math.min(Number.MAX_SAFE_INTEGER, old.count + e.count),
      f: Math.min(1e6, old.f * 2 ** (-(last - old.last) / half) + e.f * 2 ** (-(last - e.last) / half)) });
  }
  return [...byUrl.values()].sort((a, b) => a.last - b.last);
}
async function run(P, { root, fromPartition = p => require('electron').session.fromPartition(p), history = () => require('./history').of(P).mergeSpaces() } = {}) {
  if (P.incognito) return { state: 'private' };
  const file = path.join(P.dir, FILE);
  if (readJson(file, 1024)?.v === 1) return { state: 'done' };
  if (running.has(file)) return running.get(file);
  const task = (async () => {
    const all = partitions(P, root);
    if (all.length > MAX_PARTITIONS) throw new Error('Partition migration limit');
    const home = legacyPartition(P, 'home'), shared = fromPartition(home);
    const added = await mergeCookies(shared, all.filter(p => p !== home).map(fromPartition));
    await history();
    await shared.cookies.flushStore(); // the durable marker must never outrun Chromium's cookie store
    writePrivate(file, JSON.stringify({ v: 1 }));
    return { state: 'merged', added };
  })();
  running.set(file, task);
  try { return await task; } finally { running.delete(file); }
}
module.exports = { run, partitions, legacyPartition, cookieDetails, mergeCookies, mergeHistory, FILE, MAX_PARTITIONS, MAX_COOKIES };
