# Epoch documentation

Read the root [agent contract](../../AGENTS.md), then one area below.
Search filenames in an area’s generated list before opening implementation files.
For rationale, search the [decision index](decisions/index.md) and open its linked section.
The [architecture log](../ARCHITECTURE.md) is historical and append-only.

## One owner per fact

- [Workflow](workflow.md): execution depth, evidence, review and maintenance.
- [Testing](testing.md): safe commands, suite routing and native limitations.
- [Using Epoch](using-epoch.md): product controls and everyday usage.
- [README](../README.md): orientation, development setup and build routes.
- [Catalog](catalog.json): source coverage, file ownership, decision summaries and edges.
- [Decision index](decisions/index.md): generated history router, including both legacy §75 keys.
- [Release runbook](../build/RELEASING.md): signing, notarization and releases (maintainers).

## Area owners

- [Shell and IPC](areas/shell-ipc.md): startup, chrome, commands and sender boundaries.
- [Tabs and navigation](areas/tabs-navigation.md): tab managers, URLs, groups and restore.
- [Chat and agent](areas/chat-agent.md): turns, context, tools and consent.
- [Ghost and viewer](areas/ghost-viewer.md): hidden pages, takeover and research transfers.
- [Internal pages and Docs](areas/internal-pages-docs.md): trusted pages, Docs and local files.
- [Privacy and blocking](areas/privacy-blocking.md): permissions, filters and verification exceptions.
- [Profiles and spaces](areas/profiles-spaces.md): identity/session boundaries and private windows.
- [Downloads](areas/downloads.md): staging, save decisions and list/panel state.
- [Lab](areas/lab.md): workspace execution, sandbox and cleanup.
- [Dashboards and widgets](areas/dashboards-widgets.md): sources, layouts and refresh.
- [Voice and media](areas/voice-media.md): speech, captions, images and playback.
- [Extensions and plugins](areas/extensions-plugins.md): packages, looks and approved skills.
- [Identity and autofill](areas/identity-autofill.md): credentials, sign-in and compatibility.
- [Providers and spend](areas/providers-spend.md): transport, models, keys and budgets.
- [Storage, import and recovery](areas/storage-import-recovery.md): writes, migrations and updates.
- [Schedules and memory](areas/schedules-memory.md): routines, recall and owner facts.
- [Build and install](areas/build-install.md): packaging, MCP and docs tooling.
- [Tests](areas/tests.md): harnesses, fixtures and drift prevention.

## Reading budget

Start with this router and one area; follow dependency links only when needed.
Generated file lists are searchable inventories, not mandatory reading in full.
Do not preload every area, the catalog or the historical log for a narrow task.
Update the canonical owner of a fact; keep task recaps out of durable docs.
