// Spend tracking: per-call tokens + USD, rolled up by task, chat, session, today, month, provider, model and feature;
// per-task / monthly / whole-browser caps with a pause flow; per-provider plan allowances. Main process; no Electron
// at the top level. Area: providers-spend. Contract: ARCHITECTURE.md 16.2 and 17.9.
// ONE shared store for the whole browser (at the userData root): every row names the profile that spent it, so the
// views break spend down per profile while the caps (browser, month) cover every profile together.
// None of this is secret, so it is plain JSON (store.js), not encrypted. Counters are Epoch's own: no provider usage API.
// Self-check (temp dir, fake ctx): node usage.js
'use strict';

const path = require('node:path');
const { readJson, writePrivate } = require('./store');
const profiles = require('./profiles');
const words = require('./pages/spend-words'); // the one formatter the bar, chat, ghost panel and settings load too

const FILE = 'usage.json'; // { v:1, month:'YYYY-MM', spend:[Spend], lifetime:{provider:usd}, caps, plans, rate, warned, raised }
// The owner's own numbers again, apart from the spend log: a damaged usage.json never silently turns the caps off.
const OWN_FILE = 'usage-caps.json'; // { v:1, caps, plans, rate }
const transient = new WeakSet(); // Incognito translation costs live in the session counters only.
const FEATURES = ['chat', 'agent', 'price-lookup', 'look', 'widget', 'dashboard', 'watch-refind', 'translate', 'teach', 'rewrite', 'space', 'video', 'voice', 'captions', 'notes', 'image', 'lyrics', 'song-lookup']; // 70: AI where you type
const DAY = 86400000;
const KEEP_MS = 100 * DAY;  // rows kept for today / week / month views; lifetime totals are kept separately
const MAX_ROWS = 20000;
const SAVE_MS = 1000;
const MAX_CAP = 100000;     // USD

/** @typedef {{ at:number, provider:string, model:string, feature:string, inTokens:number, outTokens:number, usd:number, profile:string, taskId?:string, chatId?:string,
 *   charged?:number, list?:number, allowance?:number, billing?:string, plan?:true, free?:true }} Spend
 *  profile: the spending profile's id (a pass-4 row without one counts as 'default', the migrated profile)
 *  usd: what the call is WORTH (the provider's list cost when it reports one, else the price table): counters and caps count it.
 *  pass 4.6, only when the provider reports them: charged (what it billed), list (its list cost), allowance (what it took
 *  from a subscription's allowance), billing (its billing source, e.g. "go"); plan: billed nothing, a plan covered it;
 *  free: a free model, Free mode or this machine; est: priced at Epoch's estimate (no known price). Older rows simply lack them. */
const LEGACY_PROFILE = 'default';
const PROFILE_ID = /^[a-z0-9]{1,32}$/;

const DEFAULT_CAPS = Object.freeze({ task: 0.25, month: 0, browser: 20 }); // USD; 0 = no cap. task: Epoch's own agents. browser 20: §154, a fresh install only
// month: this month's spend on the provider in use. browser: this month's spend across every provider (all of Epoch).
// Owner's prefilled plan allowances, editable in settings (Plans & usage).
const DEFAULT_PLANS = Object.freeze({
  commandcode: Object.freeze({ allowance: 80, currency: 'EUR', reset: 'monthly', warnAt: 0.8 }), // €10 plan
  opencode: Object.freeze({ allowance: 60, currency: 'EUR', reset: 'monthly', warnAt: 0.8 }),    // Go, €10 plan
  anthropic: Object.freeze({ allowance: 200, currency: 'USD', reset: 'none', warnAt: 0.8 })      // prepaid balance
});
const USD_EUR = 0.92; // owner-editable; remaining = allowance − Epoch's tracked spend, converted
const RESETS = ['monthly', 'weekly', 'none'];
const CURRENCIES = ['USD', 'EUR'];

const copy = v => JSON.parse(JSON.stringify(v));
const round = (n, d = 6) => Math.round(n * 10 ** d) / 10 ** d;
const money = n => (n < 0.01 && n > 0 ? '<$0.01' : '$' + n.toFixed(2));
// raised: "continue (raise cap)" on a month or browser cap holds for that month only { period:'YYYY-MM', month?:usd, browser?:usd }
const fresh = () => ({ v: 1, month: monthKey(Date.now()), spend: [], lifetime: {}, caps: { ...DEFAULT_CAPS }, plans: copy(DEFAULT_PLANS), rate: USD_EUR, warned: {}, raised: {} });

let file = null;   // null: memory only (plain-node callers that never init)
let ownFile = null;
let ctx = null;
let state = fresh();
const startedAt = Date.now();
const taskLimits = new Map(); // taskId -> a per-task cap raised by "continue"
let saveTimer = null, updateTimer = null, exitHooked = false, dirty = false;

// ---- time windows (the owner's local calendar) ----
function monthKey(t) { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
const startOfDay = t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const startOfMonth = t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); };

