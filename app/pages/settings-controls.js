// Enhance native settings controls while retaining their existing event handlers.
(() => {
  function wrap(body) {
    let island;
    for (const child of [...body.children]) {
      if (child.matches('.island')) {
        island = child;
        continue;
      }
      if (child.matches('h3,h4,p.status,.note,[data-island="none"]')) {
        island = null;
        continue;
      }
      if (!island) {
        island = document.createElement('div');
        island.className = 'island';
        child.before(island);
      }
      island.append(child);
    }
  }
  for (const body of document.querySelectorAll('.section-body > .body')) {
    wrap(body);
    new MutationObserver(() => wrap(body)).observe(body, { childList: true });
  }
  for (const select of document.querySelectorAll('select[data-segmented]')) {
    const group = document.createElement('span');
    group.className = 'seg';
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', select.labels[0].textContent);
    select.after(group);
    select.classList.add('seg-source');
    const buttons = () => [...group.children].filter((child) => child !== select);
    const sync = () => {
      group.hidden = select.hidden;
      for (const [i, button] of buttons().entries()) {
        const checked = button.value === select.value;
        button.setAttribute('aria-checked', String(checked));
        button.tabIndex = checked ? 0 : -1;
        button.textContent = select.options[i].textContent;
      }
    };
    for (const option of select.options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.value = option.value;
      button.textContent = option.textContent;
      button.setAttribute('role', 'radio');
      button.onclick = () => {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      };
      button.onkeydown = (e) => {
        if (!['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        const all = buttons(),
          delta = ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1;
        const next = all[(all.indexOf(button) + delta + all.length) % all.length];
        next.focus();
        next.click();
      };
      group.append(button);
    }
    // the hidden select moves into the group, so a grid keeps one control cell per label and the row grammar's odd/even pairing holds
    group.append(select);
    const value = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    Object.defineProperty(select, 'value', {
      configurable: true,
      get: value.get,
      set(v) {
        value.set.call(this, v);
        sync();
      }
    });
    select.addEventListener('change', sync);
    select.addEventListener('input', sync);
    new MutationObserver(sync).observe(select, {
      attributes: true,
      attributeFilter: ['hidden'],
      childList: true,
      subtree: true
    });
    sync();
  }
  function syncWells() {
    for (const input of document.querySelectorAll('.well input')) {
      input.parentElement.hidden = input.hidden;
      input.nextElementSibling.textContent = input.value.toUpperCase();
    }
  }
  for (const type of ['change', 'input'])
    document.addEventListener(type, (e) => {
      if (e.target.matches('.well input')) syncWells();
    });
  window.EpochSettingsControls = { syncWells };
  syncWells();
})();
