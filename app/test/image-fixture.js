// Synthetic image and loopback fixtures shared by hidden e2e/shots. Never use an owner's page or key.
'use strict';
const http = require('node:http');
const ANSWER = 'An orange sun hangs over a quiet coast.\nThe horizon is clear and the water is still.';
function png() {
  const width = 640, height = 400, bytes = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sun = (x - 410) ** 2 + (y - 118) ** 2 < 54 ** 2, coast = y > 235 + Math.sin(x / 92) * 24, sea = y > 260;
    const color = sun ? [255, 113, 46] : coast ? sea ? [56 + Math.floor(y / 14), 81, 83] : [170, 154, 125] : [218 + Math.floor(y / 16), 210, 182];
    const i = (y * width + x) * 4; bytes[i] = color[2]; bytes[i + 1] = color[1]; bytes[i + 2] = color[0]; bytes[i + 3] = 255;
  }
  const image = require('electron').nativeImage.createFromBitmap(bytes, { width, height }), png = image.toPNG();
  require('node:assert/strict').deepEqual(image.getSize(), { width, height });
  require('node:assert/strict').equal(png.readUInt32BE(16), width);
  require('node:assert/strict').equal(png.readUInt32BE(20), height);
  return png;
}
async function create() {
  const image = png(), fake = await require('./media-fake').create({ image, answer: ANSWER }), media = require('../media-ai'), providers = require('../providers'), chat = require('../chat-store'), settings = require('../settings-store'), rows = [];
  let imageRequests = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/image.png') { imageRequests++; res.setHeader('Content-Type', 'image/png'); res.end(image); return; }
    res.setHeader('Content-Type', 'text/html'); res.end(`<!doctype html><title>Image fixture</title><style>body{margin:0;background:#f5f2e9;color:#302d25;font:16px/1.5 system-ui}h1,p{margin:20px 40px}img{position:absolute;left:40px;top:100px;width:320px;height:200px}input{position:absolute;left:40px;top:350px;width:260px;height:28px;background:#fff}#second{left:400px;width:240px;height:150px}#tiny{top:420px;width:20px;height:20px}#decor{left:400px;top:320px;width:70px;height:70px}</style><h1>A quiet coast</h1><p>Local artwork for image tools</p><img id="hero" src="/image.png"><img id="second" src="/image.png" alt="A coastal study"><input id="password" type="password" value="synthetic-secret"><img id="tiny" src="/image.png"><img id="decor" role="presentation" src="/image.png">`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const deps = { providers: { ...providers, keyAccepted() {}, keyRejected() {} }, keys: { get: () => 'synthetic-image-key' }, settings: { of: P => ({ get: k => k === 'ai' ? { provider: 'openai', model: 'gpt-4o-mini', mode: 'paid' } : settings.of(P).get(k) }) }, usage: { FEATURES: ['image'], capGate: async () => 'ok', record: row => rows.push(row) },
    chat: { requestMedia: options => { if (options.image.mime === 'image/png') { const image = require('electron').nativeImage.createFromBuffer(Buffer.from(options.image.data, 'base64')), bitmap = image.toBitmap(); let black = 0; for (let i = 0; i < bitmap.length; i += 4) if (bitmap[i] === 24 && bitmap[i + 1] === 24 && bitmap[i + 2] === 24) black++; masked = masked || black > 400; } return chat.requestMedia(options); } } };
  let masked = false;
  providers._setBase('openai', { baseUrl: fake.base }); media._setBase(fake.base); media._setDeps(deps); chat._setDeps({ providers: deps.providers });
  return { image, rows, fake, get imageRequests() { return imageRequests; }, base: 'http://127.0.0.1:' + server.address().port, get masked() { return masked; }, async close() { media._setDeps(null); media._setBase(null); providers._setBase('openai', null); chat._setDeps(null); server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)); await fake.close(); } };
}
function snapshotLibrary(P) {
  const fs = require('node:fs'), path = require('node:path'), dir = path.join(P.dir, 'art'), index = path.join(dir, 'index.json');
  if (/\/Library\/Application Support\//.test(P.dir)) throw Error('Use a throwaway test profile');
  const before = new Set(fs.existsSync(dir) ? fs.readdirSync(dir) : []), saved = fs.existsSync(index) ? fs.readFileSync(index) : null;
  return () => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) if (!before.has(name)) fs.rmSync(path.join(dir, name), { force: true });
    if (saved) require('../store').writePrivate(index, saved);
    if (!before.size && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
  };
}
module.exports = { create, png, ANSWER, snapshotLibrary };
