# Handoff: packaging in progress (branch `packaging`)

Start here, then read `2026-12-02-after-v0.5.0.md` for the background and the order of work after packaging. This file covers only what changed since then. The session that wrote it was cut short by an accidental Ctrl+C mid-Task 5, then resumed. Nothing was lost.

## Where things stand
- **Branch `packaging`**, pushed to origin and clean. Plan: `docs/superpowers/plans/2026-12-02-packaging.md`, built task by task with subagents (implementer → separate reviewer). The detailed log is in `.superpowers/sdd/2026-12-02-packaging/progress.md` (untracked; it holds every task's reviews, rulings and deferred minors, so **read it before continuing**).
- **Done and reviewed:** Tasks 1, 2, 3, 3b, 4, 5 (Task 5 also had a fix round: gh errors can no longer be swallowed by `$(…)` inside `[ ]`, a read-only `package-dry-run` job, update metadata `latest.yml` / `latest-linux.yml` required by `verify.mjs`, a 24.04 smoke hint). `npm run check` green on `4feb57e`: 791 unit, 240 integration.
- **Local packages:** `npm run package` builds all three (Windows setup.exe through the Proton wine shim, AppImage, .deb) into `apps/desktop/release/out`. The owner launched the AppImage on the Deck: it runs.

## Remaining, in order
1. **Task 4b: sandbox badge icon** (owner decisions, review page v2): shield-with-slash, icon only, palette command "Open sandbox guide". Add `ShieldOffIcon` to `apps/desktop/src/ui/look/icons.tsx` per `docs/guide/look.md` "Icons" (16×16, 1.5 stroke, currentColor; paths: shield `M8 1.75 13.25 3.75v4c0 3.1-2.2 5.4-5.25 6.5C4.95 13.15 2.75 10.85 2.75 7.75v-4z`, slash `M3 13 13 3`), use it in the sandbox status item; update kit showcase/snapshots only if the icon set is shown there. UI task: load the design skills.
2. **Task 6: docs**, as in the plan, plus:
   - **Licences:** do NOT write LICENSE or THIRD_PARTY_NOTICES here: PR #28 (below) adds both to main. After #28 merges, merge main into `packaging`, then wire both files into the package (electron-builder `extraFiles`/`extraResources`) and make `verify.mjs` check that they and Electron's `LICENSE` + `LICENSES.chromium.html` are in the Windows and Linux output.
   - Generalize the local paths (`/tmp/claude-1000/…`, `~/Desktop/Claude/…`) in `docs/superpowers/spikes/2026-12-02-packaging-spike.md` (that file is only on this branch, so #28 skipped it).
   - Install guide: an AppImage doesn't add itself to the app menu; mention Gear Lever (Discover) for that.
   - Add `.claude/worktrees/` to `.gitignore` (agent worktrees live there; `git add -A` would stage one) — after #28 merges, since #28 also edits `.gitignore`.
3. **Dry run on GitHub, once:** `workflow_dispatch` on release.yml → runs only `package-dry-run` (proves wine + the Windows build on the real runner). Costs Actions minutes; run exactly once, just before opening the PR.
4. **Final whole-branch review:** `/code-review` + security pass. Must-fix carried from Task 2: `stage.mjs` `rm(out)` has no guard against `--out .` or `apps/desktop` (a typo would delete the repo). Other deferred minors are listed in progress.md; decide each.
5. **PR + owner review page** (laptop-first artifact): decisions A–C, the badge, release flow. No open issue covers packaging, so no `Closes`; link ADR 0008. Merge only after owner approval; then archive the plan to `docs/archive/<version>/`, issue sweep (#27 updater: say update metadata now ships), branch cleanup.

## PR #28: going public prep (separate from packaging)
https://github.com/cascadingdynamo/kinetic/pull/28, branch `public-prep` from main: GPL-3.0-or-later LICENSE, THIRD_PARTY_NOTICES.md, Actions hardening (sticky-comment action pinned to a SHA, `permissions`, `persist-credentials: false`, head SHA via env), `.gitignore` additions, local paths replaced. CI green (check, integration, preview). Independent review **Approved**, no Critical/Important (`.superpowers/sdd/pr-28-review.md`; it re-walked the lockfile and byte-compared all 23 licence texts). Waiting for owner approval to merge. Optional minors, not yet fixed (each push costs a CI run; ask the owner whether to batch them into #28 or a later PR):
  - THIRD_PARTY_NOTICES lists build-time-only packages (@electron/get tree incl. graceful-fs, @types/*, the Inter font of the example project) that the packaged app doesn't ship; harmless, could be marked "not shipped / build-time".
  - It calls Electron's licence "`LICENSE`"; electron-builder names it `LICENSE.electron.txt`.
  - README line 5 "Early development (foundation milestone)." duplicates the new line 3 and is outdated.
- The agent's worktree is still at `.claude/worktrees/agent-…` (branch `worktree-agent-…`; the real branch `public-prep` is pushed). Remove it with `git worktree remove` once #28 is merged. Its 5 commits carry Co-Authored-By lines written before the owner said to stop adding attribution (2026-12-01); not rewritten.
- Known: 2 kit snapshot tests (kit-rest, kit-focus) fail locally on main because the baseline shows the app version; Task 3b on `packaging` already fixes this ("pin the app version in kit snapshots"). Not a #28 problem.

## Owner decisions and notes from this session (2026-12-01 evening)
- **No attribution lines** in commits or PR descriptions from now on.
- **License: GPL-3.0-or-later**, copyright holder "cascadingdynamo" (never a real name).
- **AppImage launcher** (a menu entry on the Deck): nice-to-have, not a priority; after real releases exist, pointing at a fixed name like `~/Applications/Kinetic.AppImage`.
- **Windows installer test:** the owner tests `setup.exe` on Windows tomorrow or later (copy at `~/Desktop/kinetic-test/`); it doesn't block the PR.

## Tooling changed on the machine (not in the repo)
- **TypeScript LSP:** `typescript-language-server` + `typescript` installed globally under nvm, with a wrapper at `~/.local/bin/typescript-language-server` (Claude Code's PATH lacks nvm). Active after the Claude Code restart.
- **Typecheck hook:** user-level PostToolUse hook (`~/.claude/settings.json` → `~/.claude/hooks/kinetic-typecheck.sh`) runs `npm run typecheck` after any TS/JS edit in a Kinetic checkout (main or agent worktree) and returns errors to the editing agent (exit 2). One run at a time per checkout. Expect transient errors mid multi-file change.
- **Subagent shells** don't have node on PATH; prefix with `PATH=$HOME/.nvm/versions/node/v26.14.0/bin:$PATH` or source `~/.nvm/nvm.sh`.
