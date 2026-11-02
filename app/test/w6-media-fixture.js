// Generated loopback WAVs only. Callers mute WebContents before starting playback.
'use strict';
const http = require('node:http');
function wav(seconds) {
  const rate = 8000, data = Buffer.alloc(44 + rate * 2 * seconds);
  data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(data.length - 44, 40);
  for (let i = 0; i < rate * seconds; i++) data.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 1000), 44 + i * 2);
  return data;
}
async function create() {
  const short = wav(1), long = wav(30), server = http.createServer((req, res) => {
    if (req.url === '/beep.wav' || req.url === '/long.wav') { res.setHeader('content-type', 'audio/wav'); res.end(req.url === '/beep.wav' ? short : long); return; }
    const beep = req.url === '/beep', blank = req.url === '/blank';
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><meta charset="utf-8"><title>${blank ? 'Media checks' : beep ? 'Mail fixture' : 'Long media fixture'}</title><style>body{margin:64px;background:#111;color:#ecebe6;font:18px system-ui}h1{font-weight:500}audio{width:360px}</style><h1>${blank ? 'Media checks' : beep ? 'Mail fixture' : 'Long media fixture'}</h1><p>${blank ? 'Local media fixtures.' : beep ? 'A one-second notification.' : 'A thirty-second track.'}</p>${blank ? '' : `<audio id="media" controls preload="auto" src="/${beep ? 'beep' : 'long'}.wav"></audio>`}`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); return new Promise(resolve => server.close(resolve)); } };
}
module.exports = { wav, create };
