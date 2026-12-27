# voice-media

Owns speech, realtime audio, captions, images, playback compatibility, PiP and print helpers.

## Entry points

`media-ai.js`, `media-gemini.js`, `gemini-live.js`, `gemini-transcription.js`, `media-ipc.js`, `voice-realtime.js`, `voice-live.js`, `read-aloud.js`, `realtime-speech.js`, `captions.js`, `image-tools.js`, `streaming.js`, `transcription.js`, `transcription-socket.js`, `site-captions.js`.

## Dependencies and consumers

Consumes provider selection/spend and trusted profile surfaces; shell/page audio hosts handle devices and playback; tabs supply chosen content.

## Invariants and impact

Keep captured audio and extracted sensitive text out of disk stores. Bind realtime tools to checked renderer/call ids. Do not replace streaming’s sole web-session header listener. Tests use synthetic media and no devices. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. Time a call with `performance.now()`, never past its own limit or 30 seconds after its page last answered; a later heartbeat ends the call. Name a blocked microphone as such.

§446. The docked chat panel reports a failed or ended hands-free session through `voice:handsfree-end`, and main shows its message in the bar. Accept that only from the window's own panel. Showing the window again within a minute turns the microphone back on. Hands-free ignores Push to talk in the panel and in the provider session.

§441. Realtime and Live sessions expose `tabs`, `switch_tab`, `page_action`, `find`, `read_selection`, `click`, `type` and (when a vision model is available) `look`, keeping `ask_agent` omitted on Gemini duplex. `read_selection` and `look` reuse `read_page`'s `chat.readPages`, Private, refusal, redaction and taint rules; `look` uses `page-capture` masking and `media-ai.see`. After taint, `browser_command` stays tap-free only for back, forward, new tab, mute, unmute and safe space switches. `/handsfree` (`Alt+Shift+Space`, Voice) runs in the hidden docked chat renderer without opening the panel or changing saved Standard mode, disables dock background throttling until stop, ignores `voice:closed` and dock `document.hidden`, and shows a compact floating control (`shell/handsfree.html`) with exact Yes/No/End relay bound to that window and profile.

§440. Resolve voice and personality once per Realtime or Live session. OpenAI uses separate reading,
Realtime and GPT-Live pickers. Gemini Realtime and reading share one voice. Duplex uses Fola with
no picker. Keep Standard on normal chat. Append tone and pacing after all provider rules and keep
the final reminder about tools and owner confirmations. Only Warm, Concise, Playful and Coach add
fixed delivery hints to natural reading and samples. Keep custom descriptions out of reading requests.

§439. Live uses audio WebRTC with GPT-Live 1.2 or Gemini Live Duplex 1 (beta). Show Mic on during capture, including standby. Offer reply eagerness and hold to speak on both Realtime providers and GPT-Live. Offer Chime in only on Gemini duplex and Standby on both Live models.

§427. The Vinyl label draws the Aperture E and Epoch wordmark synchronously into its canvas texture.

§417. After Escape dismisses an unused one-song search, a delayed audio frame can still report its revision. A fresh click starts a local read even before the next audio sample. Keep the existing revision for a chosen recording or file.

§412. For changes to Paradox handovers run the continuous journey as well as still poses. Keep light, materials and camera motion continuous at the real cut, including on rates which never draw p = 1.

§411. Keep live startup independent of shader compilation. Paradox loads the requested act and uses cancellable idle work for the next one. When parallel shader compilation is available, queue the cathedral and shadow programs one at a time and poll for completion on later idle turns. A direct seek must still work without idle time or the extension. Give the book, plotter and shadow programs separate turns. Paint the shadow artwork in small batches. When no idle time is available, use the approach and opening bars, finishing before the first city or any direct seek to it. Preserve synchronous positioning in fixed-clock renders.

§409. Resolve the current song only on explicit reader open. Later operations must match its revision. An empty frame identifies the most recent song cleared on that subscription so it cannot dismiss a newer reader.

§408. §408 gives Home one in-flight frame and a single replacement that expires after 100 ms. Mini batches adjacent frames in one paint. Check a blocked Home call as well as native delivery rates and rendered Mini output.

§407. The fallback analyser takes only recent audio. Preserve ordered caption samples up to the speech queue bound and stop visibly on overflow. The tap remains exclusive.

§404. A visualizer pin rechecks its existing player after an otherwise silent start. A slow return to Follow can use current playback or native audibility for that reservation alone. See §404.

§403. Keep guest names for local lyric matching, cache separation and timing. A conflicting named singer prompts a choice if there is no full match. Preserve the existing query cap and avoid identification or clips on ambiguous results.

§402. Kaleidoscope lights a hit immediately and moves the glass with damped turns. Preserve the integer mirror folds, time-based feedback and the continuous lyric face. Drive the actual uniforms in test/visualizer-sync.js.

§398. Synced lyrics have up to 350 ms of preview, shared by every word in the line. An interrupted or late entrance must still read on the first beat. Separate the line texture from the seek cursor so rewinding unlights later words and jumping ahead does not trigger a burst. Use the existing shaped caption for lines longer than 72 characters.

§397. With automatic lyrics off, L and Find lyrics open a one-song search only in the full presentation on a regular web tab. Use local metadata for the editable field. Send only an explicit search to LRCLIB. Do not enable the profile switch, request a clip or AI lookup, use remembered recordings or persist timing. Clear the choice with the switch or on a source, document, player or song change. Home names the profile preference before enabling it.

§396. Keep version labels when resolving song titles. Use the same title rules for the current song and catalogue results. Uncertain matches never justify extra paid identification or alignment clips. Show a picker only if it has choices.

§392. Only a strong, suitably spaced low pair may override the hi-hat veto for a new vocal accent. Do not shift lyric timestamps or add another spectral pass.

§391. Keep separate artist credits when parsing titles. Try complete credits before a single shared performer. Surface competing partial credits in the reader, without paid fallback. Only a fully credited, near-duration instrumental may end the direct lookup.

§385. Output-device changes retime the screen’s existing bounded frame queue. Clear pending data at a source or consent boundary. A change of lyric version resets lettering and hook state in each design while ordinary line transitions still animate.

