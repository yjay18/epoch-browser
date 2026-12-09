// Full-window presentation. Fixed-clock simulation is enabled by the screenshot harness.
'use strict';
const params = new URLSearchParams(location.search);
const clock = new URLSearchParams(location.hash.slice(1));
const fixed = params.get('shots') === '1' && clock.has('t');
const canvas = document.querySelector('canvas');
const design = document.querySelector('#design'), palette = document.querySelector('#palette');
const controls = document.querySelector('#controls'), mic = document.querySelector('#mic');
let mode = params.get('mode') || 'full', calm = false, active = true;
document.body.dataset.mode = mode;
const view = new DotViz.View(canvas, null, { mode, quality: mode, directGL: !fixed });
for (const item of DotViz.designs) design.add(new Option(item.name, item.id));
for (const item of DotViz.PALETTES) palette.add(new Option(item.name, item.id));
design.value = DotViz.getDesign(params.get('design'))?.id || 'orbit';
palette.value = DotViz.getPalette().id;
const swatch = document.querySelector('.swatch');
function updateSwatch() {
  const colors = DotViz.getPalette().colors;
  swatch.style.background = `conic-gradient(${colors.join(', ')}, ${colors[0]})`;
  fitPopup(palette);
}
// A select is as wide as its longest option; size each pill to its current choice, as macOS pop-up buttons are.
const measure = document.createElement('canvas').getContext('2d');
function fitPopup(select) {
  const style = getComputedStyle(select);
  measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const text = select.selectedOptions[0]?.text || '';
  select.style.width = Math.ceil(measure.measureText(text).width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)) + 'px';
}
updateSwatch();
view.set(DotViz.getDesign(design.value));
fitPopup(design);
design.onchange = () => { view.set(DotViz.getDesign(design.value)); fitPopup(design); syncAct(); window.dotViz?.look({ design: design.value }); };
palette.onchange = () => { DotViz.setPalette(palette.value); updateSwatch(); window.dotViz?.look({ palette: palette.value }); };
// Paradox only: jump straight to an act (the journey otherwise spends minutes in each).
const actPopup = document.querySelector('#act-popup'), act = document.querySelector('#act');
function syncAct() {
  const inst = design.value === 'paradox' ? view.inst : null;
  actPopup.hidden = design.value !== 'paradox';
  if (inst?.stats && document.activeElement !== act) { act.value = String(inst.stats.act); fitPopup(act); }
}
act.onchange = () => { view.inst?.jump?.(Number(act.value)); fitPopup(act); };
const lyricsControl = document.querySelector('#lyrics-control'), lyricsSwitch = document.querySelector('#lyrics');
const pip = document.querySelector('#pip');
const timing = document.querySelector('#timing'), offsetOut = document.querySelector('#offset');
const nudge = delta => window.dotViz?.look({ lyricNudge: delta });
document.querySelector('#earlier').onclick = () => nudge(-0.05);
document.querySelector('#later').onclick = () => nudge(0.05);
let shownOffset = null;
function showTiming(value) {
  timing.hidden = mode !== 'full' || value?.mode !== 'synced';
  // The total shift: a clip alignment (music videos) plus the owner's nudge.
  const offset = Math.round(((Number(value?.offset) || 0) + (Number(value?.align) || 0)) * 100) / 100;
  if (offset === shownOffset) return;
  shownOffset = offset;
  offsetOut.value = (offset > 0 ? '+' : offset < 0 ? '−' : '') + Math.abs(offset).toFixed(2) + ' s';
}
// Frames wait out the measured playback delay so the picture lands with the sound (Bluetooth).
let visualDelay = 0;
lyricsSwitch.onchange = () => window.dotViz?.look({ lyrics: lyricsSwitch.checked });
pip.onclick = () => window.dotViz?.pip();
document.querySelector('#close').onclick = () => window.dotViz?.close();
document.body.onclick = event => {
  if (mode === 'mini' && event.isTrusted && !event.target.closest('button, select')) window.dotViz?.restore();
};
function configure(policy) {
  if (!policy) return;
  calm = policy.calm;
  visualDelay = Math.max(0, Math.min(0.4, Number(policy.visualDelay) || 0));
  document.body.dataset.mode = mode = policy.mode;
  if (view.mode !== mode || view.quality !== policy.quality) view.setMode(mode, policy.quality);
  const saved = policy.settings;
  lyricsControl.hidden = !policy.lyricsAvailable;
  lyricsSwitch.checked = saved.lyrics;
  pip.hidden = !policy.pipAvailable;
  for (const item of DotViz.designs) {
    for (const option of item.settings) {
      DotViz.setSetting(item, option.key, option.default, false);
    }
  }
  const nextDesign = design.value !== saved.design;
  design.value = saved.design;
  fitPopup(design);
  palette.value = saved.palette;
  DotViz.setPalette(saved.palette);
  updateSwatch();
  DotViz.setIntensity(calm ? Math.min(0.45, saved.intensity) : saved.intensity);
  if (nextDesign) view.set(DotViz.getDesign(saved.design));
  syncAct();
  syncLoop();
  if (!fixed && mode === 'mini' && active && visible()) draw(performance.now());
}
window.dotViz?.onPolicy(configure);
let timer, holdUntil = 0;
for (const select of [design, palette, act]) {
  // An open menu sends the page no mouse moves: hold the controls while it may be open; a choice lets them go.
  select.addEventListener('mousedown', () => { holdUntil = performance.now() + 15000; });
  select.addEventListener('change', () => { holdUntil = 0; select.blur(); showControls(); });
}
function showControls() {
  if (mode !== 'full') return;
  syncAct();
  controls.classList.remove('dormant');
  document.body.classList.remove('idle');
  revealSync();
  clearTimeout(timer);
  timer = setTimeout(fadeControls, 2500);
}
function fadeControls() {
  const focused = document.activeElement;
  const openMenu = focused?.tagName === 'SELECT' && controls.contains(focused) && performance.now() < holdUntil;
  if (controls.matches(':hover, :has(:focus-visible)') || openMenu) {
    timer = setTimeout(fadeControls, 500);
    return;
  }
  // A mouse click leaves focus behind even after the pointer leaves.
  if (controls.contains(focused)) focused.blur();
  controls.classList.add('dormant');
  document.body.classList.add('idle');
}
function leaveView(event) {
  if (mode !== 'full' || event.relatedTarget) return;
  clearTimeout(timer);
  timer = setTimeout(fadeControls, 800);
}
document.addEventListener('mouseleave', leaveView);
document.addEventListener('mouseout', leaveView);
// Where lyric syncing stands (§278): shown when it changes or the mouse moves, and throughout a sync.
const syncChip = document.querySelector('#sync'), syncText = document.querySelector('#sync-text');
const SYNC_TEXT = { finding: 'Finding lyrics', listening: 'Listening for lyrics', none: 'No lyrics found',
  untimed: 'Lyrics without timing', waiting: 'Waiting for vocals', syncing: 'Syncing lyrics', synced: 'Lyrics synced',
  failed: 'Couldn’t sync lyrics', mismatch: 'Lyrics are for another version' };
