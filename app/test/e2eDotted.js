// Hidden-window Dotted acceptance: deterministic GPU frames and real navigation, disposable harness profile only.
'use strict';
module.exports = async ({ check, until, tabs, loaded, P0, shell, invoke, BASE }) => {
  const H = require('../home-themes'), D = require('../dashboards'), R = require('../theme-registry'), looks = require('../plugins').of(P0);
  const savedLook = { theme: looks.data.theme, auto: structuredClone(looks.data.auto) }; let activeLook;
  const original = H.of(P0).state, selected = tabs.activeId(), made = [], errors = [];
  let home, dashboard, wc;
  const listen = view => view.on('console-message', e => { if (e.level === 'error' || e.level === 3 || /shader|GL_INVALID|Dotted renderer/i.test(e.message || '')) errors.push(e.message); });
  const js = code => wc.executeJavaScript(code);
  // DOT_DOTTED_SHOTS=<dir> saves each frozen frame for visual review; off in normal runs.
  const shot = async name => { const dir = process.env.DOT_DOTTED_SHOTS; if (!dir) return; // hidden views cannot capturePage: read the frozen canvas (preserved buffer) over the page background
    const url = await js(`(() => { const c=document.querySelector('.dotted-stage canvas'),gl=c.getContext('webgl2'),w=c.width,h=c.height,o=document.createElement('canvas');o.width=w;o.height=h;const x=o.getContext('2d');x.fillStyle=getComputedStyle(document.body).backgroundColor||getComputedStyle(document.documentElement).backgroundColor;x.fillRect(0,0,w,h);const t=document.createElement('canvas');t.width=w;t.height=h;const y=t.getContext('2d');if(gl){const p=new Uint8ClampedArray(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,p);const f=new Uint8ClampedArray(w*h*4);for(let r=0;r<h;r++)f.set(p.subarray((h-1-r)*w*4,(h-r)*w*4),r*w*4);y.putImageData(new ImageData(f,w,h),0,0);}else y.drawImage(c,0,0);x.drawImage(t,0,0);return o.toDataURL('image/png'); })()`);
    require('fs').writeFileSync(require('path').join(dir, name + '.png'), Buffer.from(url.split(',')[1], 'base64')); };
  const freeze = async (design, look, moment, state = 'start', shape = 1, t = .5) => {
    if (activeLook !== look) { looks.configure({ theme: look === 'light' ? 'dot-light' : 'dot-dark', auto: { ...savedLook.auto, mode: 'off' } }); activeLook = look; }
    const args = { design, look, moment, state, shape, t, time: Date.UTC(2026, 10, 5, 14, 22) };
    const accepted = await js(`DotThemeHost.freeze(${JSON.stringify(args)})`);
    await until(() => js('window.__frameReady === true'));
    return accepted;
  };
  try {
    check('Dotted themes IPC refuses a web sender', (await invoke('themes:get', tabs.wcOf(tabs.create({ url: BASE + '/' })), {})).ok === false);
    made.push(tabs.activeId()); await loaded(tabs.activeId());
    await invoke('themes:set', shell, { patch: { theme: 'dotted', pinned: null, shuffle: true } });
    home = tabs.create({ homeDefault: false }); made.push(home); await loaded(home); wc = tabs.wcOf(home); listen(wc);
    check('Dotted host is installed on Home', await js("!!window.DotThemeHost && document.querySelector('[data-dotted-clock]') !== null"));
    for (const design of R.designs) for (const look of ['dark', 'light']) {
      await freeze(design.id, look, 'launch');
      const nonblank = await js(`(() => { const c=document.querySelector('.dotted-stage canvas'),gl=c.getContext('webgl2');if(DotThemeHost.status().fallback)return false;const data=gl?new Uint8Array(c.width*c.height*4):c.getContext('2d').getImageData(0,0,c.width,c.height).data;if(gl)gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,data);let count=0;for(let i=3;i<data.length;i+=4)if(data[i])count++;return count>100&&(!gl||gl.getError()===gl.NO_ERROR); })()`);
      check(`Dotted ${design.id} Home is nonblank in ${look}`, nonblank);
      if (process.env.DOT_DOTTED_SHOTS) { await shot(`${design.id}-${look}-launch`); await freeze(design.id, look, 'launch', 'start', 1, 1); await shot(`${design.id}-${look}-rest`); }
    }
    for (let shape = 1; shape <= 5; shape++) check(`Dotted kinetic shape ${shape} renders`, await freeze('kinetic', 'dark', 'launch', 'start', shape));
    await js('DotThemeHost.freeze(null)');
    const opened = D.open(P0, D.of(P0).state.dashboards[0].id); dashboard = opened.tabId;
    check('Dotted opens the dashboard in the same tab', dashboard === home);
    await tabs.navigationOf(dashboard); await loaded(dashboard); wc = tabs.wcOf(dashboard); listen(wc);
    await until(() => js("document.querySelectorAll('.widget-card').length > 0"));
    for (const { id } of R.designs) for (const look of ['dark', 'light']) for (const moment of R.moments) {
      await freeze(id, look, moment, 'dash'); await shot(`${id}-${look}-${moment}`);
      check(`Dotted ${id} ${moment} in ${look} has no GL error`, await js("(() => { const gl=document.querySelector('.dotted-stage canvas').getContext('webgl2');return !DotThemeHost.status().fallback && (!gl || gl.getError()===0); })()"));
    }
    check('Dotted samples real dashboard rectangles', (await js('DotThemeHost.rects()')).length > 0);
    await js('DotThemeHost.freeze(null)');
    // A plain tab switch must cancel a pending moment and never put up a plugin transition view.
    tabs.activate(made[0]); tabs.activate(dashboard);
    check('Dotted tab activation has no overlay', !require('../plugin-host').transitions.has(P0.id) && !(await js('DotThemeHost.status().active')));
    await invoke('themes:set', shell, { patch: { pinned: 'nebula' } });
    H.of(P0).arrive('home', Date.now() + 3600000, () => 0);
    check('Dotted pin survives a due arrival', H.of(P0).state.current === 'nebula');
    await invoke('themes:set', shell, { patch: { pinned: null, shuffle: false } });
    const kept = H.of(P0).state.current; H.of(P0).arrive('window', Date.now() + 7200000, () => 0);
    check('Dotted shuffle off retains its design', H.of(P0).state.current === kept);
    await invoke('themes:set', shell, { patch: { shuffle: true } });
    H.of(P0).arrive('home', H.of(P0).state.chosenAt + require('../theme-state').GATE, () => 0);
    check('Dotted shuffle never repeats', H.of(P0).state.current !== kept);
    // Navigation starts in this call, independently of a renderer's topage timeline.
    await freeze('nebula', 'dark', 'topage', 'dash');
    tabs.navigate(dashboard, BASE + '/next');
    const destination = tabs.wcOf(tabs.activeId());
    check('Dotted topage starts navigation immediately', destination !== wc && destination.isLoading());
    await loaded(tabs.activeId());
    const next = tabs.activeId(); D.home(P0); check('Dotted frompage keeps the tab id', tabs.activeId() === next); await tabs.navigationOf(next); await loaded(next); wc = tabs.wcOf(next); listen(wc);
    // Chromium's media emulation stays local to this hidden WebContents.
    wc.debugger.attach('1.3');
    try {
      await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await freeze('kinetic', 'dark', 'open');
      check('Dotted reduced motion uses crossfades', await js("DotThemeHost.status().reduced && document.documentElement.dataset.dottedMotion === 'crossfade'"));
    } finally { wc.debugger.detach(); }
    await js('DotThemeHost.freeze(null)');
    await invoke('themes:set', shell, { patch: { theme: 'city' } });
    await until(() => tabs.wcOf(next)?.getURL().startsWith('dot-plugin://road/__dot_home__.html'));
    check('City still uses the protected Road scene', (await tabs.homeState(next)).commands.some(c => c.c.startsWith('/car ')));
    check('Dotted moments have no console or shader errors', errors.length === 0, errors);
  } finally {
    looks.configure(savedLook);
    H.configure(P0, { theme: original.theme, pinned: original.pinned, shuffle: original.shuffle });
    for (const id of [...new Set(made)]) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(selected)) tabs.activate(selected);
  }
};
