// Offline media decisions and the real observer, with synthetic pages and no Electron windows.
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm'), { EventEmitter } = require('node:events');
const state = require('../media-state'), media = require('../media-player');
function page(overrides = {}, metadata = false) {
  const m = { tagName: 'AUDIO', duration: 30, currentTime: 1, paused: false, ended: false, readyState: 4, currentSrc: 'fixture', getBoundingClientRect: () => ({ width: 300, height: 160 }), ...overrides };
  return vm.runInNewContext('(' + state.probe + ')()', { navigator: { mediaSession: { metadata } }, document: { querySelectorAll: () => [m] }, getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }) });
}
const empty = { lastPlay: null };
assert.equal(page({ duration: 1 }).playing, false, 'a notification beep is not a player');
assert.equal(page({ ended: true }).playing, false, 'ended media never qualifies');
assert.equal(page({ duration: Infinity }).playing, true, 'live streams qualify');
assert.equal(page({ duration: 1 }, true).playing, true, 'Media Session metadata identifies a real player');
assert.equal(page({ duration: 1, tagName: 'VIDEO' }).playing, true, 'visible video qualifies');
assert.equal(page({ duration: 1, tagName: 'VIDEO', getBoundingClientRect: () => ({ width: 0, height: 0 }) }).playing, false);
assert.equal(page({ paused: true, currentTime: 0 }).paused, false, 'unstarted media is not paused mid-way');
assert.equal(state.decide(empty, page({ paused: true }), false, 0, 100).paused, true, 'a mid-way pause first seen after a fast play/pause is retained');
const playing = state.decide(empty, page(), false, 0, 100);
assert.equal(playing.eligible, true);
assert.equal(state.decide(playing, page({ paused: true }), false, 0, 100 + state.PAUSED_MS - 1).paused, true);
assert.equal(state.decide(playing, page({ paused: true }), false, 0, 100 + state.PAUSED_MS).eligible, false, 'paused expires after ten minutes');
assert.equal(state.decide(empty, {}, true, 100, 3099).eligible, false);
assert.equal(state.decide(empty, {}, true, 100, 3100).playing, true, 'sustained audible Web Audio qualifies');
assert.equal(state.decide(playing, {}, false, 100, 3100).eligible, false, 'an ended sound has no sticky pause');
assert.equal(state.decide(playing, page({ ended: true }), true, 0, 10000).eligible, false, 'an ended element beats lingering audible state');
assert.equal(state.decide(empty, page({ duration: 1 }), true, 0, 10000).eligible, false, 'looping short effects cannot promote themselves through audible events');
(async () => {
  const channels = {}, Module = require('node:module'), load = Module._load;
  Module._load = function(id, ...args) { return id === 'electron' ? { ipcMain: { on: (n, fn) => { channels[n] = fn; } } } : load.call(this, id, ...args); };
  const wc = new EventEmitter(); let current = page(), isolatedPage, dead = false, flags = { metadata: false, playing: false, paused: false };
  Object.assign(wc, { isDestroyed: () => dead, executeJavaScriptInIsolatedWorld: async (world, scripts) => { assert.equal(world, state.WORLD); assert.ok(scripts[0].code.includes('audio,video')); return isolatedPage ? vm.runInNewContext(scripts[0].code, isolatedPage) : current; }, mainFrame: { send: (_ch, n, op) => {
    const answer = channels['dot:media-done'];
    answer({ sender: wc, senderFrame: {} }, n, { metadata: true, playing: true, paused: false });
    answer({ sender: wc, senderFrame: wc.mainFrame }, n, op === 'state' ? flags : false);
  } } });
  try {
    media.register({ handle() {} });
    wc.isCurrentlyAudible = () => false;
    const received = [], stop = state.observe(wc, s => received.push(s));
    current = page({ duration: 1 }); wc.emit('media-started-playing'); await state.reconcile(wc);
    assert.equal(received.at(-1).eligible, false);
    current = page(); wc.emit('media-started-playing'); await state.reconcile(wc); assert.equal(received.at(-1).playing, true);
    current = page({ paused: true }); wc.emit('media-paused'); await state.reconcile(wc); assert.equal(received.at(-1).paused, true);
    current = page({ ended: true }); await state.reconcile(wc); assert.equal(received.at(-1).eligible, false, 'polling clears a missing native pause');
    flags = { metadata: true, playing: true, paused: false }; current = { playing: false, paused: false }; await state.reconcile(wc); assert.equal(received.at(-1).playing, true, 'Media Session supports Web Audio');
    flags = { metadata: true, playing: false, paused: true }; await state.reconcile(wc); assert.equal(received.at(-1).paused, true);
    wc.emit('did-start-navigation', {}, 'fixture', false, true); assert.equal(received.at(-1).eligible, false);
    // The W2 two-second loop can pause before its clock advances, or just as it wraps to zero.
    const element = { tagName: 'AUDIO', duration: 2, currentTime: 0, paused: true, ended: false, readyState: 4, currentSrc: 'fixture', getBoundingClientRect: () => ({ width: 0, height: 0 }) };
    isolatedPage = { navigator: { mediaSession: { metadata: null } }, document: { querySelectorAll: () => [element] }, getComputedStyle: () => ({}) };
    flags = { metadata: true, playing: false, paused: false };
    await state.reconcile(wc); assert.equal(received.at(-1).eligible, false, 'an unstarted loop stays out of the player');
    element.paused = false; await state.reconcile(wc); assert.equal(received.at(-1).playing, true);
    element.paused = true; await state.reconcile(wc); assert.equal(received.at(-1).paused, true, 'an observed player paused at zero remains resumable');
    await state.reconcile(wc); assert.equal(received.at(-1).paused, true, 'repeated reads retain the paused player');
    let clicks = 0;
    element.play = async () => { clicks++; element.paused = false; };
    element.pause = () => { element.paused = true; };
    const idle = { ...element, play: async () => { throw Error('unplayed intro started'); } };
    isolatedPage.document.querySelectorAll = () => [idle, element];
    assert.ok((await media.setPlayback(wc, 'play', () => true)).ok && !element.paused && idle.paused);
    assert.ok((await media.setPlayback(wc, 'pause', () => true)).ok && element.paused);
    assert.ok(!(await media.setPlayback(wc, 'play', () => false)).ok, 'stale owner rejects before entering the document');
    element.currentSrc = 'different';
    assert.ok(!(await media.setPlayback(wc, 'play', () => true)).ok, 'source changed between showing the button and resuming it');
    element.currentSrc = 'fixture';
    const epoch = state.epoch(wc);
    isolatedPage.__dotPlayer.epoch = epoch + 1;
    assert.ok(!(await media.setPlayback(wc, 'play', () => true)).ok && clicks===1, 'a command reaching a new document is inert');
    isolatedPage.document.querySelectorAll = () => [element];
    element.paused = false; await state.reconcile(wc); assert.equal(received.at(-1).playing, true);
    element.ended = true; await state.reconcile(wc); assert.equal(received.at(-1).eligible, false);
    element.ended = false; element.paused = true; wc.emit('did-start-navigation', {}, 'next', false, true);
    await state.reconcile(wc); assert.equal(received.at(-1).eligible, false, 'navigation forgets the previous document playback');
    flags = { metadata: 'invalid', playing: true, paused: false }; assert.equal(await media.session(wc, 'state'), null, 'invalid page replies are refused');
    stop(); assert.equal(wc.listenerCount('media-started-playing'), 0); dead = true; wc.emit('destroyed');
    console.log('w6 tabs self-check ok · beep, ended, paused expiry, live, visible video, Media Session, sender checks and cleanup');
  } finally { Module._load = load; }
})().catch(e => { console.error(e); process.exitCode = 1; });
