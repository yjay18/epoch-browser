// Plain Node only: temp profiles, fake AI and sandbox runners, production worker and offline Pyodide.
'use strict';
const a = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  vm = require('node:vm');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-5c-')),
  P = { id: 'labtesta', name: 'A', dir: path.join(root, 'A') },
  B = { id: 'labtestb', name: 'B', dir: path.join(root, 'B') };
fs.mkdirSync(P.dir);
fs.mkdirSync(B.dir);
const skills = require('../skills'),
  F = require('../plugin-format'),
  SF = require('../skill-format'),
  plugins = require('../plugins'),
  lab = require('../lab'),
  W = require('../lab-workspace'),
  SB = require('../lab-sandbox'),
  D = require('../dashboards'),
  WS = require('../widget-service');
let n = 0;
const check = (v, msg) => {
    a.ok(v, msg);
    n++;
  },
  reject = async (fn, re) => {
    await a.rejects(fn, re);
    n++;
  },
  throws = (fn, re) => {
    a.throws(fn, re);
    n++;
  };
async function worker(layer, code, files = []) {
  return new Promise((resolve, reject) => {
    const context = {
      TextEncoder,
      TextDecoder,
      Uint8Array,
      atob,
      btoa,
      URL,
      fetch,
      Headers,
      Request,
      Response,
      AbortController,
      WebAssembly,
      console,
      onmessage: null,
      postMessage: resolve,
      location: { href: 'file://' + path.join(__dirname, '../lab-runtime/worker.js') },
      importScripts: (...urls) => {
        for (const url of urls) {
          if (url.endsWith('pyodide.asm.js')) {
            require('../lab-runtime/pyodide/pyodide.asm.js');
            context._createPyodideModule = globalThis._createPyodideModule;
          } else
            context.loadPyodide = opts => {
              globalThis._createPyodideModule = context._createPyodideModule;
              return require('../lab-runtime/pyodide/pyodide').loadPyodide({
                ...opts,
                indexURL: path.join(__dirname, '../lab-runtime/pyodide')
              });
            };
        }
      }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../lab-runtime/worker.js'), 'utf8'), context);
    context
      .onmessage({
        data: {
          layer,
          code,
          files,
          maxOutput: W.LIMITS.output,
          maxFiles: W.LIMITS.files,
          maxFile: W.LIMITS.file,
          maxTotal: W.LIMITS.total
        }
      })
      .catch(reject);
  });
}
(async () => {
  try {
    require('../lab-code').verify();
    check(true, 'pinned runtime file hashes');
    plugins.init(root);
    const s = skills.session(P, { goal: 'test', dispatch: async (api, input) => ({ api, input }) }),
      tools = JSON.stringify(s.tools),
      start = s.system;
    check(s.tools.map(t => t.name).join(',') === 'use_skill,skill_call', 'only two tools');
    check(!start.includes('knownTokens') && !start.includes('maxTokens'), 'small prompt');
    await reject(() => s.call('skill_call', { skill: 'browsing', action: 'read_page', input: {} }), /load/);
    const loaded = await s.call('use_skill', { name: 'browsing' });
    check(
      loaded.instructions.includes('Read before') && loaded.actions.some(a => a.name === 'click'),
      'load returns instructions and actions'
    );
    check(s.system === start && JSON.stringify(s.tools) === tools, 'loading never mutates prompt/tools');
    check(
      (await s.call('skill_call', { skill: 'browsing', action: 'navigate', input: { url: 'example.test' } }))
        .api === 'navigate',
      'action dispatch'
    );
    await reject(
      () =>
        s.call('skill_call', { skill: 'browsing', action: 'navigate', input: { url: 'x', profile: B.id } }),
      /undeclared or missing skill input · expected \{url\}/
    );
    await reject(() => s.call('skill_call', { skill: 'browsing', action: 'navigate', input: { url: 7 } }), /wrong skill input type · input\.url must be a string, not number/);
    await reject(() => s.call('skill_call', { skill: 'browsing', action: 'reveal', input: {} }), /unknown/);
    throws(() => plugins.of(P).patch('skill-browsing', { files: {} }), /read-only/);
    await reject(() => plugins.remove('skill-browsing'), /read-only/);
    const dev = path.join(root, 'plugin');
    fs.mkdirSync(dev);
    const m = {
      id: 'owner-skill',
      name: 'Owner skill',
      author: 'Fixture',
      version: '1.0.0',
      description: 'Safe aliases',
      provides: ['skill'],
      entries: {
        skill: {
          instructions: 'guide.md',
          apis: ['settings.get'],
          actions: [
            {
              name: 'read',
              description: 'Read search',
              api: 'settings.get',
              input_schema: {
                type: 'object',
                properties: { key: { type: 'string' } },
                required: ['key'],
                additionalProperties: false
              }
            }
          ]
        }
      },
      settings: {},
      assets: [],
      capabilities: []
    };
    fs.writeFileSync(path.join(dev, 'guide.md'), 'Use read for search.');
    const hostile = structuredClone(m);
    hostile.entries.skill.actions[0].api = 'lab.run';
    throws(() => F.manifest(hostile), /undeclared/);
    const unknown = structuredClone(m);
    unknown.entries.skill.apis = ['vault.reveal'];
    throws(() => F.manifest(unknown), /unknown/);
    fs.writeFileSync(path.join(dev, 'epoch-plugin.json'), JSON.stringify(m));
    plugins.loadUnpacked(dev);
    plugins.of(P).set(m.id, { enabled: true });
    const owner = skills.session(P);
    await owner.call('use_skill', { name: m.id });
    await reject(
      () => owner.call('skill_call', { skill: m.id, action: 'read', input: { key: 'search' } }),
      /approved/
    );
    skills.approve(P, m.id, ['settings.get']);
    check(
      (await owner.call('skill_call', { skill: m.id, action: 'read', input: { key: 'search' } })).engine ===
        'duckduckgo',
      'approved declared API works'
    );
    await reject(
      () => owner.call('skill_call', { skill: m.id, action: 'read', input: { key: 'ai' } }),
      /Settings/
    );
    throws(() => skills.approve(P, m.id, ['lab.run']), /declared/);
    check(!skills.catalog(B).some(x => x.id === m.id), 'plugin profile isolation');
    skills.approve(P, m.id, []);
    await reject(
      () => owner.call('skill_call', { skill: m.id, action: 'read', input: { key: 'search' } }),
      /approved/
    );
    const workspace = W.folder(P, 'main');
    W.write(workspace, 'data.csv', 'Name,Value\nEpoch,42');
    check(W.read(workspace, 'data.csv').toString().includes('Epoch,42'), 'workspace read/write');
    check(W.list(workspace).length === 1, 'Files list');
    for (const n of [
      '../outside',
      '/etc/passwd',
      'a/../../x',
      '.home/id',
      'a/../hidden',
      'a\\b',
      'a:b',
      'a\0b',
      'a/b/c/d/e/f/g/h/too-deep.txt'
    ])
      throws(() => W.target(workspace, n), /path/);
    {
      const deepWs = fs.mkdtempSync(path.join(root, 'depth-'));
      W.write(deepWs, 'a/b/c/d/e/f/g/ok.txt', 'visible');
      check(W.list(deepWs).some(f => f.path === 'a/b/c/d/e/f/g/ok.txt'), 'depth-8 workspace path stays visible to list');
    }
    const outside = path.join(root, 'private.txt');
    fs.writeFileSync(outside, 'fixture secret');
    fs.symlinkSync(outside, path.join(workspace, 'link'));
    throws(() => W.read(workspace, 'link'), /links/);
    throws(() => W.write(workspace, 'link', 'bad'), /links/);
    fs.symlinkSync(root, path.join(workspace, 'directory'));
    throws(() => W.write(workspace, 'directory/escape', 'bad'), /links/);
    fs.linkSync(outside, path.join(workspace, 'hardlink'));
    throws(() => W.read(workspace, 'hardlink'), /links/);
    check(
      W.list(workspace).every(f => !['link', 'hardlink'].includes(f.path)),
      'Files omits links'
    );
    throws(() => W.write(workspace, 'large', 'x'.repeat(W.LIMITS.file + 1)), /large/);
    { // §175: a job's files land all or nothing; its deletions stay deleted
      const ws = fs.mkdtempSync(path.join(root, 'commit-')), text = n => fs.readFileSync(path.join(ws, n), 'utf8');
      W.write(ws, 'a.txt', 'old'); W.write(ws, 'b', 'a file'); W.write(ws, 'obsolete.txt', 'bye');
      throws(() => W.commit(ws, [{ path: 'a.txt', bytes: Buffer.from('new') }, { path: 'b/c.txt', bytes: Buffer.from('x') }]), /special files|links/);
      check(text('a.txt') === 'old' && !fs.existsSync(path.join(ws, 'b', 'c.txt')), 'a failed job changes nothing');
      throws(() => W.commit(ws, [{ path: 'a.txt', bytes: Buffer.from('new') }, ...Array.from({ length: 5 }, (_, i) => ({ path: 'big' + i, bytes: Buffer.alloc(W.LIMITS.file) }))]), /full/);
      check(text('a.txt') === 'old', 'an over-limit job changes nothing');
      W.commit(ws, [{ path: 'a.txt', bytes: Buffer.from('new') }], ['obsolete.txt']);
      check(text('a.txt') === 'new' && !fs.existsSync(path.join(ws, 'obsolete.txt')), 'a good job writes and deletes');
      W.commit(ws, [{ path: 'b/c.txt', bytes: Buffer.from('x') }], ['b']);
      check(text('b/c.txt') === 'x', 'a file the job replaced with a folder');
      // §175 rollback: if a deleted file is replaced by a folder and a later write fails, rollback must prune the new folder and restore the file
      W.write(ws, 'keep', 'original');
      throws(() => W.commit(ws, [{ path: 'keep/child.txt', bytes: Buffer.from('a') }, { path: 'clash', bytes: Buffer.from('1') }, { path: 'clash/sub.txt', bytes: Buffer.from('22') }], ['keep']), /special files|links|ENOTDIR|EEXIST/);
      check(fs.statSync(path.join(ws, 'keep')).isFile() && text('keep') === 'original', 'rollback restores a file that was replaced by a folder');
    }
    { // §457: a full disk, an edit made meanwhile, a folder too deep for the file bridge
      const ws = fs.mkdtempSync(path.join(root, 'safe-')), text = n => fs.readFileSync(path.join(ws, n), 'utf8'), job = [{ path: 'a.txt', bytes: Buffer.from('from the job') }];
      W.write(ws, 'a.txt', 'the only copy'); W.write(ws, 'b.txt', 'b');
      const real = fs.writeFileSync, before = W.snapshot(ws);
      fs.writeFileSync = (p, bytes, o) => { real(p, '', o); throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); };
      try { throws(() => W.write(ws, 'a.txt', 'newer'), /no space/); } finally { fs.writeFileSync = real; }
      check(text('a.txt') === 'the only copy' && W.list(ws).length === 2 && !fs.readdirSync(root).some(n => n.startsWith('.lab-saving-')), 'a full disk leaves the saved file whole');
      W.write(ws, 'a.txt', 'the owner');
      throws(() => W.commit(ws, job, [], before), /changed while the code ran/);
      check(text('a.txt') === 'the owner', 'a finished job never undoes a newer edit');
      W.write(ws, 'b.txt', 'edited'); W.commit(ws, [{ path: 'c.txt', bytes: Buffer.from('c') }], [], before);
      check(text('b.txt') === 'edited' && text('c.txt') === 'c', 'an edit to a file the job did not change does not stop it');
      throws(() => W.commit(ws, [], ['b.txt'], before), /changed while the code ran/);
      { // whatever file step fails, once or from then on (a crash), a job is not begun or finished: never half done, never a file lost
        const cut = W.folder(P, 'cut'), held = path.join(path.dirname(cut), '.lab-commit-cut'), start = path.join(root, 'start');
        const calls = ['mkdirSync', 'writeFileSync', 'openSync', 'renameSync', 'rmSync'], own = calls.map(n => fs[n]);
        const all = (dir = W.folder(P, 'cut')) => JSON.stringify(W.snapshot(dir).map(f => [f.path, f.bytes]).sort()), bytes = o => Object.entries(o).map(([n, text]) => ({ path: n, bytes: Buffer.from(text) }));
        const failing = (at, once, run) => { // the at-th change to this workspace fails, or every one from there
          let k = 0, refused = null;
          calls.forEach((n, i) => { fs[n] = (...x) => { if (/Workspaces\/(\.lab-commit-)?cut/.test(x.slice(0, 2).join()) && (++k === at || !once && k > at)) throw Object.assign(new Error('no space'), { code: 'ENOSPC', syscall: n }); return own[i](...x); }; });
          try { run(); } catch (e) { refused = e; } finally { calls.forEach((n, i) => { fs[n] = own[i]; }); }
          return { hit: k >= at, refused };
        };
        for (const [what, old, files, gone] of [
          ['files replaced, made and deleted', { 'a.txt': 'a', 'b.txt': 'b' }, { 'a.txt': '1', 'new/d.txt': '2' }, ['b.txt']],
          ['a file that becomes a folder', { report: 'the only copy' }, { 'report/daily/x': 'x' }, ['report']],
          ['a full workspace', Object.fromEntries(Array.from({ length: W.LIMITS.files }, (_, i) => ['f' + i, 'x'])), { added: 'y' }, ['f7']],
          ['a rename in letter case', { 'a.txt': 'a', 'dir/b': 'b' }, { 'A.txt': 'a', 'Dir/b': 'b' }, ['a.txt', 'dir/b']]
        ]) {
          for (const f of bytes(old)) { fs.mkdirSync(path.dirname(path.join(start, f.path)), { recursive: true }); fs.writeFileSync(path.join(start, f.path), f.bytes); }
          const again = () => { fs.rmSync(cut, { recursive: true }); fs.cpSync(start, cut, { recursive: true }); }, job = () => W.commit(cut, bytes(files), gone);
          again(); const was = all(); job(); const now = all();
          check(now !== was && Object.entries(files).every(([n, text]) => fs.readFileSync(path.join(cut, n), 'utf8') === text) && W.list(cut).length === new Set([...Object.keys(old).filter(n => !gone.includes(n)), ...Object.keys(files)]).size, what);
          let steps = 0, finished = 0;
          for (const once of [true, false]) for (let at = 1; ; at++) {
            again();
            const { hit, refused } = failing(at, once, job); if (!hit) break;
            const got = all(); steps++; finished += got === now;
            check((got === now || got === was && refused) && !fs.existsSync(held), `${what}: change ${at} failing${once ? '' : ' and all after it'} leaves the old files or the new ones`);
          }
          check(finished > 2 && steps - finished > 2, what + ': both ways seen');
          again(); const seen = W.snapshot(cut); for (let at = 1; !/not in place yet/.test(failing(at, false, job).refused?.message); at++) { all(); again(); }
          throws(() => W.commit(cut, bytes({ [gone[0]]: 'late' }), [], seen), /changed while the code ran/); check(all(cut) === now, what + ': the next job finishes this one first');
          fs.rmSync(start, { recursive: true });
        }
        fs.rmSync(cut, { recursive: true }); W.write(W.folder(P, 'cut'), 'a.txt', 'mine'); const was = all();
        throws(() => W.commit(cut, bytes({ 'a.txt': '1' }).concat(bytes({ 'a.txt': '2' }))), /upper and lower case/); check(all() === was, 'one file sent twice');
        if (process.getuid() !== 0) { fs.chmodSync(path.join(cut, 'a.txt'), 0o400); throws(() => W.commit(cut, bytes({ z: 'z' }), ['a.txt']), /EACCES/); check(all() === was && !fs.existsSync(held), 'a locked file is told before anything changes'); }
        fs.rmSync(cut, { recursive: true });
      }
      if (fs.existsSync(path.join(ws, 'A.TXT'))) { // names that differ only in letter case are one file on this disk
        throws(() => W.commit(ws, [{ path: 'A.txt', bytes: Buffer.from('job') }]), /upper and lower case/);
        throws(() => W.write(ws, 'A.txt', 'typed'), /upper and lower case/);
        throws(() => W.commit(ws, [{ path: 'one', bytes: Buffer.from('1') }, { path: 'ONE', bytes: Buffer.from('2') }]), /upper and lower case/);
        check(text('a.txt') === 'the owner' && W.list(ws).length === 3, 'neither replaces the other');
        W.commit(ws, [{ path: 'A.txt', bytes: Buffer.from('the owner') }], ['a.txt']); check(W.list(ws).some(f => f.path === 'A.txt'), 'a rename in letter case works');
        W.commit(ws, [{ path: 'a.txt', bytes: Buffer.from('the owner') }], ['A.txt']);
      }
      throws(() => W.write(ws, '.Jobs/x', 'x'), /invalid workspace path/);
      { // such a folder from an earlier version is private too, so it stops no job
        const own = fs.mkdtempSync(path.join(root, 'letters-')); fs.mkdirSync(path.join(own, '.Home')); fs.writeFileSync(path.join(own, '.Home', 'x'), 'x'); fs.writeFileSync(path.join(own, 'a'), 'a');
        check(W.snapshot(own).map(f => f.path).join() === 'a', 'private folders in any letter case');
      }
      const C = require('../lab-command'), deep = [...'abcdefgh'], execute = async stage => { fs.mkdirSync(path.join(stage, ...deep), { recursive: true }); return { ok: true, output: '' }; };
      check((await C.run(ws, 'true', { execute })).ok, 'an empty deep folder stops nothing');
      const made = await C.run(ws, 'true', { execute: async stage => { await execute(stage); fs.writeFileSync(path.join(stage, ...deep, 'made.txt'), 'x'); return { ok: true, output: '' }; } });
      check(!made.ok && /too deep/.test(made.message) && text('b.txt') === 'edited', 'a file a command made too deep is told, not dropped');
      fs.mkdirSync(path.join(ws, ...deep), { recursive: true }); fs.writeFileSync(path.join(ws, ...deep, 'deep.txt'), 'mine');
      await reject(() => C.run(ws, 'true', { execute }), /too deep/);
      check(text(deep.join('/') + '/deep.txt') === 'mine' && W.snapshot(ws).length === 3, 'a command never drops a file it cannot carry; other code goes on without it');
    }
    check(!W.list(W.folder(B)).length, 'workspace profile isolation');
    for (const address of [
      'localhost',
      '127.42.1.1',
      '10.1.1.1',
      '172.16.1.1',
      '172.31.0.1',
      '192.168.0.1',
      '169.254.1.1',
      '[::1]',
      'fc00::1',
      'fe80::1',
      '::ffff:192.168.0.1',
      '::ffff:c0a8:1',
      '::ffff:0:7f00:1',
      '::ffff:1',
      '0.0.0.0',
      'router.local',
      'router.local.',
      'localhost.',
      'foo.localhost.',
      'intranet.'
    ])
      check(SB.localAddress(address), 'local address blocked ' + address);
    for (const u of [
      'file:///etc/passwd',
      'unix:///private/tmp/epoch.sock',
      'http://127.1',
      'http://0x7f000001',
      'http://2130706433',
      'http://[::ffff:c0a8:1]',
      'http://[::ffff:0:127.0.0.1]/',
      'http://[::ffff:0:7f00:1]/',
      'http://[::ffff:1]/'
    ])
      check(!(await SB.allowURL(u)), 'blocked URL ' + u);
    check(
      !(await SB.allowURL('https://public.example', false, async () => [{ address: '192.168.1.1' }])),
      'DNS private result blocked'
    );
    check(
      await SB.allowURL('https://public.example', false, async () => [{ address: '93.184.216.34' }]),
      'public network on'
    );
    check(await SB.allowURL('http://127.0.0.1', true), 'explicit local allowance');
    const profile = SB.sbpl(workspace);
    check(
      profile.includes('(deny default)') &&
        profile.includes('(remote ip "localhost:*")') &&
        profile.includes('(remote unix-socket)'),
      'generated deny rules'
    );
    check(
      !profile.includes('(subpath ' + JSON.stringify(P.dir) + ')') &&
        !profile.includes('(subpath ' + JSON.stringify(root) + ')'),
      'no profile/home read rule'
    );
    check(
      !SB.sbpl(workspace, { localNetwork: true }).includes('(deny network-outbound'),
      'per-task local rule'
    );
    process.env.EPOCH_LAB_FAKE_KEY = 'fake-not-real';
    const env = SB.environment(workspace);
    check(
      !Object.keys(env).some(k => /KEY|TOKEN|AUTH/.test(k)) &&
        env.HOME.startsWith(workspace) &&
        env.TMPDIR.startsWith(workspace),
      'scrubbed environment'
    );
    delete process.env.EPOCH_LAB_FAKE_KEY;
    check(
      (await SB.command(workspace, 'true', { platform: 'linux' })).error === 'sandbox-unavailable',
      'no command fallback'
    );
    const off = skills.session(P);
    await off.call('use_skill', { name: 'lab' });
    await reject(
      () => off.call('skill_call', { skill: 'lab', action: 'files', input: { workspace: 'main' } }),
      /Turn on/
    );
    let approvals = 0;
    const state = {
      lab: false,
      prompt: async req => {
        approvals++;
        return 'no';
      }
    };
    check(!(await lab.request(P, state)).enabled && !state.lab, 'lab No');
    state.labDecision = undefined;
    state.prompt = async () => {
      approvals++;
      return 'yes';
    };
    check((await lab.request(P, state)).enabled, 'lab Yes');
    const before = approvals;
    await lab.request(P, state);
    check(approvals === before, 'enabled lab does not ask again');
    let ran = 0;
    lab._setDeps({
      isOpen: () => true,
      code: async (_root, _layer, _code, { signal }) => {
        ran++;
        return { ok: !signal.aborted, result: { value: 42, label: 'Computed' }, output: '' };
      }
    });
    const r = await lab.run(P, { layer: 'javascript', code: 'return 42' }, state);
    check(r.ok && ran === 1 && lab.list(P).jobs.length === 1, 'job and live log');
    check(lab.list(B).jobs.length === 0, 'jobs profile isolation');
    const js = await worker(
      'javascript',
      'await workspace.write("result.json", JSON.stringify({value:42}));console.log("Ready");return JSON.parse(await workspace.read("result.json"));'
    );
    check(
      js.ok && js.result.value === 42 && js.files[0].path === 'result.json' && js.output === 'Ready\n',
      'production JavaScript worker'
    );
    const sanitize = require('../lab-sanitize');
    check(
      !sanitize.text('password=fixture-secret card_number=4111111111111111').includes('fixture-secret') &&
        !sanitize.text('4111 1111 1111 1111').includes('4111'),
      'log password/payment masking'
    );
    check(
      sanitize.value({ password: 'fixture-secret', token: 'fixture-token', data: 'safe' }).token ===
        '[hidden]',
      'structured secret masking'
    );
    W.write(workspace, 'secret.json', '{"password":"fixture-secret","card_number":"4111111111111111"}');
    const safe = await lab.skill(P, 'read', { workspace: 'main', path: 'secret.json' }, { lab: true });
    check(
      !safe.text.includes('fixture-secret') && !safe.text.includes('411111'),
      'workspace secrets never enter model result'
    );
    const exportNo = await lab.skill(
      P,
      'export',
      { workspace: 'main', path: 'data.csv' },
      { lab: true, prompt: async () => 'no' }
    );
    check(!exportNo.ok && exportNo.error === 'cancelled', 'export No never opens a picker or writes outside');
    {
      const Module = require('node:module'), origLoad = Module._load, profs = require('../profiles'), origWin = profs.windowOf;
      const victim = path.join(root, 'export-victim.csv'), sym = path.join(root, 'export-link.csv');
      fs.writeFileSync(victim, 'untouched'); fs.symlinkSync(victim, sym);
      profs.windowOf = () => ({ win: {} });
      Module._load = function (name, ...args) {
        return name === 'electron' ? { dialog: { showSaveDialog: async () => ({ canceled: false, filePath: sym }) } } : origLoad.call(this, name, ...args);
      };
      try {
        await reject(
          () => lab.skill(P, 'export', { workspace: 'main', path: 'data.csv' }, { lab: true, prompt: async () => 'yes' }),
          /Invalid destination/
        );
        check(fs.readFileSync(victim, 'utf8') === 'untouched', 'lab export refuses symlink target');
      } finally {
        Module._load = origLoad; profs.windowOf = origWin;
      }
    }
    let completed;
    lab._setDeps({
      isOpen: () => true,
      code: async (_root, _layer, _code, { signal }) =>
        new Promise(resolve => {
          completed = resolve;
          signal.addEventListener('abort', () => resolve({ ok: false, error: 'stopped' }), { once: true });
        })
    });
    const running = lab.run(P, { layer: 'javascript', code: 'pending' }, { lab: true });
    await new Promise(resolve => setImmediate(resolve));
    throws(() => lab.files(P), /running/);
    lab.stop(B);
    check(lab.active.has(P.id), 'other profile cannot stop a job');
    lab.stop(P);
    check(!(await running).ok && !lab.active.has(P.id), 'kill switch aborts active job and clears lock');
    lab._setDeps({
      isOpen: () => true,
      code: async () => {
        ran++;
        return { ok: true, result: { value: 42, label: 'Computed' }, output: '' };
      }
    });
    check(
      (await worker('javascript', 'return {node:typeof require,process:typeof process};')).result.node ===
        'undefined',
      'worker no Node'
    );
    check(!(await worker('javascript', 'await workspace.write("../escape","bad");')).ok, 'worker traversal');
    check(!(await worker('javascript', 'await workspace.write(".Jobs/x","bad");')).ok, 'worker private folder');
    check(!(await worker('javascript', 'console.log("x".repeat(70000));')).ok, 'worker output cap');
    const py = await worker(
      'python',
      'import json, os\nos.remove("obsolete.txt")\nwith open("result.json", "w") as f:\n    json.dump({"value": 7}, f)\n{"value": 7, "label": "Python"}',
      [{ path: 'obsolete.txt', bytes: Buffer.from('bye').toString('base64') }, { path: 'kept.txt', bytes: Buffer.from('hi').toString('base64') }]
    );
    check(
      py.ok && py.result.value === 7 && py.files.some(f => f.path === 'result.json'),
      'real pinned offline Python/Wasm ' + JSON.stringify(py)
    );
    check(JSON.stringify(py.deleted) === '["obsolete.txt"]' && !py.files.some(f => f.path === 'kept.txt'), 'a Python deletion is reported (§175), a file it left alone does not go back (§457) ' + JSON.stringify(py.deleted));
    W.write(workspace, 'compute.js', 'return {value:42,label:"Computed"};');
    const input = {
      workspace: 'main',
      script: 'compute.js',
      layer: 'javascript',
      type: 'stat',
      title: 'Computed result',
      schedule: 15
    };
    const no = await lab.computed(P, input, { lab: true, prompt: async () => 'no' });
    check(
      !no.ok && !D.of(P).state.dashboards.some(d => d.widgets.some(w => w.computed)),
      'dashboard No leaves store unchanged'
    );
    const yes = await lab.computed(P, input, { lab: true, prompt: async () => 'yes' });
    check(yes.ok && yes.widget.computed.digest.length === 64, 'dashboard Yes stores script approval');
    WS._setDeps({ isOpen: () => true });
    check(
      (await WS.refresh(P, yes.widget.id)).ok && D.of(P).find(yes.widget.id).widget.data.value === 42,
      'computed refresh uses kit'
    );
    check(WS.monthly(P, yes.widget) === 0, 'computed local cost');
    check(
      D.of(P).find(yes.widget.id).widget.data.previous === undefined,
      'first computed refresh has no invented previous value'
    );
    await WS.refresh(P, yes.widget.id);
    check(
      D.of(P).find(yes.widget.id).widget.data.previous === 42,
      'later computed refresh retains its real previous value'
    );
    W.write(workspace, 'compute.js', 'return {value:99};');
    check(
      !(await WS.refresh(P, yes.widget.id)).ok && D.of(P).find(yes.widget.id).widget.data.value === 42,
      'changed script requires new approval and retains last data'
    );
    const board = D.of(P).state.dashboards[0],
      draft = structuredClone(board);
    draft.widgets.find(w=>w.id===yes.widget.id).computed.digest = 'a'.repeat(64);
    throws(() => D.of(P).save(board.id, draft, D.of(P).state.revision), /approve/);
    const count = ran;
    WS._setDeps({ isOpen: () => false });
    await WS.tick(P, Date.now() + 99999999);
    check(ran === count, 'computed schedule only while open');
    for (const p of ['link', 'directory', 'hardlink']) fs.unlinkSync(path.join(workspace, p));
    W.write(workspace, '.git/config', 'Fixture');
    check(
      W.snapshot(workspace).some(f => f.path === '.git/config'),
      'ordinary hidden workspace files are retained'
    );
    const commands = require('../lab-command');
    W.write(workspace, 'source.txt', 'Old');
    let launched;
    let command = await commands.run(workspace, 'fixture', {
      execute: async stage => {
        launched = stage;
        check(
          stage !== workspace && stage.startsWith(workspace + '/.jobs/'),
          'command gets a private writable namespace'
        );
        W.write(stage, 'source.txt', 'New');
        W.write(stage, 'created.txt', 'Output');
        return { ok: true, output: 'Ready' };
      }
    });
    check(
      command.ok &&
        W.read(workspace, 'source.txt').toString() === 'New' &&
        W.read(workspace, 'created.txt').toString() === 'Output' &&
        !fs.existsSync(launched),
      'sealed command result commits and removes live namespace'
    );
    command = await commands.run(workspace, 'fixture', {
      execute: async stage => {
        W.write(stage, 'source.txt', 'Bad');
        return { ok: false, error: 'stopped' };
      }
    });
    check(
      !command.ok && W.read(workspace, 'source.txt').toString() === 'New',
      'failed commands keep owner files'
    );
    command = await commands.run(workspace, 'fixture', {
      execute: async stage => {
        W.write(stage, 'source.txt', 'Agent edit');
        W.write(workspace, 'source.txt', 'Owner edit');
        return { ok: true, output: '' };
      }
    });
    check(
      !command.ok && command.error === 'busy' && W.read(workspace, 'source.txt').toString() === 'Owner edit',
      'external owner edits win over a running command'
    );
    command = await commands.run(workspace, 'fixture', {
      execute: async stage => {
        fs.symlinkSync(outside, path.join(stage, 'hostile'));
        return { ok: true, output: '' };
      }
    });
    check(
      !command.ok && !fs.existsSync(path.join(workspace, 'hostile')),
      'command symlinks never enter the file bridge'
    );
    const recovery = W.folder(P, 'recovery'),
      parent = path.dirname(recovery),
      id = '12345678-1234-1234-1234-123456789abc';
    W.write(recovery, 'keep.txt', 'Owner');
    fs.renameSync(recovery, path.join(parent, '.lab-previous-' + id));
    fs.mkdirSync(path.join(parent, '.lab-pending-' + id));
    fs.writeFileSync(
      path.join(parent, '.lab-journal-recovery.json'),
      JSON.stringify({ name: 'recovery', id })
    );
    check(
      W.read(W.folder(P, 'recovery'), 'keep.txt').toString() === 'Owner',
      'interrupted directory swap restores owner workspace'
    );
    const openBefore = D.open;
    D.open = (_P, id) => ({ ok: true, dashboard: D.of(_P).get(id) });
    try {
      let approvals=0;const direct = skills.session(P, { goal: 'Create a widget and a dashboard from my findings',prompt:async req=>{a.equal(req.safe,'no');a.deepEqual(req.choices.map(c=>c.id),['yes','no']);approvals++;return 'yes';} });
      Object.assign(direct.state,{dashboardId:D.of(P).state.dashboards[0].id,ownerMessage:'Create a widget and a dashboard from my findings'});
      await direct.call('use_skill', { name: 'dashboards' });
      const r = await direct.call('skill_call', {
        skill: 'dashboards',
        action: 'create_widget',
        input: { spec: { type: 'stat', title: 'Direct kit', recipe:{urls:['https://example.test/'],instructions:'Read rows',shape:'{value:number,label:string}'}, data: { value: 12, label: 'Rows' } } }
      });
      check(r.ok && r.widget.data.value === 12 && approvals===0 && D.of(P).draftOf(D.of(P).find(r.widget.id).dashboard.id)?.urls.includes('https://example.test/'), 'dashboard skill adds kit data as a draft holding its unknown recipe URL, without a card');
      await reject(()=>direct.call('skill_call',{skill:'dashboards',action:'create_widget',input:{spec:{type:'stat',data:{value:999}}}}),/No data source/);
      await reject(()=>direct.call('skill_call',{skill:'dashboards',action:'create_widget',input:{spec:{type:'note',data:{text:'Invented content'},source:{kind:'owner'}}}}),/do not invent/);
      direct.state.goal='Move this widget to the top and make it wider';
      direct.state.dashboardId=D.of(P).find(r.widget.id).dashboard.id;
      const board=D.of(P).get(direct.state.dashboardId),others=structuredClone(board.widgets.filter(w=>w.id!==r.widget.id));
      check(others.length>=3,'move regression has several other cards');
      const edit=patch=>direct.call('skill_call',{skill:'dashboards',action:'edit_dashboard',input:{id:direct.state.dashboardId,revision:D.of(P).state.revision,patch}});
      await edit({widgetId:r.widget.id,grid:{x:0,y:0,w:8,h:4}});
      check(D.of(P).find(r.widget.id).widget.grid.y===0&&D.of(P).find(r.widget.id).widget.grid.w===8,'skill moves and resizes backed widget');
      const moved=D.of(P).get(board.id).widgets;
      check(others.filter(w=>w.grid.x<8&&w.grid.y<1).every(w=>moved.find(x=>x.id===w.id).grid.y>=1),'move pushes all colliding cards down');
      check(moved.every((w,i)=>moved.slice(i+1).every(o=>w.grid.x>=o.grid.x+o.grid.w||o.grid.x>=w.grid.x+w.grid.w||w.grid.y>=o.grid.y+o.grid.h||o.grid.y>=w.grid.y+w.grid.h)),'multi-card move leaves no overlaps');
      const tabs=require('../tabs'),ofBefore=tabs.of,prefsBefore=D.of(P).state.prefs;
      tabs.of=()=>({currentSpace:()=> 'research'});
      try{
       D.of(P).configure({aiSchedule:360});direct.state.goal='Connect the widget to this source';
       await direct.call('skill_call',{skill:'dashboards',action:'edit_dashboard',input:{id:board.slug,revision:D.of(P).state.revision,patch:{widgetId:r.widget.id,spec:{type:'stat',recipe:{urls:['https://example.test/'],instructions:'Read rows',shape:'{value:number}'}}}}});
       const reconnected=D.of(P).find(r.widget.id).widget;
       check(reconnected.space==='research'&&reconnected.schedule===360,'edit accepts attached slug and reconnects in current space with configured schedule');
       await edit({widgetId:r.widget.id,spec:{type:'stat',recipe:reconnected.recipe,schedule:0}});
       check(D.of(P).find(r.widget.id).widget.schedule===0,'edit preserves an explicit manual schedule');
       await reject(()=>direct.call('skill_call',{skill:'dashboards',action:'edit_dashboard',input:{id:'personal',revision:D.of(P).state.revision,patch:{name:'Wrong'}}}),/attached dashboard only/);
      }finally{tabs.of=ofBefore;D.of(P).configure({aiSchedule:prefsBefore.aiSchedule});}

      await reject(()=>direct.call('skill_call',{skill:'dashboards',action:'edit_dashboard',input:{id:direct.state.dashboardId,revision:-1,patch:{name:'Stale'}}}),/changed/);
      direct.state.goal='Rename this dashboard and change its background';
      await edit({name:'Connected desk',background:'none'});
      check(D.of(P).get(direct.state.dashboardId).name==='Connected desk'&&D.of(P).get(direct.state.dashboardId).background===null,'skill renames and changes background');
      D.of(P).accept(direct.state.dashboardId);direct.state.goal='Remove the widget';await edit({widgetId:r.widget.id,remove:true});
      check(!D.of(P).find(r.widget.id),'skill removes widget');D.of(P).discard(direct.state.dashboardId);
      check(!!D.of(P).find(r.widget.id),'Discard restores a skill removal');
      direct.state.goal='Create a dashboard from my findings';
      const d = await direct.call('skill_call', {
        skill: 'dashboards',
        action: 'create_dashboard',
        input: {
          name: 'Direct findings',
          widgets: [{ type: 'note', title: 'Findings', recipe:{urls:['https://example.test/'],instructions:'Summarize',shape:'{text:string}'}, data: { text: 'Checked facts' } }]
        }
      });
      check(d.ok && d.dashboard.widgets.length === 1, 'dashboard skill creates a checked board');
      direct.state.goal='Create a widget';
      await reject(
        () =>
          direct.call('skill_call', {
            skill: 'dashboards',
            action: 'create_widget',
            input: { spec: { type: 'stat', data: { value: 99 }, computed: yes.widget.computed } }
          }),
        /approved/
      );
    } finally {
      D.open = openBefore;
    }
    const sizes = require('./context-size').measure(B);
    check(sizes.chat.after < sizes.chat.before && sizes.do.after < sizes.do.before, 'request size decreases');
    const agent = require('../agent'),
      usage = require('../usage'),
      settings = require('../settings-store'),
      providers = require('../providers'),
      chat = require('../chat-store'),
      oldFetch = global.fetch;
    usage.init(root);
    settings.of(P).set('ai.mode', 'paid');
    agent.setKeySource(() => 'fake-not-real');
    agent.setGhost(false);
    let requests = [],
      turn = 0;
    agent.setProvider({
      name: 'skill-loop',
      available: () => true,
      complete: async req => {
        requests.push({
          system: req.system,
          tools: JSON.stringify(req.tools),
          messages: structuredClone(req.messages)
        });
        return turn++ === 0
          ? {
              stop_reason: 'tool_use',
              content: [{ type: 'tool_use', id: 'u1', name: 'use_skill', input: { name: 'browsing' } }]
            }
          : turn === 2
            ? {
                stop_reason: 'tool_use',
                content: [
                  {
                    type: 'tool_use',
                    id: 'u2',
                    name: 'skill_call',
                    input: { skill: 'browsing', action: 'read_page', input: {} }
                  }
                ]
              }
            : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Read the headline' }] };
      }
    });
    const result = await agent.run({
      profile: P,
      inTab: true,
      goal: 'Read the headline here',
      page: {
        url: () => 'https://fixture.test',
        title: () => 'Fixture',
        exec: async () => ({ text: 'Headline', clickables: [] })
      }
    });
    check(result.ok && requests.length === 3, 'real /do skill loop');
    check(
      requests.every(r => r.system === requests[0].system && r.tools === requests[0].tools),
      'constant agent request prefix'
    );
    check(
      JSON.stringify(requests[1].messages).includes('Read before acting'),
      'instructions appended as tool result'
    );
    agent.setProvider(null);
    chat._setDeps({
      agent: { keyFor: () => 'fake-not-real' },
      keys: { readyFor: async () => {} },
      providers,
      usage,
      settings
    });
    try {
      for (const provider of ['anthropic', 'openrouter']) {
        let count = 0;
        const sent = [];
        const actions = [
          { name: 'use_skill', input: { name: 'looks' } },
          { name: 'skill_call', input: { skill: 'looks', action: 'context', input: {} } },
          {
            name: 'skill_call',
            input: {
              skill: 'looks',
              action: 'change_look',
              input: { id: 'dot-dark', patch: '{"tokens":{"accent":"#123456"}}' }
            }
          }
        ];
        global.fetch = async (_url, opts) => {
          const body = JSON.parse(opts.body);
          sent.push(body);
          const call = actions[count++],
            id = 'skill-' + count;
          let chunks;
          if (provider === 'anthropic')
            chunks = call
              ? [
                  {
                    type: 'content_block_start',
                    index: 0,
                    content_block: { type: 'tool_use', id, name: call.name, input: call.input }
                  },
                  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 10 } }
                ]
              : [
                  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Updated.' } },
                  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 10 } }
                ];
          else
            chunks = call
              ? [
                  {
                    choices: [
                      {
                        delta: {
                          tool_calls: [
                            {
                              index: 0,
                              id,
                              function: { name: call.name, arguments: JSON.stringify(call.input) }
                            }
                          ]
                        },
                        finish_reason: 'tool_calls'
                      }
                    ],
                    usage: { prompt_tokens: 20, completion_tokens: 10 }
                  }
                ]
              : [
                  {
                    choices: [{ delta: { content: 'Updated.' }, finish_reason: 'stop' }],
                    usage: { prompt_tokens: 20, completion_tokens: 10 }
                  }
                ];
          return new Response(
            chunks.map(c => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n',
            { headers: { 'content-type': 'text/event-stream' } }
          );
        };
        const c = chat.create({ profile: P });
        await c.ready;
        const r = await c.send({
          provider,
          model: provider === 'anthropic' ? 'claude-haiku-5-5' : 'fixture-model',
          text: 'Change the look to muted blue'
        });
        check(
          r.ok && sent.length === 4 && plugins.look(P).tokens.accent === '#123456',
          'streamed skill load/action loop ' + provider
        );
        check(
          sent.every(b => JSON.stringify(b.tools) === JSON.stringify(sent[0].tools)),
          'constant streamed tools ' + provider
        );
        const systems = sent.map(b => (provider === 'anthropic' ? JSON.stringify(b.system) : b.messages[0].content));
        check(
          systems.every(s => s === systems[0]) && !systems[0].includes('knownTokens'),
          'constant small streamed prompt ' + provider
        );
        check(
          JSON.stringify(sent[1]).includes('Only change looks when') &&
            !JSON.stringify(sent[0]).includes('Only change looks when'),
          'streamed on-demand instructions ' + provider
        );
        check(
          !(await c.getChat(r.chatId)).chat.messages.at(-1).wire,
          'private tool transcript stays in main ' + provider
        );
        const follow = await c.send({
          chatId: r.chatId,
          provider,
          model: provider === 'anthropic' ? 'claude-haiku-5-5' : 'fixture-model',
          text: 'Thanks'
        });
        check(
          follow.ok && JSON.stringify(sent.at(-1)).includes('Only change looks when'),
          'loaded instructions survive next user turn ' + provider
        );
        check(
          c.setLab(r.chatId, true).ok && (await c.getChat(r.chatId)).chat.lab === true,
          'Lab switch belongs to this chat ' + provider
        );
        check(
          c.setLab(r.chatId, false).ok && !(await c.getChat(r.chatId)).chat.lab,
          'Lab switch can be turned off ' + provider
        );
        await c.queue;
      }
    } finally {
      global.fetch = oldFetch;
      agent.setProvider(null);
      agent.setGhost();
    }
    await require('./pass5c-round2')({ P, check, reject });
    await require('./pass5c-native-followup')({ P, check });
    console.log('pass5c self-check ok · ' + n + ' checks · context bytes ' + JSON.stringify(sizes));
  } finally {
    lab._setDeps();
    WS._setDeps();
    plugins.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
