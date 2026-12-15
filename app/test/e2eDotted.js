// Hidden-window Dotted acceptance: deterministic GPU frames and real navigation, disposable harness profile only.
'use strict';
module.exports = async ({ check, until, tabs, loaded, P0, shell, invoke, BASE }) => {
  const H = require('../home-themes'), D = require('../dashboards'), R = require('../theme-registry'), looks = require('../plugins').of(P0);
  const savedLook = { theme: looks.data.theme, auto: structuredClone(looks.data.auto) }; let activeLook;
  const original = H.of(P0).state, selected = tabs.activeId(), made = [], errors = [];
  let home, dashboard, wc;
  const listen = view => view.on('console-message', e => { if (e.level === 'error' || e.level === 3 || /shader|GL_INVALID|Dotted renderer/i.test(e.message || '')) errors.push(e.message); });
  const js = code => wc.executeJavaScript(code);
  // EPOCH_DOTTED_SHOTS=<dir> saves each frozen frame for visual review; off in normal runs.
  const shot = async name => { const dir = process.env.EPOCH_DOTTED_SHOTS; if (!dir) return; // hidden views cannot capturePage: read the frozen canvas (preserved buffer) over the page background
    const url = await js(`(() => { const c=document.querySelector('.dotted-stage canvas'),gl=c.getContext('webgl2'),w=c.width,h=c.height,o=document.createElement('canvas');o.width=w;o.height=h;const x=o.getContext('2d');for(const el of [document.documentElement,document.body]){x.fillStyle=getComputedStyle(el).backgroundColor;x.fillRect(0,0,w,h);}const t=document.createElement('canvas');t.width=w;t.height=h;const y=t.getContext('2d');if(gl){const p=new Uint8ClampedArray(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,p);if(gl.getContextAttributes().premultipliedAlpha)for(let i=0;i<p.length;i+=4)if(p[i+3])for(let k=0;k<3;k++)p[i+k]=Math.min(255,p[i+k]*255/p[i+3]);const f=new Uint8ClampedArray(w*h*4);for(let r=0;r<h;r++)f.set(p.subarray((h-1-r)*w*4,(h-r)*w*4),r*w*4);y.putImageData(new ImageData(f,w,h),0,0);}else y.drawImage(c,0,0);x.drawImage(t,0,0);return o.toDataURL('image/png'); })()`);
    require('fs').writeFileSync(require('path').join(dir, name + '.png'), Buffer.from(url.split(',')[1], 'base64')); };
  const freeze = async (design, look, moment, state = 'start', shape = 1, t = .5) => {
    if (activeLook !== look) { looks.configure({ theme: look === 'light' ? 'dot-light' : 'dot-dark', auto: { ...savedLook.auto, mode: 'off' } }); activeLook = look; }
    const args = { design, look, moment, state, shape, t, time: Date.UTC(2026, 10, 5, 14, 22) };
    const accepted = await js(`EpochThemeHost.freeze(${JSON.stringify(args)})`);
    await until(() => js('window.__frameReady === true'));
    return accepted;
  };
  try {
    check('Dotted themes IPC refuses a web sender', (await invoke('themes:get', tabs.wcOf(tabs.create({ url: BASE + '/' })), {})).ok === false);
    made.push(tabs.activeId()); await loaded(tabs.activeId());
    await invoke('themes:set', shell, { patch: { theme: 'dotted', pinned: null, shuffle: true } });
    home = tabs.create({ homeDefault: false }); made.push(home); await loaded(home); wc = tabs.wcOf(home); listen(wc);
    check('Dotted host is installed on Home', await js("!!window.EpochThemeHost && document.querySelector('[data-dotted-clock]') !== null"));
    for (const design of R.designs) for (const look of ['dark', 'light']) {
      await freeze(design.id, look, 'launch');
      const nonblank = await js(`(() => { const c=document.querySelector('.dotted-stage canvas'),gl=c.getContext('webgl2');if(EpochThemeHost.status().fallback)return false;const data=gl?new Uint8Array(c.width*c.height*4):c.getContext('2d').getImageData(0,0,c.width,c.height).data;if(gl)gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,data);let count=0;for(let i=3;i<data.length;i+=4)if(data[i])count++;return count>100&&(!gl||gl.getError()===gl.NO_ERROR); })()`);
      check(`Dotted ${design.id} Home is nonblank in ${look}`, nonblank);
      await shot(`${design.id}-${look}-launch`);
      await freeze(design.id, look, 'launch', 'start', 1, 1);
      // Area plus occupied tiles catches a diagonal streak even when its bounding box spans the canvas.
      const coverage = await js(`(() => {
        const c=document.querySelector('.dotted-stage canvas'),gl=c.getContext('webgl2');
        if(!gl||EpochThemeHost.status().fallback)return null;
        const w=c.width,h=c.height,data=new Uint8Array(w*h*4),tiles=new Set();
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
        let count=0,minX=w,maxX=0,minY=h,maxY=0;
        for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(data[(y*w+x)*4+3]>8){
          count++;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
          tiles.add(Math.floor(y/h*12)*16+Math.floor(x/w*16));
        }
        return {area:count/(w*h),width:(maxX-minX+1)/w,height:(maxY-minY+1)/h,tiles:tiles.size/192,error:gl.getError()};
      })()`);
      const minimum = design.coverage;
      check(`Dotted ${design.id} rest covers a volume in ${look}`, coverage && coverage.error === 0 && Object.entries(minimum).every(([key,value]) => coverage[key] >= value), coverage);
      await shot(`${design.id}-${look}-rest`);
    }
    for (let shape = 1; shape <= 5; shape++) check(`Dotted kinetic shape ${shape} renders`, await freeze('kinetic', 'dark', 'launch', 'start', shape));
    await js('EpochThemeHost.freeze(null)');
    const opened = D.open(P0, D.of(P0).state.dashboards[0].id); dashboard = opened.tabId;
    check('Dotted opens the dashboard in the same tab', dashboard === home);
    await tabs.navigationOf(dashboard); await loaded(dashboard); wc = tabs.wcOf(dashboard); listen(wc);
    await until(() => js("document.querySelectorAll('.widget-card').length > 0"));
    for (const { id } of R.designs) for (const look of ['dark', 'light']) for (const moment of R.moments) {
      await freeze(id, look, moment, 'dash'); await shot(`${id}-${look}-${moment}`);
      check(`Dotted ${id} ${moment} in ${look} has no GL error`, await js("(() => { const gl=document.querySelector('.dotted-stage canvas').getContext('webgl2');return !EpochThemeHost.status().fallback && (!gl || gl.getError()===0); })()"));
    }
    check('Dotted samples real dashboard rectangles', (await js('EpochThemeHost.rects()')).length > 0);
    await js('EpochThemeHost.freeze(null)');
    // A plain tab switch must cancel a pending moment and never put up a plugin transition view.
    tabs.activate(made[0]); tabs.activate(dashboard);
    check('Dotted tab activation has no overlay', !require('../plugin-host').transitions.has(P0.id) && !(await js('EpochThemeHost.status().active')));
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
    const page = tabs.activeId(); made.push(page); D.home(P0); const next = tabs.activeId(); check('Dotted frompage returns to the fixed Home and retains the website', next === home && tabs.wcOf(page) === destination); await tabs.navigationOf(next); await loaded(next); wc = tabs.wcOf(next); listen(wc);
    // Chromium's media emulation stays local to this hidden WebContents.
    wc.debugger.attach('1.3');
    try {
      await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await freeze('kinetic', 'dark', 'open');
      check('Dotted reduced motion uses crossfades', await js("EpochThemeHost.status().reduced && document.documentElement.dataset.dottedMotion === 'crossfade'"));
    } finally { wc.debugger.detach(); }
    await js('EpochThemeHost.freeze(null)');
    await invoke('themes:set', shell, { patch: { theme: 'city' } });
    await until(() => tabs.wcOf(next)?.getURL().startsWith('dot-plugin://road/__epoch_home__.html'));
    check('City still uses the protected Road scene', (await tabs.homeState(next)).commands.some(c => c.c.startsWith('/car ')));
    check('Dotted moments have no console or shader errors', errors.length === 0, errors);
  } finally {
    looks.configure(savedLook);
    H.configure(P0, { theme: original.theme, pinned: original.pinned, shuffle: original.shuffle });
    for (const id of [...new Set(made)]) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(selected)) tabs.activate(selected);
  }
};
