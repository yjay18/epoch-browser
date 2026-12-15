// Chosen-tab audio lifetime and isolated-world polling. No preload, page messages, disk or model calls.
'use strict';
const { tabAudioPage, PCM_RATE, POLL } = require('./tab-audio-page');
const WORLD = 1020, CAPTIONS_MS = 4000, OVERLAP_MS = 500, NOTES_MS = 10000, SILENCE_MS = 10000;
function sameSite(a, b) { try { const x = new URL(a), y = new URL(b); return /^https?:$/.test(y.protocol) && x.protocol === y.protocol && require('./agent').siteOf(a) === require('./agent').siteOf(b); } catch { return false; } }
function watchDocument(wc, stop) {
  const gone = () => stop('Tab closed or stopped'), navigation = (e, _next, inPlace, main) => {
    if ((e?.isMainFrame ?? main) !== false && !(e?.isSameDocument ?? inPlace)) stop('Stopped when the page changed');
  };
  wc.on('did-start-navigation', navigation); wc.on('destroyed', gone); wc.on('render-process-gone', gone);
  return () => { wc.removeListener('did-start-navigation', navigation); wc.removeListener('destroyed', gone); wc.removeListener('render-process-gone', gone); };
}
function create({ wc, isTest = false, fakeSource, chunkMs = CAPTIONS_MS, overlapMs = OVERLAP_MS, onChunk, streaming = false, analysis = false, onPCM = () => {}, onStop = () => {}, onWarning = () => {}, clock = Date.now }) {
  let closed = false, timer, polling = false, silentAt = clock(), started = false, warned = false, fake;
  let contextId;
  const url = wc.getURL(), listeners = [];
  const call = async (op, a) => {
    const expression = op === 'poll' ? POLL : `(${tabAudioPage})(${JSON.stringify(op)},${JSON.stringify(a || {})})`;
    const result = await wc.debugger.sendCommand('Runtime.evaluate', { expression, contextId, returnByValue: true, awaitPromise: true, userGesture: op === 'start' });
    if (result.exceptionDetails) throw Error('Audio capture unavailable'); return result.result.value;
  };
  const listen = (name, fn) => { wc.on(name, fn); listeners.push([name, fn]); };
  const stop = (message = '', flush = false) => { if (closed) return; closed = true; clearInterval(timer); for (const [name, fn] of listeners) wc.removeListener(name, fn); fake?.close?.();
    if (started && !isTest && !wc.isDestroyed()) call('stop').catch(() => {}); onStop(message, flush); };
  const sample = (level, reason) => { if (closed) return; if (level > .002) { silentAt = clock(); if (warned) { warned = false; onWarning(''); } } if (!warned && clock() - silentAt >= SILENCE_MS) { warned = true; onWarning("Can't hear this tab's audio · " + (reason || 'Cross-origin media may require CORS')); } };
  const chunk = value => { if (closed) return; if (!value || !Buffer.isBuffer(value.audio) || !value.audio.length || value.audio.length > 25 * 1024 * 1024) return stop('Audio chunk is too large'); onChunk(value); };
  listen('before-input-event', (_e, input) => { if (input.type === 'keyDown' && input.key === 'Escape') stop('Stopped', true); });
  listen('destroyed', () => stop('Tab closed', true)); listen('render-process-gone', () => stop('Tab stopped', true));
  listen('did-start-navigation', (e, next, inPlace, main) => { const nextUrl = e?.url || next; if ((e?.isMainFrame ?? main) !== false && !sameSite(url, nextUrl)) stop('Stopped when the tab changed site', true);
    else if ((e?.isMainFrame ?? main) !== false && !(e?.isSameDocument ?? inPlace)) stop('Stopped when the page reloaded', true); });
  async function start() {
    if (closed) return;
    // Fake mode is chosen in main before any page script can be executed.
    if (isTest) { fake = fakeSource?.({ chunk, sample, stop, chunkMs, overlapMs }); return true; }
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    const { frameTree } = await wc.debugger.sendCommand('Page.getFrameTree');
    // Chromium's API spells this flag grantUniveralAccess. Only Epoch's isolated world receives it.
    const world = await wc.debugger.sendCommand('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'epoch-tab-audio', grantUniveralAccess: true });
    contextId = world.executionContextId;
    if (closed) return false;
    started = await call('start', { chunkMs, overlapMs, streaming, analysis, sampleRate: PCM_RATE }) === true;
    if (!started) return false;
    if (closed) { await call('stop').catch(() => {}); return false; }
    timer = setInterval(async () => { if (polling || closed) return; polling = true;
      try { const data = await call('poll'); if (closed) return; if (!data || data.error) return stop(data?.error || 'Audio capture stopped', true);
        sample(data.level, data.reason); for (const pcm of data.pcm || []) { if (typeof pcm !== 'string' || pcm.length > 64000 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(pcm)) return stop('Invalid audio'); const bytes = Buffer.from(pcm, 'base64'); if (!bytes.length || bytes.length > 32000 || bytes.length % 2) return stop('Invalid audio'); onPCM(bytes, PCM_RATE); } for (const item of data.chunks || []) { if (typeof item.data !== 'string' || item.data.length > 35 * 1024 * 1024 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(item.data)) return stop('Invalid audio chunk'); chunk({ audio: Buffer.from(item.data, 'base64'), mime: item.mime, ms: item.ms }); }
      } catch { stop('Audio capture stopped', true); } finally { polling = false; }
    }, streaming && analysis ? 64 : 250); timer.unref?.();
    return true;
  }
  async function finish() {
    if (closed) return; clearInterval(timer);
    if (isTest) { fake?.flush?.(); stop(); return; }
    if (started && !wc.isDestroyed()) {
      try { const result = await Promise.race([call('finish'), new Promise(resolve => { const t = setTimeout(() => resolve([]), 3000); t.unref?.(); })]);
        for (const pcm of result?.pcm || []) { if (typeof pcm === 'string' && pcm.length <= 43000) { const bytes = Buffer.from(pcm, 'base64'); if (bytes.length && bytes.length <= 32000 && !(bytes.length % 2)) onPCM(bytes, PCM_RATE); } }
        for (const item of (Array.isArray(result) ? result : result?.chunks) || []) if (typeof item.data === 'string' && item.data.length <= 35 * 1024 * 1024) chunk({ audio: Buffer.from(item.data, 'base64'), mime: item.mime, ms: item.ms });
      } catch {}
    }
    stop();
  }
  return { start, stop, finish, sample, chunk, pcm: onPCM, fallback: () => { streaming = false; if (started && !isTest && !closed) call('fallback').catch(() => stop('Audio capture stopped')); }, get closed() { return closed; }, fake: isTest };
}
module.exports = { create, watchDocument, sameSite, WORLD, CAPTIONS_MS, OVERLAP_MS, NOTES_MS, SILENCE_MS };
