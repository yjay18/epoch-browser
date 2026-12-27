// Profile-local templates use the same private atomic storage as Notes; built-ins are immutable.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), store = require('./store');
const BUILTINS = [
  { id: 'meeting', title: 'Meeting notes', markdown: '# Meeting notes\n\n{{date}} · {{time}}\n\n## Attendees\n\n\n## Discussion\n\n\n## Actions\n\n- [ ] ' },
  { id: 'checklist', title: 'Checklist', markdown: '# Checklist\n\n{{date}}\n\n- [ ] \n- [ ] \n- [ ] ' }
];
function create(dir, { titleOK, markdownOK, idOK, onRemove = () => {} }) {
  const file = dir && path.join(dir, 'templates.json'); let rows = [];
  const valid = r => r && Object.keys(r).every(k => ['id', 'title', 'markdown'].includes(k)) && idOK(r.id) && titleOK(r.title) && markdownOK(r.markdown);
  const data = file ? store.readJson(file, 24 * 1024 * 1024) : undefined, bad = data !== undefined && (!Array.isArray(data) || data.length > 100 || !data.every(valid) || Buffer.byteLength(JSON.stringify(data)) > 20 * 1024 * 1024 || new Set(data.map(r => r.id)).size !== data.length);
  if (bad) store.setAside(file); else if (data) rows = data; // §457: templates it cannot use never stop Notes from opening
  function write(next) { const serialized = JSON.stringify(next); if (Buffer.byteLength(serialized) > 20 * 1024 * 1024) throw Error('Templates storage is full'); if (file) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); store.savePrivate(file, serialized); } rows = next; }
  return {
    bad, dispose() { rows = []; },
    list() { return structuredClone([...BUILTINS.map(r => ({ ...r, builtin: true })), ...rows]); },
    add(title, markdown) { if (!titleOK(title) || !markdownOK(markdown) || rows.length >= 100) throw Error('Invalid template'); const r = { id: crypto.randomBytes(8).toString('hex'), title: title.trim(), markdown }; write([...rows, r]); return structuredClone(r); },
    rename(id, title) { if (!idOK(id) || !titleOK(title) || !rows.some(r => r.id === id)) throw Error('Invalid template'); write(rows.map(r => r.id === id ? { ...r, title: title.trim() } : r)); },
    remove(id) { const row = rows.find(r => r.id === id); if (!idOK(id) || !row) throw Error('Invalid template'); write(rows.filter(r => r.id !== id)); onRemove(row.markdown); },
    fill(id, now = new Date()) { const r = [...BUILTINS, ...rows].find(r => r.id === id); if (!r) throw Error('Invalid template'); const fill = text => text.replace(/\{\{(date|time)\}\}/g, (_, key) => key === 'date' ? now.toLocaleDateString() : now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })); return { title: fill(r.title), markdown: fill(r.markdown) }; }
  };
}
module.exports = { create };
