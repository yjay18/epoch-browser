// Real-key test harness — BUILT IN PASS 4, NOT RUN IN THIS WORKFLOW. The main session runs it later, by hand.
// It reads ~/.config/epoch/test-keys.env (or fallback ~/.config/dot/test-keys.env) (ANTHROPIC_API_KEY, OPENCODE_API_KEY, COMMANDCODE_API_KEY, OPENAI_API_KEY) WITHOUT ever printing
// a value, takes a hard --budget <USD> and --models <list>, runs /ask, /chat and a long /do task in a throwaway test-mode
// profile against a local fixture shop, and prints a results table (success, steps, time, tokens, cost).
// OWNER: AI builder (pass 4). Contract: ARCHITECTURE.md 16.2.
//
// HARD RULES (do not relax):
//   - Never print, log or echo a key value; only "set" / "not set" per name. Every printed line is redacted too.
//   - Never touch the owner's real Epoch profile: always a throwaway userData (fs.mkdtempSync), a mock Keychain and no
//     notifications. The agent is confined to the fixture site (127.0.0.1): every "leave the site" confirm is a no.
//   - --budget is a hard stop: it is the whole-browser and per-task spending cap, so a call that would cross it pauses
//     (and the harness answers "stop"); no task starts once the session's spend reached it.
//   - Do NOT run this during the build workflow with real keys. It makes real paid API calls.
//
// Usage (later, by the main session):
//   npx electron app/test/real-keys.js --budget 2.00 --models anthropic:claude-haiku-5-5,opencode:<model>,commandcode:<model> [--tasks ask,chat,do] [--env <file>]
//   npx electron app/test/real-keys.js --budget 2 --models anthropic:claude-haiku-5-5 --tasks chatlong,context,translate,…
//                                                  the whole app in test mode (test/real-keys-app.js; --list names the tasks)
//   npx electron app/test/real-keys.js --fake      the same flow against local fake servers and a throwaway env file (no real calls, $0)
//   npx electron app/test/real-keys.js --tasks realtime --budget 0.30 [--env <file>] (OPENAI_API_KEY; never run during the build)
//   node app/test/real-keys.js --selftest          argument + env parsing and the fake servers (no keys, no network)
// Exports fakeServers() and fixtureSite() for e2e: a fake Anthropic + OpenAI-compatible API (streaming, tool calls,
// model lists with and without prices and :free flags, a pricing page) and the fixture shop.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ENV_FILE = path.join(os.homedir(), '.config', 'epoch', 'test-keys.env');
const LEGACY_ENV_FILE = path.join(os.homedir(), '.config', 'dot', 'test-keys.env');
const resolveEnvFile = (primary = ENV_FILE, fallback = LEGACY_ENV_FILE) => (fs.existsSync(primary) ? primary : fs.existsSync(fallback) ? fallback : primary);
const APP = path.resolve(__dirname, '..');
const NAMES = { anthropic: 'ANTHROPIC_API_KEY', opencode: 'OPENCODE_API_KEY', commandcode: 'COMMANDCODE_API_KEY', openai: 'OPENAI_API_KEY' };
const TASK_MS = 180000;
// Tasks that need the whole app (tabs, chat dock, dashboards…): test/real-keys-app.js. Selecting one, or --app, runs
// every selected task there instead of in the module-only run below.
const { APP_TASKS } = require('./real-keys-app');
const appMode = o => o.app || o.tasks.some(t => !['ask', 'chat', 'do'].includes(t));

/** Parse --budget, --models, --tasks, --env, --fake from argv. */
function args(argv = process.argv.slice(2)) {
  const out = { budget: 0, models: [], tasks: ['ask', 'chat', 'do'], env: '', fake: false, app: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--budget') out.budget = Number(argv[++i]) || 0;
    else if (argv[i] === '--models') out.models = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
    else if (argv[i] === '--tasks') out.tasks = String(argv[++i] || '').split(',').map(s => s.trim()).filter(t => ['ask', 'chat', 'do', ...Object.keys(APP_TASKS), 'realtime'].includes(t));
    else if (argv[i] === '--app') out.app = true;
    else if (argv[i] === '--env') out.env = String(argv[++i] || '');
    else if (argv[i] === '--fake') out.fake = true;
  }
  return out;
}

/**
 * Load the key env file WITHOUT exposing values. Returns only which slots are present (booleans) plus a private getter
 * the harness uses internally; the booleans are all that may ever be printed.
 * @returns {{ present:Object<string,boolean>, _get:(name:string)=>string|undefined }}
 */
function loadKeys(file = resolveEnvFile()) {
  const env = Object.create(null);
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* missing: no keys */ }
  for (const line of text.split('\n')) {
    const m = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line.trim());
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  const present = {};
  for (const n of Object.values(NAMES)) present[n] = !!env[n];
  return { present, _get: n => env[n] };
}

