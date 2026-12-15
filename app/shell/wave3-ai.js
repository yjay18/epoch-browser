// 70: the AI card (rewrite, ask about this space, video summary) and the bar's Recall rows. Model and page text are
// always text nodes; main keeps the draft and the field, so Accept sends only the card's token.
'use strict';
(() => {
  const pop = $('#aiPopover'), title = $('#aiTitle'), message = $('#aiMessage'), draft = $('#aiDraft'), list = $('#aiList');
  let token = '', mode = '', seq = 0;
  const say = text => { message.textContent = text || ''; };
  const visible = (id, on) => { $(id).hidden = !on; };
  function reset(kind, heading) {
    seq++; token = ''; mode = kind; title.textContent = heading; say(''); draft.textContent = ''; draft.hidden = true; list.replaceChildren();
    visible('#aiPresets', false); visible('#aiCustom', false); visible('#aiActions', false); visible('#aiQuestion', false);
  }
  function openCard() {
    closeShield(); closeMenu(); closeSuggest(); closeList(); closePanel(); closeStartPanel(); closeProfileMenu(); closeTabSearch();
    window.epochApps?.closePhone(); window.epochPhaseA?.closePanelEditor(); window.epochPhaseA?.closeQuick();
    pop.hidden = false; syncOverlay();
  }
  function close() {
    if (pop.hidden) return;
    const was = token, kind = mode; seq++; token = ''; mode = ''; pop.hidden = true; syncOverlay();
    call(kind === 'rewrite' && was ? epoch.writeAi.discard(was) : epoch.writeAi.close());
  }
  /** Text with highlighted ranges, as text nodes and <mark> only. */
  function marked(tag, cls, text, ranges) {
    const box = el(tag, cls); let at = 0;
    for (const r of Array.isArray(ranges) ? ranges : []) {
      const [a, b] = Array.isArray(r) ? r : [];
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < at || b <= a || b > text.length) continue;
      box.append(text.slice(at, a), el('mark', null, text.slice(a, b))); at = b;
    }
    box.append(text.slice(at)); return box;
  }
  const day = at => Number.isFinite(at) ? new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';
  function recallRow(s) {
    if (s.offer) return [el('span', 't recall-offer', s.title)];
    const snippet = typeof s.snippet === 'string' ? s.snippet : '';
    return [marked('span', 't', s.title, s.titleMarks), marked('span', 'u recall-snip', snippet || bare(s.url), snippet ? s.marks : []), el('span', 'u recall-day', day(s.at))];
  }

  // ---- rewrite ----
  const PRESETS = [['grammar', 'Fix grammar'], ['shorter', 'Shorter'], ['friendlier', 'Friendlier'], ['formal', 'More formal']];
  $('#aiPresets').replaceChildren(...PRESETS.map(([id, label]) => { const b = el('button', null, label); b.type = 'button'; b.dataset.preset = id; return b; }),
    Object.assign(el('button', null, 'Translate to…'), { type: 'button', id: 'aiTranslate' }));
  // §202: the draft as a change: removed words struck, new words marked, by words (text nodes only)
  function words(a, b) {
    const x = a.split(/(\s+)/).filter(Boolean), y = b.split(/(\s+)/).filter(Boolean);
    if (x.length * y.length > 2.5e6) return null; // too long to compare: the draft alone
    const L = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = []; let i = 0, j = 0;
    const push = (kind, t) => { const last = out[out.length - 1]; if (last && last.kind === kind) last.text += t; else out.push({ kind, text: t }); };
    while (i < x.length && j < y.length) { if (x[i] === y[j]) { push('same', x[i]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) push('del', x[i++]); else push('ins', y[j++]); }
    while (i < x.length) push('del', x[i++]); while (j < y.length) push('ins', y[j++]);
    return out;
  }
  function showChange(original, next) {
    const parts = original ? words(original, next) : null;
    if (!parts) { draft.textContent = next; return; }
    draft.replaceChildren(...parts.map(p => p.kind === 'same' ? document.createTextNode(p.text) : el(p.kind, null, p.text)));
  }
  async function rewrite(request) {
    if (!token || mode !== 'rewrite') return;
    const n = ++seq; say('Rewriting…'); draft.hidden = true; visible('#aiActions', false);
    const r = await call(epoch.writeAi.rewrite(token, request));
    if (n !== seq) return r;
    if (!r.ok) { say(r.message || errText(r)); return r; }
    say(''); showChange(typeof r.original === 'string' ? r.original : '', r.draft); draft.hidden = false; visible('#aiActions', true); $('#aiAccept').focus();
    return r;
  }
  $('#aiPresets').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'aiTranslate') { const f = $('#aiInstruction'); f.value = 'Translate to '; f.focus(); f.setSelectionRange(f.value.length, f.value.length); return; }
    rewrite({ preset: b.dataset.preset });
  });
  $('#aiCustom').addEventListener('submit', e => { e.preventDefault(); const v = $('#aiInstruction').value.trim(); if (v) rewrite({ instruction: v }); });
  $('#aiAccept').onclick = async () => {
    const was = token; if (!was) return;
    const r = await call(epoch.writeAi.accept(was));
    if (r.ok) { token = ''; mode = ''; pop.hidden = true; syncOverlay(); } else say(r.message || errText(r));
  };
  $('#aiDiscard').onclick = close;
  $('#aiClose').onclick = close;
  epoch.on('write-ai:show', d => {
    if (d?.mode !== 'rewrite') return;
    reset('rewrite', 'Rewrite with AI'); openCard();
    if (typeof d.token !== 'string') { say(typeof d.message === 'string' ? d.message : 'Click into a text field first'); $('#aiClose').focus(); return; }
    token = d.token; $('#aiInstruction').value = '';
    visible('#aiPresets', true); visible('#aiCustom', true);
    $('#aiScope').textContent = (d.selected ? 'Selected text' : 'Whole field') + ' · ' + (Number(d.chars) || 0).toLocaleString() + ' characters'
      + (d.field || d.host ? ' · into ' + [d.field ? '“' + String(d.field).slice(0, 60) + '”' : '', d.host ? String(d.host).slice(0, 80) : ''].filter(Boolean).join(' on ') : ''); // §202
    $('#aiPresets button').focus();
  });

  // ---- ask about this space ----
  async function askSpace(question) {
    reset('space', 'Ask about this space'); openCard();
    $('#aiQuestion').textContent = question; visible('#aiQuestion', true); say('Reading tabs…'); $('#aiClose').focus();
    const n = seq, r = await call(epoch.writeAi.space(question));
    if (n !== seq) return r;
    if (!r.ok) { say(r.message || errText(r)); return r; }
    token = r.token; say(''); draft.replaceChildren(...citedNodes(String(r.answer || ''), r.links)); draft.hidden = false; // §205
    list.replaceChildren(...r.sources.map(s => {
      const b = el('button', 'ai-source'); b.type = 'button';
      b.append(el('span', 'n', '[' + s.n + ']'), el('span', 't', s.title || s.host), el('span', 'u', s.host));
      b.onclick = () => { close(); call(epoch.tabs.activate(s.tabId)); };
      const li = el('li'); li.append(b); return li;
    }));
    return r;
  }

  // ---- summarise video ----
  async function video() {
    reset('video', 'Video summary'); openCard(); say('Reading captions…'); $('#aiClose').focus();
    const n = seq, r = await call(epoch.writeAi.video());
    if (n !== seq) return r;
    if (!r.ok) { say(r.message || errText(r)); return r; }
    token = r.token; say('');
    if (r.title) { $('#aiQuestion').textContent = r.title; visible('#aiQuestion', true); }
    list.replaceChildren(...r.points.map(p => {
      const b = el('button', 'ai-point'); b.type = 'button';
      b.append(el('span', 'n', p.label), el('span', 't', p.text));
      b.onclick = async () => { const x = await call(epoch.writeAi.seek(token, p.t)); if (!x.ok) say(x.message || errText(x)); };
      const li = el('li'); li.append(b); return li;
    }));
    return r;
  }

  pop.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return; // focus stays in the card
    const items = [...pop.querySelectorAll('button, input')].filter(x => !x.closest('[hidden]') && x.offsetParent !== null);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement), next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length;
    e.preventDefault(); items[next].focus();
  });
  window.epochAi = { close, askSpace, video, recallRow, open: () => call(epoch.writeAi.open()), state: () => ({ open: !pop.hidden, mode, token: !!token }) };
})();
