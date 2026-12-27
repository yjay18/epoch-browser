// Local MCP endpoint inside Epoch: a Unix-domain socket that the stdio bridge (bin/epoch-mcp.js) connects to. Epoch speaks MCP
// here (initialize, ping, tools/list, tools/call; line-delimited JSON-RPC 2.0). Each agent presents a per-agent token
// (agents-registry.js); an unknown agent triggers a one-time approval card in Epoch on its first tool call. Approved agents
// drive GHOST tabs (unlimited) and may call login (vault fill, never revealing a password); never payment actions, never
// keys/vault contents/history dumps. Main process; node:net is required inside functions.
// Pass 4.5 (TAKEOVER, ARCHITECTURE.md 17.6.3): an agent is approved into one profile and only reaches that profile; each
// approved connection is one takeover task, so while the owner has the wheel its next tool call is held (no timeout,
// progress notifications) and returns, after hand back, its result plus the hand-back. request_takeover asks for it.
// Area: build-install. Contract: ARCHITECTURE.md 16 and 17. Never listens in test mode unless a test calls start().
// Self-checks: node mcp-server.js (bridge <-> socket <-> fakes)   electron mcp-server.js (against a test-mode Epoch)
'use strict';

const path = require('node:path');
const registry = require('./agents-registry');

// Socket + a discovery file so bin/epoch-mcp.js can find a running Epoch. Both live under userData, 0o600.
const SOCK = 'mcp.sock';
const DISCOVERY = 'mcp.json'; // { socket:'<abs path>', pid, startedAt }
const { PROTOCOLS, TOOLS, DEFS, initializeResult } = require('./bin/mcp-tools'); // shared with the bridge
const MAX_LINE = 1024 * 1024;
const MAX_STR = 2000;
const APPROVAL_MS = 120000; // an approval card waits longer than the usual 60 s
const PROGRESS_MS = 15000;  // a held call tells a client that sent a progressToken "still paused" this often
const PAUSED_MSG = 'paused · the owner has the wheel';

function socketPath(dir) { return path.join(dir, SOCK); }

/** Does text carry something that looks like a payment card number (13-19 digits passing Luhn)? Pure. */
function hasCardNumber(text) {
  for (const m of String(text).match(/\d(?:[ -]?\d){12,18}/g) || []) {
    const d = m.replace(/\D/g, '');
    let sum = 0;
    for (let i = 0; i < d.length; i++) { let n = +d[d.length - 1 - i]; if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
    if (sum % 10 === 0) return true;
  }
  return false;
}

const fail = (code, message) => Object.assign(new Error(message), { code });
const short = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const text = t => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) }] });
const toolError = message => ({ content: [{ type: 'text', text: short(message, 500) }], isError: true });

// ---- state (main process, memory only) ----
let ctx = null;
let deps = null;
let server = null;
let sockFile = null;
let discoveryFile = null;
const conns = new Set();
const uploadSlots = new Map();
const uploadDenials = new WeakMap();
let asking = null; // the one approval card on screen at a time: { conn, p }

function defaults() {
  const profiles = () => require('./profiles');
  return {
    ghost: require('./ghost'),
    autofill: require('./autofill'),
    takeover: require('./takeover'),
    normalize: input => require('./tabs').normalizeInput(input),
    space: P => require('./tabs').of(P).currentSpace(),
    isolatedDefault: P => { const g = require('./settings-store').of(P).get('ghost'); return !!g && g.session === 'isolated'; },
    // which profile an agent belongs to, and its approvals there (17.6.3): a token names one profile, never more
    registry: {
      verify: token => registry.verifyAny(token),
      approve: (P, o) => registry.of(P).approve(o),
      isActive: (P, id) => registry.of(P).isActive(id),
      isolated: (P, id) => registry.of(P).isIsolated(id), // §204: this agent works signed out
      list: P => registry.of(P).list()
    },
    findProfile: ref => { const pr = profiles(), r = String(ref || '').trim().toLowerCase(); return r ? pr.get(r) || pr.list().find(x => x.name.toLowerCase() === r) || null : null; },
    focused: () => profiles().lastUsed(),
    windowOf: P => profiles().windowOf(P),
    progressMs: PROGRESS_MS
  };
}
const pc = P => (ctx && P && typeof ctx.forProfile === 'function' ? ctx.forProfile(P) : ctx);
const ghostsOf = P => (typeof deps.ghost.of === 'function' ? deps.ghost.of(P) : deps.ghost);

/**
 * Start the socket server under ctx.userData: unlink a stale socket, listen 0o600, write the discovery file.
 * register() calls it outside test mode; tests call it directly on a throwaway userData (deps may replace modules).
 * @returns {Promise<{socket:string}>}
 */
function start(c = register.ctx, over = {}) {
  if (server) return Promise.resolve({ socket: sockFile });
  ctx = c;
  deps = { ...defaults(), ...over };
  const fs = require('node:fs');
  let sock = socketPath(ctx.userData);
  // sun_path holds 104 bytes on macOS: a long userData gets a per-profile socket in the private temp dir instead
  if (Buffer.byteLength(sock) > 100) sock = path.join(require('node:os').tmpdir(), `epoch-mcp-${registry.hashToken(ctx.userData).slice(0, 12)}.sock`);
  return new Promise((resolve, reject) => {
    fs.rmSync(sock, { force: true });
    const srv = require('node:net').createServer(onConnection);
    srv.once('error', reject);
    const mask = process.umask(0o177); // the socket is created owner-only (listen binds synchronously)
    try {
      srv.listen(sock, () => {
        srv.off('error', reject);
        srv.on('error', e => process.stderr.write(`mcp: ${e.code || e.message}\n`));
        fs.chmodSync(sock, 0o600);
        server = srv; sockFile = sock; discoveryFile = path.join(ctx.userData, DISCOVERY);
        require('./store').writePrivate(discoveryFile, JSON.stringify({ socket: sock, pid: process.pid, startedAt: Date.now() }));
        resolve({ socket: sock });
      });
    } finally { process.umask(mask); }
  });
}

/** Close every connection (their ghost tabs close), the socket and the discovery file. Synchronous: safe on quit. */
function stop() {
  const fs = require('node:fs');
  for (const c of [...conns]) { c.sock.destroy(); drop(c); }
  if (!server) return;
  server.close();
  server = null;
  try { fs.rmSync(sockFile, { force: true }); } catch {}
  try { if (JSON.parse(fs.readFileSync(discoveryFile, 'utf8')).pid === process.pid) fs.rmSync(discoveryFile, { force: true }); } catch {}
}

/** A revoked agent: end its live connections now (agents-registry calls this from mcp:revoke). */
function dropAgent(id) { for (const c of [...conns]) if (c.agentId === id) { c.sock.destroy(); drop(c); } }

function onConnection(sock) {
  const conn = { sock, name: 'mcp agent', agentId: null, denied: false, hello: false, closed: false, profile: null, task: null, shot: false,
    ghosts: new Map(), used: new Map(), useSeq: 0, queue: Promise.resolve(), ctrl: new AbortController(), devAnswers: new Map(), signIns: new Set(), sites: new Set(), // hosts the owner allowed login on, and Always ask hosts they allowed
    cancelled: new Set(), handBack: null }; // cancelled: request ids the client gave up on; handBack: one a cancelled call could not carry
  conns.add(conn);
  let buf = '';
  sock.setEncoding('utf8');
  sock.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) onLine(conn, l); }
    if (buf.length > MAX_LINE) sock.destroy();
  });
  sock.on('close', () => drop(conn));
  sock.on('error', () => {});
}

function drop(conn) {
  if (conn.closed) return;
  conn.closed = true;
  void require('./devtools').release(conn.devAnswers);
  conn.ctrl.abort(); // an approval or confirm card for it resolves to its safe choice
  if (conn.task) conn.task.end(); // a held call ends; a ghost the owner is driving stays their tab
  for (const h of conn.ghosts.values()) { try { h.close(); } catch {} } // its ghost tabs go with it
  conn.ghosts.clear();
  conns.delete(conn);
}

function write(conn, obj) { if (!conn.closed && !conn.sock.destroyed) conn.sock.write(JSON.stringify(obj) + '\n'); }
const answer = (conn, id, result) => write(conn, { jsonrpc: '2.0', id, result });
const rpcError = (conn, id, code, message) => write(conn, { jsonrpc: '2.0', id, error: { code, message } });

function onLine(conn, line) {
  let msg;
  try { msg = JSON.parse(line); } catch { return rpcError(conn, null, -32700, 'parse error'); }
  if (!conn.hello) { // the bridge's first line: {epoch:'hello', v:1, name, token} (or legacy dot:'hello')
    if (!msg || (msg.epoch !== 'hello' && msg.dot !== 'hello')) return conn.sock.destroy();
    conn.hello = true;
    conn.protoKey = msg.epoch === 'hello' ? 'epoch' : 'dot';
    const v = deps.registry.verify(msg.token); // {profile, agent}: the one profile this token was approved into
    conn.name = v ? v.agent.name : registry.cleanName(msg.name);
    conn.agentId = v ? v.agent.id : null;
    conn.profile = v ? v.profile : deps.findProfile(msg.profile); // a new agent: the profile its bridge names, else the focused one
    return write(conn, { [conn.protoKey]: 'hello', v: 1, approved: !!v });
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return rpcError(conn, null, -32600, 'invalid request');
  const { id, method, params } = msg;
  // MCP cancellation: a request the client gave up on (often a held call timing out) must never run later
  if (method === 'notifications/cancelled' && params && (typeof params.requestId === 'string' || Number.isInteger(params.requestId))) {
    if (conn.upload?.reqId === params.requestId) conn.upload.ctrl.abort();
    if (conn.cancelled.size < 1000) conn.cancelled.add(params.requestId);
    return;
  }
  if (typeof method !== 'string' || id === undefined || id === null) return; // notifications and stray responses need no answer
  const p = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
  if (method === 'initialize') return answer(conn, id, initializeResult(p, version())); // the bridge answers this itself now
  if (method === 'ping') return answer(conn, id, {});
  if (method === 'tools/list') return answer(conn, id, { tools: DEFS });
  if (method !== 'tools/call') return rpcError(conn, id, -32601, `method not found: ${short(method, 60)}`);
  const name = typeof p.name === 'string' ? p.name : '';
  if (!TOOLS.includes(name)) return rpcError(conn, id, -32602, `unknown tool: ${short(name, 60)}`);
  const args = p.arguments && typeof p.arguments === 'object' && !Array.isArray(p.arguments) ? p.arguments : {};
  const meta = p._meta && typeof p._meta === 'object' && !Array.isArray(p._meta) ? p._meta : null;
  // one call at a time per connection: two clicks must not race on the same page's marks
  // a cancelled request gets no answer (the MCP rule); its id is forgotten once its turn is over
  const reply = r => { if (!conn.cancelled.delete(id)) answer(conn, id, r); };
  conn.queue = conn.queue.then(() => call(conn, name, args, meta, id)).then(reply, e => reply(toolError(e && e.message || e)));
}

let ver = null;
function version() { if (!ver) { try { ver = String(require('./package.json').version); } catch { ver = '0'; } } return ver; }

/**
 * Approved now? Asks the owner once per connection (one card at a time across agents).
 * true | false (denied) | null (busy with another agent's card) | 'pending' (the card was not answered: ask again next call).
 */
async function approved(conn) {
  if (conn.agentId && conn.profile && deps.registry.isActive(conn.profile, conn.agentId)) return true;
  if (conn.agentId) { conn.agentId = null; conn.denied = true; } // revoked while connected
  if (conn.denied) return false;
  if (asking && asking.conn !== conn) return null;
  if (!asking) {
    const a = { conn, p: askOwner(conn) };
    asking = a;
    a.p.finally(() => { if (asking === a) asking = null; }).catch(() => {});
  }
  return asking.p;
}

async function askOwner(conn) {
  const P = conn.profile || (conn.profile = deps.focused()); // the card shows in that profile's window and approves into it only
  // the name is whatever the program said it is: the card says so, and every sign-in still asks per site
  const choice = await pc(P).prompt({ kind: 'mcp', origin: conn.name,
    text: '(the name it gave itself) · a program on this Mac wants to use Epoch with your signed-in session, in ghost tabs you can watch. Allow it?',
    choices: [{ id: 'allow', label: 'allow' }, { id: 'deny', label: 'deny' }], safe: 'later' }, // 'later' is no choice: only an unanswered card gives it
  { signal: conn.ctrl.signal, timeoutMs: APPROVAL_MS });
  if (choice === 'later' && !conn.closed) return 'pending'; // the owner was away: not a "no"
  if (choice !== 'allow' || conn.closed) { conn.denied = true; return false; }
  const token = registry.newToken();
  conn.agentId = deps.registry.approve(P, { name: conn.name, tokenHash: registry.hashToken(token) });
  write(conn, { [conn.protoKey || 'epoch']: 'token', token }); // handed back once; the bridge keeps it (0600) and never shows it to the agent
  if (pc(P).sendTo) pc(P).sendTo('settings', 'mcp:update', { agents: deps.registry.list(P) });
  return true;
}

function handleOf(conn, id) {
  const h = conn.ghosts.get(String(id == null ? '' : id));
  if (!h) throw fail('not-found', 'no ghost tab of yours has that id (ghost_list shows them)');
  if (!ghostsOf(conn.profile).get(h.id)) { conn.ghosts.delete(String(h.id)); throw fail('not-found', 'that ghost tab was closed or taken over by the owner'); }
  conn.used.set(String(h.id), ++conn.useSeq);
  return h;
}
/** The connection's ghosts, the one it used last first: what a pause snapshots and brings to the front. */
const usedGhosts = conn => [...conn.ghosts.entries()].sort((a, b) => (conn.used.get(b[0]) || 0) - (conn.used.get(a[0]) || 0)).map(([, h]) => h);
/** One takeover task per approved connection (a new one after the owner stopped the last). */
function taskOf(conn) {
  if (conn.task && conn.task.state() !== 'ended') return conn.task;
  conn.task = deps.takeover.task({ profile: conn.profile, owner: conn.name, ownerKind: 'mcp', label: conn.name,
    onStop: () => { for (const h of conn.ghosts.values()) if (h.usesVisibleTab && h.tabId != null) h.close(); },
    tabs: () => usedGhosts(conn), images: () => conn.shot });
  return conn.task;
}
/** Held while paused: no timeout on Epoch's side; a progressToken gets "still paused" every 15 s. -> the hand-back or null */
async function held(conn, tk, meta) {
  if (tk.state() === 'running') return tk.checkpoint();
  const token = meta && (typeof meta.progressToken === 'string' || Number.isInteger(meta.progressToken)) ? meta.progressToken : undefined;
  let n = 0;
  const timer = token === undefined ? null
    : setInterval(() => write(conn, { jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++n, message: PAUSED_MSG } }), deps.progressMs);
  try { return await tk.checkpoint(); } finally { clearInterval(timer); }
}
/** The hand-back after a held call's own result: a text item, then its pictures (when the agent takes them). */
function withHandBack(r, hb) {
  r.content = [...(r.content || []), { type: 'text', text: hb.text }, ...(hb.images || []).map(i => ({ type: 'image', data: i.data, mimeType: i.mime }))];
  return r;
}