// ---- validation ----
const nonNeg = (v, max) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
// a count or a cost: too big is held at the ceiling, never zeroed (a huge reported usage must still trip the caps)
const clamp = (v, max) => (typeof v === 'number' && v >= 0 ? Math.min(v, max) : 0);
const label = v => (typeof v === 'string' && v.trim() && v.length <= 200 ? v.trim() : '');
// a profile id, or a Profile object (its id); anything else -> null
const profileId = p => { const id = p && typeof p === 'object' ? p.id : p; return typeof id === 'string' && PROFILE_ID.test(id) ? id : null; };
function toRow(s, fallbackProfile = LEGACY_PROFILE) {
  if (!s || typeof s !== 'object' || !FEATURES.includes(s.feature)) return null;
  const r = {
    at: nonNeg(s.at, 1e15) ?? Date.now(), provider: label(s.provider) || 'unknown', model: label(s.model), feature: s.feature,
    inTokens: Math.round(clamp(s.inTokens, 1e9)), outTokens: Math.round(clamp(s.outTokens, 1e9)), usd: round(clamp(s.usd, 1e6), 9), // 9 places: one OpenCode call can be worth $0.00001305
    profile: profileId(s.profile) || fallbackProfile
  };
  for (const k of ['cacheReadTokens', 'cacheWriteTokens', 'cacheWrite1hTokens']) if (s[k] > 0) r[k] = Math.round(clamp(s[k], 1e9));
  if (typeof s.cacheSavings === 'number' && Number.isFinite(s.cacheSavings)) r.cacheSavings = round(Math.max(-1e6, Math.min(s.cacheSavings, 1e6)), 9);
  if (label(s.taskId)) r.taskId = label(s.taskId);
  if (label(s.chatId)) r.chatId = label(s.chatId);
  for (const k of ['charged', 'list', 'allowance']) if (nonNeg(s[k], 1e6) != null) r[k] = round(s[k], 9);
  if (typeof s.billing === 'string' && /^[\w.-]{1,32}$/.test(s.billing)) r.billing = s.billing;
  if (nonNeg(s.audioSeconds, 60) > 0) r.audioSeconds = s.audioSeconds;
  if (s.plan === true) r.plan = true;
  if (s.free === true && r.usd === 0) r.free = true;
  if (s.est === true && r.usd > 0) r.est = true;
  return r;
}
function validCaps(c, base = DEFAULT_CAPS) {
  if (!c || typeof c !== 'object') throw bad('caps must be an object');
  const out = {};
  for (const k of Object.keys(DEFAULT_CAPS)) {
    const v = c[k] === undefined ? base[k] : c[k];
    if (nonNeg(v, MAX_CAP) == null || (v > 0 && v < 0.01)) throw bad(`${k} cap: a dollar amount from 0.01 to ${MAX_CAP}, or 0 for no cap`);
    out[k] = round(v, 2);
  }
  return out;
}
function validPlans(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw bad('plans must be an object');
  const out = {};
  for (const [id, v] of Object.entries(p).slice(0, 50)) {
    if (!/^[a-z0-9-]{1,40}$/.test(id) || !v || typeof v !== 'object') throw bad(`not a provider: ${String(id).slice(0, 40)}`);
    if (nonNeg(v.allowance, 1e6) == null) throw bad(`${id}: allowance 0 to 1000000`);
    if (!CURRENCIES.includes(v.currency)) throw bad(`${id}: currency USD or EUR`);
    if (!RESETS.includes(v.reset)) throw bad(`${id}: reset monthly, weekly or none`);
    const warnAt = v.warnAt === undefined ? 0.8 : v.warnAt;
    if (nonNeg(warnAt, 1) == null || warnAt < 0.05) throw bad(`${id}: warn at 5 % to 100 %`);
    out[id] = { allowance: round(v.allowance, 2), currency: v.currency, reset: v.reset, warnAt };
  }
  return out;
}
function bad(message) { return Object.assign(new Error(message), { code: 'bad-input' }); }

// ---- file ----
/** Load <dir>/usage.json (bad parts fall back to defaults). Also used by test/real-keys.js without a ctx. */
function init(d) {
  file = path.join(d, FILE);
  ownFile = path.join(d, OWN_FILE);
  state = fresh();
  taskLimits.clear();
  dirty = false;
  const data = readJson(file);
  if (data && data.v === 1 && typeof data === 'object') {
    if (Array.isArray(data.spend)) state.spend = data.spend.map(s => toRow(s)).filter(Boolean).slice(-MAX_ROWS); // pass-4 rows: 'default'
    if (data.lifetime && typeof data.lifetime === 'object') for (const [k, v] of Object.entries(data.lifetime)) if (label(k) && nonNeg(v, 1e9) != null) state.lifetime[k] = v;
    own(data);
    if (data.warned && typeof data.warned === 'object') for (const [k, v] of Object.entries(data.warned)) if (typeof v === 'string') state.warned[k] = v;
    const r = data.raised;
    if (r && typeof r === 'object' && r.period === monthKey(Date.now())) {
      state.raised = { period: r.period };
      for (const k of ['month', 'browser']) if (nonNeg(r[k], MAX_CAP)) state.raised[k] = r[k];
    }
  }
  const before = JSON.stringify(state.caps);
  own(readJson(ownFile, 256 * 1024)); // the separate copy wins: it survives a damaged spend log
  if (JSON.stringify(state.caps) !== before) state.raised = {}; // §457: caps the owner saved after that raise, whose clearing did not reach the log
  if (!exitHooked) { exitHooked = true; process.on('exit', flush); }
}
// caps, plans and the USD→EUR rate from either file
function own(o) {
  if (!o || o.v !== 1 || typeof o !== 'object') return;
  try { state.caps = validCaps(o.caps); } catch {}
  try { state.plans = validPlans(o.plans); } catch {}
  if (nonNeg(o.rate, 100) && o.rate >= 0.01) state.rate = o.rate;
}
/** The owner's new caps, plans or rate count once they are on disk; a failed save changes nothing and says why (§457). */
function setOwn(next) {
  const own = { caps: state.caps, plans: state.plans, rate: state.rate, ...next }, r = require('./settings-store').persistSettings(ownFile, JSON.stringify({ v: 1, ...own }));
  if (r.ok) { Object.assign(state, own); saveSoon(); }
  return r;
}
/** Synchronous write of pending changes (debounced writes call this; also on exit). */
function flush() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!file || !dirty) return;
  dirty = false;
  try { writePrivate(file, JSON.stringify({ ...state, spend: state.spend.filter(r => !transient.has(r)), month: monthKey(Date.now()) })); }
  catch (e) { dirty = true; if (e.code !== 'ENOENT') process.stderr.write(`usage not saved: ${e.code || e.message}\n`); } // tried again with the next row and on exit. ENOENT: a test profile already removed
}
const saveSoon = () => { dirty = true; if (file && !saveTimer) { saveTimer = setTimeout(flush, SAVE_MS); saveTimer.unref?.(); } };

// ---- counters ----
// planUsd: the part of usd a subscription covered (shown "· plan"); freeCalls: calls on free models (all free = "free");
// estCalls: calls priced at Epoch's estimate (shown "≈")
const sum = rows => {
  const t = { cacheSavings: 0, usd: 0, inTokens: 0, outTokens: 0, calls: rows.length, planUsd: 0, freeCalls: 0, estCalls: 0 };
  let audioSeconds = 0;
  for (const r of rows) { t.cacheSavings += r.cacheSavings || 0; t.usd += r.usd; t.inTokens += r.inTokens; t.outTokens += r.outTokens; audioSeconds += r.audioSeconds || 0; if (r.plan) t.planUsd += r.usd; if (r.free) t.freeCalls++; if (r.est) t.estCalls++; }
  if (audioSeconds) t.audioSeconds = round(audioSeconds, 6);
  t.cacheSavings = round(t.cacheSavings, 9);
  t.usd = round(t.usd, 9); t.planUsd = round(t.planUsd, 9);
  return t;
};
/**
 * The words every counter, card and usage view uses for a spend (pages/spend-words.js, shared with the renderers): "free"
 * when every call was on a free model, "$0.011 · plan" when a subscription covered it, "$0.04 + $0.011 plan" when only
 * part was, "≈" when Epoch estimated any of it, else the amount. Pure.
 * @param {{usd?:number, planUsd?:number, calls?:number, freeCalls?:number, estCalls?:number}} t
 */
