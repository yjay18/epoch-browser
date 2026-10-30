// Local, silent looping audio; no device prompts, network media or audible test output.
'use strict';
const wav = Buffer.alloc(44 + 32000); wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
module.exports = `<!doctype html><meta charset="utf-8"><title>Evening radio</title><style>body{background:#111;color:#ecebe6;font:18px system-ui;padding:60px}h1{font-weight:500}audio{width:360px}</style><h1>Evening radio</h1><p>A quiet place to listen.</p><audio id="media" controls loop src="data:audio/wav;base64,${wav.toString('base64')}"></audio><script>
window.nextCount = window.previousCount = 0;
navigator.mediaSession.metadata = new MediaMetadata({title:'Evening radio'});
navigator.mediaSession.setActionHandler('nexttrack', () => { window.nextCount++; });
navigator.mediaSession.setActionHandler('previoustrack', () => { window.previousCount++; });
navigator.mediaSession.setActionHandler('play', () => media.play());
navigator.mediaSession.setActionHandler('pause', () => media.pause());
</script>`;