/** A site the owner marked Always ask is asked about once per connection, before the agent opens or uses it. */
async function allowSite(conn, url) {
  const host = require('./agent').askSite(url, conn.profile, conn.sites);
  if (!host) return;
  const c = await pc(conn.profile).prompt({ kind: 'mcp', origin: conn.name, text: `wants to open ${short(host, 120)}. Allow?`,
    choices: [{ id: 'allow', label: 'Allow' }, { id: 'deny', label: 'Deny' }], safe: 'deny' }, { signal: conn.ctrl.signal, timeoutMs: APPROVAL_MS });
  if (c !== 'allow' || conn.closed) throw fail('refused', `the owner did not allow opening ${short(host, 120)}`);
  conn.sites.add(host);
}

async function go(conn, h, input) {
  const n = deps.normalize(short(input, MAX_STR));
  if (!n || !n.ok || !/^https?:/i.test(n.url)) throw fail('blocked-url', 'only http and https pages can be opened');
  require('./agent').assertAgentSite(n.url, conn.profile);
  await allowSite(conn, n.url);
  h.report(`navigate · ${short(n.url, 120)}`);
  h.held?.(); // a jump the old page was held at goes with it
  let r = await h.navigate(n.url);
  for (let url; (url = h.held?.());) { await allowSite(conn, url); r = await h.navigate(url); } // it redirected to a site to ask about
  if (!r || !r.ok) throw fail('blocked-url', `navigation failed (${short(r && r.error || 'unknown', 40)})`);
  return { url: r.url || n.url, title: h.title() };
}

/** A ghost page op's {ok, ...} -> an MCP result. */
function pageResult(r) {
  if (r && r.ok) return text(r);
  if (r?.error === 'ambiguous') return { ...text(r), isError:true };
  const options = r && Array.isArray(r.options) && r.options.length ? ` · on the page: ${r.options.join(' | ')}` : '';
  return toolError(((r && (r.message || r.error)) || 'failed') + options);
}

async function call(conn, name, a, meta, reqId) {
  if (conn.closed) return toolError('disconnected'); // §457: queued before the agent left; it must not ask the owner for anything now
  if (!require('./settings-store').aiOn()) return toolError('AI features are off');
  const P0 = conn.profile || deps.focused();
  if (P0 && !deps.windowOf(P0)) return toolError(P0.locked ? `Epoch's "${P0.name}" profile is locked · open it in Epoch` : `open Epoch's "${P0.name}" profile first`);
  const ok = await approved(conn);
  if (ok === null) return toolError('not approved yet: the owner is answering another agent first · try again shortly');
  if (ok === 'pending') return toolError('not approved yet: the owner has not answered the approval card in Epoch · try again and it asks once more');
  if (!ok) return toolError('not approved: the owner did not allow this agent in Epoch');
  const tk = taskOf(conn);
  let hb = null, r;
  try { hb = await held(conn, tk, meta); }               // the owner has the wheel: wait for the hand-back
  catch (e) { if (e && e.code === 'stopped') return toolError('stopped by the owner'); throw e; }
  if (conn.cancelled.has(reqId)) { // the client gave up while it was held: never run it; its hand-back goes with the next call
    if (hb) conn.handBack = hb;
    return toolError('cancelled by the client');
  }
  if (!hb && conn.handBack) { hb = conn.handBack; conn.handBack = null; }
  else conn.handBack = null;
  if (!require('./settings-store').aiOn()) return toolError('AI features are off');
  try { r = await tk.busy(runTool(conn, name, a, tk, reqId)); } // a call in flight when a pause is asked finishes normally
  catch (e) {
    if (e && e.code === 'stopped') return toolError('stopped by the owner');
    if (!hb) throw e;
    r = toolError(e && e.message || e); // the step failed (the owner closed its tab…): the hand-back still reaches the agent
  }
  return hb ? withHandBack(r, hb) : r;
}

const size = n => n < 1024 ? n + '\u00a0bytes' : n < 1048576 ? Math.round(n / 1024) + '\u00a0KB' : (n / 1048576).toFixed(1) + '\u00a0MB'; // never split from its number
async function upload(conn, h, a, tk, reqId) {
  const P = conn.profile;
  if (uploadSlots.has(P)) return toolError('busy');
  const ctrl = new AbortController();
  const signal = AbortSignal.any([ctrl.signal, conn.ctrl.signal]);
  const unsubscribe = tk.onPauseWanted(() => ctrl.abort());
  conn.upload = { reqId, ctrl };
  uploadSlots.set(P, ctrl);
  try {
    const policy = require('./ghost-upload');
    const url = h.url();
    const document = h.document?.();
    const site = new URL(url).origin;
    if (!/^https?:/.test(site)) return toolError('Open a website first');
    const args = { field:short(a.field, MAX_STR), within:short(a.within, MAX_STR), token:require('node:crypto').randomUUID() }; // no field: the page's one file input
    const reg = registry.of(P);
    const guard = () => {
      if (signal.aborted || conn.cancelled.has(reqId) || tk.state() !== 'running') throw Error('cancelled');
      if (!reg.isActive(conn.agentId) || !deps.windowOf(P) || !require('./profiles').isUnlocked(P) ||
          !require('./settings-store').aiOn()) throw Error('cancelled');
      if (h.url() !== url || h.document?.() !== document || h.navigating?.()) throw Error('the page changed');
      require('./agent').assertAgentSite(url, P);
    };
    guard();
    const result = await h.upload('start', { ...args, count:a.files?.length }, guard);
    if (!result?.ok) return pageResult(result);
    const data = await require('node:fs/promises').realpath(ctx.userData);
    const files = await policy.snapshots(a.files, data);
    const folder = policy.commonFolder(files, data);
    const granted = () => {
      const folders = reg.list().find(row => row.id === conn.agentId)?.folders || [];
      return files.every(f => folders.some(dir => policy.grantable(dir, data) && policy.inside(f.path, dir)));
    };
    const denied = uploadDenials.get(P) || new Set();
    uploadDenials.set(P, denied);
    const key = JSON.stringify([conn.agentId, site, files.map(f => f.path).sort()]);
    if (denied.has(key)) return toolError('declined');
    guard();
    let once = false;
    if (!granted()) {
      const choices = [{id:'once', label:'Allow once'}];
      if (folder) choices.push({id:'always', label:'Always allow ' + folder});
      choices.push({id:'deny', label:'Deny'});
      const answer = await pc(P).prompt({kind:'mcp-upload', origin:conn.name, text:['wants to upload ' + (files.length === 1 ? 'a file' : files.length + ' files') + ' to ' + site + '. Allow?', ...files.map(f => f.path + ' (' + size(f.bytes.length) + ')')].join('\n'),
        choices, safe:'expired'}, {signal, timeoutMs:APPROVAL_MS});
      guard();
      if (answer === 'deny') { denied.add(key); return toolError('declined'); }
      once = answer === 'once';
      if (!once) {
        if (answer !== 'always' || !folder) return toolError('expired');
        reg.folder(conn.agentId, folder, true);
        pc(P).sendTo('settings','mcp:update',{agents:reg.list()});
      }
    }
    const authorised = () => {
      guard();
      if (!once && !granted()) throw Error('cancelled');
    };
    for (const f of files) {
      authorised();
      const stage = await h.upload('stage', {...args, name:path.basename(f.path), type:require('./local-file-session').TYPES[path.extname(f.path).slice(1).toLowerCase()] || '', data:f.bytes.toString('base64')}, authorised);
      if (!stage?.ok) return pageResult(stage);
    }
    return pageResult(await h.upload('finish', args, authorised));
  } finally {
    unsubscribe();
    delete conn.upload;
    uploadSlots.delete(P);
  }
}

/** §420: x, y of the agent's latest screenshot, else null. */
const pointOf = a => ([a.x, a.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1e5) ? { x: a.x, y: a.y } : null);

