// Existing hidden runner and test-only renderer fixtures; no network or native file actions.
'use strict';
module.exports = async ({ S, check, until, tabs, loaded, P0, mainExports }) => {
  const owner = mainExports.windowOf(P0), plugins = require('../plugins').of(P0), previous = tabs.activeId(), oldTheme = plugins.data.theme;
  const oldSize = owner.win.getContentSize(), now = Date.now(), shell = owner.shellView.webContents;
  const finished = { id: 8701, filename: 'Quarterly report.pdf', host: 'outlook.cloud.microsoft', state: 'completed', total: 2200000, received: 2200000, at: now, endedAt: now };
  const data = [finished, { ...finished, id: 8702, host: 'very-long-source-host.'.repeat(8) + 'example.test' }, { ...finished, id: 8703, state: 'progressing', total: 9000000, speed: 120000, canResume: true }, { ...finished, id: 8704, state: 'interrupted', error: 'Download interrupted' }];
  const key = async keyCode => { shell.sendInputEvent({ type: 'keyDown', keyCode }); if (keyCode === 'Return') shell.sendInputEvent({ type: 'char', keyCode: '\r' }); shell.sendInputEvent({ type: 'keyUp', keyCode }); };
  const opened = () => S("!document.getElementById('downloadsPanel').hidden");
  const buttonState = async (theme, state) => check('W10 Downloads ' + theme + ' ' + state + ' button, glyph and progress colours', !!await until(() => S(`(() => {
    const b=document.getElementById('dl'), c=getComputedStyle(b), probe=document.createElement('span');
    probe.style.color=${JSON.stringify({ attention: 'var(--fg)', recent: 'color-mix(in srgb,var(--fg) 65%,var(--muted))', rest: 'var(--muted)' }[state])};
    document.body.append(probe); const expected=getComputedStyle(probe).color;
    probe.style.color=${JSON.stringify({ attention: 'var(--accent)', recent: 'color-mix(in srgb,var(--accent) 70%,var(--muted))', rest: 'var(--muted)' }[state])};
    const accent=getComputedStyle(probe).color; probe.remove();
    const glyph=b.querySelector('.downloads-glyph circle');
    return b.dataset.downloadState===${JSON.stringify(state)} && c.color===expected && !!glyph && getComputedStyle(glyph).fill===expected
      && getComputedStyle(b.querySelector('.downloads-ring')).color===accent && getComputedStyle(b.querySelector('.downloads-count')).backgroundColor===accent && c.boxShadow==='none' && c.filter==='none';
  })()`)));
  let page;
  try {
    check('W7 Downloads host stays hidden', !owner.win.isVisible());
    await until(() => S('!!window.epochDownloadsPanel'));
    owner.win.setContentSize(1280, 800);
    await S(`epochDownloadsPanel.hide();epochDownloadsPanel.fixture(${JSON.stringify(data)})`);
    for (const theme of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + theme });
      await until(() => S(`document.documentElement.dataset.epochTheme === 'dot-${theme}'`));
      await S(`epochDownloadsPanel.fixture([]).then(() => epochDownloadsPanel.fixture(${JSON.stringify(data)}))`);
      await buttonState(theme, 'attention');
      await S("document.getElementById('dl').click();true"); await until(opened);
      await buttonState(theme, 'recent');
      check('W7 Downloads ' + theme + ' has no close or Clear list', await S("!document.querySelector('#downloadsPanel .epoch-close,#downloadsPanel [aria-label=\"Close downloads\"],#downloadsPanel [data-action=clear]') && !document.getElementById('downloadsPanel').textContent.includes('Clear list') && [...document.querySelectorAll('#downloadsPanel footer button')].map(n=>n.textContent).join('|') === 'Open Downloads folder|Show all'"));
      {const okv=!!await until(() => S(`(() => {
        const b=document.getElementById('dl'),p=document.getElementById('downloadsPanel'),r=b.getBoundingClientRect(),v=p.getBoundingClientRect(),bar=document.querySelector('.bar').getBoundingClientRect();
        return !b.hidden && v.top>=Math.max(r.bottom,bar.bottom)+7 && b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      })()`));check('W7 Downloads ' + theme + ' trigger stays visible above the panel', okv, okv?undefined:await S(`(() => {const b=document.getElementById('dl'),p=document.getElementById('downloadsPanel'),r=b.getBoundingClientRect(),v=p.getBoundingClientRect(),bar=document.querySelector('.bar').getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return JSON.stringify({iw:innerWidth,ih:innerHeight,hidden:b.hidden,btn:[r.x,r.y,r.bottom].map(Math.round),panelTop:Math.round(v.top),barBottom:Math.round(bar.bottom),hit:hit&&(hit.id||hit.className)});})()`));}
      check('W7 Downloads ' + theme + ' background has alpha 1', await S(`(() => {
        const p=document.getElementById('downloadsPanel'), c=getComputedStyle(p),colour=c.backgroundColor;
        const alpha=colour.includes('/')?parseFloat(colour.split('/')[1]):colour.startsWith('rgba(')?parseFloat(colour.split(',')[3]):colour==='transparent'?0:1;
        return /^(rgb|color)/.test(colour) && alpha===1 && c.opacity==='1';
      })()`));
      check('W7 Downloads ' + theme + ' row metadata stays on one line at 1280×800', await S(`(() => {
        const nodes=[...document.querySelectorAll('#downloadsPanel .download-meta')], rows=nodes.map(n=>{const c=getComputedStyle(n),b=n.getBoundingClientRect();return b.height<=parseFloat(c.lineHeight)+1 && c.whiteSpace==='nowrap' && c.overflowX==='hidden';});
        const host=document.querySelector('#downloadsPanel [data-id="8702"] .download-host'),c=getComputedStyle(host),parts=host.parentElement.children;
        return nodes.length===4 && rows.every(Boolean) && c.textOverflow==='ellipsis' && host.scrollWidth>host.clientWidth && [...parts].filter(n=>n!==host).every(n=>n.scrollWidth<=n.clientWidth+1);
      })()`));
      await S("document.getElementById('dl').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));document.getElementById('dl').click();true");
      check('W7 Downloads ' + theme + ' arrow toggles closed and takes focus', await S("document.getElementById('downloadsPanel').hidden && document.activeElement===document.getElementById('dl') && document.getElementById('dl').getAttribute('aria-expanded')==='false'"));
      await S(`epochDownloadsPanel.fixture(${JSON.stringify(data)}, Date.now()+30001)`);
      await buttonState(theme, 'rest');
    }
    await key('Return'); check('W7 Downloads Enter opens from its arrow', !!await until(opened));
    await S("document.querySelector('#downloadsPanel .download-row').focus();true"); await key('Down');
    check('W7 Downloads arrow keys move between rows', !!await until(() => S("document.activeElement.dataset.id==='8702'")));
    await key('Tab'); check('W7 Downloads Tab reaches row actions', !!await until(() => S("document.activeElement.matches('#downloadsPanel button')")));
    await key('Escape'); check('W7 Downloads Escape closes and restores focus', !!await until(() => S("document.getElementById('downloadsPanel').hidden && document.activeElement===document.getElementById('dl')")));
    await S('epochDownloadsPanel.show()');
    check('W7 Downloads alpha theme tokens still paint an opaque surface', await S(`(() => {
      const p=document.getElementById('downloadsPanel');p.style.setProperty('--panel','rgb(20 20 22 / .2)');const c=getComputedStyle(p).backgroundColor;p.style.removeProperty('--panel');return c.startsWith('color(srgb ') && (!c.includes('/') || parseFloat(c.split('/')[1])===1);
    })()`));
    await S("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));true");
    check('W7 Downloads outside click closes and restores focus', await S("document.getElementById('downloadsPanel').hidden && document.activeElement===document.getElementById('dl')"));
    await S('epochDownloadsPanel.fixture([])'); await S('epochDownloadsPanel.show()');
    check('W7 Downloads empty panel keeps its arrow and a useful focus target', await S("!document.getElementById('dl').hidden && document.activeElement===document.querySelector('#downloadsPanel footer button')"));
    await S("document.getElementById('dl').click();true");
    await S(`epochDownloadsPanel.fixture(${JSON.stringify(data)})`); await S('epochDownloadsPanel.show()');
    const existing = new Set(tabs.list().tabs.map(t => t.id));
    await S("document.querySelector('#downloadsPanel [data-action=showAll]').click();true");
    const all = await until(() => tabs.list().tabs.find(t => t.internal === 'downloads' && t.id === tabs.activeId()));
    if (!existing.has(all.id)) page = all.id;
    await loaded(all.id);
    check('W7 Downloads full page retains Clear list', await tabs.wcOf(all.id).executeJavaScript("document.getElementById('downloadsClear').textContent==='Clear list' && !document.getElementById('downloadsClear').disabled"));
  } finally {
    await S('epochDownloadsPanel.hide();epochDownloadsPanel.fixture(null)').catch(() => {});
    if (page && tabs.has(page)) tabs.close(page); if (tabs.has(previous)) tabs.activate(previous);
    plugins.configure({ theme: oldTheme }); owner.win.setContentSize(...oldSize);
  }
};