const spendTag = (t = {}) => words.spendTag(t);
const since = t => state.spend.filter(r => r.at >= t);

/**
 * Totals for one axis. provider / model / feature / profile are for this month. Unknown axis: zeros.
 * @param {{ by:'task'|'chat'|'session'|'today'|'month'|'week'|'provider'|'model'|'feature'|'profile'|'all', id?:string, now?:number }} q
 * @returns {{ usd:number, inTokens:number, outTokens:number, calls:number }}
 */
function totals({ by, id, now = Date.now() } = {}) {
  const month = startOfMonth(now);
  const pick = {
    task: r => r.taskId === id, chat: r => r.chatId === id,
    session: r => r.at >= startedAt, today: r => r.at >= startOfDay(now), month: r => r.at >= month,
    week: r => r.at >= now - 7 * DAY, all: () => true,
    provider: r => r.provider === id && r.at >= month, model: r => r.model === id && r.at >= month,
    feature: r => r.feature === id && r.at >= month, profile: r => r.profile === id && r.at >= month
  }[by];
  return sum(pick ? state.spend.filter(pick) : []);
}
/** This month's spend grouped by provider | model | feature | profile. */
function breakdown(key, now = Date.now()) {
  const groups = {};
  for (const r of since(startOfMonth(now))) (groups[r[key]] ||= []).push(r);
  return Object.fromEntries(Object.entries(groups).map(([k, rows]) => [k, sum(rows)]));
}

/**
 * Record one model call. Returns the stored row (or null for a bad shape). Persists (debounced), warns once per plan
 * period at the plan's warn level, and tells the bar and settings (usage:update, throttled).
 * @param {Spend} spend  spend.profile: the profile's id (or the Profile); omitted = the fallback profile (deprecated)
 */
function record(spend) {
  const pid = spend && spend.profile && (spend.profile.id || spend.profile); // pass D1 (25.4): an incognito window's spend is its parent's
  const priv = !!(spend && spend.profile && spend.profile.incognito) || (typeof pid === 'string' && pid.startsWith('incognito-'));
  if (priv) spend = { ...spend, transient: true, ...(typeof pid === 'string' && pid.startsWith('incognito-') ? { profile: require('./incognito').parentId(pid) } : {}) };
  const r = toRow(spend, (profiles.fallback() || {}).id || LEGACY_PROFILE);
  if (!r) return null;
  state.spend.push(r);
  if (spend.transient) transient.add(r);
  else state.lifetime[r.provider] = round((state.lifetime[r.provider] || 0) + r.usd);
  const cut = Date.now() - KEEP_MS;
  if (state.spend.length > MAX_ROWS || (state.spend[0] && state.spend[0].at < cut)) state.spend = state.spend.filter(x => x.at >= cut).slice(-MAX_ROWS);
  if (!spend.transient) { saveSoon(); planWarn(r.provider); }
  updateSoon();
  return { ...r };
}
function summary() { return { session: totals({ by: 'session' }), today: totals({ by: 'today' }), month: totals({ by: 'month' }) }; }
/** One profile's own share: { session, today, month } from its rows only. */
function profileSummary(id, now = Date.now()) {
  const mine = state.spend.filter(r => r.profile === id);
  const from = { session: startedAt, today: startOfDay(now), month: startOfMonth(now) };
  return Object.fromEntries(Object.entries(from).map(([k, t]) => [k, sum(mine.filter(r => r.at >= t))]));
}
const pctx = P => (ctx && P && typeof ctx.forProfile === 'function' ? ctx.forProfile(P) : ctx);
/** usage:update to every open window's bar and settings, each with its own profile's share. */
function updateSoon() {
  if (!ctx || updateTimer) return;
  updateTimer = setTimeout(() => {
    updateTimer = null;
    const s = summary();
    const open = typeof ctx.forProfile === 'function' ? profiles.list().filter(P => profiles.windowOf(P)) : [];
    if (!open.length) { ctx.send('usage:update', s); if (ctx.sendTo) ctx.sendTo('settings', 'usage:update', s); return; }
    for (const P of open) {
      const pc = ctx.forProfile(P), d = { ...s, profile: profileSummary(P.id) };
      pc.send('usage:update', d);
      if (pc.sendTo) pc.sendTo('settings', 'usage:update', d);
    }
  }, 250);
  updateTimer.unref?.();
}

// ---- plans ----
/**
 * What a plan has used, in USD: a row the provider reported an allowance for counts that allowance (what it took from the
 * subscription, pass 4.6); any other row counts what it is worth (Epoch's own count). reported: some rows were the provider's.
 */
function planSpentUsd(id, reset, now) {
  const from = reset === 'none' ? -Infinity : reset === 'weekly' ? now - 7 * DAY : startOfMonth(now);
  const rows = state.spend.filter(r => r.provider === id && r.at >= from);
  const reported = rows.some(r => r.allowance !== undefined);
  // reset 'none': lifetime totals outlive the 100-day log; the log's own rows say how much of it the provider reported
  const own = reset === 'none' ? Math.max(0, (state.lifetime[id] || 0) - sum(rows).usd) : 0;
  return { usd: own + rows.reduce((t, r) => t + (r.allowance !== undefined ? r.allowance : r.usd), 0), reported };
}
/** { [provider]: { allowance, currency, reset, warnAt, spent, remaining, used (0–1), warn, reported } } in each plan's currency. */
function plans(now = Date.now()) {
  const out = {};
  for (const [id, p] of Object.entries(state.plans)) {
    const { usd, reported } = planSpentUsd(id, p.reset, now);
    const spent = round(p.currency === 'EUR' ? usd * state.rate : usd, 4);
    const used = p.allowance > 0 ? spent / p.allowance : 0;
    out[id] = { ...p, spent, remaining: round(p.allowance - spent, 4), used: round(used, 4), warn: p.allowance > 0 && used >= p.warnAt, reported };
  }
  return out;
}
function planWarn(id) {
  const p = plans()[id];
  if (!p || !p.warn || !ctx) return;
  const period = p.reset === 'none' ? 'none' : p.reset === 'weekly' ? 'w' + Math.floor(Date.now() / (7 * DAY)) : monthKey(Date.now());
  if (state.warned[id] === period) return;
  state.warned[id] = period;
  saveSoon();
  const cur = p.currency === 'EUR' ? '€' : '$';
  ctx.notify({ title: 'Epoch · plan usage', body: `${id}: ${Math.round(p.used * 100)}% of the ${cur}${p.allowance} allowance used (Epoch's own count)` });
}

