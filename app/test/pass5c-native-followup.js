// Regressions from the second native run. No native tools are executed here.
'use strict';
module.exports = async ({ P, check }) => {
  const fs = require('node:fs'),
    path = require('node:path'),
    vm = require('node:vm');
  const SB = require('../lab-sandbox'),
    processes = require('../lab-processes');
  const root = fs.mkdtempSync(path.join(P.dir, 'native-followup-'));
  try {
    const profile = SB.sbpl(root),
      deny = profile.indexOf('(deny network* (remote unix-socket) (local unix-socket))');
    const dns = '(allow network-outbound (literal "/private/var/run/mDNSResponder"))';
    check(
      deny >= 0 && profile.indexOf(dns) > deny,
      'only the exact resolver socket is allowed after the unix denial'
    );
    check(
      !profile.includes('(subpath "/private/var/run")') &&
        !profile.includes('(allow network-outbound (remote unix-socket))'),
      'resolver does not open other unix sockets or MCP'
    );
    check(
      [
        '/private/var/db/xcode_select_link',
        '/var/db/xcode_select_link',
        '/private/var/db/xcrun_db',
        '/var/db/xcrun_db'
      ].every(p => profile.includes('"' + p + '"')),
      'developer-selection link and system xcrun database aliases are readable'
    );
    const xcode = profile.match(/\(regex #"(\^\/Applications\/Xcode-[^"]+)"\)/),
      rule = new RegExp(xcode?.[1]);
    check(
      xcode &&
        rule.test('/Applications/Xcode-beta.app/Contents/Developer') &&
        rule.test('/Applications/Xcode-26.1.app') &&
        !rule.test('/Applications/Xcode-beta.app-other/file') &&
        !rule.test('/Users/owner/Xcode-beta.app'),
      'Xcode variant read grant stays inside the exact app bundles'
    );
    check(
      profile.includes('(subpath "/Applications/Xcode.app")') &&
        !profile.includes('(subpath "/Applications")') &&
        !profile.includes('(subpath ' + JSON.stringify(P.dir) + ')'),
      'toolchain lookup adds no broad Applications or owner-home grant'
    );
    const env = SB.environment(root);
    check(
      env.HOME === env.CFFIXED_USER_HOME &&
        env.XDG_CACHE_HOME === path.join(env.HOME, '.cache') &&
        fs.existsSync(env.XDG_CACHE_HOME) &&
        env.TMPDIR.startsWith(root + '/'),
      'HOME, Foundation, XDG cache and temporary files stay in the job'
    );
    check(
      env.xcrun_nocache === '1' && env.LC_MESSAGES === 'C',
      'xcrun bypasses the host lookup cache and diagnostics use a stable locale'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  check(
    SB.processFailure(128, 'sh: fork: Resource temporarily unavailable\n') === 'process-limit',
    'macOS fork failure with exit 128 is classified'
  );
  check(
    SB.processFailure(1, 'sh: fork: retry: Resource temporarily unavailable\n') === 'process-limit',
    'fork-limit diagnostics are independent of the exit number'
  );
  check(
    SB.processFailure(128, '', { ceilingHit: true }) === 'process-limit',
    'sampled UID ceiling classifies an otherwise silent exit 128'
  );
  check(
    SB.processFailure(128, '') === '' &&
      SB.processFailure(1, 'ordinary error') === '' &&
      SB.processFailure(0, 'fork: Resource temporarily unavailable', { ceilingHit: true }) === '',
    'ordinary exits and handled fork errors are not mislabeled'
  );
  let rows = [
      { pid: 700, ppid: 1, identity: 'job', marked: true, rss: 1 },
      { pid: 701, ppid: 700, identity: 'child', marked: false, rss: 1 },
      { pid: 800, ppid: 1, identity: 'owner', marked: false, rss: 1 }
    ],
    killed = [];
  const supervisor = processes.supervise(700, '/private/tmp/job', 'fixture', {
    processLimit: 3,
    table: async () => rows,
    cwds: async () => new Set(),
    kill: pid => {
      killed.push(pid);
      rows = rows.filter(r => r.pid !== pid);
    }
  });
  await supervisor.scan();
  await supervisor.drain();
  check(
    supervisor.metrics().ceilingHit &&
      supervisor.metrics().peakProcesses === 2 &&
      killed.includes(701) &&
      !killed.includes(800) &&
      processes.available(),
    'UID ceiling evidence survives cleanup while only the job tree is killed'
  );

  const agent = require('../agent'),
    saved = agent.setGhost(false),
    fake = { open() {} };
  try {
    check(
      agent.setGhost(fake) === false && agent.setGhost(null) === fake,
      'native fixtures can save and restore the exact prior ghost override'
    );
  } finally {
    agent.setGhost(saved);
  }

  const source = fs.readFileSync(require.resolve('../shell/shell.js'), 'utf8'),
    feedback = source.slice(
      source.indexOf('function echo(text,'),
      source.indexOf('// The shell view can only paint')
    );
  const classes = new Set();
  let expiry;
  const state = {
    askMode: false,
    newAddress: false,
    PLACEHOLDER: 'Search or enter address · / for commands',
    FIND_PH: 'Find in page',
    keyPh: 'Key',
    cmd: {},
    echoEl: {},
    keyEl: {},
    findEl: {},
    term: { classList: { add: v => classes.add(v), remove: v => classes.delete(v) } },
    isRail: false,
    keyMode: false,
    findMode: false,
    paused: [],
    shownPrompt: null,
    echoTimer: 0,
    tkEcho: false,
    sentence: t => t,
    clearTimeout() {},
    setTimeout: fn => {
      expiry = fn;
      return 1;
    }
  };
  vm.createContext(state);
  vm.runInContext(feedback, state);
  state.echo('Done');
  check(
    classes.has('echo') && state.cmd.placeholder === 'Done' && state.echoEl.textContent === 'Done' && !state.askMode,
    'temporary feedback can replace the Search placeholder without changing mode (and shows beside an address)'
  );
  expiry();
  check(
    !classes.has('echo') && state.cmd.placeholder === state.PLACEHOLDER && state.echoEl.textContent === '',
    'Search default is inspected after normal feedback expiry'
  );
  state.newAddress = true;
  state.echo('Done');
  expiry();
  check(state.cmd.placeholder.includes('switch tabs'), 'the floating field restores its own placeholder');
  state.newAddress = false;
  state.askMode = true;
  state.echo('Done');
  expiry();
  check(state.cmd.placeholder === 'Ask Epoch…' && state.askMode, 'feedback expiry preserves sticky Ask mode');
};