§382. Measure the two strongest rising vocal-band peaks independently of the kick. Never suppress a voice based on bass level alone. Keep display timing separate. A debounced media event arriving during another playback read needs one trailing read even if the first result is inactive.

§381. Remember is available only for a chosen catalogue record and an identified source with known duration. Profile storage maps source hashes to recording IDs, capped at 200. No lyric or local-file contents are saved. A failed remembered lookup does not arm a paid lookup or audio request. Use the reader to forget one choice and Settings to clear all.

§425. Widevine is off. About shows engine and platform details without component status.

§359. The sidebar and Find tabs › Audio target the observed player. Keep its element and source inside the isolated world. Unstarted previews are not a fallback. Only explicit Visualize opens a pinned presentation.

§339. Use `ctx.response` for smooth accents across modes and Paradox acts. Keep the existing 128-bin spectrum as the only input for its twelve bands. Integrate velocity over frame time. Do not multiply a changing speed by absolute song time. Keep one readable lyric line even when a design depicts its words in the scene.

§338. In the full presentation **G** opens the local scene gallery. **L** opens the reader for a tab with Lyrics on. Check title and whole artist credits before using a recording's length. Offer ambiguous versions and manual search, keep hand-picked lyrics in this profile's memory and keep a local file in this presentation only. Only a pinned, seekable player can jump to a lyric. A local file or explicit version choice never starts a new identification or transcription. Preserve Arabic, Indic and CJK text and shape complex lines once. The existing per-design lettering yields to the reader.

§316 keeps the Take notes offer for a minute after the active tab last made sound.

§283 uses a standard window for the Windows mini visualizer.

§271 adds a Song lookup select for explicit tab lyrics. After an LRCLIB miss, AI can identify the song from the raw media-session title, artist, album and duration. Epoch retries LRCLIB with validated track and artist fields and caches the identification in memory for the profile session. Song lookup defaults to Cheapest. AI off, private windows, Lyrics off and Song lookup Off block model calls.

§265 measures the tempo ring against elapsed time, smooths onset impulses before autocorrelation, and advances the bar clock on wraps or hard snaps. Onset gain normalization uses a separate decaying peak. Fractional FFT edges keep the rendered bass spectrum in its intended range. First frames use instantaneous hits, Reduce motion suppresses synthetic beats, and Liquid metal uses the 30 Hz thresholds for Home. The Node sync check exercises all four tempos and gains with jitter and silence.

§266 releases capture reservations on helper destruction and reconciles restored playback with a deadline. Known Web Audio playback can resume immediately once audible. Mini restores the pinned or followed source, direct PiP starts in mini mode, and Home audio frames omit the raw waveform.

§268 hardens the visualizer and its Settings surface: `pages/visualizer-settings-page.js` builds controls once, updates values in place on `settings:changed` without a duplicate render from `write()`, and preserves slider focus and half-typed ElevenLabs keys; `pages/visualizer/gl.js` and `pages/visualizer/host.js` handle `webglcontextlost`/`webglcontextrestored`, check `gl.isContextLost()` in `isSupported()`/`render()`/shader helpers, show an idle fallback without throwing on design switches while lost, and re-set active GL designs on restore; `pages/visualizer/screen.js` enables `directGL` for Home mode (`!fixed`) and runs its `requestAnimationFrame` loop only when `!fixed && mode === 'full' && visible()`.

§264 removes per-design tuning controls from Settings › Visualizer (keeping Design, Palette, Intensity, placements and the ElevenLabs key), applies built-in design defaults in `screen.js`, and overhauls live music sync: `listener.js` sets `smoothingTimeConstant = 0` with drift-free 60 Hz scheduling, `audio.js` uses unclipped float spectra with Parseval band energy, time-domain + log-spectral flux onsets, autocorrelation BPM and kick/snare PLL phase locking, main's `due()` tolerates 2 ms timer jitter, `screen.js` extrapolates beat phase and envelope decay between IPC frames, and all nine designs map kick/snare/hat/bass/silence impulses directly.

§259 shares source capture across visible placements. The standalone bar listener computes only level and beat; Home and the mini use the design engine at 30 and 60 Hz. Capture stops when visible demand ends. Main gates capture on presentation visibility and system sleep or lock. macOS accessibility notifications update Reduce motion live.

§263 replaces Dotted Home art with a full-opacity visualizer during playback. The existing five-second fade reveals the Dotted stage again. The Home placement continues at 30 Hz.

§276 sends clips to ElevenLabs (owner consent, existing Scribe conditions) when the lyric record's length differs from the media, aligns the transcript with the lyrics and shows timed karaoke for music videos.

§281 checks placed lyrics when more than six seconds of the video length remain unexplained and the clip budget allows it. A confirmed shift after a break creates a timing segment. Replays restore the segments without clips and Resync keeps earlier timing.

§279: any record within a factor of three of the media length is aligned, likely shifts first, then anywhere; up to three clips per song pool in media time until one places the lyrics (a clip with no transcript is handed back); a lyric word or line opening the song repeats k times votes 1/k and must outweigh any other place 1.75 times; recording arms when half the likely shifts put two line openings in the clip; Resync (button in the sync label, or R) records again; placements are remembered per video in `visualizer.lyricAligns`; LRCLIB keeps searching past a far record.

§280 groups visualizer controls in a glass toolbar with native design and palette menus and a live palette swatch. Hover, keyboard focus and an open menu hold it visible. Leaving the view shortens the fade delay. Mini uses a dimmed glass close button.

§326 restores the Lyrics switch, lookup, alignment clips and saved-design Home offer across all designs. Paradox projects the line in the material of its current act. Fit the chorus after enlarging it, including the outer edge of the clock dial. In Shadow Play a projector beside the lens uses the scene depth so text stays on the visible face of folded paper when the camera travels behind the screen. The book uses gilt on the dark cover and ink on the light pages. Clear the previous print before drawing the next in the same position. Both phases fit the 350 ms preview and a seek skips the entrance.

