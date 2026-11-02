// Main-chat schedule drafts. Only an exact, live owner card can mutate the routine store.
'use strict';
const crypto = require('node:crypto'), F = require('./routine-format'), S = require('./skill-format');
const SYMBOLS = require('./data/schedules-symbols.json');
const NOTE = 'Each run asks first by notification. Runs only while Dot is open.';
const TAINT = 'Suggested from page content · check before saving';
const object = (v, keys) => { if (!S.plain(v) || Object.keys(v).some(k => !keys.includes(k))) S.bad('invalid schedule input'); return v; };
const idOf = v => { if (typeof v !== 'string' || !/^routine-[a-f0-9-]{36}$/.test(v)) S.bad('invalid schedule id'); return v; };
function trigger(v) {
  object(v, ['kind', 'time', 'zone', 'day', 'hours', 'url', 'selector', 'minutes']);
  return F.trigger(v);
}
function phrase(value) {
  const t = trigger(value), time = t.time?.replace(/^0/, '');
  if (t.kind === 'open') return 'When this profile opens';
  if (t.kind === 'hours') return 'Every ' + t.hours + (t.hours === 1 ? ' hour' : ' hours');
  if (t.kind === 'change') return 'When ' + t.url + ' changes · ' + t.selector + ' · Check every ' + t.minutes + ' minutes';
  return (t.kind === 'daily' ? 'Every day' : t.kind === 'weekday' ? 'Every weekday' : 'Every ' + ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][t.day]) + ' at ' + time + ' · ' + t.zone;
}
const dollars = n => '$' + (Number.isInteger(n) ? n : Number(n.toFixed(2)) === n ? n.toFixed(2) : n);
const capsText = b => 'Up to ' + dollars(b.spend) + ' a run, ' + dollars(b.daily) + ' a day · ' + b.steps + ' steps · ' + b.minutes + ' minutes';
function draft(input) {
  object(input, ['name', 'goal', 'trigger', 'startUrl', 'caps']);
  const t = trigger(input.trigger), start = input.startUrl === undefined ? null : F.url(input.startUrl);
  if (input.caps !== undefined) object(input.caps, ['steps', 'minutes', 'spend', 'daily']);
  // routine-format owns the defaults and all budget bounds. No tool input carries grants or execution flags.
  return F.clean({ name: input.name, goal: input.goal, triggers: [t], budgets: input.caps,
    steps: [...(start ? ['Open ' + start] : []), F.text(input.goal, 4000).slice(0, 2000)], sites: start ? [start] : [] });
}
const schema = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const idSchema = schema({ id: { type: 'string', description: 'The saved routine id returned by list_schedules.' } });
const TOOLS = [
  { name: 'create_schedule', description: 'Draft a browser schedule for owner review. Never saves or runs it. The owner must click Save schedule in chat.', input_schema: { ...schema({ name: { type: 'string', maxLength: 64 }, goal: { type: 'string', maxLength: 4000 }, trigger: { type: 'object', description: 'Existing trigger schema: {kind:daily|weekday|weekly,time:HH:MM,zone:IANA,day?:0..6}; weekday means Mon–Fri, weekly is one weekday. Or {kind:hours,hours:1..168}, {kind:open}, {kind:change,url,selector,minutes:5..1440}.', properties: { kind: { type: 'string', enum: ['daily', 'weekday', 'weekly', 'hours', 'open', 'change'] }, time: { type: 'string' }, zone: { type: 'string' }, day: { type: 'integer' }, hours: { type: 'number' }, url: { type: 'string' }, selector: { type: 'string' }, minutes: { type: 'number' } }, required: ['kind'], additionalProperties: false }, startUrl: { type: 'string' }, caps: { type: 'object', properties: { steps: { type: 'integer' }, minutes: { type: 'number' }, spend: { type: 'number' }, daily: { type: 'number' } }, additionalProperties: false } }), required: ['name', 'goal', 'trigger'] } },
  { name: 'list_schedules', description: 'List this profile’s schedules, triggers, caps and pause state.', input_schema: schema({}) },
  ...[['pause_schedule', 'Pause'], ['resume_schedule', 'Resume'], ['delete_schedule', 'Delete'], ['run_schedule_now', 'Run now']].map(([name, verb]) => ({ name, description: verb + ' a saved schedule after the owner confirms its chat card.', input_schema: idSchema }))
];
const INSTRUCTIONS = 'Use create_schedule when the owner asks to schedule a browser task. Use the existing trigger schema; weekday means every weekday, weekly means one weekday. Default time zone: ZONE. Scheduling only works while Dot is open and every run asks by notification. A draft is never saved until the owner clicks Save schedule. Never claim a card was accepted or a task ran. Schedule tools cannot change permissions or sign-in grants.';
function create(P, overrides = {}) {
  const pending = new Map();
  const d = { store: () => require('./routines').of(P), run: id => require('./routines').run(P, id, { scheduled: true }), isTest: () => false, pause: (id, paused) => require('./routines').pause(P, id, paused), remove: id => require('./routines').remove(P, id), update() {}, changed() {}, ...overrides };
  function allowed() { if (!P?.dir || P.incognito) S.bad('Schedules are unavailable in private windows'); }
  function call(name, input, { chatId, message, state }) {
    allowed();
    if (!TOOLS.some(t => t.name === name)) S.bad('unknown schedule tool');
    let value, routine;
    if (name === 'create_schedule') value = draft(input);
    else {
      object(input, name === 'list_schedules' ? [] : ['id']);
      if (name === 'list_schedules') return { ok: true, schedules: d.store().state.routines.map(r => ({ id: r.id, name: r.name, goal: r.goal, triggers: r.triggers.map(phrase), caps: r.budgets, paused: r.paused })) };
      routine = d.store().get(idOf(input.id)); if (!routine) S.bad('schedule not found');
    }
    if ((message.scheduleCards?.length || 0) >= 8 || pending.size >= 100) S.bad('review the pending schedule cards first');
    const card = { token: crypto.randomBytes(24).toString('hex'), action: name, name: (value || routine).name, goal: (value || routine).goal,
      trigger: (value || routine).triggers.map(phrase).join('; '), caps: capsText((value || routine).budgets), note: NOTE, tainted: !!(state.viewTainted || state.tabTainted || state.dashboardTainted), status: 'pending', symbols: SYMBOLS };
    (message.scheduleCards ||= []).push(card);
    pending.set(card.token, { chatId, message, card, value, routine, version: routine?.version, digest: routine && F.digest(routine) });
    return { ok: true, status: 'awaiting owner confirmation', name: card.name, trigger: card.trigger, caps: card.caps, note: NOTE };
  }
  async function confirm(input, message) {
    allowed(); object(input, ['chatId', 'messageId', 'token', 'accept']);
    if (typeof input.token !== 'string' || !/^[a-f0-9]{48}$/.test(input.token) || typeof input.accept !== 'boolean') S.bad('invalid schedule confirmation');
    const item = pending.get(input.token);
    if (!item || item.chatId !== input.chatId || item.message !== message || message.id !== input.messageId || message.streaming) S.bad('schedule card expired');
    pending.delete(input.token); const { card, value, routine } = item;
    if (!input.accept) { card.status = 'cancelled'; return { ok: true }; }
    try {
      if (routine && (d.store().get(routine.id) !== routine || routine.version !== item.version || F.digest(routine) !== item.digest)) S.bad('schedule changed; ask again');
      if (card.action === 'create_schedule') { d.store().save(value); card.status = 'saved'; }
      else if (card.action === 'delete_schedule') { d.remove(routine.id); card.status = 'deleted'; }
      else if (card.action === 'run_schedule_now') {
        if (d.isTest()) S.bad('Schedule execution is off in test mode');
        card.status = 'requested';
        // The existing scheduled path still asks by notification, observes Pause all and uses unattended grants.
        Promise.resolve(d.run(routine.id)).then(result => {
          card.status = result?.ok ? 'finished' : result?.error === 'skipped' ? 'skipped' : 'failed';
          if (!result?.ok) card.error = String(result?.message || ({ paused: 'Schedules are paused', busy: 'This schedule is already running', skipped: 'Run skipped' })[result?.error] || 'Run stopped · view Runs').slice(0, 300);
          d.changed(item.chatId, message);
        }).catch(() => { card.status = 'failed'; card.error = 'Could not start this run'; d.changed(item.chatId, message); });
      } else {
        if (card.action === 'resume_schedule' && routine.failures >= 3) S.bad('test and save this schedule in Settings before resuming');
        d.pause(routine.id, card.action === 'pause_schedule');
        card.status = card.action === 'pause_schedule' ? 'paused' : 'resumed';
      }
      d.update(); return { ok: true };
    } catch (e) { card.status = 'expired'; card.error = String(e.message).slice(0, 300); throw e; }
  }
  function finish(message, state, stopped) {
    for (const card of message.scheduleCards || []) {
      card.tainted ||= !!(state?.viewTainted || state?.tabTainted || state?.dashboardTainted);
      if (stopped) { pending.delete(card.token); card.status = 'expired'; }
    }
  }
  function clear(chatId) { for (const [key, item] of pending) if (!chatId || item.chatId === chatId) { item.card.status = 'expired'; pending.delete(key); } }
  return { call, confirm, finish, clear };
}
function register(c) {
  c.handle('schedules:open', (p, { W, from, profile }) => {
    if (profile?.incognito) S.bad('Schedules are unavailable in private windows');
    object(p, ['view']);
    if (!['runs', 'settings'].includes(p.view) || p.view === 'runs' && from !== 'settings' || p.view === 'settings' && from !== 'ghosts') S.bad('invalid schedules view');
    if (p.view === 'runs') return W.ghostsOpen ? { ok: true } : c.toggleGhosts(W);
    const id = W.tabs.openSettings(), wc = W.tabs.wcOf(id);
    const go = () => { if (!wc.isDestroyed()) wc.send('settings:section', { section: 'routines' }); };
    if (wc.isLoading()) wc.once('did-finish-load', go); else go();
    return { ok: true, id };
  }, ['settings', 'ghosts']);
}
module.exports = { TOOLS, INSTRUCTIONS, NOTE, TAINT, SYMBOLS, draft, phrase, capsText, create, register };
