// Seven launch-page screenshots across five looks; runs only via EPOCH_SHOT_PASSES=passLaunch.
'use strict';

const icon = (bg, letter) => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${bg}"/><text x="16" y="22" font-family="Georgia,serif" font-size="18" font-weight="700" fill="#fff" text-anchor="middle">${letter}</text></svg>`
);

const PAGES = {
  'northline.uk/west-highland': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>West Highland Line · Northline</title><link rel="icon" href="${icon('#c95b2b', 'N')}">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #121316; color: #e8e5dd; font: 17px/1.68 Georgia, "Iowan Old Style", serif; -webkit-font-smoothing: antialiased; }
  header { display: flex; justify-content: space-between; align-items: center; padding: 16px 40px; border-bottom: 1px solid #26282e; font: 500 12px/1 -apple-system, system-ui, sans-serif; letter-spacing: .12em; text-transform: uppercase; color: #9a968c; }
  header strong { color: #f0ede4; letter-spacing: .16em; }
  header nav { display: flex; gap: 22px; }
  header a { color: inherit; text-decoration: none; }
  main { max-width: 760px; margin: 38px auto 64px; padding: 0 36px; }
  .kicker { font: 600 11.5px/1 -apple-system, system-ui, sans-serif; letter-spacing: .16em; text-transform: uppercase; color: #e27a49; margin: 0 0 12px; }
  h1 { font: 400 42px/1.12 Georgia, serif; letter-spacing: -.015em; margin: 0 0 14px; color: #f5f2ea; }
  .deck { font-size: 19.5px; line-height: 1.5; color: #b8b4aa; margin: 0 0 18px; }
  .byline { font: 12.5px/1.4 -apple-system, system-ui, sans-serif; color: #858279; padding-bottom: 22px; border-bottom: 1px solid #24262c; margin-bottom: 24px; }
  .route-card { background: #191b20; border: 1px solid #2a2d35; border-radius: 12px; padding: 18px 22px; margin: 0 0 26px; font-family: -apple-system, system-ui, sans-serif; }
  .route-head { display: flex; justify-content: space-between; font-size: 11.5px; text-transform: uppercase; letter-spacing: .1em; color: #9a968c; margin-bottom: 14px; }
  .stops { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
  .stop b { display: block; font-size: 14px; color: #f2efe7; margin-bottom: 2px; }
  .stop span { font-size: 12px; color: #e27a49; font-variant-numeric: tabular-nums; }
  .stop small { display: block; font-size: 11px; color: #7f7c74; margin-top: 2px; }
  p { margin: 0 0 18px; }
  h2 { font: 400 24px/1.25 Georgia, serif; color: #f2efe7; margin: 28px 0 10px; }
</style></head>
<body>
<header><strong>Northline</strong><nav><a href="#route">Railways</a><a href="#walks">Walks</a><a href="#almanac">Almanac</a></nav></header>
<main>
  <p class="kicker">Issue 14 · Scottish Railways</p>
  <h1>Five hours north from Queen Street</h1>
  <p class="deck">Past the Clyde sea lochs and across Rannoch Moor, the morning train to Mallaig still sets the pace of a West Highland weekend.</p>
  <div class="byline">By Callum Reid · Published 14 November · 7 min read</div>
  <section class="route-card" id="route" aria-label="Morning service stops">
    <div class="route-head"><span>West Highland Line · Morning Northbound</span><span>Coach B · Panoramic side</span></div>
    <div class="stops">
      <div class="stop"><b>Glasgow</b><span>07:42</span><small>Queen St</small></div>
      <div class="stop"><b>Ardlui</b><span>09:14</span><small>Loch Lomond</small></div>
      <div class="stop"><b>Rannoch</b><span>10:18</span><small>Moor summit</small></div>
      <div class="stop"><b>Glenfinnan</b><span>11:19</span><small>Viaduct trail</small></div>
      <div class="stop"><b>Mallaig</b><span>12:38</span><small>Harbour pier</small></div>
    </div>
  </section>
  <p>Leave Glasgow on the 07:42 and the city clears before Dumbarton. Once the line climbs above Gare Loch, sit on the left-hand side of Coach B: the water stays below the sill all the way to Tarbet, and red deer often stand along the peat banks where the trees thin out.</p>
  <h2>Stepping off at Glenfinnan</h2>
  <p>The 11:19 arrival gives walkers four unhurried hours on the ridge above Loch Shiel before the late-afternoon connection continues toward Mallaig harbour and the evening Skye ferry.</p>
</main></body></html>`,

  'westcoastline.uk/timetables': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Saturday Timetable</title><link rel="icon" href="${icon('#2a6496', 'W')}">
<style>
  body { margin: 0; background: #0f1722; color: #e7edf5; font: 14px/1.5 -apple-system, system-ui, sans-serif; padding: 28px 34px; }
  header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 20px; padding-bottom: 14px; border-bottom: 1px solid #223247; }
  h1 { font-size: 20px; font-weight: 600; margin: 0; }
  .tag { color: #66b3ff; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .08em; }
  table { width: 100%; border-collapse: collapse; background: #152030; border-radius: 10px; overflow: hidden; }
  th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: #8ba0b8; padding: 12px 16px; border-bottom: 1px solid #24354c; }
  td { padding: 13px 16px; border-bottom: 1px solid #1d2c40; font-variant-numeric: tabular-nums; }
  tr.pick { background: #1c314a; }
  .fare { display: inline-block; padding: 3px 9px; border-radius: 99px; background: #1f4b37; color: #7be3b1; font-weight: 600; font-size: 12px; }
</style></head>
<body>
  <header><div><div class="tag">West Coast Rail · Saturday</div><h1>Glasgow Queen Street → Mallaig</h1></div><span>Direct services</span></header>
  <table>
    <thead><tr><th>Departs</th><th>Glenfinnan</th><th>Mallaig</th><th>Coach &amp; Seat</th><th>Flexible Return</th></tr></thead>
    <tbody>
      <tr class="pick"><td><strong>07:42</strong></td><td>11:19</td><td>12:38</td><td>Coach B · Window</td><td><span class="fare">£38.40</span></td></tr>
      <tr><td><strong>12:21</strong></td><td>15:58</td><td>17:16</td><td>Coach A · Table</td><td><span class="fare">£42.80</span></td></tr>
      <tr><td><strong>18:23</strong></td><td>21:54</td><td>23:12</td><td>Coach C · Quiet</td><td><span class="fare">£34.10</span></td></tr>
    </tbody>
  </table>
</body></html>`,

  'mallaigharbour.co.uk/rooms': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pierhouse Inn</title><link rel="icon" href="${icon('#3c7a6b', 'P')}">
<style>
  body { margin: 0; background: #f5f1e8; color: #222925; font: 15px/1.55 Georgia, serif; padding: 28px 34px; }
  header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #d8d1c2; padding-bottom: 14px; margin-bottom: 20px; }
  h1 { font-size: 24px; font-weight: 400; margin: 0; }
  .sub { font: 12px -apple-system, system-ui, sans-serif; color: #5f6c64; text-transform: uppercase; letter-spacing: .1em; }
  .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; font-family: -apple-system, system-ui, sans-serif; }
  .card { background: #fffdf8; border: 1px solid #dcd5c6; border-radius: 10px; padding: 16px; }
  .banner { height: 74px; border-radius: 7px; margin-bottom: 12px; background: linear-gradient(135deg, #2d5c63, #7da89b); }
  .banner.warm { background: linear-gradient(135deg, #6b5344, #c79c74); }
  .card h2 { font-size: 15px; margin: 0 0 4px; }
  .card p { font-size: 13px; color: #59635d; margin: 0 0 10px; }
  .price { font-weight: 600; font-size: 13px; color: #265947; }
</style></head>
<body>
  <header><div><div class="sub">West Inverness-shire</div><h1>The Pierhouse Inn</h1></div><span class="sub">Fri – Sun · 2 Nights</span></header>
  <div class="cards">
    <div class="card"><div class="banner"></div><h2>Sound of Sleat Double</h2><p>Upper floor overlooking the fishing pier and evening ferry berth.</p><span class="price">£145 / night · 2 left</span></div>
    <div class="card"><div class="banner warm"></div><h2>Gable Twin</h2><p>Quiet eaves room with breakfast basket for early walkers.</p><span class="price">£128 / night · Available</span></div>
  </div>
</body></html>`,

  'highlandweather.uk/west-coast': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Lochaber &amp; Skye Waters · Marine Forecast</title><link rel="icon" href="${icon('#4c6ef5', 'M')}">
<style>
  body { margin: 0; background: #10161d; color: #e2ebf3; font: 14px/1.5 -apple-system, system-ui, sans-serif; padding: 26px 32px; }
  .top { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 18px; }
  h1 { font-size: 19px; margin: 0; }
  .pill { padding: 3px 10px; border-radius: 99px; background: #1b382c; color: #6ce0a8; font-size: 12px; font-weight: 600; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 18px; }
  .box { background: #17212b; border: 1px solid #263545; border-radius: 10px; padding: 14px; }
  .box span { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: #849bb0; }
  .box strong { display: block; font-size: 22px; margin-top: 4px; color: #f3f7fb; }
  .bars { display: flex; align-items: flex-end; gap: 10px; height: 76px; background: #17212b; border: 1px solid #263545; border-radius: 10px; padding: 14px 18px; }
  .bar { flex: 1; background: linear-gradient(180deg, #56b4ff, #2b6cb0); border-radius: 4px 4px 0 0; }
</style></head>
<body>
  <div class="top"><h1>Lochaber &amp; Sound of Sleat</h1><span class="pill">Good visibility · Dry</span></div>
  <div class="grid">
    <div class="box"><span>Saturday Wind</span><strong>SW 11 kt</strong></div>
    <div class="box"><span>High Water Mallaig</span><strong>08:14 · 4.3 m</strong></div>
    <div class="box"><span>Cloud Base</span><strong>1,150 m</strong></div>
  </div>
  <div class="bars">
    <div class="bar" style="height:42%"></div><div class="bar" style="height:58%"></div><div class="bar" style="height:76%"></div>
    <div class="bar" style="height:64%"></div><div class="bar" style="height:48%"></div><div class="bar" style="height:35%"></div>
  </div>
</body></html>`,

  'hearthandleaf.co/window-garden': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>A small window garden · Hearth &amp; Leaf</title><link rel="icon" href="${icon('#4e7a5b', 'H')}">
<style>
  body { font: 15px/1.55 Arial, sans-serif; color: #1f1f1f; background: #ffffff; margin: 0; }
  .masthead { background: #e6e6e2; padding: 12px 24px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #ccc; font-size: 13px; }
  .masthead nav a { margin-left: 14px; color: #333; }
  .promo { background: #fff3a8; border-bottom: 1px solid #e0cf70; padding: 10px 24px; font-size: 13px; color: #4a3f00; }
  main { max-width: 920px; margin: 24px auto; padding: 0 24px; }
  .eyebrow { font-size: 12px; text-transform: uppercase; color: #666; letter-spacing: .08em; }
  h1 { font-size: 32px; margin: 8px 0 10px; }
  .intro { font-size: 18px; color: #444; margin: 0 0 8px; }
  .byline { font-size: 12px; color: #777; margin-bottom: 18px; }
  .garden { position: relative; height: 156px; overflow: hidden; margin: 18px 0 24px; border: 8px solid #c9ceb4; border-bottom-width: 14px; background: linear-gradient(90deg, transparent 49.5%, #c9ceb4 49.5% 50.5%, transparent 50.5%), linear-gradient(#dcead0, #f5e9c4); }
  .sun { position: absolute; width: 78px; height: 78px; background: #f3c45a; border-radius: 50%; right: 14%; top: 14px; }
  .plant { position: absolute; bottom: 0; height: 40px; width: 50px; background: #b97654; border-radius: 4px 4px 14px 14px; }
  .one { left: 20%; } .two { left: 46%; height: 30px; width: 62px; background: #dfcb86; } .three { left: 72%; background: #7d9d85; }
  .columns { display: block; }
  aside { background: #f4f4f0; border: 1px solid #d4d4ce; padding: 14px 18px; margin-top: 20px; }
  blockquote { margin: 18px 0; padding-left: 14px; border-left: 3px solid #999; color: #444; }
  footer { padding: 24px; font-size: 12px; color: #777; border-top: 1px solid #e2e2de; margin-top: 28px; }
</style></head>
<body>
  <header class="masthead"><strong>HEARTH &amp; LEAF</strong><nav><a href="#light">Growing</a><a href="#sill">Rooms</a><a href="#almanac">Seasonal</a></nav></header>
  <div class="promo">Subscribe to our daily deals digest · Limited partner offers inside</div>
  <main id="light">
    <div class="eyebrow">Indoor Almanac · Issue 09</div>
    <h1>A small window garden</h1>
    <p class="intro">A little morning light, three terracotta pots, and room on the sill for herbs to winter indoors.</p>
    <div class="byline">By Mara Vance · 4 minute read</div>
    <div class="garden" role="img" aria-label="An illustrated sunny window with three potted herbs">
      <div class="sun"></div><div class="plant one"></div><div class="plant two"></div><div class="plant three"></div>
    </div>
    <div class="columns">
      <article>
        <h2>Begin with the light</h2>
        <p>Watch where sunlight lands before choosing a pot. An east-facing sill warms gently after breakfast and suits rosemary, thyme, and sweet bay through the colder months.</p>
        <blockquote>Leave space between the pots so every leaf gets its own patch of sky.</blockquote>
        <p>Turn each dish a quarter-turn on Sundays and water only when the top inch of compost feels dry to the touch.</p>
      </article>
      <aside id="sill">
        <h2>On the sill</h2>
        <ul><li>Unglazed clay pots with saucers</li><li>Coarse grit mixed into compost</li><li>Mint, lemon thyme, and bay</li></ul>
      </aside>
    </div>
  </main>
  <footer>Hearth &amp; Leaf Journal · Seasonal notes for small kitchens</footer>
</body></html>`,

  'atelierpress.co/timber-and-light': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Timber, Stone, and Northern Light · Atelier Press</title><link rel="icon" href="${icon('#8c5a3c', 'A')}">
<meta name="author" content="Clara Lindqvist · Architecture &amp; Craft · 9 min read">
<style>
  body { margin: 0; font: 17px/1.7 Georgia, serif; background: #f7f4ee; color: #222; }
  main { max-width: 680px; margin: 48px auto; padding: 0 28px; }
</style></head>
<body>
  <header><nav>Architecture · Essays · Archive</nav></header>
  <main>
    <article>
      <h1>Timber, Stone, and Northern Light</h1>
      <p class="byline">Clara Lindqvist · Architecture &amp; Craft · 9 min read</p>
      <p>Along the outer fjords of western Norway, boatbuilders framed boathouses from unpainted pine that weathered silver within three winters. Because salt wind dries timber almost as fast as rain wets it, wide eaves and open plank joints mattered far more than varnish or ornament.</p>
      <h2>The joinery of quiet rooms</h2>
      <p>Inside a contemporary workshop built on the same coastline, daylight enters from a high north clerestory rather than a picture window. Bench planes, spruce shavings, and chalk marks stay evenly lit from nine in the morning until dusk without glare across the grain.</p>
      <blockquote>Good materials age at the speed of the people who work beside them, keeping the memory of seasons without asking to be repainted.</blockquote>
      <p>Floors of cleft slate hold the warmth of a small cast-iron stove long after the fire dies down. Where timber meets stone, a narrow shadow gap lets both materials move with winter humidity while keeping the line crisp to the eye.</p>
      <h2>Daylight at sixty degrees north</h2>
      <p>Low winter sun skims across the water and lands high on the Douglas fir rafters, turning the ceiling into a warm lantern above the workbench.</p>
    </article>
  </main>
</body></html>`,

  'studioreel.tv/northern-joinery': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Northern Joinery · Short Film</title><link rel="icon" href="${icon('#d9534f', 'S')}">
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #101215; color: #e8e6e0; font: 14px/1.5 -apple-system, system-ui, sans-serif; padding: 28px 28px 36px; }
  .top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 18px; color: #949189; font-size: 12px; letter-spacing: .08em; text-transform: uppercase; }
  .top strong { color: #eceae3; letter-spacing: .12em; }
  .stage { position: relative; border-radius: 12px; overflow: hidden; background: #08090b; border: 1px solid #262930; box-shadow: 0 18px 40px rgba(0,0,0,.45); }
  video { display: block; width: 100%; aspect-ratio: 16 / 9; height: auto; background: #0b0e13; }
  .meta { margin-top: 18px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
  h1 { font-size: 20px; font-weight: 600; margin: 0 0 6px; color: #f4f2ec; }
  .desc { color: #9c9990; font-size: 13.5px; margin: 0; max-width: 520px; }
  .badge { padding: 5px 10px; border-radius: 99px; border: 1px solid #2e333d; background: #181b21; color: #d5d2c8; font-size: 11.5px; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .chapters { margin-top: 18px; padding-top: 16px; border-top: 1px solid #20232a; display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .ch { background: #16191f; border: 1px solid #232730; border-radius: 8px; padding: 10px 12px; font-size: 12px; }
  .ch.active { border-color: #c8874b; background: #1d1a16; }
  .ch span { display: block; color: #8c887e; font-size: 11px; margin-bottom: 2px; font-variant-numeric: tabular-nums; }
</style></head>
<body>
  <div class="top"><strong>Studio Reel</strong><span>Documentary Shorts · 4K</span></div>
  <div class="stage"><video id="v" muted autoplay playsinline width="960" height="540"></video></div>
  <div class="meta">
    <div>
      <h1>Northern Joinery: A Workshop on the Fjord</h1>
      <p class="desc">Directed by Soren Holm. Shot on location in Hardanger — timber selection, hand-cut mortises, and boatbuilding by winter light.</p>
    </div>
    <span class="badge">04:18 / 14:40 · Playing in PiP</span>
  </div>
  <div class="chapters">
    <div class="ch"><span>00:00</span>Selecting winter pine</div>
    <div class="ch active"><span>04:12</span>Clerestory light &amp; benchwork</div>
    <div class="ch"><span>09:45</span>Launching at first tide</div>
  </div>
  <script>
    const c = document.createElement('canvas'); c.width = 960; c.height = 540;
    const g = c.getContext('2d'); let n = 0;
    function paint() {
      const t = n++ / 30;
      const sky = g.createLinearGradient(0, 0, 0, 340);
      sky.addColorStop(0, '#142030'); sky.addColorStop(0.58, '#293c4f'); sky.addColorStop(1, '#d48a4e');
      g.fillStyle = sky; g.fillRect(0, 0, 960, 340);
      g.fillStyle = 'rgba(255, 214, 153, 0.88)';
      g.beginPath(); g.arc(670 + Math.sin(t * 0.4) * 6, 238, 44, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#192430';
      g.beginPath(); g.moveTo(0, 340); g.lineTo(180, 235); g.lineTo(390, 295); g.lineTo(610, 210); g.lineTo(820, 285); g.lineTo(960, 245); g.lineTo(960, 340); g.closePath(); g.fill();
      g.fillStyle = '#0f1720';
      g.beginPath(); g.moveTo(0, 340); g.lineTo(120, 285); g.lineTo(310, 325); g.lineTo(520, 265); g.lineTo(760, 320); g.lineTo(960, 290); g.lineTo(960, 340); g.closePath(); g.fill();
      const sea = g.createLinearGradient(0, 340, 0, 540);
      sea.addColorStop(0, '#1c2d3d'); sea.addColorStop(1, '#0b1118');
      g.fillStyle = sea; g.fillRect(0, 340, 960, 200);
      for (let i = 0; i < 14; i++) {
        const y = 352 + i * 12, w = 96 - i * 4, x = 670 - w / 2 + Math.sin(t * 2 + i * 0.7) * 8;
        g.fillStyle = 'rgba(235, 162, 92, ' + (0.42 - i * 0.024) + ')';
        g.fillRect(x, y, w, 3);
      }
      g.fillStyle = '#12151a';
      g.fillRect(150, 258, 138, 84);
      g.beginPath(); g.moveTo(138, 260); g.lineTo(219, 212); g.lineTo(300, 260); g.closePath(); g.fill();
      g.fillStyle = '#f4b363';
      g.fillRect(178, 282, 34, 24); g.fillRect(224, 282, 34, 24);
    }
    paint();
    setInterval(paint, 40);
    const v = document.getElementById('v');
    v.srcObject = c.captureStream(25);
    v.play().catch(() => {});
  </script>
</body></html>`
};

const RESTYLE_CSS = `
html, body { color-scheme: dark; background: #152b26; color: #edf3e8; font-family: Georgia, serif; font-size: 18px; line-height: 1.72; margin: 0; }
.masthead { background: #0e1f1b; border-bottom: 1px solid #35544b; color: #a9d9c6; padding: 16px 32px; font-family: -apple-system, system-ui, sans-serif; font-size: 12px; letter-spacing: 2px; text-transform: uppercase; }
.masthead nav a { color: #d6ebe1; text-decoration: none; }
main { max-width: 960px; margin: 32px auto; padding: 0 32px; }
.eyebrow { color: #c7e58f; font-family: -apple-system, system-ui, sans-serif; font-size: 12px; letter-spacing: 2px; }
h1 { color: #f6faef; font-family: Georgia, serif; font-size: 44px; font-weight: 400; line-height: 1.1; margin: 10px 0 12px; }
.intro { color: #c4dfd4; font-size: 20px; line-height: 1.5; }
.byline, footer { color: #9abbb0; font-family: -apple-system, system-ui, sans-serif; font-size: 12px; border-color: #2c4a42; }
.garden { border-color: #496b5f; border-radius: 12px; background: linear-gradient(90deg, transparent 49.5%, #496b5f 49.5% 50.5%, transparent 50.5%), linear-gradient(#244b43, #1a352f); }
.columns { display: grid; grid-template-columns: 1.8fr 1fr; gap: 28px; align-items: start; }
h2 { color: #c7e58f; font-family: Georgia, serif; font-size: 23px; font-weight: 400; margin: 0 0 10px; }
blockquote { color: #d8f0b0; border-left: 3px solid #c7e58f; padding-left: 16px; font-size: 19px; }
aside { background: #1e3a33; color: #edf3e8; border: 1px solid #486b5e; border-radius: 12px; padding: 20px; margin-top: 0; font-family: -apple-system, system-ui, sans-serif; font-size: 14px; }
`;

module.exports = async ({ profile, win, shellView, tabs, layout, loaded, until, fit, unfit, shoot, sleep, settle, setDock, dockView, setGhosts, ghostView, S }) => {
  const http = require('node:http'), { net } = require('electron');
  const plugins = require('../plugins').of(profile), settings = require('../settings-store').of(profile), looks = require('../looks');
  const ghost = require('../ghost'), takeover = require('../takeover'), pip = require('../pip');
  const styles = require('../site-styles').of(profile), compare = require('../site-style-compare');
  const docs = require('../docs'), docStore = docs.of(profile), drawings = require('../drawings'), core = require('../pages/draw-core'), board = require('../board-tools');
  const W = require('../profiles').windowOf(profile), swc = shellView.webContents;

  const [prevW, prevH] = win.getContentSize();
  const savedPlugins = structuredClone(plugins.data);
  const savedSettings = {
    aiFeatures: settings.get('aiFeatures'),
    sidebar: settings.get('sidebar'),
    bookmarks: settings.get('bookmarks'),
    ghost: settings.get('ghost')
  };
  const savedDocsPrefs = docStore.workspace().preferences;
  const savedSpace = tabs.currentSpace(), savedActive = tabs.activeId();

  const fitted = new Set(), openedTabs = [], noteIds = [], folderIds = [], drawingIds = [], liveGhosts = [];
  let space = null, ses = null, handledHttps = false;

  const fitWC = async (wc, bounds) => {
    if (!wc || wc.isDestroyed()) return;
    await fit(wc, bounds);
    fitted.add(wc);
  };
  const blurAll = async () => {
    await S('closeMenu(); closeSuggest(); closeShield(); document.activeElement?.blur(); true').catch(() => {});
  };
  const setLook = async (theme, mode, material) => {
    plugins.configure({ theme, mode, colors: {} });
    await until(`look ${theme} (${mode})`, () => S(
      `document.documentElement.dataset.epochTheme === ${JSON.stringify(theme)} && document.documentElement.dataset.epochMaterial === ${JSON.stringify(material)} && document.documentElement.dataset.epochScheme === ${JSON.stringify(mode)}`
    ));
    layout();
    await fitWC(swc, shellView.getBounds());
    await until('shell fonts ready', () => S('document.fonts.status === "loaded"'));
  };
  const openWeb = async (httpsUrl, activate = true) => {
    const id = tabs.create({ url: httpsUrl, space, activate });
    openedTabs.push(id);
    await loaded(id, httpsUrl);
    return id;
  };
  const closeTabQuiet = async id => {
    const idx = openedTabs.indexOf(id);
    if (idx >= 0) openedTabs.splice(idx, 1);
    if (tabs.has(id)) {
      tabs.close(id, { quiet: true });
      await until('tab closed', () => !tabs.has(id));
    }
  };

  const server = http.createServer((req, res) => {
    const key = decodeURIComponent((req.url || '/').slice(1));
    const html = PAGES[key];
    res.writeHead(html ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html || '<!doctype html><title>Not found</title>');
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const KNOWN_HOSTS = new Set(Object.keys(PAGES).map(k => k.split('/')[0]));

  try {
    settings.set('aiFeatures', { enabled: true });
    settings.set('sidebar', { ...savedSettings.sidebar, enabled: false });
    settings.set('bookmarks', { bar: false });
    settings.set('ghost', { cap: 4, session: 'space', replay: '1d' });
    plugins.configure({
      auto: { ...savedPlugins.auto, mode: 'off' },
      layout: { position: 'top', verticalTabs: false, compact: false, autoHide: false }
    });

    space = tabs.spaces.create('Fieldwork');
    tabs.setSpace(space);
    ses = require('../spaces').of(profile).sessionFor(space);
    ses.protocol.handle('https', req => {
      const u = new URL(req.url);
      if (!KNOWN_HOSTS.has(u.hostname)) return new Response('', { status: 404 });
      return net.fetch(`http://127.0.0.1:${port}/${u.hostname}${u.pathname}`, { bypassCustomProtocolHandlers: true });
    });
    handledHttps = true;

    win.setContentSize(1440, 900);
    layout();
    await fitWC(swc, shellView.getBounds());

    // =========================================================================
    // 1. /ask and /do — Smoked, dark
    // =========================================================================
    await setLook('dot-smoked', 'dark', 'smoked');
    const railArticle = await openWeb('https://northline.uk/west-highland', true);
    const railTimes = await openWeb('https://westcoastline.uk/timetables', false);
    const harbourRooms = await openWeb('https://mallaigharbour.co.uk/rooms', false);
    tabs.activate(railArticle);
    await until('favicons settled', () => tabs.list().tabs.filter(t => t.favicon).length >= 3);

    setDock(true);
    const dwc = dockView().webContents, D = js => dwc.executeJavaScript(js, true);
    await until('chat dock ready', () => !dwc.isLoading() && D('typeof epochChat === "object" && typeof renderLog === "function" && typeof selectModel === "function"'));
    await looks.apply(dwc, profile, 'chat');
    await until('chat dock Smoked dark', () => D('document.documentElement.dataset.epochMaterial === "smoked" && document.documentElement.dataset.epochScheme === "dark"'));
    await fitWC(dwc, dockView().getBounds());
    await fitWC(tabs.wcOf(railArticle), tabs.viewOf(railArticle).getBounds());

    const askDoTask = takeover.task({
      profile,
      owner: 'Epoch chat',
      label: 'Hold a window seat on the 07:42 to Mallaig',
      tabs: () => [tabs.pageFor(railArticle)]
    });
    askDoTask.step('Picking the 07:42 departure');
    const stepSymbols = require('../data/chat-steps-symbols.json');
    await D(`(async () => {
      await newChat();
      await loadModels();
      S.cat = { mode: 'paid', providers: [{ id: 'anthropic', label: 'Anthropic', keySet: true, models: [{ id: 'claude-sonnet-4-6' }] }] };
      selectModel('anthropic', 'claude-sonnet-4-6');
      S.chatId = 'launch-ask-do';
      $('title').textContent = 'Morning train to Mallaig';
      S.messages = [
        { id: 'u1', role: 'user', text: 'Which morning train reaches Glenfinnan in time for the ridge walk?', at: Date.now() - 90000,
          refs: [{ ok: true, title: 'West Highland Line · Northline' }] },
        { id: 'a1', role: 'assistant', text: 'The **07:42 from Glasgow Queen Street** reaches Glenfinnan at **11:19**, leaving four hours of daylight on the Loch Shiel ridge before the late train continues to Mallaig.',
          at: Date.now() - 82000, model: 'claude-sonnet-4-6', inTokens: 1640, outTokens: 54, usd: 0.0058 },
        { id: 'u2', role: 'user', text: '/do open Saturday’s timetable, pick the 07:42, and hold a window seat in Coach B', at: Date.now() - 18000 },
        { id: 'a2', role: 'assistant', text: 'Opened Saturday’s West Highland timetable and selected the **07:42** service. Coach B has two loch-side window seats left — holding seat **B14** now.',
          at: Date.now() - 4000, model: 'claude-sonnet-4-6', streaming: true, taskId: ${JSON.stringify(askDoTask.id)},
          stepSymbols: ${JSON.stringify(stepSymbols)},
          toolSteps: [
            { kind: 'tool', title: 'Opening the timetable', state: 'done' },
            { kind: 'tool', title: 'Picking the 07:42 from Queen Street', state: 'done' },
            { kind: 'tool', title: 'Checking Coach B window seats', state: 'done' },
            { kind: 'tool', title: 'Holding seat B14 on the loch side', state: 'running' }
          ] }
      ];
      S.live = { chatId: 'launch-ask-do', messageId: 'a2' };
      S.tasks = ${JSON.stringify(takeover.list(profile))};
      setBusy(true);
      renderLog();
      document.activeElement?.blur();
      return true;
    })()`);
    await until('live /do steps visible in chat and bar', async () =>
      await D('document.querySelectorAll(".tool-step").length === 4 && !!document.querySelector(".tool-step-current") && !document.getElementById("modelBtn").classList.contains("nokey")') &&
      await S('!document.getElementById("working").hidden && !document.getElementById("takeOver").hidden')
    );
    await blurAll();
    await sleep(settle);
    await shoot('launch-1-ask-do', [dockView()]);

    askDoTask.end();
    await D('newChat(); true').catch(() => {});
    setDock(false);

    // =========================================================================
    // 2. Ghost tabs — Phosphor, dark
    // =========================================================================
    await setLook('dot-phosphor', 'dark', 'phosphor');
    const replays = require('../replays');
    const g1 = ghost.open({ owner: 'Harbour stays', ownerKind: 'agent', space, isolated: false, profile, taskCount: 0 });
    liveGhosts.push(g1);
    await g1.navigate('https://mallaigharbour.co.uk/rooms');
    const gt1 = takeover.task({ profile, owner: 'Harbour stays', label: 'Check harbour rooms for two nights', tabs: () => [g1] });
    gt1.step('Checking sea-view availability for Friday–Sunday');
    g1.report('Checking sea-view availability for Friday–Sunday');
    g1.setCost(0.0062);

    const g2 = ghost.open({ owner: 'claude-code', ownerKind: 'mcp', space, isolated: false, profile });
    liveGhosts.push(g2);
    await g2.navigate('https://highlandweather.uk/west-coast');
    g2.report('Reading weekend wind and tide forecast');
    g2.setCost(0);

    await sleep(60);
    const g3 = ghost.open({ owner: 'Train fares', ownerKind: 'agent', space, isolated: false, profile, taskCount: 1 });
    liveGhosts.push(g3);
    await g3.navigate('https://westcoastline.uk/timetables');
    const gt2 = takeover.task({ profile, owner: 'Train fares', label: 'Compare Saturday rail fares', tabs: () => [g3] });
    g3.report('Opening Saturday timetable');
    await sleep(250);
    gt2.step('Comparing flexible return fares for the 07:42');
    g3.report('Comparing flexible return fares for the 07:42');
    g3.setCost(0.0084);

    setGhosts(true);
    const gv = ghostView(), gwc = gv.webContents;
    await until('ghost panel loaded', () => !gwc.isLoading() && gwc.executeJavaScript('typeof refreshReplays === "function"'));
    await looks.apply(gwc, profile, 'ghosts');
    await until('ghost panel Phosphor dark', () => gwc.executeJavaScript('document.documentElement.dataset.epochMaterial === "phosphor" && document.documentElement.dataset.epochScheme === "dark"'));
    await fitWC(gwc, gv.getBounds());

    await until('three ghost thumbnails rendered', () => gwc.executeJavaScript(
      'document.querySelectorAll("#list li.has-thumb").length === 3 && [...document.querySelectorAll("#list li.has-thumb img")].every(i => i.complete && i.naturalWidth > 0)'
    ), 15000);
    await until('ghost count lit in bar', () => S('document.querySelector("#ghosts .ghost-count")?.textContent === "3"'));
    await until('ghost cards show the space name', () => gwc.executeJavaScript(
      'cards.size === 3 && [...cards.values()].every(card => card.space.textContent === "Fieldwork")'));
    await until('replay frames recorded', async () => {
      const list = await replays.of(profile).list();
      return list.filter(r => r.live && r.frames.length > 0).length === 3;
    }, 15000);
    await gwc.executeJavaScript('refreshReplays(true)');
    await until('live replay preview frame decoded', () => gwc.executeJavaScript(
      '(() => { const imgs = [...document.querySelectorAll("#replayList .replay-screen img")]; return document.querySelectorAll("#replayIndex .live").length === 3 && imgs.length === 1 && imgs.every(i => !i.hidden && i.complete && i.naturalWidth > 0); })()'
    ), 15000);
    await gwc.executeJavaScript('window.scrollTo(0, 0); document.activeElement?.blur(); true');
    await blurAll();
    await sleep(settle);
    await shoot('launch-2-ghost-tabs', [gv]);

    setGhosts(false);
    gt1.end(); gt2.end();
    while (liveGhosts.length) liveGhosts.pop().close();
    for (const r of await replays.of(profile).list()) await replays.of(profile).end(r.id).catch(() => {});

    // =========================================================================
    // 3. /restyle — Ink, light
    // =========================================================================
    await setLook('dot-ink', 'light', 'ink');
    const gardenTab = await openWeb('https://hearthandleaf.co/window-garden', true);
    tabs.activate(gardenTab);
    const restyleHost = 'hearthandleaf.co';
    await styles.draft(restyleHost, require('../site-style-format').css(RESTYLE_CSS, ['.promo']));
    await until('restyle draft controls visible', () => S('!document.getElementById("siteStyleDraft").hidden && !!document.getElementById("siteStyleCompare")'));
    await S('document.getElementById("siteStyleCompare").click(); true');
    await until('restyle Compare split open', () => tabs.list().tabs.find(t => t.id === gardenTab)?.split?.side === 'right');
    const originalTab = tabs.list().tabs.find(t => t.id === gardenTab).split.with;
    await loaded(originalTab);
    const splitDivider = () => win.contentView.children.find(v => { try { return v.webContents.getURL().includes('index.html?split=1'); } catch { return false; } });
    await until('restyle split divider ready', () => !!splitDivider() && !splitDivider().webContents.isLoading() && splitDivider().getBounds().width === 6);
    const svRestyle = splitDivider();
    await looks.apply(svRestyle.webContents, profile, 'shell');
    await fitWC(tabs.wcOf(originalTab), tabs.viewOf(originalTab).getBounds());
    await fitWC(tabs.wcOf(gardenTab), tabs.viewOf(gardenTab).getBounds());
    await fitWC(svRestyle.webContents, svRestyle.getBounds());
    await blurAll();
    await sleep(settle);
    await shoot('launch-3-restyle', [tabs.viewOf(originalTab), svRestyle]);

    compare.close(tabs, gardenTab);
    await styles.resolve(restyleHost, 'remove');
    await closeTabQuiet(gardenTab);

    // =========================================================================
    // 4. /notes — Instrument, light
    // =========================================================================
    await setLook('dot-instrument', 'light', 'instrument');
    let seed = 42; const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const noteRoute = {
      add: [
        { ref: 'gla', type: 'pill', x: 0, y: 20, w: 155, h: 62, text: 'Glasgow 07:42', stroke: 'ink' },
        { ref: 'glf', type: 'rect', x: 235, y: 20, w: 165, h: 62, text: 'Glenfinnan 11:19', stroke: 'accent', fill: 'tint' },
        { ref: 'mlg', type: 'rect', x: 480, y: 20, w: 155, h: 62, text: 'Mallaig Pier', stroke: 'blue' },
        { ref: 'sky', type: 'pill', x: 715, y: 20, w: 155, h: 62, text: 'Armadale Ferry', stroke: 'green', fill: 'tint' },
        { type: 'arrow', from: 'gla', to: 'glf', route: 'elbow', text: '3h 37m' },
        { type: 'arrow', from: 'glf', to: 'mlg', route: 'elbow', text: 'ridge walk', stroke: 'accent' },
        { type: 'arrow', from: 'mlg', to: 'sky', route: 'curve', text: '45m', stroke: 'blue' }
      ]
    };
    const fig = docStore.drawings.add();
    drawingIds.push(fig.id);
    const figScene = board.edit(core.scene({ v: 2, elements: [] }), noteRoute, rand).scene;
    docStore.drawings.save(fig.id, { ...figScene, camera: core.fit(core.union(figScene.elements), 920, 220, 0.82) }, fig.updatedAt);
    const figTab = docs.openDrawing(W, fig.id).tabId;
    openedTabs.push(figTab);
    await loaded(figTab);
    const figWC = tabs.wcOf(figTab);
    figWC.setBackgroundThrottling(false);
    await looks.apply(figWC, profile, 'draw');
    await until('note drawing ready', () => figWC.executeJavaScript('window.__drawReady === true && document.documentElement.dataset.epochMaterial === "instrument"'));
    await fitWC(figWC, tabs.viewOf(figTab).getBounds());
    for (const [k, m] of [['a', ['meta']], ['Right', []], ['Left', []]]) {
      for (const type of ['keyDown', 'keyUp']) figWC.sendInputEvent({ type, keyCode: k, modifiers: m });
    }
    await until('note drawing preview saved', () => /^epoch-asset:/.test(docStore.drawings.get(fig.id).preview || ''), 15000);
    await figWC.executeJavaScript('window.EpochDocs.leave()');
    await closeTabQuiet(figTab);

    const tripsFolder = docStore.folderAdd({ name: 'Trips' }); folderIds.push(tripsFolder.id);
    const scotlandFolder = docStore.folderAdd({ name: 'Scotland', parentId: tripsFolder.id }); folderIds.push(scotlandFolder.id);
    const kitchenFolder = docStore.folderAdd({ name: 'Kitchen' }); folderIds.push(kitchenFolder.id);

    const addNote = (title, folderId, markdown) => { const d = docStore.add({ title, folderId, markdown }); noteIds.push(d.id); return d; };
    const mainNote = addNote(
      'West Highland weekend',
      scotlandFolder.id,
      '#scotland/rail #autumn\n\nTaking the early train north from Queen Street gives us four quiet hours on the Loch Shiel ridge before continuing to the harbour. Check [[Mallaig ferry times]] if Saturday’s wind shifts south-west.\n\nKeep waterproofs and the OS sheet in the top pocket of the rucksack so we can step straight onto the viaduct path at 11:20.\n\n## Before Friday\n\n- [x] Hold two loch-side seats on the 07:42\n- [x] Confirm two nights at the Pierhouse Inn\n- [ ] Pack OS Landranger sheet 40 and headtorches\n- [ ] Pick up oatcakes and cheddar for the ridge\n\n## Route leg timing\n\n![](epoch-draw:' + fig.id + ')\n'
    );
    docStore.pin(mainNote.id, true);
    addNote('Mallaig ferry times', scotlandFolder.id, 'Afternoon crossings connect cleanly with [[West Highland weekend]]. #scotland/rail');
    addNote('Rucksack & camera kit', tripsFolder.id, '35mm prime, spare battery, rain shell for [[West Highland weekend]].');
    addNote('Rye & walnut sourdough', kitchenFolder.id, 'Overnight levain at 78% hydration; bake in Dutch oven at 240 °C.');

    docStore.preferences({ sidebarHidden: false, width: 268, collapsed: [], sort: 'updated' });
    const notesTab = docs.open(W, mainNote.id).tabId;
    openedTabs.push(notesTab);
    await loaded(notesTab);
    const notesWC = tabs.wcOf(notesTab);
    await looks.apply(notesWC, profile, 'notes');
    await fitWC(notesWC, tabs.viewOf(notesTab).getBounds());
    await until('Notes workspace ready in Instrument light', () => notesWC.executeJavaScript(
      `document.documentElement.dataset.epochMaterial === 'instrument' && document.documentElement.dataset.epochScheme === 'light' && document.querySelector('.doc-title')?.value === 'West Highland weekend' && !!document.querySelector('.doc-drawing img')?.src.startsWith('data:image/png;base64,') && document.querySelector('.doc-drawing img').naturalWidth > 0 && !!document.querySelector('.notes-backlinks button')`
    ));
    await notesWC.executeJavaScript('document.activeElement?.blur(); window.scrollTo(0, 0); true');
    await blurAll();
    await sleep(settle);
    await shoot('launch-4-notes');
    await notesWC.executeJavaScript('window.EpochDocs?.leave?.(); true').catch(() => {});
    await closeTabQuiet(notesTab);

    // =========================================================================
    // 5. /draw — Classic (default), light
    // =========================================================================
    await setLook('dot-light', 'light', 'classic');
    const MAIN = drawings.MAIN;
    const workflow = {
      add: [
        { type: 'frame', x: -55, y: -65, w: 980, h: 430, text: 'Magazine issue workflow' },
        { ref: 'pitch', type: 'pill', x: 0, y: 20, w: 155, h: 68, text: 'Story pitch', stroke: 'blue', fill: 'tint' },
        { ref: 'draft', type: 'rect', x: 235, y: 20, w: 170, h: 68, text: 'Field reporting' },
        { ref: 'review', type: 'diamond', x: 485, y: 2, w: 195, h: 104, text: 'Edit ready?', stroke: 'accent' },
        { ref: 'layout', type: 'rect', x: 760, y: 20, w: 165, h: 68, text: 'Typeset & proof', stroke: 'green', fill: 'tint' },
        { ref: 'revise', type: 'rect', x: 505, y: 205, w: 155, h: 66, text: 'Fact-check pass', stroke: 'muted', dash: 'dashed' },
        { ref: 'print', type: 'cylinder', x: 775, y: 195, w: 135, h: 88, text: 'Print archive', stroke: 'blue' },
        { type: 'sticky', x: 25, y: 185, w: 195, h: 120, text: 'Maps & captions\nlocked Wednesday', stroke: 'accent' },
        { type: 'arrow', from: 'pitch', to: 'draft', route: 'elbow' },
        { type: 'arrow', from: 'draft', to: 'review', route: 'elbow' },
        { type: 'arrow', from: 'review', to: 'layout', route: 'elbow', text: 'yes', stroke: 'green' },
        { type: 'arrow', from: 'review', to: 'revise', route: 'elbow', text: 'notes', stroke: 'muted' },
        { type: 'arrow', from: 'revise', to: 'draft', route: 'elbow', stroke: 'muted', dash: 'dashed' },
        { type: 'arrow', from: 'layout', to: 'print', route: 'curve', text: 'ship', stroke: 'blue' }
      ]
    };
    const builtBoard = board.edit(core.scene({ v: 2, elements: [] }), workflow, rand).scene;
    const mainDrawing = docStore.drawings.main();
    docStore.drawings.save(MAIN, {
      ...builtBoard,
      camera: core.fit(core.union(builtBoard.elements), 1240, 720, 0.78)
    }, mainDrawing.updatedAt);

    const drawTab = docs.openDrawing(W, MAIN).tabId;
    openedTabs.push(drawTab);
    await loaded(drawTab);
    const drawWC = tabs.wcOf(drawTab);
    drawWC.setBackgroundThrottling(false);
    await looks.apply(drawWC, profile, 'draw');
    await fitWC(drawWC, tabs.viewOf(drawTab).getBounds());
    await until('Classic light /draw ready', () => drawWC.executeJavaScript(
      `window.__drawReady === true && document.documentElement.dataset.epochTheme === 'dot-light' && window.EpochDraw.state().count === ${builtBoard.elements.length}`
    ));
    await until('/draw canvas painted', () => drawWC.executeJavaScript(`(() => {
      const c = document.querySelector('.draw-canvas'), ctx = c.getContext('2d');
      if (!c.width || !c.height) return false;
      const d = ctx.getImageData(Math.floor(c.width * 0.35), Math.floor(c.height * 0.25), Math.floor(c.width * 0.3), Math.floor(c.height * 0.4)).data;
      let ink = 0;
      for (let i = 0; i < d.length; i += 16) if (d[i + 3] > 0 && Math.min(d[i], d[i + 1], d[i + 2]) < 210) ink++;
      return ink > 40;
    })()`));
    await drawWC.executeJavaScript('document.activeElement?.blur(); true');
    await blurAll();
    await sleep(settle + 200);
    await shoot('launch-5-draw');
    await drawWC.executeJavaScript('window.EpochDocs.leave()');
    await closeTabQuiet(drawTab);

    // =========================================================================
    // 6. AI off — Smoked, light
    // =========================================================================
    await setLook('dot-smoked', 'light', 'smoked');
    settings.set('aiFeatures', { enabled: false });
    await until('AI off on shell', () => S('document.documentElement.dataset.epochAi === "off"'));
    await fitWC(swc, shellView.getBounds());
    const settingsTab = tabs.openSettings();
    openedTabs.push(settingsTab);
    await loaded(settingsTab);
    const settingsWC = tabs.wcOf(settingsTab);
    await looks.apply(settingsWC, profile, 'settings');
    await settingsWC.executeJavaScript('openSettingsSection("ai"); window.scrollTo(0, 0); document.activeElement?.blur(); true');
    await fitWC(settingsWC, tabs.viewOf(settingsTab).getBounds());
    await until('Settings › AI in Smoked light with AI off', () => settingsWC.executeJavaScript(
      'document.documentElement.dataset.epochAi === "off" && document.documentElement.dataset.epochMaterial === "smoked" && document.documentElement.dataset.epochScheme === "light" && !document.getElementById("s-ai").hidden && document.fonts.status === "loaded"'
    ));
    await blurAll();
    await sleep(settle);
    await shoot('launch-6-ai-off');

    await closeTabQuiet(settingsTab);
    settings.set('aiFeatures', { enabled: true });
    await until('AI restored on shell', () => S('document.documentElement.dataset.epochAi === "on"'));

    // =========================================================================
    // 7. Built in — Instrument, dark (Split view: Reader mode + playing PiP video)
    // =========================================================================
    await setLook('dot-instrument', 'dark', 'instrument');
    await closeTabQuiet(harbourRooms);
    await closeTabQuiet(railTimes);

    const essayTab = await openWeb('https://atelierpress.co/timber-and-light', true);
    tabs.activate(essayTab);
    const essayWC = tabs.wcOf(essayTab);
    await until('reader button available on essay', () => S('!document.getElementById("readerBook").hidden'));
    await S('epoch.reading.reader()');
    await until('reader mode active on essay', () => essayWC.executeJavaScript('!!document.querySelector("[data-epoch-reader]")'));

    const filmTab = await openWeb('https://studioreel.tv/northern-joinery', true);
    const filmWC = tabs.wcOf(filmTab);
    await until('film video playing', () => tabs.list().tabs.find(t => t.id === filmTab)?.video === true, 15000);

    tabs.split(essayTab, filmTab, { focus: 'right' });
    const svBuiltIn = () => win.contentView.children.find(v => { try { return v.webContents.getURL().includes('index.html?split=1'); } catch { return false; } });
    await until('built-in split divider ready', () => !!svBuiltIn() && !svBuiltIn().webContents.isLoading() && svBuiltIn().getBounds().width === 6);
    const divView = svBuiltIn();
    await looks.apply(divView.webContents, profile, 'shell');

    await pip.toggle(profile, filmTab);
    await until('PiP active in bar and split mark shown', () => S(
      'document.getElementById("pip")?.getAttribute("aria-pressed") === "true" && !document.getElementById("splitMark").hidden'
    ));

    await fitWC(essayWC, tabs.viewOf(essayTab).getBounds());
    await fitWC(filmWC, tabs.viewOf(filmTab).getBounds());
    await fitWC(divView.webContents, divView.getBounds());
    await fitWC(swc, shellView.getBounds());
    await blurAll();
    await sleep(settle + 350);
    await shoot('launch-7-built-in', [tabs.viewOf(essayTab), divView]);

    await pip.toggle(profile, filmTab).catch(() => {});
    tabs.unsplit(essayTab);
  } finally {
    setDock(false);
    setGhosts(false);
    for (const t of takeover.list(profile)) takeover.stop(profile, t.id);
    while (liveGhosts.length) { try { liveGhosts.pop().close(); } catch {} }
    try { await styles.resolve('hearthandleaf.co', 'remove'); } catch {}
    for (const wc of fitted) { if (wc && !wc.isDestroyed() && wc !== swc) await unfit(wc).catch(() => {}); }
    if (!swc.isDestroyed()) await swc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride').catch(() => {});
    for (const id of [...openedTabs].reverse()) { if (tabs.has(id)) tabs.close(id, { quiet: true }); }
    for (const id of noteIds) {
      if (docStore.has(id)) docStore.remove(id);
      if (docStore.trash().some(d => d.id === id)) docStore.hardDelete(id);
    }
    for (const id of folderIds.reverse()) { try { docStore.folderDelete(id); } catch {} }
    for (const id of drawingIds) { if (docStore.drawings.has(id)) docStore.drawings.remove(id); }
    try {
      const m = docStore.drawings.get(drawings.MAIN);
      docStore.drawings.save(drawings.MAIN, { v: 2, elements: [] }, m.updatedAt);
    } catch {}
    docStore.preferences(savedDocsPrefs);

    if (handledHttps && ses) { try { ses.protocol.unhandle('https'); } catch {} }
    tabs.setSpace(savedSpace);
    if (tabs.has(savedActive)) tabs.activate(savedActive);
    if (space) require('./home-harness').removeSpace(tabs, space);

    settings.set('aiFeatures', savedSettings.aiFeatures);
    settings.set('sidebar', savedSettings.sidebar);
    settings.set('bookmarks', savedSettings.bookmarks);
    settings.set('ghost', savedSettings.ghost);
    Object.assign(plugins.data, savedPlugins);
    plugins.save();
    looks.refresh(profile);

    win.setContentSize(prevW, prevH);
    layout();
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
  }
};