// ---- caps ----
/** The current caps in USD; 0 = no cap. */
function caps() { return { ...state.caps }; }
function limitFor(cap, taskId, now = Date.now()) {
  if (cap === 'task') return taskLimits.get(taskId) ?? state.caps.task;
  const r = state.raised;
  return r.period === monthKey(now) && r[cap] > state.caps[cap] && state.caps[cap] > 0 ? r[cap] : state.caps[cap];
}

/**
 * Would spending `usd` more cross a cap? Returns the cap to pause on, else null.
 * kind 'agent' checks the per-task cap (Epoch's own agents), then month and browser; 'chat' and others check month and
 * browser. usd is the caller's estimate of the next call (0 = "is it already over?").
 * @returns {{cap:'task'|'month'|'browser', limit:number, spent:number, provider?:string}|null}
 */
function checkCap({ kind, taskId, provider, usd = 0, now = Date.now() } = {}) {
  const more = nonNeg(usd, 1e6) ?? 0;
  const check = (cap, spent) => { const limit = limitFor(cap, taskId, now); return limit > 0 && spent + more >= limit ? { cap, limit, spent: round(spent), ...(provider ? { provider } : {}) } : null; };
  return (kind === 'agent' && taskId ? check('task', totals({ by: 'task', id: taskId }).usd) : null)
    || (provider ? check('month', totals({ by: 'provider', id: provider, now }).usd) : null)
    || check('browser', totals({ by: 'month', now }).usd);
}
/** "continue (raise cap)": the task gets its own higher cap; a month / browser cap is raised for this month only. */
function raise({ cap, taskId, limit, spent }, usd = 0) {
  const step = cap === 'task' ? Math.max(state.caps.task, 0.05) : Math.max(1, limit * 0.25);
  const next = round(Math.max(limit, spent + usd) + step, 2);
  if (cap === 'task') taskLimits.set(taskId, next);
  else { const m = monthKey(Date.now()); state.raised = { ...(state.raised.period === m ? state.raised : {}), period: m, [cap]: Math.min(next, MAX_CAP) }; saveSoon(); }
  return next;
}

/** "continue" on a cap's card, or hand back after a take over at it (§457): raises that cap, unless the owner changed it meanwhile. A cap no card named keeps its limit. @returns {boolean} raised */
function raiseAsked(hit, q) {
  const now = hit && checkCap(q);
  if (!now || now.cap !== hit.cap || now.limit !== hit.limit) return false;
  raise({ ...now, taskId: q.taskId }, q.usd || 0);
  return true;
}

/**
 * The pause flow every caller shares (agent before each model call, chat before and during a reply).
 * No cap crossed -> 'ok'. Otherwise a macOS notification and the cap card in the bar of the caller's profile's window:
 * continue (raise cap) -> the cap is raised, 'continue'; take over (agent only) -> 'takeover'; stop -> 'stop'.
 * Without a ctx (plain node) a crossed cap is always 'stop'. The caps themselves are browser-wide (every profile).
 * @param {{ kind:'agent'|'chat', taskId?:string, chatId?:string, provider?:string, origin?:string, usd?:number, signal?:AbortSignal,
 *           profile?:object|string, stopOnCap?:boolean, asked?:(hit:object)=>void }} q  profile: whose window shows the card (omitted: the fallback profile's); asked: hears which cap a card names once it is on screen
 * @returns {Promise<'ok'|'continue'|'takeover'|'stop'>}
 */
async function capGate(q) {
  for (let raised = null; ;) {
    const hit = checkCap(q);
    if (!hit) return raised ? 'continue' : 'ok';
    // §457: a Yes raises the cap on its card only. Another one reached as well gets its own card; one that went no higher (the most a cap can be) stops
    if (raised && raised.cap === hit.cap && hit.limit <= raised.limit) return 'stop';
    const choice = await capCard(q, hit);
    if (choice !== 'continue') return choice;
    if (raiseAsked(hit, q)) raised = hit; // changed by the owner while the card waited: asked again with the new number
  }
}
/** One cap's card. */
async function capCard(q, hit) {
  if (q.stopOnCap) return 'stop'; // live media ends immediately; no recording remains open behind a cap card
  const pc = pctx(q.profile && typeof q.profile === 'object' ? q.profile : profiles.get(q.profile));
  if (!pc) return 'stop';
  const what = hit.cap === 'task' ? `the next step would pass this task's ${money(hit.limit)} spending cap`
    : hit.cap === 'month' ? `the next step would pass ${hit.provider}'s ${money(hit.limit)} cap for this month`
      : `the next step would pass Epoch's ${money(hit.limit)} spending cap for this month`;
  pc.notify({ title: 'Epoch paused', body: what[0].toUpperCase() + what.slice(1) });
  const choices = [{ id: 'continue', label: 'continue (raise cap)' }];
  if (q.kind === 'agent') choices.push({ id: 'takeover', label: 'take over' });
  choices.push({ id: 'stop', label: 'stop' });
  // Paused means paused: an unanswered card goes back in the queue (other cards get their turn) until the owner answers
  // or stops the task. 'later' is no choice, so only the card's own clock or an abort gives it. No window: stop.
  let choice;
  const scope = hit.cap === 'task' ? totals({ by: 'task', id: q.taskId }) : hit.cap === 'month' ? totals({ by: 'provider', id: hit.provider }) : totals({ by: 'month' });
  const spent = spendTag(scope); // a plan-covered spend says so; an estimate says "≈"
  do choice = await pc.prompt({ kind: 'cap', origin: q.origin || q.provider || 'Epoch', text: `paused · ${what} · ${spent} spent`, choices, safe: 'later', gone: 'stop' }, { signal: q.signal, onShow: () => q.asked?.(hit) });
  while (choice === 'later' && !(q.signal && q.signal.aborted));
  return choice === 'continue' || choice === 'takeover' && q.kind === 'agent' ? choice : 'stop';
}

