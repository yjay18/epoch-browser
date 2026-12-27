# providers-spend

Owns provider routing, model roles, key access, HTTP transport, token/cost accounting and caps.

## Entry points

`providers.js`, `keys.js`, `http.js`, `usage.js`, `pricing-lookup.js`, `reasoning.js`, `prompt-cache.js`.

## Dependencies and consumers

Consumes profile settings and encrypted key storage; chat, widgets, reading, media and background jobs consume checked provider calls and budget decisions.

## Invariants and impact

Never log credentials or raw sensitive responses. Bind approval to provider/model/endpoints. Count calls against caps before proceeding; preserve provenance for reported versus estimated prices. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. `capGate` asks once for each limit that is reached, and a Yes raises only that one. A Yes and a hand back raise through `raiseAsked`, never a limit no card named; a card names its limit once it is on screen (`onShow`). Limits count once they are on disk. Give every request its own usage record.

§455. In `http.js`, a redirect read with `redirect: 'manual'` settles the request. Electron’s own “Redirect was cancelled” error follows every one and is ignored.

§448. The spending and step cards name `gone: 'stop'`, so a task with no window to ask in ends. A model refresh started from Welcome sends open Settings pages `keys:update` once the models are in.

§445. Keep recommended models and estimated prices current, and give every recommended paid model its own row in `EST`. A saved estimate is recalculated from that table; prices the owner set or a provider reported stand. Send `CommandCode-Session-Id` and `x-opencode-session` only to their own providers, through `sessionHeaders`. Pass short output caps through `reasoning.room`, and reserve that larger figure in the spending gate.

§439. Live reserves 15 seconds of active audio. Use active and standby time plus separate GPT-Live Responses usage by response id or cumulative Gemini duplex thinking usage. Apply §439 pricing and keep the heartbeat, minute limit and spending gates.

§438. Gemini Realtime uses a main-only constrained socket. Apply the same heartbeat, minute limit and spending gates as OpenAI. Reserve $0.023 per minute of audio and meter reported audio and text separately, including implicit cache tokens. Estimate Gemini live transcription at $0.0064 per minute.

§437. Gemini media uses the preset slot and Google's native `/v1beta/interactions` endpoint with `store: false`. Never follow redirects. Reserve and record under the actual provider. Use the January 2027 speech rates and separate generated image tokens from text and thinking. Gemini file estimates use duration until valid counts arrive.

§436. Reserve estimated costs for each image or speech chunk before sending. Reconcile the usage row from valid provider token counts, keeping the estimate when details are missing. Separate cached text and audio inputs for Realtime. File and streaming transcription have independent per-minute rates. See [Voice and media](voice-media.md).

§413. Settings → AI keeps Chat and Agent visible when defaults are available. Folding the two secondary roles preserves their saved choices. Show the effective /do choice via the same main selector as the run. Only Settings can request `{only:"agent"}` on `ai:providers`. The reply carries just the preset and model or null. List choices use the provider id and model id together. A price alone does not connect a keyless server. A single filtered choice can be saved on Enter. Multiple matches require a selection. Closing or rebuilding the list invalidates old options.

§356. A provider error can echo private input. Classify it inside the transport. Use local messages for key status, model-list errors, streamed replies and task failures.

§354. Settings labels stored cap zero as No limit. Positive values are required in Limit to mode. Send changed fields only. Show saved limits and check them again before switching to a paid model in first-run setup.

§346. A checked paid-only key in Free mode offers Settings → AI, where a priced selection is rechecked before saving mode and Chat model together. A local list in Chat is selectable after an explicit refresh without requiring a cloud key. Keep local recommendations out of automatic fallback.

§345. A positive published or non-exempt manual rate overrides a provider’s free tier in Free mode. modelsFor returns freeEligible to the pickers. A request waiting for a cap choice or transport retry must recheck the selected model and profile mode before it goes out.

