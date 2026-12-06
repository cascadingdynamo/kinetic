# Test reliability, batch 2: the quit's last writes

**Goal:** a quit never drops a settings, layout or state change because the disk is slow, a second launch during a slow quit is never lost, and the Windows "settings writes still running at quit" failures (#165) end by class, not by a bigger timeout.

**Issues:** #182, #147, #165. **Order:** the owner kept this batch after batch 1 (#227, merged); when M3 release 3 merges, this slot goes to M3 after the batch finishes.

## Global Constraints
- Flaky means bug: root-cause; never raise a test timeout to pass. One bound rule (`flushBoundMs`, #161) stays the only source of ending bounds.
- Never corrupt: writes stay temp-file-then-rename. Never change data silently.
- The ending is one shared sequence (`end-run.ts`): stop agent work, save, exit. No second path.
- Tests use the fake time seam (`fakeTimeIo`, hold/release/drain) for bounds; real-window tests only where a real process is the point.

### Task 1: the hidden wait and the second launch (#182, #147)
**Risk:** High. Changes when the process exits after its window is gone, and the single-instance lock; a mistake loses a user's change or a launch.
- #182: once the page has saved and the window is hidden, the writes step gets its own longer bound (proposal: 60 s, from the one bound rule) while a write is still running; the process exits as soon as the writes finish. Diagnostics name a write that outlives even that.
- #147: a launch during that hidden wait is never lost. Preferred: release the single-instance lock when the window hides (the old process no longer takes second-instance arguments), so the new launch starts its own instance; prove the two processes can't both write the same settings file (the keyed-file lock / pending sidecar rules) or choose the other option in the issue (new launch waits for the old to exit) and say why.
- Tests: a stalled write past the old bound still lands (fake time); a second launch during the hidden wait opens its folder (real-window test that holds a write at quit); Windows logoff path unchanged.

### Task 2: the Windows quit-write failures (#165)
**Risk:** Medium. Test harness and the strict test quit; product behaviour changes only through Task 1.
- With Task 1, the strict test quit (electron-harness.ts) waits on the same hidden-wait rule instead of failing at the old bound. Read the runner evidence in #165 (VM disk stalls of 12–15 s, no scanner): the test harness must tolerate a slow disk the way the app now does, without a larger timeout in the test itself.
- Find why a layout/settings write is pending at quit at all in those tests (a resize-triggered write right before quit?); if a write is avoidable, avoid it.
- Prove it: the stress runner on the three files (app-layout, app-look, app-tab-overflow) locally under load, and the Windows CI job.

### Task 3: docs riders
**Risk:** Low. Docs only.
- ROADMAP.md: the fresh-agent eval baseline (5–6 CLI tasks, after M3 release 3, in this side slot after batch 2).
- docs/plugins.md rows: #234 thumbnail generator, #237 data-to-video, #238 code animator, #239 map animator, #240 procedural animation lab (packs), #241 audio-reactive (core channel, plugin packs). Read each issue for its plugin/core split and what it waits on.

### Task 4: full check and PR
**Risk:** Low. Process.
- Full `npm run check`; PR with Closes #182, #147, #165 (or Part of with a reason).
