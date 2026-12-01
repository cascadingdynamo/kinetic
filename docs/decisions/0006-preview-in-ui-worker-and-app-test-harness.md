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
