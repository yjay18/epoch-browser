# Epoch Browser

Epoch is a desktop browser built with Electron and Chromium. It includes local profiles and spaces, optional AI chat, documents, dashboards and customisable looks.

The alpha is available for Apple-chip Macs with macOS 13 or later and 64-bit Windows 10 or later from the [releases page](https://github.com/yjay18/epoch-browser/releases). Widevine is disabled, so services that require it for protected playback may be unavailable.

## Build from a fresh clone

Install Node.js 22.12 or later and run these commands from the repository root.

```sh
cd app
npm ci
npm start
```

This runs the browser from source. For installers and signing requirements, see the [release runbook](app/build/RELEASING.md).

## Checks

From `app/`, run `npm run check`. The [testing guide](app/docs/testing.md) describes the hidden Electron suites. See [Contributing](CONTRIBUTING.md) for the documentation workflow.

The root `road.html`, `cars/`, `gallery.html` and `index.html` hold standalone art and prototypes. Epoch also packages the Road art for its start page. The [decision log](app/ARCHITECTURE.md) records historical design decisions. The [documentation index](app/docs/index.md) points to current implementation guidance.

[MIT licence](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.md) · [Privacy](PRIVACY.md) · [Security](SECURITY.md) · [Removing Epoch](REMOVING.md)
