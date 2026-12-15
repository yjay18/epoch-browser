// Trusted shells and epoch://downloads only; renderers supply ids, never paths or URLs.
'use strict';
const path = require('node:path');
let deps = null;
const fakeShell = { openPath: async () => '', showItemInFolder() {} };
function register(ctx, of, isRisky) {
  const profileIcons = new WeakMap(), from = ['shell', 'downloads'];
  const bad = { ok: false, error: 'bad-input', message: 'Choose a download' };
  const gone = { ok: false, error: 'not-found', message: 'Moved or deleted' };
  const unsaved = { ok: false, error: 'write', message: 'Could not save the download list · check saved data and try again' };
  const shell = () => deps?.shell || (ctx.isTest ? fakeShell : require('electron').shell);
  const valid = p => Number.isSafeInteger(p.id) && p.id > 0;
  const empty = p => Object.keys(p).length === 0;
  ctx.handle('downloads:list', async (p, { profile }) => {
    if (!empty(p)) return bad;
    if (!profileIcons.has(profile)) profileIcons.set(profile, new Map());
    const icons = profileIcons.get(profile);
    const inst = of(profile), items = (ctx.isTest && deps?.list ? deps.list(profile) : inst.list()).map(d => ({ ...d }));
    await Promise.all(items.map(async d => {
      const file = inst.file(d.id); if (!file) return;
      const ext = path.extname(file).toLowerCase();
      if (!icons.has(ext)) {
        if (icons.size >= 128) icons.delete(icons.keys().next().value);
        icons.set(ext, Promise.resolve().then(() => (deps?.app || ctx.app).getFileIcon(file, { size: 'normal' })).then(icon => icon.toDataURL(), () => ''));
      }
      d.icon = await icons.get(ext);
    }));
    return { ok: true, items, attention: inst.attention(), isTest: !!ctx.isTest, symbols: require('./data/downloads-symbols.json') };
  }, from);
  ctx.handle('downloads:acknowledge', (p, { profile }) => empty(p) ? { ok: true, attention: of(profile).acknowledge() } : bad, 'shell');
  for (const [channel, action] of [['downloads:cancel', 'cancel'], ['downloads:pause', 'pause'], ['downloads:resume', 'resume'], ['downloads:retry', 'retry'], ['downloads:remove', 'remove']]) ctx.handle(channel, (p, { profile }) => {
    if (!valid(p) || Object.keys(p).some(k => k !== 'id')) return bad;
    const inst = of(profile), ok = ['pause', 'resume'].includes(action) ? inst.control(p.id, action) : inst[action](p.id);
    if (ok === null) return unsaved;
    return ok ? { ok: true } : { ok: false, error: 'not-found', message: 'Action unavailable' };
  }, from);
  ctx.handle('downloads:clear', (p, { profile }) => {
    if (!empty(p)) return bad;
    return of(profile).clear() ? { ok: true } : unsaved;
  }, from);
  ctx.handle('downloads:folder', async (p, { profile }) => {
    if (!empty(p)) return bad;
    const error = await shell().openPath(of(profile).folder());
    return error ? { ok: false, error: 'internal', message: 'Folder unavailable' } : { ok: true };
  }, from);
  ctx.handle('downloads:show-all', (p, { W }) => empty(p) ? { ok: true, id: W.tabs.openInternal('downloads') } : bad, from);
  ctx.handle('downloads:open', async (p, { profile }) => {
    if (!valid(p) || Object.keys(p).some(k => k !== 'id')) return bad;
    const x = of(profile).done(p.id); if (!x) return gone;
    if (isRisky(x.file)) { shell().showItemInFolder(x.file); return { ok: true, revealed: true }; }
    const error = await shell().openPath(x.file);
    return error ? { ok: false, error: 'internal', message: 'Could not open file' } : { ok: true, revealed: false };
  }, from);
  ctx.handle('downloads:reveal', (p, { profile }) => {
    if (!valid(p) || Object.keys(p).some(k => k !== 'id')) return bad;
    const x = of(profile).done(p.id); if (!x) return gone;
    shell().showItemInFolder(x.file); return { ok: true };
  }, from);
  ctx.handle('downloads:drag', (p, { profile, sender }) => {
    if (!valid(p) || Object.keys(p).some(k => k !== 'id')) return bad;
    const x = of(profile).done(p.id); if (!x) return gone;
    if (!ctx.isTest) sender.startDrag({ file: x.file, icon: require('electron').nativeImage.createFromDataURL(require('./data/downloads-drag.json').icon) });
    else deps?.drag?.(x.file);
    return { ok: true };
  }, from);
}
module.exports = { register, _setDeps: value => { deps = value; } };
