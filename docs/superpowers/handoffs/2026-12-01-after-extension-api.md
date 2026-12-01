# Handoff: after the extension API PR (2026-12-01)

Read this first. The `m3-prep` PR is built, has had its whole-branch review, and the fix wave for that review is done (`.superpowers/sdd/2026-12-01-extension-api-and-fixes/final-fix-report.md`, git-ignored). Next: a re-review of the fix wave, then the PR. Nothing is merged; `main` holds releases only.

## What shipped in `m3-prep`
- **Extension API 0.1.0** (`apps/desktop/src/ui/extension-api/index.ts`, host in `host.ts`), contract tests, two arch rules, and the first in-tree extension (`check-count`). Decision: `docs/decisions/0007-extension-api.md`.
- **Live Checks** (was "Problems" in the UI); code and API say "checks".
- **Output panel** with a per-run log for agents and crash reports.
- **Crash reports** name the OS in words and print one graphics line, with "Include system info" and "Include output log" checkboxes (they shape "Copy as text"; the viewer shows everything).
- **Deferred minors closed:** command errors, panel error boundary, focus after a drop, no empty groups, launcher rebuild and failure dialog.
- **Test handles:** on for the integration driver, or with `KINETIC_TEST_HOOKS=1` in an unpackaged build only. A packaged build never exposes them.
- **Panels keep their scroll across tab switches**, in the panel host (`apps/desktop/src/ui/layout/keep-scroll.ts`), for every panel including extensions'. A registry-driven test covers every registered panel.

## Before the PR opens
Whole-branch review on the most capable model, then the full `npm run check` at the final HEAD, push, one PR, and a short review summary as an artifact. Never merge without the owner's approval.

Closed by the fix wave after the final review (details in the fix report):
- **The failing Output test** ("a hidden Output tab keeps the reader's place when it comes back and a line arrives") was a real jump. Dockview detaches a hidden tab's content; a scroll event that landed after the detach read zero geometry and switched Output to "follow". Fixed once for every panel in the panel host. `renderer: "always"` was tried and rejected (it breaks the slide and drag hit-testing).
- A failed open from the start screen shows its error inline where you acted (no toast, nothing moves), and Output does not count it as seen behind the start screen.
- Every way of opening (start screen, Ctrl+O, command line, second launch, last project) takes the same project-vs-app route.
- Permission and similar file-system errors on the user's own folder are project errors (Output).
- Focus: after "Try again" it goes into the panel (a failed retry says "still isn't working" and keeps focus on Try again); after clicking the Output badge it goes to Output's log.
- The status-bar check count and Output's new-error count are badges.
- The two load-flaky tests ("0-6 px" and "clears 1 new error") wait on conditions now; the full check passed twice in a row.

Still open for the owner:
- Whether to bump the API to 0.2.0 for this PR's renames (kept 0.1.0; see ADR 0007's dated note).
- Whether the Live Checks panel's own summary line ("2 errors, 1 warning") should become a badge too.

## Roadmap (agreed order)
1. This PR.
2. **Packaging.** Every release ships Windows and Linux.
   - Cross-build Windows on the Linux runner.
   - Linux: an AppImage with a static runtime (Ubuntu 24.04 has no libfuse2), plus a `.deb`. Handle Ubuntu 24.04's AppArmor/Electron sandbox issue.
   - At release time only, smoke-launch on Ubuntu 22.04 and 24.04. Also check Arch-based Linux. The owner can't test Ubuntu.
   - Windows and Ubuntu are first-class. Name Linux targets by family ("Arch-based", "Ubuntu-based").
3. **Drag-and-dock redesign.** The owner approved prototype round 4 ("100% love it"). Source: `spikes/dock-option-a/`.
   - Visual grammar: faint ticked tracks on every seam (including the side edges) at drag start; the hovered track has caps; a solid bar is the selected steps; the slot grows out of the bar, on the pointer's side; dashed means "stays" only; a solid hairline is a neighbour's new edge.
   - Quiet look. No top-edge target. Refuse drops that leave a panel too small, with a per-panel minimum size declared in the panel registry.
   - Also: a visible focus ring on a focused tab (WCAG 2.4.7) and proper tab roles and ARIA, badges on the Live Checks and Output tabs, and the safe-zones port (point-based model per device, worst case by default, adjustable, ready for user-made zones #8).
   - Write a design doc, update spec §8.3 and ADR 0004, then build.
4. **M3 (editing):** operations and history, Timeline, the Inspector built through the extension API (`applyOperations` is the next API door), keyframes, autosave (must be atomic), the `apply` CLI.
5. **MCP server**, right after M3, including `get_output` reading the run log. `api.log(...)` for extensions comes with it.
6. **M4** (media and export UI), with a minimal hardware probe in the export dialog.

Items 2 and 3 are their own PRs, both before M3.

## Owner decisions
- **Purpose:** "Kinetic is a video editor where everything on screen is a component with settings you can adjust and animate by hand. Code and AI can create components and speed up the work, but neither is ever required to change anything." AI-first stays the goal; this adds a hand-editing guarantee.
- **Look:** "tight but approachable". The Quiet look won.
- **Never:** content shifts (the owner's biggest pet peeve); "default AI" styling such as accent side stripes.
- **Output panel:** only the user's code and project errors and events. App issues go to diagnostics plus one quiet toast.
- **Live Checks:** checks that run on their own; issue #15 covers filters and an edit grace period.
- **Review flow:** the owner reviews mostly on a laptop browser, through artifacts.
- **Testing platforms:** the owner may use Windows or Arch-based Linux at random.

## Open owner questions (from ADR 0007)
- Panel trust: in the page, or sandboxed in a frame?
- Who are extensions for: you and your agents, or strangers?
- Pinned per project, or installed per user?

No plugin format yet, and plugins stay in this repo until the ADR's conditions hold.

## Ideas inbox
GitHub issues labelled `idea`: #8 user-made safe zones, #9 footage as a clip source (undecided), #10 caption extras, #11 timeline details, #12 colour and effects, #13 export formats, #14 audio for shorts, #15 Live Checks filters and grace period, #16 extension resilience (wrap every callback, circuit breaker, safe mode), #17 hardware and storage robustness.

## Working method
Subagent-driven, one task at a time, with a separate reviewer. The ledger (git-ignored) is `.superpowers/sdd/2026-12-01-extension-api-and-fixes/progress.md`; the plan is `docs/superpowers/plans/2026-12-01-extension-api-and-fixes.md`.
