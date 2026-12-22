// Node-only follow-up regressions. Process tables and UI bridges are fixtures.
'use strict';
module.exports = async ({ P, check, reject }) => {
  const fs = require('node:fs'),
    vm = require('node:vm');
  const commands = require('../command-sources'),
    defs = require('../command-list'),
    skills = require('../skills');
  const calls = [],
    hidden = 'round2-hidden';
  commands.setCore({
    commands: () => [...defs, { c: '/work', d: 'Open work' }],
    run: async (_P, text) => {
      calls.push(text);
      return { ok: true };
    }
  });
  commands.add({
    id: hidden,
    label: 'Hidden fixture',
    showInBar: () => false,
    setShowInBar: () => {},
    commands: () => [
      { c: '/time night', d: 'Night', changes: true },
      { c: '/skill-demo', d: 'Skill command', changes: true }
    ],
    run: async (_P, text) => {
      calls.push(text);
      return { ok: true };
    }
  });
  try {
    const session = skills.session(P, { goal: 'Make the start page night', prompt: async () => 'no' });
    await session.call('use_skill', { name: 'commands' });
    const index = await session.call('skill_call', { skill: 'commands', action: 'index', input: {} });
    check(
      defs.every(def => index.some(c => c.c === def.c)) &&
        index.some(c => c.c === '/time night') &&
        index.some(c => c.c === '/skill-demo'),
      'model indexes every core command and hidden source commands'
    );
    for (const command of ['/key', '/KEY clear', '/key pasted', '/import'])
      await reject(() => commands.run(P, { command }), /owner-only/);
    await reject(() => commands.run(P, { command: '/downloads\n/key' }), /invalid/);
    await reject(() => commands.run(P, { command: '/not-a-command' }), /unknown/);
    let r = await session.call('skill_call', {
      skill: 'commands',
      action: 'run',
      input: { command: '/time night', source: hidden }
    });
    check(r.error === 'declined' && calls.length === 0, 'No prevents a hidden command change');
    session.state.prompt = async () => {
      throw new Error('A decline must be final');
    };
    r = await commands.run(P, { command: '/time night', source: hidden }, session.state);
    check(r.error === 'declined' && calls.length === 0, 'model cannot retry the declined change');
    r = await commands.run(P, { command: '/time night', source: hidden }, { prompt: async () => 'yes' });
    check(
      r.ok && calls.at(-1) === '/time night' && !commands.showInBar(P, hidden),
      'Yes runs without changing bar visibility'
    );
    r = await commands.run(P, { command: '/downloads' });
    check(r.ok && calls.at(-1) === '/downloads', 'read-only command needs no card');
    await reject(() => commands.run(P, { command: '/dash new' }), /needs name/);
    const controller = new AbortController();
    controller.abort();
    await reject(() => commands.run(P, { command: '/downloads' }, { signal: controller.signal }), /stopped/);
  } finally {
    commands.remove(hidden);
    commands.setCore(null);
  }

  check(
    commands.barMode(P).mode === 'search' &&
      commands.barMode(P, 'ask').mode === 'ask' &&
      commands.barMode(P).mode === 'ask' &&
      commands.barMode(P, 'invalid').ok === false,
    'Ask preference persists per profile with Search default'
  );
  commands.barMode(P, 'search');
  const processes = require('../lab-processes'),
    uid = process.getuid();
  const line = (pid, ppid, env = '', state = 'S', owner = uid) =>
    `${pid} ${ppid} ${pid} abc123 32 ${owner} ${state} Sun Oct 25 09:00:00 2026 /bin/tool ${env}`;
  const parsed = processes.parseTable(
    [
      line(100, 1, 'EPOCH_LAB_JOB=fixture'),
      line(101, 1, 'OTHER_SECRET=never-returned'),
      line(102, 1, 'EPOCH_LAB_JOB=fixture', 'Z'),
      line(103, 1, 'EPOCH_LAB_JOB=fixture', 'S', uid + 1)
    ].join('\n'),
    'fixture'
  );
  check(
    parsed.length === 2 &&
      parsed[0].marked &&
      !parsed[1].marked &&
      !JSON.stringify(parsed).includes('OTHER_SECRET'),
    'census filters UID/zombies and discards environments'
  );
  check(
    [
      ...processes.parseCwds(
        'p100\nn/private/tmp/job\np101\nn/private/tmp/job/sub\np102\nn/private/tmp/job-other',
        '/private/tmp/job'
      )
    ].join(',') === '100,101',
    'cwd covers only the job namespace'
  );
  let rows = [
      { pid: 100, ppid: 1, identity: 'first', marked: true, rss: 2 },
      { pid: 101, ppid: 100, identity: 'child', marked: false, rss: 2 },
      { pid: 102, ppid: 1, identity: 'daemon', marked: true, rss: 2 },
      { pid: 103, ppid: 1, identity: 'cwd-daemon', marked: false, rss: 2 },
      { pid: 200, ppid: 1, identity: 'owner', marked: false, rss: 2 }
    ],
    killed = [];
  const supervisor = processes.supervise(100, '/private/tmp/job', 'fixture', {
    table: async () => rows,
    cwds: async () => new Set([103]),
    kill: pid => {
      killed.push(pid);
      rows = rows.filter(r => r.pid !== pid);
    }
  });
  check(
    !processes.available() && (await supervisor.scan()).length === 4,
    'lease tracks descendants, detached markers and scrubbed-environment cwd'
  );
  await supervisor.stop();
  await supervisor.drain();
  check(
    [100, 101, 102, 103].every(pid => killed.includes(pid)) && !killed.includes(200) && processes.available(),
    'cleanup reaps detached children and leaves owner processes'
  );
  let reused = [{ pid: 300, ppid: 1, identity: 'old', marked: true, rss: 1 }];
  const reusedKills = [],
    reuse = processes.supervise(300, '/private/tmp/job', 'fixture', {
      table: async () => reused,
      cwds: async () => new Set(),
      kill: pid => reusedKills.push(pid)
    });
  await reuse.scan();
  reused = [{ pid: 300, ppid: 1, identity: 'new', marked: false, rss: 1 }];
  await reuse.drain();
  check(reusedKills.length === 0, 'PID reuse cannot kill an unrelated owner process');
  check(
    [
      ...processes.parseCwds(
        'p100\0\nn/private/tmp/job/with\np200\nn/private/tmp/job\0\np201\0\nn/private/tmp/unrelated\0',
        '/private/tmp/job'
      )
    ].join(',') === '100',
    'NUL cwd records cannot forge an owner PID through a filename'
  );
  let lateRows = [];
  const lateKills = [],
    late = processes.supervise(400, '/private/tmp/job', 'fixture', {
      table: async () => lateRows,
      cwds: async () => new Set(),
      kill: pid => lateKills.push(pid)
    });
  await late.scan();
  lateRows = [{ pid: 400, ppid: 1, identity: 'unrelated later process', marked: false, rss: 1 }];
  await late.drain();
  check(lateKills.length === 0, 'an exited root is never rediscovered through a reused PID');
  let stray = [{ pid: 500, ppid: 1, identity: 'straggler', marked: true, rss: 1 }];
  const blocked = processes.supervise(500, '/private/tmp/job', 'fixture', {
    table: async () => stray,
    cwds: async () => new Set(),
    kill: () => {}
  });
  await blocked.drain();
  check(processes.stragglers() && !processes.available(), 'stragglers keep the lease after cleanup fails');
  await reject(
    () => require('../lab').run(P, { layer: 'javascript', code: 'return 1' }, { lab: true }),
    /processes/
  );
  stray = [];
  for (let i = 0; i < 40 && !processes.available(); i++)
    await new Promise(resolve => setTimeout(resolve, 50));
  check(
    processes.available() && !processes.stragglers(),
    'background cleanup releases the lease only when stragglers disappear'
  );
  const memory = require('../lab-code').memoryBytes;
  check(
    memory(
      [
        { pid: 7, memory: { workingSetSize: 100 } },
        { pid: 8, memory: { workingSetSize: 200 } }
      ],
      8
    ) === 204800 && memory([], 8) === 0,
    'app metrics match renderer OS PID and convert KB'
  );

  const agent = require('../agent'),
    tabs = require('../tabs'),
    savedTabs = tabs.of,
    events = [];
  const page = {
    isHome: false,
    url: () => 'https://fixture.test/original',
    setGate: () => {},
    exec: async code => {
      events.push(code);
      return code === agent.READ_PAGE_JS
        ? { text: 'Fixture page', clickables: [] }
        : code.includes('"field"')
          ? { found: true, kind: 'secret' }
          : { found: true, label: 'Delete account', submit: true };
    }
  };
  let opened = 0,
    closed = 0;
  tabs.of = () => ({ pageFor: () => page, activeId: () => 1, currentSpace: () => 'home' });
  agent.setGhost({
    open: () => {
      opened++;
      return {
        ...page,
        isGhost: true,
        navigate: async url => {
          events.push(url);
          return { ok: true };
        },
        close: () => closed++
      };
    }
  });
  try {
    // front screen first (pass 6): chat acts on the visible page the owner was on; no ghost at all
    const front = agent.browserTools({ profile: P, goal: 'Read this page', confirm: async () => false, onStop: () => {} });
    const seen = await front.call('read_page', {});
    front.close();
    check(seen.text === 'Fixture page' && opened === 0 && closed === 0, 'chat browsing works on the visible page by default, no ghost');
    // the composer's Background switch on: a ghost, opened at the original page, closed after the turn
    const browser = agent.browserTools({
      profile: P,
      goal: 'Read this page',
      background: true,
      confirm: async () => false,
      onStop: () => {}
    });
    check(opened === 0, 'chat opens no ghost until browsing is used');
    const result = await browser.call('read_page', {});
    check(
      result.text === 'Fixture page' && opened === 1 && events.includes('https://fixture.test/original'),
      'chat browsing with Background on starts a ghost on the original page'
    );
    await reject(
      () => browser.call('type', { into: 'Password', text: 'never-filled' }),
      /password or payment/
    );
    const declined = await browser.call('click', { text: 'Delete account' });
    check(declined.includes('declined'), 'chat browsing keeps the risky-click confirmation');
    browser.close();
    check(closed === 1, 'chat closes its ghost after the turn');
    const here = agent.browserTools({
      profile: P,
      goal: 'Read this page, use this tab',
      background: true,
      confirm: async () => false,
      onStop: () => {}
    });
    await here.call('read_page', {});
    here.close();
    check(opened === 1 && closed === 1, 'explicit use-this-tab never closes or replaces the owner tab');
  } finally {
    tabs.of = savedTabs;
    agent.setGhost();
  }

  // Run the production routing functions with a tiny fake shell, without Electron.
  const source = fs.readFileSync(require.resolve('../shell/shell.js'), 'utf8');
  const mode = source.slice(
    source.indexOf('const fileInput ='),
    source.indexOf('// name: provider label')
  );
  const routing = source.slice(
    source.indexOf('async function run(raw, pick)'),
    source.indexOf('async function homeCommand(c)')
  );
  const routeCalls = [],
    context = {
      KEYISH: require('../history').KEYISH,
      norm: s => s.trim().toLowerCase().replace(/\s+/g, ' '),
      askMode: false,
      menuCommand: null,
      epoch: {
        chat: {
          ask: async text => {
            routeCalls.push(['ask', text]);
            return { ok: true };
          }
        }
      },
      call: p => p,
      go: async text => {
        routeCalls.push(['go', text]);
        return true;
      },
      echo: () => {},
      document: { documentElement: { dataset: { epochAi: 'on' } } },
      window: { EpochLinkRules: require('../pages/link-rules') },
      commandRows: [],
      rememberCommand() {},
      commands: () => [],
      homeCmds: [{ c: '/time night' }],
      dashboardCmds: [],
      pluginCmds: [],
      WITH_ARGS: /^NEVER$/,
      hiddenFor: () => null,
      errText: r => r.error,
      isModeCmd: q => /^\/mode(?:\s|$)/i.test(q),
      modeHint: () => routeCalls.push(['mode-hint'])
    };
  vm.createContext(context);
  vm.runInContext(mode + '\n' + routing, context);
  await context.run('find coffee');
  check(routeCalls.at(-1)[0] === 'go', 'Search keeps plain words as web search');
  context.askMode = true;
  await context.run('Open my work dashboard');
  check(routeCalls.at(-1)[0] === 'ask', 'Ask sends words to chat');
  await context.run('example.com/path');
  await context.run('https://example.com');
  check(
    routeCalls.slice(-2).every(c => c[0] === 'go'),
    'Ask navigates typed addresses directly'
  );
  await context.run('/downloads', { c: '/downloads', run: () => routeCalls.push(['slash']) });
  check(routeCalls.at(-1)[0] === 'slash', 'slash menu is independent of Ask mode');
  // pass 5e: Free/Paid lives only in Settings › AI; "/mode" (with or without words, even with /model highlighted) points there
  for (const text of ['/mode', '/mode paid', '/MODE free']) {
    await context.run(text, { c: '/model', run: () => routeCalls.push(['model']) });
    check(routeCalls.at(-1)[0] === 'mode-hint', text + ' only points at Settings › AI');
  }
  check(!require('../command-list').some(c => c.c === '/mode'), 'no /mode command for the bar or the model');
};
