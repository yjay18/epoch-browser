// Live visualization analysis and deterministic screenshot input.
(function (root) {
  'use strict';

  const U = root.EpochViz.util;
  const clamp = U.clamp;
  const fract = U.fract;
  const n3 = U.noise3;

  const VALID_SECTIONS = new Set(['intro', 'build', 'drop', 'break', 'calm']);

  // 7 frequency band edges (Hz)
  const BAND_RANGES = [
    [20, 62],      // sub
    [45, 150],     // bass (kick fundamental + bassline)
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
    vocal: { hit: false, strength: 0 },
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

  const rawDb = new Float32Array(1024);
  const rawFreq = new Uint8Array(1024);
  const rawWave = new Float32Array(2048);
  const mag = new Float32Array(1024);
  const logMag = new Float32Array(1024);
  const prevLogMag = new Float32Array(1024);
  const specEdges = new Float32Array(129);
  const bandBins = new Uint16Array(14);
  let kickI0 = 1, kickI1 = 6, snareB0 = 8, snareB1 = 19, snareS0 = 52, snareS1 = 300, hatI0 = 280, hatI1 = 680;
  let vocalI0 = 11, vocalI1 = 150;
  let lpAlpha = 0.02;

  function hzBin(hz) {
    return Math.max(1, Math.min(1023, Math.round(hz / (SR / 2048))));
  }

  function computeSpecEdges() {
    const binHz = SR / 2048;
    for (let i = 0; i <= 128; i++) {
      const hz = 30 * Math.pow(14000 / 30, i / 128);
      specEdges[i] = clamp(hz / binHz, 1, 1023);
    }
    for (let k = 0; k < 7; k++) {
      const i0 = hzBin(BAND_RANGES[k][0]);
      const i1 = Math.max(i0 + 1, Math.min(1024, Math.round(BAND_RANGES[k][1] / binHz)));
      bandBins[k * 2] = i0;
      bandBins[k * 2 + 1] = i1;
    }
    kickI0 = hzBin(35); kickI1 = Math.max(kickI0 + 2, hzBin(115));
    snareB0 = hzBin(170); snareB1 = Math.max(snareB0 + 2, hzBin(420));
    snareS0 = hzBin(2100); snareS1 = Math.max(snareS0 + 4, hzBin(5800));
    hatI0 = hzBin(7000); hatI1 = Math.max(hatI0 + 4, hzBin(15500));
    vocalI0 = Math.max(2, hzBin(250)); vocalI1 = Math.min(1022, Math.max(vocalI0 + 6, hzBin(3500)));
    const rc = 1 / (2 * Math.PI * 110);
    lpAlpha = (1 / SR) / (rc + 1 / SR);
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

  // Adaptive AGC & onset tracking state (live Web Audio)
  let globalPeak = 0.08, onsetPeak = 0;
  let lpPeak = 0.08, hpPeak = 0.04;
  const bandPeak = new Float32Array(7).fill(0.03);
  const sm = new Float32Array(7).fill(0);
  const bandE = new Float32Array(7).fill(0);

  const HIST_N = 48; // ~0.8s sliding history for local adaptive onset thresholds
  const kHist = new Float32Array(HIST_N);
  const sHist = new Float32Array(HIST_N);
  const hHist = new Float32Array(HIST_N);
  const vHist = new Float32Array(HIST_N);
  const sortTmp = new Float32Array(HIST_N);
  let histPos = 0, histFill = 0;

  let prevLpTail = 0, prevHpTail = 0;
  let prevKSig = 0, prevSSig = 0, prevHSig = 0, prevVSig = 0;
  let lastKickT = -10, lastSnareT = -10, lastHatT = -10, lastVocalT = -10, lastBeatT = -10, lastDropT = -10;
  let hasPrevSpec = false;

  // Autocorrelation tempo tracker (6s ring buffer at ~60 Hz)
  const OSF_N = 360;
  const osfRing = new Float32Array(OSF_N);
  const osfTimes = new Float64Array(OSF_N);
  let prevOsf = 0, olderOsf = 0;
  let osfPos = 0, osfFill = 0, osfTick = 0;
  let estBpm = 120, bpmLocked = false;
  let liveBeatPhase = 0;
  let liveBeatIdx = 0;

  // Section tracking (live & simulated)
  let avgInit = false;
  let shortE = 0, medE = 0, shortBass = 0, medBass = 0, hiDensity = 0, snareDensity = 0;
  const BASS_WIN = 72; // ~1.2s recent minimum bass tracker (catches pre-drop breaths)
  const bassWin = new Float32Array(BASS_WIN).fill(0.5);
  let bassWinPos = 0;
  let liveElapsed = 0;
  let sectionAge = 0;
  let prevSection = 'calm';
  let simLastBeat = -1;
  let simLastSnare = -1;
  let simLastHat = -1;
  let forcedEntered = false;
  let fixtureSection = null;
  let fixtureTime = -1;

  function resetLiveState() {
    globalPeak = 0.08; onsetPeak = 0; lpPeak = 0.08; hpPeak = 0.04;
    bandPeak.fill(0.03);
    sm.fill(0);
    kHist.fill(0); sHist.fill(0); hHist.fill(0); vHist.fill(0);
    histPos = 0; histFill = 0;
    prevLogMag.fill(0);
    prevLpTail = 0; prevHpTail = 0;
    prevKSig = 0; prevSSig = 0; prevHSig = 0; prevVSig = 0;
    lastKickT = -10; lastSnareT = -10; lastHatT = -10; lastVocalT = -10; lastBeatT = -10; lastDropT = -10;
    hasPrevSpec = false;
    prevOsf = olderOsf = 0; osfRing.fill(0); osfPos = 0; osfFill = 0; osfTick = 0;
    estBpm = 120; bpmLocked = false;
    liveBeatPhase = 0; liveBeatIdx = 0;
    avgInit = false;
    shortE = 0; medE = 0; shortBass = 0; medBass = 0; hiDensity = 0; snareDensity = 0;
    bassWin.fill(0.5); bassWinPos = 0;
    liveElapsed = 0; sectionAge = 0; prevSection = 'calm';
    A.section = 'calm'; A.beatCount = 0; A.pulse = 0;
    A.kick.strength = 0; A.snare.strength = 0; A.hat.strength = 0; A.vocal.strength = 0;
  }

  // Parseval-correct band energy: sqrt(sum(mag[i]^2)), invariant to bin count
  function bandEnergy(i0, i1) {
    let s = 0;
    for (let i = i0; i < i1; i++) {
      const m = mag[i];
      s += m * m;
    }
    return Math.sqrt(s);
  }

  // Positive log-spectral flux normalized by sqrt(binCount) so wide & narrow bands stay balanced
  function bandPosFlux(i0, i1) {
    let s = 0;
    for (let i = i0; i < i1; i++) {
      const d = logMag[i] - prevLogMag[i];
      if (d > 0) s += d;
    }
    return s / Math.sqrt(Math.max(1, i1 - i0));
  }

  function histStats(buf, len) {
    if (len <= 0) return { mean: 0, med: 0 };
    let sum = 0;
    for (let i = 0; i < len; i++) {
      const v = buf[i];
      sum += v;
      sortTmp[i] = v;
    }
    for (let i = 1; i < len; i++) {
      const v = sortTmp[i];
      let j = i - 1;
      while (j >= 0 && sortTmp[j] > v) { sortTmp[j + 1] = sortTmp[j]; j--; }
      sortTmp[j + 1] = v;
    }
    return { mean: sum / len, med: sortTmp[len >> 1] };
  }

  function estimateBpm() {
    const N = osfFill;
    if (N < 90) return;
    const elapsed = osfTimes[(osfPos - 1 + OSF_N) % OSF_N] - osfTimes[(osfPos - N + OSF_N) % OSF_N];
    const fps = (N - 1) / elapsed;
    const minLag = Math.max(12, Math.floor((60 * fps) / 172));
    const maxLag = Math.min(Math.floor(N * 0.48), Math.ceil((60 * fps) / 72));
    if (maxLag <= minLag + 2) return;

    let mu = 0;
    for (let i = 0; i < N; i++) mu += osfRing[(osfPos - 1 - i + OSF_N) % OSF_N];
    mu /= N;
    let norm = 0;
    for (let i = 0; i < N; i++) {
      const d = osfRing[(osfPos - 1 - i + OSF_N) % OSF_N] - mu;
      norm += d * d;
    }
    if (norm < 1e-6) return;

    const maxCalc = Math.min(N - 10, maxLag * 4);
    const acf = new Float32Array(maxCalc + 2);
    for (let lag = Math.max(8, minLag >> 1); lag <= maxCalc; lag++) {
      let s = 0;
      const cnt = N - lag;
      for (let i = 0; i < cnt; i++) {
        const a = osfRing[(osfPos - 1 - i + OSF_N) % OSF_N] - mu;
        const b = osfRing[(osfPos - 1 - i - lag + OSF_N * 2) % OSF_N] - mu;
        s += a * b;
      }
      acf[lag] = Math.max(0, s / (norm * (cnt / N)));
    }

    let bestLag = -1, bestScore = 0, scoreSum = 0, scoreCnt = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (acf[lag] <= 0.05) continue;
      const bpm = (60 * fps) / lag;
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 110) / 0.85, 2));
      let num = acf[lag], den = 1.0;
      if (lag * 2 <= maxCalc) { num += 0.70 * acf[lag * 2]; den += 0.70; }
      if (lag * 4 <= maxCalc) { num += 0.65 * acf[lag * 4]; den += 0.65; }
      const sc = (num / den) * prior;
      scoreSum += sc;
      scoreCnt++;
      if (sc > bestScore) { bestScore = sc; bestLag = lag; }
    }
    if (bestLag < 0 || !scoreCnt) return;
    const avgScore = scoreSum / scoreCnt;
    if (bestScore < 0.08 || bestScore < avgScore * 1.32) return;

    let exactLag = bestLag;
    if (bestLag > minLag && bestLag < maxLag) {
      const y0 = acf[bestLag - 1], y1 = acf[bestLag], y2 = acf[bestLag + 1];
      const den = y0 - 2 * y1 + y2;
      if (Math.abs(den) > 1e-6) exactLag = bestLag + clamp(0.5 * (y0 - y2) / den, -0.5, 0.5);
    }
    const targetBpm = clamp((60 * fps) / exactLag, 72, 172);
    if (!bpmLocked) {
      estBpm = targetBpm;
      bpmLocked = true;
    } else {
      const rate = Math.abs(targetBpm - estBpm) / Math.max(60, estBpm) > 0.16 ? 0.10 : 0.22;
      estBpm += (targetBpm - estBpm) * rate;
    }
  }

  function updateLiveSection(t, dt, kickHit) {
    liveElapsed += dt;
    sectionAge += dt;

    shortE += (A.level - shortE) * Math.min(1, dt * 2.0);
    medE += (A.level - medE) * Math.min(1, dt * 0.28);
    shortBass += (A.bass - shortBass) * Math.min(1, dt * 1.8);
    medBass += (A.bass - medBass) * Math.min(1, dt * 0.30);
    hiDensity = Math.max(0, hiDensity - dt * 1.5) + (A.snare.hit ? 1.15 : 0) + (A.hat.hit ? 0.30 : 0);
    snareDensity = Math.max(0, snareDensity - dt * 1.45) + (A.snare.hit ? 1.0 : 0);

    bassWin[bassWinPos] = shortBass;
    bassWinPos = (bassWinPos + 1) % BASS_WIN;
    let minBassRecent = 1;
    for (let i = 0; i < BASS_WIN; i++) if (bassWin[i] < minBassRecent) minBassRecent = bassWin[i];

    let next = A.section;
    const quiet = A.level < 0.05;
    const sinceKick = t - lastKickT;
    const canDrop = A.section !== 'drop' && liveElapsed > 3.5 && t - lastDropT > 5.0;

    if (
      canDrop &&
      kickHit &&
      A.bass > 0.58 &&
      A.level > 0.28 &&
      (
        (minBassRecent < 0.16 && (A.section === 'build' || A.section === 'break' || sinceKick > 0.7)) ||
        (A.section === 'build' && sectionAge > 2.2 && A.bass > medBass * 1.45 && A.level > medE * 1.12)
      )
    ) {
      next = 'drop';
      lastDropT = t;
    } else if (quiet && sectionAge > 0.65 && A.section !== 'build') {
      next = 'break';
    } else if (liveElapsed < 2.8) {
      next = shortE < 0.30 && shortBass < 0.25 ? 'intro' : 'calm';
    } else if (A.section === 'drop') {
      if (sectionAge > 2.2 && ((sinceKick > 1.15 && shortBass < 0.34) || shortE < medE * 0.60)) {
        next = 'break';
      } else if (sectionAge > 2.4 && shortBass < medBass * 0.62 && hiDensity > 2.8) {
        next = 'build';
      }
    } else if (
      A.section !== 'build' &&
      sectionAge > 1.2 &&
      (
        (snareDensity > 2.2 && (A.mid + A.highMid + A.high) / 3 > 0.28) ||
        (shortBass < medBass * 0.72 && (A.mid + A.highMid) * 0.5 > 0.38 && hiDensity > 1.5)
      )
    ) {
      next = 'build';
    } else if (A.section === 'build') {
      if (sectionAge > 2.5 && !quiet && hiDensity < 0.9 && shortE < medE * 0.85) {
        next = sinceKick > 1.4 ? 'break' : 'calm';
      }
    } else if (A.section === 'break') {
      if (sectionAge > 3.0 && shortE > 0.35 && sinceKick < 0.9) {
        next = 'calm';
      }
    } else if (A.section === 'intro') {
      if (liveElapsed >= 2.8 || shortE >= 0.40) {
        next = 'calm';
      }
    }

    if (next !== A.section) {
      A.section = next;
      sectionAge = 0;
    }
  }

  function updateLive(t, dt) {
    if (typeof analyser.getFloatFrequencyData === 'function') {
      analyser.getFloatFrequencyData(rawDb);
      for (let i = 0; i < 1024; i++) {
        const db = rawDb[i];
        const m = db > -110 && Number.isFinite(db) ? Math.pow(10, db / 20) : 0;
        mag[i] = m;
      }
    } else {
      analyser.getByteFrequencyData(rawFreq);
      for (let i = 0; i < 1024; i++) {
        const v = rawFreq[i] / 255;
        const m = v > 0 ? Math.pow(10, (-100 + v * 70) / 20) : 0;
        mag[i] = m;
      }
    }
    analyser.getFloatTimeDomainData(rawWave);

    // Zero-FFT-lag trailing 512-sample time-domain sub-bands (~10.6ms at 48kHz)
    let lpState = 0;
    const warmStart = 1408, tailStart = 1536;
    for (let i = warmStart; i < tailStart; i++) lpState += (rawWave[i] - lpState) * lpAlpha;
    let tailSum = 0, lpSum = 0, hpSum = 0;
    let prevW = rawWave[tailStart - 1];
    for (let i = tailStart; i < 2048; i++) {
      const w = rawWave[i];
      tailSum += w * w;
      lpState += (w - lpState) * lpAlpha;
      lpSum += lpState * lpState;
      const d = w - prevW;
      prevW = w;
      hpSum += d * d;
    }
    const tailRms = Math.sqrt(tailSum / 512);
    const lpTailRms = Math.sqrt(lpSum / 512);
    const hpTailRms = Math.sqrt(hpSum / 512);

    if (lpTailRms > 0.002) lpPeak = clamp(lpPeak + (lpTailRms - lpPeak) * Math.min(1, dt * (lpTailRms > lpPeak ? 2.5 : 0.16)), 0.015, 1.0);
    if (hpTailRms > 0.001) hpPeak = clamp(hpPeak + (hpTailRms - hpPeak) * Math.min(1, dt * (hpTailRms > hpPeak ? 2.5 : 0.18)), 0.008, 1.0);

    // Parseval-correct band energies + balanced per-band & global slow AGC
    let totalSq = 0;
    for (let k = 0; k < 7; k++) {
      const e = bandEnergy(bandBins[k * 2], bandBins[k * 2 + 1]);
      bandE[k] = e;
      totalSq += e * e;
    }
    const frameTotal = Math.sqrt(totalSq);
    if (frameTotal > 0.004) {
      const gRate = frameTotal > globalPeak ? 1.8 : 0.14;
      globalPeak = clamp(globalPeak + (frameTotal - globalPeak) * Math.min(1, dt * gRate), 0.02, 4.0);
    }

    onsetPeak = Math.max(frameTotal, onsetPeak * Math.exp(-dt * 0.65));
    const onsetScale = 8 / Math.max(0.002, onsetPeak);
    for (let i = 0; i < mag.length; i++) logMag[i] = Math.log1p(mag[i] * onsetScale);

    const atkAlpha = 1 - Math.exp(-dt * 45);
    const kTailDelta = Math.max(0, (lpTailRms - prevLpTail) / Math.max(0.04, lpPeak));
    const hTailDelta = Math.max(0, (hpTailRms - prevHpTail) / Math.max(0.02, hpPeak));

    for (let k = 0; k < 7; k++) {
      const e = bandE[k];
      if (e > 0.002) {
        const pRate = e > bandPeak[k] ? 2.6 : 0.18;
        bandPeak[k] = clamp(bandPeak[k] + (e - bandPeak[k]) * Math.min(1, dt * pRate), 0.01, 3.0);
      }
      // Preserve macro-dynamics (global floor) while keeping mid/high lively (per-band peak)
      const ref = Math.max(0.008, bandPeak[k] * 0.88 + globalPeak * 0.10);
      let x = e / ref;
      // Add crisp transient lift without letting sustained sub pin the band at 1.0
      if (k === 1) x = x * 0.72 + kTailDelta * 1.15;
      else if (k === 0) x = x * 0.78 + kTailDelta * 0.75;
      else if (k === 5 || k === 6) x = x * 0.78 + hTailDelta * 0.85;
      else x = x * 0.88;
      // Dynamic power curve: steady sustain sits ~0.45..0.62, transients punch cleanly to 0.95..1.0
      const v = tailRms < 0.0005 ? 0 : clamp(Math.pow(clamp(x, 0, 1.35) / 1.12, 1.45));
      const relRate = k <= 1 ? 12.5 : k >= 5 ? 16 : 10;
      const alpha = v > sm[k] ? atkAlpha : 1 - Math.exp(-dt * relRate);
      sm[k] += (v - sm[k]) * alpha;
    }

    A.sub = sm[0];
    A.bass = sm[1];
    A.lowMid = sm[2];
    A.mid = sm[3];
    A.highMid = sm[4];
    A.high = sm[5];
    A.air = sm[6];

    // Multi-band onset signals (per-bin positive log-spectral flux + normalized low/high trailing edge)
    const kSpec = hasPrevSpec ? bandPosFlux(kickI0, kickI1) : 0;
    const kSig = kSpec * 1.0 + kTailDelta * 0.55;

    const sBody = hasPrevSpec ? bandPosFlux(snareB0, snareB1) : 0;
    const sSnap = hasPrevSpec ? bandPosFlux(snareS0, snareS1) : 0;
    const sSig = sBody * 0.22 + sSnap * 0.78;

    const hSpec = hasPrevSpec ? bandPosFlux(hatI0, hatI1) : 0;
    const hSig = hSpec * 1.0 + hTailDelta * 0.45;

    prevLpTail = lpTailRms;
    prevHpTail = hpTailRms;

    // Local adaptive thresholds from 0.8s sliding history
    const kSt = histStats(kHist, histFill);
    const sSt = histStats(sHist, histFill);
    const hSt = histStats(hHist, histFill);
    const kThr = Math.max(0.085, kSt.mean * 1.85 + kSt.med * 0.80 + 0.040);
    const sThr = Math.max(0.055, sSt.mean * 1.85 + sSt.med * 0.65 + 0.028);
    const hThr = Math.max(0.036, hSt.mean * 1.65 + hSt.med * 0.60 + 0.018);

    const activeAudio = tailRms > 0.002;
    const beatDur = 60 / clamp(estBpm, 72, 172);

    // Kick detection: strong 35-115 Hz spectral flux + sharp low transient (blocks snare bleed & limiter-release swells)
    const kickPresent = bandE[1] > onsetPeak * 0.28 && kSpec > 0.058 && (kTailDelta > 0.085 || kSpec > 0.145) && (kSpec > sSnap * 0.65 || kTailDelta > 0.16);
    if (
      activeAudio &&
      kickPresent &&
      kSig > kThr &&
      kSig >= prevKSig * 0.86 &&
      t - lastKickT > 0.21
    ) {
      A.kick.hit = true;
      A.kick.strength = clamp(0.48 + (kSig / Math.max(kThr, 0.04) - 1) * 0.52);
      lastKickT = t;
    } else {
      A.kick.strength = Math.max(0, A.kick.strength * Math.exp(-dt * 8.5));
      if (A.kick.strength < 0.01) A.kick.strength = 0;
    }

    // Snare detection: broadband 2.1-5.8 kHz crack + 170-420 Hz body, rejects pure hi-hat & pure kick clicks
    const recentKick = A.kick.hit || (t - lastKickT < 0.055);
    const notPureHat = sSnap > hSpec * 0.68 || sBody > 0.040;
    const notPureKick = !recentKick || (sSnap > 0.16 && sSnap > kSpec * 0.72);
    const snarePresent = sSnap > 0.042 && notPureHat && notPureKick && (bandE[4] + bandE[5]) > onsetPeak * 0.055;
    if (
      activeAudio &&
      snarePresent &&
      sSig > sThr &&
      sSig >= prevSSig * 0.85 &&
      t - lastSnareT > 0.10
    ) {
      A.snare.hit = true;
      A.snare.strength = clamp(0.45 + (sSig / Math.max(sThr, 0.03) - 1) * 0.55);
      lastSnareT = t;
    } else {
      A.snare.strength = Math.max(0, A.snare.strength * Math.exp(-dt * 10.0));
      if (A.snare.strength < 0.01) A.snare.strength = 0;
    }

    // Hi-hat detection: crisp 7-15.5 kHz transient, rejects snare broadband burst bleed
    const snareBleed = (A.snare.hit || t - lastSnareT < 0.045) && hSpec < sSnap * 1.25;
    if (
      activeAudio &&
      !snareBleed &&
      hSpec > 0.022 &&
      hSig > hThr &&
      hSig >= prevHSig * 0.85 &&
      t - lastHatT > 0.075
    ) {
      A.hat.hit = true;
      A.hat.strength = clamp(0.38 + (hSig / Math.max(hThr, 0.02) - 1) * 0.55);
      lastHatT = t;
    } else {
      A.hat.strength = Math.max(0, A.hat.strength * Math.exp(-dt * 14.0));
      if (A.hat.strength < 0.01) A.hat.strength = 0;
    }

    // Vocal onset detection: 250-3500 Hz tonal positive log-spectral flux, suppressing drums.
    let vFlux = 0, vSum = 0, vPeak = 0, rising = 0, peakRise = 0, secondRise = 0, firstBin = 0, secondBin = 0;
    if (hasPrevSpec) {
      for (let i = vocalI0; i < vocalI1; i++) {
        const cur = logMag[i];
        vSum += cur;
        if (cur > vPeak) vPeak = cur;
        const d = cur - prevLogMag[i];
        if (d > 0) {
          const nb = 0.5 * (logMag[i - 2] + logMag[i + 2]);
          rising += d;
          if (cur >= logMag[i - 1] && cur >= logMag[i + 1]) {
            const peak = Math.min(d, Math.max(0, cur - nb) * 2);
            if (peak > peakRise) {
              secondRise = peakRise; secondBin = firstBin;
              peakRise = peak; firstBin = i;
            } else if (peak > secondRise) {
              secondRise = peak; secondBin = i;
            }
          }
          const tonal = cur > nb ? 1 + Math.min(2.0, (cur - nb) * 2.5) : 0.35;
          vFlux += d * tonal;
        }
      }
    }
    const vCount = Math.max(1, vocalI1 - vocalI0);
    const vMean = vSum / vCount;
    const vTonality = vMean > 1e-4 ? clamp((vPeak / vMean - 1.3) / 2.2, 0.15, 1.0) : 0;
    // A fading vowel can leave strong harmonics in an otherwise falling
    // spectrum. Score how much of the *new* energy has a local peak. Bass
    // and a simultaneous voice are allowed to rise together (§273).
    const concentration = rising > 0 ? (peakRise + secondRise) / rising : 0;
    const newTone = Math.min(vTonality, 4 * concentration);
    const vSig = (vFlux / Math.sqrt(vCount)) * (0.35 + 0.65 * newTone);
    const vSt = histStats(vHist, histFill);
    const vThr = Math.max(0.055, vSt.mean * 1.65 + vSt.med * 0.70 + 0.030);
    // A simultaneous snare can swamp the share of total flux. Two strong
    // low peaks spaced by a vocal fundamental remain useful even then.
    const spacing = Math.abs(firstBin - secondBin);
    const lowPair = vTonality > 0.8 && secondRise > 0.2 && spacing >= hzBin(90) &&
      spacing <= hzBin(480) && Math.min(firstBin, secondBin) <= 4 * spacing && Math.max(firstBin, secondBin) <= hzBin(1350);
    const clearVoice = lowPair || (vTonality > 0.8 && concentration > 0.15 && secondRise > 0.2 * peakRise);
    const drumKick = (A.kick.hit || t - lastKickT < 0.045) && !clearVoice && !(vTonality > 0.48 && vSig > Math.max(0.14, kSpec * 0.60));
    const drumSnare = (A.snare.hit || t - lastSnareT < 0.055) && !clearVoice && !(vTonality > 0.65 && vSig > Math.max(0.22, sSnap * 1.35));
    const drumHat = (A.hat.hit || t - lastHatT < 0.035) && !lowPair && vSig < hSpec * 0.9;
    const voiceBand = (bandE[2] + bandE[3] + bandE[4]) > onsetPeak * 0.06;
    if (
      activeAudio &&
      voiceBand &&
      !drumKick &&
      !drumSnare &&
      !drumHat &&
      vSig > vThr &&
      (vSig >= prevVSig * 0.85 || clearVoice) &&
      t - lastVocalT > 0.095
    ) {
      A.vocal.hit = true;
      A.vocal.strength = clamp(0.45 + (vSig / Math.max(vThr, 0.03) - 1) * 0.50);
      lastVocalT = t;
    } else {
      A.vocal.strength = Math.max(0, A.vocal.strength * Math.exp(-dt * 10.0));
      if (A.vocal.strength < 0.01) A.vocal.strength = 0;
    }

    // Update sliding onset histories & previous spectrum
    kHist[histPos] = kSig;
    sHist[histPos] = sSig;
    hHist[histPos] = hSig;
    vHist[histPos] = vSig;
    histPos = (histPos + 1) % HIST_N;
    if (histFill < HIST_N) histFill++;
    prevKSig = kSig; prevSSig = sSig; prevHSig = hSig; prevVSig = vSig;
    prevLogMag.set(logMag);
    hasPrevSpec = true;

    // Composite onset strength -> autocorrelation BPM estimator (sharp kick + snare impulses)
    const osfVal = activeAudio
      ? (A.kick.hit ? 1.8 : 0) + (A.snare.hit ? 1.4 : 0) + Math.max(0, kSig - kSt.med) * 1.2 + Math.max(0, sSig - sSt.med) * 1.0
      : 0;
    osfRing[osfPos] = (osfVal + 2 * prevOsf + olderOsf) / 4;
    osfTimes[osfPos] = t;
    olderOsf = prevOsf;
    prevOsf = osfVal;
    osfPos = (osfPos + 1) % OSF_N;
    if (osfFill < OSF_N) osfFill++;
    osfTick++;
    if (osfTick >= 15) {
      osfTick = 0;
      estimateBpm();
    }

    // Phase-locked beat & bar tracking (locks to BOTH kicks and backbeat snares!)
    A.bpm = estBpm;
    liveBeatPhase = liveBeatPhase + dt * (estBpm / 60);
    const wrapped = liveBeatPhase >= 1;
    if (wrapped) {
      liveBeatPhase = fract(liveBeatPhase);
      liveBeatIdx++;
    }

    const signedErr = liveBeatPhase > 0.5 ? liveBeatPhase - 1 : liveBeatPhase;
    if (A.kick.hit) {
      if (Math.abs(signedErr) < 0.34) {
        liveBeatPhase = fract(liveBeatPhase - signedErr * 0.7);
      } else if (t - lastBeatT > beatDur * 0.85) {
        liveBeatPhase = 0;
        if (!wrapped) liveBeatIdx++;
      }
      if (t - lastBeatT > beatDur * 0.42) {
        A.beat = true;
        lastBeatT = t;
      }
    } else if (A.snare.hit && t - lastBeatT > beatDur * 0.55) {
      if (Math.abs(signedErr) < 0.30) {
        liveBeatPhase = fract(liveBeatPhase - signedErr * 0.45);
        A.beat = true;
        lastBeatT = t;
      } else if (t - lastKickT > beatDur * 1.1) {
        liveBeatPhase = 0;
        if (!wrapped) liveBeatIdx++;
        A.beat = true;
        lastBeatT = t;
      }
    } else if (wrapped && activeAudio && A.level > 0.16 && t - lastBeatT > beatDur * 0.72) {
      A.beat = true;
      lastBeatT = t;
    }

    A.beatPhase = liveBeatPhase;
    A.barPhase = fract(((liveBeatIdx & 3) + liveBeatPhase) / 4);

    // Log-binned 128-bin spectrum (0..1, unclipped + frequency-tilt balanced) and waveform (-1..1)
    const specRef = Math.max(0.015, globalPeak * 0.42);
    for (let i = 0; i < 128; i++) {
      let s = 0;
      const a = specEdges[i], b = specEdges[i + 1];
      if (b - a < 1) {
        const center = (a + b) / 2;
        const j = Math.floor(center);
        const m = mag[j] + (mag[Math.min(j + 1, 1023)] - mag[j]) * (center - j);
        s = m * m;
      } else {
        for (let j = Math.floor(a + 0.5); j - 0.5 < b; j++) {
          const width = Math.min(b, j + 0.5) - Math.max(a, j - 0.5);
          s += mag[j] ** 2 * width;
        }
      }
      const e = Math.sqrt(s);
      const tilt = 1 + (i / 128) * 1.4;
      A.spectrum[i] = tailRms < 0.0005 ? 0 : clamp(Math.log1p(3.2 * (e / specRef) * tilt) / Math.log1p(5.2));
    }
    for (let i = 0; i < 2048; i++) {
      A.waveform[i] = rawWave[i];
    }

    A.level = clamp(A.bass * 0.32 + A.lowMid * 0.18 + A.mid * 0.22 + A.highMid * 0.12 + A.high * 0.10 + A.sub * 0.06);
    if (!avgInit) {
      A.avgLevel = A.level;
      shortE = medE = A.level;
      shortBass = medBass = A.bass;
      avgInit = true;
    } else {
      A.avgLevel += (A.level - A.avgLevel) * Math.min(1, dt * 0.14);
    }

    updateLiveSection(t, dt, A.kick.hit);
  }

  // Procedural simulated signal: cycles 16 bars calm, 8 bars build, 16 bars drop, 8 bars break (48 bars @ 120 bpm = 96s)
  function updateSimulated(t, dt) {
    const bpm = 120;
    const beatF = t * (bpm / 60);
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

    const bands = [A.sub, A.bass, A.lowMid, A.mid, A.highMid, A.high, A.air];
    const gains = [0.95, 1.0, 0.85, 0.78, 0.72, 0.64, 0.55];
    for (let i = 0; i < 128; i++) {
      let v = 0;
      for (let k = 0; k < 7; k++) v += bands[k] * SIM_W[k][i] * gains[k];
      A.spectrum[i] = clamp(v * (0.82 + 0.25 * n3(i * 0.18, t * 3, 0)));
    }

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
    A.vocal.hit = false;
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

    if (A.section === 'drop' && (prevSection !== 'drop' || (forcedSection === 'drop' && !forcedEntered))) {
      A.drop = true;
      forcedEntered = true;
    }
    prevSection = A.section;

    if (A.beat) {
      A.beatCount++;
      A.pulse = 1;
    } else {
      A.pulse = Math.max(0, A.pulse * Math.exp(-dt * 7.5));
      if (A.pulse < 0.01) A.pulse = 0;
    }

    if (typeof root.EpochVizLyrics?.onFrame === 'function') root.EpochVizLyrics.onFrame(A);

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
      vocal: { hit: false, strength: 0 },
      spectrum: emptySpectrum, waveform: emptyWaveform };
  }
  const emptySpectrum = new Float32Array(128);
  const emptyWaveform = new Float32Array(2048);
  // Match the output device with one timer. Retiming the entire queue keeps
  // queued Bluetooth frames from playing after a switch to speakers.
  function createFrameQueue(receive, clock = root) {
    const queue = [];
    let delay = 0, timer;
    function cancel() {
      if (timer !== undefined) clock.clearTimeout(timer);
      timer = undefined;
    }
    function clear() { cancel(); queue.length = 0; }
    function flush() {
      timer = undefined;
      const now = clock.performance.now();
      let ready;
      while (queue.length) {
        const remaining = queue[0].at + delay - now;
        if (remaining > 0) {
          timer = clock.setTimeout(flush, Math.ceil(remaining));
          break;
        }
        ready = queue.shift();
      }
      // Events have cumulative counters. After a stall, draw the newest due
      // frame once instead of replaying every missed beat in a single paint.
      if (ready) receive(ready.value);
    }
    function setDelay(seconds) {
      const ms = Math.min(400, (Number(seconds) || 0) * 1000);
      const next = ms > 5 ? ms : 0;
      if (delay === next) return;
      delay = next;
      if (queue.length) { cancel(); flush(); }
    }
    function push(value) {
      if (!value?.audio) { clear(); receive(value); return; }
      if (!delay) { receive(value); return; }
      // At most 24 frames at 60 Hz and 400 ms, with a little scheduling slack.
      if (queue.length === 30) queue.shift();
      queue.push({ value, at: clock.performance.now() });
      if (timer === undefined) flush();
    }
    return { push, setDelay, clear, get delay() { return delay / 1000; } };
  }
  root.EpochVizAudio = {
    update, idle, createFrameQueue,
    attach(context, node) {
      SR = context.sampleRate;
      computeSpecEdges();
      analyser = node;
      mode = 'live';
      liveSignal = true;
      resetLiveState();
    },
    fixture(t, section) {
      if (t < fixtureTime || (section || null) !== forcedSection) {
        fixtureSection = null;
        simLastBeat = simLastSnare = simLastHat = -1;
        setForcedSection(section);
      }
      fixtureTime = t;
      A.beat = A.kick.hit = A.snare.hit = A.hat.hit = false;
      updateSimulated(t, 1 / 60);
      A.drop = A.section === 'drop' && fixtureSection !== 'drop';
      fixtureSection = A.section;
      if (A.beat) A.beatCount++;
      A.pulse = A.beat ? 1 : Math.max(0, A.pulse - 3.2 / 60);
      return A;
    }
  };
})(window);