§285: lyrics work in every visualizer design, not only Glyph rain. The Lyrics switch, the song lookup, alignment clips and the Home offer no longer check the design; the offer opens the saved design. Each design draws the synced line, the sung word and the chorus hook word in its own style. Screenshots use `pages/visualizer/lyric-fixture.js` (`?shots=1&lyrics=fixture`), an invented synced song on the fixed clock.

§286: Paradox (`pages/visualizer/paradox.js`) is one continuous shot through impossible architecture: 12 seeded chapters (9 sunlit plus 3 nocturne worlds under a total eclipse). There are no cuts or screen-space transitions: every chapter change is a morph in which the same pieces move, turn, rescale, recolour and change shape into the next world, through 12 choreographies on one engine that never repeat back to back. Morphs start on a bar line and last whole bars; a build holds one in tension until the drop; kicks, snares and hats move the pieces through springs, and the camera never stops travelling. Works standalone without lyrics; when lyrics are enabled, painted letters extrude as they are sung and the hook word rises as a monument. `test/paradox-shots.js` renders posed chapters and transitions hidden.

§§295, 297, 302, 327 and 330: Paradox plays eight acts under design id `paradox`. In the full-screen toolbar an Act pop-up, shown only for Paradox, jumps straight to any act and then continues the journey in order (§300). Live acts target 360 beats in full, mini and tile or 480 on Home, divided by Pace. At 120 BPM with default Pace that is about three or four minutes, followed by a bar-aligned handover. Fixed-clock reviews retain the shorter 72/128-beat targets and accept an `acts=<beats>` hash override. For I → II, pair the visible pieces of the outgoing architecture once with projected points on a trefoil. Both renderers share the lens, knot and turning basis. The metal contracts along the braid to uncover its lit strands (§419). In Act II the braid thickens into blown glass. Its lobes gather into a cut stone, its meridians settle on the sea and glass beads rise from the water. Keep the camera clear of their path, including during the lift. For II → III, project the nib first. Its position guides the sculpture as it closes into an ink drop. Current-frame depth keeps the spaces between the wires open to the light on the paper. The pen traces the first tread or Möbius edge while the desk camera retreats. Keep this close-up confined to the handover.

Act IV shares one layout with Act III’s projected patent plate. Its involute train interleaves at the pitch circles and steps with the escapement. The long sequence travels through sapphire, the winding barrel and gear train, escapement, flying tourbillon, exploded and closing layers, the double-deck gear illusion, the reverse dial and a gimballed orrery. Three tilted meridians carry polished rims, graduated ivory and rubies in separate spherical envelopes. A drop opens the movement along the arbors. Travel scales with the lens angle and magnification. On the way to the reverse dial the lens centres over the larger case before turning edge-on. The double-deck exhibit arrives face-on and tilts after the camera settles. The mainspring and each meshing wheel take on metal in sequence. While the lens stays in focus the defocus channel stores the extent of the deposit on each part. The train starts from rest and casts its shadow onto the paper as it lifts. The escape wheel turns its spokes onto the nearest leads of the rose window. Its teeth retract and the nave becomes visible between the remaining metal parts. The lens withdraws while light from the stained glass gives way to the nave’s reflected shafts. Act III’s pen follows the drawing cursor, lifts over travel gaps and leaves as each path finishes. The eraser follows the reverse cursor while the prior shape is erased. Sketchbook spreads include an astrolabe and vaulted section, with staged washes, measurements and hatching. Builds in Acts I–III release held morphs after a bounded dwell.

§297 adds Fractal Cathedral as Act V, between clockwork and Shadow play. Its eight camera cues run once over the act, with a shorter version of the same sequence on the review clock. The cathedral uses procedural pointed vaults, recursively folded tracery, stained glass and an inverted nave below the water. §298 adjusts the same cues for a continuous nave, vault and rose camera path. Small leaded panes sit above the arcade. Kicks pulse the shafts and send ripples across the water, snares move highlights along the carving, hats light the dust, and sections open finer ribs and strengthen the bloom. On small placements the renderer traces and integrates light on smaller targets.

§299 gives the nave a low axial view with a vertical lens shift, carries the vault roll into a tilt down and push toward the rose, and descends into a connected branch of the crossing. The nave and its smaller side aisles rise in relief from the rose window. Project the same rays from the window and the roof of the model. The exposed bays close over the descending camera as the glass becomes the floor of a reflecting pool. A half-turn carries the reflected arch into the close-up. Warm shafts and blue fog are shaded separately. The inverted nave has its own teal shafts, and night outlines the stonework with reflected points of light. The planetary mechanism retracts as the escapement locks. Use the same projected tooth radius and spoke angle for the brass and the leaded glass. Shield the rose from side shafts until the camera retreats (§418).

§302 adds Shadow play as Act VI. Three intersecting light cones from a square, circle and triangle carve one sculpture. The targets morph into stairs, a pointed arch and a tri-bar. Per-lamp shadow maps drive the paper hatching and vermilion bleed. Light comes from outside the frame. The score gives each projection time to settle, grows a shadow city, adds coloured gels, moves around the edge of the backlit screen and pulls a staircase into the room under a single beam. At the two musical reveals, the new strokes reinforce the existing hatching. Keep moving the camera while waiting for the next bar. The cathedral nave becomes a paper print and a shadow cast by hoops. The tower handover uses Act I’s own silhouette and sun so the ink and pastel share the same camera.

§327 places Pop-up book between Shadow play and Plotter lines. The last shadow projection lies on two pages at right angles. A folded arcade and its stair rise from the lit floor as the camera moves around the book (§418). Eight chapters turn the miniature spreads, raise a paper city, operate the pull tabs and bring two stair landings into optical alignment. Each turn closes the outgoing model against the leaf and opens the incoming model from its other face. The arch tabs meet the curved endpaper, the dial folds in towards the spine and the insert at the end of each turn must match the next chapter vertex for vertex. The city orbits a paired set of stair cheeks on the gutter. A fixed front-right view shows the spread closing on alternate bar downbeats. The camera moves from tabletop perspective into orthographic projection for the stair lock. The pull-tab chapter tracks the flap, drawbridge and volvelle across the foreground. The closing book reopens to a last page carrying the first plotter lines. The renderer allocates its paper and shadow passes when the book first appears, including in tile mode.

