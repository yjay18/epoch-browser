# Contributing to Epoch Browser

Use the [development setup](README.md#build-from-a-fresh-clone). Start with the [documentation index](app/docs/index.md) for the area you plan to change.

Run `npm run docs:generate` and `npm run check` from `app/`. For a change that touches native behaviour, use the relevant hidden suite in the [testing guide](app/docs/testing.md). Use disposable profiles and fixtures.

GitHub runs `npm run check` on every pull request and every push to `main`. The hidden native suites need a Mac with a display session, so run those yourself.

To enable the documentation drift check before each commit, run `git config core.hooksPath .githooks` from the repository root.
