// Chat list geometry belongs to the sending profile, never to a web page's storage.
'use strict';
const DEFAULTS = Object.freeze({ width: 252, open: true });
function validate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !['width', 'open'].includes(k)) ||
      !Number.isInteger(value.width) || value.width < 200 || value.width > 420 || typeof value.open !== 'boolean') throw new Error('Invalid chat layout');
  return { width: value.width, open: value.open };
}
function register(ctx) {
  ctx.handle('chat:layout', (payload, { profile }) => {
    if (Object.keys(payload).some(k => k !== 'value')) return { ok: false, error: 'bad-input' };
    const settings = require('./settings-store').of(profile);
    if (Object.hasOwn(payload, 'value')) {
      let value; try { value = validate(payload.value); } catch { return { ok: false, error: 'bad-input' }; }
      const saved = settings.set('chatLayout', value);
      if (!saved.ok) return saved;
    }
    const shortcuts = require('./shortcuts'), saved = settings.get('shortcuts');
    const shortcut = !shortcuts.rows.some(row => shortcuts.effective(row.id, saved) === 'CmdOrCtrl+Alt+S');
    return { ok: true, value: settings.get('chatLayout'), shortcut, symbols: require('./data/chat-ui-symbols.json') };
  }, 'chat');
}
module.exports = { DEFAULTS, validate, register };
