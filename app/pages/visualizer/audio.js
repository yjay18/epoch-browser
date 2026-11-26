// Live visualization analysis and deterministic screenshot input.
(function (root) {
  'use strict';

  const U = root.DotViz.util;
  const clamp = U.clamp;
  const fract = U.fract;
  const n3 = U.noise3;

  const VALID_SECTIONS = new Set(['intro', 'build', 'drop', 'break', 'calm']);

  // 7 frequency band edges (Hz)
  const BAND_RANGES = [
    [20, 60],      // sub
    [45, 150],     // bass (includes kick fundamental for punchy response)
    [150, 450],    // lowMid
    [450, 1800],   // mid
    [1800, 4500],  // highMid
    [4500, 10000], // high
    [10000, 16000] // air
  ];

  const A = {
    sub: 0,
    bass: 0,
    lowMid: 0,
    mid: 0,
    highMid: 0,
    high: 0,
    air: 0,
    level: 0,
    avgLevel: 0,
    pulse: 0,
    beat: false,
    beatCount: 0,
    kick: { hit: false, strength: 0 },
    snare: { hit: false, strength: 0 },
    hat: { hit: false, strength: 0 },
    bpm: 120,
    beatPhase: 0,
    barPhase: 0,
    section: 'calm',
    drop: false,
    progress: 0,
    spectrum: new Float32Array(128),
    waveform: new Float32Array(2048),
    mode: 'sim',
    playing: false,
  };

  const SIM_CYCLE_S = 96; // 48 bars @ 120 bpm
  let SR = 44100;
  let analyser = null;
  let mode = 'idle';
  let forcedSection = null;

  const rawFreq = new Uint8Array(1024);
  const rawWave = new Float32Array(2048);
  const specEdges = new Uint16Array(129);

  function computeSpecEdges() {
    const binHz = SR / 2048;
    for (let i = 0; i <= 128; i++) {
      const hz = 30 * Math.pow(14000 / 30, i / 128);
      specEdges[i] = Math.max(1, Math.min(1023, Math.round(hz / binHz)));
    }
    for (let i = 1; i <= 128; i++) {
      if (specEdges[i] <= specEdges[i - 1]) {
        specEdges[i] = Math.min(1023, specEdges[i - 1] + 1);
      }
    }
  }
  computeSpecEdges();

  // Simulated spectrum bell weights for 128 log-spaced bins across 7 bands
  const SIM_W = Array.from({ length: 7 }, () => new Float32Array(128));
  (function initSimWeights() {
    const centers = [40, 95, 280, 950, 2800, 6500, 12000];
    const widths = [0.55, 0.55, 0.58, 0.62, 0.62, 0.65, 0.7];
    for (let i = 0; i < 128; i++) {
      const hz = 30 * Math.pow(14000 / 30, i / 128);
      const lf = Math.log(hz);
      for (let k = 0; k < 7; k++) {
        const d = (lf - Math.log(centers[k])) / widths[k];
        SIM_W[k][i] = Math.exp(-d * d);
      }
    }
  })();

  // Adaptive normalization & onset tracking state (live Web Audio)
  const peak = new Float32Array(7).fill(0.3);
  const floor = new Float32Array(7).fill(0);
  const sm = new Float32Array(7).fill(0);

  let prevKickE = 0, kickAvg = 0, kickFluxAvg = 0, lastKickT = -1;
  let prevSnareE = 0, snareAvg = 0, snareFluxAvg = 0, lastSnareT = -1;
  let prevHatE = 0, hatAvg = 0, hatFluxAvg = 0, lastHatT = -1;

  // BPM estimation from inter-onset intervals
  const onsetTimes = [];
  let estBpm = 120;
  let liveBeatPhase = 0;
  let liveBeatIdx = 0;

  // Section tracking (live & simulated)
  let avgInit = false;
  let shortE = 0, medE = 0, shortBass = 0, medBass = 0, hiDensity = 0;
  let liveElapsed = 0;
  let sectionAge = 0;
  let prevSection = 'calm';
  let simLastBeat = -1;
  let simLastSnare = -1;
  let simLastHat = -1;
  let forcedEntered = false;

  function bandRaw(lo, hi) {
    const binHz = SR / 2048;
    const i0 = Math.max(1, Math.round(lo / binHz));
    const i1 = Math.max(i0 + 1, Math.min(1024, Math.round(hi / binHz)));
    let s = 0;
    for (let i = i0; i < i1; i++) s += rawFreq[i];
    return s / (i1 - i0) / 255;
  }

  function updateBpmFromOnset(t) {
    onsetTimes.push(t);
    if (onsetTimes.length > 16) onsetTimes.shift();
    if (onsetTimes.length < 4) return;

    const iois = [];
    for (let i = 1; i < onsetTimes.length; i++) {
      let d = onsetTimes[i] - onsetTimes[i - 1];
      if (d < 0.15 || d > 2.5) continue;
      // Fold into [70, 180] BPM -> [0.333, 0.857] s
      while (d < 0.333) d *= 2;
      while (d > 0.857) d *= 0.5;
      iois.push(d);
    }
    if (iois.length < 3) return;
    iois.sort((a, b) => a - b);
    const median = iois[(iois.length / 2) | 0];
    const targetBpm = clamp(60 / median, 70, 180);
    estBpm += (targetBpm - estBpm) * 0.15;
  }

  function updateLiveSection(t, dt, kickHit) {
    liveElapsed += dt;
    sectionAge += dt;

    shortE += (A.level - shortE) * Math.min(1, dt * 2.0);
    medE += (A.level - medE) * Math.min(1, dt * 0.35);
    shortBass += (A.bass - shortBass) * Math.min(1, dt * 2.5);
    medBass += (A.bass - medBass) * Math.min(1, dt * 0.4);
    hiDensity = Math.max(0, hiDensity - dt * 1.4) + (A.snare.hit ? 1.2 : 0) + (A.hat.hit ? 0.5 : 0);

    let next = A.section;
    if (liveElapsed < 6 && shortE < 0.48 && shortBass < 0.42) {
      next = 'intro';
    } else if (
      A.section !== 'drop' &&
      sectionAge > 1.5 &&
      shortBass > 0.5 &&
      shortE > Math.max(medE * 1.16, A.avgLevel * 1.1) &&
      (kickHit || shortBass - medBass > 0.14)
    ) {
      next = 'drop';
    } else if (A.section === 'drop') {
      if (sectionAge > 4.0 && (shortE < medE * 0.76 || shortBass < 0.24)) {
        next = 'break';
      }
    } else if (
      A.section !== 'build' &&
      sectionAge > 2.0 &&
      (shortE > medE + 0.045 || (hiDensity > 3.5 && shortE > A.avgLevel * 0.85))
    ) {
      next = 'build';
    } else if (A.section === 'build') {
      if (sectionAge > 3.0 && shortE < medE - 0.05) {
        next = 'calm';
      }
    } else if (A.section === 'break') {
      if (sectionAge > 6.0 && Math.abs(shortE - medE) < 0.05) {
        next = 'calm';
      }
    } else if (A.section === 'intro') {
      if (liveElapsed >= 6 || shortE >= 0.48) {
        next = 'calm';
      }
    }

    if (next !== A.section) {
      A.section = next;
      sectionAge = 0;
    }
  }

  function updateLive(t, dt) {
    analyser.getByteFrequencyData(rawFreq);
    analyser.getFloatTimeDomainData(rawWave);

    for (let k = 0; k < 7; k++) {
      const r = bandRaw(BAND_RANGES[k][0], BAND_RANGES[k][1]);
      peak[k] = Math.max(r, peak[k] - dt * 0.04, floor[k] + 0.08);
      floor[k] = Math.min(r, floor[k] + dt * 0.03);
      const v = Math.pow(clamp((r - floor[k]) / (peak[k] - floor[k] + 0.02)), 1.35);
      sm[k] += (v - sm[k]) * (v > sm[k] ? 0.5 : 0.14);
    }

    A.sub = sm[0];
    A.bass = sm[1];
    A.lowMid = sm[2];
    A.mid = sm[3];
    A.highMid = sm[4];
    A.high = sm[5];
    A.air = sm[6];

    // Kick onset (35-130 Hz)
    const ke = bandRaw(35, 130);
    const kFlux = Math.max(0, ke - prevKickE);
    prevKickE = ke;
    if (ke > kickAvg * 1.12 + 0.02 && kFlux > kickFluxAvg * 1.45 + 0.004 && t - lastKickT > 0.25) {
      A.kick.hit = true;
      A.kick.strength = clamp(0.45 + kFlux * 4.5);
      A.beat = true;
      lastKickT = t;
      updateBpmFromOnset(t);
      if (liveBeatPhase > 0.65 || liveBeatPhase < 0.35) {
        liveBeatPhase = 0;
        liveBeatIdx++;
      }
    } else {
      A.kick.strength = Math.max(0, A.kick.strength - dt * 5.2);
    }
    kickAvg += (ke - kickAvg) * 0.04;
    kickFluxAvg += (kFlux - kickFluxAvg) * 0.08;

    // Snare onset (180-350 Hz + 1500-4500 Hz)
    const se = bandRaw(180, 350) * 0.45 + bandRaw(1500, 4500) * 0.55;
    const sFlux = Math.max(0, se - prevSnareE);
    prevSnareE = se;
    if (se > snareAvg * 1.18 + 0.015 && sFlux > snareFluxAvg * 1.55 + 0.004 && t - lastSnareT > 0.2) {
      A.snare.hit = true;
      A.snare.strength = clamp(0.4 + sFlux * 5.0);
      lastSnareT = t;
    } else {
      A.snare.strength = Math.max(0, A.snare.strength - dt * 6.5);
    }
    snareAvg += (se - snareAvg) * 0.05;
    snareFluxAvg += (sFlux - snareFluxAvg) * 0.08;

    // Hat onset (6000-14000 Hz)
    const he = bandRaw(6000, 14000);
    const hFlux = Math.max(0, he - prevHatE);
    prevHatE = he;
    if (he > hatAvg * 1.15 + 0.01 && hFlux > hatFluxAvg * 1.5 + 0.003 && t - lastHatT > 0.09) {
      A.hat.hit = true;
      A.hat.strength = clamp(0.35 + hFlux * 6.0);
      lastHatT = t;
    } else {
      A.hat.strength = Math.max(0, A.hat.strength - dt * 10.0);
    }
    hatAvg += (he - hatAvg) * 0.06;
    hatFluxAvg += (hFlux - hatFluxAvg) * 0.1;

    // Beat/bar phase tracking
    A.bpm = estBpm;
    const prevPhase = liveBeatPhase;
    liveBeatPhase = fract(liveBeatPhase + dt * (estBpm / 60));
    if (liveBeatPhase < prevPhase && !A.beat) liveBeatIdx++;
    A.beatPhase = liveBeatPhase;
    A.barPhase = fract(((liveBeatIdx & 3) + liveBeatPhase) / 4);

    // Log-binned 128-bin spectrum (0..1) and normalized waveform (-1..1)
    for (let i = 0; i < 128; i++) {
      let s = 0;
      const a = specEdges[i], b = specEdges[i + 1];
      for (let j = a; j < b; j++) s += rawFreq[j];
      A.spectrum[i] = s / (b - a) / 255;
    }
    for (let i = 0; i < 2048; i++) {
      A.waveform[i] = rawWave[i];
    }

    A.level = clamp(A.bass * 0.34 + A.lowMid * 0.22 + A.mid * 0.22 + A.high * 0.12 + A.sub * 0.06 + A.highMid * 0.04);
    if (!avgInit) {
      A.avgLevel = A.level;
      shortE = medE = A.level;
      shortBass = medBass = A.bass;
      avgInit = true;
    } else {
      A.avgLevel += (A.level - A.avgLevel) * Math.min(1, dt * 0.12);
    }

    updateLiveSection(t, dt, A.kick.hit);


  }

  // Procedural simulated signal: cycles 16 bars calm, 8 bars build, 16 bars drop, 8 bars break (48 bars @ 120 bpm = 96s)
  function updateSimulated(t, dt) {
    const bpm = 120;
    const beatF = t * (bpm / 60); // 2 beats/sec
    const bi = Math.floor(beatF);
    const ph = fract(beatF);
    const barF = beatF / 4;
    const barIdx = Math.floor(barF);
    const barPhase = fract(barF);
    const barInCycle = barIdx % 48;

    let sec;
    let buildP = 0;
    if (forcedSection) {
      sec = forcedSection;
      if (sec === 'build') {
        buildP = 0.45 + 0.55 * fract(t / 6);
      }
    } else if (barInCycle < 16) {
      sec = 'calm';
    } else if (barInCycle < 24) {
      sec = 'build';
      buildP = (barInCycle - 16 + barPhase) / 8;
    } else if (barInCycle < 40) {
      sec = 'drop';
    } else {
      sec = 'break';
    }

    A.section = sec;
    A.bpm = bpm;
    A.beatPhase = ph;
    A.barPhase = barPhase;
    A.progress = fract(t / SIM_CYCLE_S);

    // Onset scheduling per section
    const hasKick = sec === 'calm' || sec === 'drop' || (sec === 'build' && buildP < 0.78) || (sec === 'intro' && (bi & 1) === 0);
    const snareStep = sec === 'build'
      ? (buildP > 0.72 ? 4 : buildP > 0.4 ? 2 : 1)
      : 0.5;
    const hatStep = sec === 'drop' ? 4 : sec === 'break' ? 1 : 2;

    const beatChanged = bi !== simLastBeat;
    if (beatChanged) {
      simLastBeat = bi;
      if (hasKick) {
        A.beat = true;
        A.kick.hit = true;
      } else if (sec === 'build' || sec === 'break') {
        // Keep gentle visual beat pulse during non-kick bars
        A.beat = (bi & 1) === 0;
      }
    }

    const sIdx = Math.floor(beatF * snareStep);
    const sPh = fract(beatF * snareStep);
    const snareActive = sec === 'build' || ((bi & 1) === 1 && sec !== 'intro' && sec !== 'break');
    if (sIdx !== simLastSnare) {
      simLastSnare = sIdx;
      if (snareActive) A.snare.hit = true;
    }

    const hIdx = Math.floor(beatF * hatStep + 0.5);
    const hPh = fract(beatF * hatStep + 0.5);
    if (hIdx !== simLastHat) {
      simLastHat = hIdx;
      A.hat.hit = true;
    }

    const kickEnv = hasKick ? Math.exp(-ph * 6) : 0;
    const snEnv = snareActive ? Math.exp(-sPh * 9) : 0;
    const hatEnv = Math.exp(-hPh * 12);
    const bar4 = barIdx % 4;

    if (sec === 'calm') {
      // Exact v1 baseline energy profile so initial / calm views match v1 closely
      A.sub = clamp(0.18 + 0.58 * kickEnv + 0.06 * n3(t * 0.22, 0.7, 0));
      A.bass = clamp(0.22 + 0.62 * kickEnv + 0.08 * n3(t * 0.3, 1.5, 0));
      A.lowMid = clamp(0.38 + 0.18 * Math.sin(t * 0.6 + bar4) + 0.14 * kickEnv + 0.1 * n3(t * 0.4, 3, 0));
      A.mid = clamp(0.4 + 0.28 * n3(t * 0.18, 5, 1) + 0.2 * snEnv + 0.08 * Math.sin(t * 0.9));
      A.highMid = clamp(0.26 + 0.24 * snEnv + 0.2 * hatEnv + 0.1 * n3(t * 0.5, 6, 1));
      A.high = clamp(0.22 + 0.38 * hatEnv + 0.22 * snEnv + 0.1 * n3(t * 0.7, 7, 2));
      A.air = clamp(0.14 + 0.3 * hatEnv + 0.08 * n3(t * 0.9, 9, 2));
    } else if (sec === 'intro') {
      A.sub = clamp(0.08 + 0.28 * kickEnv + 0.04 * n3(t * 0.2, 0.7, 0));
      A.bass = clamp(0.1 + 0.32 * kickEnv + 0.05 * n3(t * 0.25, 1.5, 0));
      A.lowMid = clamp(0.22 + 0.14 * Math.sin(t * 0.4 + bar4) + 0.08 * n3(t * 0.3, 3, 0));
      A.mid = clamp(0.26 + 0.18 * n3(t * 0.15, 5, 1) + 0.06 * Math.sin(t * 0.7));
      A.highMid = clamp(0.14 + 0.15 * hatEnv + 0.06 * n3(t * 0.4, 6, 1));
      A.high = clamp(0.12 + 0.22 * hatEnv + 0.06 * n3(t * 0.6, 7, 2));
      A.air = clamp(0.1 + 0.18 * hatEnv + 0.05 * n3(t * 0.8, 9, 2));
    } else if (sec === 'build') {
      const kScale = buildP > 0.78 ? 0.15 : 0.75;
      A.sub = clamp(0.12 + 0.35 * kickEnv * kScale);
      A.bass = clamp(0.18 + 0.42 * kickEnv * kScale + 0.12 * buildP);
      A.lowMid = clamp(0.34 + 0.28 * buildP + 0.12 * Math.sin(t * 0.9 + bar4));
      A.mid = clamp(0.42 + 0.38 * buildP + 0.24 * snEnv);
      A.highMid = clamp(0.32 + 0.46 * buildP + 0.3 * snEnv);
      A.high = clamp(0.28 + 0.48 * buildP + 0.34 * snEnv + 0.22 * hatEnv);
      A.air = clamp(0.2 + 0.55 * buildP + 0.25 * hatEnv);
    } else if (sec === 'drop') {
      A.sub = clamp(0.36 + 0.64 * kickEnv + 0.08 * n3(t * 0.35, 0.7, 0));
      A.bass = clamp(0.38 + 0.62 * kickEnv + 0.1 * n3(t * 0.4, 1.5, 0));
      A.lowMid = clamp(0.54 + 0.22 * Math.sin(t * 0.8 + bar4) + 0.22 * kickEnv + 0.1 * n3(t * 0.5, 3, 0));
      A.mid = clamp(0.58 + 0.28 * n3(t * 0.24, 5, 1) + 0.28 * snEnv + 0.1 * Math.sin(t * 1.2));
      A.highMid = clamp(0.46 + 0.34 * snEnv + 0.28 * hatEnv + 0.12 * n3(t * 0.6, 6, 1));
      A.high = clamp(0.38 + 0.44 * hatEnv + 0.3 * snEnv + 0.12 * n3(t * 0.8, 7, 2));
      A.air = clamp(0.28 + 0.42 * hatEnv + 0.12 * n3(t * 1.1, 9, 2));
    } else {
      // break
      A.sub = clamp(0.08 + 0.08 * Math.sin(t * 0.5));
      A.bass = clamp(0.12 + 0.1 * Math.sin(t * 0.45) + 0.05 * n3(t * 0.2, 1.5, 0));
      A.lowMid = clamp(0.32 + 0.2 * Math.sin(t * 0.35 + bar4) + 0.1 * n3(t * 0.25, 3, 0));
      A.mid = clamp(0.36 + 0.22 * n3(t * 0.15, 5, 1) + 0.1 * Math.sin(t * 0.6));
      A.highMid = clamp(0.2 + 0.14 * hatEnv + 0.08 * n3(t * 0.4, 6, 1));
      A.high = clamp(0.14 + 0.2 * hatEnv + 0.06 * n3(t * 0.5, 7, 2));
      A.air = clamp(0.12 + 0.16 * hatEnv + 0.06 * n3(t * 0.7, 9, 2));
    }

    A.kick.strength = clamp(kickEnv * (sec === 'drop' ? 1.0 : sec === 'calm' ? 0.85 : 0.6));
    A.snare.strength = clamp(snEnv * (sec === 'build' ? 0.5 + 0.5 * buildP : 0.85));
    A.hat.strength = clamp(hatEnv * (sec === 'drop' ? 0.95 : 0.7));

    A.level = clamp(A.bass * 0.38 + A.lowMid * 0.24 + A.mid * 0.24 + A.high * 0.14);
    if (!avgInit) {
      A.avgLevel = A.level;
      avgInit = true;
    } else {
      A.avgLevel += (A.level - A.avgLevel) * Math.min(1, dt * 0.12);
    }

    // 128-bin log spectrum
    const bands = [A.sub, A.bass, A.lowMid, A.mid, A.highMid, A.high, A.air];
    const gains = [0.95, 1.0, 0.85, 0.78, 0.72, 0.64, 0.55];
    for (let i = 0; i < 128; i++) {
      let v = 0;
      for (let k = 0; k < 7; k++) v += bands[k] * SIM_W[k][i] * gains[k];
      A.spectrum[i] = clamp(v * (0.82 + 0.25 * n3(i * 0.18, t * 3, 0)));
    }

    // 2048-sample normalized waveform (-1..1)
    const amp = 0.32 + 0.56 * A.level;
    for (let i = 0; i < 2048; i++) {
      A.waveform[i] = clamp(
        amp * (
          0.55 * Math.sin(i * 0.012 + t * 3) * (0.3 + 0.7 * kickEnv) +
          0.3 * Math.sin(i * 0.05 + t * 7) +
          0.15 * Math.sin(i * 0.21 + t * 11) * A.high
        ),
        -1,
        1
      );
    }
  }

  function update(t, dt) {
    A.beat = false;
    A.drop = false;
    A.kick.hit = false;
    A.snare.hit = false;
    A.hat.hit = false;
    A.mode = mode;
    A.playing = liveSignal;

    const live = !!analyser;
    if (live) {
      updateLive(t, dt);
      if (rawWave.some(sample => Math.abs(sample) > 0.00001)) lastSound = t;
      if (t - lastSound > 2) return idle();

    } else {
      return idle();
    }

    // Fire `drop` event on the exact transition frame into 'drop'
    // (Also fires once on initial entry when `&section=drop` is forced.)
    if (A.section === 'drop' && (prevSection !== 'drop' || (forcedSection === 'drop' && !forcedEntered))) {
      A.drop = true;
      forcedEntered = true;
    }
    prevSection = A.section;

    if (A.beat) {
      A.beatCount++;
      A.pulse = 1;
    } else {
      A.pulse = Math.max(0, A.pulse - dt * 3.2);
    }

    if (root.DotVizLyrics) root.DotVizLyrics.onFrame(A);

    return A;
  }

  function setForcedSection(sec) {
    forcedSection = sec && VALID_SECTIONS.has(sec) ? sec : null;
    forcedEntered = false;
    if (forcedSection) {
      prevSection = forcedSection === 'drop' ? 'build' : forcedSection;
    }
  }

  let lastSound = -Infinity;
  let liveSignal = false;
  function idle() {
    return { ...A, mode: 'idle', playing: false, section: 'calm', bpm: 0,
      sub: 0, bass: 0, lowMid: 0, mid: 0, highMid: 0, high: 0, air: 0,
      level: 0, avgLevel: 0, pulse: 0, beat: false, drop: false, beatPhase: 0, barPhase: 0,
      kick: { hit: false, strength: 0 }, snare: { hit: false, strength: 0 }, hat: { hit: false, strength: 0 },
      spectrum: emptySpectrum, waveform: emptyWaveform };
  }
  const emptySpectrum = new Float32Array(128);
  const emptyWaveform = new Float32Array(2048);
  root.DotVizAudio = {
    update, idle,
    attach(context, node) {
      SR = context.sampleRate;
      computeSpecEdges();
      analyser = node;
      mode = 'live';
      liveSignal = true;
    },
    fixture(t, section) {
      if (section !== forcedSection) setForcedSection(section);
      A.beat = A.kick.hit = A.snare.hit = A.hat.hit = false;
      updateSimulated(t, 1 / 60);
      A.drop = A.section === 'drop' && !forcedEntered;
      if (A.drop) forcedEntered = true;
      if (A.beat) A.beatCount++;
      A.pulse = A.beat ? 1 : Math.max(0, A.pulse - 3.2 / 60);
      return A;
    }
  };
})(window);
