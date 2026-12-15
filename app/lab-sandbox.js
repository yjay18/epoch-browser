// Fail closed: there is no unsandboxed command fallback.
'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  dns = require('node:dns').promises,
  net = require('node:net');
const { LIMITS } = require('./lab-workspace');
const processes = require('./lab-processes');
const crypto = require('node:crypto');
const roots = Object.freeze(['/usr', '/bin', '/sbin', '/System', '/Library', '/opt/homebrew', '/usr/local']);
const quote = s => JSON.stringify(s);
function sbpl(workspace, { localNetwork = false } = {}) {
  const w = fs.realpathSync(workspace),
    ancestors = new Set();
  for (const root of [w, path.resolve(workspace)])
    for (let p = path.dirname(root); ; p = path.dirname(p)) {
      ancestors.add(p);
      if (p === path.dirname(p)) break;
    }
  return [
    '(version 1)',
    '(deny default)',
    '(import "system.sb")',
    '(allow process-exec process-fork)',
    '(allow signal (target self))',
    '(allow sysctl-read)',
    '(allow file-read-metadata (literal "/Applications") (literal "/private/var/db") (literal "/var/db") (literal "/private/var/run") (literal "/var/run"))',
    '(allow file-read* (literal "/private/var/db/xcode_select_link") (literal "/var/db/xcode_select_link"))',
    '(allow file-read* (subpath "/private/var/db/xcrun_db") (subpath "/var/db/xcrun_db"))',
    '(allow file-read* file-map-executable (subpath "/Library/Developer") (subpath "/Applications/Xcode.app") (regex #"^/Applications/Xcode-[^/]+[.]app(/|$)"))',
    '(allow file-read-metadata (literal "/") (literal "/Users") (literal "/private") (literal "/private/etc") (literal "/dev"))',
    '(allow file-read-metadata ' + [...ancestors].map(p => '(literal ' + quote(p) + ')').join(' ') + ')',
    ...roots.map(r => '(allow file-read* (subpath ' + quote(r) + '))'),
    '(allow file-read* (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random") (literal "/private/etc/resolv.conf") (literal "/private/etc/hosts") (literal "/private/etc/services"))',
    ...[
      '/private/var/select',
      '/var/select',
      '/private/etc/ssl',
      '/etc/ssl',
      '/private/var/db/timezone',
      '/var/db/timezone'
    ].map(r => '(allow file-read* (subpath ' + quote(r) + '))'),
    '(allow file-read* (literal "/private/etc/localtime") (literal "/etc/localtime") (literal "/etc") (literal "/var") (literal "/tmp"))',
    // system.sb permits core dumps and fd writes. An inherited fd must not bypass workspace-only writes.
    '(deny file-write* (require-all (require-not (subpath ' +
      quote(w) +
      ')) (require-not (literal "/dev/null")) (require-not (subpath "/dev/fd"))))',
    '(allow file-write* (literal "/dev/null"))',
    '(deny file-read* (subpath "/Library/Keychains"))',
    '(allow file-read* file-write* (subpath ' + quote(w) + '))',
    '(allow network-outbound (remote ip "*:*"))',
    ...(localNetwork ? [] : ['(deny network-outbound (remote ip "localhost:*"))']),
    '(deny network* (remote unix-socket) (local unix-socket))',
    // DNS is the sole unix-socket exception. Keep it after the general denial.
    '(allow network-outbound (literal "/private/var/run/mDNSResponder"))',
    '(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.logger") (global-name "com.apple.dnssd.service"))'
  ].join('\n');
}
function environment(workspace) {
  const tmp = path.join(workspace, '.tmp'),
    home = path.join(workspace, '.home'),
    cache = path.join(home, '.cache');
  for (const p of [tmp, home, cache]) {
    if (!fs.existsSync(p)) fs.mkdirSync(p, { mode: 0o700 });
    if (fs.lstatSync(p).isSymbolicLink() || !fs.statSync(p).isDirectory())
      throw new Error('lab private folders cannot be links');
  }
  return {
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', // owner-installed tools first, like a normal shell
    HOME: home,
    CFFIXED_USER_HOME: home,
    XDG_CACHE_HOME: cache,
    // xcrun's documented no-cache switch also applies when /usr/bin/python3 invokes its shim.
    xcrun_nocache: '1',
    LC_MESSAGES: 'C',
    TMPDIR: tmp + '/',
    LANG: Intl.DateTimeFormat().resolvedOptions().locale.replace('-', '_') + '.UTF-8',
    LC_CTYPE: 'UTF-8',
    SHELL: '/bin/sh'
  };
}
function localAddress(host) {
  let h = String(host)
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
    .replace(/\.+$/, '');
  if (
    !h ||
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    (!h.includes('.') && !h.includes(':'))
  )
    return true;
  if (net.isIP(h) === 4) {
    const a = h.split('.').map(Number);
    return (
      a[0] === 0 ||
      a[0] === 10 ||
      a[0] === 127 ||
      (a[0] === 169 && a[1] === 254) ||
      (a[0] === 172 && a[1] >= 16 && a[1] <= 31) ||
      (a[0] === 192 && a[1] === 168) ||
      a[0] >= 224 ||
      (a[0] === 100 && a[1] >= 64 && a[1] <= 127)
    );
  }
  if (net.isIP(h) === 6) {
    if (
      (!/^[23]/.test(h) && !h.startsWith('::ffff:')) ||
      h === '::' ||
      h === '::1' ||
      /^f[cd]/.test(h) ||
      /^fe[89ab]/.test(h) ||
      /^ff/.test(h)
    )
      return true;
    if (h.startsWith('::ffff:')) {
      const tail = h.slice(7);
      if (net.isIP(tail) === 4) return localAddress(tail);
      if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(tail)) {
        const parts = tail.split(':');
        const n = parseInt(parts[0], 16) * 65536 + parseInt(parts[1], 16);
        return localAddress([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
      }
      return true;
    }
  }
  return false;
}
async function allowURL(url, local = false, lookup = dns.lookup) {
  try {
    const u = new URL(url);
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol) || u.username || u.password) return false;
    if (local) return true;
    if (localAddress(u.hostname)) return false;
    const addresses = await lookup(u.hostname.replace(/^\[|\]$/g, ''), { all: true });
    return addresses.length > 0 && addresses.every(a => !localAddress(a.address));
  } catch {
    return false;
  }
}
async function command(
  workspace,
  code,
  {
    localNetwork = false,
    timeout = LIMITS.timeout,
    onOutput = () => {},
    signal,
    spawn = require('node:child_process').spawn,
    platform = process.platform
  } = {}
) {
  if (platform !== 'darwin' || !fs.existsSync('/usr/bin/sandbox-exec'))
    return { ok: false, error: 'sandbox-unavailable', message: 'Commands require macOS sandbox-exec' };
  if (!processes.available())
    return { ok: false, error: 'busy', message: 'Waiting for the previous command to stop' };
  if (typeof code !== 'string' || !code.trim() || code.length > 65536) throw new Error('invalid lab command');
  const marker = crypto.randomUUID(),
    env = { ...environment(workspace), EPOCH_LAB_JOB: marker },
    profile = sbpl(workspace, { localNetwork });
  const baseline = require('node:child_process').spawnSync(
    '/bin/ps',
    ['-U', String(process.getuid()), '-o', 'pid='],
    { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } }
  );
  if (baseline.status !== 0)
    return { ok: false, error: 'sandbox-unavailable', message: 'Could not set the process ceiling' };
  const processLimit = baseline.stdout.trim().split('\n').length + LIMITS.processes;
  return new Promise(resolve => {
    let output = '',
      stderr = '',
      reason = '',
      finishing = false,
      child,
      timer,
      monitor,
      supervisor;
    const kill = why => {
      reason ||= why;
      supervisor?.stop().catch(() => {
        reason = 'supervision-unavailable';
      });
      if (child && child.exitCode === null)
        try {
          child.kill('SIGKILL');
        } catch {}
    };
    const abort = () => kill('stopped');
    // The hard limits apply before owner code and are inherited by every child.
    const script =
      'set -e; ulimit -t ' +
      LIMITS.cpu +
      '; ulimit -Ht ' +
      LIMITS.cpu +
      '; ulimit -f 16384; ulimit -Hf 16384; ulimit -n 128; ulimit -Hn 128; ulimit -u ' +
      processLimit +
      '; ulimit -Hu ' +
      processLimit +
      '; exec /bin/sh -c "$1"';
    const finish = async (status, error) => {
      if (finishing) return;
      finishing = true;
      clearTimeout(timer);
      clearInterval(monitor);
      signal?.removeEventListener('abort', abort);
      const clean = supervisor ? await supervisor.drain() : true;
      child?.stdout?.destroy();
      child?.stderr?.destroy();
      if (!clean) reason = 'stragglers';
      reason ||= processFailure(status, stderr, supervisor?.metrics());
      resolve({
        ok: !reason && !error && status === 0,
        exit: status,
        output,
        ...(reason || error ? { error: reason || error } : {})
      });
    };
    try {
      child = spawn('/usr/bin/sandbox-exec', ['-p', profile, '/bin/sh', '-c', script, 'epoch-lab', code], {
        cwd: workspace,
        env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch {
      return finish(-1, 'sandbox-unavailable');
    }
    if (child.pid) {
      supervisor = processes.supervise(child.pid, fs.realpathSync(workspace), marker, { processLimit });
      supervisor.scan().catch(() => kill('supervision-unavailable'));
    }
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', bytes => {
        const room = LIMITS.output - Buffer.byteLength(output);
        if (room > 0) {
          let part = Buffer.from(bytes).subarray(0, room).toString('utf8');
          while (Buffer.byteLength(part) > room) part = part.slice(0, -1);
          output += part;
          if (stream === child.stderr) stderr += part;
          onOutput(part);
        }
        if (Buffer.byteLength(output) >= LIMITS.output || bytes.length >= room) kill('output-limit');
      });
    child.once('error', () => finish(-1, 'sandbox-unavailable'));
    // exit fires even when an orphan still holds stdout open; drain kills it before close can hang.
    child.once('exit', status => finish(status));
    monitor = setInterval(async () => {
      if (finishing || !supervisor) return;
      try {
        const rows = await supervisor.scan();
        if (rows.length > LIMITS.processes) kill('process-limit');
        else if (rows.reduce((sum, r) => sum + r.rss, 0) * 1024 > LIMITS.memory) kill('memory-limit');
      } catch {
        kill('supervision-unavailable');
      }
    }, 100);
    timer = setTimeout(() => kill('timeout'), Math.min(timeout, LIMITS.timeout));
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });
}
// Exit 128 alone is not evidence of a fork failure. Use the shell diagnostic or a sampled UID ceiling.
function processFailure(status, stderr, metrics = {}) {
  if (status === 0) return '';
  if (
    /\b(?:fork|vfork|posix_spawnp?)[^\n]{0,120}(?:Resource temporarily unavailable|Too many processes|process limit)/i.test(
      stderr
    ) ||
    (status === 128 && metrics.ceilingHit)
  )
    return 'process-limit';
  return '';
}
module.exports = { roots, sbpl, environment, localAddress, allowURL, command, processFailure };