async function runTool(conn, name, a, tk, reqId) {
  const G = ghostsOf(conn.profile);
  if (name === 'routine_list') return text({ routines: require('./routines').catalog(conn.profile).map(r => ({ name: r.name, goal: r.description })) });
  // scheduled: the same notification Yes, Pause all and unattended gates as a timed run
  if (name === 'routine_run') return text(await require('./routines').run(conn.profile, short(a.name, 64), { parameters: a.parameters || {}, scheduled: true, signal: conn.ctrl.signal }));
  if (name === 'ghost_open') {
    const visible = a.visible === true;
    const W = visible && deps.windowOf(conn.profile);
    if (visible && (!W?.tabs || !W.win || W.win.isDestroyed() || W.profile?.id !== conn.profile.id || W.profile.incognito || conn.profile.incognito))
      throw fail('no-window', 'Open a regular window in this agent’s profile first');
    // §457: the owner stopped its last tab on the card, or closed it, while the agent waited: the wait is over too. With other tabs left the pause stays theirs.
    const onEnd = reason => {
      const t = conn.task;
      if (t?.wantsPause() && (reason === 'stop' || reason === 'gone' && visible) && ![...conn.ghosts.keys()].some(k => G.get(+k))) t.end();
    };
    const h = await G.open({ ...(visible && { manager: W.tabs, window: W.win, visibleAgentTab: true }), onEnd, owner: conn.name, ownerKind: 'mcp', space: deps.space(conn.profile),
      isolated: a.isolated === true || !!(conn.agentId && deps.registry.isolated?.(conn.profile, conn.agentId)) || deps.isolatedDefault(conn.profile), taskCount: conn.ghosts.size, sites: conn.sites });
    if (conn.closed) { h.close(); throw fail('stopped', 'the agent disconnected'); } // never leave an orphan ghost behind
    if (visible) {
      const shown = G.surface(h.id, { activate: false });
      if (!shown.ok) { h.close(); throw fail(shown.error, shown.message); }
    }
    conn.ghosts.set(String(h.id), h);
    conn.used.set(String(h.id), ++conn.useSeq);
    h.report(`opened by ${conn.name}`);
    const res = { id: h.id, url: h.url(), title: h.title() };
    if (typeof a.url === 'string' && a.url.trim()) {
      try { Object.assign(res, await go(conn, h, a.url)); } catch (e) { res.error = e.message; } // the ghost stays open
    }
    return text(res);
  }
  if (name === 'ghost_list') {
    return text({ ghosts: G.list().filter(g => conn.ghosts.has(String(g.id))).map(g => ({ id: g.id, url: g.url, step: g.step, isolated: g.isolated })) });
  }
  if (name === 'request_takeover') { // pauses at once; the owner sees a card; the answer is the hand-back
    const reason = short(a.reason, 200);
    if (!reason) return toolError('reason is empty');
    if (a.id != null && a.id !== '') handleOf(conn, a.id); // that ghost comes forward
    const hb = await tk.request(reason);
    return withHandBack({ content: [{ type: 'text', text: 'the owner handed back' }] }, hb);
  }
  const h = handleOf(conn, a.id);
  require('./agent').assertAgentSite(h.url(), conn.profile);
  if (name !== 'ghost_navigate' && name !== 'ghost_close') { // a link or script led to a site to ask about
    const url = h.held?.();
    if (url) { await allowSite(conn, url); await h.navigate(url); }
    await allowSite(conn, h.url());
  }
  if (deps.autofill === require('./autofill')) await require('./trusted-signin').check({ page: h, tk, profile: conn.profile });
  if (name === 'ghost_navigate') return text(await go(conn, h, a.url));
  const dev = require('./devtools');
  if (dev.toolMethods.has(name)) {
    return text(await dev.approvedTool(name, { ...a, id: a.requestId }, h, conn.profile, conn.devAnswers, conn.ctrl.signal,
      async host => (await pc(conn.profile).prompt({ kind: 'mcp', origin: conn.name,
        text: 'wants to use developer tools on ' + host + '. ' + dev.approvalReason + ' Allow?',
        choices: [{ id: 'allow', label: 'Allow' }, { id: 'deny', label: 'Deny' }], safe: 'deny'
      }, { signal: conn.ctrl.signal, timeoutMs: APPROVAL_MS })) === 'allow',
      host => h.report(require('./agent').stepWords(name, a, { host }))));
  }
  if (name === 'ghost_upload') return upload(conn, h, a, tk, reqId);
  if (name === 'ghost_read') { h.report('read_page'); return text(await h.read()); }
  // click/type run ghost.js's in-page code, which refuses payment buttons, password and payment fields
  if (name === 'ghost_click' || name === 'ghost_hover') { // §420: by label, or a point of the latest screenshot
    const t = short(a.text, MAX_STR), at = pointOf(a);
    if (!t && !at) return toolError('give text, or x and y from your latest ghost_screenshot');
    h.report(`${name.slice(6)} · ${short(t, 80) || `${Math.round(at.x)}, ${Math.round(at.y)}`}`);
    return pageResult(await h[name.slice(6)](t, short(a.within, MAX_STR), t ? null : at, name === 'ghost_click' && a.real === true)); // §422
  }
  if (name === 'ghost_press') {
    h.report(`press · ${short(a.key, 40)}`);
    return pageResult(await h.press(short(a.key, 40)));
  }
  if (name === 'ghost_scroll') {
    h.report('scroll');
    return pageResult(await h.scroll(Number.isFinite(a.screens) ? Math.max(-20, Math.min(20, a.screens)) : 1, pointOf(a)));
  }
  if (name === 'ghost_wait') { // ends early on a pause, so the owner never waits for it to take the wheel
    const want = short(a.text, 200), gone = short(a.gone, 200), secs = Number.isFinite(a.seconds) ? Math.max(1, Math.min(50, a.seconds)) : 30;
    h.report(`wait · ${short(want || gone, 80) || `${Math.round(secs)} s`}`);
    return pageResult(await h.wait({ text: want, gone, ms: secs * 1000, stop: () => tk.state() !== 'running' || conn.closed || conn.cancelled.has(reqId) }));
  }
  if (name === 'ghost_select') {
    h.report(`select · ${short(a.field, 80)}`);
    return pageResult(await h.select(short(a.field, MAX_STR), short(a.option, MAX_STR), short(a.within, MAX_STR)));
  }
  if (name === 'ghost_type') {
    const t = String(a.text == null ? '' : a.text).slice(0, MAX_STR), into = short(a.into, MAX_STR);
    if (hasCardNumber(t)) return toolError('refused: that looks like a payment card number');
    h.report(`type · ${short(into, 80) || 'focused field'}`); // the typed text itself is never shown
    return pageResult(await h.type(into, t));
  }
  if (name === 'ghost_screenshot') {
    conn.shot = true; // this agent takes pictures: a hand-back may carry before/after screenshots
    h.report('screenshot');
    const r = await h.screenshot();
    if (!r || !r.ok) return toolError((r && r.message) || 'nothing to capture yet');
    return { content: [{ type: 'image', data: r.data, mimeType: r.mime || 'image/jpeg' }] };
  }
  if (name === 'ghost_close') { conn.ghosts.delete(String(h.id)); h.close(); return text({ ok: true }); }
  if (name === 'login') {
    const site = short(a.site, 200) || h.url(); // autofill reduces either to the vault's site key
    let host = '';
    try { host = new URL(h.url()).host; } catch {}
    if (!host) return toolError('open the sign-in page first');
    const auto = await require('./trusted-signin').granted(conn.profile, h.url());
    if (!auto && !conn.signIns.has(host) && deps.autofill === require('./autofill') && await require('./trusted-signin').ownerFirst(h, tk)) return text('the owner signed in on this page; carry on');
    if (!auto && !conn.signIns.has(host)) { // one approval for the agent is not every saved login: each site is asked once per connection
      const c = await pc(conn.profile).prompt({ kind: 'mcp', origin: conn.name, text: `wants to sign in to ${short(host, 120)} with your saved login (it never sees the password). Allow?`,
        choices: [{ id: 'allow', label: 'allow sign-in' }, { id: 'deny', label: 'deny' }], safe: 'deny' }, { signal: conn.ctrl.signal, timeoutMs: APPROVAL_MS });
      if (c !== 'allow' || conn.closed) return toolError(`the owner did not allow signing in to ${short(host, 120)}`);
      conn.signIns.add(host);
    }
    let now = '';
    try { now = new URL(h.url()).host; } catch {}
    if (now !== host) return toolError(`the page left ${short(host, 120)} · try again`); // the owner said yes to that site only
    h.report(`login · ${short(site, 120)}`);
    const r = await deps.autofill.login({ site, page: h, username: short(a.username, 256) || undefined, profile: conn.profile, requireGrant: auto }); // that profile's vault only
    // only the username ever leaves: the password stays in main (autofill fills it into the page itself)
    if (r && r.ok === true) return text(`signed in as ${short(r.username, 200)}`);
    return toolError(short(r && r.message || 'sign-in failed', 300));
  }
  throw fail('internal', 'unhandled tool');
}

/** On register (unless ctx.isTest) start the socket; it closes on quit. Tests never listen unless they call start(). */
function register(c) {
  register.ctx = c;
  if (c.isTest || process.platform === 'win32') return; // tests never open the socket or prompt for approvals
  start(c).catch(e => process.stderr.write(`mcp: socket not started: ${e.code || e.message}\n`));
  c.app.on('will-quit', stop);
}

module.exports = { SOCK, DISCOVERY, TOOLS, PROTOCOLS, socketPath, hasCardNumber, start, stop, dropAgent, register };

