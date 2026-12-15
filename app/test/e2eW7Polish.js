// Hidden, bridge-free dashboard fixture; file assets only, no store or external actions.
'use strict';
module.exports = async ({ check, until, P0, mainExports }) => {
  const { WebContentsView, session, shell } = require('electron'), path = require('node:path'), K = require('../widget-kit');
  const isolated = session.fromPartition('w7-polish');
  isolated.webRequest.onBeforeRequest((details, done) => done({ cancel: !details.url.startsWith('file://') }));
  const view = new WebContentsView({ webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, session: isolated } });
  const wc = view.webContents, host = mainExports.windowOf(P0).win, D = code => wc.executeJavaScript(code);
  const openExternal = shell.openExternal, showItemInFolder = shell.showItemInFolder;
  shell.openExternal = async () => {}; shell.showItemInFolder = () => {};
  host.contentView.addChildView(view, 0); view.setVisible(false);
  try {
    await wc.loadFile(path.join(__dirname, '../pages/dashboard.html'));
    const widgets = ['sans', 'mono', 'dot'].flatMap((font, i) => [
      K.widget({ id: 'number-' + i, type: 'stat', title: 'Number', data: { value: 12345678, label: 'Total' }, source: { kind: 'epoch', data: 'spend' }, style: { font }, grid: { x: i * 4, y: 0, w: 4, h: 1 } }),
      K.widget({ id: 'clock-' + i, type: 'clock', title: 'Clock', data: { zones: ['Europe/Lisbon'] }, source: { kind: 'live', data: 'clock' }, style: { font, size: 'small' }, grid: { x: i * 4, y: 1, w: 4, h: 1 } })
    ]);
    widgets.push(...['timer', 'countdown', 'time-until'].map((type, i) => K.widget({ id: type, type, title: type, data: type==='time-until'?{until:'17:30',label:'Work'}:{seconds:3599}, source: {kind:'live',data:type}, grid: {x:i*4,y:2,w:4,h:1} })));
    widgets.push({ ...K.widget({ id: 'panels', type: 'list', title: 'Panels', data: {items:[]}, source: {kind:'epoch',data:'panels'}, grid: {x:0,y:3,w:4,h:1} }), local: {panels:[{id:'fixture',name:'Inbox',unread:12345678}]} });
    await D(`window.inspectDashboard(${JSON.stringify({ revision: 1, dashboards: [{ id: 'polish', name: 'Display fixture', widgets }] })},'polish')`);
    check('W7 Doto loads from the packaged local face', await D("document.fonts.load('700 28px Doto','0123456789').then(f=>f.some(n=>n.family==='Doto'&&n.status==='loaded'))"));
    for (const [width, height] of [[1280, 800], [1440, 900], [1024, 700]]) {
      view.setBounds({ x: 0, y: 0, width, height });
      await until(() => D(`innerWidth===${width}`));
      for (const theme of ['dark', 'light']) {
        const tokens = require('../plugin-starters/dot-' + theme + '/tokens.json');
        await D(`document.documentElement.dataset.epochTheme='dot-${theme}';Object.entries(${JSON.stringify(tokens)}).forEach(([k,v])=>{if(typeof v==='string')document.documentElement.style.setProperty('--'+k,v);});true`);
        {const ok=await D(`(() => {
          const values=[...document.querySelectorAll('.widget-number,.widget-time-value')];
          const fits=n=>{const b=n.closest('.widget-content').getBoundingClientRect(),r=document.createRange();r.selectNodeContents(n);return [...r.getClientRects()].every(t=>t.left>=b.left-1&&t.right<=b.right+1);};
          return values.length===10 && values.every(n=>{const c=getComputedStyle(n);return c.fontFamily.startsWith('Doto')&&c.fontWeight==='700'&&c.maskImage==='none'&&c.fontVariantNumeric==='tabular-nums'&&fits(n);}) && [...document.querySelectorAll('.widget-heading h2,.widget-meta')].every(n=>!getComputedStyle(n).fontFamily.includes('Doto')) && document.documentElement.scrollWidth<=innerWidth;
        })()`);
        check('W7 ' + width + ' ' + theme + ' display values fit and labels stay in Geist', ok, ok?undefined:await D(`(() => {const values=[...document.querySelectorAll('.widget-number,.widget-time-value')];return JSON.stringify({n:values.length,v:values.map(n=>{const c=getComputedStyle(n),b=n.closest('.widget-content')?.getBoundingClientRect(),r=document.createRange();r.selectNodeContents(n);const rs=[...r.getClientRects()];return [n.className,c.fontFamily.slice(0,12),c.fontWeight,c.maskImage.slice(0,10),c.fontVariantNumeric,b&&Math.round(b.left)+'-'+Math.round(b.right),rs.map(t=>Math.round(t.left)+'-'+Math.round(t.right)).join('|'),n.textContent.slice(0,16)];}),heads:[...document.querySelectorAll('.widget-heading h2,.widget-meta')].filter(n=>getComputedStyle(n).fontFamily.includes('Doto')).length,sw:document.documentElement.scrollWidth,iw:innerWidth});})()`));}
      }
    }
    check('W7 clock digits keep their width on ticks', await D(`(() => {
      const n=document.querySelector('.widget-time-value'),probe=document.createElement('span');probe.style.font=getComputedStyle(n).font;probe.style.fontVariantNumeric='tabular-nums';probe.style.whiteSpace='pre';n.replaceChildren(probe);
      const widths=['11:11','22:22','00:00','88:88'].map(t=>{probe.textContent=t;return probe.getBoundingClientRect().width;});return Math.max(...widths)-Math.min(...widths)<.1;
    })()`));
  } finally {
    shell.openExternal = openExternal; shell.showItemInFolder = showItemInFolder;
    host.contentView.removeChildView(view); if (!wc.isDestroyed()) wc.close();
  }
};
