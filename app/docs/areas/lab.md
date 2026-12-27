# lab

Owns profile workspaces, sandboxed jobs, process cleanup and retained-workspace removal.

## Entry points

`lab.js`, `lab-workspace.js`, `lab-command.js`, `lab-processes.js`, `lab-cleanup.js`, `lab-runtime/runner.js`.

## Dependencies and consumers

Consumes skill schemas, profile paths and spending limits; chat and computed widgets use bounded jobs. Pages expose owner workspace controls.

## Invariants and impact

No unsandboxed fallback. Scrub environment and bound output/time/memory. Stage command writes privately; validate before adoption. Preserve existing workspace files on failure or owner races. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. Replace a workspace file through `write`, beside the workspace and then in one step. `commit` takes the snapshot the job started from and refuses files changed since. It writes every new file beside the workspace, saves its plan, and from then on `settle` only finishes the job, also after a failure or a crash. Call `folder` before each use, so that an unfinished job is done first. Only commands use `whole`.

§448. Create file refuses a name that exists, whatever its case.

§283 disables Lab execution and workspace controls on Windows.

§21 establishes JS workers, bundled Python/Wasm and sandbox-exec commands; JS is V8, not a Wasm JS interpreter. §106 owns retention and direct-child removal, with saved computed-widget and routine references protecting workspaces. Sandbox policy is not a kernel process container.

§175: a code job's files apply all or nothing (`lab-workspace.commit`), and a Python job's deletions persist.

§336: Workspace paths stop at eight segments (the depth the listing and quotas see); the sandbox's local-address check strips trailing dots and fails closed on unusual `::ffff:` forms; exports use the atomic, symlink-refusing writer.

## Verification

`node test/pass5c.js`, `node test/w7-labclean.js`; suites `pass5c,labclean`. Native sandbox probes require separate authorized macOS execution; see testing.md. See [test selection](../testing.md).

§154 words the task approval as access to services on this Mac (bar label `This Mac`); the limits below are unchanged.

## Security limits

JavaScript/Python web requests use the local-address and DNS checks in `lab-sandbox.allowURL`; local endpoints require separate task approval. Raw commands instead use SBPL outbound IP rules: `*:*` is allowed and only localhost is denied until local-network approval. LAN and link-local destinations remain reachable without that approval; this is not a complete local-network firewall. Unix sockets are denied except the exact system DNS socket. The sandbox imports system policy and permits installed tools; process census and cleanup are best effort, not a kernel process container. See §21 for the command, resource and native-probe limitations.

## Files

<!-- generated:files:start -->
- [lab-cleanup.js](../../lab-cleanup.js) — Workspace retention is independent of Lab&#39;s per-run scratch and process cleanup.
- [lab-code.js](../../lab-code.js) — A disposable, no-preload renderer. Only local runtime bytes and a bounded workspace snapshot cross the boundary.
- [lab-command.js](../../lab-command.js) — Commands never share a writable directory with the privileged file bridge. Seal their namespace before copying out.
- [lab-processes.js](../../lab-processes.js) — A command keeps its lease until repeated sweeps find no live processes from the job. Process environments and cwd records stay here; neither is…
- [lab-runtime/provenance.json](../../lab-runtime/provenance.json) — Bundled Python runtime version, source and integrity provenance.
- [lab-runtime/runner.html](../../lab-runtime/runner.html) — Markup for Lab runtime.
- [lab-runtime/runner.js](../../lab-runtime/runner.js) — Creates a worker for each Lab payload and terminates it on completion/error.
- [lab-runtime/worker.js](../../lab-runtime/worker.js) — No Node, IPC, preload or disk access. The only persisted files are checked again by main.
- [lab-sandbox.js](../../lab-sandbox.js) — Fail closed: there is no unsandboxed command fallback.
- [lab-sanitize.js](../../lab-sanitize.js) — Workspace data is untrusted. Credentials and payment details never become model context or job logs.
- [lab-workspace.js](../../lab-workspace.js) — Bounded profile workspace paths, files, writes and filesystem validation.
- [lab.js](../../lab.js) — Profile/task-scoped lab authority. Renderers cannot supply a profile or export destination.
- [pages/lab-cleanup-settings.css](../../pages/lab-cleanup-settings.css) — Styles for lab cleanup settings.
- [pages/lab-cleanup-settings.js](../../pages/lab-cleanup-settings.js) — The settings bridge is the only renderer allowed to list or remove workspaces.
- [pages/lab.css](../../pages/lab.css) — Styles for lab.
- [pages/lab.html](../../pages/lab.html) — Markup for Lab.
- [pages/lab.js](../../pages/lab.js) — Workspace file browser, editor, jobs and owner controls.
- [pages/preload-lab.js](../../pages/preload-lab.js) — Exact-page bridge for workspace file operations and Lab job controls.
<!-- generated:files:end -->
