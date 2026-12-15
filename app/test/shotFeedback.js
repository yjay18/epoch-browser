// Hidden sheet with a disposable local page and main's actual masked preview. No submission.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle, owner }) => {
  const fixture = await require('./release-fixture')(), before = tabs.activeId(), shell = owner.shellView.webContents;
  const S = code => shell.executeJavaScript(code);
  const win = owner.win, size = win.getContentSize(), min = win.getMinimumSize();
  const looks = require('../plugins').of(profile), saved = { theme: looks.data.theme, auto: structuredClone(looks.data.auto) };
  const details = !!process.env.EPOCH_SHOT_PASSES;
  const snap = async name => { await sleep(settle + 180); await shoot(p + (name ? 'control-feedback-' + name : 'feedback'), [], { on: owner }); };
  let id;
  try {
    if (details) looks.configure({ theme: 'dot-dark', auto: { ...saved.auto, mode: 'off' } });
    id = tabs.create({ url: fixture.base + '/page?view=receipt#details' });
    tabs.activate(id); await loaded(id);
    await require('../feedback').open(owner);
    await until('feedback sheet ready', () => S("!feedbackOverlay.hidden && feedbackOverlay.dataset.ready === 'true'"));
    await fit(shell, owner.shellView.getBounds());
    if (details) await snap('start');
    await S("feedbackNote.value='The page stopped responding after I opened a new tab.'; feedbackNote.dispatchEvent(new Event('input')); feedbackScreenshot.click(); feedbackAddress.click(); true");
    await until('feedback screenshot ready', () => S("!feedbackThumbWrap.hidden && feedbackThumb.complete && !!feedbackThumb.naturalWidth"));
    await snap('');
    if (details) {
      await snap('attachments');
      await S("feedbackThumbWrap.click(); feedbackAddMask.click(); true");
      await snap('editor');
      looks.configure({ theme: 'dot-light' });
      win.setMinimumSize(360, 480); win.setContentSize(388, 576); win.emit('resize');
      await until('compact feedback', () => owner.shellView.getBounds().width === 388);
      await fit(shell, owner.shellView.getBounds()); await fit(tabs.wcOf(id), tabs.viewOf(id).getBounds());
      await snap('editor-compact');
      await S('feedbackEditorDone.click(); true');
      await snap('compact');
    }
    if (fixture.posts.length) throw Error('Feedback capture submitted a request');
  } finally {
    await S('window.epochFeedback.close(); true');
    await until('feedback capture modal released', () => !owner.feedbackModal && !owner.overlayOpen);
    for (const wc of [shell, id && tabs.wcOf(id)]) if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) await unfit(wc);
    if (id && tabs.has(id)) tabs.close(id);
    if (tabs.has(before)) tabs.activate(before);
    if (details) { win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize'); looks.configure(saved); }
    await fixture.close();
  }
};
