# Task 2 report: test reliability (#188, #200, #201, store-writes)

Load used: 24 busy node loops + 4 fsync-storm writers on 8 cores (other streams added more).
Runs are `vitest run --project unit <files>` in a loop; scripts in /home/deck/.claude/jobs/a7b3f18b/tmp/testrel/.

## #201 store-flush.test.ts
- Cause: the flush bound (50 ms), the slow disk (`slowIo`, real setTimeout) and the "step has run >= 40 ms" check all read the wall clock. The write's first steps (realpath, stat) run on the threadpool, so under load the stuck writeFile began later than the bound's timer and had run only 39 ms of 50: `expected 39 to be >= 40`.
- Reproduced: 1 failure in 8 loops of four files under load (before). After: 15/15 loops of six files (store-flush, store-writes, settings-pending, fake-time-io, lock-owners, marker) under the same load.
- Fix: fake timers that move only between file steps (fakeTimeIo), a stuck write is `hold("writeFile")` (never released), the trace clock is the test's own so the age is exactly 50. fakeTimeIo gains `run(p)` (settings-pending's local copy removed).

## store-writes.test.ts (Task 1 candidate)
- Hand-rolled gate + `setImmediate` wait replaced by `hold("writeFile")` / `reached` / `waiting()`; the "whenWritten waits" negative check uses `settle()` (20 ticks with nothing in flight) instead of one tick.

## #200 lock-owners.test.ts
- Cause: every wait on a real helper process had its own wall-clock bound (marker 15 s, process state / death 20 s, and the lock job's `KINETIC_HEAVY_LOCK_WAIT_S=30`, which gives up with exit 75). How long a runner needs to start, and how long its cleanup (SIGTERM, 10 s grace, SIGKILL) takes, depends on load, so those bounds say nothing about the code.
- Fix by class: `scripts/test/marker.ts` gets `waitUntil(check, {giveUp})`; `waitForMarker` no longer has a time bound (all its users, also heavy-lock and launch-dev tests, now end by the test's own timeout). What ends a wait early is a cause: `giveUp` (the owner already exited) fails by name. lock-owners waits for the owner to stop / the processes to die with `waitUntil`, and the next job waits for the lock without a limit (`WAIT_S=0`).
- Not reproduced before the change: 8/8 and 4/4 passes under load (the failures were on three busy worktrees). After: 15/15 in the loop above.

## #188 settings-pending.test.ts
- Not reproduced: 15/15 baseline loops under load. The hook that timed out (10 s) holds only `mkdtempSync`, `realpathSync.native` and `useFakeTimers`; a 10 s stall there is the machine (disk after a heavy run), not test logic. The wall-clock dependencies left in the file: the afterEach's 3 s real bound on the cleanup (a hang guard that fires by name) and fakeTimeIo's 10 s step bound (equal to vitest's default hookTimeout).
- Done: the local `run` moved into fakeTimeIo (shared). The issue stays open: no cause proven; commented with this.
- Candidate for the owner: replace the afterEach's real 3 s race by driving the pending lock checks on fake time (needs a way to stop a LockWatch's retries on cleanup).

## Not done
- Quit-bounds tests: not touched (store-flush's finishQuitWrites cases are covered above).