§330 gives Act VIII a two-ink ruled sheet and seven chapters. The final leaf of the book frames an astronomical chart. The camera and the page share a pixel grid. The fluted sun rises from the illustration and closes around the enamel pen bearing. The planet tracks straighten into the twin rails, with their end stops on the original orbits, leaving a faint impression in the paper (§§418–419). Three single strokes give way to a comb of five pens. The carriage finishes each stroke, lifts between rows and retraces the same path on its way back. The relief follows the shared bass response with a time-based limit on its speed. The flat sheet uses the same four world-space corners as the relief grid. Use the grid only while the sheet has height so the pen can keep its full line resolution at 4K. A perspective camera tracks the carriage and crosses the reading viewpoint of three depth-tested square bars. Measure line width across the ink stroke and filter unresolved lines to their average tone. Keep the cotton grain and walnut fixed to the bed. The contours follow a rounded dome and funnel. Two families twist over the scored relief. The ruling bends around the projected feet of three perpendicular bars. They lift along the reading axis, meet in parallel projection at beat 244 and settle onto the same ink. Keep the camera moving through the mitre. In narrow windows it follows the centroid of the triangle. The roller carries Act I’s architectural print up the moving plate. At the return to Act I (§418), project the print onto the bed, keep the carriage in front and unfold the stairs from shallow relief. The sky takes colour along the ink lines, the eclipse in the print stays in front of it and the three courses of the plinth stay together through drum hits. Let the light rise after the orbit resumes.

§303 lights the square, circle and triangle in order and lets the camera look along each lamp axis. Separate pen strokes and vermilion pooling follow the actual casts. Four gel lamps give the architectural set long floor shadows. The reverse side of the paper keeps its lit arcade through the end of the shot. Act V supplies depth, colour and its full camera projection to the receiving wall. Each engraved leaf begins on one of the next eight piers and follows its vault into the paper. Keep the centre of the aisle blue while the nearer stone takes on the wall’s colour. During the pullback, the leaves lift along the light rays. The metal and its cast use the same arch profile, then close around the square blank (§418).

§304 uses a projective chart for the cylindrical wedge in Shadow play. Square, circle and triangle casts share its three lamp axes. Continuous paper-space ink strokes preserve the cream between lines. Vermilion pools below the contours. The gel cutouts and nave ribs project from their physical planes. The nave camera stays square to the paper until the leaves lift, then moves sideways to show the distance between each arch and its shadow.

§305 links all eight Shadow play camera cues. The camera orbits in front of the three lamps to keep the sculpture in frame, tracks around the edge of the paper to reveal the backlit city, then returns around the same edge to follow the staircase.

§306 locks the paper city and staircase releases to eligible drops, or to the next bar when the window closes. Hundreds of paper pieces project the same city drawing at different depths and regroup for the other wall. The staircase's near and far landings align in the cast, and a ball takes one step per beat. The renderer shares the instanced fragments between the view and shadow atlas. Ceiling fixtures, lit paper pools and drifting haze carry the lamp wave into night.

§307 gathers the city pieces around the fold before they lock. The opening shape combines a ring, arch and folded vane. The light sources stay out of sight. Keep the beams, coloured haze and cast shadows, with no lamp hardware or hard points behind the paper. The last light casts across the blue room and into the book. Its desk also stays free of fixtures as the cover turns.

§278: alignment clips are 20 s; `SCRIBE_LEAD` corrects Scribe's early word times; `/visualize` from Home pins the one playing tab; the overlay shows a lyric sync status; an open menu holds the fading controls and the design menu no longer moves.

§275 measured a real song through capture: line-only words now use their expected times (onset snapping was worse), the automatic offset is removed (it cannot lock on real mixes), and Lyricsfiles with start-only word times or a trailing plain block give exact word timing.

§274 adds automatic lyric sync: sung phrase onsets are matched against line starts to find each song's shift, which also unlocks timed karaoke for music videos whose length differs by up to 30 s. Rune glyphs return, word-timed records are preferred and the song key rounds the media length.

§273 reverts the kick-band suppression of vocal onsets, which discarded real sung onsets on songs with busy bass and made karaoke words late.

§272 switches Glyph rain to English letters while lyrics are on, lands the big chorus word on the moment its word is sung instead of on music drops, and fades the quick controls and cursor after 2.5 s unless a control has keyboard focus.

§270 reads the lyric clock four times a second with smoothing and compensates the measured playback delay, holding visualizer frames back on Bluetooth. Line-only lyrics fire each word on detected vocal onsets (`pages/visualizer/lyric-timer.js`), falling back to syllable spacing. Glyph rain shows karaoke lines and the quick controls add a per-song Lyrics timing nudge stored only as a hash.

§269 uses LRCLIB for opt-in tab lyrics in Glyph rain. Only track metadata and duration are sent. Explicit tab presentations can use it with AI off. Timings require a matching media duration. Pinned tabs can use Scribe when LRCLIB has no usable lyrics, subject to the existing clip checks. Mic lyrics retain fresh consent and Scribe. The call probe includes cross-site iframe sessions and fails closed.

§262 moves Lyrics to the Glyph rain quick controls and adds explicit source-pinned visualizer PiP. The panel stays idle when playback pauses, works with automatic Mini window off and suppresses automatic video PiP for its source.

§260 adds profile visualizer options and opt-in Glyph rain lyrics. Main validates the listener, source generation, container signature, size and duration before uploading. Disabling lyrics or losing the source invalidates the recording and aborts the request.

§257 adds the local music visualizer listener, primary tab diversion with mute-aware restoration, isolated tab audio fallback and per-window mic lifetime. The engine sends full frames and event counters. Same-document navigation preserves the pin. Tab grants are minted at capture time and a busy fallback stays idle. Hidden suite `visualizer` uses native tab capture with a quiet fixture and device-free microphone input. See [Testing](../testing.md) for the native probe and fixed-clock image pass.

