# 0006: Preview in the UI window, and our own app test harness

Status: accepted (2026-12-01).

## Context
The preview must match the exported video. App tests must drive real windows on a machine with no display setup.

## Decision
- **Preview runs the export worker inside the UI window** (not via the main process), so it uses the same renderer code and is pixel-identical on the same machine (measured 0 px difference).
- **Test harness:** keep the existing Electron harness (`apps/desktop/test/integration/app-harness.ts`) instead of adding Playwright. It has two modes: offscreen windows, needed for automated input but they render text differently, and hidden windows, used for pixel checks.

## Consequences
- Pixel comparisons must use hidden windows; offscreen screenshots will not match export pixels.
- One fewer heavy dependency; the harness is ours to maintain.
- A stalled worker needs a watchdog (built).

## Later: an input barrier (2026-12, issue #26)
- `input()` stays fire-and-forget, but the harness gained `settle()`: a marker key sent through the same input queue, swallowed by the page's test hook, then a drawn frame. It resolves only once every earlier input has been handled and drawn, so tests wait for effects instead of sleeping. `expectChange()` and `waitFor({ mustStartFalse })` stop a wait from passing on a state that was already true.
- A guard (`scripts/test/no-test-sleeps.test.ts`) fails on new sleeps in integration tests; the remaining ones are listed with reasons and may only shrink. `npm run test:integration:stress` runs the tests under full CPU load to find the races that are left.
- Why: CI failed on drag tests that slept after input and read the state before the input had landed. Details: [the app shell guide, Tests](../guide/app-shell.md#tests).
