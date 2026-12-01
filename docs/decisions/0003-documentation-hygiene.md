# 0003: Docs stay current by machine checks

Status: accepted (2026-11-30).

## Context
Docs rot silently: files are renamed, scripts disappear, and nobody updates the prose. The owner wants docs organized and slim by checks, not by memory, with no hard size limits.

## Decision
- Structure over limits: a hub (`README.md`, `CLAUDE.md`, `docs/README.md`) links to topic files. Growth means a new topic file, never a bigger hub.
- `npm run docs:check` (part of `check:fast`) fails on: repo paths, `npm run` scripts, relative links/anchors and CLI commands that do not exist; orphan docs (not linked from a hub, or not in `docs/doc-map.json`); `doc-map.json` globs matching nothing; generated docs that differ from their generators. History (`docs/archive`, `docs/superpowers`, `docs/decisions`) is not scanned. "Linked from a hub" counts a markdown link or an inline-code path to the doc.
- `docs/doc-map.json` maps code areas to the docs that describe them. On a PR, `check-docs-touched` fails if an area's code changed and none of its docs did, unless a commit carries the trailer `Docs: unaffected — <reason>`. Test-only changes need nothing.
- Facts that exist in code (CLI commands, component props) are generated into `docs/generated/` by `npm run docs:gen`, never hand-written.
- `npm run docs:size` reports line counts, growth and staleness (commits to an area's code since its doc last changed). It is informational and never blocks.
- Shipped plans move to `docs/archive/<version>/` with a banner.
- The CLI-command rule reads headings (`##`/`###`) of `docs/generated/cli.md` and is skipped until that file exists.

## Consequences
- Every area's doc edit or trailer is a small cost per PR; the trailer needs an honest reason.
- Examples of commands that do not exist yet need `<!-- docs-check: ignore-next-line -->`.
- Scripts are TypeScript run with `tsx`; tests live in `scripts/docs/test/`.
