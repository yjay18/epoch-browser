// Full-window presentation. Fixed-clock simulation is enabled by the screenshot harness.
'use strict';
const params = new URLSearchParams(location.search);
const clock = new URLSearchParams(location.hash.slice(1));
const fixed = params.get('shots') === '1' && clock.has('t');
const canvas = document.querySelector('canvas');
const design = document.querySelector('#design'), palette = document.querySelector('#palette');
const controls = document.querySelector('#controls'), mic = document.querySelector('#mic');
const view = new DotViz.View(canvas, null, { mode: 'full', directGL: !fixed });
for (const item of DotViz.designs) design.add(new Option(item.name, item.id));
for (const item of DotViz.PALETTES) palette.add(new Option(item.name, item.id));
design.value = DotViz.getDesign(params.get('design'))?.id || 'orbit';
palette.value = DotViz.getPalette().id;
view.set(DotViz.getDesign(design.value));
design.onchange = () => { view.set(DotViz.getDesign(design.value)); dotViz.look({ design: design.value }); };
palette.onchange = () => { DotViz.setPalette(palette.value); dotViz.look({ palette: palette.value }); };
dotViz.onPreferences(saved => {
  for (const item of DotViz.designs) {
    for (const option of item.settings) {
      const value = saved.options[item.id]?.[option.key];
      DotViz.setSetting(item, option.key, DotViz.validSetting(option, value) ? value : option.default, false);
    }
  }
  design.value = saved.design;
  palette.value = saved.palette;
  DotViz.setPalette(saved.palette);
  DotViz.setIntensity(saved.intensity);
  view.set(DotViz.getDesign(saved.design));
});
document.querySelector('#close').onclick = () => dotViz.close();
let timer;
function showControls() {
  controls.classList.remove('dormant');
  clearTimeout(timer);
  timer = setTimeout(() => controls.classList.add('dormant'), 2000);
}
window.addEventListener('mousemove', showControls);
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    dotViz.close();
  }
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || event.target.tagName === 'SELECT') return;
  event.preventDefault();
  const direction = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
  const select = event.key === 'ArrowUp' || event.key === 'ArrowDown' ? palette : design;
  select.selectedIndex = (select.selectedIndex + direction + select.length) % select.length;
  select.onchange();
  showControls();
});
let frame = null, seen = null, lyrics;
const emptyLyrics = { enabled: false, status: '', words: [], latest: [] };
window.DotVizLyrics = { getState: () => lyrics || emptyLyrics };
dotViz.onFrame(value => {
  lyrics = value?.lyrics;
  mic.hidden = !value?.mic;
  mic.classList.toggle('lyrics', !!lyrics?.enabled);
  mic.setAttribute('aria-label', lyrics?.enabled ? 'Microphone live with lyrics' : 'Microphone live');
  frame = value?.audio || null;
  if (!frame) seen = null;
});
function subscribe() {
  dotViz.subscribe(document.hidden && params.get('fixture') !== '1' ? 0 : 60);
}
if (!fixed) {
  document.addEventListener('visibilitychange', subscribe);
  subscribe();
}
function draw(now) {
  const time = now / 1000;
  let audio = DotVizAudio.idle();
  if (frame) {
    const { events } = frame;
    const changed = name => seen ? seen[name] !== events[name] : !!events[name];
    audio = { ...frame, beat: changed('beat'), drop: changed('drop') };
    for (const name of ['kick', 'snare', 'hat']) audio[name] = { ...frame[name], hit: changed(name) };
    seen = events;
  }
  if (!document.hidden || params.get('fixture') === '1') view.render(audio, time);
  requestAnimationFrame(draw);
}
if (fixed) {
  requestAnimationFrame(() => {
    const end = Math.max(0, Math.min(1200, Math.round(Number(clock.get('t')) * 60)));
    const section = clock.get('section');
    for (let i = 0; i <= end; i++) {
      const time = i / 60;
      const audio = DotVizAudio.fixture(time, section);
      if (i % 3 === 0 || i === end || audio.drop) view.render(audio, time, { fixedClock: true, skipBlit: i !== end });
    }
    controls.style.visibility = 'hidden';
    document.title = 'ready';
  });
} else {
  showControls();
  requestAnimationFrame(draw);
}
