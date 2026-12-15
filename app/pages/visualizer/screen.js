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
const view = new EpochViz.View(canvas, null, { mode, quality: mode, directGL: !fixed });
for (const item of EpochViz.designs) design.add(new Option(item.name, item.id));
for (const item of EpochViz.PALETTES) palette.add(new Option(item.name, item.id));
design.value = EpochViz.getDesign(params.get('design'))?.id || 'orbit';
palette.value = EpochViz.getPalette().id;
const swatch = document.querySelector('.swatch');
function updateSwatch() {
  const colors = EpochViz.getPalette().colors;
  document.body.style.setProperty('--song-accent', colors[1]);
  document.body.style.setProperty('--song-ink', colors[0]);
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
// The fixed clock can pose a scene before its first draw. In a live view,
// wire the controls and the listener before starting any expensive GL work.
if (fixed) view.set(EpochViz.getDesign(design.value));
fitPopup(design);
design.onchange = () => { view.set(EpochViz.getDesign(design.value)); fitPopup(design); syncAct(); window.epochViz?.look({ design: design.value }); };
palette.onchange = () => { EpochViz.setPalette(palette.value); updateSwatch(); window.epochViz?.look({ palette: palette.value }); };
// Paradox only: jump straight to an act (the journey otherwise spends minutes in each).
const actPopup = document.querySelector('#act-popup'), act = document.querySelector('#act');
function syncAct() {
  const inst = design.value === 'paradox' ? view.inst : null;
  actPopup.hidden = design.value !== 'paradox';
  if (inst?.stats && document.activeElement !== act) { act.value = String(inst.stats.act); fitPopup(act); }
}
act.onchange = () => {
  if (!view.design) view.set(EpochViz.getDesign(design.value));
  view.inst?.jump?.(Number(act.value));
  fitPopup(act);
};

// The stills are in the same order as the two menus. Make the buttons on
// demand so Home and Mini never load the sprite or create preview renderers.
const gallery = document.querySelector('#scene-gallery');
const browse = document.querySelector('#browse'), grid = document.querySelector('#scene-list');
const designsButton = document.querySelector('#browse-designs'), actsButton = document.querySelector('#browse-acts');
function galleryPage(acts, focus = false) {
  const menu = acts ? act : design;
  const current = acts && design.value !== 'paradox' ? -1 : menu.selectedIndex;
  designsButton.setAttribute('aria-pressed', String(!acts));
  actsButton.setAttribute('aria-pressed', String(acts));
  grid.classList.toggle('acts', acts);
  grid.replaceChildren();
  for (const [i, option] of Array.from(menu.options).entries()) {
    const tile = document.createElement('button'), picture = document.createElement('span');
    const index = i + (acts ? design.length : 0);
    picture.setAttribute('aria-hidden', 'true');
    picture.style.backgroundPosition = (index % 6 * 20) + '% ' + (Math.floor(index / 6) * 50) + '%';
    const id = acts ? 'paradox' : option.value;
    tile.append(picture, option.text);
    tile.value = option.value;
    if (i === current) tile.setAttribute('aria-current', 'true');
    tile.onclick = () => {
      if (design.value !== id) {
        design.value = id;
        design.onchange();
      }
      if (acts) {
        act.value = option.value;
        act.onchange();
      }
      gallery.close();
    };
    grid.append(tile);
  }
  grid.scrollTop = 0;
  if (focus) grid.children[Math.max(0, current)]?.focus();
}
browse.onclick = () => {
  if (mode !== 'full' || gallery.open || sheet.open) return;
  showControls();
  gallery.showModal();
  galleryPage(false, true);
};
designsButton.onclick = () => galleryPage(false);
actsButton.onclick = () => galleryPage(true);
document.querySelector('#browse-close').onclick = () => gallery.close();
gallery.onclose = () => { grid.replaceChildren(); showControls(); };
gallery.onclick = event => {
  if (event.target !== gallery) return;
  const r = gallery.getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) gallery.close();
};
gallery.onkeydown = event => {
  if (event.key === 'Escape') { event.preventDefault(); gallery.close(); return; }
  const tile = event.target.closest('#scene-list button');
  if (!tile) return;
  if (event.key === 'Enter') { event.preventDefault(); tile.click(); return; }
  const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -columns, ArrowDown: columns }[event.key];
  if (!step) return;
  event.preventDefault();
  grid.children[Array.from(grid.children).indexOf(tile) + step]?.focus();
};
const lyricsControl = document.querySelector('#lyrics-control'), lyricsSwitch = document.querySelector('#lyrics');
const pip = document.querySelector('#pip');
const timing = document.querySelector('#timing'), offsetOut = document.querySelector('#offset');
const nudge = delta => window.epochViz?.look({ lyricNudge: delta });
document.querySelector('#earlier').onclick = () => nudge(-0.05);
document.querySelector('#later').onclick = () => nudge(0.05);
let shownOffset = null;
function showTiming(value) {
  const hidden = mode !== 'full' || value?.mode !== 'synced';
  if (timing.hidden !== hidden) timing.hidden = hidden;
  // The total shift: a clip alignment (music videos) plus the owner's nudge.
  const offset = Math.round(((Number(value?.offset) || 0) + (Number(value?.align) || 0)) * 100) / 100;
  if (offset === shownOffset) return;
  shownOffset = offset;
  offsetOut.value = (offset > 0 ? '+' : offset < 0 ? '−' : '') + Math.abs(offset).toFixed(2) + ' s';
}
// Frames wait out the measured playback delay so the picture lands with the sound (Bluetooth).
const frameQueue = EpochVizAudio.createFrameQueue(receive);
let allowLyrics = false, canFind = false;
const sheet = EpochVizLyricSheet.create(showControls, () => frameQueue.clear());
// Keep native Escape handling when there is no dialog, including if focus
// has just returned from a modal or a menu in the renderer.
const modal = new MutationObserver(() => window.epochViz?.look({ dialogOpen: gallery.open || sheet.open }));
for (const dialog of document.querySelectorAll('dialog')) modal.observe(dialog, { attributes: true, attributeFilter: ['open'] });
let reading = false, temporary = false, errorTimer, providers = '';
const lookError = document.querySelector('#look-error');
function lyricsButton(once, microphone) {
  temporary = once;
  lyricsSwitch.checked = once || allowLyrics;
  lyricsControl.title = once ? 'Turn off lyrics for this song' :
    microphone ? 'Lyrics for this microphone session · ElevenLabs' : 'Automatic lyrics for this profile' + providers;
  lyricsSwitch.setAttribute('aria-label', once ? 'Lyrics for this song' : lyricsControl.title);
}
lyricsSwitch.onchange = async () => {
  if (!temporary) return window.epochViz?.look({ lyrics: lyricsSwitch.checked });
  const selected = lyrics;
  if (await window.epochViz.lyrics({ op: 'clear', revision: selected.revision }) && lyrics?.revision === selected.revision) {
    frameQueue.clear();
    receiveLyrics(null);
  }
};
pip.onclick = () => window.epochViz?.pip();
document.querySelector('#close').onclick = () => window.epochViz?.close();
document.body.onclick = event => {
  if (mode === 'mini' && event.isTrusted && !event.target.closest('button, select')) window.epochViz?.restore();
};
function configure(policy) {
  if (!policy) return;
  calm = policy.calm;
  document.body.classList.toggle('calm', !!calm);
  const allowed = !!(policy.mode === 'full' && policy.lyricsAvailable && policy.settings.lyrics);
  const manual = !!(policy.mode === 'full' && policy.lyricsAvailable && policy.canFind && !allowed);
  const reset = mode !== policy.mode || allowLyrics !== allowed || canFind !== manual;
  if (reset) frameQueue.clear();
  allowLyrics = allowed;
  canFind = manual;
  document.body.dataset.mode = mode = policy.mode;
  if (view.mode !== mode || view.quality !== policy.quality) view.setMode(mode, policy.quality);
  const saved = policy.settings;
  if (mode !== 'full' && gallery.open) gallery.close();
  lyricsControl.hidden = !policy.lyricsAvailable;
  providers = policy.lyricServices ? ' · ' + policy.lyricServices : '';
  lyricsButton(!reset && temporary, policy.mic);
  if (reset) {
    sheet.close();
    receiveLyrics(null);
  }
  if (policy.saveError) {
    clearTimeout(errorTimer);
    lookError.textContent = policy.saveError;
    errorTimer = setTimeout(() => { lookError.textContent = ''; }, 4000);
  }
  pip.hidden = !policy.pipAvailable;
  for (const item of EpochViz.designs) {
    for (const option of item.settings) {
      EpochViz.setSetting(item, option.key, option.default, false);
    }
  }
  const nextDesign = design.value !== saved.design;
  design.value = saved.design;
  fitPopup(design);
  palette.value = saved.palette;
  EpochViz.setPalette(saved.palette);
  updateSwatch();
  EpochViz.setIntensity(calm ? Math.min(0.45, saved.intensity) : saved.intensity);
  if (nextDesign && view.design) view.set(EpochViz.getDesign(saved.design));
  syncAct();
  frameQueue.setDelay(policy.visualDelay);
  syncLoop();
  if (mode === 'mini') queuePaint();
}
window.epochViz?.onPolicy(configure);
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
  if (sheet.open || gallery.open || controls.matches(':hover, :has(:focus-visible)') || syncChip.matches(':hover, :has(:focus-visible)') || openMenu) {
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
  failed: 'Couldn’t sync lyrics', mismatch: 'Lyrics are for another version', choose: 'Choose a recording',
  uncertain: 'No confirmed recording', changed: 'Saved version changed',
  busy: 'LRCLIB is busy', unavailable: 'Can’t reach LRCLIB', instrumental: 'Instrumental', missing: 'Saved recording unavailable' };