let shownSync = '', syncTimer;
// Resync (§279): look for where this video's lyrics sit again, with fresh clips.
const resyncButton = document.querySelector('#resync'), resync = () => window.dotViz?.look({ lyricResync: true });
resyncButton.onclick = resync;
function showSync(value) {
  const state = value?.sync || '';
  const blocked = state === 'waiting' && value.status && value.status !== 'Listening for lyrics';
  const text = blocked ? value.status : SYNC_TEXT[state] || '';
  resyncButton.hidden = !value?.resync;
  syncChip.classList.toggle('progress', state === 'syncing');
  if (state === 'syncing') syncChip.style.setProperty('--progress', Math.round((value.progress || 0) * 100) + '%');
  if (text === shownSync) return;
  shownSync = text;
  syncText.textContent = text;
  syncChip.hidden = !text;
  revealSync();
}
function revealSync() {
  if (!shownSync) return;
  syncChip.classList.remove('dormant');
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncChip.classList.contains('progress') ? revealSync() : syncChip.classList.add('dormant'), 4000);
}
window.addEventListener('mousemove', showControls);
window.addEventListener('keydown', event => {
  if (mode === 'full' && event.key === 'Escape') {
    event.preventDefault();
    dotViz.close();
  }
  if (mode === 'full' && event.key.toLowerCase() === 'r' && !event.metaKey && !event.ctrlKey && !event.altKey &&
      !resyncButton.hidden && event.target.tagName !== 'SELECT') {
    event.preventDefault();
    resync();
  }
  if (mode === 'full' && (event.key === '[' || event.key === ']') && lyrics?.mode === 'synced') {
    event.preventDefault();
    nudge(event.key === '[' ? -0.05 : 0.05);
    showControls();
    return;
  }
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || event.target.tagName === 'SELECT') return;
  event.preventDefault();
  const direction = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
  const select = event.key === 'ArrowUp' || event.key === 'ArrowDown' ? palette : design;
  select.selectedIndex = (select.selectedIndex + direction + select.length) % select.length;
  select.onchange();
  showControls();
});
let frame = null, frameAt = 0, seen = null, lyrics;
const emptyLyrics = { enabled: false, status: '', words: [], latest: [] };
const shotLyrics = fixed && params.get('lyrics') === 'fixture' && globalThis.DotVizLyricFixture;
let shotTime, shotState;
window.DotVizLyrics = { getState() {
  if (!shotLyrics) return lyrics || emptyLyrics;
  if (shotTime !== view.lastT || !shotState) {
    shotTime = view.lastT;
    shotState = shotLyrics.state(shotTime || 0);
  }
  return shotState;
} };
function receive(value) {
  if (value?.active != null) {
    active = value.active;
    document.body.classList.toggle('fading', !active);
  }
  if (!value?.audio && value?.active != null) return;
  lyrics = value?.lyrics;
  showTiming(lyrics);
  showSync(lyrics);
  mic.hidden = !value?.mic;
  mic.classList.toggle('lyrics', !!lyrics?.enabled);
  mic.setAttribute('aria-label', lyrics?.enabled ? 'Microphone live with lyrics' : 'Microphone live');
  frame = value?.audio || null;
  frameAt = performance.now();
  if (!frame) seen = null;
  if (mode === 'mini' && active && visible()) draw(frameAt);
}
window.dotViz?.onFrame(value => {
  if (visualDelay > 0.005) setTimeout(receive, visualDelay * 1000, value);
  else receive(value);
});
window.dotVizHome = value => {
  if (mode !== 'home') return;
  configure(value.policy);
  receive(value);
  if (active && value.audio && visible()) draw(performance.now());
  return true;
};
const visible = () => !document.hidden || params.get('fixture') === '1';
let raf = 0;
function needsLoop() {
  return !fixed && mode === 'full' && visible();
}
function animate(now) {
  raf = 0;
  if (!needsLoop()) return;
  active = true;
  document.body.classList.remove('fading');
  draw(now);
  raf = requestAnimationFrame(animate);
}
function syncLoop() {
  if (needsLoop()) {
    if (!raf) raf = requestAnimationFrame(animate);
  } else if (raf) {
    cancelAnimationFrame(raf);
    raf = 0;
  }
}
function subscribe() {
  dotViz.subscribe(visible() ? 60 : 0);
  syncLoop();
}
if (!fixed && mode !== 'home' && window.dotViz) {
  document.addEventListener('visibilitychange', subscribe);
  subscribe();
}
function draw(now) {
  const time = now / 1000;
  let audio = DotVizAudio.idle();
  if (frame) {
    const { events } = frame;
    const changed = name => !calm && (seen ? seen[name] !== events[name] : (frame[name]?.hit ?? frame[name] === true));
    const lag = Math.min(0.1, Math.max(0, (now - frameAt) / 1000));
    const bps = (frame.bpm || 0) / 60;
    audio = {
      ...frame,
      beat: changed('beat'),
      drop: changed('drop'),
      beatPhase: bps > 0 ? (frame.beatPhase + lag * bps) % 1 : frame.beatPhase,
      barPhase: bps > 0 ? (frame.barPhase + lag * bps * 0.25) % 1 : frame.barPhase,
      pulse: calm ? 0 : frame.pulse * Math.exp(-lag * 7.5)
    };
    const decay = { kick: 8.5, snare: 10, hat: 14, vocal: 10 };
    for (const name of ['kick', 'snare', 'hat', 'vocal']) {
      if (!frame[name]) continue;
      audio[name] = {
        ...frame[name],
        hit: changed(name),
        strength: calm ? 0 : frame[name].strength * Math.exp(-lag * decay[name])
      };
    }
    if (calm || !seen) audio.suppressSyntheticBeat = true;
    seen = events;
  }
  view.render(audio, time);
}
if (fixed) {
  requestAnimationFrame(() => {
    const end = Math.max(0, Math.min(1200, Math.round(Number(clock.get('t')) * 60)));
    const section = clock.get('section');
    // Screenshots of each design's lyrics play an invented synced song on the same fixed clock.
    for (let i = 0; i <= end; i++) {
      const time = i / 60;
      const audio = DotVizAudio.fixture(time, section);
      if (i % 3 === 0 || i === end || audio.drop) view.render(audio, time, { fixedClock: true, skipBlit: i !== end });
    }
    if (mode === 'full') controls.style.visibility = 'hidden';
    document.title = 'ready';
  });
} else if (mode !== 'home') {
  showControls();
  syncLoop();
}