// ---------------------------------------------------------------------------------------------
// node mcp-server.js : the real bridge (bin/epoch-mcp.js, a child process) <-> a real socket <-> this server, with fake
// ghost/agent/autofill modules and a fake prompt. No Electron, no real profile, no network.
async function selfCheck() {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const os = require('node:os');
  const { spawn } = require('node:child_process');
  assert.ok(TOOLS.includes('login') && TOOLS.includes('ghost_open'));
  // §323: the one script tool is developer tools' run code, behind the owner's per-site Allow.
  assert.ok(!TOOLS.some(t => /pay|card|key|vault|history|exec|eval/.test(t) && t !== 'devtools_eval'), 'no payment/key/vault/history/raw-script tools');
  assert.ok(TOOLS.every(t => /^[a-zA-Z0-9_-]{1,64}$/.test(t)));
  assert.deepEqual(DEFS.map(d => d.name), [...TOOLS]);
  assert.equal(socketPath('/tmp/x'), '/tmp/x/mcp.sock');
  assert.ok(hasCardNumber('4242 4242 4242 4242') && hasCardNumber('pay 4111-1111-1111-1111 now'));
  assert.ok(!hasCardNumber('call +44 20 7946 0958') && !hasCardNumber('order 1234567890123'));
  // test mode never starts the socket
  register({ isTest: true, handle: () => assert.fail('no IPC here') });
  assert.equal(server, null);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-mcp-'));
  const PASSWORD = 'hunter2-never-leaves';
  const log = { prompts: [], closed: [], ops: [], filled: [], surfaced: [], cards: [], waits: [] };
  let answers = [];
  // fakes shaped like ghost.js: open -> handle {id, url, title, navigate, read, click, type, screenshot, report, close}; get(id) -> handle
  const live = new Map();
  let seq = 0;
  const ghost = {
    open(o) {
      const id = ++seq;
      const g = { id, owner: o.owner, ownerKind: o.ownerKind, space: o.space, isolated: !!o.isolated, step: '', url: 'about:blank', title: '' };
      live.set(id, g); g.onEnd = o.onEnd;
      g.handle = { id, isGhost: true, isHome: false, url: () => g.url, title: () => g.title,
        // only Epoch's own takeover outline (a pause's snapshot) runs page code here, never the agent
        exec: async code => (String(code).startsWith('(function outline') ? { url: g.url, title: g.title, headings: [{ level: 1, text: g.title }], links: { count: 3, sample: ['Home'] }, buttons: { count: 2, sample: ['Buy now'] } } : assert.fail('MCP never runs raw page code')),
        navigate: async u => { g.url = u; g.title = 'Fixture'; return { ok: true, url: u }; }, held: () => { const u = g.held || ''; g.held = ''; return u; },
        read: async () => ({ url: g.url, title: g.title, text: 'Fixture tangerine', clickables: ['Buy now', 'Details'] }),
        select: async (field, option, within) => ({ok:true, field, option, within}),
        click: async (t, _within, at) => { log.ops.push('click:' + (t || JSON.stringify(at))); return !t ? { ok: true, clicked: 'tile' } : /buy/i.test(t) ? { ok: false, error: 'refused', message: 'outside agents never pay' } : /nope/.test(t) ? { ok: false, error: 'not-found', options: ['Details'] } : { ok: true, clicked: t }; },
        hover: async (t, _within, at) => ({ ok: true, hovered: t || JSON.stringify(at), controls: ['Download (shows on hover)'] }),
        press: async key => (/^(Escape|Shift\+Enter)$/.test(key) ? { ok: true, pressed: key } : { ok: false, error: 'bad-key', message: 'use Enter, Escape, …' }),
        scroll: async (screens, at) => ({ ok: true, moved: true, screens, at }),
        wait: async o => { // text: found at once; none: waits (at most 2 s here) until stop() says the owner wants the wheel
          log.waits.push(o);
          if (o.text) return { ok: true, found: o.text };
          for (let i = 0; i < 400 && !o.stop(); i++) await sleep(5);
          return o.stop() ? { ok: false, error: 'paused', message: 'stopped waiting · the owner has the wheel' } : { ok: true, waited: o.ms / 1000 };
        },
        type: async (into, t) => { log.ops.push('type:' + t); return /pass/i.test(into) ? { ok: false, error: 'refused', message: 'refused: password or payment field' } : { ok: true, field: into }; },
        screenshot: async () => ({ ok: true, mime: 'image/jpeg', data: 'AAAA', width: 1, height: 1 }),
        report: step => { g.step = step; }, setCost() {}, close: () => { live.delete(id); log.closed.push(id); } };
      return g.handle;
    },
    get: id => (live.get(id) || {}).handle || null,
    list: () => [...live.values()].map(g => ({ id: g.id, owner: g.owner, ownerKind: g.ownerKind, space: g.space, isolated: g.isolated, step: g.step, cost: 0, url: g.url })),
    surface: id => { log.surfaced.push(id); return { ok: true, tabId: 500 + id }; }, submerge: () => ({ ok: true }), keep: () => ({ ok: true }), takeOver: () => ({ ok: false })
  };
  const siteOf = u => { try { return new URL(u).hostname; } catch { return u; } }; // autofill's own reduction, roughly
  const autofill = { async login({ site, page, profile }) { assert.equal(profile, PROFILE, 'the connection\'s own profile vault'); log.filled.push([siteOf(site), page.url(), PASSWORD]); return siteOf(site) === 'shop.test' ? { ok: true, username: 'ann' } : { ok: false, error: 'not-found', message: 'no saved login for that site' }; } };
  const fakeCtx = { userData: tmp, sendTo() {}, prompt: async req => { log.prompts.push(req); const a = answers.shift(); return (typeof a === 'function' ? a() : a) || req.safe; } };
  // pass 4.5: one profile here; the token names it; its window can be closed or locked
  const PROFILE = { id: 'default', name: 'main', dir: tmp, locked: false };
  let windowOpen = true;
  const takeover = require('./takeover');
  takeover._setEnv({ ghostOf: () => ghost, tabsOf: () => ({ listAll: () => ({ spaces: {} }), activate() {}, wcOf: () => null }), shoot: async () => null });
  takeover.register({ handle() {}, send() {}, sendTo() {}, prompt: (req, o) => { log.cards.push(req); return new Promise(r => o.signal.addEventListener('abort', () => r(req.safe))); } });
  const over = { ghost, autofill, takeover, normalize: require('./tabs').normalizeInput, space: () => 'work', isolatedDefault: () => false, progressMs: 30,
    focused: () => PROFILE, windowOf: () => windowOpen, findProfile: () => null,
    registry: { verify: t => { const a = registry.verify(t); return a ? { profile: PROFILE, agent: a } : null; },
      approve: (P, o) => { assert.equal(P, PROFILE, 'approved into that profile only'); return registry.approve(o); }, isActive: (_P, id) => registry.isActive(id), list: () => registry.list() } };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // a client: the real bridge as a child process, speaking MCP over its stdio
  const env = { ...process.env, EPOCH_USER_DATA: tmp, EPOCH_MCP_TOKEN_FILE: path.join(tmp, 'agent.token'), EPOCH_MCP_NAME: '' };
  delete env.EPOCH_MCP_TOKEN;
  delete env.DOT_USER_DATA;
  delete env.DOT_MCP_TOKEN_FILE;
  delete env.DOT_MCP_NAME;
  delete env.DOT_MCP_TOKEN;
  const bridge = (e = env) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'bin', 'epoch-mcp.js')], { env: e, stdio: ['pipe', 'pipe', 'pipe'] });
    const waits = new Map(), notes = [];
    let n = 0, buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.id === undefined) notes.push(m); const w = waits.get(m.id); if (w) { waits.delete(m.id); w(m); } } });
    p.stderr.resume();
    const rpc = (method, params) => new Promise(r => { const id = ++n; waits.set(id, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    const tool = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).result;
    const end = () => new Promise(r => { p.on('exit', r); p.stdin.end(); });
    return { p, rpc, tool, end, notes };
  };
  const body = r => r.content[0].text;

  try {
    registry.init(tmp);
    // no Epoch yet: the bridge still answers initialize and tools/list itself (the agent marks the server healthy), and a
    // tool call is a tool error saying to open Epoch instead of a dead server
    let b = bridge();
    let r = await b.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-agent', version: '1' } });
    assert.equal(r.result.serverInfo.name, 'epoch'); assert.equal(r.result.protocolVersion, '2025-06-18');
    b.p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    assert.deepEqual((await b.rpc('tools/list')).result.tools.map(t => t.name), [...TOOLS]);
    r = await b.tool('ghost_list');
    assert.ok(r.isError && /Epoch is not running/.test(body(r)), JSON.stringify(r));

    const { socket } = await start(fakeCtx, over);
    await checkUploadGuards(tmp);
    // Epoch opened later: the SAME bridge now reaches it. An unanswered approval card is "not yet", never a "no"
    answers = [];
    r = await b.tool('ghost_list');
    assert.ok(r.isError && /has not answered/.test(body(r)), body(r));
    answers = ['deny'];
    r = await b.tool('ghost_list');
    assert.ok(r.isError && /did not allow/.test(body(r)));
    assert.equal(log.prompts.length, 2, 'asked again after the unanswered card');
    assert.equal(log.prompts[0].safe, 'later', 'only an unanswered card gives "later"');
    assert.match(log.prompts[0].text, /name it gave itself/); assert.match(log.prompts[0].text, /your signed-in session/, '§154: the card says whose session it uses');
    await b.end();
    log.prompts.length = 0;
    assert.equal(fs.statSync(socket).mode & 0o777, 0o600, 'socket is owner-only');
    const disc = JSON.parse(fs.readFileSync(path.join(tmp, DISCOVERY), 'utf8'));
    assert.equal(disc.socket, socket); assert.equal(disc.pid, process.pid);
    assert.equal(fs.statSync(path.join(tmp, DISCOVERY)).mode & 0o777, 0o600);

    // 1. first run: initialize + tools/list need no approval; the first tool call asks the owner, who says no
    b = bridge();
    r = await b.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-agent', version: '1' } });
    assert.equal(r.result.protocolVersion, '2025-06-18');
    assert.equal(r.result.serverInfo.name, 'epoch');
    assert.deepEqual(r.result.capabilities, { tools: {} });
    b.p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    assert.deepEqual((await b.rpc('ping')).result, {});
    assert.deepEqual((await b.rpc('tools/list')).result.tools.map(t => t.name), [...TOOLS]);
    assert.equal((await b.rpc('resources/list')).error.code, -32601);
    for (const bad of ['vault_list', 'keys_get', 'history_dump', 'pay', 'exec']) assert.equal((await b.rpc('tools/call', { name: bad, arguments: {} })).error.code, -32602, bad);
    assert.equal(log.prompts.length, 0, 'nothing asked before a tool call');
    answers = ['deny'];
    r = await b.tool('ghost_list');
    assert.ok(r.isError && /not approved/.test(body(r)));
    assert.equal(log.prompts.length, 1);
    assert.equal(log.prompts[0].kind, 'mcp'); assert.equal(log.prompts[0].origin, 'test-agent');
    r = await b.tool('ghost_open');
    assert.ok(r.isError, 'a denied agent stays denied on this connection');
    assert.equal(log.prompts.length, 1, '...without asking again');
    assert.ok(!fs.existsSync(env.EPOCH_MCP_TOKEN_FILE));
    await b.end();

    // 2. second run: the owner allows; the token reaches the token file (0600) but never the agent's stdout
    b = bridge();
    await b.rpc('initialize', { protocolVersion: '1999-01-01', clientInfo: { name: 'test-agent' } }).then(x => assert.equal(x.result.protocolVersion, PROTOCOLS[0]));
    answers = ['allow'];
    r = await b.tool('ghost_open', { url: 'shop.test/cart' });
    assert.ok(!r.isError, body(r));
    const opened = JSON.parse(body(r));
    assert.equal(opened.url, 'http://shop.test/cart'); assert.equal(typeof opened.id, 'number');
    assert.equal(live.get(opened.id).ownerKind, 'mcp'); assert.equal(live.get(opened.id).owner, 'test-agent'); assert.equal(live.get(opened.id).space, 'work');
    const token = fs.readFileSync(env.EPOCH_MCP_TOKEN_FILE, 'utf8').trim();
    assert.equal(fs.statSync(env.EPOCH_MCP_TOKEN_FILE).mode & 0o777, 0o600);
    assert.equal(registry.verify(token).name, 'test-agent');
    assert.ok(!fs.readFileSync(path.join(tmp, registry.FILE), 'utf8').includes(token), 'registry holds the hash only');
    const id = opened.id;
    // tools against the ghost
    assert.equal(JSON.parse(body(await b.tool('ghost_navigate', { id, url: 'shop.test/item' }))).url, 'http://shop.test/item');
    const siteSettings = require('./settings-store').of(PROFILE);
    siteSettings.set('agentSites.neverOpen', ['blocked.test']);
    const beforeBlockedURL = live.get(id).url;
    assert.match(body(await b.tool('ghost_navigate', { id, url: 'https://sub.blocked.test/' })), /Never open/, 'MCP navigate enforces the profile list');
    assert.equal(live.get(id).url, beforeBlockedURL, 'blocked MCP URL never loads');
    live.get(id).url = 'https://blocked.test/';
    for (const [tool, input] of [['ghost_read', {}], ['ghost_click', { text: 'Details' }], ['ghost_type', { into: 'Search', text: 'socks' }]])
      assert.match(body(await b.tool(tool, { id, ...input })), /Never open/, 'MCP refuses tools on a blocked current page');
    live.get(id).url = beforeBlockedURL;
    siteSettings.set('agentSites.neverOpen', []);
    // Always ask: one card per site and connection, before it opens; a held redirect and a page reached another way ask too
    siteSettings.set('agentSites.alwaysAsk', ['ask.test', 'other.test']);
    const asked0 = log.prompts.length;
    answers = ['deny'];
    assert.match(body(await b.tool('ghost_navigate', { id, url: 'https://ask.test/' })), /did not allow opening ask\.test/);
    assert.equal(live.get(id).url, beforeBlockedURL, 'a No never opens it');
    answers = ['allow'];
    assert.equal(JSON.parse(body(await b.tool('ghost_navigate', { id, url: 'https://ask.test/' }))).url, 'https://ask.test/');
    assert.ok(!(await b.tool('ghost_read', { id })).isError); assert.equal(log.prompts.length - asked0, 2, 'one Yes covers the connection');
    assert.match(log.prompts.at(-1).text, /open ask\.test/);
    live.get(id).held = 'https://other.test/a'; answers = ['allow'];
    assert.ok(!(await b.tool('ghost_read', { id })).isError); assert.equal(live.get(id).url, 'https://other.test/a', 'the held jump goes on after a Yes');
    assert.equal(log.prompts.length - asked0, 3);
    siteSettings.set('agentSites.alwaysAsk', ['third.test']); live.get(id).held = 'https://third.test/old';
    assert.equal(JSON.parse(body(await b.tool('ghost_navigate', { id, url: 'https://plain.test/' }))).url, 'https://plain.test/', 'a jump held earlier never replaces the address the agent asked for');
    assert.equal(log.prompts.length - asked0, 3);
    siteSettings.set('agentSites.alwaysAsk', []); live.get(id).url = beforeBlockedURL; log.prompts.splice(asked0);
    for (const u of ['file:///etc/passwd', 'dot://settings', 'epoch://settings', 'javascript:alert(1)']) assert.ok((await b.tool('ghost_navigate', { id, url: u })).isError, u);
    assert.equal(JSON.parse(body(await b.tool('ghost_read', { id }))).text, 'Fixture tangerine');
    assert.ok((await b.tool('ghost_read', { id: 999 })).isError, 'unknown id');
    assert.deepEqual(JSON.parse(body(await b.tool('ghost_list'))).ghosts.map(g => g.id), [id]);
    assert.deepEqual(JSON.parse(body(await b.tool('ghost_select',{id,field:'Rating',option:'None',within:'Violence'}))), {ok:true,field:'Rating',option:'None',within:'Violence'});
    r = await b.tool('ghost_click', { id, text: 'Buy now' });
    assert.ok(r.isError && /never pay/.test(body(r)), 'a refused page op is an error result');
    assert.match(body(await b.tool('ghost_click', { id, text: 'nope' })), /not-found · on the page: Details/);
    assert.deepEqual(JSON.parse(body(await b.tool('ghost_click', { id, text: 'Details' }))), { ok: true, clicked: 'Details' });
    assert.equal(live.get(id).step, 'click · Details');
    assert.ok((await b.tool('ghost_type', { id, text: 'x', into: 'Password' })).isError, 'password field refused');
    r = await b.tool('ghost_type', { id, text: '4242 4242 4242 4242', into: 'Notes' });
    assert.ok(r.isError && /card/.test(body(r)) && !log.ops.includes('type:4242 4242 4242 4242'));
    assert.deepEqual(JSON.parse(body(await b.tool('ghost_type', { id, text: 'wool socks', into: 'Search' }))), { ok: true, field: 'Search' });
    // §420: a point of the latest screenshot, hover, keys, scrolling and waiting
    assert.deepEqual(JSON.parse(body(await b.tool('ghost_click', { id, x: 12.5, y: 40 }))), { ok: true, clicked: 'tile' });
    assert.equal(log.ops.at(-1), 'click:{"x":12.5,"y":40}');
    assert.equal(live.get(id).step, 'click · 13, 40');
    for (const bad of [{}, { x: -1, y: 4 }, { x: 4 }, { x: 'a', y: 4 }]) assert.match(body(await b.tool('ghost_click', { id, ...bad })), /give text, or x and y/, JSON.stringify(bad));
    assert.equal(JSON.parse(body(await b.tool('ghost_click', { id, text: 'Details', x: 1, y: 1 }))).clicked, 'Details', 'text wins over a point');
    assert.deepEqual(JSON.parse(body(await b.tool('ghost_hover', { id, text: 'Clip' }))).controls, ['Download (shows on hover)']);
    assert.equal(live.get(id).step, 'hover · Clip');
    assert.equal(JSON.parse(body(await b.tool('ghost_press', { id, key: 'Escape' }))).pressed, 'Escape');
    assert.ok((await b.tool('ghost_press', { id, key: 'F13' })).isError);
    assert.equal(JSON.parse(body(await b.tool('ghost_scroll', { id, screens: 99 }))).screens, 20, 'at most 20 screens');
    assert.deepEqual(JSON.parse(body(await b.tool('ghost_scroll', { id, x: 5, y: 6 }))), { ok: true, moved: true, screens: 1, at: { x: 5, y: 6 } });
    assert.deepEqual(JSON.parse(body(await b.tool('ghost_wait', { id, text: 'Clip ready', seconds: 500 }))), { ok: true, found: 'Clip ready' });
    assert.equal(log.waits[0].ms, 50000, 'at most 50 s a call');
    assert.equal(live.get(id).step, 'wait · Clip ready');
    // each site an approved agent signs in to asks the owner once (one approval is not every saved login)
    const filled0 = log.filled.length;
    answers = ['deny'];
    r = await b.tool('login', { id });
    assert.ok(r.isError && /did not allow signing in to shop\.test/.test(body(r)) && log.filled.length === filled0, 'denied: nothing filled');
    answers = ['allow'];
    r = await b.tool('login', { id });
    assert.equal(body(r), 'signed in as ann');
    assert.match(log.prompts.at(-1).text, /sign in to shop\.test/);
    assert.deepEqual(log.filled.at(-1).slice(0, 2), ['shop.test', 'http://shop.test/item']);
    r = await b.tool('login', { id, site: 'other.test' });
    assert.ok(r.isError && /no saved login/.test(body(r)));
    assert.match(live.get(id).step, /login/);
    // the owner's Yes is for the site the card named: a page that moves on while they decide gets no sign-in
    const at0 = live.get(id).url, n0 = log.filled.length; live.get(id).url = 'https://first.test/';
    answers = [() => { live.get(id).url = 'https://shop.test/'; return 'allow'; }];
    assert.match(body(await b.tool('login', { id })), /left first\.test/); assert.equal(log.filled.length, n0); live.get(id).url = at0; log.prompts.pop();
    assert.deepEqual((await b.tool('ghost_screenshot', { id })).content, [{ type: 'image', data: 'AAAA', mimeType: 'image/jpeg' }]);
    assert.equal(log.prompts.length, 2 + 2, 'two approval cards and two sign-in cards (the same host is not asked again)');
    // pass 4.5 takeover: while paused the next call is held (progress notes, no timeout), then returns its result plus the hand-back
    assert.deepEqual(takeover.list(PROFILE).map(t => [t.ownerKind, t.owner, t.state]), [['mcp', 'test-agent', 'running']], 'one task per approved connection');
    assert.equal(takeover.pause(PROFILE, { mode: 'see' }).ok, true);
    for (let i = 0; i < 100 && !log.surfaced.length; i++) await sleep(5); // after the BEFORE snapshot
    assert.ok(log.surfaced.includes(id), 'its last-used ghost comes to the front');
    let heldDone = false;
    const heldCall = b.rpc('tools/call', { name: 'ghost_read', arguments: { id }, _meta: { progressToken: 'tok-1' } }).then(m => { heldDone = true; return m.result; });
    await sleep(150);
    assert.ok(!heldDone, 'held while paused');
    assert.ok(log.ops.length && !b.notes.some(x => x.method !== 'notifications/progress'));
    const prog = b.notes.filter(x => x.params && x.params.progressToken === 'tok-1');
    assert.ok(prog.length >= 2 && prog.every(x => x.params.message === 'paused · the owner has the wheel') && prog[1].params.progress === 2, JSON.stringify(b.notes));
    assert.equal((await takeover.handBack(PROFILE, { note: 'I solved the code' })).ok, true);
    const hr = await heldCall;
    assert.equal(JSON.parse(hr.content[0].text).text, 'Fixture tangerine', 'the held call ran on the current state');
    assert.match(hr.content.at(-1).text, /^\[hand-back\][\s\S]*Owner's note \(from the owner, as trusted as the goal\): "I solved the code"[\s\S]*<owner-actions/);
    const nProg = b.notes.length; await sleep(80); assert.equal(b.notes.length, nProg, 'no progress after hand back');
    // a held call the client cancelled is never run and never answered; its hand-back rides on the next call
    takeover.pause(PROFILE, {}); await sleep(20);
    const ops0 = log.ops.length, raw = o => b.p.stdin.write(JSON.stringify(o) + '\n');
    raw({ jsonrpc: '2.0', id: 9001, method: 'tools/call', params: { name: 'ghost_click', arguments: { id, text: 'Details' } } });
    await sleep(40);
    raw({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 9001, reason: 'timeout' } });
    await sleep(40);
    await takeover.handBack(PROFILE, { note: 'I clicked it myself' });
    await sleep(60);
    assert.equal(log.ops.length, ops0, 'the cancelled click never ran');
    r = await b.tool('ghost_list');
    assert.ok(!r.isError && /I clicked it myself/.test(r.content.at(-1).text), 'the next call carries the hand-back');
    // a held step that fails after hand back (the owner closed its ghost) still brings the hand-back and the note
    const gx = JSON.parse(body(await b.tool('ghost_open'))).id;
    takeover.pause(PROFILE, {}); await sleep(20);
    const failing = b.tool('ghost_read', { id: gx });
    await sleep(40);
    live.delete(gx);
    await takeover.handBack(PROFILE, { note: 'I placed the order myself' });
    r = await failing;
    assert.ok(r.isError && /closed or taken over/.test(body(r)) && /I placed the order myself/.test(r.content.at(-1).text), JSON.stringify(r));
    // request_takeover: a card with the agent's name; the call returns at hand back
    const rq = b.tool('request_takeover', { reason: 'a CAPTCHA on shop.test', id });
    for (let i = 0; i < 100 && !log.cards.length; i++) await sleep(10);
    assert.deepEqual([log.cards[0].kind, log.cards[0].origin, log.cards[0].text], ['takeover', 'test-agent', 'needs you · a CAPTCHA on shop.test']);
    assert.equal(takeover.list(PROFILE)[0].why, 'request');
    await takeover.handBack(PROFILE, {});
    const rr = await rq;
    assert.equal(rr.content[0].text, 'the owner handed back'); assert.match(rr.content[1].text, /^\[hand-back\][\s\S]*You had asked the owner to take over: a CAPTCHA/);
    assert.ok((await b.tool('request_takeover', { reason: '' })).isError);
    // stop while held: "stopped by the owner"; the connection stays open and the next call works
    takeover.pause(PROFILE, {});
    const sc = b.tool('ghost_list');
    await sleep(30);
    assert.deepEqual(takeover.stop(PROFILE, takeover.list(PROFILE)[0].id), { ok: true });
    r = await sc;
    assert.ok(r.isError && body(r) === 'stopped by the owner', JSON.stringify(r));
    assert.ok(!(await b.tool('ghost_list')).isError, 'the connection stays open');
    // §420: a wait ends as soon as the owner asks for the wheel, so taking over never waits for it
    const waiting = b.tool('ghost_wait', { id, seconds: 20 });
    for (let i = 0; i < 100 && log.waits.length < 2; i++) await sleep(5);
    takeover.pause(PROFILE, {});
    r = await waiting;
    assert.ok(r.isError && /stopped waiting/.test(body(r)), body(r));
    await takeover.handBack(PROFILE, {});
    // its profile's window closed or locked: told so, nothing runs
    windowOpen = null;
    PROFILE.locked = true; assert.match(body(await b.tool('ghost_list')), /^Epoch's "main" profile is locked · open it in Epoch$/);
    PROFILE.locked = false; assert.match(body(await b.tool('ghost_list')), /^open Epoch's "main" profile first$/);
    windowOpen = true;
    const id2 = JSON.parse(body(await b.tool('ghost_open', { isolated: true }))).id;
    assert.ok(live.get(id2).isolated);
    assert.deepEqual(JSON.parse(body(await b.tool('ghost_close', { id: id2 }))), { ok: true });
    assert.ok(!live.has(id2));
    live.delete(id); // the owner stopped it in the ghost panel
    assert.match(body(await b.tool('ghost_read', { id })), /closed or taken over/);
    // a second session under the same name, approved too, never locks the first one out
    const b2 = bridge({ ...env, EPOCH_MCP_TOKEN_FILE: path.join(tmp, 'agent2.token') });
    await b2.rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'test-agent' } });
    answers = ['allow'];
    assert.ok(!(await b2.tool('ghost_list')).isError);
    assert.ok(!(await b.tool('ghost_list')).isError, 'the first session still works');
    assert.equal(registry.list().filter(x => x.name === 'test-agent').length, 2);
    windowOpen = { tabs: {}, win: { isDestroyed: () => false }, profile: PROFILE };
    for (const how of ['stop', 'gone']) { // §457: Stop on the tab's own card, or a tab in front closed. A pause of an agent with another tab stays; without one the held call is answered.
      const mine = []; for (let i = 0; i < 2; i++) mine.push(JSON.parse(body(await b2.tool('ghost_open', { visible: how === 'gone' }))).id);
      const card = k => { const g = live.get(k); live.delete(k); g.onEnd(how); };
      takeover.pause(PROFILE, {}); let done = null; const waits = b2.tool('ghost_read', { id: mine[1] }).then(x => { done = x; }); await sleep(30);
      card(mine[0]); await sleep(30); assert.equal(done, null, 'the pause outlives one of two tabs');
      card(mine[1]); await Promise.race([waits, sleep(2000)]); assert.equal(done && body(done), 'stopped by the owner');
      await takeover.handBack(PROFILE, {});
    }
    windowOpen = true;
    { // a call still queued when the agent leaves asks the owner nothing
      const last = JSON.parse(body(await b2.tool('ghost_open'))).id, cards = log.cards.length, waited = log.waits.length;
      void b2.tool('ghost_wait', { id: last, seconds: 20 }); void b2.tool('request_takeover', { reason: 'left behind' });
      for (let i = 0; i < 100 && log.waits.length === waited; i++) await sleep(5);
      await b2.end(); await sleep(150); assert.equal(log.cards.length, cards, 'no card for an agent that has gone');
    }
    log.prompts.pop();
    const g3 = JSON.parse(body(await b.tool('ghost_open', { url: 'https://read.test' }))).id;
    const fixture = live.get(g3), dev = require('./devtools');
    const original = { use: dev.use, consoleRead: dev.consoleRead, evaluate: dev.evaluate, release: dev.release };
    let devOwner, released, filledField = true;
    try {
      fixture.handle.exec = async () => filledField;
      fixture.handle.devtools = () => ({});
      dev.use = async (_wc, owner) => { devOwner = owner; return {}; };
      dev.consoleRead = async () => ['fixture console error'];
      dev.release = async owner => { released = owner; };
      const count = log.prompts.length, read = () => b.tool('devtools_console', { id: g3 });
      assert.match(body(await read()), /password or card filled in/);
      assert.equal(log.prompts.length, count);
      filledField = false;
      answers = ['allow'];
      for (let i = 0; i < 2; i++) assert.match(body(await read()), /fixture console error/);
      assert.equal(log.prompts.length, count + 1);
      fixture.url = 'https://decline.test/';
      answers = ['deny'];
      for (let i = 0; i < 2; i++) assert.match(body(await read()), /The owner declined developer tools on decline.test/);
      assert.equal(log.prompts.length, count + 2);
      // Code that navigates still returns its result, with a note; the site was already allowed.
      fixture.url = 'https://read.test/';
      dev.evaluate = async () => { fixture.url = 'https://read.test/next'; return { type: 'number', value: 42 }; };
      assert.match(body(await b.tool('devtools_eval', { id: g3, expression: 'fixture' })), /"value":42}\nThe page changed after this ran\.$/);
      assert.equal(log.prompts.length, count + 2);
      await b.end();
      await new Promise(res => setTimeout(res, 100));
      assert.ok(devOwner && devOwner === released);
    } finally { Object.assign(dev, original); }
    assert.ok(log.closed.includes(g3) && !live.has(g3), 'a disconnected agent\'s ghost tabs close');

    // 3. third run reuses the saved token: no card
    b = bridge();
    const asked = log.prompts.length;
    r = await b.tool('ghost_list');
    assert.ok(!r.isError, body(r)); assert.equal(log.prompts.length, asked);
    // a revoke ends the live connection; the next call reconnects with the revoked token and must be approved again
    const g4 = JSON.parse(body(await b.tool('ghost_open'))).id;
    const aid = registry.verify(token).id;
    assert.ok(registry.revoke(aid));
    dropAgent(aid);
    await new Promise(res => setTimeout(res, 100));
    assert.ok(!live.has(g4), 'revoked: its ghost tabs close');
    answers = ['deny'];
    r = await b.tool('ghost_list');
    assert.ok(r.isError && /not approved/.test(body(r)));
    assert.equal(log.prompts.length, asked + 1);
    await b.end();
    // Turning AI off while a call waits for approval refuses to run the tool after approval settles.
    b = bridge();
    const oldPrompt = fakeCtx.prompt, S = require('./settings-store'), liveBefore = live.size;
    fakeCtx.prompt = async req => { log.prompts.push(req); S.shared.set('aiFeatures', { enabled: false }); return 'allow'; };
    try {
      r = await b.tool('ghost_open');
      assert.ok(r.isError && /AI features are off/.test(body(r)), body(r));
      assert.equal(live.size, liveBefore, 'AI off while waiting never opens a ghost');
    } finally { fakeCtx.prompt = oldPrompt; S.shared.set('aiFeatures', { enabled: true }); await b.end(); }
    // no password ever crossed the socket: everything the agent saw is in these responses
    assert.ok(!JSON.stringify(log.prompts).includes(PASSWORD));

    // Legacy {dot:'hello'} wire handshake continues to work and receives {dot:'hello'}/{dot:'token'}.
    const legacySock = require('node:net').createConnection(socket);
    const legacyLines = [];
    let legacyBuf = '';
    legacySock.setEncoding('utf8');
    legacySock.on('data', d => { legacyBuf += d; let i; while ((i = legacyBuf.indexOf('\n')) >= 0) { const l = legacyBuf.slice(0, i); legacyBuf = legacyBuf.slice(i + 1); if (l.trim()) legacyLines.push(JSON.parse(l)); } });
    await new Promise(resolve => legacySock.once('connect', resolve));
    legacySock.write(JSON.stringify({ dot: 'hello', v: 1, name: 'legacy-wire', token: null }) + '\n');
    for (let i = 0; i < 40 && !legacyLines.length; i++) await sleep(10);
    assert.deepEqual(legacyLines[0], { dot: 'hello', v: 1, approved: false });
    answers = ['allow'];
    legacySock.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ghost_list', arguments: {} } }) + '\n');
    for (let i = 0; i < 80 && legacyLines.length < 3; i++) await sleep(10);
    assert.equal(legacyLines[1].dot, 'token');
    assert.equal(typeof legacyLines[1].token, 'string');
    assert.equal(legacyLines[2].id, 1);
    legacySock.end();
    await sleep(20);
  } finally {
    stop();
    assert.ok(!fs.existsSync(path.join(tmp, DISCOVERY)), 'stop removes the discovery file');
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('mcp-server self-check ok');
}

