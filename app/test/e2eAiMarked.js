// Hidden AI-marked content and uBlock badware checks (§§430-431): local loopback fixtures only.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : (c >>> 1); t[n] = c >>> 0; }
  return t;
})();
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const ty = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([ty, data])), 0);
  return Buffer.concat([len, ty, data, crc]);
}
function makePng(w, h, ...extraChunks) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(h * (1 + w * 4));
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...extraChunks,
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}
const tEXt = (k, v) => pngChunk('tEXt', Buffer.from(`${k}\0${v}`, 'latin1'));
const zTXt = (k, v) => pngChunk('zTXt', Buffer.concat([Buffer.from(`${k}\0`, 'latin1'), Buffer.from([0]), zlib.deflateSync(Buffer.from(v, 'latin1'))]));
const iTXt = (k, v) => pngChunk('iTXt', Buffer.concat([Buffer.from(`${k}\0`, 'latin1'), Buffer.from([0, 0, 0, 0]), Buffer.from(v, 'utf8')]));
const b64u = s => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

module.exports = async ({ check, until, sleep, tabs, W, loaded, P0 }) => {
  const blocker = require('../blocker');
  const safe = require('../safe-browsing');
  const aiMarked = require('../ai-marked');
  const nav = require('../nav-extras');
  const settings = require('../settings-store').of(P0);
  const savedBlocker = settings.get('blocker');
  const savedSafe = settings.get('safeBrowsing');
  const prevActive = tabs.activeId();
  const opened = [];

  const pngClean = makePng(240, 240);
  const pngC2pa = makePng(240, 240, tEXt('XML:com.adobe.xmp', '<x:xmpmeta>trainedAlgorithmicMedia</x:xmpmeta>'));
  const pngSd = makePng(240, 240, tEXt('parameters', 'cat portrait\nSteps: 24, Sampler: Euler a, CFG scale: 7'));
  const pngComfy = makePng(240, 240, zTXt('prompt', '{"3":{"class_type":"KSampler","inputs":{}}}'));
  const pngNovel = makePng(240, 240, iTXt('Software', 'NovelAI'));
  const pngSmall = makePng(100, 100, tEXt('XML:com.adobe.xmp', '<x:xmpmeta>trainedAlgorithmicMedia</x:xmpmeta>'));
  const pngOver512 = makePng(240, 240, tEXt('comment', 'x'.repeat(540 * 1024)), tEXt('XML:com.adobe.xmp', '<x:xmpmeta>trainedAlgorithmicMedia</x:xmpmeta>'));

  const listFiles = new Map(blocker.LISTS.map(({ id }) => ['/lists/' + id, path.join(__dirname, '..', 'adblock-lists', id + '.txt')]));
  const hits = [];
  let fixtureListsActive = true;
  let port = 0;
  const at = (host, p = '/') => `http://${host}:${port}${p}`;

  const server = http.createServer((req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    const reqUrl = new URL(req.url, `http://${host}:${port}`);
    const p = reqUrl.pathname;
    if (listFiles.has(p)) {
      let body = fs.readFileSync(listFiles.get(p), 'utf8');
      if (fixtureListsActive && p === '/lists/ublock-badware') {
        body += '\n||badware-risk.test^\n||badware-exc.test^\n@@||badware-exc.test/safe$document\n||badware-sub.test/bad.js$script\n';
      } else if (fixtureListsActive && p === '/lists/peter-lowe') {
        body += '\n||plowe-ad.test^\n';
      }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end(body);
    }
    hits.push({ host, path: p, url: req.url });

    // PNG routes for HTTP-cache-only image metadata tests
    const pngs = {
      '/img-c2pa.png': pngC2pa,
      '/img-sd.png': pngSd,
      '/img-comfy.png': pngComfy,
      '/img-nai.png': pngNovel,
      '/img-small.png': pngSmall,
      '/img-clean.png': pngClean,
      '/img-over512k.png': pngOver512,
      '/img-never.png': pngC2pa
    };
    if (Object.hasOwn(pngs, p)) {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' });
      return res.end(pngs[p]);
    }
    if (p === '/img-nostore.png') {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      return res.end(pngC2pa);
    }
    if (p === '/bad.js') {
      res.writeHead(200, { 'content-type': 'application/javascript' });
      return res.end('window.badSubRan = true;');
    }
    if (p === '/ad.js') {
      res.writeHead(200, { 'content-type': 'application/javascript' });
      return res.end('window.ploweRan = true;');
    }

    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (p === '/sub-test') {
      return res.end(`<!doctype html><title>Sub</title><script src="${at('badware-sub.test', '/bad.js')}"></script><script src="${at('plowe-ad.test', '/ad.js')}"></script><p>ok</p>`);
    }
    if (host === 'google.test' && p === '/search') {
      const udm = reqUrl.searchParams.get('udm');
      if (udm === '2') {
        return res.end(`<!doctype html><title>Google Images</title>
          <header id="top_nav"><a href="https://civitai.com/">Nav</a></header>
          <div id="r-built" class="isv-r"><a href="/imgres?imgurl=http%3A%2F%2Fclean.test%3A${port}%2Fx.jpg&imgrefurl=https%3A%2F%2Fcivitai.com%2Fimages%2F1">Civitai</a></div>
          <div id="r-firefly"><div class="inner"><a href="/url?q=https%3A%2F%2Fwww.adobe.com%2Fproducts%2Ffirefly%2F">Firefly</a></div></div>
          <div id="r-user" class="isv-r"><a href="/imgres?imgrefurl=${encodeURIComponent(at('user-slop.test', '/pic'))}">Slop</a></div>
          <div id="r-clean" class="isv-r"><a href="${at('clean.test', '/pic')}">Clean</a></div>`);
      }
      return res.end(`<!doctype html><title>Google Web</title>
        <div id="gw-built" class="g"><a href="/url?q=https%3A%2F%2Fcivitai.com%2Fmodels">Civitai</a></div>
        <div id="gw-user" class="g"><a href="${at('user-slop.test', '/post')}">Slop</a></div>
        <div id="gw-clean" class="g"><a href="${at('clean.test', '/post')}">Clean</a></div>`);
    }
    if (host === 'bing.test' && p === '/images/search') {
      const builtM = JSON.stringify({ purl: 'https://civitai.com/images/2', murl: at('clean.test', '/m.png') });
      return res.end(`<!doctype html><title>Bing Images</title><ul>
        <li id="bi-built"><a class="iusc" m='${builtM}' href="/images/search?view=detailV2&mediaurl=https%3A%2F%2Fcivitai.com%2Fa.jpg">Civitai</a></li>
        <li id="bi-user"><a href="${at('user-slop.test', '/img')}">Slop</a></li>
        <li id="bi-clean"><a href="${at('clean.test', '/img')}">Clean</a></li>
      </ul>`);
    }
    if (host === 'bing.test' && p === '/search') {
      const slopEnc = b64u(at('user-slop.test', '/article'));
      return res.end(`<!doctype html><title>Bing Web</title><ol>
        <li id="bw-built" class="b_algo"><a href="https://civitai.com/">Civitai</a></li>
        <li id="bw-user" class="b_algo"><a href="/ck/a?!&&u=a1${slopEnc}&ntb=1">Slop</a></li>
        <li id="bw-clean" class="b_algo"><a href="${at('clean.test', '/article')}">Clean</a></li>
      </ol>`);
    }
    if (host === 'duckduckgo.test') {
      if (reqUrl.searchParams.get('ia') === 'images' || reqUrl.searchParams.get('iax') === 'images') {
        return res.end(`<!doctype html><title>DDG Images</title><ol>
          <li id="di-built"><a href="/l/?uddg=https%3A%2F%2Fopenart.ai%2Fhome">OpenArt</a></li>
          <li id="di-user"><a href="${at('user-slop.test', '/ddg')}">Slop</a></li>
          <li id="di-clean"><a href="${at('clean.test', '/ddg')}">Clean</a></li>
        </ol>`);
      }
      return res.end(`<!doctype html><title>DDG Web</title><ol>
        <li id="dw-built" data-layout="organic"><a href="/l/?uddg=https%3A%2F%2Fcivitai.com%2F">Civitai</a></li>
        <li id="dw-user" data-layout="organic"><a href="/l/?uddg=${encodeURIComponent(at('user-slop.test', '/ddgw'))}">Slop</a></li>
        <li id="dw-clean" data-layout="organic"><a href="${at('clean.test', '/ddgw')}">Clean</a></li>
      </ol>`);
    }
    if (p === '/images-page') {
      return res.end(`<!doctype html><title>Images</title><body style="margin:0">
        <img id="img-c2pa" src="/img-c2pa.png" style="width:240px;height:240px;display:block">
        <img id="img-shared-thumb" src="/img-c2pa.png" style="width:100px;height:100px;display:block">
        <shreddit-post id="feed-sd"><img id="img-sd" src="${at('cdn.other.test', '/img-sd.png')}" style="width:240px;height:240px;display:block"></shreddit-post>
        <img id="img-comfy" src="/img-comfy.png" style="width:240px;height:240px;display:block">
        <img id="img-nai" src="/img-nai.png" style="width:240px;height:240px;display:block">
        <img id="img-small" src="/img-small.png" style="width:100px;height:100px;display:block">
        <img id="img-clean" src="/img-clean.png" style="width:240px;height:240px;display:block">
        <img id="img-nostore" src="/img-nostore.png" style="width:240px;height:240px;display:block">
        <img id="img-over512k" src="/img-over512k.png" style="width:240px;height:240px;display:block">
      </body>`);
    }
    if (host === 'youtube.test' && p === '/watch') {
      return res.end(`<!doctype html><title>YT Watch</title>
        <ytd-watch-flexy>
          <div id="movie_player" style="width:400px;height:240px;display:block">Video</div>
          <how-this-was-made-section-view-model class="ytwHowThisWasMadeSectionViewModelHost">
            <div class="ytwHowThisWasMadeSectionViewModelBodyText">Sounds or visuals were altered or fully generated. <a id="yt-help" href="//support.google.com/youtube/answer/15447836?hl=en">Learn more</a></div>
          </how-this-was-made-section-view-model>
        </ytd-watch-flexy>`);
    }
    if (host === 'youtube.test' && p === '/shorts/1') {
      return res.end(`<!doctype html><title>YT Shorts</title>
        <ytd-shorts>
          <div id="shorts-player" style="width:240px;height:400px;display:block">Short</div>
          <div id="shorts-panel-container"><div id="anchored-panel">
            <how-this-was-made-section-view-model>
              <a href="//support.google.com/youtube/answer/15447836?hl=en">Learn more</a>
            </how-this-was-made-section-view-model>
          </div></div>
        </ytd-shorts>`);
    }
    if (host === 'pixiv.test' && p === '/en/tags/AI') {
      return res.end(`<!doctype html><title>Pixiv Tag</title><ul>
        <li id="px-ai"><a href="/novel/show.php?id=1">Work</a><a href="https://www.pixiv.help/hc/articles/11866167926809">AI-generated</a></li>
        <li id="px-clean"><a href="/en/artworks/2">Clean work</a></li>
      </ul>`);
    }
    if (host === 'pixiv.test' && p === '/en/artworks/1') {
      return res.end(`<!doctype html><title>Pixiv Detail</title><main><section>
        <figure id="px-fig" style="width:300px;height:300px;display:block">Art</figure>
        <figcaption><footer><ul>
          <li id="px-tag-li"><a href="https://www.pixiv.help/hc/articles/11866167926809">AI-generated</a></li>
        </ul></footer></figcaption>
      </section></main>`);
    }
    res.end('<!doctype html><title>Fixture</title><p>clean page</p>');
  });

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  port = server.address().port;

  const open = (url, activate = true) => { const id = tabs.create({ url, activate }); opened.push(id); return id; };
  const reload = wc => new Promise(r => { const t = setTimeout(r, 10000); wc.once('did-stop-loading', () => { clearTimeout(t); r(); }); wc.reload(); });
  const warning = id => until(() => {
    const wc = tabs.wcOf(id);
    return wc && !wc.isLoading() && wc.getURL().startsWith(safe.WARNING)
      && wc.executeJavaScript('document.getElementById("continue")?.href.includes("?action=continue")');
  }, 12000);
  const ownerClick = async (wc, id) => {
    const p = await wc.executeJavaScript(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 });
  };
  const hitsFor = (host, p) => hits.filter(h => h.host === host && (!p || h.path === p)).length;
  const disp = (wc, id) => wc.executeJavaScript(`getComputedStyle(document.getElementById(${JSON.stringify(id)})).display`);
  const flt = (wc, id) => wc.executeJavaScript(`getComputedStyle(document.getElementById(${JSON.stringify(id)})).filter`);

  let nextTick = 0;
  let loadedCustomLists = false;

  try {
    // ---- Part 1: uBlock badware warnings + Peter Lowe's list ----
    await until(() => blocker.status().source !== 'domains', 30000);
    settings.set('blocker', { enabled: true, annoyances: true, aiMarked: false, aiSites: [], exceptions: [] });
    settings.set('safeBrowsing', { enabled: true });

    blocker._setListUrls(Object.fromEntries(blocker.LISTS.map(({ id }) => [id, at('127.0.0.1', '/lists/' + id)])));
    nextTick = Math.max(Date.now(), blocker.status().nextCheck || 0) + 864e5;
    blocker._setNow(() => nextTick);
    const refreshed = await blocker._check();
    blocker._setNow(null);
    loadedCustomLists = true;
    check('430 badware and Peter Lowe lists load from loopback fixture',
      !!refreshed?.ok && blocker.status().lists.some(l => l.id === 'ublock-badware') && blocker.status().lists.some(l => l.id === 'peter-lowe'), refreshed);

    const bwTab = open(at('127.0.0.1', '/clean')); await loaded(bwTab);
    tabs.navigate(bwTab, at('badware-risk.test', '/trap'));
    check('430 uBlock badware top-level hit shows Dangerous site before reaching host',
      !!await warning(bwTab) && hitsFor('badware-risk.test') === 0
      && await W(bwTab).executeJavaScript(`document.querySelector('h1').textContent === 'Dangerous site' && document.getElementById('host').textContent === 'badware-risk.test' && document.getElementById('list').textContent === 'uBlock badware risks'`));

    await W(bwTab).executeJavaScript('document.getElementById("continue").click(); true'); await sleep(150);
    check('430 synthetic script click cannot bypass uBlock badware warning',
      W(bwTab).getURL().startsWith(safe.WARNING) && hitsFor('badware-risk.test') === 0);

    await ownerClick(W(bwTab), 'continue');
    check('430 owner Continue anyway loads risky page and allows session host',
      !!await until(() => W(bwTab).getURL() === at('badware-risk.test', '/trap') && !W(bwTab).isLoading()) && hitsFor('badware-risk.test', '/trap') === 1);

    tabs.navigate(bwTab, at('badware-risk.test', '/later'));
    check('430 session allowance covers another path on same host',
      !!await until(() => W(bwTab).getURL() === at('badware-risk.test', '/later') && !W(bwTab).isLoading()));

    const excTab = open(at('badware-exc.test', '/safe')); await loaded(excTab);
    check('430 @@ exception prevents uBlock badware warning',
      W(excTab).getURL() === at('badware-exc.test', '/safe') && hitsFor('badware-exc.test', '/safe') === 1);

    const subTab = open(at('127.0.0.1', '/sub-test')); await loaded(subTab);
    await sleep(250);
    check('430 badware $script and Peter Lowe block subresources without danger page',
      W(subTab).getURL() === at('127.0.0.1', '/sub-test')
      && !await W(subTab).executeJavaScript('!!window.badSubRan || !!window.ploweRan')
      && hitsFor('badware-sub.test', '/bad.js') === 0 && hitsFor('plowe-ad.test', '/ad.js') === 0);

    // ---- Settings UI & Context Menu ----
    const setTab = tabs.openSettings(); await loaded(setTab);
    const swc = tabs.wcOf(setTab), I = js => swc.executeJavaScript(js);
    await until(() => I('!!document.getElementById("aiMarkedOn")'), 5000);
    check('431 Hide AI-marked content defaults off and hides AI sites list',
      await I('!document.getElementById("aiMarkedOn").checked && !document.getElementById("aiMarkedOn").disabled && document.getElementById("aiSitesHeading").hidden && document.getElementById("aiSites").hidden && document.getElementById("noAiSites").hidden'));

    await I('document.getElementById("blockOn").click(); true');
    check('431 disabling blocking disables Hide AI-marked content switch',
      !!await until(() => I('document.getElementById("aiMarkedOn").disabled'), 4000));
    await I('document.getElementById("blockOn").click(); true');
    check('431 re-enabling blocking enables Hide AI-marked content switch',
      !!await until(() => I('!document.getElementById("aiMarkedOn").disabled'), 4000));

    check('431 context menu omits Mark site as AI while switch is off',
      !nav.contextMenuItems(subTab, { linkURL: at('user-slop.test', '/a'), editFlags: {} }, P0).some(x => x.label === 'Mark site as AI'));

    await I('document.getElementById("aiMarkedOn").click(); true');
    check('431 toggling Hide AI-marked content saves setting and reveals AI sites section',
      !!await until(() => settings.get('blocker').aiMarked === true && I('!document.getElementById("aiSitesHeading").hidden && !document.getElementById("noAiSites").hidden'), 5000));

    // ---- Part 2F: AI-site list + Mark site as AI ----
    aiMarked._setTestHosts({
      search: { 'google.test': 'google', 'bing.test': 'bing', 'duckduckgo.test': 'ddg' },
      platforms: { 'youtube.test': 'youtube.com', 'pixiv.test': 'pixiv.net' }
    });

    const markWrapped = at('bing.test', `/ck/a?!&&u=a1${b64u(at('user-slop.test', '/marked'))}&ntb=1`);
    const gWebTab = open(at('google.test', '/search?q=cat&udm=14')); await loaded(gWebTab);
    check('431 Google web results keep built-in list visible before user mark',
      !!await until(async () => await disp(W(gWebTab), 'gw-built') !== 'none' && await disp(W(gWebTab), 'gw-user') !== 'none', 4000));

    const menuItem = nav.contextMenuItems(gWebTab, { linkURL: markWrapped, editFlags: {} }, P0).find(x => x.label === 'Mark site as AI');
    check('431 context menu offers Mark site as AI on links while enabled', !!menuItem);
    menuItem.click();
    check('431 Mark site as AI unwraps redirect, saves siteOf, updates active tab live and updates Settings',
      !!await until(async () => settings.get('blocker').aiSites.includes('user-slop.test')
        && await disp(W(gWebTab), 'gw-user') === 'none'
        && await disp(W(gWebTab), 'gw-built') !== 'none'
        && await disp(W(gWebTab), 'gw-clean') !== 'none'
        && await I('document.getElementById("noAiSites").hidden && document.getElementById("aiSites").textContent.includes("user-slop.test")'), 6000));

    const gImgTab = open(at('google.test', '/search?q=cat&udm=2')); await loaded(gImgTab);
    check('431 Google Images hides built-in AI sites (including :upward(2)) and user sites, keeps header and clean result',
      !!await until(async () => await disp(W(gImgTab), 'r-built') === 'none'
        && await disp(W(gImgTab), 'r-firefly') === 'none'
        && await disp(W(gImgTab), 'r-user') === 'none'
        && await disp(W(gImgTab), 'r-clean') !== 'none'
        && await disp(W(gImgTab), 'top_nav') !== 'none', 6000));

    const bImgTab = open(at('bing.test', '/images/search?q=cat')); await loaded(bImgTab);
    check('431 Bing Images unwraps iusc/mediaurl and hides built-in and user sites',
      !!await until(async () => await disp(W(bImgTab), 'bi-built') === 'none'
        && await disp(W(bImgTab), 'bi-user') === 'none'
        && await disp(W(bImgTab), 'bi-clean') !== 'none', 6000));

    const bWebTab = open(at('bing.test', '/search?q=cat')); await loaded(bWebTab);
    check('431 Bing Web keeps built-in list visible and hides user-marked /ck/a result',
      !!await until(async () => await disp(W(bWebTab), 'bw-built') !== 'none'
        && await disp(W(bWebTab), 'bw-user') === 'none'
        && await disp(W(bWebTab), 'bw-clean') !== 'none', 6000));

    const dImgTab = open(at('duckduckgo.test', '/?q=cat&iax=images&ia=images')); await loaded(dImgTab);
    check('431 DDG Images unwraps /l/?uddg= and hides built-in and user sites',
      !!await until(async () => await disp(W(dImgTab), 'di-built') === 'none'
        && await disp(W(dImgTab), 'di-user') === 'none'
        && await disp(W(dImgTab), 'di-clean') !== 'none', 6000));

    const dWebTab = open(at('duckduckgo.test', '/?q=cat&ia=web')); await loaded(dWebTab);
    check('431 DDG Web keeps built-in list visible and hides user-marked /l/?uddg= result',
      !!await until(async () => await disp(W(dWebTab), 'dw-built') !== 'none'
        && await disp(W(dWebTab), 'dw-user') === 'none'
        && await disp(W(dWebTab), 'dw-clean') !== 'none', 6000));

    // Per-site exception disables hiding on google.test
    settings.set('blocker', { ...settings.get('blocker'), exceptions: ['google.test'] });
    await reload(W(gImgTab)); await loaded(gImgTab);
    await sleep(350);
    check('431 per-site blocking exception turns off AI hiding on google.test',
      await disp(W(gImgTab), 'r-built') !== 'none' && await disp(W(gImgTab), 'r-user') !== 'none');
    settings.set('blocker', { ...settings.get('blocker'), exceptions: [] });

    // Remove user site via Settings button
    await I('document.querySelector("#aiSites button").click(); true');
    check('431 Settings Remove button deletes site from blocker.aiSites',
      !!await until(() => settings.get('blocker').aiSites.length === 0 && I('!document.getElementById("noAiSites").hidden'), 5000));

    // ---- Part 2D: HTTP-cache-only image metadata + zero-network proof ----
    const imgHitsBefore = hits.length;
    const imgTab = open(at('page.test', '/images-page')); await loaded(imgTab);
    const iwc = W(imgTab); iwc.setBackgroundThrottling(false);
    await until(() => iwc.executeJavaScript('Array.from(document.images).every(i => i.complete && i.naturalWidth > 0)'), 8000);
    await sleep(300);
    check('431 cached C2PA, SD, ComfyUI and NovelAI >=200px images blur/hide card; small/shared/clean/no-store/>512KB do not',
      !!await until(async () => await flt(iwc, 'img-c2pa') === 'blur(32px)'
        && await flt(iwc, 'img-comfy') === 'blur(32px)'
        && await flt(iwc, 'img-nai') === 'blur(32px)'
        && await disp(iwc, 'feed-sd') === 'none', 8000)
      && await flt(iwc, 'img-shared-thumb') === 'none'
      && await flt(iwc, 'img-small') === 'none'
      && await flt(iwc, 'img-clean') === 'none'
      && await flt(iwc, 'img-nostore') === 'none'
      && await flt(iwc, 'img-over512k') === 'none');

    // Proof that cache: 'only-if-cached' never hit the network for any image check
    const netImgHits = hits.slice(imgHitsBefore);
    const neverOk = await aiMarked.checkImageForFrame(iwc, iwc.mainFrame, at('127.0.0.1', '/img-never.png'));
    const cacheOnlyProof = ['/img-c2pa.png', '/img-comfy.png', '/img-nai.png', '/img-clean.png', '/img-nostore.png', '/img-over512k.png']
      .every(p => netImgHits.filter(h => h.path === p).length === 1)
      && netImgHits.filter(h => h.host === 'cdn.other.test' && h.path === '/img-sd.png').length === 1
      && neverOk === false && hitsFor('127.0.0.1', '/img-never.png') === 0;
    check('431 image metadata inspection reads HTTP cache only and never hits network', cacheOnlyProof, {
      nostoreHits: netImgHits.filter(h => h.path === '/img-nostore.png').length,
      neverHits: hitsFor('127.0.0.1', '/img-never.png'),
      neverOk
    });
    check('431 isolated preload leaves no globals in page main world',
      await iwc.executeJavaScript('typeof window.epoch === "undefined" && typeof window.aiMarked === "undefined" && typeof window.unwrapSearchUrl === "undefined"'));

    // ---- Part 2E: Verified platform labels ----
    const ytwTab = open(at('youtube.test', '/watch?v=1')); await loaded(ytwTab);
    check('431 YouTube Watch blurs player when altered/synthetic answer/15447836 link is present',
      !!await until(async () => await flt(W(ytwTab), 'movie_player') === 'blur(32px)', 5000));
    await W(ytwTab).executeJavaScript('document.getElementById("yt-help").setAttribute("href", "//support.google.com/youtube/answer/15569972?hl=en"); true');
    check('431 YouTube Watch clears blur for auto-dubbing answer/15569972 link',
      !!await until(async () => await flt(W(ytwTab), 'movie_player') === 'none', 5000));

    const ytsTab = open(at('youtube.test', '/shorts/1')); await loaded(ytsTab);
    check('431 YouTube Shorts blurs #shorts-player when answer/15447836 link is present',
      !!await until(async () => await flt(W(ytsTab), 'shorts-player') === 'blur(32px)', 5000));

    const pxtTab = open(at('pixiv.test', '/en/tags/AI')); await loaded(pxtTab);
    check('431 Pixiv tag listing hides AI-generated work card li and leaves clean li visible',
      !!await until(async () => await disp(W(pxtTab), 'px-ai') === 'none' && await disp(W(pxtTab), 'px-clean') !== 'none', 5000));

    const pxaTab = open(at('pixiv.test', '/en/artworks/1')); await loaded(pxaTab);
    check('431 Pixiv artwork detail blurs figure without hiding footer tag li',
      !!await until(async () => await flt(W(pxaTab), 'px-fig') === 'blur(32px)' && await disp(W(pxaTab), 'px-tag-li') !== 'none', 5000));

    tabs.close(setTab);
  } finally {
    aiMarked._setTestHosts(null);
    settings.set('blocker', savedBlocker);
    settings.set('safeBrowsing', savedSafe);
    if (loadedCustomLists) {
      fixtureListsActive = false;
      nextTick = Math.max(nextTick + 864e5, (blocker.status().nextCheck || 0) + 864e5);
      blocker._setNow(() => nextTick);
      await blocker._check().catch(() => {});
      blocker._setNow(null);
      blocker._setListUrls(null);
    }
    for (const id of opened) { try { if (tabs.list().tabs.some(t => t.id === id)) tabs.close(id); } catch {} }
    try { tabs.activate(prevActive); } catch {}
    await new Promise(r => server.close(r));
  }
};