// ---- local fake servers (also for e2e) ----

const readBody = req => new Promise(resolve => { let s = ''; req.on('data', c => { s += c; }); req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { resolve({}); } }); });
const send = (res, status, body, type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
function sse(res, events) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [ev, data] of events) res.write((ev ? `event: ${ev}\n` : '') + `data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
  res.end();
}
const FAKE_MODELS = [ // with and without prices, a :free one (OpenRouter style), a Claude one for mixed routing
  { id: 'fake-free:free', pricing: { prompt: '0', completion: '0' } },
  { id: 'fake-pro', pricing: { prompt: '0.000001', completion: '0.000002' } },
  { id: 'plain-model' },
  { id: 'claude-haiku-5-5' }
];
const PRICING_HTML = '<!doctype html><title>Pricing</title><h1>Pricing</h1><table><tr><td>Plain Model</td><td>$0.50 input / $1.50 output per 1M tokens</td></tr>' +
  '<tr><td>Fake Pro</td><td>$1.00 / $2.00 per 1M tokens</td></tr><tr><td>Fake Free</td><td>free</td></tr></table>';
// pass 4.6: a plans-only page (like commandcode.ai/pricing): no model prices on it, so the lookup reads the next page
const PLANS_HTML = '<!doctype html><title>Plans</title><h1>Plans</h1><p>Starter $10 / month · Pro $40 / month · Teams: talk to us</p>';
// OpenCode Go refuses a request without x-opencode-session (seen with real keys); the fakes answer exactly the same
const MISSING_SESSION = { type: 'error', error: { type: 'MissingSessionID', message: 'Request is missing x-opencode-session and cannot be routed efficiently. Please see https://opencode.ai/docs/go/#where-can-i-use-it' } };
/** OpenCode's cost report in a usage object: list cost and plan allowance from the tokens; free models list $0. */
const ocCost = (model, inTok, outTok) => { const list = /free/.test(model) ? 0 : Math.round((inTok * 0.3 + outTok * 1.2)) / 1e6;
  return { cost: 0, opencode: { billing_source: list ? 'go' : 'free', list_cost: list, allowance: Math.round(list * 0.75 * 1e9) / 1e9, tokens: {} } }; };

let callN = 0;
/**
 * The fake model: deterministic. With browser tools it walks the fixture shop (read, then click "Copper Kettle" / "Next page" /
 * "Catalog" with a read in the same turn) and reports the price; a pricing-page prompt gets prices as JSON; a chat
 * asking for PONG gets PONG; anything else gets the sentence with a year from the prompt.
 * @returns {{ text:string, calls:{id:string,name:string,input:object}[] }}
 */
function brain({ system, userText, results, hasTools }) {
  if (/pricing page/i.test(system || '')) { // only the models the page names (a plans-only page names none)
    const on = [[/Plain Model/i, { id: 'plain-model', in: 0.5, out: 1.5 }], [/Fake Pro/i, { id: 'fake-pro', in: 1, out: 2 }]].filter(([re]) => re.test(userText)).map(([, m]) => m);
    return { text: JSON.stringify({ unit: 'per_1m', models: on }), calls: [] };
  }
  if (!hasTools) {
    if (/pong/i.test(userText)) return { text: 'PONG', calls: [] };
    const m = /[^.\n>]*\b\d{4}\b[^.\n<]*\./.exec(userText);
    return { text: m ? `From the page: ${m[0].trim()}` : 'ok', calls: [] };
  }
  const id = () => 'tc' + ++callN;
  if (!results.length) return { text: 'Reading the page.', calls: [{ id: id(), name: 'read_page', input: {} }] };
  let page = null;
  for (const r of results) { try { const j = JSON.parse(r); if (j && typeof j.text === 'string') page = j; } catch {} }
  if (page && /Price:/.test(page.text)) return { text: `The Copper Kettle costs ${(/Price:\s*([^\n·]+)/.exec(page.text) || [])[1].trim()}.`, calls: [] };
  const label = ['Copper Kettle', 'Next page', 'Catalog'].find(l => page && (page.clickables || []).includes(l));
  if (!label) return { text: 'I could not find it.', calls: [] };
  return { text: `Opening ${label}.`, calls: [{ id: id(), name: 'click', input: { text: label } }, { id: id(), name: 'read_page', input: {} }] };
}
const flatText = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => (b && b.type === 'text' ? b.text : '')).join('\n') : '');
// Streaming chat has skill tools and optional page context; the scripted browser-agent route stays separate.
const hasBrowserTools = body => { const names = (body.tools || []).map(t => t.name || t.function?.name); return names.includes('read_page') && !names.includes('skill_call') || !body.stream && names.includes('skill_call'); };

/**
 * Start the fake APIs on 127.0.0.1. Any path ending in /messages answers as Anthropic (needs x-api-key or Bearer),
 * /chat/completions as OpenAI, /models with FAKE_MODELS, /pricing with a pricing page, /plans with a plans-only page
 * and /pricing-limits with the pricing page again (Command Code's fallback). stream:true streams (SSE).
 * Paths under /oc/ are OpenCode (pass 4.6): a call without x-opencode-session gets OpenCode's exact 400, every answer
 * carries its cost report (cost 0, list_cost, allowance, billing_source "go"), and its model list adds beam-free.
 * opts.status: force an HTTP status for the next calls (e.g. 429, 401) — set it on the returned object.
 * @returns {Promise<{ base:string, requests:object[], status:number, close:()=>Promise<void> }>}
 */
async function fakeServers() {
  const state = { requests: [], status: 0, base: '', title: '' };
  const titleReply = (out, userText) => {
    if (state.title && !out.calls.length && userText.includes(require('../chat-title').INSTRUCTION)) out.text += '\n<epoch-title>' + state.title + '</epoch-title>';
    return out;
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const auth = req.headers['x-api-key'] || String(req.headers.authorization || '').replace(/^Bearer /, '');
    const oc = url.pathname.startsWith('/oc/');
    if (req.method === 'GET' && /\/(pricing|pricing-limits)$/.test(url.pathname)) return send(res, 200, PRICING_HTML, 'text/html');
    if (req.method === 'GET' && url.pathname.endsWith('/plans')) return send(res, 200, PLANS_HTML, 'text/html');
    if (req.method === 'GET' && url.pathname.endsWith('/models')) return auth ? send(res, 200, { object: 'list', data: oc ? [...FAKE_MODELS, { id: 'beam-free' }] : FAKE_MODELS }) : send(res, 401, { error: { message: 'no key' } });
    if (req.method !== 'POST') return send(res, 404, { error: 'not found' });
    const body = await readBody(req);
    state.requests.push({ path: url.pathname, headers: { ...req.headers, authorization: req.headers.authorization ? 'Bearer (set)' : undefined, 'x-api-key': req.headers['x-api-key'] ? '(set)' : undefined }, body });
    if (oc && !req.headers['x-opencode-session']) return send(res, 400, MISSING_SESSION);
    if (!auth) return send(res, 401, { error: { message: 'missing key' } });
    if (state.status) return send(res, state.status, { error: { message: `fake ${state.status}` } });
    if (url.pathname.endsWith('/messages')) { // Anthropic Messages
      const last = (body.messages || []).at(-1) || {};
      const results = Array.isArray(last.content) ? last.content.filter(b => b.type === 'tool_result').map(b => flatText(b.content)) : [];
      const userText = (body.messages || []).filter(m => m.role === 'user').map(m => flatText(m.content)).join('\n');
      const out = titleReply(brain({ system: flatText(body.system), userText, results, hasTools: hasBrowserTools(body) }), userText);
      const usage = { input_tokens: Math.ceil(JSON.stringify(body).length / 4), output_tokens: Math.ceil(out.text.length / 4) + 20 * out.calls.length };
      if (oc) Object.assign(usage, ocCost(body.model, usage.input_tokens, usage.output_tokens));
      const content = [{ type: 'text', text: out.text }, ...out.calls.map(c => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input }))];
      const stop = out.calls.length ? 'tool_use' : 'end_turn';
      if (!body.stream) return send(res, 200, { id: 'msg_fake', type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, usage });
      const half = Math.ceil(out.text.length / 2);
      return sse(res, [['message_start', { type: 'message_start', message: { id: 'msg_fake', usage: { input_tokens: usage.input_tokens, output_tokens: 1 } } }],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: out.text.slice(0, half) } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: out.text.slice(half) } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: usage.output_tokens, ...(oc ? ocCost(body.model, usage.input_tokens, usage.output_tokens) : {}) } }],
        ['message_stop', { type: 'message_stop' }]]);
    }
    if (url.pathname.endsWith('/chat/completions')) { // OpenAI-compatible
      const msgs = body.messages || [];
      let i = msgs.length; while (i > 0 && msgs[i - 1].role === 'tool') i--;
      const results = msgs.slice(i).map(m => String(m.content || ''));
      const userText = msgs.filter(m => m.role === 'user').map(m => String(m.content || '')).join('\n');
      const system = (msgs.find(m => m.role === 'system') || {}).content || '';
      const out = titleReply(brain({ system, userText, results, hasTools: hasBrowserTools(body) }), userText);
      const usage = { prompt_tokens: Math.ceil(JSON.stringify(body).length / 4), completion_tokens: Math.ceil(out.text.length / 4) + 20 * out.calls.length };
      if (oc) Object.assign(usage, { completion_tokens_details: { reasoning_tokens: 4 } }, ocCost(body.model, usage.prompt_tokens, usage.completion_tokens));
      const tool_calls = out.calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } }));
      if (!body.stream) return send(res, 200, { choices: [{ message: { role: 'assistant', content: out.text, ...(tool_calls.length ? { tool_calls } : {}) }, finish_reason: tool_calls.length ? 'tool_calls' : 'stop' }], usage });
      const half = Math.ceil(out.text.length / 2);
      const ev = [[null, { choices: [{ delta: { content: out.text.slice(0, half) } }] }], [null, { choices: [{ delta: { content: out.text.slice(half) } }] }],
        [null, { choices: [{ delta: {}, finish_reason: 'stop' }] }]];
      if (body.stream_options && body.stream_options.include_usage) ev.push([null, { choices: [], usage }]);
      ev.push([null, '[DONE]']);
      return sse(res, ev);
    }
    return send(res, 404, { error: 'not found' });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  state.base = `http://127.0.0.1:${server.address().port}`;
  state.close = () => new Promise(r => { server.closeAllConnections(); server.close(() => r()); }); // Chromium keeps sockets alive (55)
  return state;
}

