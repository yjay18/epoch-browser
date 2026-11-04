// Shared editor for the Docs page and the chat viewer's lightweight doc host.
'use strict';
window.DotDocs = { mount(root, api, { open = id => api.open(id), removed = () => {} } = {}) {
  const node = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const bar = node('div', 'docs-actions'), title = node('input', 'doc-title'), body = node('article', 'md doc-markdown'), editor = node('textarea', 'doc-editor'), history = node('section', 'doc-history'), status = node('p', 'doc-status');
  title.setAttribute('aria-label', 'Doc title'); title.maxLength = 200;
  editor.setAttribute('aria-label', 'Markdown'); editor.spellcheck = false; status.setAttribute('role', 'status'); history.setAttribute('aria-label', 'Version history');
  bar.hidden = title.hidden = body.hidden = editor.hidden = history.hidden = true; root.classList.add('docs-host'); root.append(bar, title, body, editor, history, status);
  let doc, dirty = false, generation = 0, timer, saving, editing = false, dead = false, ids = new Set();
  const error = r => { status.textContent = r?.message || 'Doc could not be saved'; return false; };
  const action = (text, fn) => { const b = node('button', 'doc-button', text); b.type = 'button'; b.onclick = fn; bar.append(b); return b; };
  const link = (text, url) => { const a = node('a', 'link', text); a.href = url; a.onclick = e => { e.preventDefault(); const id = /^dot:\/\/docs\/([a-f0-9]{16})$/.exec(url)?.[1]; id ? open(id) : api.link(url); }; return a; };
  const render = () => { if (!doc || dead) return; body.replaceChildren(window.DotChatMarkdown.render(doc.markdown, { link, docExists: id => ids.has(id) })); };
  const paint = () => { bar.hidden = title.hidden = false; body.hidden = editing; editor.hidden = !editing; title.value = doc.title; editor.value = doc.markdown; render(); if (root.id === 'docsPage') document.title = doc.title; }; // the chat pane host keeps the chat page's title
  async function flush() {
    clearTimeout(timer);
    if (saving) { const ok = await saving; return ok && dirty ? flush() : ok; }
    if (!dirty || !doc) return true;
    const version = generation, input = { id: doc.id, title: title.value, markdown: editor.value, expected: doc.updatedAt };
    saving = (async () => {
      const r = await api.update(input);
      if (!r.ok) return error(r);
      doc = r.doc;
      if (version === generation) { dirty = false; await api.lock(doc.id, false); status.textContent = ''; render(); }
      return true;
    })();
    const ok = await saving; saving = null;
    if (ok && dirty) return flush();
    return ok;
  }
  const change = () => { if (!doc) return; generation++; dirty = true; api.lock(doc.id, true); clearTimeout(timer); timer = setTimeout(flush, 600); };
  title.oninput = editor.oninput = change; title.onblur = editor.onblur = flush;
  async function mode(value) { if (!await flush()) return; editing = value; editor.hidden = !editing; body.hidden = editing; edit.textContent = editing ? 'Done' : 'Edit'; edit.setAttribute('aria-pressed', String(editing)); if (editing) editor.focus(); }
  const edit = action('Edit', () => mode(!editing)); edit.setAttribute('aria-pressed', 'false');
  action('Copy markdown', async () => { if (await flush()) { const r = await api.copy(doc.id); if (!r.ok) error(r); } });
  const saveAs = action('Save as…', async () => { if (await flush()) { const r = await api.save(doc.id); if (!r.ok) error(r); } });
  action('Version history', async () => {
    if (!await flush()) return; history.hidden = !history.hidden; if (history.hidden) return;
    const r = await api.get(doc.id); if (!r.ok) return error(r); doc = r.doc; const historyAt = doc.updatedAt; history.replaceChildren();
    for (let i = doc.revisions.length - 1; i >= 0; i--) {
      const v = doc.revisions[i], row = node('div', 'doc-version'), label = node('span', '', v.title + ' · ' + new Date(v.at).toLocaleString() + (v.by === 'ai' ? ' · by AI' : ''));
      const restore = node('button', 'doc-button', 'Restore'); restore.type = 'button'; restore.onclick = async () => { if (!await flush()) return; const r = await api.restore(doc.id, i, historyAt); if (!r.ok) return error(r); doc = r.doc; paint(); history.hidden = true; };
      row.append(label, restore); history.append(row);
    }
  });
  const del = action('Delete', async () => {
    if (!await flush()) return;
    const dialog = node('dialog', 'doc-confirm'), question = node('p', '', 'Delete “' + doc.title + '”?'), yes = node('button', 'doc-button', 'Delete'), no = node('button', 'doc-button', 'Cancel');
    yes.type = no.type = 'button'; dialog.append(question, no, yes); root.append(dialog);
    no.onclick = () => dialog.close(); dialog.onclose = () => { dialog.remove(); del.focus(); };
    yes.onclick = async () => { const r = await api.remove(doc.id); if (!r.ok) return error(r); dialog.close(); removed(doc.id); };
    dialog.showModal(); no.focus();
  });
  root.addEventListener('keydown', e => { if (e.target?.closest?.('dialog')) return; if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); flush(); } else if (e.key === 'Escape' && editing) { e.preventDefault(); e.stopPropagation(); mode(false); } });
  const refreshIds = async () => { const r = await api.list(); if (r.ok) { ids = new Set(r.docs.map(d => d.id)); render(); } };
  const off = api.onChange(async ({ id }) => {
    await refreshIds(); if (!doc || id !== doc.id || dirty || saving) return;
    const r = await api.get(id); if (dead || dirty || saving) return;
    if (r.ok) { doc = r.doc; history.hidden = true; paint(); } else { root.replaceChildren(node('p', 'doc-status', 'Doc not found')); }
  });
  refreshIds();
  return {
    async load(id) { const r = await api.get(id); if (!r.ok) return error(r); if (dead) return false; doc = r.doc; saveAs.hidden = r.canSave === false; paint(); return true; },
    flush, mode,
    async dispose() { if (!await flush()) return false; dead = true; clearTimeout(timer); off(); if (doc) await api.lock(doc.id, false); root.remove(); return true; }
  };
} };
if (window.dotDocs && document.getElementById('docsPage')) (async () => {
  const api = window.dotDocs, root = document.getElementById('docsPage'), id = new URL(location.href).searchParams.get('id');
  if (id) { window.docsEditor = window.DotDocs.mount(root, api, { removed: () => api.open() }); await window.docsEditor.load(id); return; }
  const node = (tag, text) => { const e = document.createElement(tag); if (text) e.textContent = text; return e; };
  const header = node('header'), h = node('h1', 'Docs'), add = node('button', 'New doc'), search = node('input'), list = node('div'), status = node('p');
  header.className = 'docs-list-head'; add.className = 'doc-button'; search.type = 'search'; search.placeholder = 'Search docs'; search.setAttribute('aria-label', 'Search docs'); search.maxLength = 200; status.setAttribute('role', 'status');
  root.append(header, search, list, status); header.append(h, add);
  let seq = 0;
  async function render() { const version = ++seq, r = await api.list(search.value); if (version !== seq) return; if (!r.ok) { status.textContent = r.message; return; } list.replaceChildren(); for (const d of r.docs) {
    const row = node('div'), link = node('a', d.title), time = node('time', new Date(d.updatedAt).toLocaleString()), by = node('span', d.by === 'ai' ? 'by AI' : ''); row.className = 'docs-row'; link.href = 'dot://docs/' + d.id; link.onclick = e => { e.preventDefault(); api.open(d.id); }; time.dateTime = new Date(d.updatedAt).toISOString(); const del = node('button', 'Delete'); del.className = 'doc-button'; del.type = 'button'; del.onclick = () => {
      const dialog = node('dialog'), question = node('p', 'Delete “' + d.title + '”?'), yes = node('button', 'Delete'), no = node('button', 'Cancel'); dialog.className = 'doc-confirm'; yes.className = no.className = 'doc-button'; yes.type = no.type = 'button'; dialog.append(question, no, yes); root.append(dialog); no.onclick = () => dialog.close(); dialog.onclose = () => { dialog.remove(); del.focus(); }; yes.onclick = async () => { const r = await api.remove(d.id); if (r.ok) { dialog.close(); render(); } else status.textContent = r.message; }; dialog.showModal(); no.focus();
    }; row.append(link, by, time, del); list.append(row);
  } }
  add.onclick = async () => { const r = await api.create({ title: 'Untitled', markdown: '' }); if (r.ok) api.open(r.doc.id); else status.textContent = r.message; };
  search.oninput = render; api.onChange(render); await render();
})();
