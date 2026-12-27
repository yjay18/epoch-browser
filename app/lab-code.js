// A disposable, no-preload renderer. Only local runtime bytes and a bounded workspace snapshot cross the boundary.
'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const W = require('./lab-workspace'),
  sandbox = require('./lab-sandbox');
const RUNTIME = path.join(__dirname, 'lab-runtime');
let verified = false;
function verify() {
  if (verified) return;
  const manifest = require('./lab-runtime/provenance.json');
  if (manifest.version !== '0.29.3') throw new Error('Unexpected Python runtime version');
  for (const f of manifest.files) {
    if (
      !/^[A-Za-z0-9_.-]+$/.test(f.name) ||
      crypto
        .createHash('sha256')
        .update(fs.readFileSync(path.join(RUNTIME, 'pyodide', f.name)))
        .digest('hex') !== f.sha256
    )
      throw new Error('Python runtime integrity check failed');
  }
  verified = true;
}
function response(url) {
  try {
    const u = new URL(url),
      n = decodeURIComponent(u.pathname).slice(1);
    if (
      u.host !== 'runtime' ||
      ![
        'runner.html',
        'runner.js',
        'worker.js',
        'pyodide/pyodide.js',
        'pyodide/pyodide.asm.js',
        'pyodide/pyodide.asm.wasm',
        'pyodide/python_stdlib.zip',
        'pyodide/pyodide-lock.json'
      ].includes(n)
    )
      return new Response('', { status: 404 });
    const ext = path.extname(n);
    return new Response(fs.readFileSync(path.join(RUNTIME, n)), {
      headers: {
        'content-type':
          {
            '.html': 'text/html',
            '.js': 'text/javascript',
            '.wasm': 'application/wasm',
            '.json': 'application/json',
            '.zip': 'application/zip'
          }[ext] || 'application/octet-stream',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self' https: http: wss: ws:; img-src 'none'; style-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
      }
    });
  } catch {
    return new Response('', { status: 404 });
  }
}
async function run(
  root,
  layer,
  code,
  { localNetwork = false, signal, onOutput = () => {}, timeout = W.LIMITS.timeout } = {}
) {
  try {
    verify();
  } catch (e) {
    return { ok: false, error: 'runtime-integrity', message: e.message };
  }
  const { WebContentsView, session, app } = require('electron');
  const ses = session.fromPartition('epoch-lab-' + crypto.randomUUID(), { cache: false });
  await ses.protocol.handle('dot-lab', r => response(r.url));
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', e => e.preventDefault());
  ses.webRequest.onBeforeRequest((d, cb) => {
    if (d.url.startsWith('dot-lab://runtime/')) return cb({ cancel: false });
    sandbox.allowURL(d.url, localNetwork).then(
      ok => cb({ cancel: !ok }),
      () => cb({ cancel: true })
    );
  });
  const view = new WebContentsView({
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        webviewTag: false,
        backgroundThrottling: false
      }
    }),
    wc = view.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', e => e.preventDefault());
  wc.on('will-attach-webview', e => e.preventDefault());
  wc.on('will-redirect', e => e.preventDefault());
  wc.on('dialog', e => e.preventDefault());
  let timer,
    memory,
    reason = '',
    ended = false;
  const stop = why => {
    if (ended) return;
    reason ||= why;
    try {
      wc.forcefullyCrashRenderer();
    } catch {}
    try {
      wc.close({ waitForBeforeUnload: false });
    } catch {}
  };
  const abort = () => stop('stopped');
  try {
    timer = setTimeout(() => stop('timeout'), Math.min(timeout, W.LIMITS.timeout));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    memory = setInterval(() => {
      try {
        const pid = wc.getOSProcessId();
        if (memoryBytes(app.getAppMetrics(), pid) > W.LIMITS.memory) stop('memory-limit');
      } catch {
        stop('memory-check');
      }
    }, 250);
    await wc.loadURL('dot-lab://runtime/runner.html');
    const before = W.snapshot(root), payload = {
      layer,
      code,
      files: before,
      maxOutput: W.LIMITS.output,
      maxFiles: W.LIMITS.files,
      maxFile: W.LIMITS.file,
      maxTotal: W.LIMITS.total
    };
    const result = await wc.executeJavaScript('window.runLab(' + JSON.stringify(payload) + ')');
    if (reason || signal?.aborted) throw new Error(reason || 'stopped');
    if (
      !result ||
      typeof result.output !== 'string' ||
      Buffer.byteLength(result.output) > W.LIMITS.output ||
      !Array.isArray(result.files) ||
      result.files.length > W.LIMITS.files
    )
      throw new Error('invalid code result');
    let total = 0;
    const files = result.files.map(f => {
      W.relative(f.path);
      if (typeof f.bytes !== 'string' || f.bytes.length > W.LIMITS.file * 1.4)
        throw new Error('invalid workspace bytes');
      const b = Buffer.from(f.bytes, 'base64');
      if (b.length > W.LIMITS.file || (total += b.length) > W.LIMITS.total)
        throw new Error('workspace output limit');
      return { path: f.path, bytes: b };
    });
    const deleted = Array.isArray(result.deleted) && result.deleted.length <= W.LIMITS.files ? result.deleted.map(n => W.relative(n)) : [];
    if (result.ok) W.commit(root, files, deleted, before); // §175: all or nothing, and a Python job's deletions stay deleted
    onOutput(result.output);
    return {
      ok: result.ok === true,
      output: result.output,
      result: result.result,
      ...(!result.ok ? { error: 'code', message: String(result.error || 'Code failed').slice(0, 300) } : {})
    };
  } catch (e) {
    return { ok: false, error: reason || 'code', message: reason || String(e.message).slice(0, 300) };
  } finally {
    ended = true;
    clearTimeout(timer);
    clearInterval(memory);
    signal?.removeEventListener('abort', abort);
    try {
      wc.close({ waitForBeforeUnload: false });
    } catch {}
    await ses.clearStorageData().catch(() => {});
    ses.protocol.unhandle('dot-lab');
  }
}
function memoryBytes(metrics, pid) {
  return (metrics.find(m => m.pid === pid)?.memory?.workingSetSize || 0) * 1024;
}
module.exports = { run, response, verify, RUNTIME, memoryBytes };
