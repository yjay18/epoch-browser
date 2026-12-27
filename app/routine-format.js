// Owner-authored routines use the same bounded skill schemas as bundled and plugin skills.
'use strict';
const S = require('./skill-format'), crypto = require('node:crypto');
const text = (v, n = 2000) => { if (typeof v !== 'string' || v.length > n || /\0/.test(v)) S.bad('invalid routine text'); return v.trim(); };
const list = (v, max, fn) => { if (!Array.isArray(v) || v.length > max) S.bad('invalid routine list'); return v.map(fn); };
const number = (v, min, max) => { if (!Number.isFinite(v) || v < min || v > max) S.bad('invalid routine budget'); return v; };
// An empty (null or absent) cap means no limit for that cap; the app-wide spend caps in usage.js still apply.
const cap = (v, min, max) => v == null ? null : number(v, min, max);
function url(v) { const u = new URL(text(v)); if (!/^https?:$/.test(u.protocol) || u.username || u.password) S.bad('use an HTTP or HTTPS URL'); return u.href; }
function zone(v) { try { new Intl.DateTimeFormat('en', { timeZone: v }).format(); } catch { S.bad('invalid time zone'); } return text(v, 80); }
function trigger(v) {
  if (!S.plain(v)) S.bad('invalid trigger');
  if (v.kind === 'open') return { kind: 'open' };
  if (v.kind === 'change' && !text(v.selector, 2048)) S.bad('choose an element selector');
  if (v.kind === 'change') return { kind: 'change', url: url(v.url), selector: text(v.selector, 2048), minutes: number(v.minutes ?? 30, 5, 1440) };
  if (v.kind === 'minutes') {
    if (!Number.isInteger(v.minutes) || v.minutes < 1 || v.minutes > 1440) S.bad('Choose 1 to 1440 whole minutes');
    return { kind: 'minutes', minutes: v.minutes };
  }
  if (v.kind === 'hours') return { kind: 'hours', hours: number(v.hours, 1, 168) };
  if (!['daily', 'weekday', 'weekly'].includes(v.kind) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time)) S.bad('invalid time trigger');
  const r = { kind: v.kind, time: v.time, zone: zone(v.zone) };
  if (v.kind === 'weekly') { r.day = number(v.day, 0, 6); if (!Number.isInteger(r.day)) S.bad('invalid weekday'); }
  return r;
}
function clean(v) {
  if (!S.plain(v)) S.bad('invalid routine');
  const name = text(v.name, 64), goal = text(v.goal, 4000);
  if (!name || !goal || /[\r\n]/.test(name) || name.startsWith('/') || /\s{2}/.test(name)) S.bad('name and goal are required');
  const parameters = list(v.parameters || [], 32, p => {
    if (!S.plain(p) || (!/^[a-z][a-z0-9_]{0,47}$/.test(p.name) || ['constructor', 'prototype'].includes(p.name))) S.bad('invalid parameter name');
    const value = text(p.default ?? '', 2000);
    if (/pass(word|code)|secret|token|card|cvv|otp|totp|\bpin\b/i.test(p.name) || sensitiveValue(value)) S.bad('sensitive parameters are not allowed');
    return { name: p.name, default: value };
  });
  if (new Set(parameters.map(p => p.name)).size !== parameters.length) S.bad('duplicate parameter');
  const steps = list(v.steps, 100, x => text(x)); if (!steps.length || steps.some(x => !x)) S.bad('add routine steps');
  const b = v.budgets || {};
  const runMode = v.runMode === undefined ? 'ask' : v.runMode;
  if (!['ask', 'open', 'background', 'wake'].includes(runMode)) S.bad('invalid schedule run mode');
  if (b.steps != null && !Number.isInteger(b.steps)) S.bad('steps must be an integer');
  return { name, goal, steps, parameters, sites: list(v.sites || [], 40, x => new URL(url(x)).origin), checks: list(v.checks || [], 30, x => text(x, 500)),
    budgets: { steps: cap(b.steps, 1, 1000), minutes: cap(b.minutes, 1, 120), spend: cap(b.spend, 0, 100), daily: cap(b.daily, 0, 1000) },
    triggers: list(v.triggers || [], 12, trigger), paused: v.paused === true, ...(runMode === 'ask' ? {} : { runMode }) };
}
function sensitiveValue(v) { return require('./history').KEYISH.test(v) || /(?:\d[ -]?){13,19}/.test(v) || /\b(?:password|secret|token|cvv|one.time.code)\s*[:=]/i.test(v); }
const digest = v => crypto.createHash('sha256').update(JSON.stringify(clean(v))).digest('hex');
function snapshot(id, v, version = 1) {
  const properties = Object.fromEntries(v.parameters.map(p => [p.name, { type: 'string', maxLength: 2000 }]));
  const entry = { instructions: 'instructions.md', apis: ['routines.run'], actions: [{ name: 'run', description: v.goal.slice(0, 1000), api: 'routines.run', input_schema: { type: 'object', properties, required: [], additionalProperties: false } }] };
  S.entry(entry);
  return { manifest: { id, name: v.name, version: version + '.0.0', author: 'Epoch owner', provides: ['skill'], assets: [], settings: {}, capabilities: [], description: v.goal.slice(0, 200), entries: { skill: entry } }, files: { 'instructions.md': Buffer.from(v.goal + '\n' + v.steps.join('\n') + '\nRun only when the owner requests this routine by name. Sites are informational. All browser permission gates still apply.').toString('base64') } };
}
// Calendar scans use real instants in the owner's IANA zone: a time lost to a DST gap runs at the first minute after it; repeated times run once per date.
function next(t, after, anchor = after) {
  // Retain the original minute boundary after late timer delivery or sleep.
  if (t.kind === 'minutes') {
    const interval = t.minutes * 60000;
    return anchor + (Math.floor((after - anchor) / interval) + 1) * interval;
  }
  if (t.kind === 'hours') return after + t.hours * 3600e3;
  if (!['daily', 'weekday', 'weekly'].includes(t.kind)) return null;
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: t.zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
  const parts = at => Object.fromEntries(f.formatToParts(at).map(x => [x.type, x.value]));
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], date = p => p.year + p.month + p.day;
  // The days that have had their time: today, and the day of the run before (§457: the clock shows it twice when it goes back).
  const had = [after, anchor].map(parts).filter(p => p.hour + ':' + p.minute >= t.time).map(date);
  for (let at = Math.floor(after / 60000) * 60000 + 60000, end = at + 8 * 86400e3; at < end; at += 60000) {
    const p = parts(at), day = days.indexOf(p.weekday);
    if (p.hour + ':' + p.minute < t.time || t.kind === 'weekday' && (day === 0 || day === 6) || t.kind === 'weekly' && day !== t.day) continue;
    if (had.includes(date(p))) continue;
    return at;
  }
  S.bad('could not find the next scheduled time');
}
module.exports = { clean, digest, snapshot, next, trigger, text, url, sensitiveValue };