§321: Mistral is a paid provider. Its key link opens Vibe keys, and Mistral Vibe is a paid plan, so Mistral is never offered or picked in Free mode and its calls are priced (Epoch's estimate when Mistral publishes no price), counted in Spending and held to the caps.

§293: when a model on another OpenAI-compatible host refuses function tools with reasoning on chat completions, the request is sent once more with `reasoning_effort: "none"`, and that endpoint + model then sends tools with reasoning off from the start; requests without tools keep the chosen level. Mistral Vibe keys use the Mistral provider (same host and slot as Studio keys); its key link opens the Vibe key page.

§435: Settings › AI and the chat model menu star the same per-profile favourites (`ai:recommended`, Settings and chat main frames only); a change reloads chat catalogs without resetting their pick.

§434: OpenAI's own endpoint uses `/v1/responses` through `openai-responses.js` (chat-completions body in, chat-completions answer or stream chunks out; `store: false`, lenient tools, effort as `reasoning.effort`). Gemini tool calls keep their thought signature in memory for the current turn and send it back only to Gemini.

§271 records visualizer song identification under Song lookup. It uses the shared text spend gate with the cheapest keyed model or the keyed model selected in Settings › Visualizer.

§268 keeps rounded `audioSeconds` in `usage.js`'s `sum()` without replacing any profile, provider, model or non-lyrics feature dollar total in Settings Spending; transcribed minutes appear only beside dollars on the `byFeature.lyrics` row and in `#visualizerMinutes`.

§260 adds the ElevenLabs Scribe slot and records successful clip duration and estimated Scribe charges in Spending. Projected charges count toward the spending caps. The Visualizer settings field receives saved and rejected flags.

§242 orders welcome setup Paid first: Anthropic, OpenAI (ChatGPT), OpenRouter, DeepSeek, OpenCode, Command Code and Mistral (§321); then Free: Google Gemini, Groq, Cerebras and Ollama. Names and order within each group come from PRESETS. No provider mode, model, connection or key-storage rule changes.

§263 adds both ElevenLabs environment aliases to the AI key import. They resolve to the existing ElevenLabs slot and refresh saved status in Settings Visualizer.

§241 tags welcome saves on keys:set and checks exact main-shell/modal identity and AI state before and after key-store readiness. Its inline change marker skips the automatic duplicate check. The explicit model-list request uses the same welcome sender guard and keeps rejection marks without shell echo events or system notifications. Ordinary Settings saves/checks retain their behavior.

§240 adds keysUrl metadata to PRESETS, with docs/pricing fallback, for the welcome provider rows. Settings and welcome share pages/provider-key.js, which clears the password input before invoking keys:set. Existing sender, scope, validation and encrypted storage rules remain. Welcome explicitly refreshes the existing model list with lookup:false, so checking a key does not run the AI pricing lookup. Connected means a successful model list, never a default model or paid mode change. Public presetNeedsKey preserves the real editor shape with loopback test overrides. Ollama has no key field. Inline errors use the existing credential redaction and plain text.

§234 amendment: Provider retries recheck AI immediately before each fetch; standalone one-shot calls abort on disable. Translation text requests check the live switch before cap prompts and ledger writes.

§234 adds browser-wide AI features. Shared changes reach trusted views live; model calls refuse before network/spend and AI controls hide while off. Saved content stays. Node check: `node test/aioff.js`; hidden suite `aioff`; captures `passAiOff`.

§55 overrides earlier Node fetch paths: main HTTP uses cookie-free Chromium transport. §18 owns plan/report accounting, §53 prompt caching, §89 settings role selection and §90 effort. §77 adds media roles. §104 pins translation consent to the chosen provider identity.

§139's restyle review calls reuse the selected chat provider/model, wire transport, pre-call/streaming cap gate and usage recorder. Both review requests contribute input/output tokens, cache/plan provenance and cost to the existing reply total; image input is included in estimates. No model switch, alternate key path or separate cost display is introduced.

§140 retains a live usage accumulator for restyle streams, including failed/aborted requests. Reported input/cache/cost provenance survives errors; requests handed to transport estimate missing input (including images) even without text. Preflight refusals record no request cost; empty output has no synthetic tool-list token.

§154 starts a fresh install with a 20 USD whole-browser monthly cap; saved caps, including no cap, are kept.

§219: Settings › AI › Agent (/do) has its own model (`agentModel`); empty means the chat model.

## Verification

`node providers.js`, `node http.js`, `node usage.js`, `node test/prompt-cache.js`, `node test/w6-reasoning.js`; suites `pass4,pass46,aiset,reasoning,base`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [ai-settings.js](../../ai-settings.js) — Profile-owned model recommendations. No credentials or network; providers owns the live catalog.
- [http.js](../../http.js) — Main-process HTTP through Chromium&#39;s network stack &#40;Electron session.fetch&#41; instead of Node&#39;s own: AI providers, Safe Browsing and list updates,…
- [keys.js](../../keys.js) — Stored API keys, one per slot, encrypted with the OS keychain &#40;Electron safeStorage&#41;. Main process only.
- [openai-responses.js](../../openai-responses.js) — §434: OpenAI&#39;s newer reasoning models take function tools only on /v1/responses. Callers keep building the usual chat-completions body; this turns…
- [pages/ai-reasoning.css](../../pages/ai-reasoning.css) — Labels and values only; inherits the parent menu&#39;s theme, origin and §76 motion.
- [pages/ai-reasoning.js](../../pages/ai-reasoning.js) — Four choices shared by AI defaults and the composer&#39;s existing model menu.
- [pages/ai-settings.css](../../pages/ai-settings.css) — AI page on the shared row grammar &#40;163&#41;; shared colours and §76 timing also cover standalone light Looks.
- [pages/ai-settings.js](../../pages/ai-settings.js) — Calm AI settings over the existing secure key forms and profile settings.
- [pages/provider-key.js](../../pages/provider-key.js) — The Settings and welcome key editor share the same clear-before-save path. Keys never come back.
- [pages/spend-words.js](../../pages/spend-words.js) — The words for a spend, in ONE place &#40;pass 4.6 review&#41;: main &#40;usage.spendTag: cards, notifications, /usage&#41; requires it, and the bar, the chat, the…
- [pricing-lookup.js](../../pricing-lookup.js) — Ghost-tab price / free-flag lookup: when the owner presses &#34;refresh&#34;, a cheap model reads a provider&#39;s own official pricing/models page &#40;never the…
- [prompt-cache.js](../../prompt-cache.js) — Raw HTTP prompt caching. Automatic placement rolls forward without changing old message blocks.
- [providers.js](../../providers.js) — Provider registry, free/paid presets, live model lists &#40;cache + manual refresh&#41;, prices and free flags with their provenance, base-URL probing,…
- [reasoning.js](../../reasoning.js) — Owner-selected effort at the provider edge. Auto leaves each caller&#39;s existing body untouched.
- [usage.js](../../usage.js) — Spend tracking: per-call tokens + USD, rolled up by task, chat, session, today, month, provider, model and feature; per-task / monthly /…
<!-- generated:files:end -->
