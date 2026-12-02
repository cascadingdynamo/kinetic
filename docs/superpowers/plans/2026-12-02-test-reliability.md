# Test reliability, part 1 (issue #26) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (the owner's choice) to implement this plan task by task. Each task gets a fresh **implementer** subagent, then a separate fresh **reviewer** subagent that checks it against this plan before the next task starts. A whole-branch review runs at the end. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make the integration-test race that keeps failing CI impossible to write by accident. This part fixes every drag test, gives the harness a real "input has landed" barrier, stops new sleeps from being added, and adds a local stress mode. PR #28 is blocked on two drag-test races, and this unblocks it.

**Architecture:** Integration tests drive the real app through `apps/desktop/test/integration/app-harness.ts` (`ui()` eval plus fire-and-forget `input()`). The races come from tests that send input and then either sleep or wait on a condition that was already true. The fix has three parts. First, a harness **barrier** that resolves only after every input sent before it has been dispatched in the page and a frame has been drawn. Second, a **`waitFor` that must start false**. Third, a guard that fails on sleeps in integration tests unless they are listed. The app gets nothing new except one data attribute on the drag overlay.

**Tech Stack:** Electron 45, Vitest 5, TypeScript 7, Biome.

**Spec:** issue #26 (`gh issue view 26`) and its comments; root causes in `.superpowers/sdd/drag-race-investigation.md` and `.superpowers/sdd/slide-race-investigation.md` (local notes; their conclusions are summarised here).

**Branch:** `test-reliability` from `origin/main`, in its own worktree (the main checkout stays on `packaging`). PR body: `Part of #26`. After merge, re-run PR #28's integration job.

## Global Constraints
- **The owner's rule:** "flaky means bug". No retries, longer timeouts or looser thresholds as fixes. Every wait names the effect it waits for.
- **No behaviour change in the app.** The only app change allowed is exposing state that's already drawn (a `data-at` attribute on the drag ghost). `npm run check` is otherwise unchanged.
- **Test hooks** stay behind `exposeForTests` (`apps/desktop/src/ui/test-hooks.ts`). Nothing new on `window` in a normal launch.
- **Opt-outs** follow the existing guard pattern (docs/guide/look.md): explicit list, a reason per entry, and the guard fails on unlisted ones and on stale entries.
- **Commits:** Conventional Commits with lowercase subjects, no attribution lines, and the pre-commit `check:fast` never skipped. Run the full `npm run check` before each task ends.
- **Shell:** node needs `export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"` in every Bash call.

## Review Focus
- **A barrier that resolves early.** Mouse moves are coalesced and delivered on animation frames. If the barrier's marker can overtake a pending move, it's worthless. Test it under stress (Task 1).
- **The marker leaking into the app.** The barrier's marker event must never reach app handlers (shortcuts, focus, typing into a field). Test with a focused text field and the command palette open (Task 1).
- **Stress mode leaving busy loops behind.** A failed or killed run must still stop its load processes. Test by killing the runner mid-run (Task 4).
- **The guard missing sleep spellings.** `setTimeout(r, n)`, `new Promise(r => setTimeout(...))`, `await sleep(`, `vi.advanceTimersByTime` (fine), and `setTimeout` in helpers imported by tests. Test each spelling (Task 3).
- **CI time.** The barrier must not make the suite noticeably slower. It should get faster, since sleeps become exact waits. Record suite time before and after (Task 2).

---

### Task 1: Harness barrier and must-start-false waits

**Files:**
- Modify: `apps/desktop/test/integration/app-harness.ts` (add `settle()`, `waitFor()`; `drag()` and `moveTo` use `settle()` instead of `sleep`)
- Modify: `apps/desktop/test/integration/app-driver.ts` (a `cmd: "barrier"` that sends the marker input)
- Modify: `apps/desktop/src/ui/test-hooks.ts` + the UI entry that installs hooks (marker listener, test hooks only)
- Test: `apps/desktop/test/integration/app-harness.test.ts` (new)

**Interfaces (produces):**
- `AppHarness.settle(): Promise<void>` resolves once every input sent before the call has been dispatched in the page, plus one rendered frame.
  - **Mechanism:** the driver sends a marker `keyDown`/`keyUp` of a key the app never binds (`F24`) through the same `sendInputEvent` queue. A capture-phase listener installed only under test hooks counts markers, calls `stopImmediatePropagation()` and `preventDefault()`, then resolves after `requestAnimationFrame` twice. Key events are not coalesced and are ordered after earlier mouse events, so seeing the marker means the moves before it have been dispatched.