/** The fixture shop for /ask and /do (127.0.0.1): home -> Catalog -> Next page -> Copper Kettle (Price: €37.50 · SKU CK-2291); /about for /ask. */
async function fixtureSite() {
  const page = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title><h1>${title}</h1>${body}`;
  const items = [['Tin Mug', 'tin-mug'], ['Oak Spoon', 'oak-spoon'], ['Linen Cloth', 'linen-cloth'], ['Glass Jar', 'glass-jar'], ['Copper Kettle', 'copper-kettle'], ['Clay Bowl', 'clay-bowl']];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const html = b => send(res, 200, b, 'text/html; charset=utf-8');
    if (url.pathname === '/') return html(page('Epoch Test Shop', '<p>Simple goods.</p><a href="/catalog?page=1">Catalog</a> <a href="/about">About</a>'));
    if (url.pathname === '/about') return html(page('About the shop', '<p>The shop sells household goods.</p><p>The shop was founded in 1987 in Utrecht by Mila Verhoef.</p>'));
    if (url.pathname === '/catalog') {
      const n = Math.min(2, Math.max(1, Number(url.searchParams.get('page')) || 1));
      const list = items.slice((n - 1) * 3, n * 3).map(([t, s]) => `<li><a href="/item/${s}">${t}</a></li>`).join('');
      return html(page(`Catalog · page ${n}`, `<ul>${list}</ul>${n < 2 ? '<a href="/catalog?page=2">Next page</a>' : ''}`));
    }
    const it = items.find(([, s]) => url.pathname === '/item/' + s);
    if (it) return html(page(it[0], it[1] === 'copper-kettle' ? '<p>Price: €37.50 · SKU CK-2291</p>' : '<p>Price: €4.00</p>'));
    send(res, 404, page('Not found', ''), 'text/html');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => { server.closeAllConnections(); server.close(() => r()); }) };
}

// ---- the run (Electron main) ----

/**
 * Boot the AI modules in a throwaway profile, install the env file's keys (never printed), run /ask, /chat and a long
 * /do task per model within --budget, and print one results table. Real calls unless --fake.
 */
async function run({ budget, models, tasks, env, fake }) {
  let electron;
  try { electron = require('electron'); } catch {}
  if (!electron || typeof electron !== 'object' || !electron.app) throw new Error('run this with electron: npx electron app/test/real-keys.js …');
  const { app, BrowserWindow, session } = electron;
  if (!(budget > 0) && !fake) throw new Error('--budget <USD> is required (a hard stop), e.g. --budget 1.00');
  if (fake && !(budget > 0)) budget = 1;
  if (!models.length) models = fake ? ['anthropic:claude-haiku-5-5', 'opencode:plain-model', 'commandcode:claude-haiku-5-5'] : [];
  if (!models.length) throw new Error('--models preset:model[,…] is required, e.g. anthropic:claude-haiku-5-5');
  // A throwaway profile, a mock Keychain, never the owner's Epoch profile or real Downloads.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-realkeys-'));
  app.setPath('userData', tmp);
  fs.mkdirSync(path.join(tmp, 'downloads'));
  app.setPath('downloads', path.join(tmp, 'downloads'));
  app.commandLine.appendSwitch('use-mock-keychain');
  process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
  const noDock = () => { try { if (app.dock) app.dock.hide(); } catch {} }; // a test run never shows a Dock icon or takes focus
  noDock();
  await app.whenReady();
  noDock();
  if (!fake) require('../http').install(electron); // the same Chromium-stack fetch as Epoch itself (ARCHITECTURE.md 55)
  // Electron's default app quits when the last window closes, and each task closes its page window: keep one open.
  const keeper = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  void keeper;

  const say = s => process.stdout.write(redact(s) + '\n');
  let secrets = [];
  const redact = s => secrets.reduce((t, k) => (k ? t.split(k).join('…') : t), String(s));

  const reg = require(path.join(APP, 'providers'));
  const usage = require(path.join(APP, 'usage'));
  const agent = require(path.join(APP, 'agent'));
  const profiles = require(path.join(APP, 'profiles'));
  let apis = null;
  // Every OpenCode request must carry x-opencode-session (pass 4.6): count them (never a value), and how many
  // conversations they made. In fake mode nothing but 127.0.0.1 is reachable at all.
  const oc = { requests: 0, withSession: 0, sessions: new Set() };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, init = {}) => {
    const u = new URL(String(url && url.url ? url.url : url));
    if (fake && u.hostname !== '127.0.0.1') return Promise.reject(new TypeError(`fake mode: no real network (${u.host})`));
    if ((/(^|\.)opencode\.ai$/.test(u.hostname) || u.pathname.startsWith('/oc/')) && (init.method || 'GET') === 'POST') {
      const sid = init.headers && init.headers['x-opencode-session'];
      oc.requests++;
      if (sid) { oc.withSession++; oc.sessions.add(sid); }
    }
    return realFetch(url, init);
  };
  if (fake) { // the same flow against local fakes: a throwaway env file, never the real one, and no network but 127.0.0.1
    apis = await fakeServers();
    env = path.join(tmp, 'fake-keys.env');
    fs.writeFileSync(env, 'ANTHROPIC_API_KEY=sk-ant-fake-' + 'a'.repeat(30) + '\nOPENCODE_API_KEY=oc-fake-' + 'o'.repeat(30) + '\nCOMMANDCODE_API_KEY=cc-fake-' + 'c'.repeat(30) + '\n', { mode: 0o600 });
    reg._setBase('anthropic', { baseUrl: apis.base + '/anthropic/v1' });
    reg._setBase('opencode', { baseUrl: apis.base + '/oc/openai/v1', modelsUrl: apis.base + '/oc/v1/models', messagesUrl: apis.base + '/oc/anthropic/v1/messages' });
    reg._setBase('commandcode', { baseUrl: apis.base + '/cc/v1' });
  }
  const keys = loadKeys(env || resolveEnvFile());
  secrets = Object.values(NAMES).map(n => keys._get(n)).filter(Boolean);
  say(`keys: ${Object.entries(keys.present).map(([n, v]) => `${n} ${v ? 'set' : 'not set'}`).join(' · ')}`);
  say(`budget: $${budget.toFixed(2)} (hard stop) · ${fake ? 'FAKE servers, no real calls' : 'REAL API calls'} · profile ${tmp}`);

  // pass 4.5: settings, chats and runs belong to a profile; this throwaway folder gets the one default profile
  await profiles.init(tmp);
  const P = profiles.fallback();
  const settings = require(path.join(APP, 'settings-store')).of(P);
  const slotKey = {};
  for (const [id, name] of Object.entries(NAMES)) slotKey[reg.slotOf(id)] = name;
  const keyOf = slot => (slotKey[slot] ? keys._get(slotKey[slot]) || null : null);
  agent.setKeySource(keyOf);
  agent.setGhost(false); // every task here runs in the harness's own hidden page
  reg.setMode(P, 'paid');
  // The harness ctx: caps answer "stop" (the budget is a hard stop), no notifications, no windows of Epoch's own.
  const handlers = {}, events = [];
  const capHits = [];
  const ctx = { app, userData: tmp, isTest: true, win: () => null, handle: (ch, fn) => { handlers[ch] = fn; },
    send: (ch, d) => events.push([ch, d]), sendTo: (_n, ch, d) => events.push([ch, d]), sendInternal: () => {}, notify: () => {},
    prompt: async req => { capHits.push(req.text); return req.safe; }, focusShell: () => {}, raiseShell: () => {} };
  usage.register(ctx);
  await handlers['usage:caps']({ caps: { task: budget, month: 0, browser: budget } });
  let chat = null;
  try { // /chat goes through the real chat-store path with fake tabs and the env keys
    chat = require(path.join(APP, 'chat-store'));
    chat._setDeps({ keys: { ready: Promise.resolve(), get: keyOf }, tabs: { list: () => ({ tabs: [] }), activeId: () => null, resolveRef: () => null, pageFor: () => null } });
    chat.register(ctx);
    if (apis && chat._setBase) for (const [id, b] of [['anthropic', '/anthropic/v1'], ['opencode', '/oc/openai/v1'], ['commandcode', '/cc/v1']]) chat._setBase(id, apis.base + b);
  } catch (e) { say(`chat-store not usable here: ${e.message}`); chat = null; }

  const site = await fixtureSite();
  let win = 0;
  const openPage = async url => {
    const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, session: session.fromPartition('rk-' + ++win) } });
    const wc = w.webContents;
    await wc.loadURL(url);
    const { normalizeInput } = require(path.join(APP, 'tabs'));
    return { w, page: { isHome: false, url: () => wc.getURL(), title: () => wc.getTitle(),
      exec: code => wc.executeJavaScriptInIsolatedWorld(1001, [{ code: String(code) }], true),
      async navigate(input) {
        const n = normalizeInput(String(input));
        if (!n.ok || !/^https?:/.test(n.url)) return { ok: false, error: 'blocked-url' };
        try { await wc.loadURL(n.url); } catch (e) { if (e.code !== 'ERR_ABORTED') return { ok: false, error: 'load-failed' }; }
        return { ok: true, url: wc.getURL() };
      } } };
  };
  // only the fixture: leaving it (a search engine, any real site), typing personal data and signing in are all "no"
  const confirm = async req => req.action === 'click' && !/leaves/.test(req.reason);

  const rows = [];
  const usd6 = n => '$' + n.toFixed(n > 0 && n < 0.001 ? 6 : 4); // sub-cent calls stay readable
  for (const spec of models) {
    const [preset, ...rest] = spec.split(':');
    const model = rest.join(':');
    const name = NAMES[preset];
    if (!reg.preset(preset) || !model) { rows.push({ spec, task: '-', ok: 'bad spec' }); continue; }
    if (name && !keys.present[name]) { rows.push({ spec, task: '-', ok: `skipped: ${name} not set` }); continue; }
    if (reg.preset(preset).probe && !fake) {
      const p = await reg.probeBaseUrl({ id: preset, key: keyOf(reg.slotOf(preset)) });
      say(`${preset}: ${p.ok ? 'endpoint ' + p.baseUrl : 'probe failed · ' + p.message}`);
    }
    settings.set('ai', { ...settings.get('ai'), provider: preset === 'anthropic' ? 'anthropic' : 'openai-compatible', model,
      baseUrl: preset === 'anthropic' ? '' : reg.effectiveBase(preset), mode: 'paid' });
    for (const task of tasks) {
      const spentNow = usage.totals({ by: 'session' }).usd;
      if (spentNow >= budget) { rows.push({ spec, task, ok: 'skipped: budget reached' }); continue; }
      const before = usage.totals({ by: 'session' });
      const t0 = Date.now();
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), TASK_MS);
      let r, ok = false, steps = 1, note = '', w = null;
      try {
        if (task === 'ask') {
          const o = await openPage(site.base + '/about');
          w = o.w;
          r = await agent.ask({ question: 'Who founded the shop, and in which year?', page: o.page, signal: ac.signal, profile: P });
          ok = !!(r.ok && /1987/.test(r.answer) && /Verhoef/i.test(r.answer));
          note = r.ok ? r.answer : r.message;
        } else if (task === 'do') {
          const o = await openPage(site.base + '/');
          w = o.w;
          r = await agent.run({ goal: 'Find the Copper Kettle in this shop\'s catalog, open it and tell me its price.', page: o.page, confirm, signal: ac.signal, inTab: true, profile: P });
          ok = !!(r.ok && /37[.,]50/.test(r.summary));
          steps = r.steps || 0;
          note = r.ok ? r.summary : r.message;
        } else if (task === 'chat') {
          if (!chat) throw new Error('chat-store not loaded');
          const deltas = events.length;
          r = await handlers['chat:send']({ provider: preset, model, text: 'Reply with exactly the word PONG.' }, { profile: P });
          const chunks = events.slice(deltas).filter(([ch]) => ch === 'chat:delta').length;
          const got = events.slice(deltas).filter(([ch]) => ch === 'chat:delta').map(([, d]) => d.text).join('');
          ok = !!(r.ok && /PONG/.test(got));
          note = r.ok ? `${got.trim().slice(0, 60)} · ${chunks} streamed chunks` : r.message;
        }
      } catch (e) { note = (e && e.message) || String(e); }
      finally { clearTimeout(timer); if (w && !w.isDestroyed()) w.destroy(); }
      const after = usage.totals({ by: 'session' });
      // cost = what the calls are worth (the provider's list cost when it reports one), "· plan" when a subscription paid
      const spend = { usd: after.usd - before.usd, planUsd: after.planUsd - before.planUsd, calls: after.calls - before.calls, freeCalls: after.freeCalls - before.freeCalls };
      rows.push({ spec, task, ok: ok ? 'ok' : 'FAIL', steps, ms: Date.now() - t0, inTokens: after.inTokens - before.inTokens,
        outTokens: after.outTokens - before.outTokens, usd: spend.usd, note: String(note || '').replace(/\s+/g, ' ').slice(0, 70),
        cost: usage.spendTag(spend) === 'free' ? 'free' : usd6(spend.usd) + (spend.planUsd > 0 ? (spend.planUsd >= spend.usd - 1e-9 ? ' · plan' : ` · ${usd6(spend.planUsd)} plan`) : '') });
    }
  }
  const total = usage.totals({ by: 'session' });
  const head = ['model', 'task', 'result', 'steps', 'time', 'in tok', 'out tok', 'cost', 'note'];
  const table = [head, ...rows.map(r => [r.spec, r.task, r.ok, r.steps ?? '', r.ms != null ? (r.ms / 1000).toFixed(1) + ' s' : '',
    r.inTokens ?? '', r.outTokens ?? '', r.cost || (r.usd != null ? '$' + r.usd.toFixed(4) : ''), r.note || ''].map(String))];
  const width = head.map((_, i) => Math.max(...table.map(r => r[i].length)));
  say('');
  for (const r of table) say(r.map((c, i) => c.padEnd(width[i])).join('  ').trimEnd());
  say(`\ntotal: ${total.calls} calls · ${total.inTokens} in / ${total.outTokens} out tokens · $${total.usd.toFixed(4)} of $${budget.toFixed(2)}`);
  if (capHits.length) say(`paused at the budget ${capHits.length} time(s)`);
  if (oc.requests) say(`opencode: ${oc.requests} requests · ${oc.withSession === oc.requests ? 'every one' : `ONLY ${oc.withSession}`} with x-opencode-session · ${oc.sessions.size} conversation(s)`);
  const plan = usage.plans().opencode;
  if (plan && plan.reported) say(`opencode plan: ${plan.spent} ${plan.currency} of ${plan.allowance} used (as OpenCode reports)`);
  globalThis.fetch = realFetch;
  usage.flush();
  await site.close();
  if (apis) await apis.close();
  return { rows, total, opencode: { requests: oc.requests, withSession: oc.withSession, sessions: oc.sessions.size } };
}

module.exports = { args, loadKeys, resolveEnvFile, run, fakeServers, fixtureSite, brain, ENV_FILE, LEGACY_ENV_FILE, FAKE_MODELS, MISSING_SESSION, PLANS_HTML };

// `electron test/real-keys.js` loads this file from Electron's default app, so require.main is not this module there.
const asScript = require.main === module || (!!process.versions.electron && process.argv.some(a => /real-keys\.js$/.test(a)));
if (asScript && process.argv.includes('--selftest')) {
  // node test/real-keys.js --selftest : argument + env parsing and the fake servers (no keys, no network, nothing printed from values).
  const assert = require('node:assert/strict');
  assert.deepEqual(args(['--budget', '1.5', '--models', 'a:b, c:d']), { budget: 1.5, models: ['a:b', 'c:d'], tasks: ['ask', 'chat', 'do'], env: '', fake: false, app: false });
  assert.ok(appMode(args(['--tasks', 'ask,translate'])) && !appMode(args(['--tasks', 'ask,do'])) && appMode(args(['--app'])), 'app tasks select the app run');
  assert.deepEqual(args(['--tasks', 'do,nope', '--fake']).tasks, ['do']);
  const tmp = path.join(os.tmpdir(), 'epoch-rk-' + Date.now() + '.env');
  fs.writeFileSync(tmp, 'ANTHROPIC_API_KEY="sk-ant-xxx"\nOPENCODE_API_KEY=oc\n# comment\n');
  try {
    const k = loadKeys(tmp);
    assert.deepEqual(k.present, { ANTHROPIC_API_KEY: true, OPENCODE_API_KEY: true, COMMANDCODE_API_KEY: false, OPENAI_API_KEY: false });
    assert.equal(k._get('ANTHROPIC_API_KEY'), 'sk-ant-xxx'); // internal only; never printed
    const resDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-rk-res-'));
    try {
      const pFile = path.join(resDir, 'epoch.env'), lFile = path.join(resDir, 'dot.env');
      assert.equal(resolveEnvFile(pFile, lFile), pFile, 'returns primary path when neither exists');
      fs.writeFileSync(lFile, 'OPENAI_API_KEY=legacy\n');
      assert.equal(resolveEnvFile(pFile, lFile), lFile, 'falls back to legacy path when primary is absent');
      fs.writeFileSync(pFile, 'OPENAI_API_KEY=epoch\n');
      assert.equal(resolveEnvFile(pFile, lFile), pFile, 'prefers primary path when both exist');
    } finally { fs.rmSync(resDir, { recursive: true, force: true }); }
  } finally { fs.rmSync(tmp, { force: true }); }
  assert.match(brain({ system: '', userText: 'say PONG', results: [], hasTools: false }).text, /PONG/);
  assert.equal(brain({ system: '', userText: 'x', results: [], hasTools: true }).calls[0].name, 'read_page');
  assert.deepEqual(brain({ system: '', userText: 'x', results: [JSON.stringify({ text: 'shop', clickables: ['Catalog'] })], hasTools: true }).calls.map(c => c.name), ['click', 'read_page']);
  assert.equal(hasBrowserTools({ stream: true, tools: require('../skills').TOOLS.concat(require('../skills').PAGE_TOOL) }), false, 'chat context tool does not select the scripted agent');
  (async () => {
    const f = await fakeServers();
    try {
      const j = async (p, body, h = { 'x-api-key': 'k' }) => (await fetch(f.base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) }));
      const m = await (await fetch(f.base + '/openai/v1/models', { headers: { authorization: 'Bearer k' } })).json();
      assert.ok(m.data.some(x => x.id.endsWith(':free')) && m.data.some(x => !x.pricing));
      const a = await (await j('/anthropic/v1/messages', { model: 'm', messages: [{ role: 'user', content: 'hi' }], tools: [{ name: 'read_page' }] })).json();
      assert.equal(a.stop_reason, 'tool_use'); assert.ok(a.usage.input_tokens > 0);
      const browser = await (await j('/x/v1/chat/completions', { model: 'm', messages: [{ role: 'user', content: 'PONG' }], tools: [{ type: 'function', function: { name: 'change_look' } }, { type: 'function', function: { name: 'read_page' } }] })).json();
      assert.equal(browser.choices[0].message.tool_calls[0].function.name, 'read_page', 'declared browser tools still select the agent, even alongside change_look');
      const s = await (await j('/anthropic/v1/messages', { model: 'm', stream: true, messages: [{ role: 'user', content: 'PONG please' }] })).text();
      assert.ok(s.includes('event: content_block_delta') && s.includes('PO') && s.includes('message_stop'));
      const o = await (await j('/x/v1/chat/completions', { model: 'm', stream: true, stream_options: { include_usage: true }, messages: [{ role: 'user', content: 'PONG' }] }, { authorization: 'Bearer k' })).text();
      assert.ok(o.includes('"usage"') && o.trim().endsWith('data: [DONE]'));
      assert.equal((await j('/anthropic/v1/messages', {}, {})).status, 401, 'no key: 401');
      f.status = 429;
      assert.equal((await j('/anthropic/v1/messages', {})).status, 429);
      assert.ok((await (await fetch(f.base + '/pricing')).text()).includes('per 1M'));
      assert.ok(f.requests.every(r => r.headers['x-api-key'] !== 'k'), 'requests are recorded without key values');
      f.status = 0;
      // pass 4.6: the fake OpenCode refuses a call without x-opencode-session exactly as the real one does, on both routes
      for (const p of ['/oc/openai/v1/chat/completions', '/oc/anthropic/v1/messages']) {
        const no = await j(p, { model: 'm', messages: [{ role: 'user', content: 'hi' }] });
        assert.equal(no.status, 400); assert.deepEqual(await no.json(), MISSING_SESSION);
      }
      const okc = await (await j('/oc/openai/v1/chat/completions', { model: 'm', messages: [{ role: 'user', content: 'PONG' }] }, { authorization: 'Bearer k', 'x-opencode-session': '0b0e7c1e-1111-4222-8333-444455556666' })).json();
      assert.ok(okc.usage.cost === 0 && okc.usage.opencode.billing_source === 'go' && okc.usage.opencode.list_cost > 0 && okc.usage.opencode.allowance > 0, 'its cost report');
      const oks = await (await j('/oc/anthropic/v1/messages', { model: 'claude-haiku-5-5', stream: true, messages: [{ role: 'user', content: 'PONG' }] }, { 'x-api-key': 'k', 'x-opencode-session': 's' })).text();
      assert.ok(/"list_cost":[\d.e-]+/.test(oks), 'streamed too');
      assert.ok((await (await fetch(f.base + '/oc/v1/models', { headers: { authorization: 'Bearer k' } })).json()).data.some(x => x.id === 'beam-free'));
      assert.ok(!(await (await fetch(f.base + '/plans')).text()).includes('per 1M'), 'a plans-only page');
      assert.deepEqual(JSON.parse(brain({ system: 'pricing page', userText: PLANS_HTML, results: [] }).text).models, [], 'nothing priced on a plans page');
    } finally { await f.close(); }
    console.log('real-keys self-check ok');
  })().catch(e => { console.error(e); process.exit(1); });
} else if (asScript) {
  const done = code => process.stdout.write('', () => process.exit(code)); // macOS pipes are async: flush first
  const o = args();
  if (process.argv.includes('--list')) { for (const [t, what] of Object.entries({ ...APP_TASKS, realtime: 'OpenAI Realtime SDP and text PONG · no mic or sound' })) process.stdout.write(`${t.padEnd(10)} ${what}\n`); done(0); }
  else (o.tasks.includes('realtime') ? require('./real-keys-realtime')(o, { loadKeys, ENV_FILE: resolveEnvFile() }) : appMode(o) ? require('./real-keys-app').runApp(o, { loadKeys, ENV_FILE: resolveEnvFile(), NAMES }) : run(o))
    .then(() => done(0), e => { process.stderr.write(`real-keys: ${e.message}\n`); done(1); });
}