§258 adds Visualize to the sidebar player for the current HTTP(S) tab source. The action pins that source in the full-screen overlay.

§425. Disable component updates at startup in every mode. Keep web headers and ghost media policy active. The hidden stream suite uses Clear Key on loopback.

§234 adds browser-wide AI features. Shared changes reach trusted views live; model calls refuse before network/spend and AI controls hide while off. Saved content stays. Node check: `node test/aioff.js`; hidden suite `aioff`; captures `passAiOff`.

Main-process clipboard writes are awaited (Electron 45's clipboard is promise-based): Copy text from image shows Copied only
after the write commits, otherwise Text could not be copied.

§§436–438. Settings lists keyed providers for each job. Derive the provider from the model id. With one key, use its default for a missing provider without changing the saved choice. Read aloud and Standard chat share the speech preference. OpenAI uses a tool-free `gpt-realtime-2.1-mini` WebSocket. Gemini uses `gemini-3.8-flash-tts` or `gemini-3.8-flash-lite-tts` and its own voice (Kore by default). Keep credentials in main. Only completed responses yield mono PCM16 in a 24 kHz WAV. Speed controls local playback. Keep the Mac voice option. OpenAI Realtime chat uses `gpt-realtime-2.1` or its mini version with `gpt-transcribe` input.

§§438–439. Standard, Realtime and Live share the same mode setting in chat and Settings. Gemini Realtime uses `gemini-live-1` with the saved Gemini voice. Main owns constrained WebSockets, 16 kHz input, blocking tool calls, transcript redaction and spend. Chat schedules 24 kHz audio and drops all queued sound on interruption. Hide releases the mic immediately and stops the session after 60 seconds. See [Chat and agent](chat-agent.md) for tool authority.

Speech to text selects the provider for live input and files. Gemini streams `gemini-transcribe-live-1` in verbatim mode with 100 ms packets at 16 kHz. Replace interim text, keep each final and rotate before ten minutes or on language changes. Preserve final segment ids and fallback audio offsets. File uploads and fallback chunks use `gpt-transcribe` with optional `languages[]` or `gemini-transcribe-1` with optional `language_codes`. Limit the whole Gemini audio request to 20 MB including base64.

OpenAI generation uses Image 2.6 Flare by default or Sunburst for detail and all edits. Gemini uses Nano Banana 3 by default or Flash Lite Image for opaque generation. All Gemini edits use Nano Banana 3. Reject out-of-range bases and mismatched masks. Convert transparent pixels to white on opaque black. Keep original PNGs through library save and unmodified editor output. See [Providers and spend](providers-spend.md) for estimates and token accounting.

§77 defines model roles and media budgets; §78 owns speech/realtime authority, §79 captions/notes and §80 image actions. §81 amends presentation, §84 requires honest media state. §25 owns PiP and print. §92 removes explanatory copy.

§128 overrides chunk-only transcription in §77/§79 and §78 Standard voice input. With OpenAI, owner-started captions, notes, chat dictation, Standard voice and the command pill use transcription-only `gpt-live-transcribe` sessions with mono PCM16 at 24 kHz, interim/final reconciliation and bounded client VAD commits. Main owns keys, spend/cap reservations and profile/renderer binding; a disposable sandboxed Chromium WebSocket transport uses the Mac proxy path and no app bridge. Audio never persists. Socket failure switches once to the existing chunked path for that explicit session; caps stop capture without fallback. No reconnect or preference refresh starts capture.

Captions show interim text and replace it with deduplicated finals; only completed rows translate. Notes use separate Tab/Mic sessions and save only labelled completed text, draining briefly on save; failure to open either stream uses the existing mixed chunked fallback. Capture requires the owner-armed trusted surface, stops on its lifecycle boundaries, and private audio requires unexpired confirmation. The separate Realtime chat retains its existing tool and consent boundaries.

Epoch style for site captions defaults off and is separate from transcription. A saved setting or explicit per-tab Epoch captions action reads only usable HTML text tracks in the isolated world; the menu item hides when unavailable. It captures no audio and opens no AI session. Original track modes restore on stop/disable/navigation/removal/hidden window/close. Per-tab Stop suppresses automatic styling until navigation or a new setting action. Site translation defaults Off independently; selecting Translate authorizes capped text AI, with additional expiring private consent. Render bounded, redacted cues as text nodes.

§134 removes §68’s address-bar media chip. Background playback controls remain in the enabled sidebar mini-player; media snapshots publish only to that sidebar. The shared state/action IPC, media keys, tab audio/mute, PiP and Live captions through the tab menu, `/captions` and sidebar player remain available. The active captions/notes indicator retains its own address-row position.

§138 amends §80’s image copy implementation for Electron 45: image cards and editor output await `clipboard.write([new ClipboardItem({ 'image/png': blob })])`, with the PNG Blob made from `nativeImage.toPNG()` except for unchanged Gemini outputs verified in the same editor (§437). Success follows the completed write; failures use the existing caller error paths. This build has no `clipboard.writeImage`.

§178: `/screenshot page` stitches masked viewport captures into one picture; the screenshot card's Annotate puts it on the canvas as a locked picture (not in private windows).

§180: captures leave Chromium's PDF viewer uncovered (only that embed), so a PDF page can be annotated; the canvas exports PDF.

§197: `/listen` reads unread reading-list articles back to back in one tab (`listen-queue.js`; `read-aloud:finished` asks for the next).

§336: The visualizer in a Private window uses the memory-only session; turning AI off there ends a running Realtime call; print, Save as PDF, picture-in-picture and Read aloud resolve the tab's own window.

## Verification

§441. Check schemas, tool gates, taint relaxation, allowlists, macOS shortcut reservations and hands-free relay refusals with `node test/voice-handsfree.js`. Hidden `voice` checks hands-free start/end (shortcut, End, Escape on the control), side-chat close and tab-switch survival, Escape kept by the shell and web pages, Yes/No relay, `page-capture` masking and AI-off hiding.

§440. Check session instructions and voice selection with `node test/voice-live.js`, `node test/gemini-live.js`
and `node test/wave5-voice.js`. Check reading bodies with `node test/wave5-base.js` and `node test/wave5-gemini.js`.
Hidden `base,voice` cover saving a custom style, refusing a key, provider pickers and keeping calls open.

`node test/wave2-apps.js`, `node test/w6-tabs.js`, `node test/wave5-base.js`, `node test/wave5-listen.js`, `node test/wave5-image.js`, `node test/wave5-voice.js`, `node test/wave5-security.js`, `node test/w10-stt.js`, `node test/w10-stt-regressions.js`; suites `w2apps,w6tabs,base,listen,stt,image,voice,stream,d1`. Streaming tests use the loopback `test/stt-fixture.js` and fake capture. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [art.js](../../art.js) — Per-profile PNG library and owner-only art/editor IPC. Generated art never enters the shared plugin library.
- [captions.js](../../captions.js) — Owner-only live sessions. All model work stays behind media-ai; captions never persist.
- [dictation.js](../../dictation.js) — macOS system dictation for the chat composer. Electron 45 accepts Menu.sendActionToFirstResponder&#40;&#39;startDictation:&#39;&#41; without throwing &#40;probed in…
- [gemini-live.js](../../gemini-live.js) — Main-only Gemini Live transport. Mint one constrained credential per socket and expose neither to a page.
- [gemini-transcription.js](../../gemini-transcription.js) — Verbatim Gemini segments. Keep ids and PCM offsets monotonic across ten-minute socket boundaries.
- [image-actions.js](../../image-actions.js) — Owner image actions and shell result card. Page bytes/answers stay bound to the exact window and document.
- [image-describe.js](../../image-describe.js) — On-demand visible image descriptions. Snapshot bytes are always cropped from page-capture&#39;s masked frame.
- [image-source.js](../../image-source.js) — Image fetches use the chosen tab&#39;s Chromium session through http.js/globalThis.fetch. Never execute SVG.
- [image-tools.js](../../image-tools.js) — Shared local image math and editor history. No DOM, network, profiles or Electron at load time.
- [listen-queue.js](../../listen-queue.js) — §197: the listen queue. /listen reads the reading list&#39;s unread articles aloud one after another, oldest first, in one tab: when the player…
- [media-ai.js](../../media-ai.js) — Main-only voice/image transport. Lanes call this API, never providers or key slots themselves &#40;§77&#41;. No Electron at load time. Raw audio/images…
- [media-config.js](../../media-config.js) — Shared settings data for voice and images; no keys, network or platform access.
- [media-gemini.js](../../media-gemini.js) — Gemini Interactions media payloads and list prices. Only media-ai owns credentials, requests and reservations.
- [media-ipc.js](../../media-ipc.js) — Owner-only media IPC and per-use private confirmation. No media authority is added to agents or MCP.
- [media-player.js](../../media-player.js) — Media controls stay in their owner&#39;s WebContents. No page metadata enters agent adapters.
- [media-state.js](../../media-state.js) — Reconciled, transient media state shared by the player and tab sleeping.
- [media-text.js](../../media-text.js) — Shared media secret boundary: owner input is refused; captured/model text is redacted.
- [meeting-notes.js](../../meeting-notes.js) — Per-profile owner notes. Audio never reaches storage. Model input remains untrusted and tool-free.
- [pages/art.css](../../pages/art.css) — Styles for art.
- [pages/art.html](../../pages/art.html) — Markup for Make art.
- [pages/art.js](../../pages/art.js) — Original pixels stay in memory; Epoch style uses the current look palette and no model call.
- [pages/audio-capture.css](../../pages/audio-capture.css) — Styles for audio capture.
- [pages/audio-capture.js](../../pages/audio-capture.js) — Shared renderer audio. Load audio-capture.css too; callers place controller.meter in their listening surface. Main&#39;s test flag is checked BEFORE…
- [pages/captions.css](../../pages/captions.css) — Styles for captions.
- [pages/captions.html](../../pages/captions.html) — Markup for Live captions.
- [pages/chat-voice-host.js](../../pages/chat-voice-host.js) — Trusted voice host. Provider credentials and transcript persistence stay in main.
- [pages/chat-voice.css](../../pages/chat-voice.css) — Engine choice shares the round voice button&#39;s action slot and disappears with it while typing.
- [pages/chat-voice.js](../../pages/chat-voice.js) — Text-only voice loop. The host owns system dictation; synthesis uses local system voices only.
- [pages/image-edit.css](../../pages/image-edit.css) — Styles for image edit.
- [pages/image-edit.html](../../pages/image-edit.html) — Markup for Image editor.
- [pages/image-edit.js](../../pages/image-edit.js) — Local canvas tools, bounded in-memory undo/redo and explicit AI edits. No file or network renderer access.
- [pages/image.css](../../pages/image.css) — Styles for image.
- [pages/media-chrome.css](../../pages/media-chrome.css) — Shared chrome for native floating media views and the media pages. No outside shadow/padding.
- [pages/media-image-settings.js](../../pages/media-image-settings.js) — Image lane owns only this registry slot; model/key controls remain in the foundation.
- [pages/media-listen-settings.js](../../pages/media-listen-settings.js) — Listen lane owns only this settings registry slot. No keys or capture in Settings.
- [pages/media-settings.css](../../pages/media-settings.css) — Voice and images: the same rows as every Settings section &#40;163&#41;.
- [pages/media-settings.js](../../pages/media-settings.js) — Foundation controls and the three lane-owned settings slots. Register callbacks receive checked settings, never keys.
- [pages/media-voice-settings.js](../../pages/media-voice-settings.js) — Voice lane rows live only in the foundation slot. Re-renders replace handlers and DOM together.
- [pages/preload-image.js](../../pages/preload-image.js) — Only the two local image pages receive these fixed owner actions. Main validates main frame/profile again.
- [pages/preload-listen.js](../../pages/preload-listen.js) — Only the registered internal captions main frame receives this bridge.
- [pages/preload-visualizer.js](../../pages/preload-visualizer.js) — Each visualizer document receives only its own fixed channels.
- [pages/realtime-client.js](../../pages/realtime-client.js) — Realtime and Live voice clients. Chat supplies the transport, devices, tool checks and history.
- [pages/transport/transcription-socket.html](../../pages/transport/transcription-socket.html) — No leading header comment &#40;html&#41;.
- [pages/transport/transcription-socket.js](../../pages/transport/transcription-socket.js) — No app bridge, preload, microphone or storage in this transport document.
- [pages/visualizer-settings-page.js](../../pages/visualizer-settings-page.js) — No leading header comment &#40;js&#41;.
- [pages/visualizer.css](../../pages/visualizer.css) — No leading header comment &#40;css&#41;.
- [pages/visualizer.html](../../pages/visualizer.html) — No leading header comment &#40;html&#41;.
- [pages/visualizer/audio.js](../../pages/visualizer/audio.js) — Live visualization analysis and deterministic screenshot input.
- [pages/visualizer/bloom.js](../../pages/visualizer/bloom.js) — Shared bloom passes preserve design-specific tone mapping and radius.
- [pages/visualizer/constellation.js](../../pages/visualizer/constellation.js) — Constellation — a deep 3D starfield &#40;WebGL2&#41; with depth of field &#40;sharp near, bokeh far&#41;, a domain-warped nebula, hat twinkle, beat-drawn…
- [pages/visualizer/gl.js](../../pages/visualizer/gl.js) — EpochViz Shared WebGL2 Engine &#40;engine/gl.js&#41; ============================================================================ Maintains a SINGLE…
- [pages/visualizer/glyph-rain.js](../../pages/visualizer/glyph-rain.js) — Glyph rain — cinematic runic rain in 3D &#40;WebGL2&#41;. Columns of original angular runes recede into depth with white-hot heads and fading tails;…
- [pages/visualizer/host.js](../../pages/visualizer/host.js) — EpochViz Host &#38; Design Contract &#40;engine/host.js&#41; ============================================================================ This file defines…
- [pages/visualizer/ink.js](../../pages/visualizer/ink.js) — Ink — a GPU stable-fluids simulation &#40;advection, divergence, Jacobi pressure, vorticity confinement, buoyancy&#41; carrying three dyes: pale smoke, a…
- [pages/visualizer/kaleidoscope.js](../../pages/visualizer/kaleidoscope.js) — No leading header comment &#40;js&#41;.
- [pages/visualizer/liquid-metal.js](../../pages/visualizer/liquid-metal.js) — Liquid metal — raymarched chrome metaballs in a procedural studio. Smooth-min SDF spheres, studio-environment reflections &#40;softbox, strips,…
- [pages/visualizer/listener.html](../../pages/visualizer/listener.html) — No leading header comment &#40;html&#41;.
- [pages/visualizer/listener.js](../../pages/visualizer/listener.js) — Analyse on the silent sink. Only captured tab audio gets a playback element.
- [pages/visualizer/lyric-a.js](../../pages/visualizer/lyric-a.js) — Lyric material for Orbit, Constellation and Tunnel &#40;§285&#41;: each line is rasterised once into a texture &#40;R crisp letters, G word id, B soft glow&#41;…
- [pages/visualizer/lyric-b.js](../../pages/visualizer/lyric-b.js) — Lyric line state shared by Ink, Topography and Kaleidoscope &#40;§285&#41;: which line shows, which words were just sung &#40;lyric timer&#41;, the chorus hook…
- [pages/visualizer/lyric-c.js](../../pages/visualizer/lyric-c.js) — Shared lyric reading for Vinyl and Liquid metal &#40;§285&#41;: the current synced line, which words were just sung &#40;on the common lyric timer clock&#41;, the…
- [pages/visualizer/lyric-fixture.js](../../pages/visualizer/lyric-fixture.js) — Invented synced lyrics for fixed-clock screenshots &#40;&#96;?shots=1&#38;lyrics=fixture&#96;&#41;: the state a design reads from ctx.lyrics at a given second, shaped…
- [pages/visualizer/lyric-sheet.js](../../pages/visualizer/lyric-sheet.js) — The full-window reader. Text and recording choices are fetched once on open. The audio frames carry only the playing line and clock, never a…
- [pages/visualizer/lyric-timer.js](../../pages/visualizer/lyric-timer.js) — Pure word-timing alignment for line-only synced lyrics &#40;classic script + Node module&#41;.
- [pages/visualizer/orbit.js](../../pages/visualizer/orbit.js) — Orbit — a 3D Keplerian particle galaxy &#40;WebGL2&#41;. Rings orbit at differential &#40;Kepler&#41; speeds under a slowly orbiting tilted camera. Bass breathes…
- [pages/visualizer/paradox-act2.js](../../pages/visualizer/paradox-act2.js) — Paradox II · Cosmic light and glass One rotating object in a distance field. The three lobes of the trefoil are the axes of the blown glass.…
- [pages/visualizer/paradox-act3.js](../../pages/visualizer/paradox-act3.js) — Paradox III — a living sketchbook: ink, graphite pencil, and watercolour on pale cotton paper. Six impossible architectural spreads &#40;Penrose…
- [pages/visualizer/paradox-act4.js](../../pages/visualizer/paradox-act4.js) — Paradox IV — Impossible clockwork. Macro horology photography, with a gimballed movement and a jeweled escapement.
- [pages/visualizer/paradox-act5.js](../../pages/visualizer/paradox-act5.js) — Paradox V — Fractal Cathedral. All the stone and glass is implicit geometry. The water is the threshold of a second, inverted copy of the building.
- [pages/visualizer/paradox-act6.js](../../pages/visualizer/paradox-act6.js) — Paradox VI — Shadow play. One paper sculpture, three incompatible projections.
- [pages/visualizer/paradox-act7.js](../../pages/visualizer/paradox-act7.js) — Paradox VII — Pop-up book. A cut-paper city driven by its spread.
- [pages/visualizer/paradox-act8.js](../../pages/visualizer/paradox-act8.js) — Perspective plotter on an embossed cotton sheet.
- [pages/visualizer/paradox-join.js](../../pages/visualizer/paradox-join.js) — Paradox — one continuous eight-act journey &#40;Act I: Impossible Architecture, Act II: Cosmic Light &#38; Glass, Act III: Living Sketchbook, Act IV:…
- [pages/visualizer/paradox-lyrics.js](../../pages/visualizer/paradox-lyrics.js) — Paradox lyric materials share the line atlas and timing with Ink. The projection and lighting below belong to each act. Coordinates use viewport…
- [pages/visualizer/paradox.js](../../pages/visualizer/paradox.js) — Paradox — one continuous shot through impossible architecture. Flat tiles fold into stairs that loop back on themselves, cubes line up into a…
- [pages/visualizer/screen.js](../../pages/visualizer/screen.js) — Full-window presentation. Fixed-clock simulation is enabled by the screenshot harness.
- [pages/visualizer/topography.js](../../pages/visualizer/topography.js) — No leading header comment &#40;js&#41;.
- [pages/visualizer/tunnel.js](../../pages/visualizer/tunnel.js) — Tunnel — a raymarched neon tunnel on a curving path. Cross-section is a hexagon, circle, square or twisted prism. Travel speed is locked to bpm,…
- [pages/visualizer/vinyl.js](../../pages/visualizer/vinyl.js) — No leading header comment &#40;js&#41;.
- [pip.js](../../pip.js) — Picture in picture: the bar&#39;s PiP button, /pip, the video context-menu entry and auto picture in picture on a tab switch.
- [print.js](../../print.js) — Print, Save as PDF, the built-in PDF viewer flag and the macOS spellchecker in web forms &#40;with its context-menu entries&#41;.
- [read-aloud-page.js](../../read-aloud-page.js) — Isolated world 1009, beside Reader&#39;s closed root. No website bridge, attributes, control values or HTML sinks.
- [read-aloud.js](../../read-aloud.js) — Owner-only read-aloud extraction and player lifetime. Text stays in memory; the website never receives media IPC.
- [realtime-speech.js](../../realtime-speech.js) — Main-only, one tool-free Realtime response per reading chunk. No microphone or conversation history.
- [shell/captions.css](../../shell/captions.css) — Native plates fill their views; the options popover is a separate tight view, never transparent padding.
- [shell/captions.js](../../shell/captions.js) — Trusted native captions overlay. No page JS, HTML or audio reaches a model from this renderer.
- [shell/handsfree.css](../../shell/handsfree.css) — Reuses the voice-pill floating palette and button shape in its own compact window view.
- [shell/handsfree.html](../../shell/handsfree.html) — Markup for the floating hands-free control.
- [shell/handsfree.js](../../shell/handsfree.js) — Compact hands-free floating control. Only trusted clicks send Yes, No or End back to main.
- [shell/listen.js](../../shell/listen.js) — Chosen-tab recording indicators and owner entry points. This script lives only in Epoch&#39;s shell.
- [shell/preload-handsfree.js](../../shell/preload-handsfree.js) — Only this small floating hands-free control receives state and confirmation actions for its own window.
- [shell/preload-read-player.js](../../shell/preload-read-player.js) — Only this small trusted player can read the session text and highlight it. No browser, keys or model endpoints.
- [shell/read-player.css](../../shell/read-player.css) — Styles for read player.
- [shell/read-player.html](../../shell/read-player.html) — Markup for Read aloud.
- [shell/read-player.js](../../shell/read-player.js) — Playback belongs to a trusted Epoch document, never to the website. Nothing persists beyond this view.
- [shell/voice-pill.css](../../shell/voice-pill.css) — Styles for voice pill.
- [shell/voice-pill.js](../../shell/voice-pill.js) — The owner sees every understood utterance before a command runs; a close plan needs a real button press.
- [shell/wave5-image.css](../../shell/wave5-image.css) — imagePopover&#123;position:fixed;z-index:32;width:360px;max-width:calc&#40;100vw - 24px&#41;;max-height:calc&#40;100vh -…
- [shell/wave5-image.js](../../shell/wave5-image.js) — Shell-only result card; page/model strings are text nodes and every action carries the main-owned token.
- [site-captions.js](../../site-captions.js) — Site-owned text tracks only. No audio, speech recognition, model call or page bridge.
- [streaming.js](../../streaming.js) — Streaming &#40;ARCHITECTURE.md 30, 425&#41;: component updates are disabled. Every web session presents Google Chrome&#39;s User-Agent Client Hints.
- [tab-audio-page.js](../../tab-audio-page.js) — Runs only in Epoch&#39;s dedicated isolated world. There is no main-world bridge or page IPC.
- [tab-audio.js](../../tab-audio.js) — Chosen-tab audio lifetime and isolated-world polling. No preload, page messages, disk or model calls.
- [transcription-socket.js](../../transcription-socket.js) — Chromium WebSocket transport: follows macOS proxy/VPN settings like §55 HTTP and Realtime WebRTC. A disposable, sandboxed transport document…
- [transcription.js](../../transcription.js) — Transcription-only Realtime protocol. No capture, credentials, files or automatic reconnect.
- [visualizer-lrc.js](../../visualizer-lrc.js) — Parse and rank lyrics, track playback clock and query LRCLIB from the main process.
- [visualizer-lyrics.js](../../visualizer-lyrics.js) — Main owns clip authorization, the credential, network and accounting.
- [visualizer-settings.js](../../visualizer-settings.js) — The profile&#39;s visualizer choices &#40;settings key &#96;visualizer&#96;&#41;: look, automatic placements and per-design options. bar/home/mini: null follows the…
- [visualizer-songid.js](../../visualizer-songid.js) — Identify a song using only its transient media-session metadata.
- [visualizer.js](../../visualizer.js) — The window owns its presentation. Capture belongs to the current source and subscription.
- [voice-command.js](../../voice-command.js) — Speech routing is deterministic. Only owner surfaces can prepare/execute a plan; models cannot confirm one.
- [voice-live.js](../../voice-live.js) — Main-only Live WebRTC negotiation and duration billing. Never forward provider JSON to chat.
- [voice-realtime.js](../../voice-realtime.js) — Chat-only Realtime authority. Call ids, tools, transcript ids and budgets are bound to one main-frame renderer.
<!-- generated:files:end -->
