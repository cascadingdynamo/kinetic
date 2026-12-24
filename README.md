<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/kinetic-horizontal-dark-transparent.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/brand/kinetic-horizontal-light-transparent.png">
    <img alt="Kinetic" src="docs/brand/kinetic-horizontal-light-transparent.png" width="480">
  </picture>
</h1>

Early development: you can make a short video in the app and export it with its sound, but much is still missing. What is done and what comes next: [ROADMAP.md](ROADMAP.md).

An open-source, programmable motion graphics editor built for humans and AI agents.

## Install
Download Kinetic for Windows, Linux or macOS (Apple silicon) from the [Releases page](https://github.com/cascadingdynamo/kinetic/releases). Which file to pick and how to install it: [docs/guide/packaging.md](docs/guide/packaging.md). To let an AI app such as Claude Code work in your project: [docs/guide/mcp.md](docs/guide/mcp.md).

## Run it
- `npm ci` installs everything and activates the git hooks.
- `npm run check:fast` runs typecheck, lint, architecture rules, unit tests, versioning tests and doc checks.
- `npm run cli -- export examples/hello-short --out hello.mp4` renders the example video, a 15-second vertical short (`examples/hello-short`: project.json plus two components, a good template). It fetches Electron's binary and builds the app first when needed. The other commands (`validate`, `inspect`, `render-frame`, `diagnostics`) are in the [CLI reference](docs/generated/cli.md).
- For machine-readable output add `--json` and run npm with `--silent` so stdout is only JSON: `npm run --silent cli -- validate examples/hello-short --json`. `npm link` installs the same CLI as the `kinetic` command.
- `npm run desktop:dev` builds the desktop app and opens its window. `npm run desktop:install-launcher` builds it and adds "Kinetic (dev)" to a Linux desktop's app menu, so you can start it without a terminal. Press Ctrl+, in the app for Settings (interface size, editor command).
- `npm run check` adds the integration tests (they launch Electron; `npm run ensure:electron` fetches its binary if npm skipped Electron's install script, and runs automatically first). Run it at least once every 3 tasks of a plan and after its final task; in between, `npm run check:fast` plus the integration files the change touches.
- `npm run package` builds the Windows installer, AppImage and `.deb` (`-- --linux` or `-- --win` for one; Windows needs `wine` on PATH and is skipped without it). Details: [Build the packages yourself](docs/guide/packaging.md#build-the-packages-yourself).

## Where things are
- What Kinetic is for, who comes first and what must stay true: [PRODUCT.md](PRODUCT.md).
- `packages/engine`: pure rendering logic. `packages/project`: project files, schema, edits. `apps/desktop`: the Electron app. Dependencies point down only.
- How the app window works (panels, commands, dragging panels or moving them from the keyboard, the Preview's safe zones): [docs/guide/app-shell.md](docs/guide/app-shell.md).
- Rules for contributors and AI sessions: [CLAUDE.md](CLAUDE.md).
- All other docs are indexed in [docs/README.md](docs/README.md).
- Versions and releases: [docs/VERSIONING.md](docs/VERSIONING.md).

## License
Kinetic is free software, licensed under the GNU General Public License v3.0 or later (GPL-3.0-or-later); see [LICENSE](LICENSE). Copyright (C) 2026 cascadingdynamo. Third-party components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