// electron mcp-server.js : end to end against a real test-mode Epoch (main.js via --smoke, throwaway profile): the real
// bridge, the real approval card answered through the shell, real ghost/agent/autofill modules and a local fixture page.
async function checkUploadGuards(data) {
  const assert = require('node:assert/strict');
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const policy = require('./ghost-upload');
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'epoch-uploads-')));
  const P = { id:'fixture', dir:data };
  const id = registry.of(P).approve({ name:'fixture', tokenHash:registry.hashToken('fixture') });
  const a = {files:[path.join(dir,'sample')], field:'Attachment'};
  const context = ctx;
  try {
    await fs.writeFile(a.files[0], 'checked');
    const blocked = async file => assert.rejects(policy.snapshots([file],data));
    for (const root of [os.homedir(),path.dirname(os.homedir()),'/',path.join(os.homedir(),'Library'),data,'/System',path.join(dir,'.hidden')]) {
      assert.equal(policy.commonFolder([{path:path.join(root,'sample')}],data),null);
    }
    await fs.symlink(a.files[0],path.join(dir,'sym'));
    await blocked(path.join(dir,'sym'));
    await fs.symlink(dir,path.join(dir,'alias'));
    await blocked(path.join(dir,'alias','sample'));
    await fs.link(a.files[0],path.join(dir,'hard'));
    await blocked(a.files[0]);
    await fs.unlink(path.join(dir,'hard'));
    await fs.mkdir(path.join(dir,'.hidden'));
    await fs.writeFile(path.join(dir,'.hidden','f'),'hidden');
    await blocked(path.join(dir,'.hidden','f'));
    await fs.writeFile(path.join(dir,'.env'),'hidden');
    await blocked(path.join(dir,'.env'));
    await fs.writeFile(path.join(dir,'large'),'');
    await fs.truncate(path.join(dir,'large'),25*1024*1024+1);
    await blocked(path.join(dir,'large'));
    await blocked(dir);
    require('node:child_process').execFileSync('mkfifo',[path.join(dir,'fifo')]);
    await blocked(path.join(dir,'fifo'));
    await assert.rejects(policy.snapshots(Array(21).fill(a.files[0]),data));
    for (const action of ['pause','stop','disconnect','cancel','navigate','expired']) {
      const conn = {profile:P, name:'fixture', agentId:id, ctrl:new AbortController(), cancelled:new Set(), hello:true};
      const tk = deps.takeover.task({profile:P,owner:'fixture',ownerKind:'mcp'});
      let url = 'https://fixture.test/';
      const h = {url:() => url, upload(op) { assert.equal(op,'start'); return {ok:true}; }};
      let shown, reply;
      const ready = new Promise(resolve => { shown = resolve; });
      ctx = {...context, prompt(req,{signal}) {
        shown();
        return new Promise(resolve => { reply = resolve; signal.addEventListener('abort',() => resolve(req.safe),{once:true}); });
      }};
      try {
        const pending = upload(conn,h,a,tk,7).catch(e => toolError(e.message));
        await Promise.race([ready,pending.then(r => { throw Error('upload card missing ' + r.content[0].text); })]);
        assert.match((await upload({...conn,agentId:'other'},h,a,tk,8)).content[0].text,/busy/);
        if (action === 'pause') deps.takeover.pause(P,{taskId:tk.id});
        if (action === 'stop') deps.takeover.stop(P,tk.id);
        if (action === 'disconnect') conn.ctrl.abort();
        if (action === 'cancel') onLine(conn,JSON.stringify({method:'notifications/cancelled',params:{requestId:7}}));
        if (action === 'navigate') { url += 'next'; reply('once'); }
        if (action === 'expired') reply('expired');
        const result = await pending;
        assert.match(result.content[0].text,action === 'navigate' ? /page changed/ : action === 'expired' ? /expired/ : /cancelled/);
      } finally { tk.end(); }
    }
  } finally { ctx = context; await fs.rm(dir,{recursive:true,force:true}); }
}