- `AppHarness.waitFor(js: string, opts?: { timeoutMs?: number; mustStartFalse?: boolean; label?: string }): Promise<void>` polls `ui(js)` until it's truthy and throws `waitFor(<label>): still false after Nms` on timeout (default 5000).
  - With `mustStartFalse: true` it checks `js` once **before returning control to the caller**. The caller calls `waitFor` *before* sending the input, so the helper shape is `const done = app.expectChange(js); app.input(...); await done;`. A start that's already true throws `expectChange(<label>): already true before the input`.
- `AppHarness.expectChange(js: string, opts?): Promise<void>`: the must-start-false form above, as its own method so call sites read clearly.

- [ ] **Step 1: failing tests** in `app-harness.test.ts`, each on a launched app (`EXAMPLE_PROJECT`, 1280×800):
  - `settle waits for coalesced moves`: send 30 `mouseMove` without awaiting, then `await settle()`, then `ui("window.__kineticTest.lastPointer")` equals the last move's x,y.
    - **Where `lastPointer` comes from:** the hook's own capture-phase `pointermove` listener records it under test hooks.
  - `the marker never reaches the app`: focus a text field (open Settings or the palette and focus its input), call `settle()` five times, then assert the field's value is unchanged, the palette is still open, and `document.activeElement` is unchanged.
  - `expectChange throws when already true`: `expectChange("true")` rejects with `/already true before the input/`.
  - `waitFor times out loudly`: `waitFor("false", { timeoutMs: 200, label: "x" })` rejects with `/waitFor\(x\): still false after 200ms/`.
- [ ] **Step 2:** `node scripts/test-integration.mjs apps/desktop/test/integration/app-harness.test.ts` → FAIL (methods missing).
- [ ] **Step 3:** implement. `drag()` ends with `await settle()` instead of `sleep(50)`, and `moveTo` drops its per-step `sleep(20)` but keeps the step count, since steps model a real pointer path. The Escape branch uses `settle()`.
- [ ] **Step 4:** the new file passes. Then run it 10 times under the stress mode's load:
  - If Task 4 isn't there yet, use 2×`nproc` busy loops that are always killed: `trap` in a scratch script.
  - Then run all of `npm run check`.
- [ ] **Step 5:** commit `test(harness): input barrier and must-start-false waits`.

### Task 2: Drag tests use the barrier; the overlay says where it drew the pointer