/**
 * Everything the settings Usage section, /usage and the bar readout show. Never a key. P given: also that profile's own
 * share (`profile`), and every profile's this month (`byProfile`, ids only: settings names them from profiles:list).
 */
function report(P) {
  const id = profileId(P);
  return {
    ...summary(), ...(id ? { profile: profileSummary(id) } : {}), byProfile: breakdown('profile'),
    byProvider: breakdown('provider'), byModel: breakdown('model'), byFeature: breakdown('feature'),
    caps: caps(), ...(state.raised.period === monthKey(Date.now()) ? { raised: { ...state.raised } } : {}), plans: plans(), rate: state.rate
  };
}

/** usage:get, usage:caps, usage:plans (shell and settings). The numbers are Epoch's own counters. */
function register(c) {
  ctx = c;
  init(c.userData);
  c.handle('usage:get', (_p, { profile } = {}) => ({ ok: true, ...report(profiles.base(profile)) }), 'both'); // pass D1: incognito shows its parent's share
  c.handle('usage:caps', ({ caps: next }) => {
    const { task } = state.caps, r = next === undefined ? { ok: true } : setOwn({ caps: validCaps(next, state.caps) });
    if (r.ok && next !== undefined) { state.raised = {}; if (state.caps.task !== task) taskLimits.clear(); } // the owner's own caps replace any raise
    return r.ok ? { ok: true, caps: caps() } : r;
  }, 'both');
  c.handle('usage:plans', ({ plans: next, rate }) => {
    if (rate !== undefined && (nonNeg(rate, 100) == null || rate < 0.01)) throw bad('USD→EUR rate: 0.01 to 100');
    const r = next === undefined && rate === undefined ? { ok: true } : setOwn({ ...(next !== undefined ? { plans: validPlans(next) } : {}), ...(rate !== undefined ? { rate } : {}) });
    return r.ok ? { ok: true, plans: plans(), rate: state.rate } : r;
  }, 'both');
}

module.exports = { DEFAULT_CAPS, DEFAULT_PLANS, USD_EUR, FEATURES, init, flush, record, totals, breakdown, profileSummary, plans, caps, checkCap, raiseAsked, capGate, report, register, spendTag };

