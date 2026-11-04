// Bound a WebContents operation to its renderer lifetime; late answers cannot complete it twice.
'use strict';
function wait(wc, work, { ms = 15000, signal, cancel = ['destroyed', 'render-process-gone', 'did-start-loading'] } = {}) {
  return new Promise((resolve, reject) => {
    let timer, settled = false;
    const clean = () => {
      clearTimeout(timer);
      for (const event of cancel) wc.removeListener?.(event, gone);
      if (typeof work === 'string') wc.removeListener?.(work, done);
      signal?.removeEventListener('abort', gone);
    };
    const finish = (fn, value) => { if (!settled) { settled = true; clean(); fn(value); } };
    const done = value => finish(resolve, value), failed = error => finish(reject, error);
    const gone = () => failed(Error('operation cancelled'));
    if (wc.isDestroyed?.() || signal?.aborted) { gone(); return; }
    for (const event of cancel) wc.on?.(event, gone);
    signal?.addEventListener('abort', gone, { once: true });
    timer = setTimeout(() => failed(Error('operation timed out')), ms);
    if (typeof work === 'string') wc.once(work, done);
    else { try { Promise.resolve(work()).then(done, failed); } catch (e) { failed(e); } }
  });
}
module.exports = { wait };
