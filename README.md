# video-app

A code-first, Remotion-like desktop video app: videos are described as data and components, rendered by a pure engine, and exported by an encoder. Working name; early development (foundation milestone).

## Run it
- `npm ci` installs everything and activates the git hooks.
- `npm run check:fast` runs typecheck, lint, architecture rules, unit tests, versioning tests and doc checks.
- `npm run cli -- export examples/hello-short --out hello.mp4` renders the example video, a 15-second vertical short (`examples/hello-short`: project.json plus two components, a good template). The other commands (`validate`, `inspect`, `render-frame`, `diagnostics`) are in the [CLI reference](docs/generated/cli.md).
- `npm run check` adds the integration tests (they launch Electron; `npm run ensure:electron` fetches its binary if npm skipped Electron's install script, and runs automatically first). Run it before finishing any piece of work.

## Where things are
- `packages/engine`: pure rendering logic. `packages/project`: project files, schema, edits. `apps/desktop`: the Electron app. Dependencies point down only.
- Rules for contributors and AI sessions: [CLAUDE.md](CLAUDE.md).
- All other docs are indexed in [docs/README.md](docs/README.md).
- Versions and releases: [docs/VERSIONING.md](docs/VERSIONING.md).
