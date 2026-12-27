// No Node, IPC, preload or disk access. The only persisted files are checked again by main.
'use strict';
onmessage = async ({ data: p }) => {
  let output = '',
    result = null;
  const files = new Map(),
    changed = new Map(),
    deleted = [];
  const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)),
    base64 = b => {
      let s = '';
      for (let i = 0; i < b.length; i += 16384) s += String.fromCharCode(...b.subarray(i, i + 16384));
      return btoa(s);
    };
  const print = (...xs) => {
    const s = xs.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n';
    if (new TextEncoder().encode(output + s).length > p.maxOutput) throw new Error('Output limit');
    output += s;
  };
  const relative = n => {
    const parts = typeof n === 'string' ? n.split('/') : [];
    if (
      typeof n !== 'string' ||
      !n ||
      n.length > 240 ||
      parts.length > 8 ||
      ['.jobs', '.home', '.tmp'].includes(parts[0].toLowerCase()) || // §457: as in lab-workspace.js
      parts.some(s => !s || s === '.' || s === '..' || /[\x00-\x1f\\:]/.test(s)) ||
      n.startsWith('/')
    )
      throw new Error('Invalid workspace path');
    return n;
  };
  for (const f of p.files) files.set(f.path, bytes(f.bytes));
  const write = (n, text) => {
    relative(n);
    const b = new TextEncoder().encode(String(text));
    if (b.length > p.maxFile) throw new Error('File limit');
    files.set(n, b);
    changed.set(n, b);
    if (files.size > p.maxFiles || [...files.values()].reduce((s, b) => s + b.length, 0) > p.maxTotal)
      throw new Error('Workspace limit');
  };
  try {
    if (p.layer === 'javascript') {
      const workspace = Object.freeze({
        read: async n => {
          relative(n);
          if (!files.has(n)) throw new Error('File not found');
          return new TextDecoder().decode(files.get(n));
        },
        write: async (n, text) => write(n, text),
        list: () => [...files.keys()]
      });
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      result = await new AsyncFunction('workspace', 'console', '"use strict";\n' + p.code)(
        workspace,
        Object.freeze({ log: print, error: print })
      );
    } else if (p.layer === 'python') {
      importScripts('pyodide/pyodide.js', 'pyodide/pyodide.asm.js');
      const create = globalThis._createPyodideModule;
      globalThis._createPyodideModule = async config => {
        const memory = new WebAssembly.Memory({ initial: 320, maximum: 4096 });
        const module = await create({ ...config, wasmMemory: memory });
        if (module.HEAP8.buffer !== memory.buffer) throw new Error('Python memory limit was not applied');
        return module;
      };
      const py = await loadPyodide({
        indexURL: new URL('pyodide/', location.href).href,
        env: {},
        stdout: print,
        stderr: print,
        jsglobals: { fetch, Headers, Request, Response, AbortController, URL }
      });
      if (py.version !== '0.29.3') throw new Error('Unexpected Python runtime version');
      py.FS.mkdir('/workspace');
      py.FS.chdir('/workspace');
      for (const [n, b] of files) {
        const parent = '/workspace/' + n.split('/').slice(0, -1).join('/');
        py.FS.mkdirTree(parent);
        py.FS.writeFile('/workspace/' + n, b);
      }
      result = await py.runPythonAsync(p.code);
      if (result?.toJs) {
        const old = result;
        result = result.toJs({ dict_converter: Object.fromEntries });
        old.destroy();
      }
      const found = new Map(), same = (a, b) => a?.length === b.length && b.every((x, i) => a[i] === x);
      function collect(dir, pre = '') {
        for (const n of py.FS.readdir(dir)) {
          if (n === '.' || n === '..' || (!pre && ['.jobs', '.home', '.tmp'].includes(n.toLowerCase()))) continue;
          const f = dir + '/' + n,
            st = py.FS.lstat(f);
          if (py.FS.isLink(st.mode)) throw new Error('Links are refused');
          if (py.FS.isDir(st.mode)) collect(f, pre + n + '/');
          else if (py.FS.isFile(st.mode)) {
            const b = py.FS.readFile(f);
            if (b.length > p.maxFile) throw new Error('File limit');
            found.set(relative(pre + n), b);
            if (
              found.size > p.maxFiles ||
              [...found.values()].reduce((s, b) => s + b.length, 0) > p.maxTotal
            )
              throw new Error('Workspace limit');
          }
        }
      }
      collect('/workspace');
      for (const [n, b] of found) if (!same(files.get(n), b)) changed.set(n, b); // §457: a file the job only read does not go back
      for (const n of files.keys()) if (!found.has(n)) deleted.push(n); // §175: files the job removed
    } else throw new Error('Unknown language');
    const checked = JSON.parse(JSON.stringify(result ?? null));
    if (JSON.stringify(checked).length > p.maxOutput) throw new Error('Result limit');
    postMessage({
      ok: true,
      output,
      result: checked,
      files: [...changed].map(([path, b]) => ({ path, bytes: base64(b) })),
      deleted
    });
  } catch (e) {
    postMessage({ ok: false, output, error: String(e.message).slice(0, 300), files: [] });
  }
};
