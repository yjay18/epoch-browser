// A command keeps its lease until repeated sweeps find no live processes from the job.
// Process environments and cwd records stay here; neither is returned to the model or logs.
'use strict';
const cp = require('node:child_process');
const path = require('node:path');
const leases = new Set();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const exec = (file, args) =>
  new Promise((resolve, reject) => {
    cp.execFile(
      file,
      args,
      { env: { PATH: '/usr/bin:/bin:/usr/sbin', LANG: 'C' }, maxBuffer: 16 * 1024 * 1024, timeout: 2000 },
      (error, output) => (error ? reject(error) : resolve(output))
    );
  });

function parseTable(output, marker, uid = process.getuid()) {
  return output.split('\n').flatMap(line => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(\d+)\s+(\S+)\s+((?:\S+\s+){4}\S+)\s+(.*)$/.exec(
      line
    );
    if (!m || Number(m[6]) !== uid || m[7].startsWith('Z')) return [];
    return [
      {
        pid: Number(m[1]),
        ppid: Number(m[2]),
        pgid: Number(m[3]),
        session: m[4],
        rss: Number(m[5]),
        identity: m[8],
        marked: m[9].includes('EPOCH_LAB_JOB=' + marker)
      }
    ];
  });
}
function parseCwds(output, workspace) {
  const found = new Set(),
    root = path.resolve(workspace);
  let pid;
  for (const line of output.includes('\0')
    ? output.split('\0').map(field => field.replace(/^\n/, ''))
    : output.split('\n')) {
    if (/^p\d+$/.test(line)) pid = Number(line.slice(1));
    else if (pid && line[0] === 'n' && (line.slice(1) === root || line.slice(1).startsWith(root + path.sep)))
      found.add(pid);
  }
  return found;
}
const readTable = async marker =>
  parseTable(
    await exec('/bin/ps', [
      '-wwE',
      '-U',
      String(process.getuid()),
      '-o',
      'pid=,ppid=,pgid=,sess=,rss=,uid=,state=,lstart=,command='
    ]),
    marker
  );
const readCwds = async root =>
  parseCwds(
    await exec('/usr/sbin/lsof', ['-nP', '-a', '-u', String(process.getuid()), '-d', 'cwd', '-F0pn']),
    root
  );

function supervise(
  rootPid,
  workspace,
  marker,
  {
    table = readTable,
    cwds = readCwds,
    kill = pid => process.kill(pid, 'SIGKILL'),
    processLimit = Infinity
  } = {}
) {
  const known = new Map();
  let peakProcesses = 0,
    ceilingHit = false;
  let rootIdentity,
    checkedRoot = false,
    sweeping,
    stopped = false,
    blocked = false,
    released = false,
    reaper;
  const lease = {
    get blocked() {
      return blocked;
    }
  };
  leases.add(lease);
  async function scan() {
    if (sweeping) return sweeping;
    sweeping = (async () => {
      const rows = await table(marker),
        cwd = await cwds(workspace);
      ceilingHit ||= rows.length >= processLimit;
      const root = rows.find(r => r.pid === rootPid);
      if (!checkedRoot) {
        rootIdentity = root?.identity;
        checkedRoot = true;
      }
      const own = new Map(
        rows
          .filter(
            r =>
              r.marked ||
              cwd.has(r.pid) ||
              known.get(r.pid) === r.identity ||
              (r.pid === rootPid && rootIdentity !== undefined && r.identity === rootIdentity)
          )
          .map(r => [r.pid, r])
      );
      let changed = true;
      while (changed) {
        changed = false;
        for (const row of rows)
          if (!own.has(row.pid) && own.has(row.ppid)) {
            own.set(row.pid, row);
            changed = true;
          }
      }
      peakProcesses = Math.max(peakProcesses, own.size);
      for (const row of own.values()) known.set(row.pid, row.identity);
      if (stopped && root?.identity === rootIdentity && root?.pgid === rootPid) {
        try {
          kill(-rootPid);
        } catch {}
      }
      if (stopped)
        for (const row of own.values()) {
          try {
            kill(row.pid);
          } catch {}
        }
      return [...own.values()];
    })();
    try {
      return await sweeping;
    } finally {
      sweeping = null;
    }
  }
  function release() {
    released = true;
    blocked = false;
    clearInterval(reaper);
    leases.delete(lease);
  }
  async function drain() {
    stopped = true;
    let quiet = 0;
    for (let i = 0; i < 30; i++) {
      try {
        quiet = (await scan()).length ? 0 : quiet + 1;
      } catch {
        quiet = 0;
      }
      if (quiet >= 3) {
        release();
        return true;
      }
      await pause(100);
    }
    // Fail closed. Keep reaping even after the caller has received the failure.
    blocked = true;
    reaper = setInterval(async () => {
      if (released) return;
      try {
        quiet = (await scan()).length ? 0 : quiet + 1;
      } catch {
        quiet = 0;
      }
      if (quiet >= 3) release();
    }, 500);
    reaper.unref();
    return false;
  }
  return {
    scan,
    drain,
    metrics: () => ({ peakProcesses, ceilingHit }),
    stop() {
      stopped = true;
      return scan();
    }
  };
}
function available() {
  return leases.size === 0;
}
function stragglers() {
  return [...leases].some(l => l.blocked);
}
module.exports = { supervise, parseTable, parseCwds, available, stragglers };
