// Profile/task-scoped lab authority. Renderers cannot supply a profile or export destination.
'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const sanitize = require('./lab-sanitize');
const W = require('./lab-workspace'),
  sandbox = require('./lab-sandbox'),
  { bad } = require('./skill-format');
let ctx,
  overrides = {};
const jobs = new Map(),
  active = new Map(),
  ownerActions = new Map();
const deps = () => ({
  code: require('./lab-code').run,
  command: require('./lab-command').run,
  isOpen: P => !!require('./profiles').windowOf(P),
  ...overrides
});
function emit(P) {
  if (!ctx) return;
  const c = ctx.forProfile(P);
  c.send('lab:update', {});
  for (const k of ['lab', 'chat']) c.sendTo(k, 'lab:update', {});
}
function list(P) {
  return {
    ok: true,
    jobs: [...jobs.values()]
      .filter(j => j.profile === P.id)
      .map(({ profile, controller, ...j }) => ({ ...j })),
    workspaces: fs.existsSync(path.join(P.dir, 'Workspaces'))
      ? fs
          .readdirSync(path.join(P.dir, 'Workspaces'))
          .filter(
            n =>
              /^[a-z][a-z0-9-]{0,47}$/.test(n) &&
              !fs.lstatSync(path.join(P.dir, 'Workspaces', n)).isSymbolicLink()
          )
      : ['main']
  };
}
async function ask(P, text, state, kind = 'lab', target = text) {
  const prompt = state?.prompt || ((r, o) => ctx?.forProfile(P).prompt(r, o));
  return (
    (await prompt?.(
      {
        kind, target,
        origin: 'Lab',
        text,
        choices: [
          { id: 'yes', label: 'Yes' },
          { id: 'no', label: 'No' }
        ],
        safe: 'no'
      },
      { signal: state?.signal }
    )) === 'yes'
  );
}
async function request(P, state) {
  if (state.lab) return { enabled: true };
  if (state.labDecision === 'no') return { enabled: false, declined: true };
  state.lab = await ask(P, 'Use the lab for this?', state);
  state.labDecision = state.lab ? 'yes' : 'no';
  return { enabled: state.lab };
}
function ensure(state) {
  if (state.lab !== true)
    throw Object.assign(new Error('Turn on Lab or ask to use it first'), { code: 'not-approved' });
  if (state.signal?.aborted) throw Object.assign(new Error('stopped'), { code: 'stopped' });
}
function idle(P) {
  if (require('./lab-processes').stragglers())
    throw Object.assign(new Error('Waiting for command processes to stop'), { code: 'busy' });
  if (active.has(P.id)) throw Object.assign(new Error('A lab job is running'), { code: 'busy' });
}
function files(P, workspace = 'main') {
  idle(P);
  return { ok: true, files: W.list(W.folder(P, workspace)) };
}
function read(P, workspace, n) {
  idle(P);
  const b = W.read(W.folder(P, workspace), n),
    ext = path.extname(n).toLowerCase();
  const mime = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp'
  }[ext];
  if (mime) return { ok: true, image: 'data:' + mime + ';base64,' + b.toString('base64') };
  if (
    ![
      '.txt',
      '.md',
      '.csv',
      '.tsv',
      '.json',
      '.js',
      '.py',
      '.sh',
      '.log',
      '.html',
      '.css',
      '.xml',
      '.yaml',
      '.yml',
      ''
    ].includes(ext)
  )
    bad('Open a text, CSV, JSON or image file');
  if (b.includes(0)) bad('This is not a text file');
  return { ok: true, text: b.toString('utf8') };
}
async function run(P, { workspace = 'main', layer, code }, state = {}) {
  if (process.platform === 'win32') return { ok: false, error: 'unsupported' };
  ensure(state);
  idle(P);
  if (!deps().isOpen(P)) throw Object.assign(new Error('Open this profile first'), { code: 'no-window' });
  if (
    !['javascript', 'python', 'command'].includes(layer) ||
    typeof code !== 'string' ||
    !code.trim() ||
    code.length > 65536
  )
    bad('invalid lab job');
  const root = W.folder(P, workspace);
  require('./lab-cleanup').touch(P, workspace);
  const controller = new AbortController(),
    signal = state.signal ? AbortSignal.any([state.signal, controller.signal]) : controller.signal;
  const tk = state.taskId
    ? null
    : require('./takeover').task({
        profile: P,
        owner: 'Lab',
        label: { javascript: 'JavaScript', python: 'Python', command: 'Command' }[layer] + ' · ' + workspace,
        onStop: () => controller.abort(),
        workspaceSnapshot: () => snapshot(P)
      });
  const job = {
    id: crypto.randomUUID(),
    profile: P.id,
    workspace,
    layer,
    code: sanitize.text(code),
    at: Date.now(),
    status: 'running',
    output: '',
    cost: 0,
    taskId: state.taskId || tk?.id || '',
    controller
  };
  jobs.set(job.id, job);
  active.set(P.id, job);
  for (const [id, j] of [...jobs])
    if (j.profile === P.id && j !== job && [...jobs.values()].filter(x => x.profile === P.id).length > 40)
      jobs.delete(id);
  emit(P);
  try {
    const execute = layer === 'command' ? deps().command : deps().code;
    const opts = {
      localNetwork: state.localNetwork === true,
      signal,
      onOutput: s => {
        job.output = sanitize.text(job.output + s).slice(0, W.LIMITS.output);
        emit(P);
      }
    };
    await tk?.checkpoint();
    const action = layer === 'command' ? execute(root, code, opts) : execute(root, layer, code, opts);
    const r = await (tk ? tk.busy(action) : action);
    if (tk?.wantsPause()) {
      job.status = 'paused';
      active.delete(P.id);
      emit(P);
      await tk.checkpoint();
    }
    job.status = signal.aborted ? 'stopped' : r.ok ? 'done' : 'error';
    if (!job.output) job.output = sanitize.text(r.output || '').slice(0, W.LIMITS.output);
    job.error = r.error || '';
    job.result = sanitize.value(r.result);
    return { ...r, jobId: job.id };
  } finally {
    try { require('./lab-cleanup').touch(P, workspace); } catch {}
    tk?.end();
    if (active.get(P.id) === job) active.delete(P.id);
    if (signal.aborted) job.status = 'stopped';
    else if (job.status === 'running') job.status = 'error';
    emit(P);
  }
}
function stop(P, id) {
  for (const j of jobs.values())
    if (j.profile === P.id && (!id || j.id === id) && ['running', 'paused'].includes(j.status)) {
      j.controller.abort();
      if (j.taskId) require('./takeover').stop(P, j.taskId);
    }
  return { ok: true };
}
function close(P) {
  stop(P);
}
function snapshot(P) {
  const base = path.join(P.dir, 'Workspaces'),
    files = [];
  if (fs.existsSync(base))
    for (const name of fs
      .readdirSync(base)
      .filter(n => /^[a-z][a-z0-9-]{0,47}$/.test(n))
      .slice(0, 32))
      try {
        for (const f of W.list(W.folder(P, name))) {
          if (files.length >= 128) break;
          files.push({
            path: name + '/' + f.path,
            size: f.size,
            digest: crypto
              .createHash('sha256')
              .update(W.read(W.folder(P, name), f.path))
              .digest('hex')
          });
        }
      } catch {}
  return sanitize.text(JSON.stringify({ files, actions: ownerActions.get(P.id) || [] })).slice(0, 18000);
}
function ownerAction(P, action, n) {
  const items = ownerActions.get(P.id) || [];
  items.push({ at: Date.now(), action, path: String(n).slice(0, 240) });
  ownerActions.set(P.id, items.slice(-40));
}
async function exportFile(P, workspace, n, state) {
  ensure(state);
  idle(P);
  const bytes = W.read(W.folder(P, workspace), n);
  if (!(await ask(P, 'Export ' + require('./chat-consent').quote(n) + ' out of the workspace?', state, 'lab-export', JSON.stringify([workspace, n, crypto.createHash('sha256').update(bytes).digest('hex')]))))
    return { ok: false, error: 'cancelled' };
  if (state.signal?.aborted) return { ok: false, error: 'stopped' };
  const { dialog } = require('electron'),
    win = require('./profiles').windowOf(P)?.win;
  if (!win) return { ok: false, error: 'no-window' };
  const r = await dialog.showSaveDialog(win, { title: 'Export lab file', defaultPath: path.basename(n) });
  if (r.canceled || !r.filePath || state.signal?.aborted) return { ok: false, error: 'cancelled' };
  require('./docs-output').write(r.filePath, bytes);
  return { ok: true };
}
async function computed(P, input, state) {
  ensure(state);
  idle(P);
  const K = require('./widget-kit'),
    D = require('./dashboards');
  const root = W.folder(P, input.workspace),
    script = W.relative(input.script);
  W.read(root, script);
  if (
    !['stat', 'chart', 'table', 'list'].includes(input.type) ||
    !['javascript', 'python', 'command'].includes(input.layer)
  )
    bad('invalid computed widget');
  K.interval(input.schedule);
  const title = K.str(input.title, 120);
  const digest = crypto.createHash('sha256').update(W.read(root, script)).digest('hex');
  if (!(await ask(P, 'Use ' + require('./chat-consent').quote(script) + ' in a dashboard?', state, 'lab-widget', JSON.stringify([W.name(input.workspace), script, digest, input.layer, state.dashboardId]))))
    return { ok: false, error: 'cancelled' };
  ensure(state);
  const computed = { workspace: W.name(input.workspace), script, layer: input.layer, digest };
  const s = D.of(P),
    win = require('./profiles').windowOf(P),
    d = s.get(state.dashboardId || win?.dashboardId) || s.state.dashboards[0];
  const widget = s.add(d.id, {
    type: input.type,
    title,
    data: K.defaults(input.type),
    computed,
    schedule: input.schedule,
    runtime: { status: 'idle' }
  });
  return { ok: true, widget };
}
async function approveWidgetType(P, type, state={}) {
  idle(P);
  if(P.incognito)bad('Widget types are unavailable in incognito');
  if(state.signal?.aborted)bad('stopped');
  return ask(P, 'Use '+require('./chat-consent').quote(type.name)+' as a reusable widget type?\n'+type.layer+' · '+type.render+' · '+Object.keys(type.schema).join(', ')+'\n'+type.code, state, 'lab-widget');
}
async function refresh(P, w, signal) {
  const code = W.read(W.folder(P, w.computed.workspace), w.computed.script).toString('utf8'),
    digest = crypto.createHash('sha256').update(code).digest('hex');
  require('./lab-cleanup').touch(P, w.computed.workspace);
  if (digest !== w.computed.digest)
    throw Object.assign(new Error('Script changed. Approve its dashboard use again in Lab.'), {
      code: 'not-approved'
    });
  const values=w.template?require('./widget-types').of(P).validate(w):null;
  const prelude=values?(w.computed.layer==='javascript'?'const input = '+JSON.stringify(values)+';\n':'import json\ninput = json.loads('+JSON.stringify(JSON.stringify(values))+')\n'):'';
  const r = await run(
    P,
    { workspace: w.computed.workspace, layer: w.computed.layer, code:prelude+code },
    { lab: true, signal }
  );
  if (!r.ok)
    throw Object.assign(new Error(r.message || r.error || 'Computed script failed'), {
      code: r.error || 'code'
    });
  return require('./widget-kit').data(w.type, r.result ?? JSON.parse(r.output));
}
async function skill(P, action, input, state) {
  if (action === 'request') return request(P, state);
  ensure(state);
  if (action === 'network') {
    if (state.networkDecision === 'no') return { allowed: false };
    state.localNetwork = await ask(P, 'Allow access to services on this Mac for this task?', state, 'lab-network');
    state.networkDecision = state.localNetwork ? 'yes' : 'no';
    return { allowed: state.localNetwork };
  }
  if (action === 'run') return sanitize.value(await run(P, input, state));
  if (action === 'files') return sanitize.value(files(P, input.workspace));
  if (action === 'read') {
    const r = read(P, input.workspace, input.path);
    if (r.image) bad('Images open in Files');
    return sanitize.value(r);
  }
  if (action === 'write') {
    idle(P);
    if (typeof input.text !== 'string') bad('expected file text');
    W.write(W.folder(P, input.workspace), input.path, input.text);
    emit(P);
    return { ok: true };
  }
  if (action === 'export') return exportFile(P, input.workspace, input.path, state);
  if (action === 'widget') return computed(P, input, state);
  bad('unknown lab action');
}
function register(c) {
  if (process.platform === 'win32') return;
  ctx = c;
  const senders = ['shell', 'chat', 'lab'];
  c.handle(
    'lab:open',
    (_, { profile }) => ({ ok: true, id: require('./tabs').of(profile).openInternal('lab') }),
    senders
  );
  c.handle('lab:list', (_, { profile }) => list(profile), senders);
  c.handle('lab:files', ({ workspace }, { profile }) => files(profile, workspace), ['lab']);
  c.handle('lab:read', ({ workspace, path: n }, { profile }) => read(profile, workspace, n), ['lab']);
  c.handle(
    'lab:write',
    async ({ workspace, path: n, text, create }, { profile }) => {
      // Create file never empties a file that is there (Mac file names ignore case)
      if (create === true && files(profile, workspace).files.some(f => f.path.toLowerCase() === String(n).toLowerCase())) bad('A file with that name already exists');
      const r = await skill(profile, 'write', { workspace, path: n, text }, { lab: true });
      ownerAction(profile, 'saved', n);
      return r;
    },
    ['lab']
  );
  c.handle(
    'lab:trash',
    async ({ workspace, path: n }, { profile }) => {
      idle(profile);
      const root = W.folder(profile, workspace),
        p = W.target(root, n);
      if (c.isTest) {
        const dir = path.join(profile.dir, 'lab-test-trash');
        fs.mkdirSync(dir, { recursive: true });
        fs.renameSync(p, path.join(dir, crypto.randomUUID()));
      } else await require('electron').shell.trashItem(p);
      ownerAction(profile, 'trashed', n);
      emit(profile);
      return { ok: true };
    },
    ['lab']
  );
  c.handle(
    'lab:export',
    ({ workspace, path: n }, { profile }) => exportFile(profile, workspace, n, { lab: true }),
    ['lab']
  );
  c.handle('lab:stop', ({ id }, { profile }) => stop(profile, id), senders);
  c.handle('lab:widget', (p, { profile }) => computed(profile, p, { lab: true }), ['lab']);
  c.handle('lab:run', (p, { profile }) => run(profile, p, { lab: true }), ['lab']);
  c.app?.on('will-quit', () => {
    for (const P of c.profiles.list()) close(P);
  });
}
function cost(P, taskId, usd) {
  if (!P) return;
  const first = [...jobs.values()].find(j => j.profile === P.id && j.taskId === taskId);
  if (first) first.cost = usd;
  emit(P);
}
module.exports = {
  register,
  skill,
  request,
  files,
  read,
  run,
  computed,
  approveWidgetType,
  refresh,
  stop,
  close,
  list,
  cost,
  snapshot,
  jobs,
  active,
  _setDeps: d => (overrides = d || {})
};
