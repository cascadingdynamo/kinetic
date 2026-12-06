# Task 3 report: test reliability (#121, #188)

Load used for unit loops: 16 busy node loops + 3 fsync-storm writers on 8 cores (load average 24).
Scripts in /home/deck/.claude/jobs/a7b3f18b/tmp/testrel/.

## #121 speed tests count work, not the clock
- Unit, contract and scripts tests were already swept by #160: the `no-timing-budgets` guard
  (scripts/test/timing-budget-scan.ts), `relativeCost` (the shared calibrated work unit,
  apps/desktop/test/unit/helpers/relative-time.ts) for the seam planner's drag budget, operation
  counts for operations.test. Re-ran the scan over every test file: unit side clean.
- The scan does not cover integration tests (by design: in-page code and many name-only false
  positives). Swept them by hand. Converted 7 clock checks in 3 files:
  - app-checks "UI responds within 200 ms" -> "the UI thread keeps running": the page runs five
    tasks while draw() hangs, the first one while the hang is live (spec: the UI thread never runs
    component code). Dropped the "all five before the watchdog" check: it raced the watchdog's 3 s
    real timer under load.
  - app-shell: second instance `< 15 s` dropped (exit code 0 is the claim; a hang ends at the test
    timeout); "animation frames run" counts 11 frames with no 5 s in-page clock.
  - app-harness: launch failure `ms < 60 s` -> the named bounds' sum < hookTimeout (constants);
    settle after a held GPU start `< INPUT_WAIT_MS` -> settle's own named bounds; crash/reload
    endings `ms < INPUT_WAIT_MS` -> the error message already says what ended it.
- Kept (they must read time, and load can only make them pass more easily, or they are ratios to
  the page's own clock): announce gap >= 1 s minus 50 (app-checks; the app's throttle), playback
  moved >= half of what the page clock allows, GPU hold lower bounds (app-harness), slowIo lower
  bound (atomic-file), seam planner budget (relativeCost). Hang bounds left as marked:
  project-session, win-command, fakeTimeIo's 10 s step bound; app-drag's 2 s in-page wait for a
  slide to start (a wait bound, #200 class, not a speed claim).
- Docs: app-shell.md's timing-budget paragraph says how integration tests follow the rule.
- Proof: the three files under the lock, 71 passed + 1 expected fail.

## #188 settings-pending: root-caused
- The issue's "beforeEach times out" was wrong: the saved logs (local c2.log at 8ec96056 and CI
  job for PR 148, same failure) show `HookTimeoutError ... settings-pending.test.ts:35:1`, which at
  that commit is the **afterEach**. The pattern: test 9 (P1) fails an assertion
  (`expected [] to include 'Could not delete a settings pending file'`), then it and every later
  test (8 = all from P1 to the end) fail with a 10 s hook timeout, and 8 temp folders leak.
- Mechanism: 1) the trigger (fixed since by #113's fakeTimeIo rewrite): the old local settle gave
  up silently after 10 s and did not see file work outside its io (the merge's folder flush, the
  test's own rm stub), so under load fake time ran past the delete's retries before they were
  scheduled; the log line was not there yet. 2) The cascade (still present): afterEach switched to
  real timers while a lock check (merge -> removePending) waited on a fake retry timer. That drops
  the timer, the check never ends, and it stays in pending-file's module-level `checks` set, so
  `whenLockChecksDone()` hangs in that afterEach and in every later one.
- Reproduced deterministically on HEAD: a test forced to fail while removePending waits to retry
  -> 8 failed (P1 + 7 later tests, each "still ran after 3000 ms", the 3 s real bound being the
  current form of the same hang). After the fix: 1 failed (only the forced one); same with a test
  failing while a rename is held.
- Fix (shared code): fakeTimeIo `drain(quiet, ms)`: releases every held step, moves fake time until
  the app's own "work ended" wait resolves with the clock still; fails by name after `ms` of fake
  time. settings-pending's afterEach drains `whenLockChecksDone` + `whenBackupsWritten`, then real
  time, then removes the folder; the 3 s real bound is gone. 4 new tests in fake-time-io.test.ts.
- Proof: 12/12 loops of settings-pending, fake-time-io, store-flush, store-writes, settings under
  load average 24 (138 tests each).

## Not done / candidates
- store-flush's afterEach also switches to real time after a settle; it awaits nothing, so no hang,
  but work left on a fake timer is dropped. Could use `drain` with a store's whenWritten.
- fakeTimeIo's 10 s step bound equals the unit hookTimeout (10 s): a step hung inside a hook ends
  as an unnamed hook timeout rather than the named one.
- The P1 trigger and other fake-time tests depend on #113's FSREQ tracking; a file request made on
  another thread (worker) is still invisible (named failure, not a race).
