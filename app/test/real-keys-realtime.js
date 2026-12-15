// Opt-in paid probe only. A hidden receive-only peer exchanges SDP through main; no microphone or remote audio player.
'use strict';
module.exports = async function run(options, { loadKeys, ENV_FILE }) {
  if (process.versions.electron && process.platform === 'darwin') { const { app } = require('electron'); app.setActivationPolicy?.('prohibited'); app.dock?.hide(); }
  if (options.fake) return require('./wave5-voice').main();
  if (options.tasks.length !== 1) throw Error('Run --tasks realtime separately');
  if (!(options.budget >= .30)) throw Error('Realtime probe needs --budget 0.30 or more');
  const { app, BrowserWindow, session } = require('electron'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  if (!app) throw Error('Run the realtime task with Electron');
  if (app.isReady()) throw Error('Run realtime in a fresh test process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-realtime-probe-'));
  app.setPath('userData', dir); app.commandLine.appendSwitch('use-mock-keychain'); app.commandLine.appendSwitch('disable-background-networking');
  if (process.platform === 'darwin') { app.setActivationPolicy?.('prohibited'); app.dock?.hide(); }
  const keys = loadKeys(options.env || ENV_FILE), key = keys._get('OPENAI_API_KEY');
  if (!key) { fs.rmSync(dir, { recursive: true, force: true }); throw Error('OPENAI_API_KEY is not set'); }
  for (const output of [process.stdout, process.stderr]) { const write = output.write.bind(output); output.write = (chunk, ...rest) => write(typeof chunk === 'string' || Buffer.isBuffer(chunk) ? String(chunk).split(key).join('…') : chunk, ...rest); }
  const media = require('../media-ai'), usage = require('../usage'), providers = require('../providers'), config = require('../media-config');
  const settings = { ...config.DEFAULTS, realtimeMaxMinutes: 1 }, P = { id: 'realtimeprobe', dir }, handlers = {};
  let win, call, timeout, originalFetch;
  try {
    await app.whenReady(); originalFetch = require('../http').install().nodeFetch;
    usage.register({ userData: dir, handle: (channel, fn) => handlers[channel] = fn, isTest: true, send() {}, sendInternal() {}, notify() {}, prompt: async () => 'stop' });
    handlers['usage:caps']({ caps: { task: options.budget, browser: options.budget, month: options.budget } });
    media._setDeps({ providers, keys: { get: () => key }, usage, settings: { of: () => ({ get: () => settings }) } });
    const ses = session.fromPartition('realtime-probe'); ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false)); ses.setPermissionCheckHandler(() => false);
    win = new BrowserWindow({ show: false, skipTaskbar: true, webPreferences: { offscreen: true, sandbox: true, nodeIntegration: false, contextIsolation: true, session: ses } });
    win.webContents.setAudioMuted(true); win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await win.loadURL('data:text/html,<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; connect-src \'none\'"><title>Realtime probe</title>');
    const J = code => win.webContents.executeJavaScript(code, true);
    timeout = setTimeout(() => { try { win.destroy(); } catch {} }, 45000);
    const offer = await J(`(async()=>{window.probe={events:[],text:'',done:false};const pc=probe.pc=new RTCPeerConnection();pc.addTransceiver('audio',{direction:'recvonly'});const dc=probe.dc=pc.createDataChannel('oai-events');dc.onmessage=e=>{try{const j=JSON.parse(e.data);if(j.type==='response.output_text.delta')probe.text+=j.delta||'';if(j.type==='response.output_text.done')probe.text=j.text||probe.text;if(j.type==='response.done'){probe.usage=j.response?.usage;probe.responseId=j.response?.id;probe.done=true;}if(j.type==='error')probe.failed=true;}catch{probe.failed=true;}};dc.onopen=()=>dc.send(JSON.stringify({type:'response.create',response:{output_modalities:['text'],instructions:'Say exactly PONG.',max_output_tokens:16,tools:[]}}));await pc.setLocalDescription(await pc.createOffer());return pc.localDescription.sdp;})()`);
    call = await media.realtimeConnect(P, { sdp: offer, feature: 'voice', signal: AbortSignal.timeout(15000) });
    if (!call.ok) throw Error(call.message);
    await J(`probe.pc.setRemoteDescription({type:'answer',sdp:${JSON.stringify(call.sdp)}})`);
    const until = Date.now() + 25000; let result;
    while (Date.now() < until) {
      result = await J("({done:probe.done,pong:/\\bPONG\\b/.test(probe.text),usage:probe.usage,responseId:probe.responseId,failed:probe.failed})");
      if (result.done || result.failed) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!result?.done || !result.pong || result.failed) throw Error('Realtime PONG transcript was not received');
    const tokens = require('../pages/realtime-client').usageTokens(result.usage);
    if (!tokens) throw Error('Realtime usage was not received');
    const metered = await media.realtimeUsage(P, { callId: call.callId, responseId: result.responseId, usage: tokens });
    if (!metered.ok && metered.error !== 'cap') throw Error('Realtime usage could not be metered');
    process.stdout.write('realtime · PONG received · est. $' + usage.totals({ by: 'session' }).usd.toFixed(6) + ' · receive-only, no microphone or sound\n');
  } catch { throw Error('Realtime probe failed · check API access and the budget'); }
  finally {
    clearTimeout(timeout);
    if (win && !win.isDestroyed()) { await win.webContents.executeJavaScript('probe?.pc?.close();true').catch(() => {}); win.destroy(); }
    if (call?.ok) await media.realtimeHangup(P, call);
    media.abortProfile(P); media._setDeps(null); usage.flush(); if (originalFetch) globalThis.fetch = originalFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