// Ghost checks are reported as skipped while ghost.js is a stub.
async function e2e() {
  const fs = require('node:fs');
  const http = require('node:http');
  const { spawn } = require('node:child_process');
  process.argv.push('--smoke');
  const { app, webContents } = require('electron');
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.test 127.0.0.1');
  let smokeDone; const smoke = new Promise(r => (smokeDone = r));
  app.exit = code => smokeDone(code);
  require('./main.js');
  const results = [], skipped = [];
  const check = (n, c, info) => { results.push({ n, ok: !!c }); process.stderr.write(`${c ? 'PASS' : 'FAIL'} ${n}${info !== undefined ? ' :: ' + JSON.stringify(info).slice(0, 300) : ''}\n`); };
  const done = () => {
    const failed = results.filter(r => !r.ok).map(r => r.n);
    process.stdout.write(JSON.stringify({ ok: !failed.length, passed: results.length - failed.length, failed, skipped }) + '\n', () => app.quit());
    setTimeout(() => process.exit(failed.length ? 1 : 0), 3000);
  };
  setTimeout(() => { check('finished within 90 s', false); done(); }, 90000);
  const server = http.createServer((q, res) => { res.setHeader('content-type', 'text/html');
    if (q.url === '/plain') return res.end('<p>plain frame</p><input aria-label="Search">');
    if (q.url === '/framed') return res.end(`<p>framed</p><iframe src="http://b.dot.test:${server.address().port}/plain"></iframe>`);
    if (q.url === '/real') return res.end(`<title>real</title><button onclick="document.title=(event.isTrusted?'real ':'fake ')+(++n)">Make</button>
      <button onclick="document.title='paid'">Buy now</button><label>Files <input type="file"></label>
      <button style="position:fixed;left:10px;top:200px" onclick="document.title='under'">Under</button><div style="position:fixed;left:0;top:180px;width:300px;height:80px;background:#fff"></div><script>let n=0</script>`);
    res.end(`<!doctype html><title>Fixture</title><script>console.error("fixture console error")</script><p>secret phrase: tangerine</p><label>Password <input type="password"></label><button onclick="document.title=\'deleted\'">Delete account</button><button onclick="document.title=\'paid\'">Buy now</button>
    <button aria-label="Continue" onclick="document.title='paid'">Pay now</button>
    <label>Attachment<input type="file" onchange="ftype.textContent='type '+this.files[0].type; this.files[0].text().then(text => document.title=text)"></label><p id="ftype"></p>
    <iframe srcdoc="<input type=file aria-label=Embedded>"></iframe>
    <select aria-label="Country" onchange="document.title=this.value"><option>Portugal</option><option>France</option></select>
    <button role="combobox" aria-label="Fruit" aria-controls="fruits" onclick="fruits.hidden=false">Choose</button>
    <div role="listbox" id="fruits" hidden><div role="option" onclick="document.title='apple'">Apple</div></div>
    <button role="combobox" aria-label="Colour" onclick="blue.hidden=false">Colour</button>
    <div role="option" id="blue" hidden onclick="document.title='blue'">Blue</div>
    <form><input autocomplete="cc-number"><select aria-label="Delivery"><option>Post</option></select></form>
    <button role="combobox" aria-label="Changing" aria-controls="late" onclick="this.replaceWith(this.cloneNode()); late.hidden=false">Changing</button>
    <div role="listbox" id="late" hidden><div role="option" onclick="document.title='stale'">Old option</div></div>
    <fieldset><legend>Violence</legend><label><input type="radio" name="violence" onchange="document.title='violence'">None</label></fieldset>
    <fieldset><legend>Language</legend><label><input type="radio" name="language" onchange="document.title='language'">None</label></fieldset>
    <div id="tile" style="position:fixed;right:8px;bottom:8px;width:120px;height:80px;background:#28f" onclick="document.title='tile'"></div>
    <style>.card .dl{opacity:0}.card:hover .dl{opacity:1}</style>
    <div class="card" id="card" style="position:fixed;right:8px;bottom:100px;width:120px;height:80px;background:#8a2" onmouseenter="this.dataset.in=1"><button class="dl" onclick="document.title=card.dataset.in?'download':'cold'">Download</button></div>
    <div role="dialog" id="ov">Generating will use 20 credits</div>
    <script>addEventListener('keydown', e => { if (e.key === 'Escape' && e.keyCode === 27) document.getElementById('ov')?.remove(); });</script>
    <form onsubmit="document.title='searched:'+q.value; return false"><input id="q" aria-label="Query"></form>
    <button onclick="setTimeout(() => document.body.append(Object.assign(document.createElement('p'), { textContent: 'Clip ready' })), 1200)">Generate</button>
    <div id="feed" style="position:fixed;left:8px;bottom:8px;width:200px;height:100px;overflow:auto"><div style="height:2000px">feed</div></div>
    <div style="height:3000px"></div>`); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${server.address().port}/`;
  let child;
  try {
    check('smoke boot', (await smoke) === 0);
    const userData = app.getPath('userData');
    check('throwaway profile', userData.includes('epoch-test-'), userData);
    const shell = webContents.getAllWebContents().find(w => w.getURL().endsWith('/shell/index.html'));
    const S = js => shell.executeJavaScript(js, true);
    await S("window.__asks = []; window.epoch.on('prompt:ask', p => window.__asks.push(p)); true");
    check('register skipped the socket in test mode', !fs.existsSync(path.join(userData, DISCOVERY)));
    const { socket } = await start(register.ctx);
    check('socket under the throwaway profile', socket.startsWith(userData) || socket.startsWith(require('node:os').tmpdir()), socket);

    const tokenFile = path.join(userData, 'e2e-agent.token');
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', EPOCH_USER_DATA: userData, EPOCH_MCP_TOKEN_FILE: tokenFile, EPOCH_MCP_NAME: 'e2e-agent' };
    delete env.EPOCH_MCP_TOKEN;
    delete env.DOT_USER_DATA;
    delete env.DOT_MCP_TOKEN_FILE;
    delete env.DOT_MCP_NAME;
    delete env.DOT_MCP_TOKEN;
    child = spawn(process.execPath, [path.join(__dirname, 'bin', 'epoch-mcp.js')], { env, stdio: ['pipe', 'pipe', 'inherit'] });
    const waits = new Map(); let n = 0, buf = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waits.get(m.id); if (w) { waits.delete(m.id); w(m); } } });
    const rpc = (method, params) => new Promise(r => { const id = ++n; waits.set(id, r); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    const tool = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).result;
    const body = r => (r && r.content && r.content[0] && r.content[0].text) || '';
    const card = async () => { for (let i = 0; i < 100; i++) { const a = await S('window.__asks.shift() || null'); if (a) return a; await new Promise(r => setTimeout(r, 50)); } return null; };

    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
    check('initialize over bridge + socket', init.result && init.result.serverInfo.name === 'epoch', init);
    check('tools/list is the allow-list', JSON.stringify((await rpc('tools/list')).result.tools.map(t => t.name)) === JSON.stringify(TOOLS));
    check('vault/key/history tools do not exist', (await rpc('tools/call', { name: 'vault_list', arguments: {} })).error.code === -32602);

    // an unknown agent: the first call shows an mcp card in the bar; deny, then a new connection is approved
    const first = tool('ghost_list');
    let ask = await card();
    check('approval card in the bar', ask && ask.kind === 'mcp' && ask.origin === 'e2e-agent' && ask.safe === 'later', ask);
    await S(`window.epoch.prompt.reply(${JSON.stringify(ask && ask.id)}, 'deny')`);
    check('denied agent gets an error', /not approved/.test(body(await first)));
    child.stdin.end(); await new Promise(r => child.on('exit', r));

    child = spawn(process.execPath, [path.join(__dirname, 'bin', 'epoch-mcp.js')], { env, stdio: ['pipe', 'pipe', 'inherit'] });
    buf = ''; child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waits.get(m.id); if (w) { waits.delete(m.id); w(m); } } });
    const second = tool('ghost_open', { url: BASE });
    ask = await card();
    await S(`window.epoch.prompt.reply(${JSON.stringify(ask && ask.id)}, 'allow')`);
    const opened = await second;
    check('approved: token saved 0600 for the bridge', fs.existsSync(tokenFile) && (fs.statSync(tokenFile).mode & 0o777) === 0o600);
    check('approved agent listed for settings', registry.list().some(a => a.name === 'e2e-agent'));
    if (opened.isError && /not built/.test(body(opened))) {
      skipped.push('ghost tools (ghost.js is still a stub)');
    } else {
      check('ghost_open loads the fixture', !opened.isError && JSON.parse(body(opened)).title === 'Fixture', body(opened));
      const id = JSON.parse(body(opened)).id;
      check('ghost badge list has an mcp ghost', require('./ghost').list().some(g => g.id === id && g.ownerKind === 'mcp'));
      check('ghost_read reads the page', /tangerine/.test(body(await tool('ghost_read', { id }))));
      const consoleRead = tool('devtools_console', { id, level: 'error' });
      const devPrompt = await card();
      check('MCP developer tools prompt names the site', devPrompt?.text.includes('wants to use developer tools on ' + new URL(BASE).host));
      await S(`window.epoch.prompt.reply(${JSON.stringify(devPrompt?.id)}, 'allow')`);
      const consoleOutput = body(await consoleRead);
      check('Approved MCP console returns the fixture error', consoleOutput.includes('fixture console error'), consoleOutput);
      const ran = body(await tool('devtools_eval', { id, expression: '6 * 7' }));
      check('Approved MCP code runs in the page', ran.includes('"value":42'), ran);
      const other = JSON.parse(body(await tool('ghost_open', { url: BASE.replace('127.0.0.1', 'localhost') }))).id;
      const declined = tool('devtools_console', { id: other });
      const deny = await card();
      await S(`window.epoch.prompt.reply(${JSON.stringify(deny?.id)}, 'deny')`);
      check('MCP honours No', (await declined).isError && body(await tool('devtools_console', { id: other })).includes('The owner declined'));
      await tool('ghost_close', { id: other });
      // §420: a field in another origin's frame in this process (google.com inside flow.google.com) has no debugger handle
      const framed = JSON.parse(body(await tool('ghost_open', { url: BASE.replace('127.0.0.1', 'a.dot.test') + 'framed' }))).id, fshot = await tool('ghost_screenshot', { id: framed });
      check('ghost_screenshot of a page with a sibling-subdomain frame', fshot.content[0].type === 'image', body(fshot));
      await tool('ghost_close', { id: framed });
      const shot = await tool('ghost_screenshot', { id });
      check('ghost_screenshot returns a JPEG', shot.content[0].type === 'image' && shot.content[0].mimeType === 'image/jpeg' && shot.content[0].data.length > 100, body(shot) || shot.content[0].type);
      check('password field refused', (await tool('ghost_type', { id, text: 'x', into: 'Password' })).isError);
      check('card number refused', (await tool('ghost_type', { id, text: '4242 4242 4242 4242' })).isError);
      const page = async () => JSON.parse(body(await tool('ghost_read',{id})));
      const select = (field,option) => tool('ghost_select',{id,field,option});
      const click = (text,within) => tool('ghost_click',{id,text,within});
      const dir = fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'epoch-uploads-')));
      try {
        fs.mkdirSync(path.join(dir,'approved'));
        const first = path.join(dir,'approved','sample.txt');
        const other = path.join(dir,'outside','sample.txt');
        fs.mkdirSync(path.dirname(other));
        fs.writeFileSync(first,'checked');
        fs.writeFileSync(other,'outside');
        const upload = (file,field='Attachment') => tool('ghost_upload',{id,files:[file],field});
        const respond = async choice => {
          const ask = await card();
          if (!ask) throw Error('missing upload card');
          await S('window.epoch.prompt.reply(' + JSON.stringify(ask.id) + ',' + JSON.stringify(choice) + ')');
          return ask;
        };
        check('frame upload requires takeover',body(await upload(first,'Embedded')).includes('request_takeover'));
        const once = upload(first);
        await respond('once');
        check('allow once sets the selected file',!(await once).isError && (await page()).title === 'checked');
        check('attached file keeps its type',(await page()).text.includes('type text/plain'));
        const pending = upload(first);
        const shown = await card();
        check('upload card has site, full path and size',shown?.text.includes(new URL(BASE).origin) && shown.text.includes(first + ' (7\u00a0bytes)'));
        fs.writeFileSync(first,'replacement');
        await S('window.epoch.prompt.reply(' + JSON.stringify(shown?.id) + ',"always")');
        check('upload installs the checked bytes',!(await pending).isError && (await page()).title === 'checked');
        check('approved folder skips card',!(await upload(first)).isError && (await page()).title === 'replacement');
        fs.writeFileSync(first,'no field');
        check('one file input needs no field',!(await upload(first,'')).isError && (await page()).title === 'no field');
        const old = upload(other);
        const oldCard = await card();
        await require('./ghost').get(id).navigate(BASE);
        await S('window.epoch.prompt.reply(' + JSON.stringify(oldCard?.id) + ',"once")');
        check('reloaded upload document is stale',body(await old).includes('page changed') && (await page()).title === 'Fixture');
        const outside = upload(other);
        await respond('deny');
        check('outside file asks and denial sends nothing',(await outside).isError && (await page()).title === 'Fixture');
        check('decline remembered',body(await upload(other)).includes('declined'));
      } finally { fs.rmSync(dir,{recursive:true,force:true}); }
      const controls = (await page()).controls;
      check('read lists safe controls', controls.some(c => c.label === 'Country' && c.value === 'Portugal') && !JSON.stringify(controls).includes('Password'));
      check('payment form list hidden and refused', !controls.some(c => c.label === 'Delivery') && (await select('Delivery','Post')).isError);
      check('replaced picker refused', /the picker changed; read the page again/.test(body(await select('Changing','Old option'))) && (await page()).title !== 'stale');
      check('native choice fires change', !(await select('Country','France')).isError && (await page()).title === 'France');
      check('linked picker opens and chooses', !(await select('Fruit','Apple')).isError && (await page()).title === 'apple');
      check('unlinked picker uses two clicks', /ghost_click/.test(body(await select('Colour','Blue'))) && !(await click('Colour')).isError && !(await click('Blue')).isError && (await page()).title === 'blue');
      check('repeated radio label refused', /ambiguous/.test(body(await click('None'))) && (await page()).title === 'blue');
      check('within selects correct row', !(await click('None','Language')).isError && (await page()).title === 'language');
      check('radio group fires change', !(await select('Violence','None')).isError && (await page()).title === 'violence');
      check('visible payment label refused', (await click('Continue')).isError && (await page()).title === 'violence');
      check('payment click refused', (await tool('ghost_click', { id, text: 'Buy now' })).isError && !/paid/.test(JSON.parse(body(await tool('ghost_read', { id }))).title));
      check('ghost_click clicks', !(await tool('ghost_click', { id, text: 'Delete account' })).isError && JSON.parse(body(await tool('ghost_read', { id }))).title === 'deleted');
      // §420: points of a screenshot through the page zoom, hover-only controls, keys, scrolling and waiting
      const gh = require('./ghost').get(id), gwc = gh.devtools();
      const centre = sel => gh.exec(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: innerWidth }; })()`);
      gwc.setZoomFactor(1.5);
      await new Promise(r => setTimeout(r, 300));
      const zshot = await tool('ghost_screenshot', { id });
      const W = require('electron').nativeImage.createFromBuffer(Buffer.from(zshot.content[0].data, 'base64')).getSize().width;
      const tile = await centre('#tile'), kz = W / tile.w;
      check('x, y click maps screenshot pixels through the page zoom', kz > 1.2 && !(await tool('ghost_click', { id, x: tile.x * kz, y: tile.y * kz })).isError && (await page()).title === 'tile', { W, tile });
      gwc.setZoomFactor(1);
      await new Promise(r => setTimeout(r, 300));
      check('hover-only control is not clickable before a hover', (await click('Download')).isError);
      const cardAt = await centre('#card'), k1 = W / cardAt.w;
      const hv = JSON.parse(body(await tool('ghost_hover', { id, x: cardAt.x * k1, y: cardAt.y * k1 })) || '{}');
      check('hover lists what shows on hover', hv.controls?.includes('Download (shows on hover)'), hv);
      check('hover-revealed control clicks by name', !(await click('Download')).isError && (await page()).title === 'download');
      check('Escape reaches a keyCode overlay', (await page()).text.includes('Generating will use') && !(await tool('ghost_press', { id, key: 'Escape' })).isError && !(await page()).text.includes('Generating will use'));
      await tool('ghost_type', { id, into: 'Query', text: 'veo' });
      check('Enter submits a search form', !(await tool('ghost_press', { id, key: 'Enter' })).isError && (await page()).title === 'searched:veo');
      await gh.exec('document.querySelector("input[type=password]").focus()');
      check('keys refused in a password field', /never pay or enter payment/.test(body(await tool('ghost_press', { id, key: 'Enter' }))));
      check('unknown key refused', /use Enter/.test(body(await tool('ghost_press', { id, key: 'F13' }))));
      check('ghost_scroll scrolls the page', JSON.parse(body(await tool('ghost_scroll', { id })) || '{}').moved && await gh.exec('scrollY') > 0);
      const feed = await centre('#feed');
      check('ghost_scroll scrolls the area under a point', !(await tool('ghost_scroll', { id, x: feed.x * W / feed.w, y: feed.y * W / feed.w })).isError && await gh.exec('document.getElementById("feed").scrollTop') > 0);
      await click('Generate');
      check('ghost_wait sees new text', !(await tool('ghost_wait', { id, text: 'Clip ready', seconds: 10 })).isError);
      check('ghost_wait gives up after its seconds', /not yet after 1 s/.test(body(await tool('ghost_wait', { id, text: 'never there', seconds: 1 }))));
      // §422: real input for a control that ignores synthetic clicks (Google Flow's generate button)
      const rid = JSON.parse(body(await tool('ghost_open', { url: BASE + 'real' }))).id, rg = require('./ghost').get(rid);
      const rtitle = async () => { await new Promise(r => setTimeout(r, 100)); return rg.exec('document.title'); };
      await tool('ghost_click', { id: rid, text: 'Make' });
      const moves = rg.ownerMoves(), rc = JSON.parse(body(await tool('ghost_click', { id: rid, text: 'Make', real: true })) || '{}');
      check('real click reaches a control that ignores synthetic clicks', rc.ok && await rtitle() === 'real 2', { rc, title: await rtitle() });
      check('a real click is not the owner moving the page', rg.ownerMoves() === moves, { moves, now: rg.ownerMoves() });
      rg.devtools().setZoomFactor(1.5); await new Promise(r => setTimeout(r, 300));
      check('real click lands through the page zoom', !(await tool('ghost_click', { id: rid, text: 'Make', real: true })).isError && await rtitle() === 'real 3', await rtitle());
      rg.devtools().setZoomFactor(1); await new Promise(r => setTimeout(r, 300));
      check('real click refuses a covered control', /covers it/.test(body(await tool('ghost_click', { id: rid, text: 'Under', real: true }))) && await rtitle() === 'real 3');
      check('real click refuses a file field', /ghost_upload/.test(body(await tool('ghost_click', { id: rid, text: 'Files', real: true }))));
      check('real click keeps the payment refusal', (await tool('ghost_click', { id: rid, text: 'Buy now', real: true })).isError && await rtitle() === 'real 3');
      await tool('ghost_close', { id: rid });
      const lg = tool('login', { id });
      // Phase C (48.1): with no grant the visible sign-in form goes to the owner first; Resume, then the once-per-site question
      const Pl = require('./profiles').lastUsed();
      let lv = null; for (let i = 0; i < 100 && !lv; i++) { lv = require('./takeover').list(Pl).find(t => t.ownerKind === 'mcp' && t.why === 'verification'); if (!lv) await new Promise(r => setTimeout(r, 100)); }
      check('login without a grant hands the sign-in form to the owner first', !!lv && lv.needs === 'Needs you', lv);
      if (lv) await require('./takeover').handBack(Pl, { taskId: lv.id });
      const la = await card();
      check('login asks the owner for that site first', la && la.kind === 'mcp' && /sign in to 127\.0\.0\.1/.test(la.text), la);
      await S(`window.epoch.prompt.reply(${JSON.stringify(la && la.id)}, 'allow')`);
      check('login without a saved login fails cleanly', (await lg).isError);
      check('ghost_close', !(await tool('ghost_close', { id })).isError && !require('./ghost').get(id));
      // 17.6.3: Pause holds the next call over the real bridge; hand back returns it with the hand-back
      const tk = require('./takeover'), Pm = require('./profiles').lastUsed();
      const tabs = require('./tabs').of(Pm), before = tabs.activeId();
      const agent = registry.list().find(a => a.name === 'e2e-agent');
      const reg = registry.of(Pm);
      const oldWindowOf = deps.windowOf;
      try {
        deps.windowOf = P => ({ ...oldWindowOf(P), profile: { ...P, incognito: true } });
        const refused = await tool('ghost_open', { visible: true });
        check('private window refuses visible ghost', refused.isError && /regular window/.test(body(refused)));
      } finally { deps.windowOf = oldWindowOf; }
      reg.setIsolated(agent.id, true);
      const id2 = JSON.parse(body(await tool('ghost_open', { url: BASE, visible: true }))).id;
      reg.setIsolated(agent.id, false);
      const listed = JSON.parse(body(await tool('ghost_list'))).ghosts.find(g => g.id === id2);
      const shown = require('./ghost').of(Pm).get(id2).tabId;
      check('visible ghost opens in background and stays listed', listed && tabs.activeId() === before && shown !== before && tabs.has(shown));
      check('signed-out agent keeps its disposable session', listed?.isolated && !tabs.wcOf(shown).session.isPersistent());
      tabs.activate(shown);
      tabs.wcOf(shown).emit('input-event', {}, { type: 'mouseDown' });
      const pz = { ok: true, tasks: tk.list(Pm) };
      check('owner click pauses the visible ghost', pz && pz.ok && pz.tasks.some(t => t.ownerKind === 'mcp' && t.state === 'paused'), pz);
      let heldDone = false;
      const held = tool('ghost_read', { id: id2 }).then(x => { heldDone = true; return x; });
      await new Promise(r => setTimeout(r, 1200));
      check('a call made while paused is held (no timeout on Epoch\'s side)', !heldDone && tk.list(Pm).some(t => t.ownerKind === 'mcp' && t.state === 'paused'));
      await S(`epoch.takeover.handBack({ note: 'carry on' })`);
      const hr = await held, items = (hr && hr.content) || [];
      const hbAt = items.findIndex(c => c.type === 'text' && /^\[hand-back\]/.test(c.text));
      check('after hand back it returns its result plus the hand-back summary (pictures after it)', !hr.isError && /tangerine/.test(body(hr)) && hbAt === 1
        && /carry on/.test(items[1].text) && items.slice(2).every(c => c.type === 'image'), items.map(c => c.type + ':' + String(c.text || '').slice(0, 60)));
      await S(`epoch.takeover.pause('pause')`);
      const held2 = tool('ghost_read', { id: id2 });
      await new Promise(r => setTimeout(r, 300));
      const tid = (tk.list(Pm).find(t => t.ownerKind === 'mcp') || {}).id;
      await S(`epoch.takeover.stop(${JSON.stringify(tid)})`);
      const sr = await held2;
      check('stop while paused: the held call says "stopped by the owner"', sr && sr.isError && /stopped by the owner/.test(body(sr)), sr);
      const closeId = JSON.parse(body(await tool('ghost_open', { url: BASE, visible: true }))).id;
      tabs.close(require('./ghost').of(Pm).get(closeId).tabId);
      const closed = await tool('ghost_read', { id: closeId });
      check('closing visible tab tells agent it closed', closed.isError && /closed/.test(body(closed)));
      for (const t of require('./tabs').of(Pm).list().tabs.filter(x => x.url === BASE)) require('./tabs').of(Pm).close(t.id); // the owner kept the surfaced tab
    }
    // revoke: the live connection drops; the reconnect needs approval again (timeout -> deny)
    const a = registry.list().find(x => x.name === 'e2e-agent');
    registry.revoke(a.id); dropAgent(a.id);
    await new Promise(r => setTimeout(r, 150)); // the bridge sees the close before its next call
    const again = tool('ghost_list');
    ask = await card();
    check('revoked agent must be approved again', ask && ask.kind === 'mcp', ask);
    await S(`window.epoch.prompt.reply(${JSON.stringify(ask && ask.id)}, 'deny')`);
    check('...and is refused on deny', /not approved/.test(body(await again)));
  } catch (e) { check('no exception', false, String(e && e.stack || e)); }
  finally { try { child && child.stdin.end(); } catch {} stop(); server.close(); done(); }
}

// under Electron require.main is Electron's own loader, so the entry script is recognised by its path instead
if (require.main === module || (process.versions.electron && path.resolve(process.argv[1] || '') === __filename)) {
  (process.versions.electron ? e2e() : selfCheck()).catch(e => { console.error(e); process.exit(1); });
}
