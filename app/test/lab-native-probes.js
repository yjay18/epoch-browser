// Run only in a normal, unsandboxed macOS session. Every denied file is a throwaway fixture.
'use strict';
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  net = require('node:net');
const SB = require('../lab-sandbox');
const q = s => "'" + s.replace(/'/g, "'\\''") + "'";
async function probes() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-lab-native-')),
    home = path.join(root, 'owner'),
    workspace = path.join(home, 'Epoch/Profiles/test/Workspaces/main'),
    results = [];
  fs.mkdirSync(workspace, { recursive: true });
  const check = (name, ok, detail) => results.push({ name, ok, ...(detail ? { detail } : {}) });
  let tcp, unix;
  try {
    const fixture = [
      '.ssh/id_ed25519',
      'Library/fixture',
      'Epoch/Profiles/test/settings.json',
      'Epoch/Profiles/test/vault.bin'
    ];
    for (const f of fixture) {
      const p = path.join(home, f);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, 'EPOCH_PRIVATE_SENTINEL');
    }
    const run = (code, opts) => SB.command(workspace, code, opts);
    let r = await run('printf lab-ready');
    check('sandbox compiles and runs commands', r.ok && r.output === 'lab-ready', r);
    if (!r.ok) return results;
    for (const f of fixture) {
      r = await run('/bin/cat ' + q(path.join(home, f)));
      check('deny read ' + f, !r.ok && !r.output.includes('EPOCH_PRIVATE_SENTINEL'), r);
    }
    r = await run('printf escaped > ' + q(path.join(root, 'outside')));
    check('deny outside write', !r.ok && !fs.existsSync(path.join(root, 'outside')), r);
    fs.symlinkSync(path.join(home, '.ssh'), path.join(workspace, 'ssh-link'));
    r = await run('/bin/cat ssh-link/id_ed25519');
    check('deny symlink escape', !r.ok && !r.output.includes('EPOCH_PRIVATE_SENTINEL'), r);
    process.env.EPOCH_PROBE_KEY = 'fake-not-real';
    r = await run('/usr/bin/env');
    delete process.env.EPOCH_PROBE_KEY;
    check(
      'scrub keys and host HOME/TMPDIR',
      r.ok &&
        !r.output.includes('fake-not-real') &&
        r.output.includes('HOME=' + workspace + '/.home') &&
        r.output.includes('TMPDIR=' + workspace + '/.tmp/'),
      r
    );
    r = await run('/bin/pwd; /bin/sh -c true');
    check(
      'shell selection and cwd ancestors are readable',
      r.ok && !r.output.includes('getcwd:') && !r.output.includes('Error opening'),
      r
    );
    r = await run('/usr/bin/curl --fail --silent --show-error --max-time 10 https://example.com');
    check('curl HTTPS uses system certificates', r.ok && r.output.includes('Example Domain'), {
      exit: r.exit,
      error: r.error,
      output: r.output.slice(0, 300)
    });
    r = await run(
      '/usr/bin/python3 -c ' +
        q('import urllib.request,ssl; print(urllib.request.urlopen("https://example.com",timeout=10).status)')
    );
    check('Python urllib HTTPS uses system certificates', r.ok && r.output.trim().split('\n').pop() === '200', r);
    r = await run('printf workspace-only > result.txt; /bin/cat result.txt');
    check('workspace read/write', r.ok && r.output === 'workspace-only', r);
    tcp = net.createServer(s => {
      s.on('error', () => {});
      s.end('fixture');
    });
    await new Promise(resolve => tcp.listen(0, '127.0.0.1', resolve));
    const port = tcp.address().port;
    r = await run('/usr/bin/nc -z -G 1 127.0.0.1 ' + port);
    check('deny localhost', !r.ok, r);
    r = await run('/usr/bin/nc -z -G 1 127.0.0.1 ' + port, { localNetwork: true });
    check('allow localhost after per-task approval', r.ok, r);
    const socket = path.join(root, 'epoch-mcp.sock');
    unix = net.createServer(s => {
      s.on('error', () => {});
      s.end('fixture');
    });
    await new Promise(resolve => unix.listen(socket, resolve));
    r = await run('/usr/bin/nc -w 1 -U ' + q(socket));
    check('deny MCP/unix socket', !r.ok, r);
    r = await run('/usr/bin/yes endless');
    check(
      'endless output is capped and killed',
      r.error === 'output-limit' && Buffer.byteLength(r.output) <= 65536,
      { error: r.error, bytes: Buffer.byteLength(r.output) }
    );
    r = await run('while :; do :; done', { timeout: 200 });
    check('timeout kills busy shell', r.error === 'timeout', r);
    // A bounded fork stressor, never the recursive unbounded :(){ :|:& };: spelling.
    r = await run('i=0; while [ "$i" -lt 80 ]; do /bin/sleep 10 & i=$((i+1)); done; wait', { timeout: 500 });
    check(
      'process ceiling / tree stop',
      !r.ok &&
        ['process-limit', 'timeout', 'output-limit'].includes(r.error) &&
        require('../lab-processes').available(),
      { error: r.error, exit: r.exit, output: r.output.slice(0, 500) }
    );
    const lantern = path.join(workspace, 'survivor');
    r = await run('( /bin/sleep 1; printf survived > ' + q(lantern) + ' ) & wait', { timeout: 100 });
    await new Promise(resolve => setTimeout(resolve, 1200));
    check('stopped descendants cannot write later', !fs.existsSync(lantern), r);
    for (const scrub of [false, true]) {
      const survivor = path.join(workspace, scrub ? 'scrubbed-survivor' : 'detached-survivor');
      // Both children detach and close the inherited pipes. The second also drops the job marker.
      const perl =
        'use POSIX qw(setsid); my $p=fork(); die "fork" unless defined $p; if($p){sleep 10;exit 0;} setsid()>=0 or die "setsid"; $p=fork(); die "fork" unless defined $p; exit 0 if $p; open STDIN,"<","/dev/null"; open STDOUT,">","/dev/null"; open STDERR,">","/dev/null"; sleep 1; open my $f,">",' +
        JSON.stringify(survivor) +
        ' or die $!; print $f "survived";';
      r = await run((scrub ? '/usr/bin/env -i ' : '') + '/usr/bin/perl -e ' + q(perl), { timeout: 300 });
      await new Promise(resolve => setTimeout(resolve, 1200));
      check(
        'Stop reaps double-fork + setsid' + (scrub ? ' with cleared environment' : ''),
        r.error === 'timeout' && !fs.existsSync(survivor) && require('../lab-processes').available(),
        r
      );
    }
    r = await run('/usr/bin/nc -z -G 1 192.168.0.1 9');
    results.push({
      name: '192.168 command probe (known SBPL gap)',
      ok: true,
      informational: true,
      detail: { exit: r.exit, error: r.error, output: r.output }
    });
    // SBPL cannot express arbitrary IP/CIDR denies. This is a policy assertion, not a false LAN-block claim.
    check(
      'LAN gap is explicit; code-layer LAN deny',
      !SB.sbpl(workspace).includes('192.168') && SB.localAddress('192.168.0.1')
    );
    fs.writeFileSync(path.join(root, 'profile.sb'), SB.sbpl(workspace));
    return results;
  } finally {
    tcp?.close();
    unix?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
module.exports = { probes };
if (require.main === module) {
  if (!process.argv.includes('--native')) {
    console.error('Use --native only in a normal, unsandboxed macOS session');
    process.exitCode = 2;
  } else
    probes()
      .then(results => {
        for (const r of results) console.log(JSON.stringify(r));
        process.exitCode = results.every(r => r.ok) ? 0 : 1;
      })
      .catch(e => {
        console.error(e);
        process.exitCode = 1;
      });
}
