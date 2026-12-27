// Calm AI settings over the existing secure key forms and profile settings.
'use strict';
(async () => {
  const api = window.epochInternal, input = document.getElementById('aiFeatures');
  const error = document.getElementById('aiFeaturesError');
  let confirmed;
  const apply = value => {
    confirmed = value.enabled;
    input.checked = confirmed;
    error.hidden = true;
    const v = confirmed ? 'on' : 'off';
    if (document.documentElement.dataset.epochAi !== v) document.documentElement.dataset.epochAi = v;
  };
  input.disabled = true;
  input.onchange = async () => {
    const focused = document.activeElement === input;
    input.disabled = true;
    const r = await api.settings.set('aiFeatures', { enabled: input.checked }).catch(() => null);
    if (r?.ok) apply(r.value);
    else {
      input.checked = confirmed;
      error.textContent = r?.message || 'Couldn’t change AI features';
      error.hidden = false;
    }
    input.disabled = false;
    if (focused && document.activeElement === document.body) input.focus({ preventScroll: true });
  };
  api.on('settings:changed', ({ key, value }) => { if (key === 'aiFeatures') apply(value); });
  const r = await api.settings.get().catch(() => null);
  if (r?.ok && confirmed === undefined) apply(r.settings.aiFeatures);
  input.disabled = confirmed === undefined;
  if (input.disabled) { error.textContent = 'Couldn’t read AI settings'; error.hidden = false; }
})();
window.EpochAISettings = (() => {
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const button = (text, fn, cls = 'btn quiet small') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
  let env, dashboard = 'chat', listVersion = 0, popup;
  const eligible = p => p.keySet || p.needsKey === false;
  const free = m => m.free || (env.S.settings.ai.mode === 'free' && m.freeEligible);
  const choices = p => p.models.filter(m => env.S.settings.ai.mode === 'paid' || m.freeEligible);
  const price = n => n == null ? '?' : '$' + n.toFixed(n > 0 && n < 0.01 ? 4 : 2);
  const pick = (p, m) => ({ provider: p.kind === 'anthropic' ? 'anthropic' : 'openai-compatible', baseUrl: p.kind === 'anthropic' ? '' : p.baseUrl, model: m.id });
  const age = at => !at ? 'Not refreshed' : Date.now() - at < 60000 ? 'Updated just now' : Date.now() - at < 3600000
    ? `Updated ${Math.floor((Date.now() - at) / 60000)} min ago` : `Updated ${new Date(at).toLocaleDateString()}`;
  const summary = p => `${p.models.length} model${p.models.length === 1 ? '' : 's'} · ${p.models.filter(free).length} free`;
  function close() { if (popup) { const menu = popup; popup = null; menu._trigger.setAttribute('aria-expanded', 'false'); menu.inert = true; menu.hidePopover(); setTimeout(() => menu.remove(), window.EpochPageMotion?.time('--t-quick') || 0); } }
  function disclosure(node) {
    node.addEventListener('keydown', e => {
      if (e.key === 'Escape' && node.open) { e.preventDefault(); e.stopPropagation(); node.open = false; node.querySelector('summary').focus(); }
    });
    return node;
  }
  // A role can inherit a model. Keep the saved choice separate from the
  // request route, which can fall back when a key disappears or mode changes.
  function showAgent() {
    const { S } = env, route = S.agentDefault;
    const job = $('aiDefaults').querySelector('[data-job=agent]');
    if (!job || route === undefined) return;
    const source = job.querySelector('.ai-source'), button = job.querySelector('.ai-pick');
    const custom = S.settings.agentModel?.preset ? S.settings.agentModel : null;
    const chat = S.settings.ai;
    const wanted = custom || { preset: env.presetIdOf(chat), model: chat.model };
    const same = route && (route.preset === wanted.preset ||
      (!custom && route.preset === 'local' && wanted.preset === 'custom'));
    const exact = same && route.model === wanted.model;
    const preset = route && S.presets.find(p => p.id === route.preset);
    const provider = preset?.label || (route?.preset === 'local' ? 'Local' : 'Custom');
    const info = route ? provider + ' · ' + route.model : 'No model available';
    const saved = custom && !exact ? 'Saved · ' + (S.presets.find(p => p.id === custom.preset)?.label || custom.preset) + ' · ' + custom.model : '';
    if (custom) button.querySelector('span').textContent = saved || custom.model;
    source.textContent = !route ? info : !exact ? 'Using ' + info : custom ? provider : info;
    source.title = info;
    source.classList.toggle('fallback', !exact);
    button.title = saved ? saved + ' · ' + source.textContent : info;
    button.setAttribute('aria-description', button.textContent + ' · ' + source.textContent);
  }
  const priceText = n => !Number.isFinite(n) ? '?' : n > 0 && n < 0.0001 ? '< $0.0001' : price(n);
  function optionRate(m) {
    if (!m) return '';
    if (free(m)) return 'Free';
    if (!Number.isFinite(m.inPrice) && !Number.isFinite(m.outPrice)) return 'Rate unknown';
    return (m.est ? '≈ ' : '') + priceText(m.inPrice) + ' / ' + priceText(m.outPrice);
  }
  function dropdown(label, value, groups, save, provider) {
    const options = groups.flatMap(g => g.items);
    const selected = options.find(item => item.text === value && (!provider || provider === item.p?.id));
    const row = el('div', 'ai-default'), text = el('div', 'ai-role'), source = el('span', 'ai-source', selected?.p?.label);
    const trigger = button(null, open, 'btn ai-pick');
    trigger.append(el('span', '', selected?.text || 'Choose a model'));
    trigger.title = selected?.p ? selected.p.label + ' · ' + selected.text : trigger.textContent;
    trigger.setAttribute('aria-label', label); trigger.setAttribute('aria-description', trigger.title);
    trigger.setAttribute('aria-haspopup', 'listbox'); trigger.setAttribute('aria-expanded', 'false');
    text.append(el('span', 'label', label), source);
    trigger.hidden = !options.length;
    row.append(text, trigger);
    const available = () => document.documentElement.dataset.epochAi !== 'off' &&
      env.S.loadedMode === env.S.settings.ai.mode && trigger.isConnected &&
      !trigger.closest('[hidden],[inert],details:not([open])');
    function open() {
      if (!available()) return;
      if (popup?._trigger === trigger) { close(); trigger.focus(); return; }
      close();
      const menu = el('div', 'ai-pick-menu'); menu.popover = 'auto';
      menu._trigger = trigger; popup = menu;
      const list = el('div', 'ai-pick-list'), entries = [];
      list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', label);
      const filter = el('input', 'field ai-filter'), empty = el('div', 'ai-pick-empty sub', 'No matching models');
      empty.setAttribute('role', 'status'); empty.hidden = true;
      filter.type = 'search'; filter.placeholder = 'Search models and providers';
      filter.setAttribute('aria-label', 'Search ' + label + ' models');
      if (options.length > 8) menu.append(filter);
      menu.append(list, empty);
      for (const group of groups) {
        if (!group.items.length) continue;
        const box = el('div', 'ai-pick-group'); box.setAttribute('role', 'group'); box.setAttribute('aria-label', group.label);
        const heading = el('div', 'sub', group.label);
        if (group.items.some(item => item.m && !free(item.m))) heading.append(el('span', '', 'In / out per 1M tokens'));
        box.append(heading);
        for (const item of group.items) {
          const b = button(null, () => {
            if (popup !== menu || !menu.matches(':popover-open') || !available() || b.hidden) return;
            close(); trigger.focus({ preventScroll: true });
            save(item);
          }, 'ai-option');
          b.append(el('span', '', item.text));
          const rate = optionRate(item.m);
          if (rate) b.dataset.rate = rate;
          b.title = [group.label, item.text, rate && (rate.includes('/') ? rate + ' in / out per 1M tokens' : rate)].filter(Boolean).join(' · ');
          b.setAttribute('aria-label', b.title);
          b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(item === selected));
          box.append(b);
          entries.push({ b, text: [group.label, item.p?.id, item.text].join(' ').toLowerCase() });
        }
        list.append(box);
      }
      const visible = () => entries.filter(item => !item.b.hidden).map(item => item.b);
      filter.oninput = () => {
        const words = filter.value.trim().toLowerCase().split(/\s+/);
        for (const item of entries) item.b.hidden = !words.every(word => item.text.includes(word));
        for (const box of list.children) box.hidden = !box.querySelector('[role=option]:not([hidden])');
        empty.hidden = !!visible().length;
        list.scrollTop = 0;
      };
      document.body.append(menu);
      const r = trigger.getBoundingClientRect(), width = Math.min(484, window.innerWidth - 24);
      menu._top = r.top;
      menu.style.width = width + 'px'; menu.style.left = Math.max(12, Math.min(r.right - width, window.innerWidth - width - 12)) + 'px';
      const below = window.innerHeight - r.bottom, above = r.top;
      menu.style.maxHeight = Math.max(100, Math.min(380, Math.max(below, above) - 20)) + 'px';
      if (below >= above) { menu.style.top = r.bottom + 5 + 'px'; menu.style.transformOrigin = 'right top'; }
      else { menu.style.bottom = window.innerHeight - r.top + 5 + 'px'; menu.style.transformOrigin = 'right bottom'; }
      trigger.setAttribute('aria-expanded', 'true');
      menu.addEventListener('toggle', e => {
        if (e.newState !== 'closed') return;
        if (popup === menu) popup = null;
        if (popup?._trigger !== trigger) trigger.setAttribute('aria-expanded', 'false');
        setTimeout(() => menu.remove(), window.EpochPageMotion?.time('--t-quick') || 0);
      });
      menu.addEventListener('keydown', e => {
        if (e.isComposing || e.keyCode === 229) return;
        const items = visible(), index = items.indexOf(document.activeElement);
        if (e.key === 'Escape') {
          e.preventDefault(); e.stopPropagation(); close(); trigger.focus({ preventScroll: true });
        } else if (e.key === 'Enter' && e.target === filter) {
          e.preventDefault();
          if (filter.value.trim() && items.length === 1) items[0].click();
          else items[0]?.focus();
        } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
          if (e.target === filter && (e.key === 'Home' || e.key === 'End')) return;
          e.preventDefault();
          if (!items.length) return;
          if (index === 0 && e.key === 'ArrowUp' && filter.isConnected) { filter.focus(); return; }
          const at = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
            : e.key === 'ArrowUp' && index < 0 ? items.length - 1 : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          items[at].focus();
        } else if (e.key === 'Tab') {
          close(); trigger.focus({ preventScroll: true });
        }
      });
      menu.showPopover();
      const active = list.querySelector('[aria-selected=true]') || entries[0]?.b;
      if (filter.isConnected) {
        // Filtering a list above its button must not move the search field.
        if (above > below) menu.style.height = menu.offsetHeight + 'px';
        filter.focus({ preventScroll: true });
        active?.scrollIntoView({ block: 'nearest', container: 'nearest' });
      } else active?.focus();
    }
    trigger.onkeydown = e => { if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); open(); } };
    return row;
  }
  async function saveAI(item) {
    const r = await env.call(env.api.settings.set('ai', { ...pick(item.p, item.m), mode: env.S.settings.ai.mode }));
    if (!r.ok) env.fail('ai', r); else { env.S.settings.ai = r.value; env.renderAi(); }
  }
  let savedCaps;
  const capKeys = ['task', 'month', 'browser'];
  function showCaps(caps) {
    savedCaps = capKeys.every(k => Number.isFinite(caps?.[k]) && caps[k] >= 0) ? caps : null;
    const text = $('aiSetupLimits');
    if (!text) return;
    text.hidden = !savedCaps;
    if (!savedCaps) { text.replaceChildren(); return; }
    const labels = { task:'Per agent task', month:'Monthly per provider', browser:'Monthly total' };
    text.replaceChildren(...capKeys.map(k => {
      const item = el('div');
      item.append(el('dt', '', labels[k]),el('dd', '', savedCaps[k] === 0 ? 'No limit' : '$' + savedCaps[k].toFixed(2)));
      return item;
    }));
  }
  // Only for a profile with a usable key but no cloud model it can use in Free mode.
  // Keep the existing Settings writer as the only way to activate a paid default.
  function setup() {
    const root = $('aiSetup'), { S, api, call } = env;
    const connected = S.presets.filter(p => p.keySet && !p.rejected && p.models.length);
    const candidates = connected.filter(p => p.at && !p.models.some(m => m.freeEligible));
    const show = S.settings.ai.mode === 'free' && candidates.length && !connected.some(p => p.models.some(m => m.freeEligible));
    const previous = root.querySelector('select')?.value;
    root.replaceChildren(); root.hidden = !show;
    if (!show) return;
    const label = el('label', 'label', 'Paid Chat model'), select = el('select', 'field mono');
    label.htmlFor = select.id = 'aiSetupModel';
    const models = new Map(), rate = el('output', 'mono'), warning = el('output', 'status');
    rate.id = 'aiSetupRate'; rate.setAttribute('for', select.id);
    select.setAttribute('aria-describedby', rate.id);
    const caps = el('a', 'sub', 'Spending limits'); caps.href = '#spending';
    const limits = el('dl'); limits.id = 'aiSetupLimits'; limits.setAttribute('aria-label','Saved spending limits');
    const stamp = (p, m) => JSON.stringify([p.id, p.baseUrl, p.addedAt, m.id, m.inPrice, m.outPrice, m.priceSource, m.freeEligible]);
    for (const p of candidates) for (const m of p.models) {
      const key = p.id + ':' + m.id, option = el('option', '', p.label + ' · ' + m.id);
      option.value = key; select.append(option); models.set(key, { p, m });
    }
    if (models.has(previous)) select.value = previous;
    const showRate = () => {
      if (!models.has(select.value)) { rate.textContent = ''; return; }
      const { m } = models.get(select.value);
      rate.textContent = (m.est ? 'Estimated · ' : '') + priceText(m.inPrice) + ' in / ' + priceText(m.outPrice) + ' out per 1M tokens';
      warning.hidden = true;
    };
    select.onchange = showRate; showRate();
    const activate = button('Use paid models', async () => {
      if (activate.disabled || !root.contains(select) || !models.has(select.value) || document.documentElement.dataset.epochAi === 'off') return;
      const { p, m } = models.get(select.value), shownCaps = savedCaps;
      select.disabled = activate.disabled = true;
      try {
        // A second window can replace the key, change the rate or turn AI off while this sheet is open.
        const fresh = await call(api.ai.providers(true));
        if (!root.contains(select) || document.documentElement.dataset.epochAi === 'off') return;
        const current = fresh.presets?.find(x => x.id === p.id), model = current?.models.find(x => x.id === m.id);
        if (!fresh.ok || fresh.mode !== 'free' || !current?.keySet || current.rejected || !model || stamp(current, model) !== stamp(p, m)) {
          await env.loadProviders();
          env.say('ai', 'The key or model changed. Check the current selection.', 'err');
          return;
        }
        const latest = await call(api.usage.caps());
        if (!root.contains(select) || document.documentElement.dataset.epochAi === 'off') return;
        if (!latest.ok || !latest.caps) {
          warning.textContent = 'Could not check the spending limits. Try again.'; warning.hidden = false; return;
        }
        if (!shownCaps || capKeys.some(k => latest.caps[k] !== shownCaps[k])) {
          showCaps(latest.caps);
          warning.textContent = 'Spending limits changed. Review them before continuing.'; warning.hidden = false; return;
        }
        const result = await call(api.settings.set('ai', { ...pick(p, m), mode: 'paid' }));
        if (!result.ok) {
          warning.textContent = 'Could not save this model'; warning.hidden = false;
          return;
        }
        S.settings.ai = result.value;
        await env.loadProviders();
        env.say('ai', '✓ ' + p.label + ' · ' + m.id);
        $('aiDefaults').querySelector('.ai-pick')?.focus({ preventScroll: true });
      } finally { select.disabled = activate.disabled = false; }
    }, 'btn lead');
    activate.id = 'aiSetupUse'; activate.setAttribute('aria-describedby', rate.id + ' ' + limits.id);
    const controls = el('div', 'ai-setup-controls'), actions = el('div', 'ai-setup-actions');
    controls.append(label, select, rate); actions.append(activate, caps);
    root.append(controls, actions, limits, warning);
    showCaps(savedCaps);
  }
  function defaults() {
    const root = $('aiDefaults'), wasOpen = $('aiOtherDefaults')?.open;
    const focused = popup?.contains(document.activeElement) ? popup._trigger : document.activeElement;
    const role = focused?.closest('.ai-job')?.dataset.job, level = focused?.dataset.reasoning;
    const inSummary = focused?.matches('#aiOtherDefaults > summary');
    close();
    const { S } = env, ai = S.settings.ai, cur = env.presetIdOf(ai), selected = S.presets.find(p => p.id === cur);
    // A cached price alone cannot tell us whether a local server is available.
    const groups = S.presets.filter(p => !p.rejected && (p.keySet || (p.needsKey === false && p.at)))
      .map(p => ({ id: p.id, label: p.label, items: choices(p).map(m => ({ text: m.id, p, m })) }));
    // Keep the first setup focused on connecting, including a keyless server after Refresh.
    const available = groups.some(g => g.items.length);
    $('aiDefaultsLabel').hidden = $('aiDefaults').hidden = !available && cur !== 'custom';
    const translationGroups = groups.filter(g => g.id === cur);
    // the same rule as chat-store textSelection (§457): another provider's model is not used here
    const t = S.settings.translation, haiku = 'claude-haiku-5-5', has = id => !!translationGroups[0]?.items.some(i => i.text === id);
    const translated = (t.preset ? t.preset === cur && (ai.mode === 'paid' || has(t.model)) : t.model !== haiku && has(t.model)) ? t.model
      : selected?.kind === 'anthropic' || (/(?:^|\/)claude-/.test(ai.model) && has(haiku)) ? haiku : ai.model;
    const dashGroups = [{ label: 'Automatic', items: [{ text: 'Chat model', value: 'chat' }, { text: 'Cheapest model', value: 'cheap' }] }, ...groups];
    const rows = [
      dropdown('Chat', ai.model, groups, saveAI, cur),
      dropdown('Agent (/do)', S.settings.agentModel?.model || 'Chat model', [{ label: 'Automatic', items: [{ text: 'Chat model', value: 'chat' }] }, ...groups], async item => { // §219
        const r = await env.call(env.api.settings.set('agentModel', item.value === 'chat' ? { preset: '', model: '' } : { preset: item.p.id, model: item.m.id }));
        if (!r.ok) env.fail('ai', r); else { S.settings.agentModel = r.value; defaults(); }
      }, S.settings.agentModel?.preset),
      dropdown('Translate and writing help', translated, translationGroups, async item => {
        const r = await env.call(env.api.settings.set('translation', { preset: item.p.id, model: item.m.id }));
        if (!r.ok) env.fail('ai', r); else { S.settings.translation = r.value; defaults(); }
      }),
      dropdown('Dashboards and routines', dashboard === 'chat' ? 'Chat model' : dashboard === 'cheap' ? 'Cheapest model' : dashboard.slice(dashboard.indexOf(':') + 1), dashGroups, async item => {
        const model = item.value || item.p.id + ':' + item.m.id;
        const r = await env.call(env.api.dashboards.configure({ model }));
        if (!r.ok) env.fail('ai', r); else { ++listVersion; dashboard = model; defaults(); }
      }, dashboard.includes(':') ? dashboard.slice(0, dashboard.indexOf(':')) : null)
    ];
    const jobs = rows.map((row, i) => {
      const job = ['chat', 'agent', 'translation', 'dashboard'][i], box = el('div', 'ai-job');
      box.dataset.job = job;
      const control = window.EpochReasoning.control(S.settings.reasoning?.[job] || 'auto', async level => {
        const r = await env.call(env.api.settings.set('reasoning', { ...S.settings.reasoning, [job]: level }));
        if (!r.ok) env.fail('ai', r); else S.settings.reasoning = r.value;
        return r;
      }, ['Chat', 'Agent', 'Translate and writing', 'Dashboards and routines'][i] + ' reasoning');
      box.hidden = row.querySelector('.ai-pick').hidden;
      box.append(row, control);
      return box;
    });
    const more = disclosure(el('details')), summary = el('summary', '',
      jobs[2].hidden ? 'Dashboards and routines' : 'Translation and dashboards');
    more.id = 'aiOtherDefaults'; more.open = !!wasOpen;
    more.append(summary, jobs[2], jobs[3]);
    root.replaceChildren(jobs[0], jobs[1], more);
    showAgent();
    // Restore only the control that owned focus when the update arrived.
    // An earlier save must never move focus out of another editor.
    const owner = jobs.find(job => job.dataset.job === role);
    const target = inSummary || owner?.hidden ? summary :
      owner?.querySelector(level ? `[data-reasoning="${CSS.escape(level)}"]` : '.ai-pick');
    if (!root.hidden) target?.focus({ preventScroll: true });
    $('aiPaid').checked = ai.mode === 'paid';
  }
  function modelList(p) {
    const root = disclosure(el('details', 'ai-models')), head = el('summary', null, 'Models'), list = el('ul', 'models ai-model-list'), input = el('input', 'field');
    root.dataset.provider = p.id; root.open = env.S.open.has(p.id);
    root.addEventListener('toggle', () => { if (root.open) env.S.open.add(p.id); else env.S.open.delete(p.id); });
    input.type = 'search'; input.placeholder = 'Search models'; input.setAttribute('aria-label', `Search ${p.label} models`);
    const reset = button("Reset to Epoch's picks", async () => {
      const r = await env.call(env.api.ai.resetRecommended(p.id)); if (!r.ok) env.fail('prov', r); else { await env.loadProviders(); document.querySelector(`[data-reset="${p.id}"]`)?.focus(); }
    }); reset.dataset.reset = p.id;
    const draw = () => {
      const query = input.value.trim().toLowerCase();
      const models = p.models.filter(m => m.id.toLowerCase().includes(query)).sort((a, b) => p.rec.has(b.id) - p.rec.has(a.id));
      list.replaceChildren(...models.map(m => {
        const row = el('li', 'model ai-model'), star = button('', async () => {
          star.disabled = true;
          const r = await env.call(env.api.ai.recommended(p.id, m.id, !p.rec.has(m.id))); star.disabled = false;
          if (!r.ok) return env.fail('prov', r);
          p.rec = new Set(r.recommended); draw(); list.querySelector(`[data-model="${CSS.escape(m.id)}"]`)?.focus(); defaults();
        }, 'btn quiet small ai-star');
        star.dataset.model = m.id; star.setAttribute('aria-label', `Favourite ${m.id}`); star.setAttribute('aria-pressed', String(p.rec.has(m.id)));
        const icon = el('span'); icon.innerHTML = window.epochPanelPresets.symbol('ai-recommended'); star.append(icon);
        const cost = el('span', 'price mono', free(m) ? 'Free' : `${price(m.inPrice)} / ${price(m.outPrice)}${m.est ? ' est.' : ''}`);
        if (free(m)) cost.className = 'badge free';
        row.append(star, el('span', 'mid mono', m.id), cost);
        const advanced = disclosure(el('details', 'ai-price-edit')); advanced.append(el('summary', 'sub', 'Edit price'));
        advanced.addEventListener('toggle', () => { if (advanced.open && !advanced.querySelector('form')) env.openOverride(p, m, advanced); });
        row.append(advanced); return row;
      }));
      if (!models.length) list.append(el('li', 'sub', p.models.length ? 'No matching models' : 'No models'));
    };
    input.oninput = draw;
    list.onkeydown = e => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || !e.target.classList.contains('ai-star')) return;
      const items = [...list.querySelectorAll('.ai-star')], i = items.indexOf(e.target);
      e.preventDefault(); items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    draw(); root.append(head, input, list, reset); return root;
  }
  function card(p) {
    const { S } = env, li = el('li', 'ai-provider'), heading = el('div', 'ai-provider-head'), name = el('div'), status = el('span', p.needsKey === false ? 'state on' : 'state', p.needsKey === false ? 'No key needed' : '');
    li.dataset.provider = p.id;
    name.append(el('strong', null, p.label), status); S.chips.set(p.id, { p, chip: status }); heading.append(name);
    const actions = el('div', 'actions'), editor = disclosure(el('details', 'ai-key-editor'));
    if (p.needsKey !== false) {
      const keyButton = el('summary', 'btn quiet small', p.keySet ? 'Replace key' : 'Add key'); editor.append(keyButton);
      keyButton.setAttribute('aria-label', keyButton.textContent + ' for ' + p.label);
      editor.addEventListener('toggle', () => {
        if (editor.open) for (const other of document.querySelectorAll('.ai-key-editor[open]')) {
          if (other !== editor) other.open = false;
        }
        if (editor.open && !editor.querySelector('form')) { const body = el('div', 'pbody'); editor.append(body); env.fillProvider(p, body); env.loadKeyStates(); }
        if (editor.open) editor.querySelector('input[type=password]')?.focus({ preventScroll:true });
        if (!editor.open) editor.querySelectorAll('input[type=password]').forEach(i => { i.value = ''; });
      }); actions.append(editor);
      if (p.keySet) actions.append(button('Remove key', async () => { await env.clearKey(p); document.querySelector(`.ai-provider[data-provider="${p.id}"] .ai-key-editor>summary`)?.focus(); }));
    }
    const refresh = button('Refresh models', async () => {
      refresh.disabled = true; refresh.textContent = 'Refreshing…';
      const r = await env.call(env.api.ai.refreshModels(p.id)); refresh.disabled = false; refresh.textContent = 'Refresh models';
      if (!r.ok) return env.fail('prov', r);
      if (r.lookup && !r.lookup.ok) env.say('prov', 'Models updated · some prices are estimated', 'note');
      S.open.add(p.id); await env.loadProviders(); document.querySelector(`[data-refresh="${p.id}"]`)?.focus();
    }, 'btn small'); refresh.dataset.refresh = p.id; if (eligible(p)) actions.append(refresh);
    heading.append(actions); li.append(heading);
    if (eligible(p)) {
      li.append(el('p', 'sub ai-catalog-status', `${age(p.at)} · ${summary(p)}`), modelList(p));
    } else {
      // An unconnected provider needs just one action. Keep any published model list accessible.
      status.hidden = true;
      if (p.models.length) {
        const catalog = modelList(p);
        catalog.querySelector('summary').textContent = summary(p);
        li.append(catalog);
      }
    }
    return li;
  }
  function providers(e) {
    env = e; const { S } = e; S.chips.clear(); S.dates.clear(); S.scopes.clear();
    setup();
    const keyed = S.presets.filter(eligible), rest = S.presets.filter(p => !eligible(p));
    $('provList').replaceChildren(...keyed.map(card)); $('aiAddList').replaceChildren(...rest.map(card));
    $('aiAddProvider').hidden = !rest.length;
    $('aiCustomKey').replaceChildren();
    if (e.presetIdOf(S.settings.ai) === 'custom' && S.settings.ai.baseUrl) {
      const p = e.customPreset(), body = el('div', 'pbody'), status = el('span', 'state');
      S.chips.set(p.id, { p, chip: status }); $('aiCustomKey').append(status, body); e.fillProvider(p, body);
    }
    defaults(); e.loadKeyStates();
  }
  function init(e) {
    env = e;
    $('aiPaid').onchange = () => e.setMode($('aiPaid').checked ? 'paid' : 'free');
    async function readDashboard() {
      const request = ++listVersion, r = await e.call(e.api.dashboards.list());
      if (request !== listVersion || !r.ok || dashboard === r.prefs.model) return;
      dashboard = r.prefs.model;
      if (env.S.settings) defaults();
    }
    readDashboard();
    e.api.on('dashboards:update', readDashboard);
    document.querySelectorAll('#s-ai details').forEach(disclosure);
    $('aiAddProvider').addEventListener('toggle', () => {
      if (!$('aiAddProvider').open) for (const editor of $('aiAddList').querySelectorAll('details.ai-key-editor[open]')) editor.open = false;
    });
    e.api.on('settings:changed', ({ key, value }) => {
      if (key === 'aiFeatures' && !value.enabled || key === 'ai' && value.mode !== e.S.loadedMode) close();
    });
    window.addEventListener('scroll', e => {
      if (!popup || e.composedPath().includes(popup)) return;
      // A scroll queued before opening or inside the list should not close it.
      if (Math.abs(popup._trigger.getBoundingClientRect().top - popup._top) > 1) close();
    }, { passive: true, capture: true });
    window.addEventListener('resize', close);
    document.addEventListener('click', e => { if (popup && !popup.contains(e.target) && !popup._trigger.contains(e.target)) close(); });
  }
  return { init, providers, defaults, age, summary, showCaps, showAgent };
})();
