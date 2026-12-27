// Commands never share a writable directory with the privileged file bridge. Seal their namespace before copying out.
'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const W = require('./lab-workspace'),
  SB = require('./lab-sandbox');
const fingerprint = files =>
  JSON.stringify(
    files.map(f => ({ path: f.path, bytes: f.bytes })).sort((a, b) => a.path.localeCompare(b.path))
  );
async function run(root, code, { execute = SB.command, ...opts } = {}) {
  const id = crypto.randomUUID(),
    parent = path.dirname(root),
    jobs = path.join(root, '.jobs');
  if (!fs.existsSync(jobs)) fs.mkdirSync(jobs, { mode: 0o700 });
  if (fs.lstatSync(jobs).isSymbolicLink() || !fs.statSync(jobs).isDirectory())
    throw new Error('Invalid private job folder');
  const stage = path.join(jobs, id + '-running'),
    sealed = path.join(jobs, id + '-sealed'),
    pending = path.join(parent, '.lab-pending-' + id),
    previous = path.join(parent, '.lab-previous-' + id);
  const initial = W.snapshot(root, { whole: true }),
    before = fingerprint(initial),
    journal = path.join(parent, '.lab-journal-' + path.basename(root) + '.json');
  let moved = false,
    committed = false;
  try {
    fs.mkdirSync(stage, { mode: 0o700 });
    for (const f of initial) W.write(stage, f.path, Buffer.from(f.bytes, 'base64'));
    const result = await execute(stage, code, opts);
    // An escaped child retains a policy for *stage*, never for this sealed path or the owner workspace.
    fs.renameSync(stage, sealed);
    if (!result.ok || opts.signal?.aborted) return result;
    const files = W.snapshot(sealed, { whole: true });
    if (before !== fingerprint(W.snapshot(root, { whole: true })))
      return {
        ok: false,
        error: 'busy',
        message: 'Workspace changed while the command ran. Owner files retained.',
        output: result.output
      };
    fs.mkdirSync(pending, { mode: 0o700 });
    for (const f of files) W.write(pending, f.path, Buffer.from(f.bytes, 'base64'));
    if (opts.signal?.aborted) return { ok: false, error: 'stopped', output: result.output };
    require('./store').writePrivate(journal, JSON.stringify({ name: path.basename(root), id }));
    fs.renameSync(root, previous);
    moved = true;
    try {
      fs.renameSync(pending, root);
      committed = true;
    } catch (e) {
      fs.renameSync(previous, root);
      moved = false;
      throw e;
    }
    return result;
  } catch (e) {
    return { ok: false, error: e.code || 'command', message: String(e.message).slice(0, 300) };
  } finally {
    // Only private job copies are removed. The committed workspace has already been independently validated.
    try {
      for (const dir of [
        committed ? previous : !moved ? stage : null,
        !moved ? sealed : null,
        !moved || committed ? pending : null
      ])
        if (dir) fs.rmSync(dir, { recursive: true, force: true });
      if (fs.existsSync(root) && fs.existsSync(journal)) fs.unlinkSync(journal);
    } catch {
      /* recovery retains the previous folder and journal */
    }
  }
}
module.exports = { run, fingerprint };
