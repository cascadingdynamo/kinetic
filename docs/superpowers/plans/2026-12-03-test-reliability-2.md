# Test reliability, part 2 (issues #77, #26) Plan

**Goal:** Root-cause #77 (integration tests failed on main CI for a tree that passed on its PR) and fix its class, then finish what #26's last comment left: the vitest polls on their 1 s default, the sleep opt-out debts that have a real barrier, and the Space-toggle test.

**Branch:** `fix/test-reliability-2` from `origin/main` (54c33c8), worktree `kinetic-worktrees/test-reliability-2`. One PR: `Closes #77`; `Closes #26` only if everything in it is done, else `Part of #26`.

**Rules:** flaky means bug; no retries and no longer timeouts as a fix. Heavy jobs go through the machine lock. Electron only on the harness's private display, one file at a time. Conventional commits, no attribution lines.

### Task 1: #77 root cause and class fix
**Risk:** Medium. Test infrastructure only, but a wrong barrier at launch hides a real app stall, and a longer bound in the wrong place would only move the flake.
- Read the failed attempt (`gh run view 46947666961 --attempt 1 --log-failed`). The three failures are the first thing each file did after its first launch, all inside the run's first 30 s, and all are "nothing happened for 10-15 s": no frame after the settle marker, no layout save, no clip-error row.
- Reproduce: the stress mode (CPU load) on the three files; probes that block the Electron main thread and kill the GPU process mid-run; a GPU process held at its start (Chromium's `--gpu-startup-dialog`, released with SIGUSR1), the cold-disk case `docs/guide/rendering.md` already records for the render host.
- Findings: CPU load 3/3 runs green; a blocked main thread stalls IPC but not frames; a GPU process killed mid-run is back in under 100 ms. A GPU process held 12 s at launch gives CI's exact errors. Root cause: the page draws no frame until its GPU process is up, and `launchApp` returned before the first frame, so the first waits of each file counted inside a cold GPU start that went past 10 s on the degraded runner.
- Fix the class in the harness: `launchApp` settles (a drawn frame) before it returns, bounded by `FIRST_FRAME_WAIT_MS` (30 s, the render host's cold-start limit); the stress mode gets `--gpu-delay S` so the case can be reproduced on purpose; app-harness.test holds the GPU process past `INPUT_WAIT_MS` as a regression test.

### Task 2: no vitest poll on its 1 s default
**Risk:** Low. A unit guard and a mechanical conversion; the risk is a scanner that misses a spelling.
- `scripts/test/wait-bounds.ts` + `scripts/test/no-default-waits.test.ts`: every `vi.waitFor`, `vi.waitUntil` and `expect.poll` in the integration tests names one of the harness's `*_WAIT_MS` bounds as its timeout (each documented with why it is that long); a number at the call is refused.
- Convert the calls: no timeout or 5/10 s → `INPUT_WAIT_MS`; 15/20 s (project opens, first draws, a relaunch) → `OPEN_WAIT_MS`.

### Task 3: the sleep opt-out debts
**Risk:** Medium. Each replaced sleep must become a wait that cannot pass early.
- app-crash's six "no crash dialog" checks waited 1500 ms. The page now records main's once-per-launch answer (`window.__kineticTest.lastSession()`, test hooks only); the check waits for the answer, requires "clean" and then that no dialog is open.
- render-host's crash-during-render killed the host 1000 ms after starting a frozen render. The driver now waits for the host's own "loaded" reply for the job (the step right before the draw), with a bound that fails loudly.
- The menu-bar 300 ms window and the kit snapshot's 500 ms are deliberate and stay listed.

### Task 4: the Space-toggle test
**Risk:** Low. Read the trail's steps for a race; if none, prove it stable under stress.

### Task 5: stress, check, PR
**Risk:** Low. Runs and reports; it changes no code.
- Stress mode on every touched file; `npm run check`; push; PR; wait for checks, don't merge.

### Task 6: the PR #92 review
**Risk:** Medium. Two test races and the launch barrier's bounds; a wrong fix would only move the flake.
- M1: app-checks' hanging-draw test turns loop on before Space, so the 15 s fixture can't end before the measurement (and reads the placeholder's pixel on a frame inside the clip).
- M2: safe-zones' "new file listed" reloads the library before opening the chooser; its 150 ms read wait made the old wait one that could never pass under load.
- M3: the launch barrier gives the marker `INPUT_WAIT_MS` and the frames `FIRST_FRAME_WAIT_MS`, logs a first frame later than `INPUT_WAIT_MS`, states its real bounds, and fails a page that never answers by name before vitest's timeout.
- L1: the GPU hold keeps releasing every 250 ms until the app exits. L2: `--gpu-delay` is refused off Linux. L3: the poll scanner refuses destructured, aliased and bracketed polls, and options with a spread or a second timeout. L4: the `OPEN_WAIT_MS` comment.
- kit-rest: the shot waits until the app's toast stack holds only the Compact hint, and a failing shot is kept as `<name>.failed-<time>.png`.