// node usage.js : counters, windows, caps + the pause flow (fake ctx), plans + EUR, persistence. Temp dir only.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-usage-'));
  (async () => {
    try {
      const handlers = {}, sent = [], notes = [], asked = [];
      let answer = 'continue';
      const queued = []; // answers given before `answer`, one per card ('later' = the card's clock ran out)
      let shown = true; // false: the card waits behind another one
      const fakeCtx = {
        userData: tmp, handle: (ch, fn, from) => { handlers[ch] = { fn, from }; }, send: (ch, d) => sent.push([ch, d]),
        notify: n => notes.push(n), prompt: async (req, o) => { asked.push(req); if (shown) o.onShow(); const a = queued.length ? queued.shift() : answer; return typeof a === 'function' ? a() : a; }
      };
      register(fakeCtx);
      assert.deepEqual(caps(), { task: 0.25, month: 0, browser: 20 }, '§154: a fresh install caps the month across every provider');
      assert.equal(handlers['usage:get'].from, 'both');
      const now = Date.now();
      record({ at: now, provider: 'anthropic', model: 'claude-haiku-5-5', feature: 'agent', inTokens: 1000, outTokens: 200, usd: 0.1, cacheWriteTokens: 40, cacheWrite1hTokens: 20, cacheSavings: -0.5, taskId: 't1' });
      record({ at: now, provider: 'anthropic', model: 'claude-sonnet-5-5', feature: 'chat', inTokens: 10, outTokens: 20, usd: 0.05, cacheReadTokens: 50, cacheSavings: 1.8, chatId: 'c1' });
      record({ at: now - 40 * DAY, provider: 'groq', model: 'x', feature: 'chat', inTokens: 1, outTokens: 1, usd: 0, chatId: 'c0' });
      assert.equal(record({ feature: 'nope' }), null);
      assert.equal(record({ feature: 'chat', usd: -1 }).usd, 0, 'negative cost is not a refund');
      assert.equal(totals({ by: 'task', id: 't1' }).usd, 0.1);
      assert.equal(totals({ by: 'chat', id: 'c1' }).outTokens, 20);
      assert.equal(totals({ by: 'today' }).usd, 0.15);
      assert.equal(totals({ by: 'month' }).cacheSavings, 1.3, 'net savings include the write premium');
      assert.equal(totals({ by: 'session' }).calls, 3, 'the 40-day-old row is not this session');
      assert.equal(totals({ by: 'provider', id: 'groq' }).calls, 0, 'provider totals are this month');
      assert.deepEqual(Object.keys(breakdown('feature')).sort(), ['agent', 'chat']);
      assert.equal(breakdown('model')['claude-haiku-5-5'].inTokens, 1000);
      for (const f of ['translate', 'teach']) assert.ok(toRow({ provider: 'anthropic', model: 'm', feature: f, usd: 0.001 }), f + ' spend is recorded'); // Teach's draft call was silently dropped
      assert.deepEqual(Object.keys(totals({ by: 'bogus' })).sort(), ['cacheSavings', 'calls', 'estCalls', 'freeCalls', 'inTokens', 'outTokens', 'planUsd', 'usd']);

      // caps: per task (agent only), month per provider, whole browser; >= the limit pauses
      assert.equal(checkCap({ kind: 'agent', taskId: 't1', provider: 'anthropic', usd: 0.1 }), null);
      assert.deepEqual(checkCap({ kind: 'agent', taskId: 't1', provider: 'anthropic', usd: 0.15 }), { cap: 'task', limit: 0.25, spent: 0.1, provider: 'anthropic' });
      assert.equal(checkCap({ kind: 'chat', taskId: 't1', usd: 5 }), null, 'chat has no per-task cap');
      handlers['usage:caps'].fn({ caps: { month: 1, browser: 0.2 } });
      assert.deepEqual(caps(), { task: 0.25, month: 1, browser: 0.2 });
      assert.equal(checkCap({ kind: 'chat', provider: 'anthropic', usd: 0.05 }).cap, 'browser');
      assert.equal(checkCap({ kind: 'chat', provider: 'anthropic', usd: 0.9 }).cap, 'month');
      assert.throws(() => handlers['usage:caps'].fn({ caps: { task: -1 } }), e => e.code === 'bad-input');
      assert.throws(() => handlers['usage:caps'].fn({ caps: { task: 0.0005 } }), e => e.code === 'bad-input', 'a cap under a cent is refused, not rounded to "no cap"');
      // the pause flow: continue raises and resumes; stop and take over are passed back
      assert.equal(await capGate({ kind: 'agent', taskId: 't1', provider: 'anthropic', usd: 0 }), 'ok');
      assert.equal(await capGate({ kind: 'agent', taskId: 't1', provider: 'anthropic', usd: 0.2 }), 'continue');
      assert.equal(asked.at(-1).kind, 'cap'); assert.equal(asked.at(-1).safe, 'later', 'an unanswered cap card never stops the task');
      assert.deepEqual(asked.at(-1).choices.map(c => c.id), ['continue', 'takeover', 'stop']);
      assert.match(notes.at(-1).body, /spending cap/);
      assert.deepEqual(asked.slice(-2).map(c => /this task's/.test(c.text)), [true, false], '§457: the task cap and the browser cap were both reached, so both were asked about');
      assert.equal(checkCap({ kind: 'agent', taskId: 't1', usd: 0.2 }), null, 'and nothing is left over a cap');
      queued.push('continue', 'stop');
      assert.equal(await capGate({ kind: 'chat', provider: 'anthropic', usd: 5 }), 'stop', 'No to the second cap stops the call, though the first was raised');
      handlers['usage:caps'].fn({ caps: { month: 1, browser: 0.2 } });
      { // a cap at the most it can be makes no progress: it stops instead of asking for ever
        const n = asked.length; handlers['usage:caps'].fn({ caps: { month: 0, browser: MAX_CAP } });
        assert.equal(await capGate({ kind: 'chat', provider: 'anthropic', usd: MAX_CAP }), 'stop'); assert.equal(asked.length - n, 1);
        handlers['usage:caps'].fn({ caps: { month: 1, browser: 0.2 } });
      }
      { // §457: a limit that could not be written is told, and neither counts now nor comes back changed later
        const own = path.join(tmp, OWN_FILE), was = fs.readFileSync(own); fs.rmSync(own); fs.mkdirSync(own + '.tmp'); // a folder in the place of the temporary file: the write fails
        const r = handlers['usage:caps'].fn({ caps: { browser: 0.01 } });
        assert.equal(r.ok, false); assert.match(r.message, /save/); assert.equal(caps().browser, 0.2);
        assert.equal(handlers['usage:plans'].fn({ rate: 0.5 }).ok, false); assert.notEqual(state.rate, 0.5);
        fs.rmdirSync(own + '.tmp'); fs.writeFileSync(own, was);
      }
      raise({ cap: 'month', limit: 1, spent: 0.9 }, 0.2); // "continue" on the month cap
      assert.ok(limitFor('month', null) > 1 && caps().month === 1, 'a month cap raise holds for this month, unsaved as the cap');
      raise({ cap: 'browser', limit: 0.2, spent: 0.15 }, 0.1); // "continue" on the browser cap
      assert.equal(caps().browser, 0.2, 'a raise is not saved as the owner\'s cap');
      assert.ok(limitFor('browser', null) > 0.2, 'raised for this month');
      assert.equal(limitFor('browser', null, Date.now() + 40 * DAY), 0.2, 'next month the owner\'s own cap is back');
      { // §457: a raise the log still holds never lifts the lower cap the owner saved since
        flush(); const log = fs.readFileSync(file); assert.equal(handlers['usage:caps'].fn({ caps: { month: 1, browser: 0.1 } }).ok, true); flush(); fs.writeFileSync(file, log);
        init(tmp); assert.deepEqual([caps().browser, limitFor('browser', null)], [0.1, 0.1]);
        raise({ cap: 'browser', limit: 0.1, spent: 0.1 }); flush(); init(tmp); assert.ok(limitFor('browser', null) > 0.1, 'a raise since then is kept');
        // hand back raises the cap its card named; one reached meanwhile, or changed by the owner, is asked about
        handlers['usage:caps'].fn({ caps: { task: 0.2, month: 0, browser: 0.2 } });
        const q = { kind: 'agent', taskId: 'hb', provider: 'anthropic', usd: 0.5 }, named = checkCap(q);
        assert.deepEqual([named.cap, raiseAsked(undefined, q)], ['task', false]);
        handlers['usage:caps'].fn({ caps: { task: 0 } }); assert.equal(raiseAsked(named, q), false); assert.equal(limitFor('browser', null), 0.2, 'no card named the browser cap');
        handlers['usage:caps'].fn({ caps: { task: 0.04 } }); assert.equal(raiseAsked(named, q), false, 'the owner lowered it while they had the wheel');
        assert.equal(raiseAsked(checkCap(q), q), true); assert.equal(checkCap(q).cap, 'browser');
        handlers['usage:caps'].fn({ caps: { month: 2 } }); assert.ok(limitFor('task', 'hb') > 0.5, 'another cap leaves the raise of a running task');
        handlers['usage:caps'].fn({ caps: { task: 0.03 } }); assert.equal(limitFor('task', 'hb'), 0.03, 'a new task cap ends it');
        // a cap changed while its card waited is asked about again, with the new number; only a card on screen names one
        handlers['usage:caps'].fn({ caps: { task: 0.2, month: 0, browser: 0 } }); const n = asked.length, names = [], low = { ...q, taskId: 'low', asked: h => names.push(h.limit) };
        queued.push(() => { handlers['usage:caps'].fn({ caps: { task: 0.1 } }); return 'continue'; }, 'stop');
        assert.equal(await capGate(low), 'stop'); assert.deepEqual([asked.length - n, names, limitFor('task', 'low')], [2, [0.2, 0.1], 0.1]);
        queued.push(() => { handlers['usage:caps'].fn({ caps: { task: 1 } }); return 'continue'; }); assert.equal(await capGate(low), 'ok', 'raised in Settings: nothing left to ask');
        handlers['usage:caps'].fn({ caps: { task: 0.2 } }); shown = false; names.length = 0; assert.equal(await capGate(low), 'continue'); shown = true; assert.deepEqual(names, []);
      }
      // an unanswered card keeps the task paused: it is asked again (not stopped) until the owner answers or stops it
      handlers['usage:caps'].fn({ caps: { month: 0, browser: 0 } }); // the task's own cap alone
      const n0 = asked.length;
      queued.push('later', 'later');
      assert.equal(await capGate({ kind: 'agent', taskId: 't9', provider: 'anthropic', usd: 5 }), 'continue');
      assert.equal(asked.length - n0, 3, 'asked again after each unanswered card');
      handlers['usage:caps'].fn({ caps: { month: 1, browser: 0.2 } });
      const ac = new AbortController(); ac.abort();
      queued.push('later');
      assert.equal(await capGate({ kind: 'agent', taskId: 't9b', provider: 'anthropic', usd: 50, signal: ac.signal }), 'stop', 'the owner stopping the task ends the pause');
      ctx = { ...fakeCtx, prompt: async req => req.gone ?? req.safe };
      assert.equal(await capGate({ kind: 'agent', taskId: 't9c', provider: 'anthropic', usd: 5 }), 'stop', 'no window left to ask in: the task stops, it never asks in a loop');
      ctx = fakeCtx;
      answer = 'stop';
      assert.equal(await capGate({ kind: 'chat', provider: 'anthropic', usd: 5 }), 'stop');
      assert.deepEqual(asked.at(-1).choices.map(c => c.id), ['continue', 'stop'], 'a chat has nothing to take over');
      answer = 'takeover';
      handlers['usage:caps'].fn({ caps: { month: 0, browser: 0 } });
      assert.equal(await capGate({ kind: 'agent', taskId: 't2', provider: 'x', usd: 0.3 }), 'takeover');
      answer = 'continue';
      assert.equal(await capGate({ kind: 'agent', taskId: 't3', provider: 'x', usd: 0.3 }), 'continue');
      assert.equal(checkCap({ kind: 'agent', taskId: 't3', usd: 0.3 }), null, 'raised to the task\'s need');
      assert.ok(checkCap({ kind: 'agent', taskId: 't4', usd: 0.3 }), 'only that task was raised');

      // plans: EUR conversion, monthly vs none, warn once per period at 80 %
      let pl = plans();
      assert.equal(pl.anthropic.spent, 0.15); assert.equal(pl.anthropic.remaining, 199.85);
      assert.equal(pl.opencode.spent, 0); assert.equal(pl.commandcode.currency, 'EUR');
      record({ provider: 'opencode', model: 'm', feature: 'agent', usd: 60 });
      pl = plans();
      assert.equal(pl.opencode.spent, round(60 * USD_EUR, 4)); assert.equal(pl.opencode.warn, true);
      const warns = notes.filter(n => /plan usage/.test(n.title)).length;
      record({ provider: 'opencode', model: 'm', feature: 'agent', usd: 1 });
      assert.equal(notes.filter(n => /plan usage/.test(n.title)).length, warns, 'warned once per period');
      assert.equal(warns, 1);
      // pass 4.6: a call the provider says a plan covered counts what it is worth (its list cost), tagged "plan"; the plan's
      // usage counts the allowance the provider took; charged, list and allowance stay in the ledger row
      const ocBefore = plans().opencode.spent;
      const pr = record({ provider: 'opencode', model: 'deepseek-flash', feature: 'chat', inTokens: 35, outTokens: 13, usd: 0.00001305,
        charged: 0, list: 0.00001305, allowance: 0.00000979, billing: 'go', plan: true, chatId: 'oc1' });
      assert.deepEqual([pr.charged, pr.list, pr.allowance, pr.billing, pr.plan], [0, 0.00001305, 0.00000979, 'go', true]);
      assert.equal(totals({ by: 'chat', id: 'oc1' }).planUsd, 0.00001305);
      record({ provider: 'opencode', model: 'deepseek-flash', feature: 'agent', inTokens: 9e5, outTokens: 1e5, usd: 1, charged: 0, list: 1, allowance: 0.75, billing: 'go', plan: true });
      assert.equal(round(plans().opencode.spent - ocBefore, 4), round(0.75 * USD_EUR, 4), "the plan's usage is the allowance the provider took, not the list cost");
      assert.equal(plans().opencode.reported, true); assert.equal(plans().commandcode.reported, false);
      assert.equal(record({ provider: 'x', model: 'm', feature: 'chat', usd: 0, free: true, billing: 'bad source!', allowance: -1 }).billing, undefined, 'bad fields are dropped');
      assert.equal(record({ provider: 'x', model: 'm', feature: 'chat', usd: 0.5, free: true }).free, undefined, 'a call that cost something is never "free"');
      assert.equal(spendTag({ usd: 0.011, planUsd: 0.011, calls: 2, freeCalls: 0 }), '$0.011 · plan');
      assert.equal(spendTag({ usd: 0.05, planUsd: 0.011, calls: 3 }), '$0.039 + $0.011 plan');
      assert.equal(spendTag({ usd: 0, calls: 3, freeCalls: 3 }), 'Free');
      assert.equal(spendTag({ usd: 0, calls: 0, freeCalls: 0 }), '$0', 'nothing spent yet is not "free"');
      assert.equal(spendTag({ usd: 1.234 }), '$1.23');
      handlers['usage:plans'].fn({ plans: { opencode: { allowance: 100, currency: 'USD', reset: 'monthly' } }, rate: 0.9 });
      assert.deepEqual(Object.keys(plans()), ['opencode']);
      assert.throws(() => handlers['usage:plans'].fn({ plans: { 'Bad Id': { allowance: 1, currency: 'USD', reset: 'none' } } }), e => e.code === 'bad-input');
      assert.throws(() => handlers['usage:plans'].fn({ plans: { x: { allowance: 1, currency: 'GBP', reset: 'none' } } }));

      // profiles: each row names its profile; the caps stay browser-wide; usage:get adds the sender's share and every profile's
      const before = totals({ by: 'month' }).usd;
      record({ provider: 'anthropic', model: 'm', feature: 'chat', usd: 0.5, profile: 'work1234' });
      record({ provider: 'anthropic', model: 'm', feature: 'chat', usd: 0.25, profile: { id: 'home5678', dir: '/never/shown' } });
      assert.equal(record({ provider: 'x', model: 'm', feature: 'chat', usd: 0, profile: '../evil' }).profile, 'default', 'a bad id is not trusted');
      assert.equal(state.spend[0].profile, 'default', 'a row recorded without a profile counts as the migrated one');
      assert.equal(totals({ by: 'profile', id: 'work1234' }).usd, 0.5);
      assert.equal(round(totals({ by: 'month' }).usd - before), 0.75, 'the month total covers every profile');
      const P1 = { id: 'work1234' };
      const rp = handlers['usage:get'].fn({}, { profile: P1 });
      assert.equal(rp.profile.month.usd, 0.5); assert.equal(rp.profile.today.calls, 1);
      assert.equal(rp.byProfile.work1234.usd, 0.5); assert.equal(rp.byProfile.home5678.usd, 0.25); assert.ok(rp.byProfile.default.usd > 0);
      assert.ok(!JSON.stringify(rp).includes('/never/shown'), 'never a folder');
      assert.ok(!('profile' in handlers['usage:get'].fn({}, {})), 'no profile, no share');
      handlers['usage:caps'].fn({ caps: { browser: round(totals({ by: 'month' }).usd + 0.01, 2) } });
      assert.equal(checkCap({ kind: 'chat', usd: 0.2 }).cap, 'browser', 'one browser cap for all profiles');
      // the cap card goes to the asking profile's window
      const cards = [];
      const P2 = { id: 'home5678' };
      ctx = { ...fakeCtx, forProfile: P => ({ notify() {}, prompt: async req => { cards.push([P.id, req.kind]); return 'stop'; } }) };
      assert.equal(await capGate({ kind: 'chat', provider: 'anthropic', usd: 0.2, profile: P2 }), 'stop');
      assert.deepEqual(cards, [['home5678', 'cap']]);
      ctx = fakeCtx;
      handlers['usage:caps'].fn({ caps: { browser: 0 } });

      // report + usage:update + persistence (0o600, survives a reload, bad file -> defaults)
      const rep = handlers['usage:get'].fn({});
      assert.ok(rep.ok && rep.today.usd > 0 && rep.byProvider.anthropic && rep.byFeature.agent && rep.caps && rep.plans);
      await new Promise(r => setTimeout(r, 300));
      assert.ok(sent.some(([ch]) => ch === 'usage:update'));
      flush();
      const f = path.join(tmp, FILE);
      assert.equal(fs.statSync(f).mode & 0o777, 0o600);
      const all0 = totals({ by: 'all' });
      init(tmp);
      assert.deepEqual(totals({ by: 'all' }), all0);
      assert.equal(totals({ by: 'profile', id: 'work1234' }).usd, 0.5, 'profiles survive a reload');
      assert.deepEqual(Object.keys(plans()), ['opencode']);
      handlers['usage:caps'].fn({ caps: { task: 0.5, month: 20, browser: 30 } });
      flush();
      fs.writeFileSync(f, '{bad');
      const w = process.stderr.write; process.stderr.write = () => true;
      try { init(tmp); } finally { process.stderr.write = w; }
      assert.deepEqual(caps(), { task: 0.5, month: 20, browser: 30 }, 'a damaged usage.json never resets the owner\'s caps');
      assert.deepEqual(Object.keys(plans()), ['opencode'], '...or plans');
      fs.rmSync(path.join(tmp, OWN_FILE));
      fs.writeFileSync(f, '{bad');
      process.stderr.write = () => true;
      try { init(tmp); } finally { process.stderr.write = w; }
      assert.deepEqual(caps(), { ...DEFAULT_CAPS });
      fs.writeFileSync(path.join(tmp, OWN_FILE), JSON.stringify({ v: 1, caps: { task: 0.25, month: 0, browser: 0 } })); init(tmp);
      assert.equal(caps().browser, 0, '§154: a saved "no cap" is kept');
      fs.rmSync(path.join(tmp, OWN_FILE)); init(tmp);
      // pass 4.6 review: a huge or out-of-range usage is held at the ceiling, never zeroed; an estimate is kept on the row
      const huge = record({ provider: 'x', model: 'm', feature: 'agent', inTokens: 2e11, outTokens: 5e10, usd: 2e7, taskId: 'huge' });
      assert.deepEqual([huge.inTokens, huge.outTokens, huge.usd], [1e9, 1e9, 1e6], 'too big is the ceiling, not 0');
      assert.ok(checkCap({ kind: 'agent', taskId: 'huge' }), 'so the caps still see it');
      assert.equal(record({ provider: 'x', model: 'm', feature: 'agent', inTokens: 1, outTokens: 1, usd: NaN }).usd, 0);
      const estRow = record({ provider: 'x', model: 'm', feature: 'agent', inTokens: 1, outTokens: 1, usd: 0.4, est: true, taskId: 'est1' });
      assert.equal(estRow.est, true);
      assert.equal(spendTag(totals({ by: 'task', id: 'est1' })), '≈$0.40');
      // §268: mixed lyrics + chat spend keeps accurate dollar totals across profile, provider, model and feature
      record({ provider: 'anthropic', model: 'claude-sonnet-5-5', feature: 'chat', usd: 0.75, profile: 'work1234' });
      record({ provider: 'elevenlabs', model: 'scribe_v3', feature: 'lyrics', audioSeconds: 10, usd: 10 * 0.20 / 3600, est: true, profile: 'work1234' });
      record({ provider: 'elevenlabs', model: 'scribe_v3', feature: 'captions', usd: 0.5, profile: 'work1234' });
      const mix = report({ id: 'work1234' });
      assert.equal(mix.byFeature.lyrics.audioSeconds, 10);
      assert.ok(mix.byProfile.work1234.usd > 1.25 && mix.byProvider.elevenlabs.usd > 0.5 && mix.byModel.scribe_v3.usd > 0.5);
      // Incognito spend counts in memory/caps during the session, but never persists to usage.json or lifetime totals.
      flush();
      const persistedBefore = totals({ by: 'month' }).usd, lifeBefore = state.lifetime.anthropic || 0;
      record({ provider: 'anthropic', model: 'm', feature: 'agent', usd: 0.33, profile: 'incognito-abc12345' });
      record({ provider: 'anthropic', model: 'm', feature: 'agent', usd: 0.22, profile: { id: 'priv1234', incognito: true } });
      assert.equal(round(totals({ by: 'month' }).usd - persistedBefore, 2), 0.55, 'private spend counts in live session caps');
      assert.equal(state.lifetime.anthropic || 0, lifeBefore, 'private spend never increments persisted lifetime');
      flush(); init(tmp);
      assert.equal(round(totals({ by: 'month' }).usd, 4), round(persistedBefore, 4), 'private spend is never persisted to usage.json');
      console.log('usage self-check ok');
    } finally { file = null; fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
