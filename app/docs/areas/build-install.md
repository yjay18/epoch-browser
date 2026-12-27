# build-install

Owns package/build/release tooling, local MCP transport and repository docs generation.

## Entry points

`package.json`, `build/after-pack.js`, `bin/release.js`, `bin/epoch-mcp.js`, `mcp-server.js`, `bin/generate-docs.js`.

## Dependencies and consumers

Consumes bundled shell/pages/runtime and protected road assets read-only; MCP dispatches ghost tools through approved profile tokens. Docs tooling reads repository source, docs, instruction rules and catalog metadata. The pre-commit hook exports the Git index into a disposable checkout and runs the staged generator’s read-only check there, without dependencies or working-tree content.

## Invariants and impact

Preserve fuses, notarization and Team ID/update gates. MCP names never substitute for authentication. Node docs commands must never import Electron or read user data. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. On Windows check `winRoom` after the download and before the installer starts. `setAppUserModelId` must match the app id in `package.json`, or Windows shows no notices. Compare times with `Math.abs`: a last check can lie in the future.

§455. After publishing, `test/real-feed.js` reads the live release with Epoch’s own network code. A copy of 0.2.0 cannot see updates and needs one download by hand.

§454. An update renames whole apps and never touches the inside of one: macOS refuses a script that runs after Epoch has quit. Every set-aside name starts with a dot, or the Dock follows the old version. The same goes for a hand install.

§449. The update manifest keeps a two-minute limit and the app download an hour. An owner reads one plain line; the cause goes to the update history and the release tool. The Windows uninstaller also removes electron-builder’s leftover installer copy.

