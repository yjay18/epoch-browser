// Window-local mention metadata and attachment validation. No reads, storage or network.
'use strict';
const web = t => !!t && !t.internal && !t.isHome && !t.error && !t.tour && /^https?:\/\//i.test(t.url);
const short = s => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 160);
const host = url => { try { return new URL(url).host; } catch { return ''; } };

function snapshot(W, tabs = W?.tabs) {
  if (!tabs) return [];
  const state = tabs.list(), all = tabs.listAll?.().spaces || { [state.space]: state };
  const spaces = state.spaces || [{ name: state.space, label: state.space }];
  const order = [state.space, ...spaces.map(s => s.name).filter(s => s !== state.space)];
  const rows = [], tabRows = [], groupRows = [], spaceRows = [];
  for (const id of order) {
    const s = all[id]; if (!s) continue;
    const name = short(spaces.find(s => s.name === id)?.label || id), groups = s.groups || [], members = s.tabs.filter(web);
    for (const t of members) tabRows.push({ kind: 'tab', id: t.id, section: 'Tabs', space: id, spaceName: name,
      title: short(t.title || host(t.url)), host: host(t.url), url: t.url, favicon: t.favicon || '',
      groupName: short(groups.find(g => g.id === t.group)?.name) });
    for (const g of groups) groupRows.push({ kind: 'group', id: g.id, section: 'Groups', title: short(g.name || 'Group'),
      spaceName: name, color: g.color, count: s.tabs.filter(t => !t.tour && t.group === g.id).length, members: members.filter(t => t.group === g.id) });
    spaceRows.push({ kind: 'space', id, section: 'Spaces', title: name, count: s.tabs.filter(t => !t.tour).length, members });
  }
  const active = state.tabs.find(t => t.id === (state.activeId ?? tabs.activeId?.()));
  const currentId = web(active) ? active.id : active?.internal === 'chat' ? tabs.lastWebTab?.() : null;
  const current = tabRows.find(t => t.id === currentId);
  if (current) rows.push({ ...current, kind: 'page', section: 'This page' });
  rows.push(...tabRows, ...groupRows, ...spaceRows);
  const panel = W && require('./sidebar').ownerPanel(W);
  if (panel) rows.push({ kind: 'panel', id: panel.panelId, section: 'Side panels', title: short(panel.title), host: host(panel.url), ...panel });
  if (W?.profile) for (const d of require('./docs').of(W.profile).list()) rows.push({ kind: 'doc', id: d.id, section: 'Notes', title: short(d.title), url: require('./docs').link(d.id) });
  return rows;
}

function resolve(text, mentions, spans, W, tabs, max) {
  if (mentions === undefined && spans === undefined) return { text, refs: [] };
  const invalid = () => { throw new Error('That attachment is not available here'); };
  if (!Array.isArray(mentions) || mentions.length > max || spans !== undefined && (!Array.isArray(spans) || spans.length !== mentions.length)) invalid();
  const rows = snapshot(W, tabs), refs = [], ids = new Set();
  let end = 0, masked = '';
  for (let i = 0; i < mentions.length; i++) {
    const m = mentions[i], span = spans?.[i];
    if (!m || Object.keys(m).length !== 2 || !['tab', 'group', 'space', 'panel', 'page', 'doc'].includes(m.kind) ||
        !(['tab', 'group', 'page'].includes(m.kind) ? Number.isSafeInteger(m.id) && m.id > 0 : typeof m.id === 'string' && m.id.length > 0 && m.id.length <= 64)) invalid();
    if (spans !== undefined && (!span || Object.keys(span).length !== 2 || !Number.isInteger(span.start) || !Number.isInteger(span.end) ||
        span.start < end || span.end <= span.start + 1 || span.end > text.length || span.end - span.start > 100 ||
        text[span.start] !== '@' || span.start > 0 && !/\s/.test(text[span.start - 1]) ||
        span.end < text.length && !/\s/.test(text[span.end]))) invalid();
    const row = rows.find(r => r.kind === m.kind && r.id === m.id);
    // A page pick retains its tab identity when the owner changes the active page.
    const target = row || (m.kind === 'page' && rows.find(r => r.kind === 'tab' && r.id === m.id));
    if (!target) invalid();
    if (span) { masked += text.slice(end, span.start) + ' '.repeat(span.end - span.start); end = span.end; }
    const add = (t, panel = false) => {
      const key = (t.kind === 'doc' ? 'doc:' : panel ? 'panel:' : 'tab:') + t.id;
      if (refs.length >= max || ids.has(key)) return;
      ids.add(key);
      refs.push({ ref: span ? text.slice(span.start + 1, span.end) : target.title, picked: true, title: t.title, url: t.url,
        ...(t.kind === 'doc' ? { docId: t.id } : panel ? { panel: true, panelId: t.id } : { tabId: t.id, page: m.kind === 'page' }) });
    };
    if (target.members) for (const t of target.members) add(t);
    else add(target, m.kind === 'panel');
  }
  return { text: masked + text.slice(end), refs };
}

function register(ctx) {
  ctx.handle('chat:mentions', (input, meta) => {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length) return { ok: false, error: 'bad-input' };
    return { ok: true, rows: snapshot(meta.W).map(({ members, url, panelId, ...r }) => r) };
  }, 'chat');
}
module.exports = { snapshot, resolve, register };
