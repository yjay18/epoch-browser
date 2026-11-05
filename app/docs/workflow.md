# Workflow

Read the [root contract](../../AGENTS.md) and [area router](index.md) first.
This page owns execution depth, acceptance evidence, review and documentation maintenance.

## Choose depth automatically

Use light / Token Saver depth for a narrow, reversible change in familiar code.
Read the affected area, exact callers/tests and nearest working pattern.
Implement one small vertical slice and run its focused checks plus the required Node gate.
Use compact self-review and report the evidence and any native limitation.

Use full / Full Assurance depth for security, profiles, data, IPC, installation or cross-cutting work.
Trace affected consumers, permissions, persistence, failures and recovery before editing.
Read every affected area’s current rules and the specific decisions that constrain it.
Cover the changed boundaries with targeted and broader checks.
Depth changes breadth, never the safety contract or honesty of evidence.

Escalate automatically if light work reveals a sensitive or cross-cutting boundary.
Do not ask the owner to choose the mode or approve reversible implementation steps.
Ask only for a material missing decision or an external action requiring authority.
An existing task authorization remains valid; do not repeat approval requests.

## Define acceptance before implementation

State the observable behavior and the smallest useful change that delivers it.
Identify actors, trusted entry points, data read/written and external side effects.
Include failure/recovery behavior and compatibility constraints.
For full depth, map each acceptance claim to specific proof before editing.
For light depth, a short checklist of behavior and checks is sufficient.
Keep a scope ledger: requested work, necessary support and unrelated discoveries.
Keep unrelated fixes outside the change unless the owner includes them.

## Implement and investigate

Inspect branch/diff state; preserve owner work and local changes.
Change one coherent slice through its real caller and consumer.
Prefer existing modules, native APIs and Node’s standard library.
Avoid new abstractions or dependencies unless the task actually requires them.
For a failure, reproduce it, trace the boundary and state a concrete hypothesis.
Compare with a working pattern, fix the shared cause and add proportional coverage.
Never weaken a test or policy to make a failing run green.

## Evidence and review

Use [testing.md](testing.md) for the canonical commands and area suites.
Separate Node checks, hidden Electron checks, screenshots and interactive verification.
A screenshot proves appearance; it does not prove an interaction completed.
A source build does not prove signing, installation, reopen or owner-visible behavior.
When native execution is unavailable or forbidden, report that evidence as unverified.
Review a stable diff against acceptance, repository rules, security/privacy and complexity.
Review both changed code and the connected boundaries it relies on.
Apply focused fixes serially and rerun checks affected by those fixes.
Independent review can help full-depth work when delegation is authorized and available.
Avoid overlapping edits and native tests against a moving worktree.

## Maintain durable knowledge

Each fact has one canonical owner; the router names it.
When an area changes, review its responsibility, entry points, consumers and invariants.
Update current rules and verification guidance only where their truth changed.
Append a new numbered decision to ARCHITECTURE for a new design choice.
Never renumber or rewrite historical sections, including the two legacy 75 headings.
Look up the highest used section number and choose the next free one.
Add its short summary, areas and explicit amends/overrides edges to catalog.json.
Record scoped overrides; an amendment does not erase unrelated earlier rules.
Update the area’s current-rule text to resolve competing historical claims.
Classify each new source file in exactly one catalog area’s files array.
Keep vendor/generated/fixture exclusions explicit and justified in the catalog.
Update product guidance only when user-visible behavior changes.
Link new docs from the router or a reachable owner page.
Run `npm run docs:generate` from app, then `npm run check`.
Generation refreshes history/header summaries; headerless files use catalog fileSummaries.
The drift check reads and compares in memory; it never silently repairs stale docs.

## Finish honestly

Report changed behavior, checks observed and remaining uncertainty.
Use an explicit exit state: verified, complete with unverified evidence, blocked or paused.
Do not equate an unfinished feature with a completed plan or draft.
Follow root commit/push/install rules and the release runbook when shipping is authorized.