**Files:**
- Modify: `apps/desktop/src/ui/layout/Overlay.tsx` (ghost gets `data-at={`${ghost.x},${ghost.y}`}`, beside the existing `data-rect` and `data-box`)
- Modify: `apps/desktop/test/integration/app-drag.test.ts` (all helpers and the sleeps below)
- Modify: `apps/desktop/test/integration/app-shell.test.ts:73` (reads `window.__ev` straight after `drag()`; it is now safe because of `drag()`'s settle, so just confirm it)

**Interfaces (consumes):** `settle`, `waitFor` and `expectChange` from Task 1.

- [ ] **Step 1: failing regression test** `the centre-region wait is not already true` in app-drag:
  - Drag to point `c` (0.68w, 0.70h of Preview), the same as `compassDrop` does today.
  - Build the post-move condition the helper will wait on for the centre point, *without* sending the moves, and assert it is false.
  - **Expected:** this fails on main with the old `!!HOT && !!MOVED` condition and passes once the helper waits on `data-at === "<centre>"`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** rewrite the helpers:
  - `compassDrop` reads hot, moved and compass in **one** `ui()` eval.
  - Post-move waits use `expectChange` on the ghost's `data-at`.
  - The bounded 6 s loop (old lines 148–153) becomes `waitFor(..., { label })`, which throws.
  - `settled()` becomes `settle()` plus a wait on the dock's own "no slide running" state.
  - Replace every `sleep(...)` in app-drag with a named wait: the lines currently at 15, 83, 95, 126, 135, 141, 150, 181, 242, 352, 355, 381, 384, 484, 486, 500 and 509.
  - **Slide test** ("slide animation completes ... ends at the outline", around line 404–443). Same bug class, in its own inline drag that doesn't use `compassDrop`.
    - **Root cause:** `until(!!MOVED)` at around line 411 becomes true as soon as *any* outline exists. The first outline drawn after the 110 ms compass delay is the mid-path "Stack" outline (moves 6–7). Then line 412 reads it in a separate eval before moves 8–10 ("New row below") are handled. The drop itself correctly lands on row-below, so the 534 px difference is exactly the gap between the two outlines.
    - **Fix:** after the moves, `await settle()`. Read moved and hot in one eval. Assert `hot === "bottom"` before comparing rects, so a stale read fails with a clear message.
    - **Regression test:** in the slide-test setup, deliver only moves 1–7, then evaluate the new wait condition and assert it is false (the old `!!MOVED` is true there).
- [ ] **Step 4:** app-drag passes 10/10 under stress load, and `npm run check` passes. Record the suite time before and after in the commit body.
- [ ] **Step 5:** commit `test(drag): wait for the drawn pointer, not for time`.

### Task 3: Guard against sleeps in integration tests

**Files:**
- Create: `scripts/test/no-test-sleeps.test.ts` (unit project)
- Create: `apps/desktop/test/integration/sleep-opt-outs.ts`: `export const SLEEP_OPT_OUTS: Record<string, { count: number; reason: string }>`, keyed by file path.

- [ ] **Step 1: failing tests** for the scanner (`findSleeps(source: string): number[]` returns line numbers):
  - It detects `await sleep(`, `setTimeout(r, 100)`, `new Promise((r) => setTimeout(r, 50))` and a local `const wait = (ms) => new Promise(...)` helper.
  - It ignores comments, `vi.advanceTimersByTime` and a `setTimeout` whose only use is a deadline in a `waitFor` loop when marked `// wait-loop` (the harness's own polling).
- [ ] **Step 2:** the guard test runs over `apps/desktop/test/integration/**/*.ts`:
  - It fails when a file has more sleeps than its opt-out count.
  - It fails when an opt-out count is higher than the actual count (stale), so the list only shrinks.
  - It fails when an opt-out has an empty reason.
- [ ] **Step 3:** seed `SLEEP_OPT_OUTS` with the counts left after Task 2 (the other 13 files). Each entry gets the reason `not yet converted (#26)`, or a specific one where a sleep is deliberate (e.g. "waits out the 2 s autosave debounce on purpose").
- [ ] **Step 4:** `npm run check:fast` passes. Mutation check: add one `await sleep(1)` to a test, and the guard must fail naming the file.
- [ ] **Step 5:** commit `test(guard): no new sleeps in integration tests`.
- **After review** (`.superpowers/sdd/test-reliability/task-3-review.md`): the opt-outs are listed by line, not count (`{ reason, lines }`), and the checked `// wait-loop` polls have their own list, `WAIT_LOOPS`, in the same file. Every timer is a sleep unless it clearly does work, scanned over the whole source. Sleep helpers are found by statement and across the integration files. The rules are in `scripts/test/sleep-scan.ts`.

### Task 4: Local stress mode, docs

**Files:**
- Create: `scripts/test-integration-stress.mjs`; `package.json` script `test:integration:stress`
- Modify: `docs/guide/app-shell.md` (the integration-testing section: barrier, `expectChange`, no sleeps, stress mode), `CLAUDE.md` Commands line, `docs/decisions/0006-preview-in-ui-worker-and-app-test-harness.md` (a short "Later:" addendum on the barrier)

**Interfaces:** `npm run test:integration:stress -- [files…] [--load N] [--runs R]` starts N busy-loop workers (default `nproc`), runs `scripts/test-integration.mjs` R times (default 3), prints pass/fail per run, and **always** stops the workers (`exit`, `SIGINT`, `SIGTERM`, uncaught error). The workers are `worker_threads` inside the runner process, so they die with it even on SIGKILL.

- [ ] **Step 1: failing tests** (`scripts/test/integration-stress.test.ts`, unit):
  - Argument parsing defaults.
  - Spawn the runner with a fake test command that exits 1, and assert no worker threads are left. Check via the runner's own `--self-test` that reports its thread count before and after.
  - SIGTERM mid-run leaves no process from the runner's group.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run `npm run test:integration:stress -- apps/desktop/test/integration/app-drag.test.ts apps/desktop/test/integration/app-harness.test.ts --runs 5`, which must pass 5/5. Then `npm run check` and `npm run docs:check`.
- [ ] **Step 5:** commit `test(stress): local stress mode for integration tests`.

### Final: whole-branch review and PR
- [ ] `npm run check`, then `npm run test:integration:stress --runs 3` over the **whole** suite. Report any failures outside app-drag as found races (fix them only if trivial; otherwise list them in #26).
- [ ] `/code-review` on the branch. Security pass: the stress runner spawns processes, so check that no shell interpolation is used and cleanup always runs.
- [ ] PR from `test-reliability` into main, `Part of #26`. Body: what's left in #26 (whenSettled for IPC writes and renders, converting the remaining listed sleeps). Owner approves the merge, then re-run PR #28's failed job.
