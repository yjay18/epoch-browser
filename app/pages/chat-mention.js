// Composer-only tokens and caret-anchored page picker. Nothing survives the draft.
(function (root) {
  'use strict';
  const SECTIONS = ['This page', 'Tabs', 'Groups', 'Spaces', 'Side panels', 'Notes'];
  const normal = s => String(s || '').normalize('NFKD').toLowerCase();
  function score(query, value) {
    const q = normal(query).trim(), s = normal(value);
    if (!q) return 0;
    const at = s.indexOf(q);
    if (at >= 0) return at === 0 ? 0 : 10 + at;
    let pos = -1, gaps = 0;
    for (const c of q) { const next = s.indexOf(c, pos + 1); if (next < 0) return Infinity; gaps += next - pos - 1; pos = next; }
    return 100 + gaps;
  }
  function filter(rows, query) {
    const rank = r => Math.min(score(query, r.title), score(query, r.host) + 2, score(query, r.groupName) + 20, score(query, r.spaceName) + 30);
    const ranked = rows.map((row, i) => ({ row, i, score: rank(row) })).filter(r => Number.isFinite(r.score));
    // Keep section and space order stable; fuzzy rank only reorders siblings.
    const spaces = [...new Set(rows.filter(r => r.kind === 'tab').map(r => r.space))];
    return ranked.sort((a, b) => SECTIONS.indexOf(a.row.section) - SECTIONS.indexOf(b.row.section) ||
      (a.row.kind === 'tab' && b.row.kind === 'tab' ? spaces.indexOf(a.row.space) - spaces.indexOf(b.row.space) : 0) || a.score - b.score || a.i - b.i).map(r => r.row);
  }
  function tokens() {
    let value = '', entries = [];
    function sync(next) {
      if (next === value) return;
      let start = 0, oldEnd = value.length, newEnd = next.length;
      while (start < oldEnd && start < newEnd && value[start] === next[start]) start++;
      while (oldEnd > start && newEnd > start && value[oldEnd - 1] === next[newEnd - 1]) { oldEnd--; newEnd--; }
      entries = entries.filter(t => {
        if (oldEnd <= t.start) { t.start += newEnd - oldEnd; t.end += newEnd - oldEnd; }
        else if (start < t.end) return false;
        return next.slice(t.start, t.end) === t.text && (!t.start || /\s/.test(next[t.start - 1])) && (!next[t.end] || /\s/.test(next[t.end]));
      });
      value = next;
    }
    return {
      sync,
      reset() { value = ''; entries = []; },
      contains(at) { return entries.some(t => at > t.start && at <= t.end); },
      insert(text, start, end, row) {
        sync(text);
        let name = String(row.title || row.host || row.kind).replace(/[\s@\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 64);
        if (['group', 'space'].includes(row.kind) && !name.toLowerCase().endsWith(' ' + row.kind)) name += ' ' + row.kind;
        const token = '@' + name, next = text.slice(0, start) + token + ' ' + text.slice(end);
        sync(next); entries.push({ start, end: start + token.length, text: token, kind: row.kind, id: row.id });
        entries.sort((a, b) => a.start - b.start);
        return { text: next, caret: start + token.length + 1 };
      },
      payload(text, trim = false) {
        sync(text);
        const offset = trim ? text.length - text.trimStart().length : 0;
        return { mentions: entries.map(t => ({ kind: t.kind, id: t.id })), mentionSpans: entries.map(t => ({ start: t.start - offset, end: t.end - offset })) };
      }
    };
  }
  function mount({ input, api, changed, enabled }) {
    let map = tokens();
    const menu = document.createElement('div');
    menu.id = 'mentionPicker'; menu.className = 'mention-picker'; menu.hidden = true;
    menu.setAttribute('role', 'listbox'); menu.setAttribute('aria-label', 'Attach'); document.body.append(menu);
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-haspopup', 'listbox');
    input.setAttribute('aria-controls', menu.id); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-expanded', 'false');
    let rows = [], shown = [], selected = 0, trigger = null, generation = 0, dismissed = '', loading = false;
    function close() { generation++; loading = false; menu.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); trigger = null; }
    function anchor() {
      const rect = input.getBoundingClientRect(), css = getComputedStyle(input), mirror = document.createElement('div');
      for (const k of ['font', 'lineHeight', 'letterSpacing', 'padding', 'border', 'boxSizing', 'wordSpacing', 'tabSize']) mirror.style[k] = css[k];
      Object.assign(mirror.style, { position: 'fixed', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', width: rect.width + 'px', left: rect.left + 'px', top: rect.top + 'px' });
      mirror.textContent = input.value.slice(0, trigger.start);
      const mark = document.createElement('span'); mark.textContent = '@'; mirror.append(mark); document.body.append(mirror);
      const caret = mark.getBoundingClientRect(); mirror.remove();
      const x = Math.max(8, Math.min(caret.left - input.scrollLeft, innerWidth - menu.offsetWidth - 8));
      const y = caret.bottom - input.scrollTop + 4, below = innerHeight - y - 8;
      const down = below >= Math.min(menu.scrollHeight, 160);
      menu.style.maxHeight = Math.max(40, Math.min(8 * 40 + 6 * 26 + 8, down ? below : caret.top - input.scrollTop - 12)) + 'px';
      const options = [...menu.querySelectorAll('[role="option"]')], first = options.findIndex(o => o.offsetTop + o.offsetHeight > menu.scrollTop);
      const ninth = options[Math.max(0, first) + 8];
      if (ninth) menu.style.maxHeight = Math.min(parseFloat(menu.style.maxHeight), ninth.offsetTop - menu.scrollTop + 1) + 'px';
      menu.style.left = x + 'px'; menu.style.top = (down ? y : Math.max(8, caret.top - input.scrollTop - menu.offsetHeight - 4)) + 'px';
      menu.style.transformOrigin = Math.max(0, caret.left - x) + 'px ' + (down ? 'top' : 'bottom');
    }
    function highlight() {
      const options = menu.querySelectorAll('[role="option"]');
      options.forEach((o, i) => o.setAttribute('aria-selected', String(i === selected)));
      if (options[selected]) { input.setAttribute('aria-activedescendant', options[selected].id); options[selected].scrollIntoView({ block: 'nearest' }); }
      else input.removeAttribute('aria-activedescendant');
    }
    function pick(index = selected) {
      if (!trigger || !shown[index]) return;
      const next = map.insert(input.value, trigger.start, input.selectionStart, shown[index]);
      input.value = next.text; input.setSelectionRange(next.caret, next.caret); close(); input.focus(); changed();
    }
    function render(first = false) {
      if (!trigger) return;
      shown = filter(rows, trigger.query); selected = 0;
      const nodes = []; let heading = '', space = '';
      const label = (text, cls) => { const n = document.createElement('div'); n.className = cls; n.textContent = text; n.setAttribute('role', 'presentation'); nodes.push(n); };
      shown.forEach((r, i) => {
        if (r.section !== heading) { heading = r.section; label(heading, 'mention-heading'); space = ''; }
        if (r.kind === 'tab' && r.space !== space) { space = r.space; label(r.spaceName, 'mention-space'); }
        const row = document.createElement('button'); row.type = 'button'; row.className = 'mention-row'; row.id = 'mention-option-' + i; row.tabIndex = -1;
        row.setAttribute('role', 'option'); row.dataset.kind = r.kind; row.dataset.id = r.id;
        const icon = document.createElement('span'); icon.className = 'mention-icon'; icon.setAttribute('aria-hidden', 'true');
        if (/^data:image\/(?:png|jpeg|webp|gif|x-icon|svg\+xml)[;,]/i.test(r.favicon || '')) { const img = document.createElement('img'); img.src = r.favicon; img.alt = ''; icon.append(img); }
        else { icon.classList.add('mention-dots'); if (r.kind === 'group' && /^#[\da-f]{6}$/i.test(r.color || '')) icon.style.color = r.color; }
        const name = document.createElement('span'); name.className = 'mention-name'; name.textContent = r.title;
        const value = document.createElement('span'); value.className = 'mention-value'; value.textContent = r.count === undefined ? r.host || '' : r.count + (r.count === 1 ? ' tab' : ' tabs');
        row.append(icon, name, value); row.addEventListener('mousedown', e => e.preventDefault()); row.addEventListener('click', () => pick(i));
        row.addEventListener('mousemove', () => { selected = i; highlight(); }); nodes.push(row);
      });
      menu.replaceChildren(...nodes); menu.hidden = !shown.length;
      input.setAttribute('aria-expanded', String(!menu.hidden));
      if (!menu.hidden) {
        anchor();
        const options = menu.querySelectorAll('[role="option"]');
        highlight(); if (first) root.EpochPageMotion?.rows({ children: options }, false);
      }
    }
    async function update() {
      if (enabled && !enabled()) return close();
      map.sync(input.value);
      if (input.selectionStart !== input.selectionEnd || map.contains(input.selectionStart)) return close();
      const before = input.value.slice(0, input.selectionStart), match = /(?:^|\s)@([^\n@]*)$/.exec(before);
      if (!match || match[1].length > 80 || dismissed === before) return close();
      const start = before.length - match[1].length - 1, first = !trigger;
      if (map.contains(start + 1)) return close();
      trigger = { start, query: match[1] };
      if (first && !loading) {
        const version = ++generation; loading = true;
        try { const result = await api.mentions(); if (version !== generation) return; rows = result.ok ? result.rows : []; }
        catch { rows = []; }
        if (version !== generation) return;
        loading = false; render(true);
      } else render();
    }
    // Let the composer's input handler resize before measuring the caret.
    input.addEventListener('input', async e => { dismissed = ''; if (e.isComposing) close(); else { await Promise.resolve(); await update(); } });
    input.addEventListener('compositionend', update); input.addEventListener('click', update);
    input.addEventListener('keyup', e => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) update(); });
    input.addEventListener('keydown', e => {
      if (e.isComposing || menu.hidden) return;
      if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.key === 'Escape') { dismissed = input.value.slice(0, input.selectionStart); close(); }
      else if (e.key === 'Enter' || e.key === 'Tab') pick();
      else { selected = (selected + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length; highlight(); }
    }, true);
    input.addEventListener('blur', close);
    document.addEventListener('mousedown', e => { if (e.target !== input && !menu.contains(e.target)) close(); });
    input.addEventListener('scroll', () => { if (!menu.hidden) anchor(); });
    menu.addEventListener('scroll', () => { if (!menu.hidden) anchor(); });
    root.addEventListener('resize', close);
    return {
      payload: trim => map.payload(input.value, trim),
      // Only this renderer can put these draft tokens back. No tab handles go on disk.
      take() { map.sync(input.value); const old = map; map = tokens(); close(); return old; },
      reset(saved) { map = saved || tokens(); dismissed = ''; close(); }, close, update
    };
  }
  const api = { filter, score, tokens, mount };
  if (typeof module !== 'undefined') module.exports = api;
  else root.EpochChatMention = api;
})(typeof window === 'undefined' ? globalThis : window);
