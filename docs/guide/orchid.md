# Orchid: the supervisor for long agent runs

Orchid (the owner's tool, in a private repository) keeps a ledger of tasks, streams, agents and test runs, so the agent coordinating Kinetic's worktrees can be cleared and picked up again at any time. Kinetic's own rules still decide everything: CLAUDE.md, [parallel-work](parallel-work.md) and the plan. Orchid reads them; it does not replace them.

## Where it is set up
- `orchid.config.json` at the repo root holds the whole setup. It starts in warn mode: Orchid logs what it would refuse and refuses nothing.
- Orchid works from the current plan, not from ROADMAP.md: `roadmap` names `docs/superpowers/plans/2026-12-03-m3-editing.md`, and only its `### Task N:` headings count as work (`roadmapTasks`). ROADMAP.md stays hand-written and checked by the Roadmap workflow.
- `rules` lists CLAUDE.md, [parallel-work](parallel-work.md) and Orchid's worker rules (`.orchid-rules/worker.md`: run tests through `orchid run`, search the catalog before adding a file, report bugs and questions through Orchid). A plain Claude session reads the first two too.
- `.claude/settings.json` holds Orchid's hooks (session start and end, compaction, subagents, every tool call). Orchid is optional: each hook first checks that `orchid` is on PATH, and without it the hook does nothing. With it (`npm link` in an Orchid checkout), every Claude session in this repo reports to Orchid.
- Two streams at once (`maxStreams: 2`). Raise it to 3 when M3's Window 3 opens (Code, Timeline and Inspector side by side).
<!-- docs-check: ignore-next-line -->
- The ledger lives in `.orchid/` under the main checkout (ignored by git and by the linter in `biome.json`), shared by every worktree. Draft task plans go in `.orchid/plans/`, each with the plan's own risk tier.
- GitHub sync is a dry run (`github.dryRun`): it prints what it would file and changes nothing. It stays a dry run until Orchid's fix lands on its main branch: today a real sync would file an issue for each task already done and close it with a comment that its tests passed, which is untrue. Milestone and epic syncing is off (`github.roadmap: false`). Issues labelled `orchid` (with `lane:fix` or `lane:feature`) are the intake.

## Commands
- `orchid status` and `orchid next`: what is open, and what to work on next.
- `orchid run commit -- npm run check:fast`, `orchid run test -- npm test`, `orchid run integration -- npm run check`: run a job and record it as evidence for a task. A task is done only with a passing `commit` run on its head commit. `git commit` is a `commit` job too, since its pre-commit hook runs `check:fast`. Orchid records that run against the commit before it, so the new commit still needs its own `orchid run commit -- npm run check:fast`.
- `orchid check --base origin/main`: what a branch adds (stream ownership, copied code).
- `orchid gates report`: which gates fired in warn mode, such as a test run that skipped `orchid run`.
- `orchid issues sync --dry-run`: what the GitHub sync would write.

## Test runs: the heavy lock still decides
Kinetic's heavy lock (`scripts/heavy-lock.mjs`) already queues `check:fast` and the integration runs machine-wide, with priorities, estimates and giving way. Orchid's own pools (`pools` in the config) are larger than the work Kinetic runs at once, so Orchid never queues a job a second time: `orchid run` starts the command, and the heavy lock decides who goes next. The `integration` kind waits up to 25 minutes, past the lock's own 20.

## What stays in Kinetic's own checks
`npm run check:fast` already runs the architecture rules, lint, the look guards, the copy lint and the doc checks. Orchid counts a passing run as evidence instead of copying those rules. Two look rules, raw colours and inline SVG, also warn while an agent writes the file (Orchid's `raw-colour` and `inline-svg` presets), sooner than the look guards; the guards stay the ones that fail a commit. Its reuse check (search before adding a file) covers the registry folders of CLAUDE.md's extension points, in warn mode.
