// One command table drives menu accelerators, recording and the shell's shortcut hints.
'use strict';
(function (root) {
  const commands = typeof module !== 'undefined' ? require('./command-list') : EpochCommands;
  const rows = commands.filter(c => c.shortcut).map(c => ({ id: c.c, title: c.d, group: c.group || 'Navigation', default: c.shortcut, fallback: !!c.shortcutFallback }));
  const reserved = new Set(['CmdOrCtrl+Q', 'CmdOrCtrl+H', 'CmdOrCtrl+M', 'CmdOrCtrl+C', 'CmdOrCtrl+V', 'CmdOrCtrl+X', 'CmdOrCtrl+A', 'CmdOrCtrl+Z', 'CmdOrCtrl+Shift+Z', 'CmdOrCtrl+Alt+H']);
  const macReserved = ['CmdOrCtrl+Space', 'Ctrl+Space'];
  function normalize(value) {
    if (typeof value !== 'string' || value.length > 80) throw new Error('Choose a key combination');
    const parts = value.split('+'), key = parts.pop(), mods = new Set();
    for (const part of parts) {
      const mod = { cmd: 'CmdOrCtrl', command: 'CmdOrCtrl', meta: 'CmdOrCtrl', cmdorctrl: 'CmdOrCtrl', control: 'Ctrl', ctrl: 'Ctrl', alt: 'Alt', option: 'Alt', shift: 'Shift' }[part.toLowerCase()];
      if (!mod || mods.has(mod)) throw new Error('Choose a key combination'); mods.add(mod);
    }
    const k = key?.length === 1 ? key.toUpperCase() : key;
    if (!k || !/^(?:[A-Z0-9/=[\]\\;,.\-`']|Plus|F(?:[1-9]|1[0-9]|2[0-4])|Left|Right|Up|Down|Home|End|PageUp|PageDown|Backspace|Delete|Space|Tab)$/.test(k)
      || (!mods.has('CmdOrCtrl') && !mods.has('Ctrl') && !mods.has('Alt') && !/^F\d+$/.test(k))) throw new Error('Include Command, Control or Option');
    // macOS menus match the shifted character (⇧/ is ?), so Shift with a digit or symbol would never fire from the menu
    if (mods.has('Shift') && /^[0-9/[\]\\;,.\-`']$/.test(k)) throw new Error('Choose another key');
    return ['CmdOrCtrl', 'Ctrl', 'Alt', 'Shift'].filter(m => mods.has(m)).concat(k).join('+');
  }
  function effective(id, saved = {}, platform = typeof process === 'undefined' ? 'darwin' : process.platform) {
    const row = rows.find(r => r.id === id);
    if (saved[id]) return saved[id];
    // New defaults yield to owner assignments, without rewriting the saved table.
    if (row?.fallback && Object.values(saved).some(value => physical(value, platform) === physical(row.default, platform))) return '';
    return row?.default || '';
  }
  const physical = (v, platform) => {
    let key = normalize(v);
    if (key.endsWith('+Plus')) key = normalize(key.slice(0, -4) + (key.includes('Shift+') ? '=' : 'Shift+='));
    return key.replace('CmdOrCtrl', platform === 'darwin' ? 'Cmd' : 'Ctrl').replace('Ctrl+Ctrl+', 'Ctrl+');
  };
  function validate(saved, platform = typeof process === 'undefined' ? 'darwin' : process.platform) {
    if (!saved || typeof saved !== 'object' || Array.isArray(saved) || Object.keys(saved).length > rows.length) throw new Error('Invalid shortcuts');
    const out = {};
    for (const [id, value] of Object.entries(saved)) {
      if (!rows.some(r => r.id === id)) throw new Error('Unknown shortcut'); out[id] = normalize(value);
    }
    const blocked = platform === 'darwin' ? [...reserved, ...macReserved] : [...reserved];
    const used = new Map(blocked.map(v => [physical(v, platform), 'a system shortcut']));
    // The alternate zoom-in key belongs to Zoom in too.
    if (effective('/zoom in', out, platform) === 'CmdOrCtrl+Plus') used.set(physical('CmdOrCtrl+=', platform), 'Zoom in');
    // defaults first, so a clash names the command that already has the key, not the one being changed
    for (const row of [...rows.filter(r => !out[r.id]), ...rows.filter(r => out[r.id])]) {
      const value = effective(row.id, out, platform); if (!value) continue;
      const key = physical(value, platform);
      if (used.has(key)) throw new Error('Already used by ' + used.get(key)); used.set(key, row.title);
    }
    return out;
  }
  function fromEvent(e, platform) {
    // the typed letter or digit, as the menu sees it (AZERTY, Dvorak); the physical key only for symbols and Option
    const typed = !e.altKey && /^[a-z0-9]$/i.test(e.key || '') ? e.key.toUpperCase() : null;
    const codeKey = { Slash: '/', Equal: '=', Minus: '-', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`', Comma: ',', Period: '.', Space: 'Space' }[e.code];
    const key = typed || codeKey || (/^Key[A-Z]$/.test(e.code || '') ? e.code.slice(3) : /^Digit[0-9]$/.test(e.code || '') ? e.code.slice(5) :
      ({ ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', ' ': 'Space' }[e.key] || (e.key === '+' ? 'Plus' : e.key?.length === 1 ? e.key.toUpperCase() : e.key)));
    const mods = [e.metaKey ? 'CmdOrCtrl' : null, e.ctrlKey ? (platform === 'darwin' ? 'Ctrl' : 'CmdOrCtrl') : null, e.altKey ? 'Alt' : null, e.shiftKey ? 'Shift' : null].filter(Boolean);
    return normalize(mods.concat(key).join('+'));
  }
  const aiOn = () => typeof module !== 'undefined' ? require('./settings-store').aiOn() : document.documentElement.dataset.epochAi !== 'off';
  const visibleRows = () => rows.filter(r => aiOn() || !commands.find(c => c.c === r.id)?.ai);
  function match(e, saved, platform) {
    let key; try { key = physical(fromEvent(e, platform), platform); } catch { return null; }
    if (['CmdOrCtrl+=', 'CmdOrCtrl+Shift+='].some(k => physical(k, platform) === key) && effective('/zoom in', saved, platform) === 'CmdOrCtrl+Plus') return '/zoom in';
    return visibleRows().find(r => { const value = effective(r.id, saved, platform); return value && physical(value, platform) === key; })?.id || null;
  }
  function label(id, saved, platform) {
    const value = effective(id, saved, platform);
    return platform === 'darwin' ? value.replace('CmdOrCtrl+', '⌘').replace('Ctrl+', '⌃').replace('Alt+', '⌥').replace('Shift+', '⇧').replace('Plus', '+') : value.replace('CmdOrCtrl', 'Ctrl').replace('Plus', '+');
  }
  function display(text, platform) {
    return platform === 'win32' ? text.replace(/⌘/g, 'Ctrl+').replace(/⇧/g, 'Shift+').replace(/⌥/g, 'Alt+').replace(/⌃/g, 'Ctrl+') : text;
  }
  const api = { display, get rows() { return visibleRows(); }, normalize, validate, effective, fromEvent, match, label };
  if (typeof module !== 'undefined') module.exports = api; else root.EpochShortcuts = api;
})(typeof window === 'undefined' ? globalThis : window);
