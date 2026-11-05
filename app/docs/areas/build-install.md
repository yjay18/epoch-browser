# build-install

Owns package/build/release tooling, local MCP transport and repository docs generation.

## Entry points

`package.json`, `build/after-pack.js`, `bin/release.js`, `bin/dot-mcp.js`, `mcp-server.js`, `bin/generate-docs.js`.

## Dependencies and consumers

Consumes bundled shell/pages/runtime and protected road assets read-only; MCP dispatches ghost tools through approved profile tokens. Docs tooling reads repository source, docs, instruction rules and catalog metadata. The pre-commit hook exports the Git index into a disposable checkout and runs the staged generator’s read-only check there, without dependencies or working-tree content.

## Invariants and impact

Preserve fuses, VMP-before-signing, notarization and Team ID/update gates. MCP names never substitute for authentication. Node docs commands must never import Electron or read user data. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§16 and §17 define outside-agent approval, token/profile binding and takeover. §30 sets the castLabs build path; §48 covers signing/passkeys, §52 release/update verification. Follow [the release runbook](../../build/RELEASING.md) for shipping; root AGENTS.md owns installation and push policy.

§126 owns documentation validation: every hard root rule is listed in the checker, decision keys are unique except the two named legacy 75 headings, and full subsection identifiers must exist outside code fences. Source symlinks outside explicit scan exclusions fail closed. Repository-local Node commands and npm scripts must resolve; absolute installation examples are outside that inventory.

## Verification

`node build/after-pack.js`, `node bin/dot-mcp.js --selftest`, `node mcp-server.js`, `npm run check:docs`; suites `mcp,packaged,phaseF`. Never launch the packaged app in a test. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [agents-registry.js](../../agents-registry.js) — Outside-agent registry: each MCP agent (Claude Code, other AIs, plugins) is APPROVED once in Dot and gets a per-agent token. Approvals + token…
- [bin/dot-mcp.js](../../bin/dot-mcp.js) — Dot MCP bridge: a tiny stdio <-> Unix-socket relay that an outside agent (Claude Code, etc.) launches. It finds the running Dot via the discovery…
- [bin/generate-docs.js](../../bin/generate-docs.js) — Deterministic documentation projections; validation and tests use the same in-memory snapshot.
- [bin/mcp-tools.js](../../bin/mcp-tools.js) — The MCP surface Dot offers outside agents: tool list, instructions, protocol versions. Shared by mcp-server.js (Dot) and bin/dot-mcp.js (the…
- [bin/release.js](../../bin/release.js) — Owner-run only: build (afterPack fuses + VMP), Apple sign + notarize, verify, manifest, private GitHub upload.
- [build/after-pack.js](../../build/after-pack.js) — electron-builder afterPack (ARCHITECTURE.md 30): the Electron fuses (every platform), then on macOS castLabs EVS's production VMP signature, both…
- [build/entitlements.mac.plist](../../build/entitlements.mac.plist) — Hardened-runtime entitlements used for application signing.
- [build/make-icon.js](../../build/make-icon.js) — Makes the app icon: electron build/make-icon.js -> build/icon.iconset/*.png -> build/icon.icns (macOS iconutil). A hidden offscreen page draws…
- [mcp-server.js](../../mcp-server.js) — Local MCP endpoint inside Dot: a Unix-domain socket that the stdio bridge (bin/dot-mcp.js) connects to. Dot speaks MCP here (initialize, ping,…
- [package.json](../../package.json) — Pinned dependencies, Node gates, development scripts and Mac packaging configuration.
<!-- generated:files:end -->