let shownSync = '', findOnly = false, syncTimer;
// Resync (§279): look for where this video's lyrics sit again, with fresh clips.
const resyncButton = document.querySelector('#resync'), resync = () => window.epochViz?.look({ lyricResync: true });
resyncButton.onclick = resync;
function showSync(value) {
  const state = value?.sync || '';
  const blocked = state === 'waiting' && value.status && value.status !== 'Listening for lyrics';
  const text = blocked ? value.status : SYNC_TEXT[state] || '';
  if (resyncButton.hidden !== !value?.resync) resyncButton.hidden = !value?.resync;
  syncChip.classList.toggle('progress', state === 'syncing');
  if (state === 'syncing') syncChip.style.setProperty('--progress', Math.round((value.progress || 0) * 100) + '%');
  const offer = canFind && !text;
  if (text === shownSync && findOnly === offer) return;
  findOnly = offer;
  syncChip.classList.toggle('find-only', offer);
  shownSync = text;
  syncText.textContent = text;
  syncChip.hidden = !text && !offer;
  revealSync();
}
function revealSync() {
  if (!shownSync && !findOnly) return;
  syncChip.classList.remove('dormant');
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncChip.matches('.progress, :hover, :has(:focus-visible)') ? revealSync() : syncChip.classList.add('dormant'), 4000);
}
window.addEventListener('mousemove', showControls);
window.addEventListener('keydown', event => {
  if (gallery.open || event.defaultPrevented) return;
  if (sheet.open) {
    if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); sheet.close(); }
    return;
  }
  if (mode === 'full' && event.key.toLowerCase() === 'g' && !event.metaKey && !event.ctrlKey && !event.altKey &&
      event.target.tagName !== 'SELECT' && !event.repeat) {
    event.preventDefault();
    browse.click();
    return;
  }
  if (mode === 'full' && event.key.toLowerCase() === 'l' && !event.metaKey && !event.ctrlKey && !event.altKey &&
      event.target.tagName !== 'SELECT' && !event.repeat) {
    event.preventDefault();
    void sheet.launch();
    return;
  }
  if (mode === 'full' && event.key === 'Escape') {
    event.preventDefault();
    epochViz.close();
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
const shotLyrics = fixed && params.get('lyrics') === 'fixture' && globalThis.EpochVizLyricFixture;
let shotTime, shotState;
window.EpochVizLyrics = { getState() {
  if (reading) return emptyLyrics;
  if (!shotLyrics) return lyrics || emptyLyrics;
  if (shotTime !== view.lastT || !shotState) {
    shotTime = view.lastT;
    shotState = shotLyrics.state(shotTime || 0);
  }
  return shotState;
} };
function receiveLyrics(value) {
  // A delayed packet can still arrive after opening the reader and clearing
  // the frame queue. Only a clear for this song or a newer one can dismiss it.
  const packet = value?.lyrics;
  if (packet && (packet.revision ?? packet.retired) < sheet.revision) return;
  const once = !!(canFind && value?.lyrics?.once);
  lyrics = once || (allowLyrics && lyricsSwitch.checked && !value?.lyrics?.once) ? value?.lyrics : null;
  const playingOnce = once && (lyrics.state === 'synced' || lyrics.state === 'plain');
  if (temporary !== playingOnce) lyricsButton(playingOnce, false);
  showTiming(lyrics);
  showSync(lyrics);
  reading = sheet.update(lyrics, value?.audio, design.value, canFind);
}
function receive(value) {
  if (value?.active != null) {
    active = value.active;
    document.body.classList.toggle('fading', !active);
  }
  if (!value?.audio && value?.active != null) return;
  if (mode === 'full') receiveLyrics(value);
  if (mic.hidden !== !value?.mic) mic.hidden = !value?.mic;
  if (value?.mic && mic.classList.contains('lyrics') !== !!lyrics?.enabled) {
    mic.classList.toggle('lyrics', !!lyrics?.enabled);
    mic.setAttribute('aria-label', lyrics?.enabled ? 'Microphone live with lyrics' : 'Microphone live');
  }
  frame = value?.audio || null;
  frameAt = performance.now();
  if (!frame) seen = null;
  if (mode === 'mini') queuePaint();
}
window.epochViz?.onFrame(frameQueue.push);
window.epochVizHome = value => {
  if (mode !== 'home') return;
  configure(value.policy);
  receive(value);
  // Home waits for this call before exposing the canvas over the start page.
  if (active && value.audio && visible()) draw(performance.now());
  return true;
};
const visible = () => !document.hidden || params.get('fixture') === '1';
let raf = 0, paint = 0;
// Mini is already paced by the source. Coalesce a backlog of samples in a
// single task even during the handoff between native windows, when a display
// animation callback can be suspended. Event counters preserve the latest hits.
function queuePaint() {
  if (fixed || paint || !active || !visible()) return;
  paint = setTimeout(() => {
    paint = 0;
    if (mode === 'mini' && active && visible()) draw(performance.now());
  }, 0);
}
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
  if (paint && (mode !== 'mini' || !visible())) {
    clearTimeout(paint);
    paint = 0;
  }
  if (needsLoop()) {
    // Let the toolbar paint before compiling the first scene.
    if (!raf) raf = requestAnimationFrame(view.design ? animate : () => {
      raf = requestAnimationFrame(animate);
    });
  } else if (raf) {
    cancelAnimationFrame(raf);
    raf = 0;
  }
}
function subscribe() {
  if (!visible()) { frameQueue.clear(); frame = seen = null; }
  epochViz.subscribe(visible() ? 60 : 0);
  syncLoop();
}
if (!fixed && mode !== 'home' && window.epochViz) {
  document.addEventListener('visibilitychange', subscribe);
  subscribe();
}
function draw(now) {
  if (!view.design) {
    view.set(EpochViz.getDesign(design.value));
    syncAct();
  }
  const time = now / 1000;
  let audio = EpochVizAudio.idle();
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
      const audio = EpochVizAudio.fixture(time, section);
      if (i % 3 === 0 || i === end || audio.drop) view.render(audio, time, { fixedClock: true, skipBlit: i !== end });
    }
    if (mode === 'full') controls.style.visibility = 'hidden';
    document.title = 'ready';
  });
} else if (mode !== 'home') {
  showControls();
  syncLoop();
  // A just-mounted view can have a suspended display clock during a handoff.
  setTimeout(() => {
    if (!view.design && mode === 'full' && visible()) draw(performance.now());
  }, 100);
}
