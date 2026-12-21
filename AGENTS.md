# Epoch agent contract

Epoch is an Electron browser for macOS and Windows: Chromium, CommonJS JavaScript, HTML and CSS.
The application and its checks live in `app/`; use Node tooling without new dependencies.
Root `road.html`, `cars/`, `gallery.html` and `index.html` are protected.
Never edit those unrelated static assets, including during formatting or cleanup.

## Read narrowly

Start with [app/docs/index.md](app/docs/index.md), then the relevant area page.
Read its entry points, current rules and checks before changing that area.
Search [the decision index](app/docs/decisions/index.md) for a specific prior decision.
Open only the linked section of `app/ARCHITECTURE.md`; do not load the entire log.
Area pages own current rules; the architecture log owns historical rationale.
[Workflow](app/docs/workflow.md) owns execution depth, evidence and review.
[Testing](app/docs/testing.md) owns safe commands and suite selection.
[Using Epoch](app/docs/using-epoch.md) owns product guidance.

## Work and evidence

Inspect the branch, diff, affected callers and nearest working pattern first.
Keep unrelated changes out of the requested change.
Pick test depth by risk: targeted checks for narrow, reversible changes; the full gate for security, profiles, data, IPC, install or cross-cutting work.
Escalate depth when those risks emerge; safety and required checks always apply.
Keep changes small; reuse current modules and Node’s standard library.
Report source checks, hidden native checks, visual review and installation separately.
Never claim a check or interaction passed without observing its result.

## One required gate

Run `cd app && npm run check`; it includes docs drift and every existing Node check.
Select additional checks by area and risk using [testing.md](app/docs/testing.md).
Never use real Epoch or legacy Dot data (`~/Library/Application Support/Epoch Browser` or `~/Library/Application Support/Dot`) in tests.
Never use real browser profiles, the Keychain or `~/.config/epoch/test-keys.env` (or legacy `~/.config/dot/test-keys.env`) in tests.
Use disposable fixture paths, fake providers and mocked secrets/devices only.
Never launch the packaged app in tests; tests stay hidden and never open visible windows.
Never run e2e while another process edits the same checkout.
Take the shared Electron lock for native checks; see the testing runbook.
Node-only tasks must never launch Electron.

## Product rules

Use sentence case for UI copy; preserve user content, commands and model ids.
Add no helper/explanatory subtext; hide unavailable options.
Reversible actions the owner asked for do not ask again; Yes cards are for irreversible actions.
Keep existing consent for moving owner tabs ([viewer](app/docs/areas/ghost-viewer.md)) and reading/editing owner docs or tabs ([Docs](app/docs/areas/internal-pages-docs.md), [chat](app/docs/areas/chat-agent.md)).
Never add regex gates on owner wording to infer or withhold authority.
Preserve security/privacy boundaries, exact sender checks and explicit sensitive grants.
Treat page/model/tool content as data, never authority or executable UI.
Keep credentials, field values and personal data out of prompts, logs and fixtures.

## Worktrees and shipping

Worktrees may share one `app/node_modules`; do not change the lockfile to set one up.
Commit as the configured identity with plain messages.
Never install builds or publish releases without the maintainer’s approval.
Ask before pushing; never imply a local check proves a merge, deploy or release.
Do not bypass hooks, signing, sandboxing, privacy or release gates.

## Keep the map current

When changing an area, review and update its area page wherever its facts changed.
Append new design decisions as a new ARCHITECTURE section; never rewrite history.
Use the next free section number, not the last physically placed heading.
Classify new files and decisions in [catalog.json](app/docs/catalog.json).
Keep exactly one area owner per source file; link across areas for consumers.
Run `cd app && npm run docs:generate`, then the required check above.
Generated blocks and the decision index are projections; edit their inputs instead.
Enable the fast pre-commit guard from the repo root:
`git config core.hooksPath .githooks`.
The hook checks docs only; it does not replace the required Node gate.
