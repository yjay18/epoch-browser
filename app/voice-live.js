// Main-only Live WebRTC negotiation and duration billing. Never forward provider JSON to chat.
'use strict';
const BACKEND = 'gpt-6-luna';
const prices = Object.freeze({
  'gpt-live-1.2': { active: .05, standby: .02 },
  'gemini-live-duplex-1': { active: .09, standby: .02 }
});
function session(model, settings, rules, tools, style = '') {
  const instructions = rules + style;
  if (model === 'gpt-live-1.2') return { model, store: false, instructions,
    audio: { output: { voice: settings.liveVoice || 'marin' } }, speech_eagerness: settings.replyEagerness || 'medium',
    ...(settings.standby && { wake_policy: { type: 'speech', vad_threshold: .5 }, idle_timeout_s: 15 }),
    delegation: { type: 'responses', responses: { model: BACKEND, instructions, tools, tool_choice: 'auto', parallel_tool_calls: false } }
  };
  const frequency = settings.chimeIn ? 'HIGH.' : 'LOW.';
  return { model, store: false,
    system_instruction: [rules, 'Model backchannel frequency: ' + frequency, 'Model interruption frequency: ' + frequency].join('\n') + style,
    generation_config: { thinking_level: 'low', speech_config: [{ voice: 'Fola', language: 'en-US' }],
      ...(settings.standby && { audio_config: { standby_config: { idle_timeout_seconds: 15 } } }) },
    tools: tools.filter(t => t.name !== 'ask_agent')
  };
}
async function connect(e, setup, offer, signal, validId, validSdp) {
  const google = e.provider === 'gemini';
  const headers = google ? { 'x-goog-api-key': e.key } : { Authorization: 'Bearer ' + e.key };
  async function post(path, body) {
    const response = await fetch(e.base + path, { method: 'POST', credentials: 'omit', redirect: 'error', signal,
      headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    // OpenAI documents 201. Google's relay status is undocumented, so accept any success.
    if (google ? !response.ok : response.status !== 201) throw Object.assign(Error(), {
      mediaError: response.status === 401 ? 'no-key' : response.status === 429 ? 'quota' : 'api' });
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 512 * 1024) throw Error();
      chunks.push(chunk);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || value.error) throw Error();
    return value;
  }
  const created = google ? await post('/interactions', setup)
    : await post('/live/sessions', { session: setup, transport: { type: 'webrtc', sdp: offer } });
  const id = google ? created.id : created.session?.id;
  if (!validId(id) || id.includes(e.key)) throw Error();
  const answer = google ? (await post('/interactions/' + id + ':webrtc', { offer_sdp: offer })).answer_sdp : created.transport?.sdp;
  if (!validSdp(answer) || answer.includes(e.key)) throw Error();
  return answer;
}

// Use a main clock (performance.now, never the wall clock) even when no events arrive. Provider snapshots are cumulative, never additive.
function clock(model, standby, started) {
  const rate = prices[model], google = model === 'gemini-live-duplex-1';
  let paused = !google && standby, changed = started, idle = 0, seconds = 0, spoke = false;
  return {
    update(u) {
      if (u.kind === 'standby' && standby && typeof u.paused === 'boolean') {
        const now = performance.now();
        if (paused) idle += Math.max(0, now - changed);
        paused = u.paused; changed = now;
      } else if (u.kind === 'duration' && Number.isFinite(u.seconds) && u.seconds >= 0 && u.seconds <= 7260) {
        seconds = Math.max(seconds, u.seconds);
      } else if (google && u.kind === 'speech') spoke = true;
      else return false;
      return true;
    },
    cost(now, final) {
      const elapsed = Math.max(seconds, Math.floor(Math.round(now - started) / 1000)); // the clock has fractions: 20 s may read 19999.999…
      const quiet = Math.min(elapsed, (idle + (paused ? Math.max(0, now - changed) : 0)) / 1000);
      // OpenAI credits its initial 15 seconds. Google applies a minimum only without conversation.
      const minimum = google ? (final && !spoke ? 15 : 0) : standby ? 0 : 15;
      return ((Math.max(minimum, elapsed) - quiet) * rate.active + quiet * rate.standby) / 60;
    }
  };
}
function tokens(model, u) {
  const { input, cached, output } = u;
  if (![input, cached, output].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 10000000) || cached > input) return null;
  const google = model === 'gemini-live-duplex-1';
  const [prompt, cache, reply] = google ? [1.50, .075, 7.50] : input > 272000 ? [.20, .02, .75] : [.10, .01, .50];
  return { model: google ? model : BACKEND, input, output, usd: ((input - cached) * prompt + cached * cache + output * reply) / 1e6 };
}
module.exports = { prices, session, connect, clock, tokens };
