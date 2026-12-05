# Orchid: the supervisor for long agent runs

Orchid (the owner's tool, in a private repository) keeps a ledger of tasks, streams, agents and test runs, so the agent coordinating Kinetic's worktrees can be cleared and picked up again at any time. Kinetic's own rules still decide everything: CLAUDE.md, [parallel-work](parallel-work.md) and the plan. Orchid reads them; it does not replace them.

## Where it is set up
- `orchid.config.json` at the repo root holds the whole setup. It starts in warn mode: Orchid logs what it would refuse and refuses nothing.
- Orchid works from the current plan, not from ROADMAP.md: `roadmap` names `docs/superpowers/plans/2026-12-03-m3-editing.md`, and only its `### Task N:` headings count as work (`roadmapTasks`). ROADMAP.md stays hand-written and checked by the Roadmap workflow.
- `rules` lists CLAUDE.md, [parallel-work](parallel-work.md) and Orchid's worker rules (`.orchid-rules/worker.md`: run tests through `orchid run`, search the catalog before adding a file, report bugs and questions through Orchid). A plain Claude session reads the first two too.
- `.claude/settings.json` enables Orchid's Claude Code plugin (`orchid@orchid`), which brings its hooks (session start and end, compaction, subagents, every tool call), skills and role subagents. Orchid is optional: without the plugin installed Claude Code does not load it and runs no Orchid hook; the plugin page lists it as not installed. To use it, install Orchid, then the plugin once per machine (`orchid setup`, or `claude plugin install orchid@orchid --scope local`); `orchid doctor` says what is missing.
- Two streams at once (`maxStreams: 2`). Raise it to 3 when M3's Window 3 opens (Code, Timeline and Inspector side by side).
<!-- docs-check: ignore-next-line -->
- The ledger lives in `.orchid/` under the main checkout (ignored by git and by the linter in `biome.json`), shared by every worktree. Draft task plans go in `.orchid/plans/`, each with the plan's own risk tier.
- GitHub sync is a dry run (`github.dryRun`): it prints what it would file and changes nothing, until the owner turns it on. Milestone and epic syncing is off (`github.roadmap: false`). Issues labelled `orchid` (with `lane:fix` or `lane:feature`) are the intake.

## Commands
- `orchid status` and `orchid next`: what is open, and what to work on next.
- `orchid run commit -- npm run check:fast`, `orchid run test -- npm test`, `orchid run integration -- npm run check`: run a job and record it as evidence for a task. A task is done only with a passing `commit` run on its head commit. `git commit` is a `commit` job too, since its pre-commit hook runs `check:fast`. Orchid records that run against the commit before it, so the new commit still needs its own `orchid run commit -- npm run check:fast`.
- `orchid check --base origin/main`: what a branch adds (stream ownership, copied code).
- `orchid gates report`: which gates fired in warn mode, such as a test run that skipped `orchid run`.
- `orchid issues sync --dry-run`: what the GitHub sync would write.
- `orchid doctor`: what Orchid still needs on this machine and in this project.
- `orchid gates show`: the gate modes in force (the project and its streams are in warn mode).
- `orchid health check --task <id>`: file size and copied code against `orchid.health.json`.

## Test runs: the heavy lock still decides
Kinetic's heavy lock (`scripts/heavy-lock.mjs`) already queues `check:fast` and the integration runs machine-wide, with priorities, estimates and giving way. Orchid's own pools (`pools` in the config) are larger than the work Kinetic runs at once, so Orchid never queues a job a second time: `orchid run` starts the command, and the heavy lock decides who goes next. The `integration` kind waits up to 25 minutes, past the lock's own 20.

## What stays in Kinetic's own checks
`npm run check:fast` already runs the architecture rules, lint, the look guards, the copy lint and the doc checks. Orchid counts a passing run as evidence instead of copying those rules. Two look rules, raw colours and inline SVG, also warn while an agent writes the file (Orchid's `raw-colour` and `inline-svg` presets), sooner than the look guards; the guards stay the ones that fail a commit. Its reuse check (search before adding a file) covers the registry folders of CLAUDE.md's extension points, in warn mode.


## Code health and docs, warn only
- `orchid.health.json` (committed) holds a bar for each file over 400 lines and each area with copied code today. A change may not make them worse and each improvement tightens the bar; nothing older is flagged. Lint and type errors stay with `check:fast`.
- `npm run docs:check` owns references, the doc map, orphans, hubs and generated docs. Orchid's own `orchid docs check` adds two things, as warnings only: docs whose code has had many commits since the doc last changed, and docs that grew a lot on a branch.
