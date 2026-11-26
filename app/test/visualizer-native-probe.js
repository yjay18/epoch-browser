// Hidden Electron permission and playback probe through Dot's real tab-capture path.
'use strict';
module.exports = async ({ W, wc, native, check, required }) => {
  const viz = require('../visualizer');
  const detailsSeen = [];
  let muteDuringCapture = true;
  const state = viz.testFixture('native', (source, details) => {
    if (source === wc) {
      detailsSeen.push(details);
      if (muteDuringCapture) {
        muteDuringCapture = false;
        wc.setAudioMuted(true);
        viz.muteChanged(W);
      }
    }
  });
  await wc.executeJavaScript(`(async () => {
    const context = new AudioContext();
    const oscillator = context.createOscillator(), gain = context.createGain();
    const output = context.createMediaStreamDestination();
    oscillator.frequency.value = 440;
    gain.gain.value = 0.0001;
    oscillator.connect(gain).connect(output);
    oscillator.start();
    const player = new Audio();
    player.srcObject = output.stream;
    document.body.append(player);
    window.fixture = { player, context, gain, oscillator };
    await context.resume();
    await player.play();
  })()`, true);
  try {
    await viz.open(W, { tabId: native });
    const s = state(W);
    await required('Native tab capture carries the quiet fixture signal', () =>
      s.testAudio?.waveform.some(value => Math.abs(value) > 0.00003));
    check('Native tab capture passes through Dot’s permission handler', detailsSeen.length === 1, JSON.stringify(detailsSeen));
    const helper = s.helper;
    const read = code => helper.executeJavaScript(code);
    await required('Mute between config and live keeps restored playback muted', () => read("!!document.querySelector('audio') && !document.querySelector('audio').paused && document.querySelector('audio').muted"));
    check('Native source is being captured', wc.isBeingCaptured());
    wc.setAudioMuted(false);
    viz.muteChanged(W);
    await required('Native helper restores playback', () => read("!document.querySelector('audio').muted"));
    wc.setAudioMuted(true);
    viz.muteChanged(W);
    await required('Muting the source mutes helper playback', () => read("document.querySelector('audio').muted"));
    wc.setAudioMuted(false);
    viz.muteChanged(W);
    await required('Unmuting the source restores helper playback', () => read("!document.querySelector('audio').muted"));
    for (const sameDocument of ["history.pushState({}, '', '/native-next')", "location.hash = 'next'"]) {
      await wc.executeJavaScript(sameDocument);
      check('Same-document navigation keeps the native overlay and pin', state(W) === s && s.pin === wc && s.helper === helper);
    }
    const media = require('../media-state');
    await required('Source has a playback record before capture ends', () => media.current(wc)?.playing);
    await wc.executeJavaScript('fixture.player.remove(); fixture.gain.connect(fixture.context.destination); fixture.oscillator.stop()');
    await required('Stopped source has no active media while capture is still open', async () => !(await media.reconcile(wc))?.playing);
    check('Native grant was consumed', !viz.allowCapture(wc, detailsSeen[0]));
    viz.close(W);
    await required('Native capture helper is destroyed on teardown', () => helper.isDestroyed() && !wc.isBeingCaptured());
    check('Native teardown leaves no grant', !viz.allowCapture(wc, detailsSeen[0]));
    await viz.open(W);
    await required('Stopped Web Audio source is evicted after diversion clears', () => state(W)?.source !== wc);
    viz.close(W);
    await wc.executeJavaScript(`(() => {
      fixture.gain.disconnect(fixture.context.destination);
      const oscillator = fixture.context.createOscillator();
      oscillator.frequency.value = 440;
      oscillator.connect(fixture.gain);
      oscillator.start();
      document.body.append(fixture.player);
      return fixture.player.play();
    })()`);
    let intercepting = false;
    viz.testFixture('native', (source, details) => {
      if (source !== wc || intercepting) return;
      intercepting = true;
      check('Grant rejects a child frame', !viz.allowCapture(wc, { ...details, isMainFrame: false }));
      check('Grant rejects a mismatched requesting URL', !viz.allowCapture(wc, { ...details, requestingUrl: 'http://127.0.0.1/elsewhere' }));
      check('Test consumes the scoped grant before the listener request completes', viz.allowCapture(wc, details));
      intercepting = false;
    });
    const audio = require('../tab-audio');
    let captionPackets = 0;
    const captionTap = audio.create({ wc, streaming: true, onChunk() {}, onPCM: () => captionPackets++ });
    try {
      check('Captions acquire their isolated tab tap', await captionTap.start());
      await viz.open(W, { tabId: native });
      await required('Busy fallback stays idle', () => state(W)?.fallback && state(W)?.lastFrame &&
        state(W).testAudio.waveform.every(value => value === 0));
      const before = captionPackets;
      await required('Captions keep receiving PCM after the visualizer tries the same tap', () => captionPackets > before);
      viz.close(W);
      const after = captionPackets;
      await required('Closing the busy visualizer leaves captions capturing', () => captionPackets > after);
    } finally { captionTap.stop(); }
    // Raise the analysis level while keeping the fixture's physical output muted.
    wc.setAudioMuted(true);
    await wc.executeJavaScript('fixture.gain.gain.value = 0.25');
    await viz.open(W, { tabId: native });
    const at440Hz = waveform => {
      if (!waveform) return false;
      let crossings = 0;
      for (let i = 1; i < waveform.length; i++) {
        if (waveform[i - 1] < 0 && waveform[i] >= 0) crossings++;
      }
      return crossings >= 17 && crossings <= 22;
    };
    await required('Fallback analyses the 16 kHz PCM tone near 440 Hz', () =>
      state(W)?.fallback && at440Hz(state(W).testAudio?.waveform));
    const stale = state(W).screen;
    await viz.open(W, { tabId: native });
    const replacement = state(W);
    stale.emit('render-process-gone');
    check('A stale screen crash leaves its replacement open', state(W) === replacement);
  } finally {
    viz.close(W);
    await wc.executeJavaScript('fixture.player.pause(); fixture.context.close()');
    wc.setAudioMuted(false);
  }
};