§443. `release-config.js` accepts `https://github.com/yjay18/epoch-browser/releases/latest/download/` alongside Vercel Blob and the test-only loopback rule; `channelFeed` derives `https://github.com/yjay18/epoch-browser/releases/download/early/` for early builds. `bin/release.js` adds `--github` (with optional `--early`, `--no-build`, `--verify-only`, `--notes`) targeting both Mac `arm64` and Windows `x64` from one clean `main` revision, verifying both builds (preserving optional VMP per §425), checking the remote `v<version>` or `early` tag and creating a five-file draft (`Epoch-Browser-<version>-arm64.dmg`, `Epoch-Browser-<version>-arm64.zip`, `Epoch-Browser-<version>-x64-setup.exe`, `epoch-update-arm64.json`, `epoch-update-win-x64.json`) whose names, sizes and SHA-256 digests are re-checked against GitHub before stopping. `--github --verify-only --no-build` performs no network or `gh` calls. There is no publish, overwrite, tag-move, cleanup or `--bridge` option (Dot 0.1.4's updater accepts only Dot-named files). The legacy Vercel Blob publication path (`--feed`, `--win`, `promote`) remains unchanged for Blob-configured builds; `promote` refuses GitHub configs. `package.json` version is `0.2.0` (plain numbers for installers, manifests and feedback); `pages/ui-copy.js` owns the `alpha` display label. Network hosts for GitHub updates: `github.com` and `release-assets.githubusercontent.com`. See [release runbook](../../build/RELEASING.md) and `node test/github-feed.js`.

§427. Render the bundled Aperture E at each icon size with its 124-unit plate centred on the 824/1024 grid. The Windows icon still crops the transparent margin.

§426. Package Epoch Browser as `com.yuuv.epochbrowser`. Development runs use `epoch-browser`. Unpack the `epoch` MCP connector and its tools together, discover the packaged data folder first, and keep tokens under `~/.config/epoch/mcp`. The external repository and developer settings retain their existing names.

§425. Only `EPOCH_VMP=1` opts into VMP signing. Preserve platform signing and notarisation checks. Release and updates require no VMP marker.

§420. The MCP tool list adds ghost_hover, ghost_press, ghost_scroll and ghost_wait; ghost_click also takes x, y. ghost_wait stays under 50 seconds a call for client time-outs. The server instructions carry the Google Flow recipe; keep it short, because every client puts it in its prompt. §422: ghost_click takes `real` for controls that ignore synthetic clicks; the recipe uses it for Start generation.

§378. Distribution stamps clean Git commits in package.json via extraMetadata.epochRevision. Both release paths compare the compiled version and full commit with the checkout before signing. Test with node test/release.js.

§377. Windows releases use build/verify-windows.js to compare the x64 app inside the final NSIS installer with win-unpacked before either early or regular signing, even on --no-build. Use the fake test/release.js runners to exercise the refusal paths.

§375. Use the launch guard to accept a healthy second window if the first closes. The feed and launch fixtures cover refused writes, invalid staging, rechecking and one restart offer. Native upgrade and rollback on a signed app remain separate release checks.

Windows taskbar icon sizes use the full plate cropped from the macOS icon artwork.

§283 adds the unsigned Windows x64 NSIS build via `npm run dist -- --win`. See the release runbook.

§267 protects the ZIP and companion DMG referenced by either live channel from replacement. Every release checks the bundle version and the baked feed and update key against the release inputs. Promote checks an independently signed DMG digest before writing the site payload.

§§247–248 and §251 retire GitHub release uploads and make `npm run release` (`bin/release.js`) feed-only. `release-config.js` validates `updateFeed`, `feedbackURL`, `feedbackKey` and `updateKey` (Ed25519 base64 SPKI DER). `build/after-pack.js` reads `EPOCH_RELEASE_LOCAL` or `build/release.local.json` and writes `epoch-release.json` to the platform resources folder before the darwin-only early return. `npm run release -- --feed [--early] [--no-build] [--replace] [--arch arm64|x64] --notes "<text ≤500>"` enforces a clean `main` tree, newer version than live feed, no existing zip overwrite unless `--replace` (printing a 60 s CDN cache warning), all four owner config fields before build and in the built bundle before upload, `--no-build` verification of existing `dist` artifacts, Ed25519 manifest signing (`EPOCH_UPDATE_SIGNING_KEY`), Vercel Blob uploads with `--cache-control-max-age 60` (`VERCEL_BIN`, `BLOB_READ_WRITE_TOKEN` in env only) ordered as zip, DMG, site-vault `payload.json` update + sealing in `EPOCH_SITE_DIR` (`SEAL_STARS` and absolute `SEAL_PAYLOAD` in env only, `git diff --stat`, `y/N` commit/push; answering `N` or failing before the manifest aborts without uploading the manifest and prints the exact `--no-build` resume command), manifest last, download-size/free-plan printout, and 3-minute live manifest polling. `bin/release.js` also provides `keygen <privateKeyPath>` (`0600`, no overwrite, public key only) and `promote <version>` (verifies newer than live regular manifest and runs the site vault/seal/push step for the promoted DMG before uploading the regular manifest). §243 forwards target flags and notarises/staples/validates current-run versioned DMGs after the builder. See [release runbook](../../build/RELEASING.md) and Node `node test/release.js`.

§234 adds browser-wide AI features. Shared changes reach trusted views live; model calls refuse before network/spend and AI controls hide while off. Saved content stays. Node check: `node test/aioff.js`; hidden suite `aioff`; captures `passAiOff`.

§16 and §17 define outside-agent approval, token/profile binding and takeover. §30 records the historical castLabs build path; §48 covers signing/passkeys, §52 release/update verification. Follow [the release runbook](../../build/RELEASING.md) for shipping; root AGENTS.md owns installation and push policy.

§129 owns documentation validation: every hard root rule is listed in the checker, decision keys are unique except the two named legacy 75 headings, and full subsection identifiers must exist outside code fences. Source symlinks outside explicit scan exclusions fail closed. Repository-local Node commands and npm scripts must resolve; absolute installation examples are outside that inventory.

§130 requires regular root instruction files, normalizes text line endings before validation and enforces LF for docs/instructions through root attributes. Copied file summaries render as escaped plain text. Link extraction and reachability ignore fenced and inline code. Every Markdown file under plugin-starters is covered automatically and needs exactly one area owner.

§154: the outside-agent approval card states that the program uses the owner's signed-in session; that default is unchanged.

§177: `generate-docs` refuses a design-log section numbered 170 or higher placed before a lower number; append new sections at the end.

§208: an update keeps the previous app and swaps back if the new one has not started within 120 seconds (`updates.SWAP`).
§210: `npm run dist` notarises when the `dot-notary` Keychain profile exists (`build/dist.js`); a maintainer stores it once with `xcrun notarytool store-credentials`.
§282: Intel Macs get their own build. `npm run dist -- --x64` packages an Intel Electron of the same version (`build/electron-dist.js`, fetched once into `~/Library/Caches/epoch-electron` with legacy `dot-electron` fallback, checksum-checked); each CPU flag is its own `electron-builder` run. Hidden checks run on it under Rosetta through `ELECTRON_OVERRIDE_DIST_PATH`.

The runtime is upstream Electron 45.8.2 (Chromium 156.0.8078.159) with Widevine off (§425). `build/electron-dist.js` fetches upstream Intel Mac and Windows runtimes. `package.json` `chromeStable` must follow each engine bump. A checkout that moves across an engine change needs `npm ci`.

## Verification

`node build/after-pack.js`, `node bin/epoch-mcp.js --selftest`, `node mcp-server.js`, `npm run check:docs`; suites `mcp,packaged,phaseF`. Never launch the packaged app in a test. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [agents-registry.js](../../agents-registry.js) — Outside-agent registry: each MCP agent &#40;Claude Code, other AIs, plugins&#41; is APPROVED once in Epoch and gets a per-agent token. Approvals + token…
- [bin/build-bangs.js](../../bin/build-bangs.js) — Build the bundled Kagi fallback; input is an explicitly supplied upstream JSON file.
- [bin/epoch-mcp.js](../../bin/epoch-mcp.js) — Epoch MCP bridge: a tiny stdio &#60;-&#62; Unix-socket relay that an outside agent &#40;Claude Code, etc.&#41; launches. It finds the running Epoch via the…
- [bin/generate-docs.js](../../bin/generate-docs.js) — Deterministic documentation projections; validation and tests use the same in-memory snapshot.
- [bin/mcp-tools.js](../../bin/mcp-tools.js) — The MCP surface Epoch offers outside agents: tool list, instructions, protocol versions. Shared by mcp-server.js &#40;Epoch&#41; and bin/epoch-mcp.js &#40;the…
- [bin/release.js](../../bin/release.js) — Verify Mac and Windows releases, prepare GitHub drafts and maintain the legacy Blob feed with its optional download-site update.
- [build/after-pack.js](../../build/after-pack.js) — electron-builder afterPack &#40;ARCHITECTURE.md 30&#41;: the Electron fuses &#40;every platform&#41;, then optionally on macOS castLabs EVS&#39;s production VMP…
- [build/after-sign.js](../../build/after-sign.js) — Windows VMP signatures must cover the final executable.
- [build/dist.js](../../build/dist.js) — Build Epoch Browser.app and the DMG. Notarises when a Keychain profile exists &#40;APPLE&#95;KEYCHAIN&#95;PROFILE or &#34;dot-notary&#34;&#41;; otherwise leaves a signed…
- [build/electron-dist.js](../../build/electron-dist.js) — Select the upstream Electron runtime for a build or hidden test &#40;ARCHITECTURE.md 282&#41;. Use the installed runtime for the matching Mac…
- [build/entitlements.mac.plist](../../build/entitlements.mac.plist) — Hardened-runtime entitlements used for application signing.
- [build/installer.nsh](../../build/installer.nsh) — No leading header comment &#40;nsh&#41;.
- [build/make-icon.js](../../build/make-icon.js) — Makes the app icon: &#96;electron build/make-icon.js&#96; -&#62; build/icon.iconset/&#42;.png -&#62; build/icon.icns &#40;macOS iconutil&#41;. Draw the bundled Aperture E at…
- [build/release.local.example.json](../../build/release.local.example.json) — No leading header comment &#40;json&#41;.
- [build/verify-windows.js](../../build/verify-windows.js) — Release-only. Inspect the NSIS archive as data, without launching or installing it.
- [mcp-server.js](../../mcp-server.js) — Local MCP endpoint inside Epoch: a Unix-domain socket that the stdio bridge &#40;bin/epoch-mcp.js&#41; connects to. Epoch speaks MCP here &#40;initialize,…
- [package.json](../../package.json) — Pinned dependencies, Node gates, development scripts and Mac packaging configuration.
- [release-config.js](../../release-config.js) — Build-time public update feed, signing key and feedback configuration &#40;ARCHITECTURE.md §244, §245, §248&#41;.
<!-- generated:files:end -->
